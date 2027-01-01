/**
 * What a failed request means for its retries: would sending it again fail the same way? One reading of it, shared by
 * every retry site — the vector API's insert retries and hedge, the query embedding's one retry, EventBase's insert
 * retry and StoryArc's link retry — so the same failure stops at the same place everywhere.
 *
 * Non-retryable, because a fresh attempt meets the same answer:
 *   - a refused key or authorization: a 401/403, `kind: 'auth'`, `code: 'invalid_api_key'`, or text naming a key
 *     problem ("api key", "unauthorized", "authentication", "user not found");
 *   - a wrong, retired or unavailable model/configuration: `code: 'invalid_model_config'`, `kind: 'model_config'`;
 *   - an exhausted budget: `kind`/`code` `budget` or `spending_limit`, or a model spending limit message;
 *   - a request the provider refused: a 400, 404 or 422, except 408 (request timeout) and 429 (rate limit), which stay
 *     retryable, as do 5xx answers;
 *   - a request the caller cancelled: an `AbortError` (which includes a StoppedWaitingError) only while the caller's
 *     signal is aborted, since one whose signal is live came from elsewhere (a host-side abort, a timed-out attempt)
 *     and may clear; or a hedge race that already spent its waiting (`isHedgeFatal`).
 *
 * A provider status counts where it is stated as one: on the error, on its response, or in its message with its HTTP
 * context (`HTTP 401`, `status 400`, `400 Bad Request`, `failed (422)`), including wrapped inside a gateway's 500 or
 * 502 — Similharity wraps an embedding provider's 401 inside a 502, for instance. A bare number the message happens to
 * hold (`offset 400`, `gpt-401`) names no status. `circuit_open` is not matched here: the breaker's call was never
 * sent, and its own callers already decide what to do with it.
 */

import { namesKeyProblem } from './connection-profile-key-failure.js';

/** Statuses a retry cannot change; 408 and 429 are deliberately left out. */
const NON_RETRYABLE_STATUSES = new Set([400, 401, 403, 404, 422]);

// OpenRouter's words for a key it does not know, which name no key problem otherwise.
const UNKNOWN_KEY_OWNER = /\buser not found\b/i;

