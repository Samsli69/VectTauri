/**
 * WebView port of Similharity-Plugin-Dev/lorebase-decisions.js (4.0.4): asks a decisions model yes-or-no questions
 * for LoreBase's Fast and Cheap [Jev] mode on an OpenRouter or Custom connection profile. It speaks one of two formats.
 * Typesafe's System One, Jev's, goes to <the profile's base URL>/systemone, on OpenRouter or Typesafe. Google's
 * Decisions API, Gemini Decision's, goes to https://generativelanguage.googleapis.com/v1beta/decisions, for a Custom
 * profile whose URL is on that host. A request Google's input filter blocked names the filter's reason, a word from
 * Google's documented list, never the reply's message.
 */

import { readErrorBody } from '../../shared/server-error-text.js';
import { KEY_SLOTS, resolveBuiltinKey } from './builtin-credentials.js';
import { assertSendableHeaders, serverFailureText } from './builtin-safety.js';

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1';
const SYSTEM_ONE_ROUTE = '/systemone';
const GOOGLE_API_HOST = 'generativelanguage.googleapis.com';
const GOOGLE_DECISIONS_URL = `https://${GOOGLE_API_HOST}/v1beta/decisions`;
// The reasons Google's input filter gives for a blocked request, in a 400 reply's error.code or a reply's
// prompt_feedback.block_reason.
const GOOGLE_BLOCK_REASONS = new Set(['safety', 'prohibited_content', 'blocklist', 'image_safety', 'content_blocked', 'other']);
const TIMEOUT_MS = 30_000;
const LONGEST_STATE = 400_000;
const MOST_QUESTIONS = 5_000;
const LONGEST_INSTRUCTIONS = 4_000;
const LONGEST_MODEL = 200;

const SOURCES = Object.freeze({
    openrouter: { name: 'OpenRouter', slot: KEY_SLOTS.openrouter, baseUrl: () => OPENROUTER_API_URL },
    custom: { name: 'Custom', slot: KEY_SLOTS.custom, baseUrl: apiUrl => apiUrl },
});

/** The filter's reason when Google's input filter blocked a request, from the reply's own field; null otherwise. */
function googleBlockReason(reply) {
    const reason = reply?.error?.code ?? reply?.prompt_feedback?.block_reason;
    return GOOGLE_BLOCK_REASONS.has(reason) ? reason : null;
}

