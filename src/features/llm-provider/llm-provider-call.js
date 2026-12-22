/**
 * ============================================================================
 * LLM PROVIDER CALL (shared)
 * ============================================================================
 * The chat-completions plumbing that VectFox's LLM features share
 * (eventbase-extractor.js, agentic-retrieval.js, lorebase-connection.js), on two
 * paths. Manual OpenRouter and vLLM: build the request body → POST through ST's
 * proxy → classify the response (auth / model-config / connection / generic).
 * A SillyTavern connection profile: check the profile → send through ST's
 * ConnectionManagerRequestService (sillytavern/connection-profiles.js) → classify
 * a failure (connection-profile-core.js). Both then extract the reply, read why
 * it stopped (completion-finish.js), and classify a reply with no text the same
 * way. Each call that was sent is reported once it ends, with the feature that
 * made it, and its request, on either path, is sent with a signal that carries
 * VectFox's mark while the PublicAPI page's switch is on (llm-call-report.js), and
 * that the caller's own signal cancels, as a timed run's end does (src/shared/timed-run.js).
 * Plus the LLM-output JSON-array parser both extraction features use.
 *
 * DESIGN — neutral core, feature policy at the edge.
 * This module throws ONE neutral error type (LlmCallError, carrying a `kind`).
 * Each caller keeps its own config resolution + pre-fetch presence checks
 * (whose messages legitimately differ per feature) and maps LlmCallError.kind
 * onto its own feature error class in a tiny catch. That keeps every feature's
 * error TYPES (EventBaseFatalError / …) and fatal-vs-retryable policy, while
 * the HTTP mechanics live here once.
 *
 * The wire path (fetch to /api/backends/chat-completions/generate) is tested in
 * tests/llm-provider-call.test.js.
 * ============================================================================
 */

import { reserveModelCall } from './model-spending.js';
import { getRequestHeaders } from '../../sillytavern/requests.js';
import {
    connectionProfileApi,
    connectionProfileReplyText,
    connectionProfileSource,
    connectionProfileStoresKey,
    findConnectionProfile,
    isConnectionManagerAvailable,
    isConnectionProfileSupported,
    sendConnectionProfileRequest,
} from '../../sillytavern/connection-profiles.js';
import { CONNECTION_PROFILE_PROVIDER } from '../../shared/constants.js';
import { getModelConfigErrorMessage } from '../../shared/model-http-errors.js';
import { describeUpstreamRejectionCauses, isConnectionError, notifyConnectionError, notifyUpstreamRejection } from '../../shared/model-config-notifier.js';
import { log } from '../../sillytavern/log.js';
import { completionCutReason, completionFinishReason, describeNoTextAnswer } from './completion-finish.js';
import { classifyConnectionProfileFailure, connectionProfileProblem, connectionProfileRequestShape, customIncludeBody, isProviderServerFailure } from './connection-profile-core.js';
import {
    LLM_CALL_CONNECTIONS, LLM_CALL_FEATURES, LLM_CALL_OUTCOMES, isLlmCallFeature, outcomeOfFailedCall, ownRequestSignal,
    reportLlmCallFinished,
} from './llm-call-report.js';
import { namesKeyProblem } from '../../shared/connection-profile-key-failure.js';
import { readErrorBody, redactKeyMaterial, redactUrl } from '../../shared/server-error-text.js';

/**
 * Neutral error from a shared LLM call. Callers switch on `kind` to map this
 * onto their own error class and fatal-vs-retryable policy.
 *
 * kinds:
 *  - 'auth'          401/403 (only when authBranch=true)
 *  - 'model_config'  getModelConfigErrorMessage matched (bad/retired model, etc.),
 *                    or the model returned reasoning with an empty answer
 *                    (see _budgetSpentWithoutAnswerDetail), or TauriTavern's text
 *                    says the key was refused — all fail on every call until the
 *                    user changes a setting, so all must be fatal
 *  - 'connection'    isConnectionError matched (endpoint unreachable)
 *  - 'http'          any other non-2xx
 *  - 'upstream_error' 2xx whose body is really an upstream failure ST downgraded
 *                    (see notifyUpstreamRejection) — NOT an empty completion; a
 *                    profile's request the provider refused is one too. A rejection
 *                    carries `rejectionCauses`; a provider's own server error does not
 *  - 'empty'         2xx but genuinely no assistant content and no error in the body;
 *                    its message says what the reply held (describeNoTextAnswer)
 *  - 'parse'         parseJsonArrayFromLlm could not find a usable array
 *  - 'circuit_open'  the per-(connection, model) breaker is open (see below); the call was never sent
 */
export class LlmCallError extends Error {
    /**
     * @param {string} message
     * @param {{kind: string, status?: number|null, provider?: string|null, rejectionCauses?: string|null,
     *        retryAfterMs?: number|null}} meta -
     *        rejectionCauses: for a request the provider rejected, what commonly causes that and where its full
     *        error is (describeUpstreamRejectionCauses), for a caller that names them once it is done; null otherwise.
     *        retryAfterMs: for `circuit_open`, how long the breaker still holds calls back; null otherwise
     */
    constructor(message, { kind, status = null, provider = null, rejectionCauses = null, retryAfterMs = null } = {}) {
        super(message);
        this.name = 'LlmCallError';
        this.kind = kind;
        this.status = status;
        this.provider = provider;
        this.rejectionCauses = rejectionCauses;
        this.retryAfterMs = retryAfterMs;
    }
}

// ---------------------------------------------------------------------------
// Circuit breaker: a repeated failure on one (connection, model) must not be
// paid for again on every turn. Opens after 5 consecutive classified failures
// for 60 s, then lets one half-open trial through; a `model_config` failure
// opens it at once, for the same 60 s: what corrects it (a key replaced under
// the same profile, a raised token limit) may show nowhere here, so only a
// trial finds it. A different model is a different key, and a profile whose
// source changed is caught by the fingerprint check at the gate. A success
// resets the streak. Only
// classified failures count (`http`/`upstream_error`/`connection`/`empty`/
// `parse`/`model_config`): a caller abort, a run's time limit, or a call's own
// timeout is no failure of the provider, so those never count — and a trial an
// abort ends merely frees the half-open slot. Keys mirror the model-call
// queues (model-call-queue.js): a profile by its ID, vLLM by its URL, any
// other manual provider by name — each plus the model.
// ---------------------------------------------------------------------------

const CIRCUIT_FAILURE_THRESHOLD = 5;
const CIRCUIT_COOLDOWN_MS = 60_000;
const CIRCUIT_COUNTED_KINDS = new Set(['http', 'upstream_error', 'connection', 'empty', 'parse', 'model_config']);

/** @type {Map<string, {fingerprint: string, failures: number, openUntil: number, trialInFlight: boolean}>} */
const circuitByKey = new Map();