// A connection failure's text can quote its endpoint: a URL may hold words ("api-key") or numbers a status scan would
// read wrong. The words and statuses are read without URLs; a status stated as "HTTP 401" still counts elsewhere.
const URL_IN_TEXT = /\bhttps?:\/\/[^\s"'<>]+/gi;

// The statuses a message states with its HTTP context ("HTTP 401", "HTTP/1.1 404", "status 502", `"code":401`,
// "failed (422)", "failed with 400", ": 502 Bad Gateway -"). A bare number in prose is not read.
const STATED_STATUS_PATTERNS = [
    /\bHTTP(?:\/\d(?:\.\d)?)?\s+["']?(\d{3})\b/i,
    /\b(?:status(?:\s+code)?|statusCode|code)\b["']?\s*[:=]?\s*["']?(\d{3})\b/i,
    /\bfailed with\s+(?:status\s+|HTTP\s+)?["']?(\d{3})\b/i,
    /\b(?:failed|error|rejected|refused)\s*[:=]\s*["']?(\d{3})\b/i,
    /\b(?:failed|error|rejected|refused)\s*\(\s*["']?(\d{3})["']?\s*\)/i,
    /:\s*(\d{3})\s+-\s/,
    /^\s*["']?(\d{3})["']?\s*$/m,
];

// A status followed by its reason phrase, wherever it stands ("502 Bad Gateway - {... 401 Unauthorized}").
const REASON_PHRASE_STATUS = /(?<![\w.-])(\d{3})["']?\s+(?:Bad Request|Unauthorized|Forbidden|Not Found|Request Timeout|Unprocessable(?:\s+Entity)?|Too Many Requests|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout)\b/gi;

const INVALID_MODEL_CONFIG_CODES = new Set(['invalid_model_config', 'model_config']);
const AUTH_CODES = new Set(['auth', 'invalid_api_key']);
const BUDGET_CODES = new Set(['budget', 'spending_limit']);
// "daily/monthly budget insufficient" and the "Model spending limit" prefix model-spending.js writes; a plain word
// "budget" in a provider's own error (a token budget, say) is not the model spending budget.
const BUDGET_TEXT = /model spending limit|spending limit|\bbudget insufficient\b/i;

/** The error's words, and those of the failure it wraps. */
function textOf(error) {
    if (error == null) return '';
    if (typeof error === 'string') return error;
    return [
        error.message,
        error.responseText,
        error.detail,
        error.response?.statusText,
        error.response?.body,
        error.cause?.message,
    ].filter(part => typeof part === 'string').join('\n');
}

/** The error's words with URLs removed, for key, budget and bare-status readings. */
function wordsOf(error) {
    return textOf(error).replace(URL_IN_TEXT, ' ');
}

/** A status written as a number or a 3-digit string, when it can be one. */
function statusNumber(value) {
    const number = typeof value === 'string' && /^\d{3}$/.test(value) ? Number(value) : value;
    return Number.isInteger(number) && number >= 100 && number <= 599 ? number : null;
}

/**
 * Every HTTP status the failure states, from its fields and its text. The text is read only where it states a status
 * (see STATED_STATUS_PATTERNS and REASON_PHRASE_STATUS), so "401 Unauthorized" wrapped in another gateway's message is
 * still found while a number such as "offset 400" is not read as one.
 * @param {unknown} error
 * @returns {number[]}
 */
function statusesOf(error) {
    const statuses = [];
    const add = (value) => {
        const status = statusNumber(value);
        if (status !== null && !statuses.includes(status)) statuses.push(status);
    };
    if (error && typeof error === 'object') {
        for (const value of [error.status, error.statusCode, error.code, error.response?.status, error.response?.statusCode, error.cause?.status]) add(value);
    }
    const text = wordsOf(error);
    for (const pattern of STATED_STATUS_PATTERNS) {
        const global = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
        for (const match of text.matchAll(global)) add(Number(match[1]));
    }
    for (const match of text.matchAll(REASON_PHRASE_STATUS)) add(Number(match[1]));
    return statuses;
}

/**
 * Whether the failure is a refused key or authorization, read from its kind/code, status or text.
 * @param {unknown} error
 * @returns {boolean}
 */
export function isAuthFailure(error) {
    if (!error) return false;
    if (typeof error === 'object' && (AUTH_CODES.has(error.kind) || AUTH_CODES.has(error.code))) return true;
    // A connection failure is the breaker's to bound, not an auth problem: its URL can name a key or a status.
    if (typeof error === 'object' && (error.kind === 'connection' || error.code === 'connection_failed')) return false;
    if (statusesOf(error).some(status => status === 401 || status === 403)) return true;
    const text = wordsOf(error);
    return namesKeyProblem(text) || UNKNOWN_KEY_OWNER.test(text);
}

/**
 * Whether the failure is an exhausted model spending budget (model-spending.js's refusal, or its code carried onto a
 * feature error).
 * @param {unknown} error
 * @returns {boolean}
 */
export function isBudgetFailure(error) {
    if (!error) return false;
    if (typeof error === 'object' && (BUDGET_CODES.has(error.kind) || BUDGET_CODES.has(error.code))) return true;
    return BUDGET_TEXT.test(wordsOf(error));
}

/**
 * Whether trying the request again would meet the same failure (see the module doc for what qualifies). Special
 * failures keep their own handling before this: `circuit_open` is not matched, and a caller's abort is matched here so
 * no retry site sends after it: an `AbortError` counts only while the caller's signal is aborted, since one whose
 * signal is live came from elsewhere and may clear.
 * @param {unknown} error
 * @param {AbortSignal|null} [signal] - the caller's signal, which tells a caller's abort from another AbortError
 * @returns {boolean}
 */
export function isNonRetryableFailure(error, signal = null) {
    if (!error) return false;
    if (error?.name === 'AbortError') return signal?.aborted === true;
    if (error?.isHedgeFatal === true || error?.isInsertAttemptBudgetExhausted === true) return true;
    if (INVALID_MODEL_CONFIG_CODES.has(error?.code) || INVALID_MODEL_CONFIG_CODES.has(error?.kind)) return true;
    if (isAuthFailure(error) || isBudgetFailure(error)) return true;
    return statusesOf(error).some(status => NON_RETRYABLE_STATUSES.has(status));
}
