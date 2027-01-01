/**
 * ============================================================================
 * EVENTBASE EXTRACTOR
 * ============================================================================
 * Calls an LLM (OpenRouter or vLLM) to extract structured EventRecord objects
 * from a window of chat messages.
 *
 * Returns an array of validated EventRecord objects (may be empty).
 * Throws EventBaseFatalError for config/auth failures.
 * Throws EventBaseExtractionError for parse/validation failures (non-fatal per-window).
 * ============================================================================
 */

import { getOpenRouterApiKey } from '../../shared/api-keys.js';
import { CONNECTION_PROFILE_PROVIDER } from '../../shared/constants.js';
import {
    CONNECTION_TEST_MAX_TOKENS,
    CONNECTION_TEST_PROMPT,
    CONNECTION_TEST_TIMEOUT_MS,
    LLM_CALL_FEATURES,
    LlmCallError,
    describeChatConnectionProfile,
    recentLlmCalls,
    llmConnectionLabel,
    modelCallQueueOf,
    parseJsonArrayFromLlm,
    postChatCompletion,
    resolveLlmConnection,
    resolveModelParameterStyle,
    scanOutsideStrings,
    withoutThinking,
} from '../llm-provider/index.js';
import {
    EventBaseExtractionError,
    EventBaseFatalError,
    validateEvent,
    buildExtractionPrompt,
    EVENTBASE_SCHEMA_VERSION,
    packTimelineSortKey,
    truncateCodePoints,
} from './eventbase-schema.js';
import { cleanText } from '../text-cleaning/index.js';
import { chineseLanguageNameFor, isCjkLanguageText, shouldGiveStoryLanguageNotice, STORY_LANGUAGE_NOTICE } from './prompts-i18n.js';
import { connectionProfileApi, connectionProfileSource } from '../../sillytavern/connection-profiles.js';
import { extractionTimeoutMs, isExtractionTimeout } from '../../shared/extraction-timeout.js';
import { extractionLimits, planPromptParts } from '../../shared/extraction-budget.js';
import { isAuthFailure, isBudgetFailure } from '../../shared/non-retryable-error.js';
import { readStoryLanguage } from './story-language.js';
import { hashSourceMessage } from './eventbase-message-hash.js';
import { formatMemoryBlock, readMemoryReply } from './eventbase-memory-neighbors-core.js';
import { log } from '../../sillytavern/log.js';

// Cap each message's reasoning (chain-of-thought) fed to the extractor as a
// date/time/location fallback. Tunable — raise if a game places the scene recap
// deeper in the reasoning. One observed format leads with an "INPUT" section and
// states Time/Location only in section 2 ("STORY"), around char ~95-165; 600 clears
// that with margin while still bounding pathologically long reasoning.
// Cost is a few hundred input tokens per reasoning-bearing message.
// See InternalProject/Vectfox/plans/executed/eventbase-scene-context-from-reasoning.md.
const REASONING_FEED_CHAR_CAP = 600;

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_MAX_TOKENS = 4096;
const DEFAULT_TEMPERATURE = 0.2;
const DEFAULT_TIMEOUT_MS = 60000;

// ---------------------------------------------------------------------------
// Key resolution
// ---------------------------------------------------------------------------

/**
 * Get the OpenRouter API key from Core summarization settings or ST secrets.
 * @param {object} settings
 * @returns {string}
 */
// _getOpenRouterApiKey lived inline here pre-H-1; now an alias for the
// canonical single-key helper. ONE OpenRouter key shared across
// embedding/summarize/agentic — see src/shared/api-keys.js docstring.
const _getOpenRouterApiKey = getOpenRouterApiKey;

// ---------------------------------------------------------------------------
// Error mapping
// ---------------------------------------------------------------------------

/**
 * Map a neutral LlmCallError from the shared provider-call module onto
 * EventBase's own error taxonomy, preserving the prior fatal-vs-per-window
 * policy exactly (auth / model-config / connection are fatal; http / empty are
 * per-window skips). Non-LlmCallError values pass through unchanged.
 * @param {unknown} e
 * @param {number} windowIndex
 * @returns {Error}
 */
function _mapEventBaseError(e, windowIndex) {
    if (!(e instanceof LlmCallError)) return /** @type {Error} */ (e);
    switch (e.kind) {
        case 'budget': return new EventBaseFatalError(e.message, 'spending_limit');
        case 'auth': return new EventBaseFatalError(e.message, 'invalid_api_key');
        case 'model_config': return new EventBaseFatalError(e.message, 'invalid_model_config');
        case 'connection': return new EventBaseFatalError(e.message, 'connection_failed');
        // Never sent: the run waits for the breaker and sends the window then.
        case 'circuit_open': return new EventBaseExtractionError(e.message, windowIndex, null, e.retryAfterMs ?? 0);
        // 'http' | 'upstream_error' | 'empty' — per-window skip, not run-fatal. An
        // upstream rejection is only distinguishable from a per-window refusal
        // (context length, content policy) by text ST does not forward, and a
        // provider can reject a request and take the same one a moment later, so
        // the run sends the window again; if it still fails, notifyUnfinishedWindows
        // names the rejection's causes once the run is done. A failure that names a
        // refused key or an exhausted budget is different: a retry meets the same
        // answer, so it stops the run like the kinds above.
        default:
            if (isAuthFailure(e)) return new EventBaseFatalError(e.message, 'invalid_api_key');
            if (isBudgetFailure(e)) return new EventBaseFatalError(e.message, 'spending_limit');
            return new EventBaseExtractionError(e.message, windowIndex, e.rejectionCauses);
    }
}