/**
 * Forget every breaker, so the next call on each (connection, model) is sent at once. The settings panel calls it
 * when the user changes a chat connection or tests it (settings-panel/connection-rows.js): correcting the connection
 * must rearm a breaker its failures opened without waiting out the cooldown or changing the model. Tests call it too,
 * to isolate cases sharing this module.
 */
export function resetLlmCallCircuitBreakers() {
    circuitByKey.clear();
}

/**
 * The breaker key of a manual call: the connection as its model-call queue knows it, plus the model.
 * @param {string} provider
 * @param {string} [vllmUrl]
 * @param {string} [model]
 * @returns {string}
 */
function _circuitKeyOfManual(provider, vllmUrl, model) {
    const name = String(provider ?? '').toLowerCase();
    const connection = name === 'vllm' ? `vllm ${String(vllmUrl ?? '').trim()}` : name;
    return `${connection}|${String(model ?? '').trim()}`;
}

/**
 * Whether a call on this key may be sent. Throws a `circuit_open` LlmCallError — the call was never sent — while the
 * breaker is open; once the cooldown passes it admits exactly one trial until that trial ends.
 * @param {string} key
 * @param {string} fingerprint - Provider+model; a changed fingerprint starts a fresh breaker
 * @param {string} contextLabel
 * @param {string} modelLabel - The model as the branch names it, for the message
 * @param {string|null} provider
 * @returns {{key: string, trial: boolean}} The gate a sent call's outcome is recorded against
 * @throws {LlmCallError} With kind `circuit_open`
 */
function _circuitGate(key, fingerprint, contextLabel, modelLabel, provider) {
    let state = circuitByKey.get(key);
    if (!state || state.fingerprint !== fingerprint) {
        state = { fingerprint, failures: 0, openUntil: 0, trialInFlight: false };
        circuitByKey.set(key, state);
    }
    const refused = (reason, retryAfterMs) => new LlmCallError(
        `${contextLabel}: the circuit breaker is open for model "${modelLabel}" (${reason}); the call was not sent. `
        + 'Check the connection and model settings, then try again.',
        { kind: 'circuit_open', provider, retryAfterMs },
    );
    const nowMs = Date.now();
    if (state.openUntil > nowMs) {
        throw refused(`retry in ${Math.ceil((state.openUntil - nowMs) / 1000)} s`, state.openUntil - nowMs);
    }
    if (state.openUntil) {
        if (state.trialInFlight) throw refused('a trial call is already in progress', 0);
        state.trialInFlight = true;
        return { key, trial: true };
    }
    return { key, trial: false };
}

/**
 * Records how a sent call ended against its breaker gate: a success closes the breaker, a classified failure counts
 * toward opening it (a trial's failure or a `model_config` opens it at once for a cooldown), and anything
 * else — a caller abort, a timeout — only frees a half-open trial.
 * @param {{key: string, trial: boolean}|null} gate - From _circuitGate, null when no call was sent on this key
 * @param {Error|null} error - Null on success
 */
function _circuitRecord(gate, error) {
    if (!gate) return;
    const state = circuitByKey.get(gate.key);
    if (!state) return;
    if (!error) {
        circuitByKey.delete(gate.key);
        return;
    }
    if (!CIRCUIT_COUNTED_KINDS.has(error.kind)) {
        state.trialInFlight = false;
        return;
    }
    state.failures++;
    state.trialInFlight = false;
    if (gate.trial || error.kind === 'model_config' || state.failures >= CIRCUIT_FAILURE_THRESHOLD) {
        state.openUntil = Date.now() + CIRCUIT_COOLDOWN_MS;
    }
}

/** Human label for error messages. */
function _providerLabel(provider) {
    return (provider === 'vllm' || provider === 'custom') ? 'vLLM' : 'OpenRouter';
}

/**
 * Pull the upstream rejection text out of a 2xx response body, or null when the
 * body carries no error at all (a genuinely empty completion).
 *
 * Shapes seen in the wild, all HTTP 200:
 *   ST proxy → { error: { message: 'Bad Request' }, quota_error: false }
 *   OpenRouter → { error: { message: '…', code: … } }
 *   some gateways → { message: 'Bad Request' }
 *
 * @param {any} data - parsed response body
 * @returns {string|null}
 */
function _upstreamRejectionDetail(data) {
    const raw = data?.error?.message ?? data?.error ?? (data?.choices ? null : data?.message);
    if (!raw) return null;
    const text = (typeof raw === 'string' ? raw : JSON.stringify(raw)).replace(/\s+/g, ' ').trim();
    return text ? text.slice(0, 300) : null;
}

/**
 * Detect a reply where the model spent its whole token budget without producing
 * an answer — `content` is empty, but the choice is otherwise well-formed and
 * carries positive evidence that generation happened and ran out of room.
 *
 * MEASURED against deepseek/deepseek-v4-flash-0731 via OpenRouter, because the
 * shape reported in issue #14 ("everything in reasoning_content, content empty")
 * is NOT what this model actually sends. Its message object is exactly
 * {role, content, refusal} — no reasoning field at any setting. The thinking is
 * still generated and still billed; it is simply invisible:
 *
 *   max_tokens 2048, trivial 2-line excerpt → finish_reason "stop",
 *                                             completion 426, reasoning 322
 *   max_tokens 100,  same excerpt           → finish_reason "length",
 *                                             content "", reasoning 113
 *
 * So the reliable signal is finish_reason "length" with empty content, NOT the
 * presence of a reasoning field. Both are accepted here: providers that do expose
 * chain-of-thought (DeepSeek's direct API uses `reasoning_content`, OpenRouter
 * normalises to `reasoning`) hit the second branch.
 *
 * VectFox must NOT substitute thinking for the answer where it is visible.
 * Chain-of-thought is the model's scratch work, not output it committed to:
 * parsing it would mint events, chunks, or summaries the model never asserted.
 * This is a failure to report, never a source to fall back on.
 *
 * @param {any} data - parsed response body
 * @returns {{ finishReason: string|null, reasoningChars: number, reasoningTokens: number|null }|null}
 */
function _budgetSpentWithoutAnswerDetail(data) {
    const choice = data?.choices?.[0];
    if (!choice) return null;

    const finishReason = choice.finish_reason ?? null;
    const reasoning = String(choice.message?.reasoning_content ?? choice.message?.reasoning ?? '').trim();
    // Either the provider told us it hit the cap, or it handed us thinking in
    // place of a reply. Anything else is a genuinely empty completion.
    if (finishReason !== 'length' && !reasoning) return null;

    return {
        finishReason,
        reasoningChars: Array.from(reasoning).length,
        reasoningTokens: data?.usage?.completion_tokens_details?.reasoning_tokens ?? null,
    };
}

