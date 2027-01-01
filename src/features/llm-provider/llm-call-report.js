/**
 * How a usage tracker tells VectFox's own LLM calls from the story reply. Each call that ended is reported: the feature
 * that made it, the connection it went over, how long it took, how it ended and the tokens its reply reported. Each
 * call's request is sent with a signal the marker sees before it is sent: VectFox's own fetch takes it on a manual
 * connection and for Jev, and SillyTavern's on a profile, which hands the signal it is given to fetch as is
 * (tools/check-profile-request-signal.mjs reads SillyTavern's source to check that it still does). src/index.js sets
 * both from the public API at start-up: the listener, which sends each report on as `vectfox_llm_call_finished`, and the
 * marker, which writes VectFox's mark while the PublicAPI page's switch is on. Only a call that was sent is reported:
 * one a check stopped before it left VectFox cost nothing.
 */
import { log } from '../../sillytavern/log.js';

/** The feature behind a call, as its report names it. */
export const LLM_CALL_FEATURES = Object.freeze({
    eventBase: 'eventbase',
    loreBase: 'lorebase',
    storyArc: 'storyarc',
    storyState: 'storystate',
    agentMode: 'agent',
});

/** The connection a call went over: a SillyTavern connection profile, or a provider set in VectFox itself. */
export const LLM_CALL_CONNECTIONS = Object.freeze({
    profile: 'profile',
    manual: 'manual',
});

/**
 * How a call ended: a reply with text, its time limit passing first, its caller cancelling it, as the run of a reply's
 * memory search does when the run ends (src/shared/timed-run.js), or any other failure.
 */
export const LLM_CALL_OUTCOMES = Object.freeze({
    ok: 'ok',
    timedOut: 'timed-out',
    cancelled: 'cancelled',
    failed: 'failed',
});

/**
 * @typedef {object} LlmCallFinished
 * @property {string} feature - One of LLM_CALL_FEATURES
 * @property {string} connection - One of LLM_CALL_CONNECTIONS
 * @property {string|null} profileName - The profile's name on a profile, null on a manual connection
 * @property {string|null} provider - The provider: the profile's source, or the manual provider
 * @property {string|null} model
 * @property {number} durationMs - From sending the request to its end
 * @property {string} outcome - One of LLM_CALL_OUTCOMES
 * @property {{prompt_tokens: number|null, completion_tokens: number|null, total_tokens: number|null,
 *   cached_tokens: number|null, reasoning_tokens: number|null}|null} usage - The tokens the reply reported, null
 *   when it reported none; reasoning_tokens is the completion's tokens spent on reasoning, where reported
 * @property {number} [costUsd] - Only an explicit dollar amount supplied for this request
 * @property {number} [reasoningTokens] - The reply's reasoning tokens, present only when it reported any: the same
 *   count as usage.reasoning_tokens, named for a tracker that reads the report's top level
 * @property {string} [finishReason] - Why the reply stopped, in OpenAI's words, present only when it carried one
 * @property {string} [cutReason] - Why the provider cut the reply, present only for a cut one — a cut reply can
 *   still report outcome `ok`, with the text it managed
 */

/** @type {((call: LlmCallFinished) => void)|null} */
let llmCallFinishedListener = null;

/** @type {((signal: AbortSignal, feature: string) => void)|null} */
let ownRequestMarker = null;

/**
 * Sets the listener told of each finished call.
 * @param {(call: LlmCallFinished) => void} listener
 */
export function setLlmCallFinishedListener(listener) {
    llmCallFinishedListener = listener;
}

/**
 * Sets what marks the signal of each request a call sends.
 * @param {(signal: AbortSignal, feature: string) => void} marker - Writes the mark on a request's signal, for the
 *        call's feature
 */
export function setOwnRequestMarker(marker) {
    ownRequestMarker = marker;
}

/**
 * The signal a call's request is sent with: it ends the request once `timeoutMs` pass, or when the caller's signal
 * fires, and is handed to the marker set at start-up, which writes the mark for the feature the call is made for while
 * the PublicAPI page's switch is on. A marker that throws is logged, and the request goes unmarked rather than unsent.
 * @param {number} timeoutMs - The request's time limit
 * @param {string} feature - One of LLM_CALL_FEATURES
 * @param {AbortSignal|null} [callerSignal] - Cancels the request: its step's signal in a timed run
 * @returns {AbortSignal}
 */
export function ownRequestSignal(timeoutMs, feature, callerSignal = null) {
    const timeLimit = AbortSignal.timeout(timeoutMs);
    const signal = callerSignal ? AbortSignal.any([timeLimit, callerSignal]) : timeLimit;
    if (!ownRequestMarker) return signal;
    try {
        ownRequestMarker(signal, feature);
    } catch (error) {
        log.warn('VectFox: marking one of its own requests failed, so it is sent unmarked:', error);
    }
    return signal;
}

/**
 * Whether a name is one of the features an LLM call reports.
 * @param {string} feature
 * @returns {boolean}
 */
export function isLlmCallFeature(feature) {
    return Object.values(LLM_CALL_FEATURES).includes(feature);
}