/**
 * A reply the provider cut short lost its last events, even when the parser can still
 * read the ones before the cut, whether the cut came at the token limit or for another
 * reason, such as a content filter. Treating it as a failed window keeps it from being
 * marked extracted with events missing.
 * @param {{finishReason: string|null, cutReason: string|null}} reply - From postChatCompletion
 * @param {number} maxTokens
 * @param {number} windowIndex
 */
function _throwIfReplyWasCut({ finishReason, cutReason }, maxTokens, windowIndex) {
    if (!cutReason) return;
    throw new EventBaseExtractionError(
        finishReason === 'length'
            ? `EventBase: the reply for window ${windowIndex} was cut at the ${maxTokens}-token limit. Raise the EventBase token limit.`
            : `EventBase: the provider cut the reply for window ${windowIndex} short, with finish reason ${cutReason}, so its last events are missing.`,
        windowIndex,
    );
}

/**
 * Whether a reply ends inside its JSON — an array (or, without one, an object
 * stream) still open at the end of the text — so events after the cut are
 * missing even though the parser can salvage the complete objects before it.
 * `_throwIfReplyWasCut` covers providers that report their stop reason; some
 * (Claude/Google through ST, whose replies ST rewraps with their text alone)
 * never send one, and the unclosed JSON is then the only sign of the cut.
 * Strings are tracked, so brackets inside a summary neither close the array
 * early nor leave it looking open. Failing safe toward "truncated" replays
 * the window instead of marking it extracted with its tail lost.
 * @param {string} rawReply
 * @returns {boolean}
 */
function _replyLooksTruncated(rawReply) {
    const text = String(rawReply ?? '');
    let depth = 0;
    let inside = false;
    scanOutsideStrings(text, 0, ch => {
        if (ch === '[' || ch === '{') {
            if (depth === 0) inside = true;
            depth++;
        } else if (ch === ']' || ch === '}') {
            if (depth > 0) depth--;
            if (depth === 0) inside = false;
        }
    });
    // Still inside brackets at the end (a cut inside a string lands here too:
    // its brackets are open). A reply whose every bracket closed balanced out.
    return inside;
}

// EventBase prompts require a top-level JSON array, so the shared call must NOT
// force response_format=json_object (providers would coerce output to an object
// and suppress valid array responses) — we simply omit responseFormat below.

// ---------------------------------------------------------------------------
// Script detection (lightweight)
// ---------------------------------------------------------------------------

/**
 * Returns the dominant script class of a string.
 * Used as a post-parse sanity check to catch language-rule violations.
 * @param {string} text
 * @returns {'cjk'|'latin'|'mixed'|'empty'}
 */