/**
 * Resolve the two request-shape switches every chat-completion call needs, from
 * the VectFox settings object the caller already holds.
 *
 * WHY THIS EXISTS — reasoning models (OpenAI's gpt-5 family, o1/o3/o4, and the
 * hosted variants built on them) reject the classic sampling parameters:
 *   - `temperature` other than the default 1 → HTTP 400 "Unsupported value:
 *     'temperature' does not support 0.2 with this model."
 *   - `max_tokens` at all → HTTP 400 "Unsupported parameter: 'max_tokens' is not
 *     supported with this model. Use 'max_completion_tokens' instead."
 * NOTHING ELSE IN THE STACK WILL FIX THIS FOR US — verified against SillyTavern
 * 1.18.0:
 *   - The server's /api/backends/chat-completions/generate handler is a raw
 *     passthrough for both sources VectFox uses: it copies `temperature`,
 *     `max_tokens` and `max_completion_tokens` verbatim out of the request body
 *     (src/endpoints/backends/chat-completions.js, the generic requestBody block).
 *   - ST's OWN client does perform exactly this rewrite —
 *     `generate_data.max_completion_tokens = generate_data.max_tokens; delete
 *     generate_data.max_tokens; … delete generate_data.temperature;` for /gpt-5/
 *     and /^(o1|o3|o4)/ (public/scripts/openai.js) — but only for its `gptSources`
 *     list: OPENAI, AZURE_OPENAI, OPENROUTER. `custom` is NOT in that list, and
 *     VectFox never goes through that client path anyway.
 * So VectFox reaching a reasoning model has to shape the body itself. This helper
 * mirrors what ST's client does for its own requests.
 *
 * These are deliberately USER-SET switches, not model-name sniffing: the model-id
 * list rots every time a vendor ships a name (ST's own regexes already carry
 * special cases for gpt-5-chat-latest and gpt-5.1–5.4), and VectFox sees arbitrary
 * ids from proxies and custom gateways where a name tells you nothing about the
 * API shape.
 *
 * Install-global on purpose. A single ST install talks to one chat endpoint family
 * across all four LLM features, so per-feature copies would be four ways to get the
 * same answer wrong.
 *
 * @param {object} [settings] - VectFox settings object
 * @returns {{sendTemperature: boolean, tokenLimitParameter: string}} spread straight
 *          into the postChatCompletion argument object
 */
export function resolveModelParameterStyle(settings = {}) {
    const configuredEffort = settings?.model_reasoning_effort;
    return {
        sendTemperature: settings?.should_send_temperature !== false,
        tokenLimitParameter: settings?.should_use_max_completion_tokens
            ? 'max_completion_tokens'
            : 'max_tokens',
        // 'default' omits the field for models whose own default is the only
        // working choice. The explicit efforts bound thinking; 'none' remains
        // the default because schema-filling earns nothing from reasoning.
        // The boolean fallback keeps saved settings from the former two-way
        // switch working: true/undefined = 'none', false = 'minimal'.
        reasoningEffort: configuredEffort === 'default'
            ? null
            : configuredEffort || (settings?.should_disable_thinking !== false ? 'none' : 'minimal'),
    };
}

/**
 * POST a chat-completion through SillyTavern's proxy and return the assistant
 * content. Handles both providers (OpenRouter and vLLM/custom route through the
 * same `/api/backends/chat-completions/generate` proxy — the real key is read
 * server-side; the client only holds a masked presence indicator).
 *
 * Presence checks for api-key / url / model are the CALLER's job (they own the
 * feature-specific "where to set it" message) and must run before this.
 *
 * @param {object}   opts
 * @param {string}   opts.feature            the feature the call is made for, one of LLM_CALL_FEATURES; the report
 *        of the call, sent once it ends, names it, and so does the mark on its request's signal
 * @param {Array<{role: string, content: string}>} opts.messages
 * @param {string}   opts.model
 * @param {string}   opts.provider           'openrouter' | 'vllm'
 * @param {string}   [opts.vllmUrl]          raw base URL for custom/vLLM (sent as custom_url)
 * @param {number}   opts.maxTokens
 * @param {number}   opts.temperature        omitted from the request when sendTemperature is false
 * @param {number}   opts.timeoutMs
 * @param {object}   [opts.responseFormat]   e.g. { type: 'json_object' }
 * @param {string}   opts.contextLabel       feature label for error text ('EventBase', …)
 * @param {boolean}  [opts.authBranch=true]  give 401/403 a dedicated 'auth' error
 * @param {boolean}  [opts.shouldNotifyProviderFailure=true] let this shared call raise the
 *        de-duped toast for provider failures (unreachable endpoint, upstream rejection).
 *        Pass false when the CALLER owns its own error surfacing, as LoreBase and Test connection do.
 * @param {boolean}  [opts.shouldNotifyUpstreamRejection=true] false turns off only the rejection
 *        toast, for a caller that sends a rejected request again and names what still fails once it
 *        is done, as EventBase extraction does; an unreachable endpoint still raises its toast.
 * @param {boolean}  [opts.sendTemperature=true] false = don't send `temperature` at all
 *        (reasoning models accept only their own default). From resolveModelParameterStyle.
 * @param {string}   [opts.tokenLimitParameter='max_tokens'] body key for the output-token
 *        cap — 'max_completion_tokens' for reasoning models. From resolveModelParameterStyle.
 * @param {string|null} [opts.reasoningEffort=null] sent as `reasoning_effort` when set, and
 *        on the vLLM/custom route inside `custom_include_body` as well; 'none' turns a
 *        reasoning model's thinking off entirely. From resolveModelParameterStyle.
 * @param {string} [opts.connectionProfileId] the profile a CONNECTION_PROFILE_PROVIDER call runs on
 * @param {string} [opts.connectionProfilePage] the page that chooses that profile, named when it cannot be used
 * @param {AbortSignal|null} [opts.signal] cancels the call beside its own time limit: its step's signal in a timed run.
 *        A call it cancelled throws the signal's reason, raises no toast and is reported `cancelled`; one it had
 *        cancelled already sends nothing and is not reported
 * @returns {Promise<{content: string, finishReason: string|null, cutReason: string|null, usage: object|null, data: any}>}
 *          `cutReason` says why the provider cut a reply that has text, null when the model finished it. The caller
 *          decides what a cut reply is worth, since only it knows whether part of its answer is any use.
 * @throws {LlmCallError} With kind `circuit_open`, without sending anything, while the breaker of this
 *         (connection, model) is open after repeated classified failures (a `model_config` failure opens it at once)
 * @throws {TypeError} When `feature` is not one of LLM_CALL_FEATURES
 */