// How each format sends the key and the request, reads the reply's input tokens and cost, and finds a block by an
// input filter in a reply, failed or not.
const FORMATS = Object.freeze({
    systemOne: {
        keyHeaders: key => ({ Authorization: `Bearer ${key}` }),
        body: (model, state, questions) => ({ model, state, questions }),
        inputTokens: usage => usage.input_tokens,
        usd: usage => usage.cost,
        blockReason: () => null,
    },
    googleDecisions: {
        keyHeaders: key => ({ 'x-goog-api-key': key }),
        // Google's model list names a model `models/<ID>`; its Decisions API is documented with the bare ID.
        body: (model, state, questions) => ({ model: model.replace(/^models\//, ''), input: state, questions }),
        inputTokens: usage => usage.total_input_tokens,
        // Google's reply states no cost.
        usd: () => null,
        blockReason: googleBlockReason,
    },
});

/**
 * Where a decisions request goes and in which format: OpenRouter's API for an OpenRouter profile, whatever it names;
 * Google's Decisions API for a Custom profile whose URL is on Google's API host, whatever its path; otherwise the Custom
 * profile's own URL with the System One route, where a URL that already ends in it is the route itself.
 *
 * @param {string} source - openrouter or custom
 * @param {string} [apiUrl] - A Custom profile's URL
 * @returns {{url: string, format: object, label: string}} format: a FORMATS entry; label: how an error names the
 *   server, such as "Jev on Custom"
 * @throws {RangeError} For another source, a Custom profile with no URL, or a URL that is not http or https
 */
export function decisionsEndpoint(source, apiUrl) {
    const kind = SOURCES[source];
    if (!kind) throw new RangeError(`Jev runs on an OpenRouter or Custom profile, not "${source}".`);
    const base = String(kind.baseUrl(String(apiUrl ?? '').trim()) ?? '').replace(/\/+$/, '');
    if (!base) throw new RangeError(`${kind.name} profile for Jev names no URL.`);
    let parsed;
    try {
        parsed = new URL(base);
    } catch (error) {
        throw new RangeError(`"${base}" is not a URL.`, { cause: error });
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new RangeError(`"${base}" is not an http or https URL.`);
    }
    if (parsed.hostname === GOOGLE_API_HOST) return { url: GOOGLE_DECISIONS_URL, format: FORMATS.googleDecisions, label: 'Jev on Google' };
    const url = base.endsWith(SYSTEM_ONE_ROUTE) ? base : `${base}${SYSTEM_ONE_ROUTE}`;
    return { url, format: FORMATS.systemOne, label: `Jev on ${kind.name}` };
}

/** A failed reply's text as JSON, or null when it is not JSON. */
function parsedFailedReply(text) {
    try {
        return JSON.parse(text);
    } catch {
        // EXPECTED: a failed reply can be an error page or plain text, which names no filter reason, and its status
        // and hints are passed on instead.
        return null;
    }
}

function blockedError(label, reason) {
    return Object.assign(
        new Error(`${label}: Google's input filter blocked the request (${reason}), so no question was answered.`),
        { status: 502 },
    );
}

/**
 * Validates and normalizes the yes-or-no questions object.
 *
 * @param {Record<string, {type?: string, instructions?: string}>} questions
 * @returns {Record<string, {type: 'noul', instructions: string}>}
 */
export function checkedQuestions(questions) {
    const entries = questions && typeof questions === 'object' && !Array.isArray(questions)
        ? Object.entries(questions)
        : [];
    if (!entries.length || entries.length > MOST_QUESTIONS) {
        throw new RangeError(`questions must hold 1 to ${MOST_QUESTIONS} questions.`);
    }
    for (const [name, question] of entries) {
        if (question?.type !== 'noul'
            || typeof question.instructions !== 'string'
            || !question.instructions.trim()
            || question.instructions.length > LONGEST_INSTRUCTIONS) {
            throw new RangeError(
                `Question "${name}" must be a yes-or-no question (type noul) with instructions of up to ${LONGEST_INSTRUCTIONS} characters.`,
            );
        }
    }
    return Object.fromEntries(entries.map(([name, { instructions }]) => [name, { type: 'noul', instructions }]));
}

/**
 * Sends one LoreBase Jev decisions request from the WebView.
 *
 * @param {{source?: string, apiUrl?: string, model?: string, secret_id?: string, state?: string, questions?: object}} request
 * @param {{signal?: AbortSignal|null}} [options] - signal: the shim request's, which cancels Jev's request beside its own time limit
 * @returns {Promise<{yes: Record<string, number>, inputTokens: number|null, usd: number|null}>}
 */
export async function askDecisionsInWebView({ source, apiUrl, model, secret_id: secretId, state, questions }, { signal = null } = {}) {
    const endpoint = decisionsEndpoint(source, apiUrl);
    const { format, label } = endpoint;
    const kind = SOURCES[source];
    if (typeof model !== 'string' || !model.trim() || model.length > LONGEST_MODEL) {
        throw new RangeError('The profile for Jev names no model.');
    }
    if (typeof state !== 'string' || !state.trim() || state.length > LONGEST_STATE) {
        throw new RangeError(`state must be text of 1 to ${LONGEST_STATE} characters.`);
    }
    const checked = checkedQuestions(questions);

    // TauriTavern refuses to expose a profile's key to the WebView, so Jev's own key box
    // (WorldInfo page) comes first, then the provider's local copy, then the host lookup.
    const key = (await resolveBuiltinKey(KEY_SLOTS.jev, { preferLocal: true }))
        || (await resolveBuiltinKey(kind.slot, { secretId, preferLocal: true }));
    if (!key && source === 'openrouter') {
        throw Object.assign(
            new Error('Jev on OpenRouter in TauriTavern needs your OpenRouter key in VectTauri: paste it in the Jev API key box (WorldInfo page).'),
            { status: 501 },
        );
    }

    const headers = {
        'Content-Type': 'application/json',
        ...(key ? format.keyHeaders(key) : {}),
    };
    assertSendableHeaders(headers, label);

    const response = await fetch(endpoint.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(format.body(model.trim(), state, checked)),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
    });
    if (!response.ok) {
        const reply = await readErrorBody(response);
        const blocked = format.blockReason(parsedFailedReply(reply));
        if (blocked) throw blockedError(label, blocked);
        const failure = serverFailureText({ status: response.status, statusText: response.statusText, reply });
        throw Object.assign(new Error(`${label}: ${failure}`), { status: 502 });
    }

    const payload = await response.json();
    const blocked = format.blockReason(payload);
    if (blocked) throw blockedError(label, blocked);
    const yes = {};
    for (const name of Object.keys(checked)) {
        const chance = payload?.answers?.[name]?.noul;
        if (typeof chance !== 'number' || !Number.isFinite(chance)) {
            throw Object.assign(
                new Error(`${label}: its reply held no chance of yes for question "${name}".`),
                { status: 502 },
            );
        }
        yes[name] = chance;
    }
    const usage = payload?.usage ?? {};
    const inputTokens = format.inputTokens(usage);
    const usd = format.usd(usage);
    return {
        yes,
        inputTokens: Number.isFinite(inputTokens) ? inputTokens : null,
        usd: Number.isFinite(usd) ? usd : null,
    };
}