/**
 * How a call that threw ended: its caller cancelled it, its time limit passed, or it failed. A caller's aborted
 * signal means it cancelled the call; an AbortError or TimeoutError with the caller's signal live is the request's
 * own deadline, since TauriTavern reports a timeout as AbortError and never TimeoutError.
 * @param {unknown} error
 * @param {AbortSignal|null} [callerSignal] - The signal the caller handed the call, as ownRequestSignal took it
 * @returns {string} One of LLM_CALL_OUTCOMES
 */
export function outcomeOfFailedCall(error, callerSignal = null) {
    if (callerSignal?.aborted) return LLM_CALL_OUTCOMES.cancelled;
    return error?.name === 'TimeoutError' || error?.name === 'AbortError'
        ? LLM_CALL_OUTCOMES.timedOut
        : LLM_CALL_OUTCOMES.failed;
}

// The aggregate snapshot stays anonymous. Model details and timings live in a separate session-only view.
function emptyUsage() {
    return {
        calls: 0, unsuccessful: 0, missing: 0, partial: 0, withTotal: 0, priced: 0,
        prompt: null, completion: null, cached: null, reasoning: null, totalTokens: null, costUsd: null,
    };
}

let sessionTotal = emptyUsage();
const usageByFeature = new Map();

// Only provider and model labels, timings and outcomes are recorded here. Never copy a profile,
// prompt, response body or provider error into the history.
const modelRows = new Map();
const history = [];
const label = value => typeof value === 'string' && value.trim() ? value.trim().slice(0, 160) : null;

export function recentLlmCalls() {
    return history.map(row => ({ ...row }));
}

export function usageByModel() {
    return Array.from(modelRows.values(), row => ({ ...row }));
}

function trackModel({ feature, provider, model, outcome, durationMs, cutReason }) {
    const call = {
        at: Date.now(), feature, provider: label(provider), model: label(model),
        durationMs: tokenCount(durationMs), cut: Boolean(cutReason),
        outcome: Object.values(LLM_CALL_OUTCOMES).includes(outcome) ? outcome : LLM_CALL_OUTCOMES.failed,
    };
    history.push(call);
    if (history.length > 100) history.shift();
    const key = JSON.stringify([call.provider, call.model]);
    if (!modelRows.has(key)) {
        modelRows.set(key, {
            ...emptyUsage(), provider: call.provider, model: call.model,
            timedOut: 0, cut: 0, timedCalls: 0, durationMs: 0,
        });
    }
    const row = modelRows.get(key);
    if (call.outcome === LLM_CALL_OUTCOMES.timedOut) row.timedOut++;
    if (call.cut) row.cut++;
    if (call.durationMs !== null) {
        row.timedCalls++;
        row.durationMs += call.durationMs;
    }
    return row;
}

export function resetLlmUsage() {
    history.length = 0;
    modelRows.clear();
    usageByFeature.clear();
    sessionTotal = emptyUsage();
}

export function llmUsageSnapshot() {
    return {
        total: { ...sessionTotal },
        features: Object.fromEntries(Array.from(usageByFeature, ([key, value]) => [key, { ...value }])),
    };
}

const tokenCount = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

function countCall(call) {
    const { feature, usage, outcome, costUsd } = call;
    if (!isLlmCallFeature(feature)) return;
    if (!usageByFeature.has(feature)) usageByFeature.set(feature, emptyUsage());
    const prompt = tokenCount(usage?.prompt_tokens);
    const completion = tokenCount(usage?.completion_tokens);
    const cached = tokenCount(usage?.cached_tokens);
    const reasoning = tokenCount(usage?.reasoning_tokens);
    // Cache reads and reasoning are included in input and output respectively. Never add them to the total.
    const total = tokenCount(usage?.total_tokens) ?? (prompt !== null && completion !== null ? prompt + completion : null);
    for (const row of [sessionTotal, usageByFeature.get(feature), trackModel(call)]) {
        row.calls++;
        if (outcome !== LLM_CALL_OUTCOMES.ok) row.unsuccessful++;
        if ([prompt, completion, cached, reasoning, total].every(value => value === null)) row.missing++;
        else if (prompt === null || completion === null) row.partial++;
        if (prompt !== null) row.prompt = (row.prompt ?? 0) + prompt;
        if (completion !== null) row.completion = (row.completion ?? 0) + completion;
        if (cached !== null) row.cached = (row.cached ?? 0) + cached;
        if (reasoning !== null) row.reasoning = (row.reasoning ?? 0) + reasoning;
        if (total !== null) {
            row.totalTokens = (row.totalTokens ?? 0) + total;
            row.withTotal++;
        }
        if (Number.isFinite(costUsd) && costUsd >= 0) {
            row.costUsd = (row.costUsd ?? 0) + costUsd;
            row.priced++;
        }
    }
}

/**
 * Tells the listener a call finished. A listener that throws is logged and never fails the call.
 * @param {LlmCallFinished} call
 */
export function reportLlmCallFinished(call) {
    countCall(call);
    if (!llmCallFinishedListener) return;
    try {
        llmCallFinishedListener(call);
    } catch (error) {
        log.warn('VectFox: the listener for finished LLM calls failed:', error);
    }
}