export async function postChatCompletion({
    feature,
    messages,
    model,
    provider,
    vllmUrl = '',
    maxTokens,
    temperature,
    timeoutMs,
    responseFormat = null,
    contextLabel,
    authBranch = true,
    shouldNotifyProviderFailure = true,
    shouldNotifyUpstreamRejection = true,
    sendTemperature = true,
    tokenLimitParameter = 'max_tokens',
    reasoningEffort = null,
    connectionProfileId = '',
    connectionProfilePage = '',
    signal = null,
}) {
    if (!isLlmCallFeature(feature)) {
        throw new TypeError(`postChatCompletion: feature '${feature}' is not one an LLM call reports (${Object.values(LLM_CALL_FEATURES).join(', ')})`);
    }
    signal?.throwIfAborted();
    // What the route sent, filled in as it sends: the connection the request left on, the tokens and finish of any
    // reply read, and the breaker gate the call was sent through (null until the gate lets it send).
    const sending = { route: null, sentAt: 0, usage: null, finishReason: null, cutReason: null, breaker: null };
    let settle;
    try {
        const reservation = reserveModelCall(signal);
        if (reservation) {
            settle = await reservation;
            signal?.throwIfAborted();
        }
        const result = provider === CONNECTION_PROFILE_PROVIDER
            ? await _postOnConnectionProfile({
                feature, messages, maxTokens, temperature, timeoutMs, responseFormat, contextLabel,
                shouldNotifyProviderFailure, shouldNotifyUpstreamRejection, sendTemperature, tokenLimitParameter,
                reasoningEffort, connectionProfileId, connectionProfilePage, signal,
            }, sending)
            : await _postOnManualConnection({
                feature, messages, model, provider, vllmUrl, maxTokens, temperature, timeoutMs, responseFormat,
                contextLabel, authBranch, shouldNotifyProviderFailure, shouldNotifyUpstreamRejection, sendTemperature,
                tokenLimitParameter, reasoningEffort, signal,
            }, sending);
        _circuitRecord(sending.breaker, null);
        _reportSentCall(feature, sending, LLM_CALL_OUTCOMES.ok);
        return result;
    } catch (error) {
        if (error?.kind === 'budget') throw new LlmCallError(error.message, { kind: 'budget', provider });
        _circuitRecord(sending.breaker, error);
        _reportSentCall(feature, sending, outcomeOfFailedCall(error, signal));
        throw error;
    } finally {
        if (settle) await settle(sending.route ? sending.costUsd : 0);
    }
}

/**
 * Reports a call once it ends, if it was sent. The tokens the reply spent on reasoning, its finish reason and why
 * the provider cut it ride along only when the reply carried them, so a tracker can tell thinking from an answer
 * and a cut reply reported `ok` from a finished one.
 * @param {string} feature
 * @param {{route: object|null, sentAt: number, usage: object|null, finishReason: string|null, cutReason: string|null}} sending
 * @param {string} outcome - One of LLM_CALL_OUTCOMES
 */
function _reportSentCall(feature, sending, outcome) {
    if (!sending.route) return;
    const reasoningTokens = sending.usage?.reasoning_tokens ?? null;
    reportLlmCallFinished({
        feature,
        ...sending.route,
        durationMs: Math.round(performance.now() - sending.sentAt),
        outcome,
        usage: sending.usage,
        ...(sending.costUsd != null ? { costUsd: sending.costUsd } : {}),
        ...(reasoningTokens != null ? { reasoningTokens } : {}),
        ...(sending.finishReason ? { finishReason: sending.finishReason } : {}),
        ...(sending.cutReason ? { cutReason: sending.cutReason } : {}),
    });
}

/**
 * The manual branch of postChatCompletion: OpenRouter, or vLLM and Custom at their URL, through SillyTavern's proxy, on
 * the signal ownRequestSignal makes. A request the caller's signal cancelled rejects with the signal's reason.
 */
async function _postOnManualConnection({
    feature, messages, model, provider, vllmUrl, maxTokens, temperature, timeoutMs, responseFormat, contextLabel,
    authBranch, shouldNotifyProviderFailure, shouldNotifyUpstreamRejection, sendTemperature, tokenLimitParameter,
    reasoningEffort, signal,
}, sending) {
    const label = _providerLabel(provider);

    // SillyTavern's own field, which its server ignores here. Without it TauriTavern writes a failure as an assistant
    // reply, with HTTP 200; with it, a failure is one (see _throwForFailedRequest).
    const body = { type: 'quiet', model, messages, [tokenLimitParameter]: maxTokens };
    if (sendTemperature) body.temperature = temperature;
    if (responseFormat) body.response_format = responseFormat;
    // Top-level OpenAI-standard field, NOT OpenRouter's `reasoning` object, which
    // SillyTavern's proxy strips. Measured on the real EventBase prompt:
    // deepseek-v4-flash went 153.5s / 1632 reasoning tokens → 6.7s / 0, and
    // gpt-5.6-luna 29.5s / 1034 → 3.0s / 0, both still extracting correctly.
    // Harmless on models that never think (gpt-4o-mini accepted it without error),
    // so it needs no per-model gate.
    if (reasoningEffort) body.reasoning_effort = reasoningEffort;

    // On its custom route ST forwards the top-level field only for the model ids in
    // OPENAI_REASONING_EFFORT_MODELS, and silently drops it for the rest: gateway ids
    // and models newer than the list, such as gpt-6-luna, would keep thinking with the
    // switch on. ST merges `custom_include_body` into the upstream request for any
    // model. The top-level field stays because, for a listed model, ST applies it after
    // that merge and maps it to the value that model accepts.
    const requestBody = (provider === 'vllm' || provider === 'custom')
        ? {
            chat_completion_source: 'custom',
            custom_url: vllmUrl,
            ...body,
            ...(reasoningEffort
                ? { custom_include_body: customIncludeBody(reasoningEffort, model) }
                : {}),
        }
        : { chat_completion_source: 'openrouter', ...body };

    sending.breaker = _circuitGate(
        _circuitKeyOfManual(provider, vllmUrl, model),
        `${String(provider ?? '').toLowerCase()}|${String(model ?? '').trim()}`,
        contextLabel, model, provider,
    );
    sending.route = { connection: LLM_CALL_CONNECTIONS.manual, profileName: null, provider, model: model || null };
    sending.sentAt = performance.now();
    const response = await fetch('/api/backends/chat-completions/generate', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify(requestBody),
        signal: ownRequestSignal(timeoutMs, feature, signal),
    });

    const failed = { contextLabel, label, model, provider, vllmUrl, authBranch, shouldNotifyProviderFailure };
    if (!response.ok) {
        _throwForFailedRequest({ ...failed, status: response.status, errText: await readErrorBody(response, response.statusText) });
    }

    const data = await response.json();
    const hostError = _errorWrittenAsReply(data);
    if (hostError !== null) _throwForFailedRequest({ ...failed, status: HOST_FAILURE_STATUS, errText: hostError });
    _recordReply(sending, data);
    const content = data?.choices?.[0]?.message?.content?.trim() || null;

    if (!content) {
        _throwForReplyWithoutText({
            data, status: response.status, contextLabel, label, model, provider, maxTokens, temperature,
            sendTemperature, tokenLimitParameter, reasoningEffort, shouldNotifyProviderFailure, shouldNotifyUpstreamRejection,
        });
    }

    return _completionResult(content, data, { contextLabel, label, model });
}

