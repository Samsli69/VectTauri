/**
 * Request header safety, server failure hints, and error formatting for the
 * built-in Similharity shim (ported from Similharity-Plugin-Dev/request-safety.js
 * and server-failure-text.js). Reuses redactKeyMaterial from shared/server-error-text.js
 * so key-redaction patterns remain single-sourced.
 */

import { redactKeyMaterial } from '../../shared/server-error-text.js';

const EDGE_WHITESPACE = /^[\t\n\r ]+|[\t\n\r ]+$/g;

function hasControlCharacter(value) {
    for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        if (code <= 0x08 || (code >= 0x0a && code <= 0x1f) || code === 0x7f) {
            return true;
        }
    }
    return false;
}

const KEY_REFUSED = /unauthori[sz]ed|authoriz|api[ _-]?key|apikey|authenticat|credential/i;
const MODEL_INVALID = /deprecated|no endpoints?|no allowed providers?|not found|not_found|no such model|unknown model|invalid model|not a valid model|does not exist|doesn't exist/i;
const SERVER_BUSY = /overloaded|rate.?limit|too many requests|over capacity|\bbusy\b|try again later/i;
const SERVER_TIMEOUT = /timed?[ -]?out/i;
const NETWORK_FAILURE = /network|fetch|econnrefused|econnreset|enotfound|eai_again|etimedout|ehostunreach|enetunreach|epipe|getaddrinfo|socket hang up|connection (?:refused|error)|refused to connect|could not connect|invalid[ _]url|err_connection|net::err|dns lookup/i;

const HINTS = [
    {
        text: 'refused the API key',
        isEarned: ({ status, statusText, reply }) => status === 401 || /^unauthori[sz]ed$/i.test(statusText) || KEY_REFUSED.test(reply),
    },
    {
        text: 'says the model was not found or is not valid',
        isEarned: ({ reply }) => MODEL_INVALID.test(reply),
    },
    {
        // A 400 about the input's size (a batch item over the provider's token limit) keeps that reading once the raw
        // reply is dropped: without it the summary would be a bare "400 Bad Request".
        text: 'says the input is too long',
        isEarned: ({ reply }) => /context[ _-]?length|too many tokens|too long|maximum (?:context|input|prompt) (?:length|tokens)|token limit|input.{0,24}(?:length|size|tokens)/i.test(reply),
    },
    {
        text: 'is busy or hit a rate limit',
        isEarned: ({ status, statusText, reply }) => status === 429 || /^too many requests$/i.test(statusText) || SERVER_BUSY.test(reply),
    },
    {
        text: 'timed out',
        isEarned: ({ reply }) => SERVER_TIMEOUT.test(reply),
    },
    {
        text: 'reports a network error',
        isEarned: ({ reply }) => NETWORK_FAILURE.test(reply),
    },
];

function joinedHints(hints) {
    return hints.length < 2 ? hints.join('') : `${hints.slice(0, -1).join(', ')} and ${hints.at(-1)}`;
}

/**
 * Throws, naming only the header (never its value), when a header value
 * contains newlines or other control characters outside edge whitespace.
 *
 * @param {Record<string, unknown>} headers
 * @param {string} what
 */
export function assertSendableHeaders(headers, what) {
    for (const [name, value] of Object.entries(headers ?? {})) {
        if (hasControlCharacter(String(value).replace(EDGE_WHITESPACE, ''))) {
            throw new Error(
                `${what}: the ${name} header holds a line break or another control character, so nothing was sent. Save the key again in SillyTavern.`,
            );
        }
    }
}

/**
 * Formats a failed HTTP reply with status, statusText, and fixed hints,
 * without leaking the raw response body (which may quote refused keys).
 *
 * @param {{status?: number, statusText?: string, reply?: string}} failure
 * @returns {string}
 */
export function serverFailureText({ status, statusText = '', reply = '' }) {
    const failure = { status, statusText: String(statusText ?? '').trim(), reply: String(reply ?? '') };
    const hints = HINTS.filter(hint => hint.isEarned(failure)).map(hint => hint.text);
    const head = [status, failure.statusText].filter(Boolean).join(' ');
    return [head, hints.length > 0 && `(the server ${joinedHints(hints)})`].filter(Boolean).join(' ');
}

/**
 * Formats an error with its underlying `cause` and syscall `code`, passing the
 * result through `redactKeyMaterial`.
 *
 * @param {unknown} error
 * @returns {string}
 */
export function formatError(error) {
    if (!error) return 'Unknown error';
    let msg = error.message || String(error);
    const cause = error.cause;
    if (cause) {
        const causeMsg = cause.message || String(cause);
        if (causeMsg && !msg.includes(causeMsg)) msg += ` (cause: ${causeMsg})`;
        if (cause.code && !msg.includes(cause.code)) msg += ` [${cause.code}]`;
    }
    return redactKeyMaterial(msg);
}

const OPENAI_EMBED_ERROR_RE = /^(\S+)\s+embeddings failed:\s*(\d+)\s+([^—]*?)\s*—\s*(.*)$/s;

/**
 * Sanitizes errors thrown by the OpenAI-compatible embedders (which embed raw
 * response text in their Error message) into status + fixed hints, or redacts
 * key material and preserves cause on non-HTTP errors.
 *
 * @param {unknown} error
 * @returns {Error}
 */
export function sanitizeEmbeddingError(error) {
    const raw = String(error?.message ?? error ?? 'unknown error');
    const match = raw.match(OPENAI_EMBED_ERROR_RE);
    if (match) {
        const [, provider, status, statusText, reply] = match;
        const summary = serverFailureText({ status: Number(status), statusText, reply });
        return new Error(`${provider} embedding: ${summary}`);
    }
    const cleaned = new Error(formatError(error));
    if (error?.status) cleaned.status = error.status;
    return cleaned;
}