function _detectScript(text) {
    if (!text) return 'empty';
    const cjk = (text.match(/[\u3000-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/g) || []).length;
    const latin = (text.match(/[a-zA-Z]/g) || []).length;
    const total = cjk + latin;
    if (total === 0) return 'empty';
    const cjkRatio = cjk / total;
    if (cjkRatio > 0.6) return 'cjk';
    if (cjkRatio < 0.2) return 'latin';
    return 'mixed';
}

/**
 * The fields an event writes in its prompt's language, which the language check reads. Keywords and the fields of
 * named things (characters, locations, items, concepts, and the names sub_tags marks) are left out: they hold names,
 * which keep the script the chat writes them in.
 */
const STORY_LANGUAGE_FIELDS = ['summary', 'cause', 'result', 'open_threads', 'resolved_threads'];

/**
 * The CJK language an excerpt is written in, for the LLM hint, even for a mixed-script excerpt; null when it is not
 * written in one (isCjkLanguageText). Chinese takes the name its prompt calls for (chineseLanguageNameFor).
 */
function _inferLanguageHint(text, chineseName) {
    if (!isCjkLanguageText(text)) return null;
    const hangul = (text.match(/[\uAC00-\uD7AF]/g) || []).length;
    const hiragana = (text.match(/[\u3040-\u309F\u30A0-\u30FF]/g) || []).length;
    const cjk = (text.match(/[\u3000-\u9FFF\uF900-\uFAFF]/g) || []).length + hangul + hiragana;
    if (hangul > hiragana && hangul > cjk * 0.3) return '\uD55C\uAD6D\uC5B4 (Korean)';
    if (hiragana > 5) return '\u65E5\u672C\u8A9E (Japanese)';
    return chineseName;
}

// ---------------------------------------------------------------------------
// HTTP callers
// ---------------------------------------------------------------------------

/**
 * Sends the extraction prompt and returns the reply text, with provider failures
 * mapped onto EventBase's errors.
 * @param {string} prompt
 * @param {object} settings
 * @param {number} windowIndex
 * @param {{ model: string, provider: string, vllmUrl?: string }} route
 * @param {AbortSignal|null} signal - Cancels the call beside its Extraction timeout: auto-sync before a reply's step
 *   signal (runEventBaseIngestion); a cancel throws the signal's reason, unmapped
 * @returns {Promise<string>}
 */
async function _requestExtraction(prompt, settings, windowIndex, route, signal) {
    const maxTokens = settings.eventbase_max_tokens || DEFAULT_MAX_TOKENS;
    let timeoutMs = settings.eventbase_timeout_ms || DEFAULT_TIMEOUT_MS;
    if (settings.eventbase_adaptive_timeout_cap_ms > timeoutMs) {
        let target = route;
        if (route.provider === CONNECTION_PROFILE_PROVIDER) {
            const profile = describeChatConnectionProfile(route.connectionProfileId, { feature: 'EventBase', page: 'Core' });
            if (!profile.problem) target = { provider: connectionProfileSource(profile) || connectionProfileApi(profile), model: profile.model };
        }
        timeoutMs = extractionTimeoutMs(settings, target, recentLlmCalls());
        log.verbose(`[EventBase] Window ${windowIndex}: adaptive timeout ${timeoutMs} ms`);
    }
    let reply;
    try {
        reply = await postChatCompletion({
            feature: LLM_CALL_FEATURES.eventBase,
            messages: [{ role: 'user', content: prompt }],
            ...route,
            maxTokens,
            temperature: settings.eventbase_temperature ?? DEFAULT_TEMPERATURE,
            timeoutMs,
            contextLabel: 'EventBase',
            // The run sends a rejected window again and names what still fails at its end.
            shouldNotifyUpstreamRejection: false,
            signal,
            ...resolveModelParameterStyle(settings),
        });
    } catch (e) {
        throw _mapEventBaseError(e, windowIndex);
    }
    _throwIfReplyWasCut(reply, maxTokens, windowIndex);
    return reply.content;
}

/**
 * The model set in Core → EventBase model, which both manual providers need.
 * @param {object} settings
 * @returns {string}
 * @throws {EventBaseFatalError} When no model is set
 */
function _manualProviderModel(settings) {
    const model = (settings.chat_model || '').trim();
    if (!model) {
        throw new EventBaseFatalError(
            'EventBase: No model configured. Set the Model in Core → EventBase model.',
            'missing_model',
        );
    }
    return model;
}

async function _callOpenRouter(prompt, settings, windowIndex, signal = null) {
    // Presence-only check: getOpenRouterApiKey() returns ST's MASKED value; the
    // real key is read server-side by the proxy (see llm-provider-call.js).
    const apiKey = _getOpenRouterApiKey();
    if (!apiKey) {
        throw new EventBaseFatalError(
            'EventBase: OpenRouter API key not found. Add it in Core → EventBase model.',
            'missing_api_key',
        );
    }

    const model = _manualProviderModel(settings);
    return _requestExtraction(prompt, settings, windowIndex, { model, provider: 'openrouter' }, signal);
}

async function _callVLLM(prompt, settings, windowIndex, signal = null) {
    const baseUrl = (settings.chat_vllm_url || '').trim();
    if (!baseUrl) {
        throw new EventBaseFatalError(
            'EventBase: vLLM URL not configured. Set the Base URL in Core → EventBase model.',
            'missing_url',
        );
    }

    const model = _manualProviderModel(settings);
    // No key check: the key is optional, as a server such as KoboldCpp needs none (resolveLlmConnection,
    // src/features/llm-provider/llm-connection.js).
    return _requestExtraction(prompt, settings, windowIndex, { model, provider: 'vllm', vllmUrl: baseUrl }, signal);
}

/** On the SillyTavern connection profile chosen in Core → EventBase model; the call checks it before sending. */
async function _callConnectionProfile(prompt, settings, windowIndex, signal = null) {
    return _requestExtraction(prompt, settings, windowIndex, {
        provider: CONNECTION_PROFILE_PROVIDER,
        connectionProfileId: settings.chat_connection_profile_id,
        connectionProfilePage: 'Core',
    }, signal);
}

const CALL_OF_PROVIDER = { openrouter: _callOpenRouter, vllm: _callVLLM, [CONNECTION_PROFILE_PROVIDER]: _callConnectionProfile };

/**
 * The EventBase model's connection as a run's message names an extraction call on it (llmConnectionLabel):
 * `openrouter (deepseek/deepseek-v4-flash)`, or `profile "Luna" (gpt-6-luna)` on a SillyTavern connection profile; the
 * provider alone when the connection is not filled in, as the call then fails with its own reason.
 *
 * @param {object} settings - VectFox settings
 * @returns {string}
 */
export function extractionConnectionLabel(settings) {
    const provider = (settings.chat_provider || 'openrouter').toLowerCase();
    const connection = resolveLlmConnection({
        provider,
        model: settings.chat_model,
        vllmUrl: settings.chat_vllm_url,
        connectionProfileId: settings.chat_connection_profile_id,
        feature: 'EventBase',
        page: 'Core',
    });
    return connection.ok ? llmConnectionLabel(connection) : provider;
}

/**
 * The queue the EventBase model's calls wait their turn in (modelCallQueueOf): that of the connection chosen in Core →
 * EventBase model.
 *
 * @param {object} settings - VectFox settings
 * @returns {import('../../shared/call-queue.js').CallQueue}
 */
export function extractionCallQueue(settings) {
    return modelCallQueueOf({
        provider: (settings.chat_provider || 'openrouter').toLowerCase(),
        vllmUrl: settings.chat_vllm_url,
        connectionProfileId: settings.chat_connection_profile_id,
    });
}

/**
 * The call for the provider chosen in Core → EventBase model. One VectFox does not know stops the run, rather than
 * running on OpenRouter unasked.
 *
 * @param {object} settings
 * @returns {(prompt: string, settings: object, windowIndex: number, signal?: AbortSignal|null) => Promise<string>}
 * @throws {EventBaseFatalError}
 */
function _callOfChosenProvider(settings) {
    const provider = (settings.chat_provider || 'openrouter').toLowerCase();
    const callProvider = CALL_OF_PROVIDER[provider];
    if (!callProvider) {
        throw new EventBaseFatalError(
            `EventBase: provider "${provider}" is not one VectFox knows. Choose one in Core → EventBase model.`,
            'invalid_model_config',
        );
    }
    return callProvider;
}

/**
 * The EventBase model's Test connection (Core page): the connection test message sent through an extraction's own
 * call for the chosen provider, its checks and messages included, with room and time for that one reply.
 *
 * @param {object} settings
 * @returns {Promise<{content: string, cutReason: null}>} A reply the provider cut throws, as an extraction's does
 * @throws {EventBaseFatalError|EventBaseExtractionError}
 */
export async function testEventBaseConnection(settings) {
    const testSettings = { ...settings, eventbase_max_tokens: CONNECTION_TEST_MAX_TOKENS, eventbase_timeout_ms: CONNECTION_TEST_TIMEOUT_MS, eventbase_adaptive_timeout_cap_ms: 0 };
    const content = await _callOfChosenProvider(settings)(CONNECTION_TEST_PROMPT, testSettings, 0);
    return { content, cutReason: null };
}

/**
 * Resolve a real-world timestamp for an extraction window from the messages'
 * `send_date` (SillyTavern stamps every message with one; the upload path
 * preserves it). This is the FINAL date fallback: every event gets an absolute
 * real-world anchor even when no in-story DateTime/scene_time can be mined from
 * the narrative or reasoning.
 *
 * Deterministic metadata — NOT an LLM field, and deliberately kept OUT of the
 * extraction excerpt so the model never mistakes the out-of-character send time
 * (e.g. 2026) for the in-story DateTime (e.g. the year 1577). That separation is
 * exactly why this lives here and needs no prompt change, unlike `reasoning`.
 *
 * Walks from the most recent message backward — the event's real-world time is
 * best represented by the latest contributing message. Normalizes to ISO-8601
 * when parseable; otherwise keeps the raw string so an unusual ST timestamp
 * format is still captured. Returns null when no message carries a send_date.
 *
 * @param {object[]} messages
 * @returns {string|null}
 */
function _resolveWindowRealWorldDate(messages) {
    for (let i = messages.length - 1; i >= 0; i--) {
        const raw = messages[i]?.send_date;
        if (raw == null) continue;
        const s = String(raw).trim();
        if (!s) continue;
        const ms = Date.parse(s);
        return Number.isNaN(ms) ? s : new Date(ms).toISOString();
    }
    return null;
}

// ---------------------------------------------------------------------------
// Main extraction function
// ---------------------------------------------------------------------------

/**
 * Extract structured event records from a window of chat messages.
 *
 * @param {object} params
 * @param {object[]} params.messages  - Array of chat message objects with .mes and .name
 * @param {number} params.windowStart - 0-based start index in the full chat
 * @param {number} params.windowEnd   - 0-based end index (inclusive)
 * @param {object} params.settings    - VectFox settings
 * @param {number} [params.windowIndex] - Window index for error reporting
 * @param {{promptMode: string, isCjkStory: boolean, chineseScript: 'traditional'|'simplified'|null}} [params.storyLanguage] - From readStoryLanguage on the run's
 *        messages; a window on its own reads its own
 * @param {AbortSignal|null} [params.signal] - Cancels the model call, as auto-sync before a reply's run does when it ends;
 *        the call then throws the signal's reason
 * @param {() => boolean} [params.reserveSplit] - Takes one timeout split from the run's shared budget.
 * @param {(call: Function) => Promise<object[]>} [params.queuePart] - Queues each call separately when splitting is enabled.
 * @returns {Promise<object[]>} Array of full EventRecord objects (ingestion fields attached)
 */
/**
 * @typedef {{neighbors: Array<import('./eventbase-memory-neighbors-core.js').Neighbor & {id: string}>, onOutcome?: (outcome: {known: object[], linked: number, dropped: string[]}) => void}} ExtractionMemory
 *   Memory-aware extraction: the stored events a window is shown, and what each call's reply did with them, told once
 *   per call sent.
 */

export async function extractEvents({ messages, windowStart, windowEnd, settings, windowIndex = 0, storyLanguage = readStoryLanguage(messages, settings), signal = null, reserveSplit = null, queuePart = null, memory = null }) {
    const params = { messages, windowStart, windowEnd, settings, windowIndex, storyLanguage, signal, memory };
    const plan = Number.isFinite(extractionLimits(settings).target) ? await planExtractionCalls(params) : [];
    if (plan.some(part => part.exceedsContext)) {
        throw new EventBaseExtractionError('EventBase: one message plus instructions and output exceeds the extraction context. Check the context or shorten the message.', windowIndex);
    }
    if (!plan.length) plan.push({ start: 0, end: messages.length - 1 });
    const read = (start, end) => {
        signal?.throwIfAborted();
        const send = () => extractPart({ ...params, messages: messages.slice(start, end + 1),
            windowStart: windowStart + start, windowEnd: windowStart + end });
        return queuePart ? queuePart(send) : send();
    };
    const combined = [];
    for (const { start, end } of plan) {
        try {
            const events = await read(start, end);
            if (plan.length === 1) return events;
            combined.push(...events);
        } catch (error) {
            signal?.throwIfAborted();
            if (start >= end || error instanceof EventBaseFatalError || !isExtractionTimeout(error, signal) || !reserveSplit?.()) throw error;
            // Keep completed parts. Neither half can split again or be committed alone.
            const middle = Math.floor((start + end) / 2);
            log.warn(`[EventBase] Window ${windowIndex} timed out. Retrying in two parts at message ${windowStart + middle + 2}.`);
            combined.push(...await read(start, middle));
            combined.push(...await read(middle + 1, end));
        }
    }
    // Preserve the logical window's provenance and cap. No part is committed on its own.
    const top = new Set([...combined].sort((a, b) => b.importance - a.importance).slice(0, settings.eventbase_max_events_per_window || 3));
    const hashes = messages.map(hashSourceMessage);
    return combined.filter(event => top.has(event)).map((event, i) => ({
        ...event, source_message_hashes: hashes, source_message_ids: messages.map((_, n) => windowStart + n),
        source_window_start: windowStart, source_window_end: windowEnd,
        window_event_order: i, timeline_sort_key: packTimelineSortKey(windowStart, i),
    }));
}

export async function planExtractionCalls({ messages, settings, storyLanguage = readStoryLanguage(messages, settings), signal, countTokens, memory = null }) {
    const count = countTokens ?? (await import('../../sillytavern/tokenizers.js')).getTokenCountAsync;
    return planPromptParts(messages.length, settings, (start, end) => buildPart({
        messages: messages.slice(start, end + 1), windowStart: start, windowEnd: end, settings, storyLanguage, windowIndex: 0, memory,
    })?.prompt ?? '', count, signal);
}

// The header the built-in templates put above the excerpt (prompts-i18n.js, _EXTRACTION_FOOTER).
const EXCERPT_HEADER = '=========================\nEXCERPT';

/**
 * A prompt with the memory block right before its excerpt: above the built-in templates' excerpt header, else before
 * the excerpt's text in a custom prompt, else at its top.
 * @param {string} prompt
 * @param {string} excerptText
 * @param {string} block
 * @returns {string}
 */
function withMemoryBlock(prompt, excerptText, block) {
    if (!block) return prompt;
    // Look for the template's header only before the excerpt: an excerpt may itself contain the header text, and
    // inserting the block there would put it inside the story instead of above it.
    const excerptAt = prompt.lastIndexOf(excerptText);
    const header = excerptAt >= 0 ? prompt.lastIndexOf(EXCERPT_HEADER, excerptAt) : prompt.lastIndexOf(EXCERPT_HEADER);
    const at = header >= 0 ? header : excerptAt;
    return at >= 0 ? `${prompt.slice(0, at)}${block}\n\n${prompt.slice(at)}` : `${block}\n\n${prompt}`;
}

function buildPart({ messages, windowStart, windowEnd, settings, storyLanguage, windowIndex, memory = null }) {
    // Logging routes through src/sillytavern/log.js. Per-window flow and per-item facts → Verbose; the
    // reasoning sent and the date and place fields the model returned → Trace; raw LLM/parser dumps → 'raw_llm'
    // domain deep-dive.

    // Compact message-range tag appended to every log line so chunks in the DB browser
    // (which display "from Message #<windowEnd>") are searchable directly from the log.
    const msgRange = `msgs=${windowStart}-${windowEnd}`;

    // Build excerpt text from messages
    let _reasoningMsgs = 0; // diagnostic: how many messages contributed a reasoning block
    const excerptLines = messages.map((m, mi) => {
        const speaker = m.name || (m.is_user ? 'User' : 'Assistant');
        const text = cleanText(String(m.mes || '')).trim();
        // Date/time/location fallback for chats whose narrative has no inline date:
        // append a capped, fenced reasoning block. The prompt's Rule 4 instructs the
        // model to read it ONLY for DateTime/scene_time/locations, never as a source
        // of events. Both shapes: live-chat ST objects (m.extra.reasoning) and
        // upload-path normalized objects (m.reasoning).
        const reasoning = String(m.extra?.reasoning ?? m.reasoning ?? '').trim();
        // scene_time diagnostic: per-message reasoning presence + which field it came from.
        const rsrc = m.extra?.reasoning ? 'extra.reasoning' : (m.reasoning ? 'reasoning' : 'none');
        log.verbose(`[EventBase][scene_time] win=${windowIndex} msg#${mi} "${speaker}": mes=${text.length}c reasoning=${reasoning.length}c src=${rsrc}`);
        if (!reasoning) return `${speaker}: ${text}`;
        _reasoningMsgs++;
        const capped = truncateCodePoints(reasoning, REASONING_FEED_CHAR_CAP);
        // Log the EXACT reasoning substring sent to the model (cap = REASONING_FEED_CHAR_CAP
        // code points). Lets you confirm the date/time/location line survived the cut.
        log.trace(`[EventBase][scene_time] win=${windowIndex} msg#${mi} REASONING SENT (${Array.from(capped).length}cp of ${Array.from(reasoning).length}cp original, cap=${REASONING_FEED_CHAR_CAP}):\n>>>${capped}<<<`);
        return `${speaker}: ${text}\n[REASONING — CONTEXT ONLY, for date/time/location; NOT a source of events]\n${capped}`;
    });
    const excerptText = excerptLines.join('\n\n');
    log.verbose(`[EventBase][scene_time] win=${windowIndex} ${msgRange}: ${_reasoningMsgs}/${messages.length} msgs had reasoning; excerpt contains REASONING block=${excerptText.includes('[REASONING')}`);

    if (!excerptText.trim()) {
        log.verbose('[EventBase] Skipping empty window');
        return null;
    }

    const maxCount = settings.eventbase_max_events_per_window || 3;

    // The window's script is checked after the reply. The prompt follows the story's language, and in a CJK story a
    // window written in CJK also names its language, which the others prompt would not write. A window of a story not
    // written in CJK that holds CJK text is told so before the prompt and again after the excerpt
    // (STORY_LANGUAGE_NOTICE).
    const excerptScript = _detectScript(excerptText);
    const languageHint = storyLanguage.isCjkStory ? _inferLanguageHint(excerptText, chineseLanguageNameFor(storyLanguage)) : null;
    const shouldGiveNotice = shouldGiveStoryLanguageNotice(storyLanguage, excerptText);
    const memoryBlock = formatMemoryBlock(memory?.neighbors, storyLanguage.promptMode);
    let basePrompt = withMemoryBlock(buildExtractionPrompt(
        excerptText,
        maxCount,
        settings.eventbase_custom_prompt || '',
        storyLanguage.promptMode,
        shouldGiveNotice ? STORY_LANGUAGE_NOTICE.afterExcerpt : '',
        settings.eventbase_state_hints === true,
        settings.eventbase_character_evolution === true,
        settings.eventbase_sensory_memory === true,
    ), excerptText, memoryBlock);
    if (languageHint) {
        basePrompt = `DETECTED EXCERPT LANGUAGE: ${languageHint}. You MUST write ALL string fields in that language — no exceptions.\n\n${basePrompt}`;
    }
    if (shouldGiveNotice) {
        basePrompt = `${STORY_LANGUAGE_NOTICE.beforePrompt}\n\n${basePrompt}`;
        log.verbose(`[EventBase] Window ${windowIndex} ${msgRange}: holds Chinese, Japanese or Korean text in a story written in another language, so its prompt says so`);
    }
    const prompt = basePrompt;
    return { prompt, excerptText, excerptScript, maxCount, msgRange, hasMemoryBlock: Boolean(memoryBlock) };
}

// Only route short exchanges. Excerpts carrying reasoning or obvious continuity
// changes keep the main connection. Never fall back silently between profiles.
// A window shown stored events keeps the main connection: its reply decides what memory already holds.
function extractionRoute(settings, messages, excerpt, hasMemoryBlock = false) {
    const id = settings.eventbase_simple_profile_id?.trim();
    if (!id || hasMemoryBlock || messages.length > 2 || excerpt.length > Math.max(100, Math.min(8000, settings.eventbase_simple_max_chars || 1000))) return settings;
    if (excerpt.includes('[REASONING') || /flashback|contradict|betray|trahi|révél|reveal|secret|retour en arrière/iu.test(excerpt)) return settings;
    if (settings.chat_provider?.toLowerCase() === CONNECTION_PROFILE_PROVIDER && settings.chat_connection_profile_id === id) return settings;
    return { ...settings, chat_provider: CONNECTION_PROFILE_PROVIDER, chat_connection_profile_id: id };
}

async function extractPart({ messages, windowStart, windowEnd, settings, storyLanguage, windowIndex, signal, memory = null }) {
    const part = buildPart({ messages, windowStart, windowEnd, settings, storyLanguage, windowIndex, memory });
    if (!part) return [];
    const { prompt, excerptText, excerptScript, maxCount, msgRange, hasMemoryBlock } = part;
    const route = extractionRoute(settings, messages, excerptText, hasMemoryBlock);
    if (hasMemoryBlock) {
        log.verbose(`[EventBase] Window ${windowIndex} ${msgRange}: shown ${memory.neighbors.length} stored event(s): ${memory.neighbors.map(n => `${n.id} ${n.event_type}`).join(', ')}`);
    }
    const provider = (route.chat_provider || 'openrouter').toLowerCase();

    // scene_time diagnostic: confirm the ACTIVE prompt actually carries the new
    // Rule 4 + scene_time field. If usingCustom=true and hasRule4=false, a saved
    // custom prompt is overriding the built-in (the model is never told to mine
    // date/time from the reasoning block, nor that scene_time exists).
    const usingCustomPrompt = !!(settings.eventbase_custom_prompt && settings.eventbase_custom_prompt.trim());
    log.verbose(`[EventBase][scene_time] win=${windowIndex} prompt: usingCustom=${usingCustomPrompt}, hasRule4(REASONING BLOCKS)=${prompt.includes('REASONING BLOCKS')}, hasSceneTimeField=${prompt.includes('scene_time:')}, promptLen=${prompt.length}`);
    // Full excerpt (the variable part actually sent) for deep inspection.
    log.domain('raw_llm', 'trace', `[EventBase][scene_time] Full excerpt sent (window=${windowIndex} ${msgRange}):\n${excerptText}`);

    log.verbose(`[EventBase] Extracting events — window=${windowIndex} ${msgRange}, provider=${provider}, messages=${messages.length}`);

    const call = () => _callOfChosenProvider(route)(prompt, route, windowIndex, signal);
    const rawReply = route === settings ? await call() : await extractionCallQueue(route).run(call, { signal });

    log.domain('raw_llm', 'trace', `[EventBase] Raw LLM reply (window=${windowIndex} ${msgRange}):`, rawReply.slice(0, 500));

    // No cut reason from this provider (see _replyLooksTruncated): a reply that
    // ends inside its JSON lost its tail, and salvaging the objects before the
    // cut must not mark the window extracted with those events missing.
    if (_replyLooksTruncated(withoutThinking(rawReply))) {
        log.warn(`[EventBase] Window ${windowIndex} ${msgRange}: reply looks truncated.`);
        log.trace(`[EventBase] Window ${windowIndex} ${msgRange}: reply looks truncated. Full raw reply:\n${rawReply}`);
        throw new EventBaseExtractionError(
            `EventBase: the reply for window ${windowIndex} (${msgRange}) looks truncated — it ends inside the JSON, so its last events are missing and the window was not marked extracted.`,
            windowIndex,
        );
    }

    // Parse JSON
    let rawArray;
    try {
        rawArray = parseJsonArrayFromLlm(rawReply, {
            label: 'EventBase',
            index: windowIndex,
            range: msgRange,
            identKeys: hasMemoryBlock ? ['event_type', 'summary', 'importance', 'known'] : ['event_type', 'summary', 'importance'],
        });
    } catch (parseErr) {
        // The parse failure is a fact for warn; the full raw reply is content, so it goes to gated trace.
        log.warn(`[EventBase] Window ${windowIndex} ${msgRange}: parse failed.`);
        log.trace(`[EventBase] Window ${windowIndex} ${msgRange}: parse failed. Full raw reply:\n${rawReply}`);
        throw new EventBaseExtractionError(
            `EventBase: JSON parse failed for window ${windowIndex} (${msgRange}): ${parseErr.message}`,
            windowIndex,
        );
    }

    log.verbose(`[EventBase] Window ${windowIndex} ${msgRange}: parsed ${rawArray.length} event candidate(s)`);

    // With a memory block, the reply's "known" markers and "updates" links come out before the events are validated:
    // a marker is no event, takes no slot of the cap, and a reply of markers alone is a window with nothing new.
    let updatesOf = null;
    let tellOutcome = () => {};
    if (hasMemoryBlock) {
        const read = readMemoryReply(rawArray, memory.neighbors);
        for (const n of read.known) {
            log.verbose(`[EventBase] Window ${windowIndex} ${msgRange}: skipped as already known — ${n.id}: ${n.summary}`);
        }
        for (const reason of read.dropped) log.warn(`[EventBase] Window ${windowIndex} ${msgRange}: ignored ${reason}`);
        // Markers alone, none of them naming a shown event: the reply skipped what it cannot point to, so the window
        // is not read as empty, and is read again like any unusable reply.
        if (read.eventItems.length === 0 && read.known.length === 0 && read.dropped.length > 0) {
            throw new EventBaseExtractionError(`EventBase: the model's reply names no stored event of the list it was shown (${read.dropped.join('; ')})`, windowIndex);
        }
        rawArray = read.eventItems.map(item => item.raw);
        updatesOf = new Map(read.eventItems.map((item, i) => [i, item.updates]));
        tellOutcome = (events) => memory.onOutcome?.({ known: read.known, linked: events.filter(event => event.updates).length, dropped: read.dropped });
    }

    // Empty array is valid (no events extracted)
    if (rawArray.length === 0) {
        tellOutcome([]);
        log.verbose(`[EventBase] Window ${windowIndex} ${msgRange}: LLM returned no events (valid skip)`);
        return [];
    }

    if (log.enabled('verbose')) {
        log.verbose(`[EventBase] Parsed array (window=${windowIndex} ${msgRange}): ${rawArray.length} items, types: [${rawArray.map(item => typeof item).join(', ')}]`);
    }
    if (log.enabled('trace') && rawArray.length > 0 && typeof rawArray[0] !== 'object') {
        log.trace(`[EventBase] First item (non-object): ${JSON.stringify(rawArray[0]).slice(0, 100)}`);
    }

    // Validate + coerce each event BEFORE capping: an invalid event must not
    // consume one of the cap's slots, and a missing importance ranks at the
    // default validation gives it (5), not at 0. Non-object items (null, a
    // stray string) validate to not-ok and are discarded here, so no sort
    // comparator ever dereferences them.
    const candidates = [];
    const now = Date.now();
    // Real-world send-time anchor stamped onto every event in this window — the
    // final date fallback when no in-story DateTime/scene_time is available.
    const realWorldDate = _resolveWindowRealWorldDate(messages);
    log.verbose(`[EventBase][scene_time] win=${windowIndex} real_world_date=${JSON.stringify(realWorldDate)} (from ${messages.length} msg send_date(s))`);
    for (let i = 0; i < rawArray.length; i++) {
        const { ok, errors, event } = validateEvent(rawArray[i]);
        if (!ok) {
            log.warn(`[EventBase] Window ${windowIndex} ${msgRange}, item ${i}: validation failed — ${errors.join('; ')} — skipped`);
            continue;
        }
        if (errors.length > 0) {
            log.warn(`[EventBase] Window ${windowIndex} ${msgRange}, item ${i}: coercion warnings — ${errors.join('; ')}`);
        }

        // scene_time diagnostic: what the model returned for the date/time/location
        // fields, AND what the raw LLM object had for them before validation (so we
        // can tell "model omitted it" from "validator dropped it").
        log.trace(`[EventBase][scene_time] win=${windowIndex} item ${i}: raw.DateTime=${JSON.stringify(rawArray[i]?.DateTime)} raw.scene_time=${JSON.stringify(rawArray[i]?.scene_time)} | validated DateTime=${JSON.stringify(event.DateTime)} scene_time=${JSON.stringify(event.scene_time)} locations=${JSON.stringify(event.locations)}`);

        // Post-parse language check, warn only: the event is kept, but a field written in another script than the
        // excerpt reads poorly beside the rest and searches worse.
        if (excerptScript !== 'empty' && excerptScript !== 'mixed') {
            const fieldsInAnotherScript = STORY_LANGUAGE_FIELDS.filter((field) => {
                const fieldScript = _detectScript(Array.isArray(event[field]) ? event[field].join(' ') : event[field]);
                return fieldScript !== 'empty' && fieldScript !== 'mixed' && fieldScript !== excerptScript;
            });
            if (fieldsInAnotherScript.length) {
                log.warn(`[EventBase] Window ${windowIndex} ${msgRange}, item ${i}: ${fieldsInAnotherScript.join(', ')} not in the excerpt's script (${excerptScript}) — kept`);
            }
        }

        const updates = updatesOf?.get(i);
        if (updates) {
            event.updates = updates;
            log.verbose(`[EventBase] Window ${windowIndex} ${msgRange}, item ${i}: updates ${updates}`);
        }
        candidates.push({ event, sourceIndex: i });
    }

    // The model answered with events and none of them could be used, which is not the
    // same as answering with an empty array: marked extracted, this window would be lost.
    if (candidates.length === 0) {
        log.warn(`[EventBase] Window ${windowIndex} ${msgRange}: no valid event in the reply.`);
        log.trace(`[EventBase] Window ${windowIndex} ${msgRange}: no valid event in the reply. Full raw reply:\n${rawReply}`);
        throw new EventBaseExtractionError(
            `EventBase: none of the ${rawArray.length} event(s) in the reply for window ${windowIndex} (${msgRange}) were valid. See the console.`,
            windowIndex,
        );
    }

    // Enforce the hard cap on the validated events, by importance; importance
    // ties keep chat order, so the selection is stable.
    let selected = candidates;
    if (candidates.length > maxCount) {
        log.warn(`[EventBase] Window ${windowIndex} ${msgRange}: ${candidates.length} valid events (> cap ${maxCount}), keeping the most important`);
        selected = candidates
            .slice()
            .sort((a, b) => b.event.importance - a.event.importance || a.sourceIndex - b.sourceIndex)
            .slice(0, maxCount);
    }

    // Attach ingestion metadata (event_id, source info, timestamps). The kept
    // events return in chat order — their source index in the window's reply —
    // whatever the cap selected by, so window_event_order and the packed
    // timeline_sort_key match the chat history even when windows are processed
    // out of order by the parallel concurrency pool.
    const sourceHashes = messages.map(hashSourceMessage);
    const validatedEvents = selected
        .slice()
        .sort((a, b) => a.sourceIndex - b.sourceIndex)
        .map(({ event, sourceIndex }) => ({
            ...event,
            event_id: `eb_${now}_${windowStart}_${sourceIndex}_${Math.random().toString(36).slice(2, 7)}`,
            source_message_ids: messages.map((_, idx) => windowStart + idx),
            source_message_hashes: sourceHashes,
            source_window_start: windowStart,
            source_window_end: windowEnd,
            window_event_order: sourceIndex,
            timeline_sort_key: packTimelineSortKey(windowStart, sourceIndex),
            created_at: now,
            real_world_date: realWorldDate, // ISO send_date anchor; null if none
            schema_version: EVENTBASE_SCHEMA_VERSION,
        }));

    log.verbose(`[EventBase] Window ${windowIndex} ${msgRange}: extracted ${validatedEvents.length} valid events`);
    tellOutcome(validatedEvents);

    return validatedEvents;
}