// TauriTavern answers every failed quiet request with this status, whatever the provider's was. Its text then states the
// provider's status ("OpenRouter endpoint failed with status 503: …"), except for a 400, 401 or 403.
const HOST_FAILURE_STATUS = 502;
const STATED_STATUS = /\bfailed with status (\d{3})\b/i;

// OpenRouter's words for a key it does not know, which would otherwise read as a wrong model.
const UNKNOWN_KEY_OWNER = /\buser not found\b/i;

// TauriTavern's codes for a server it could not reach: the text beside them is in the user's language.
const HOST_UNREACHABLE = /"code":\s*"network\.(connect_failed|proxy_failed|dns_failed|tls_failed|redirect_rejected)"/;

/**
 * The error TauriTavern wrote as an assistant reply, with HTTP 200 and finish_reason "stop", or null for a real reply.
 * It does so for a request that is not `quiet`; the first line is a label in the user's language.
 * @param {any} data - The parsed reply
 * @returns {string|null}
 */
function _errorWrittenAsReply(data) {
    if (!String(data?.id ?? '').startsWith('tauritavern-error-')) return null;
    const text = String(data.choices?.[0]?.message?.content ?? '');
    return redactKeyMaterial(text.slice(text.indexOf('\n') + 1).trim());
}

/**
 * Throw for a request that failed on a manual connection, with the kind its callers act on. Behind a 502 that states no
 * provider status, the text alone tells an unreachable server, a refused key and a wrong model apart. That refused key
 * is model_config, as on a profile: the kind that raises the sticky toast and pauses auto-sync, where auth is silent.
 *
 * @param {object} failure
 * @param {number} failure.status - The HTTP status of the answer
 * @param {string} failure.errText - Its body, with anything key-shaped removed
 * @throws {LlmCallError}
 */
function _throwForFailedRequest({ status, errText, contextLabel, label, model, provider, vllmUrl, authBranch, shouldNotifyProviderFailure }) {
    const stated = status === HOST_FAILURE_STATUS ? Number(STATED_STATUS.exec(errText)?.[1] ?? 0) : status;
    const isToldByText = stated === 0;
    // A provider that gave a status was reached, whatever its own text says of a connection behind it.
    const isUnreachable = (isToldByText || status !== HOST_FAILURE_STATUS) && (isConnectionError(errText) || HOST_UNREACHABLE.test(errText));

    if (authBranch && (stated === 401 || stated === 403)) {
        throw new LlmCallError(
            `${contextLabel}: ${label} authentication failed (${stated}). Check your API key.`,
            { kind: 'auth', status, provider },
        );
    }

    // Not for a server not reached: its URL, in the text, can hold any of these words.
    if (isToldByText && !isUnreachable && (namesKeyProblem(errText) || UNKNOWN_KEY_OWNER.test(errText))) {
        log.warn(`[${contextLabel}] ${label} refused the API key: ${errText.slice(0, 300)}`);
        throw new LlmCallError(`${contextLabel}: ${label} refused the API key. Check your API key.`, { kind: 'model_config', status, provider });
    }

    const modelConfigError = isToldByText && isUnreachable ? null : getModelConfigErrorMessage({
        contextLabel, provider: label, model, status: stated || status, responseText: errText, enforceStatusGate: !isToldByText,
    });
    if (modelConfigError) {
        throw new LlmCallError(modelConfigError, { kind: 'model_config', status, provider });
    }

    if (isUnreachable) {
        const shownUrl = vllmUrl ? redactUrl(vllmUrl) : '';
        if (shouldNotifyProviderFailure) notifyConnectionError(contextLabel, shownUrl || null, errText);
        throw new LlmCallError(
            `${contextLabel}: couldn't reach ${shownUrl || label} — ${errText}`,
            { kind: 'connection', status, provider },
        );
    }

    throw new LlmCallError(
        `${contextLabel}: ${label} HTTP ${status}: ${String(errText).slice(0, 300)}`,
        { kind: 'http', status, provider },
    );
}

/**
 * Whether a chat consumer can run on its connection profile, with the profile when it can (connection plan §4): one
 * check, which the consumers run before a call and the profile branch runs again in case the profile changed since.
 *
 * @param {string} profileId
 * @param {{feature: string, page: string}} where - The feature, for messages, and the page that chooses its profile
 * @returns {{ok: true, profile: object, api: string, source: string|null, storesKey: boolean} | {ok: false, reason: string}}
 */
export function checkConnectionProfile(profileId, { feature, page }) {
    const isManagerAvailable = isConnectionManagerAvailable();
    const profile = isManagerAvailable ? findConnectionProfile(profileId) : null;
    const isSupported = Boolean(profile) && isConnectionProfileSupported(profile);
    const api = isSupported ? connectionProfileApi(profile) : null;
    const reason = connectionProfileProblem({ feature, page, profileId, isManagerAvailable, profile, isSupported, api });
    return reason
        ? { ok: false, reason }
        : { ok: true, profile, api, source: connectionProfileSource(profile), storesKey: connectionProfileStoresKey(profile) };
}

/**
 * What a chat consumer's profile readout shows: why the profile cannot be used, or its name, SillyTavern API and model
 * and whether it stores a key. The same check as a call, so the readout and the run say the same.
 *
 * @param {string} profileId
 * @param {{feature: string, page: string}} where
 * @returns {{problem: string}|{problem: '', name: string, api: string, model: string, storesKey: boolean}}
 */
export function describeChatConnectionProfile(profileId, { feature, page }) {
    const check = checkConnectionProfile(profileId, { feature, page });
    if (!check.ok) return { problem: check.reason };
    const { profile, storesKey } = check;
    return { problem: '', name: profile.name || '(unnamed)', api: String(profile.api ?? ''), model: String(profile.model ?? '').trim(), storesKey };
}

/**
 * A connection as a timed run names the model call that goes over it (src/shared/timed-run.js): the provider and model
 * on a manual connection, the profile's name and model on a SillyTavern connection profile.
 *
 * @param {{provider: string, model?: string, connectionProfileId?: string}} connection - From resolveLlmConnection
 * @returns {string}
 */
export function llmConnectionLabel(connection) {
    const model = String(connection.model ?? '').trim();
    if (connection.provider === CONNECTION_PROFILE_PROVIDER) {
        const profile = isConnectionManagerAvailable() ? findConnectionProfile(connection.connectionProfileId) : null;
        const name = `profile "${profile?.name || '(unnamed)'}"`;
        return model ? `${name} (${model})` : name;
    }
    return model ? `${connection.provider} (${model})` : connection.provider;
}

