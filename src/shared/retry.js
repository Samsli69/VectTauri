// retry.js — re-runs a failing async operation with exponential backoff.

import { waitUnlessAborted } from './abortable-wait.js';

/** The longest wait a provider's Retry-After may impose on a retry, in ms. */
export const RETRY_AFTER_MAX_MS = 60000;

/**
 * A Retry-After header value in ms: delay-seconds, or an HTTP date against `nowMs`. Clamped to
 * [0, RETRY_AFTER_MAX_MS]; null when the value is neither.
 * @param {string|number|null|undefined} value
 * @param {number} [nowMs] - The instant an HTTP date is measured from, in ms
 * @returns {number|null}
 */
export function parseRetryAfterMs(value, nowMs = Date.now()) {
    if (value == null) return null;
    if (typeof value === 'number') {
        return Number.isFinite(value) && value >= 0 ? Math.min(value * 1000, RETRY_AFTER_MAX_MS) : null;
    }
    const text = String(value).trim();
    if (!text) return null;
    if (/^\d+$/.test(text)) return Math.min(Number(text) * 1000, RETRY_AFTER_MAX_MS);
    const at = Date.parse(text);
    if (Number.isNaN(at)) return null;
    return Math.min(Math.max(at - nowMs, 0), RETRY_AFTER_MAX_MS);
}

/**
 * One header's value from a Headers-like (a `get` method) or a plain object, case-insensitively.
 * @param {*} headers
 * @param {string} name - Lowercase header name
 * @returns {string|null}
 */
function headerValueOf(headers, name) {
    if (!headers) return null;
    if (typeof headers.get === 'function') return headers.get(name);
    if (typeof headers === 'object') {
        for (const key of Object.keys(headers)) {
            if (key.toLowerCase() === name) return headers[key];
        }
    }
    return null;
}

/**
 * How long a failed run's error asks the caller to wait before running again, in ms, from the shapes an
 * HTTP failure can carry it in: a ready `retryAfterMs`, a `retryAfter` (delay-seconds, a header string, or
 * an HTTP date), or a Retry-After header on the error or its response. Capped at RETRY_AFTER_MAX_MS;
 * null when the error asks for nothing.
 * @param {*} error
 * @param {number} [nowMs] - The instant an HTTP date is measured from, in ms
 * @returns {number|null}
 */
export function retryAfterMsOf(error, nowMs = Date.now()) {
    const ready = error?.retryAfterMs;
    if (Number.isFinite(ready) && ready >= 0) return Math.min(ready, RETRY_AFTER_MAX_MS);
    const own = parseRetryAfterMs(error?.retryAfter, nowMs);
    if (own !== null) return own;
    for (const headers of [error?.headers, error?.response?.headers]) {
        const hinted = parseRetryAfterMs(headerValueOf(headers, 'retry-after'), nowMs);
        if (hinted !== null) return hinted;
    }
    return null;
}

/**
 * Run `operation`; when it throws, wait and run it again, multiplying the wait by `backoffFactor`
 * after each failure (never above `maxDelay`), until a run succeeds or `maxAttempts` runs have
 * failed. The last error is then thrown.
 *
 * @template T
 * @param {() => Promise<T>} operation - the async work to run
 * @param {object} [options]
 * @param {number} [options.maxAttempts=3] - total runs, the first one included
 * @param {number} [options.delay=1000] - wait before the second run, in ms
 * @param {number} [options.maxDelay=30000] - longest wait between two runs, in ms
 * @param {number} [options.backoffFactor=2] - multiplier applied to the wait after each failure
 * @param {(attempt: number, error: *) => void} [options.onRetry] - called before each wait with
 *   the failed run's number and its error
 * @param {(error: *) => boolean} [options.shouldRetry] - return false to throw that error at once
 * @param {AbortSignal|null} [options.signal] - aborts the wait before a retry: a stop at once throws the
 *   signal's reason instead of waiting out the backoff and running again. Without it, waits run in full.
 * @param {((error: *) => number|null)|null} [options.retryAfterMsOf] - How long a failed run asks to wait
 *   before the next, in ms (retryAfterMsOf above reads an HTTP Retry-After): the wait is the longer of it
 *   (capped at RETRY_AFTER_MAX_MS) and the backoff, so a provider's ask is never undercut by our own wait.
 * @returns {Promise<T>} the result of the first run that succeeds
 */
export async function retry(operation, options = {}) {
    const {
        maxAttempts = 3,
        delay = 1000,
        maxDelay = 30000,
        backoffFactor = 2,
        onRetry = null,
        shouldRetry = () => true,
        signal = null,
        retryAfterMsOf: retryAfterOf = null,
    } = options;

    let lastError;
    let currentDelay = delay;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            return await operation();
        } catch (error) {
            lastError = error;

            if (attempt === maxAttempts || !shouldRetry(error)) {
                throw error;
            }
            if (signal?.aborted) {
                // Stopped while the run was in flight (or before it): the stop's reason, not the failure it cut off.
                throw signal.reason;
            }

            if (onRetry) {
                onRetry(attempt, error);
            }

            const hintedMs = retryAfterOf ? retryAfterOf(error) : null;
            const waitMs = Number.isFinite(hintedMs)
                ? Math.max(currentDelay, Math.min(Math.max(hintedMs, 0), RETRY_AFTER_MAX_MS))
                : currentDelay;
            await waitUnlessAborted(waitMs, signal);
            signal?.throwIfAborted();
            currentDelay = Math.min(currentDelay * backoffFactor, maxDelay);
        }
    }

    throw lastError;
}