/**
 * The profile branch of postChatCompletion: SillyTavern sends the request on the profile, with its URL and key, and
 * VectFox sends only its messages, the closed set of override keys and the signal ownRequestSignal makes, which
 * SillyTavern hands to its fetch as is. A failure is classified by the rules of connection plan §4; a reply with no
 * text goes through the manual path's own handling. A request the caller's signal cancelled rejects with the signal's
 * reason, unclassified: SillyTavern wraps the cancel as a failed request, which is no failure of the profile.
 */
async function _postOnConnectionProfile({
    feature, messages, maxTokens, temperature, timeoutMs, responseFormat, contextLabel, shouldNotifyProviderFailure,
    shouldNotifyUpstreamRejection, sendTemperature, tokenLimitParameter, reasoningEffort, connectionProfileId,
    connectionProfilePage, signal,
}, sending) {
    const check = checkConnectionProfile(connectionProfileId, { feature: contextLabel, page: connectionProfilePage || 'VectFox' });
    if (!check.ok) throw new LlmCallError(check.reason, { kind: 'model_config', provider: CONNECTION_PROFILE_PROVIDER });

    const { profile, api, source, storesKey } = check;
    const label = `profile "${profile.name}"`;
    const model = profile.model || '(the server\'s)';
    const request = connectionProfileRequestShape({ api, source, model: profile.model || '', maxTokens, temperature, sendTemperature, tokenLimitParameter, reasoningEffort, responseFormat });
    log.verbose(`[${contextLabel}] profile call source=${source || api} model=${profile.model || '(server default)'} reasoningEffort=${reasoningEffort ?? '(model default)'} overrides=${Object.keys(request.overridePayload).join(',') || '(none)'}${request.overridePayload.custom_include_body ? ` custom_include_body=${request.overridePayload.custom_include_body}` : ''}`);

    sending.breaker = _circuitGate(
        `profile ${connectionProfileId}|${String(profile.model ?? '').trim()}`,
        `${source || api || CONNECTION_PROFILE_PROVIDER}|${String(profile.model ?? '').trim()}`,
        contextLabel, model, CONNECTION_PROFILE_PROVIDER,
    );
    sending.route = { connection: LLM_CALL_CONNECTIONS.profile, profileName: profile.name || null, provider: source || api || null, model: profile.model || null };
    sending.sentAt = performance.now();
    let data;
    try {
        data = await sendConnectionProfileRequest(profile, messages, request.maxTokens, {
            signal: ownRequestSignal(timeoutMs, feature, signal), overridePayload: request.overridePayload,
        });
    } catch (error) {
        if (signal?.aborted) throw signal.reason;
        const failure = classifyConnectionProfileFailure(error, { feature: contextLabel, profileName: profile.name, model, storesKey });
        if (failure.kind === 'rethrow') throw failure.cause;
        log.warn(`[${contextLabel}] ${failure.message}`);
        if (shouldNotifyProviderFailure && failure.kind === 'connection') notifyConnectionError(contextLabel, label, failure.detail);
        const isRejection = failure.kind === 'upstream_error' && !failure.isServerFailure;
        if (shouldNotifyProviderFailure && shouldNotifyUpstreamRejection && isRejection) notifyUpstreamRejection(contextLabel, model, failure.detail);
        throw new LlmCallError(failure.message, {
            kind: failure.kind, provider: CONNECTION_PROFILE_PROVIDER, rejectionCauses: isRejection ? describeUpstreamRejectionCauses() : null,
        });
    }

    _recordReply(sending, data);
    const content = connectionProfileReplyText(profile, data).trim() || null;
    if (!content) {
        _throwForReplyWithoutText({
            data, status: null, contextLabel, label, model, provider: CONNECTION_PROFILE_PROVIDER,
            maxTokens, temperature, sendTemperature, tokenLimitParameter, reasoningEffort, shouldNotifyProviderFailure,
            shouldNotifyUpstreamRejection,
        });
    }
    return _completionResult(content, data, { contextLabel, label, model });
}

/**
 * What a reply with text returns: the text, its finish reason, why the provider cut it if it did, its token counts
 * and the raw body. A cut is logged here, on both paths.
 */
function _completionResult(content, data, { contextLabel, label, model }) {
    const cutReason = completionCutReason(data) || null;
    if (cutReason) {
        log.warn(`[${contextLabel}] ${label} cut the reply from model "${model}" short, with finish reason ${cutReason}, after ${Array.from(content).length} characters.`);
    }

    return {
        content,
        finishReason: completionFinishReason(data) || null,
        cutReason,
        usage: _usageOf(data),
        data,
    };
}

// Preserve reported usage even when a provider returns a billed reply without usable text.
function _recordReply(sending, data) {
    sending.usage = _usageOf(data);
    sending.finishReason = completionFinishReason(data) || null;
    sending.cutReason = completionCutReason(data) || null;
    const cost = data?.usage?.cost;
    if (sending.route.provider === 'openrouter' && Number.isFinite(cost) && cost >= 0) sending.costUsd = cost;
}

/**
 * The tokens a reply reports, null when it reports none. cached_tokens: of the prompt's tokens, those the provider
 * read from its cache, where it reports them. reasoning_tokens: of the completion's tokens, those spent on
 * reasoning the provider did not return as an answer, where it reports them.
 * @param {any} data - The parsed reply
 * @returns {{prompt_tokens: number|null, completion_tokens: number|null, total_tokens: number|null,
 *   cached_tokens: number|null, reasoning_tokens: number|null}|null}
 */
function _usageOf(data) {
    return data?.usage ? {
        prompt_tokens: data.usage.prompt_tokens ?? null,
        completion_tokens: data.usage.completion_tokens ?? null,
        total_tokens: data.usage.total_tokens ?? null,
        cached_tokens: data.usage.prompt_tokens_details?.cached_tokens ?? null,
        reasoning_tokens: data.usage.completion_tokens_details?.reasoning_tokens ?? null,
    } : null;
}

/**
 * Throw for a reply that carries no text, on either path: a token budget spent before the answer, a model error or an
 * upstream rejection in the body, or a reply with no text, whose message names its finish reason, a refusal and its
 * token counts. Each with the kind its callers act on.
 *
 * @param {object} reply
 * @param {any} reply.data - The parsed reply
 * @param {number|null} reply.status - The HTTP status from ST, null on a profile (sendRequest keeps none)
 * @param {string} reply.label - The provider's or profile's name, for messages
 * @throws {LlmCallError}
 */
function _throwForReplyWithoutText({
    data, status, contextLabel, label, model, provider, maxTokens, temperature,
    sendTemperature, tokenLimitParameter, reasoningEffort, shouldNotifyProviderFailure, shouldNotifyUpstreamRejection,
}) {
    const fromSillyTavern = status == null ? 'from SillyTavern' : `HTTP ${status} from ST`;

    // Checked FIRST, ahead of the text classifiers below: this is a precise
    // structural test on the choice itself, whereas those match substrings
    // over a body that — when a model does expose its thinking — carries the
    // model's own prose and could trip them by coincidence.
    //
    // Classified as 'model_config' rather than 'empty' so every caller treats
    // it the way it already treats a bad model: abort the run and show the
    // invalid-model popup. A token cap too small for the model's thinking
    // fails identically on every window, so the per-window skip that 'empty'
    // buys just burns the whole chat in silence and then reports success
    // (issue #14).
    const noAnswer = _budgetSpentWithoutAnswerDetail(data);
    if (noAnswer) {
        // Spell out where the budget went, since with a model that hides its
        // thinking the token counts are the ONLY evidence the user can see.
        const spent = noAnswer.reasoningTokens != null
            ? `${noAnswer.reasoningTokens} of them on reasoning the provider did not return`
            : (noAnswer.reasoningChars
                ? `${noAnswer.reasoningChars} characters of it on chain-of-thought`
                : 'all of them before the answer began');
        log.warn(
            `[${contextLabel}] ${label} model "${model}" produced no answer: finish_reason `
            + `"${noAnswer.finishReason}", empty content, ${tokenLimitParameter}=${maxTokens}, `
            + `reasoning_tokens=${noAnswer.reasoningTokens ?? 'n/a'}, reasoning_chars=${noAnswer.reasoningChars}.`,
        );
        throw new LlmCallError(
            `${contextLabel}: model "${model}" used its entire ${maxTokens}-token limit without answering `
            + `(finish_reason "${noAnswer.finishReason}") — spending ${spent}. Raise the ${contextLabel} token `
            + `limit, or pick a model that does not think before replying. `
            + (reasoningEffort === 'none' && noAnswer.reasoningTokens > 0
                ? 'Reasoning was requested off, but the provider reported reasoning tokens. ' : '')
            + `VectFox cannot use chain-of-thought `
            + `as output — it is the model's scratch work, not an answer it stands behind.`,
            { kind: 'model_config', status, provider },
        );
    }

    // OpenRouter (and ST's proxy) sometimes return HTTP 200 with the error in
    // the BODY (e.g. a retired model → {"error":{...}} with no choices). Re-run
    // the model-config classifier on the body so that surfaces as model_config
    // rather than a bland "empty" skip.
    const bodyText = data?.error ? JSON.stringify(data.error) : JSON.stringify(data || {});
    const modelConfigError = getModelConfigErrorMessage({
        contextLabel, provider: label, model, status, responseText: bodyText, enforceStatusGate: false,
    });
    if (modelConfigError) {
        throw new LlmCallError(modelConfigError, { kind: 'model_config', status, provider });
    }

    // A 200 carrying `error.message` is NOT an empty reply — it is an upstream
    // rejection that ST's proxy downgraded to 200 while keeping only the status
    // text (see notifyUpstreamRejection for the exact upstream code path). The
    // classifier above can't catch it because "Bad Request" names no cause.
    // Treating it as 'empty' is what made a wrong key, an unsupported parameter,
    // and a refused prompt all look like "the model said nothing".
    const upstreamDetail = _upstreamRejectionDetail(data);
    if (upstreamDetail && !data?.quota_error && isProviderServerFailure(upstreamDetail)) {
        log.warn(
            `[${contextLabel}] ${label} had a server error on model "${model}" (${fromSillyTavern}, `
            + `upstream status text "${upstreamDetail}"). The request was not at fault.`,
        );
        log.trace(`[${contextLabel}] ${label} server error on model "${model}". Raw body: ${bodyText.slice(0, 500)}`);
        throw new LlmCallError(
            `${contextLabel}: ${label} had a server error on model "${model}" — ${upstreamDetail}`,
            { kind: 'upstream_error', status, provider },
        );
    }
    if (upstreamDetail) {
        const isQuotaError = Boolean(data?.quota_error);
        if (shouldNotifyProviderFailure && shouldNotifyUpstreamRejection) {
            notifyUpstreamRejection(contextLabel, model, upstreamDetail, isQuotaError);
        }
        // ST forwards only the upstream STATUS TEXT ("Bad Request"), which names
        // no cause, so print the request-shape switches alongside it — they are
        // the parameters a model rejects while accepting the same prompt, and
        // the user can act on every one of them from the Core page.
        const shapeSent = [
            `reasoning_effort=${reasoningEffort ?? '(not sent)'}`,
            `${tokenLimitParameter}=${maxTokens}`,
            `temperature=${sendTemperature ? temperature : '(not sent)'}`,
        ].join(', ');
        log.warn(
            `[${contextLabel}] ${label} rejected the request for model "${model}" (${fromSillyTavern}, `
            + `upstream status text "${upstreamDetail}"). Request shape sent: ${shapeSent}. ST forwards only the status `
            + `text, so the provider's full error is in the SillyTavern server console. A model can reject any of these `
            + `values: try "Use max_completion_tokens", "Send temperature" and "Reasoning effort" `
            + `in Core → EventBase model.`,
        );
        log.trace(`[${contextLabel}] ${label} rejected model "${model}". Raw body: ${bodyText.slice(0, 500)}`);
        throw new LlmCallError(
            `${contextLabel}: ${label} rejected the request for model "${model}" — ${upstreamDetail}`,
            { kind: 'upstream_error', status, provider, rejectionCauses: describeUpstreamRejectionCauses(isQuotaError) },
        );
    }

    const held = describeNoTextAnswer(data);
    log.warn(`[${contextLabel}] ${label} returned no text for model "${model}" (${fromSillyTavern}): ${held}.`);
    log.trace(`[${contextLabel}] ${label} returned no text for model "${model}". Raw body: ${bodyText.slice(0, 500)}`);
    throw new LlmCallError(
        `${contextLabel}: ${label} returned no text for model "${model}" — ${held}`,
        { kind: 'empty', status, provider },
    );
}

// ---------------------------------------------------------------------------
// LLM JSON-array parsing
// ---------------------------------------------------------------------------

/**
 * Visit, in order, each character of `text` from `startIndex` that lies outside a
 * string literal — the one string state machine the JSON scans share (this
 * module's balanced segments, EventBase's truncated-reply check, Agent Mode's
 * first-balanced-JSON extraction): a `"` outside a string opens one, inside a
 * string a backslash escapes the next character and an unescaped `"` closes it.
 * Characters inside strings, and the opening/closing quotes themselves, never
 * reach `visitChar`, so a bracket inside a summary cannot open or close anything
 * in the caller's own bracket accounting. Returning false from `visitChar`
 * stops the scan early.
 * @param {string} text
 * @param {number} startIndex
 * @param {(ch: string, index: number) => boolean|void} visitChar
 */
export function scanOutsideStrings(text, startIndex, visitChar) {
    let inString = false;
    let escaped = false;
    for (let i = startIndex; i < text.length; i++) {
        const ch = text[i];
        if (inString) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
            continue;
        }
        if (ch === '"') { inString = true; continue; }
        if (visitChar(ch, i) === false) break;
    }
}

/**
 * Parse a JSON array of records out of raw LLM output, tolerating the usual
 * mess: code fences, NDJSON object-per-line, prose around the array, and
 * top-level object streams. Prefers the first candidate array with an item
 * carrying one of `identKeys` (so property arrays like "items":[] aren't mistaken
 * for the top-level record array, and a junk first item doesn't sink the records
 * behind it); falls back to an empty array for a legit "nothing found" response
 * — but never when an object-bearing candidate went unrecognised, which is a
 * failed read, not an empty one.
 *
 * EventBase and LoreBase both read their records with it, each naming the
 * keys that mark a real record. Throws LlmCallError{kind:'parse'} on unrecoverable
 * output; the caller maps it to its own extraction error.
 *
 * @param {string} raw
 * @param {object} [opts]
 * @param {string}   [opts.label='LLM']     label for trace logs / error text
 * @param {number}   [opts.index=-1]        batch/window index for logs
 * @param {string}   [opts.range='']        extra locator (e.g. message range)
 * @param {string[]} [opts.identKeys=['name']] keys that identify a real record
 * @returns {unknown[]}
 * @throws {LlmCallError}
 */
export function parseJsonArrayFromLlm(raw, { label = 'LLM', index = -1, range = '', identKeys = ['name'] } = {}) {
    let text = (raw || '').trim();
    const rangeStr = range ? ` ${range}` : '';

    log.domain('raw_llm', 'trace', `[${label}] Parser window=${index}${rangeStr}: raw length=${text.length}, preview:`, text.slice(0, 150));

    if (text.startsWith('```')) {
        text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    }

    if (!text) {
        throw new LlmCallError('Empty LLM response', { kind: 'parse' });
    }

    /** @type {unknown[][]} */
    const candidates = [];

    // 1) Direct parse.
    try {
        const direct = JSON.parse(text);
        if (Array.isArray(direct)) candidates.push(direct);
        if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
            if (Object.keys(direct).length === 0) candidates.push([]);
            const wrappedArr = Object.values(direct).find(v => Array.isArray(v));
            if (Array.isArray(wrappedArr)) candidates.push(wrappedArr);
        }
    } catch {
        // Continue with extraction-based parsing.
    }

    // 2) NDJSON / object-per-line.
    if (text.includes('\n')) {
        const lines = text.split('\n').map(l => l.trim())
            .filter(l => l.length > 0 && l.startsWith('{') && l.endsWith('}'));
        if (lines.length > 0) {
            try {
                candidates.push(lines.map(line => JSON.parse(line)));
            } catch {
                // Ignore and continue.
            }
        }
    }

    // Balanced [start, end] segments of one bracket pair, string-aware: a
    // bracket inside a quoted string (a summary holding ] or }) neither opens
    // nor closes a segment.
    const balancedSegments = (region, openCh, closeCh) => {
        /** @type {Array<[number, number]>} */
        const segments = [];
        let depth = 0;
        let start = -1;
        scanOutsideStrings(region, 0, (ch, i) => {
            if (ch === openCh) {
                if (depth === 0) start = i;
                depth++;
            } else if (ch === closeCh && depth > 0) {
                depth--;
                if (depth === 0 && start !== -1) {
                    segments.push([start, i]);
                    start = -1;
                }
            }
        });
        return segments;
    };

    // 3) Every balanced [ ... ] slice.
    for (let i = 0; i < text.length; i++) {
        if (text[i] !== '[') continue;
        const [segment] = balancedSegments(text.slice(i), '[', ']');
        if (!segment) continue;
        try {
            const parsed = JSON.parse(text.slice(i, i + segment[1] + 1));
            if (Array.isArray(parsed)) candidates.push(parsed);
        } catch {
            // Keep scanning.
        }
    }

    // 4) Top-level object stream (first '{' … last '}').
    /** @type {unknown[]|null} */
    let streamCandidate = null;
    const firstBrace = text.indexOf('{');
    const lastBrace = text.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
        const objectRegion = text.slice(firstBrace, lastBrace + 1);
        const stream = [];
        for (const [start, end] of balancedSegments(objectRegion, '{', '}')) {
            try {
                const obj = JSON.parse(objectRegion.slice(start, end + 1));
                if (obj && typeof obj === 'object' && !Array.isArray(obj)) stream.push(obj);
            } catch {
                // Skip malformed object parts.
            }
        }
        if (stream.length > 0) {
            streamCandidate = stream;
            candidates.push(stream);
        }
    }

    const isPlainObject = item => !!item && typeof item === 'object' && !Array.isArray(item);
    // Any item may carry the identKey: a junk or placeholder first item must not
    // sink the records behind it (the callers validate each item and skip the
    // junk), nor push the read onto a later, lesser candidate.
    const isRecordArray = arr => Array.isArray(arr) && arr.some(item => isPlainObject(item)
        && identKeys.some(k => Object.prototype.hasOwnProperty.call(item, k)));
    // An empty candidate is a legit "nothing found" only when nothing
    // object-bearing went unrecognised; otherwise [] would turn a failed read
    // (a [] in prose beside records we could not recognise) into a silent
    // empty success and the window/entry would never be retried.
    // The step-4 stream of a lone top-level object is that object re-wrapped, not
    // a record array ({} itself is the legit empty result above), so it must not
    // count here; a multi-object stream or any real array of objects does.
    const hasUnrecognisedObjectArray = candidates.some(arr => Array.isArray(arr) && arr.length > 0 && arr.some(isPlainObject)
        && !(arr === streamCandidate && arr.length === 1));
    const chosen = candidates.find(isRecordArray)
        ?? (hasUnrecognisedObjectArray ? undefined : candidates.find(arr => Array.isArray(arr) && arr.length === 0));

    if (!chosen) {
        const sample = candidates[0];
        const sampleType = Array.isArray(sample) && sample.length > 0 ? typeof sample[0] : 'none';
        throw new LlmCallError(
            `Unable to find record array in ${label} response. candidateCount=${candidates.length}, `
            + `firstCandidateItemType=${sampleType}, rawPreview=${text.slice(0, 200)}`,
            { kind: 'parse' },
        );
    }

    if (chosen.length > 0 && !chosen.some(isPlainObject)) {
        throw new LlmCallError(
            `Parsed array contains non-object items (first type: ${typeof chosen[0]}). `
            + `Raw: ${JSON.stringify(chosen).slice(0, 120)}`,
            { kind: 'parse' },
        );
    }

    return chosen;
}
