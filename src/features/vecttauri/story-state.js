/**
 * ============================================================================
 * STORY STATE
 * ============================================================================
 * One compact, always-injected, auto-updating "current situation" note per chat.
 *
 * Why: EventBase retrieval is similarity-based, so it cannot guarantee the
 * CURRENT situation is in the prompt ("the player only arrived on Earth this
 * week" loses to older, similar-looking events). A note that is injected on
 * every turn can. Core facts pin individual events; this tracks the live state.
 *
 * UPDATE: incremental. After the EventBase auto-sync extraction finishes a run
 * (hook: runEventBaseIngestion, see onExtractionRun), every
 * `story_state_update_every` extraction windows the LLM gets (previous note) +
 * (messages not yet covered) and returns the NEW full note. A failed, empty,
 * garbled or suspiciously short reply NEVER overwrites the stored note.
 *
 * STORAGE: extension_settings.vecttauri.story_state_by_chat[chatUUID] — the same
 * mechanism as the other per-chat maps (start marker, window size, tip). One
 * previous version is kept so the last auto-update can be undone. The map is
 * created lazily (it is deliberately NOT in defaultSettings, so the UI's
 * settings copy can never overwrite it with a stale reference).
 *
 * INJECTION: its own extension-prompt tag (STORY_STATE_PROMPT_TAG), set from the
 * generation interceptor independently of EventBase retrieval.
 * ============================================================================
 */

import { extension_settings, saveSettingsDebounced } from '../../sillytavern/settings.js';
import { storyMessages } from '../../shared/chat-messages.js';
import { placePromptBlock } from '../../shared/prompt-block-placement.js';
import { historyOf, matches, upgradedAnchor } from './story-state-history.js';
import { getChatUUID } from '../../shared/collection-ids.js';
import { CONNECTION_PROFILE_PROVIDER, STORY_STATE_PROMPT_TAG } from '../../shared/constants.js';
import { isVectFoxEnabled } from '../../shared/feature-gate.js';
import { getOpenRouterApiKey } from '../../shared/api-keys.js';
import { LLM_CALL_FEATURES, LlmCallError, modelCallQueueOf, postChatCompletion, resolveModelParameterStyle } from '../llm-provider/index.js';
import { isInvalidModelConfigError, notifyInvalidModel } from '../../shared/model-config-notifier.js';
import { noteMemoryBlockBudget } from '../../shared/context-report.js';
import { buildStoryStateUpdatePrompt, STORY_STATE_SECTIONS } from './story-state-prompts.js';
import { stripReasoningBlocks, cleanText } from '../text-cleaning/index.js';
import { log } from '../../sillytavern/log.js';

// ---------------------------------------------------------------------------
// Constants / config
// ---------------------------------------------------------------------------

const DEFAULT_UPDATE_EVERY = 3;
const DEFAULT_MAX_TOKENS = 1000;
const DEFAULT_MAX_CHARS = 2000;
const DEFAULT_TEMPERATURE = 0.2;
const DEFAULT_TIMEOUT_MS = 60000;

// Suspect-reply guard: a new note under 30% of a previous note longer than 300
// chars looks like the model dropped the state wholesale — keep the old one.
const SUSPECT_MIN_PREVIOUS_CHARS = 300;
const SUSPECT_MIN_RATIO = 0.3;

// How much chat one update may read. Per-message and total caps bound the prompt;
// the newest messages win when the cap bites.
const FEED_MAX_MESSAGES = 30;
const FEED_MESSAGE_CHAR_CAP = 1200;
const FEED_TOTAL_CHAR_CAP = 14000;

// One incremental update walks forward in backfill chunks (never newest-first, so
// a gap can never silently skip its middle) but at most this many per run: a
// bigger gap stops PARTIAL with the walked chunks checkpointed as a draft.
const MAX_UPDATE_CHUNKS_PER_RUN = 8;

// Auto-update failure backoff: the first failed retry waits 60s, doubling to a
// 15-minute cap. `attempts`/`nextRetryAt` on the record carry it (legacy records
// without them read as 0/0). Manual updates ignore it.
const BACKOFF_BASE_MS = 60_000;
const BACKOFF_MAX_MS = 15 * 60_000;

const _clamp = (value, min, max, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
};

/**
 * Resolve the story-state settings with bounds. Missing values fall back to the
 * documented defaults, so a settings object from before this feature works.
 * @param {object} [settings]
 * @returns {{enabled: boolean, locked: boolean, updateEvery: number, maxTokens: number, maxChars: number}}
 */
export function resolveStoryStateConfig(settings) {
    return {
        enabled: settings?.story_state_enabled === true && !settings?.eventbase_branch_isolation,
        locked: settings?.story_state_locked === true,
        updateEvery: _clamp(settings?.story_state_update_every, 1, 20, DEFAULT_UPDATE_EVERY),
        maxTokens: _clamp(settings?.story_state_max_tokens, 100, 4000, DEFAULT_MAX_TOKENS),
        maxChars: _clamp(settings?.story_state_max_chars, 300, 8000, DEFAULT_MAX_CHARS),
    };
}

// ---------------------------------------------------------------------------
// Parsing / truncation / guards (pure)
// ---------------------------------------------------------------------------

/**
 * Cut `text` to at most `maxChars`, on a line boundary — never mid-line.
 * Returns '' when not even the first line fits.
 * @param {string} text
 * @param {number} maxChars
 * @param {(text: string) => number} [measure] - A text's size, its length in characters by default
 * @returns {string}
 */
export function truncateAtLine(text, maxChars, measure = part => part.length) {
    const s = String(text ?? '').trim();
    if (measure(s) <= maxChars) return s;
    const kept = [];
    let used = 0;
    for (const line of s.split('\n')) {
        const cost = measure(line) + (kept.length ? 1 : 0);
        if (used + cost > maxChars) break;
        kept.push(line);
        used += cost;
    }
    return kept.join('\n').trimEnd();
}

const _HEADER_RE = new RegExp(
    `^\\s*(?:#{1,6}\\s*|\\*{1,2}|\\[)?\\s*(${STORY_STATE_SECTIONS.map(h => h.replace(/ /g, '\\s+')).join('|')})\\s*(?:\\]|\\*{1,2})?\\s*:?\\s*$`,
    'i',
);

/**
 * Validate and clean a raw LLM reply into a note. Strips reasoning blocks and
 * code fences, drops any preamble before the first section header, rejects JSON
 * and header-less text, then truncates on a line boundary.
 *
 * @param {string} raw
 * @param {{maxChars?: number}} [opts]
 * @returns {{ok: true, text: string} | {ok: false, reason: 'empty'|'garbled'|'too_long'}}
 */
export function parseStoryStateReply(raw, { maxChars = DEFAULT_MAX_CHARS } = {}) {
    let text = stripReasoningBlocks(String(raw ?? ''));
    text = String(text ?? '')
        .replace(/^\s*```[a-z]*\s*$/gim, '')
        .replace(/\r\n?/g, '\n')
        .trim();
    if (!text) return { ok: false, reason: 'empty' };
    if (/^[{[]/.test(text)) return { ok: false, reason: 'garbled' };

    const lines = text.split('\n');
    const firstHeader = lines.findIndex(line => _HEADER_RE.test(line));
    if (firstHeader === -1) return { ok: false, reason: 'garbled' };

    const cleaned = lines.slice(firstHeader).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    const truncated = truncateAtLine(cleaned, maxChars);
    if (!truncated) return { ok: false, reason: 'too_long' };
    return { ok: true, text: truncated };
}

/**
 * True when `next` looks like the model dropped the previous state wholesale.
 * @param {string} previous
 * @param {string} next
 * @returns {boolean}
 */
export function isSuspectShrink(previous, next) {
    const prevLen = String(previous ?? '').trim().length;
    if (prevLen <= SUSPECT_MIN_PREVIOUS_CHARS) return false;
    return String(next ?? '').trim().length < prevLen * SUSPECT_MIN_RATIO;
}

/**
 * Wrap a note in its own clearly labelled injection block.
 * @param {string} text
 * @returns {string} '' for an empty note
 */
export function buildStoryStateBlock(text) {
    const body = String(text ?? '').trim();
    if (!body) return '';
    return `<VectTauriStoryState>\nCurrent story state — treat as true. If older memories conflict with it, this is the latest.\n${body}\n</VectTauriStoryState>`;
}

// ---------------------------------------------------------------------------
// Storage (per chat UUID)
// ---------------------------------------------------------------------------

/**
 * @typedef {object} StoryStateDraft
 * @property {'update'|'rebuild'} kind
 * @property {string} text            working note folded so far (never injected)
 * @property {number} coveredIdx      messages already folded into `text`
 * @property {{end: number, fingerprint: number}} [anchor] source prefix at the checkpoint
 * @property {number} [done]          steps completed (rebuild resume / progress)
 *
 * @typedef {object} StoryStateRecord
 * @property {string} text            current note ('' = none)
 * @property {string|null} prev       previous version, for undo
 * @property {{end: number, fingerprint: number}|null} [anchor] prefix behind the current note
 * @property {{end: number, fingerprint: number}|null} [prevAnchor] prefix behind the undo note
 * @property {number|null} [prevCoveredIdx] cursor restored with the undo note
 * @property {string} [excludedText] last invalidated note, for manual review only
 * @property {number} updatedAt       ms epoch of the last change (0 = never)
 * @property {number|null} coveredIdx messages (filtered chat) already folded into the note
 * @property {number} pendingWindows  extraction windows since the last update
 * @property {number} attempts        consecutive failed auto-updates (backoff, 0 = healthy)
 * @property {number} nextRetryAt     ms epoch before which auto-updates wait (0 = now)
 * @property {StoryStateDraft|null} rebuildDraft checkpointed partial walk, not yet committed
 */

const _emptyRecord = () => ({
    text: '', prev: null, updatedAt: 0, coveredIdx: null, pendingWindows: 0,
    attempts: 0, nextRetryAt: 0, rebuildDraft: null,
});

function _map(create) {
    const store = extension_settings?.vecttauri;
    if (!store) return null;
    if (!store.story_state_by_chat || typeof store.story_state_by_chat !== 'object') {
        if (!create) return null;
        store.story_state_by_chat = {};
    }
    return store.story_state_by_chat;
}

/**
 * @param {string} uuid
 * @returns {StoryStateRecord} a copy; mutating it does not touch the store
 */
export function getStoryStateRecord(uuid) {
    const raw = uuid ? _map(false)?.[uuid] : null;
    if (!raw || typeof raw !== 'object') return _emptyRecord();
    return {
        text: typeof raw.text === 'string' ? raw.text : '',
        prev: typeof raw.prev === 'string' ? raw.prev : null,
        updatedAt: Number(raw.updatedAt) || 0,
        coveredIdx: Number.isFinite(raw.coveredIdx) ? raw.coveredIdx : null,
        anchor: raw.anchor ?? null,
        prevAnchor: raw.prevAnchor ?? null,
        prevCoveredIdx: raw.prevCoveredIdx ?? null,
        excludedText: typeof raw.excludedText === 'string' ? raw.excludedText : '',
        pendingWindows: Number(raw.pendingWindows) || 0,
        // Legacy records predate these fields; they read as healthy / no draft.
        attempts: Number(raw.attempts) || 0,
        nextRetryAt: Number(raw.nextRetryAt) || 0,
        rebuildDraft: (raw.rebuildDraft && typeof raw.rebuildDraft === 'object') ? { ...raw.rebuildDraft } : null,
    };
}

function _saveRecord(uuid, record) {
    const map = _map(true);
    if (!map || !uuid) return false;
    map[uuid] = record;
    saveSettingsDebounced();
    return true;
}

// A manual edit can describe more than the last automatic update covered.
// Keep the evidence boundary independent of the incremental read cursor.
function previousVersion(record) {
    return { prev: record.text || null, prevAnchor: record.anchor, prevCoveredIdx: record.coveredIdx };
}

const rewindResult = () => ({ status: 'skipped', reason: 'rewound', message: 'Story changed. Discarded the outdated update.' });

// A settled extraction snapshot can predate a perfectly valid manual note.
function historyForRun(uuid, snapshot) {
    return uuid === getChatUUID() ? storyMessages() ?? snapshot : snapshot;
}

/** The record with the anchors an earlier version saved made again, where they match the chat, and saved so. */
function withCurrentAnchors(uuid, record, messages) {
    const anchor = upgradedAnchor(record.anchor, messages);
    const prevAnchor = upgradedAnchor(record.prevAnchor, messages);
    const draftAnchor = upgradedAnchor(record.rebuildDraft?.anchor, messages);
    if (anchor === record.anchor && prevAnchor === record.prevAnchor && draftAnchor === record.rebuildDraft?.anchor) return record;
    const next = { ...record, anchor, prevAnchor, ...(draftAnchor ? { rebuildDraft: { ...record.rebuildDraft, anchor: draftAnchor } } : {}) };
    _saveRecord(uuid, next);
    return next;
}

function checkHistory(uuid, messages, deletion = false) {
    if (!Array.isArray(messages)) return;
    const record = withCurrentAnchors(uuid, getStoryStateRecord(uuid), messages);
    const beyondEnd = record.coveredIdx != null && record.coveredIdx > messages.length;
    const stale = record.text && (record.anchor ? !matches(record.anchor, messages)
        : beyondEnd || (deletion && record.coveredIdx == null));
    const draft = record.rebuildDraft;
    const staleDraft = draft && (draft.anchor ? !matches(draft.anchor, messages) : deletion || draft.coveredIdx > messages.length);
    const running = _inFlight.get(uuid);
    if (!stale && !staleDraft && !beyondEnd && !(deletion && running)) return;
    if (deletion) running?.controller?.abort();

    // A reply already in flight must fail the version guard, even with no committed note.
    if (running?.queued) {
        for (const resolve of running.queued.waiters) resolve(rewindResult());
        running.queued = null;
    }
    const next = { ...record, rebuildDraft: null, updatedAt: Math.max(Date.now(), record.updatedAt + 1),
        attempts: 0, nextRetryAt: 0, pendingWindows: 0 };
    if (stale) {
        const restore = record.prev && matches(record.prevAnchor, messages);
        next.excludedText = record.text;
        next.text = restore ? record.prev : '';
        next.anchor = restore ? record.prevAnchor : null;
        next.coveredIdx = restore ? record.prevCoveredIdx : null;
        next.prev = next.prevAnchor = next.prevCoveredIdx = null;
    } else if (next.coveredIdx > messages.length) {
        next.coveredIdx = messages.length;
    }
    _saveRecord(uuid, next);
    _notifyUpdated(uuid);
}

export function rewindStoryState(settings) {
    const uuid = getChatUUID();
    if (!uuid || (!_map(false)?.[uuid] && !_inFlight.has(uuid))) return;
    try {
        checkHistory(uuid, storyMessages(), true);
        placePromptBlock(STORY_STATE_PROMPT_TAG, '', settings);
    } catch (error) {
        log.warn('[StoryState] Could not verify the note after deletion. Will retry before injection.', error);
    }
}

// A completed EventBase job may still carry the pre-deletion array.
function outdatedRun(uuid, messages, boundary) {
    if (uuid !== getChatUUID() || !Array.isArray(messages)) return false;
    const live = storyMessages();
    if (!Array.isArray(live)) return false;
    const end = Number.isFinite(boundary) ? Math.min(messages.length, boundary) : messages.length;
    return end > live.length || !matches(historyOf(messages)(end), live);
}

/** @param {string} uuid @returns {string} the current note ('' when none) */
export function getStoryStateText(uuid) {
    return getStoryStateRecord(uuid).text;
}

/**
 * The note, unless the messages it was written from are gone (a rewind or a swipe): the test checkHistory makes before
 * it restores the earlier note, made here without restoring or saving anything.
 * @param {string} uuid
 * @param {object[]} messages
 * @returns {string}
 */
export function currentStoryStateText(uuid, messages) {
    const record = getStoryStateRecord(uuid);
    if (!Array.isArray(messages)) return record.text;
    const stale = record.anchor ? !matches(record.anchor, messages) : record.coveredIdx != null && record.coveredIdx > messages.length;
    return stale ? '' : record.text;
}

/**
 * Save a hand-edited note. It becomes the base of the next incremental update.
 * Capped like auto-updates; the previous text is kept for undo.
 * @param {string} uuid
 * @param {string} text
 * @param {number} [maxChars]
 * @returns {string} the stored (possibly truncated) text
 */
export function setStoryStateText(uuid, text, maxChars = DEFAULT_MAX_CHARS) {
    if (!uuid) return '';
    const rec = getStoryStateRecord(uuid);
    const next = truncateAtLine(String(text ?? '').replace(/\r\n?/g, '\n'), maxChars);
    if (next === rec.text) return next;
    // A hand edit invalidates any checkpointed draft built on the old note.
    const anchor = uuid === getChatUUID() ? historyOf(storyMessages())() : null;
    _saveRecord(uuid, { ...rec, ...(rec.text ? previousVersion(rec) : {}), anchor, text: next, updatedAt: Date.now(), rebuildDraft: null });
    return next;
}

/** Clear the note (and its undo copy). Keeps the covered-message cursor. */
export function clearStoryState(uuid) {
    if (!uuid) return;
    const rec = getStoryStateRecord(uuid);
    _saveRecord(uuid, { ..._emptyRecord(), coveredIdx: rec.coveredIdx, updatedAt: Date.now() });
}

/**
 * Restore the version before the last update.
 * @param {string} uuid
 * @returns {boolean} false when there is nothing to undo
 */
export function undoStoryState(uuid) {
    const rec = getStoryStateRecord(uuid);
    if (rec.prev === null) return false;
    const live = uuid === getChatUUID() ? storyMessages() : null;
    if (rec.prevAnchor && live && !matches(rec.prevAnchor, live)) return false;
    _saveRecord(uuid, { ...rec, text: rec.prev, anchor: rec.prevAnchor, coveredIdx: rec.prevCoveredIdx,
        prev: null, prevAnchor: null, prevCoveredIdx: null, updatedAt: Date.now(), rebuildDraft: null });
    return true;
}

// ---------------------------------------------------------------------------
// LLM call
// ---------------------------------------------------------------------------

/** Config problem found before any request (missing key / url / model). */
class StoryStateConfigError extends Error {
    constructor(message) { super(message); this.name = 'StoryStateConfigError'; }
}

/**
 * The route of the provider chosen in Core → EventBase model, the one Story State shares with EventBase extraction:
 * its connection profile, vLLM/Custom at its URL, or OpenRouter. A provider VectFox does not know stops the update
 * rather than running on OpenRouter unasked.
 * @param {object} settings
 * @returns {{provider: string, model?: string, vllmUrl?: string, connectionProfileId?: string, connectionProfilePage?: string}}
 * @throws {StoryStateConfigError}
 */
function _routeOfChosenProvider(settings) {
    const provider = (settings.chat_provider || 'openrouter').toLowerCase();
    if (provider === CONNECTION_PROFILE_PROVIDER) {
        // The call checks the profile before sending and names Core when it cannot be used.
        return { provider, connectionProfileId: settings.chat_connection_profile_id, connectionProfilePage: 'Core' };
    }
    if (provider !== 'openrouter' && provider !== 'vllm' && provider !== 'custom') {
        throw new StoryStateConfigError(`Story State: provider "${provider}" is not one VectFox knows. Choose one in Core → EventBase model.`);
    }
    const model = (settings.chat_model || '').trim();
    if (!model) throw new StoryStateConfigError('Story State: no model configured. Set the Model in Core → EventBase model.');
    if (provider === 'openrouter') {
        // Presence only: SillyTavern's server reads the real key.
        if (!getOpenRouterApiKey()) throw new StoryStateConfigError('Story State: OpenRouter API key not found. Add it in Core → EventBase model.');
        return { provider, model };
    }
    const vllmUrl = (settings.chat_vllm_url || '').trim();
    if (!vllmUrl) throw new StoryStateConfigError('Story State: Base URL not configured. Set it in Core → EventBase model.');
    // No key check: the key is optional, as a server such as KoboldCpp needs none.
    return { provider: 'vllm', model, vllmUrl };
}

async function _callLlm(prompt, settings, maxTokens, signal) {
    // A pre-aborted signal never queues (and never pays): the queue would refuse
    // it too, but the route check below must not run ahead of the cancellation.
    signal?.throwIfAborted();
    const route = _routeOfChosenProvider(settings);
    // Through the connection's model-call queue like every other feature, under
    // its own `storystate` label (not EventBase's): the wait for a rate-limit
    // place is ended by the caller's signal, and the signal rides on the call.
    const { content } = await modelCallQueueOf(route).run(() => postChatCompletion({
        feature: LLM_CALL_FEATURES.storyState,
        messages: [{ role: 'user', content: prompt }],
        ...route,
        maxTokens,
        temperature: settings.eventbase_temperature ?? DEFAULT_TEMPERATURE,
        timeoutMs: settings.eventbase_timeout_ms || DEFAULT_TIMEOUT_MS,
        contextLabel: 'Story State',
        signal: signal ?? null,
        ...resolveModelParameterStyle(settings),
    }), { signal: signal ?? null });
    return content;
}

// ---------------------------------------------------------------------------
// Shared run helpers: abort, backoff, draft checkpoints, between-step guards
// ---------------------------------------------------------------------------

const _isAbortError = (err, signal) => Boolean(signal?.aborted) || err?.name === 'AbortError';

const _abortedResult = (what) => ({
    status: 'skipped', reason: 'aborted',
    message: what === 'rebuild' ? 'Story State rebuild was cancelled before it finished.' : 'Story State update was cancelled before it finished.',
});

/** True when the stored note changed since `before` (text or version stamp). */
function _editedSince(now, before) {
    return now.text !== before.text || now.updatedAt !== before.updatedAt;
}

/** Checkpoint a partial walk on the record. The draft is NEVER injected. */
function _saveDraft(uuid, draft) {
    const now = getStoryStateRecord(uuid);
    _saveRecord(uuid, { ...now, rebuildDraft: draft });
}

function _clearDraft(uuid) {
    const now = getStoryStateRecord(uuid);
    if (now.rebuildDraft !== null) _saveRecord(uuid, { ...now, rebuildDraft: null });
}

/**
 * Guards checked between paid steps (and before committing). Returns a result
 * to stop with, or null to continue. Side effects by outcome: an edit clears
 * the draft (the walk is built on the old note), lock/abort keep the draft
 * checkpointed for a later resume, and the all-clear path checkpoints the
 * just-finished step before the next one is paid for.
 */
function _guardAfterStep({ uuid, before, rawSettings, signal, draft, what }) {
    const now = getStoryStateRecord(uuid);
    const live = uuid === getChatUUID() ? storyMessages() : null;
    if (live && !matches(draft.anchor, live)) {
        _clearDraft(uuid);
        return rewindResult();
    }
    if (_editedSince(now, before)) {
        _clearDraft(uuid);
        return { status: 'skipped', reason: 'edited_during_update', message: `The note was edited during the ${what} — result discarded.` };
    }
    if (resolveStoryStateConfig(extension_settings?.vecttauri ?? rawSettings).locked) {
        _saveDraft(uuid, draft);
        return { status: 'skipped', reason: 'locked', message: `Story State was locked during the ${what} — result discarded.` };
    }
    if (signal?.aborted) {
        _saveDraft(uuid, draft);
        return _abortedResult(what);
    }
    _saveDraft(uuid, draft);
    return null;
}

/** Record one failed auto-update attempt and arm its exponential backoff. */
function _recordUpdateFailure(uuid) {
    const now = getStoryStateRecord(uuid);
    const attempts = (now.attempts || 0) + 1;
    const delay = Math.min(BACKOFF_BASE_MS * 2 ** (attempts - 1), BACKOFF_MAX_MS);
    _saveRecord(uuid, { ...now, attempts, nextRetryAt: Date.now() + delay });
}

/** Pending windows left after settling a run's own snapshot delta. */
const _settledPending = (currentPending, snapshotPending) =>
    Math.max(0, (Number(currentPending) || 0) - (Number(snapshotPending) || 0));

function _notifyUpdated(uuid) {
    // Tell the UI (EventBase tab textarea) the note changed; cheap, listeners just re-read.
    if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
        document.dispatchEvent(new CustomEvent('vecttauri:story-state-updated', { detail: { uuid } }));
    }
}

/**
 * One paid step of a walk: prompt (previous note + this chunk), queued call,
 * parse and suspect-shrink guard. Callers map the outcome onto their own
 * result wording (and, for updates, the failure backoff).
 * @returns {Promise<{kind:'ok', text:string}|{kind:'aborted'}|{kind:'failed', described:object}
 *   |{kind:'unusable', reason:string, reply:unknown}|{kind:'suspect', text:string}>}
 */
async function _callAndParseStep({ previous, formatted, settings, cfg, signal }) {
    const prompt = buildStoryStateUpdatePrompt({
        previous,
        messages: formatted,
        maxChars: cfg.maxChars,
        mode: settings?.cjk_tokenizer_mode || 'intl',
    });
    let reply;
    try {
        reply = await _callLlm(prompt, settings, cfg.maxTokens, signal);
    } catch (err) {
        if (_isAbortError(err, signal)) return { kind: 'aborted' };
        return { kind: 'failed', described: _describeCallFailure(err) };
    }
    const parsed = parseStoryStateReply(reply, { maxChars: cfg.maxChars });
    if (!parsed.ok) return { kind: 'unusable', reason: parsed.reason, reply };
    if (isSuspectShrink(previous, parsed.text)) return { kind: 'suspect', text: parsed.text };
    return { kind: 'ok', text: parsed.text };
}

/** Steps a forward walk from 0 to `cursor` took (to resume progress counts). */
function _countStepsBefore(list, cursor) {
    let steps = 0;
    let i = 0;
    while (i < cursor) {
        const { text, next } = takeBackfillChunk(list, i, list.length);
        if (next <= i) break;
        if (text) steps++;
        i = next;
    }
    return steps;
}

// ---------------------------------------------------------------------------
// Update flow
// ---------------------------------------------------------------------------

function _truncateCodePoints(str, max) {
    if (typeof str !== 'string' || max <= 0) return '';
    const cp = Array.from(str);
    return cp.length <= max ? str : cp.slice(0, max).join('');
}

/** One chat message as a prompt line ('' when nothing readable is left after cleaning). */
function _formatFeedLine(m) {
    const speaker = m?.name || (m?.is_user ? 'User' : 'Assistant');
    let text = String(m?.mes ?? '');
    text = stripReasoningBlocks(text);
    text = String(cleanText(text) ?? '').trim();
    if (!text) return '';
    return `${speaker}: ${_truncateCodePoints(text, FEED_MESSAGE_CHAR_CAP)}`;
}

// One run per chat at a time, with ONE coalesced follow-up queued behind it:
// a caller arriving while busy replaces the queued run's params (last boundary
// wins) and chains its promise to that queued run, instead of being dropped
// as busy and losing its boundary. uuid → { queued: {kind, params, waiters} }
const _inFlight = new Map();

/**
 * Start a run now, or coalesce it behind the chat's running one. Every caller
 * folded into a batch resolves with that batch's one result.
 * @param {'update'|'rebuild'} kind
 * @param {object} params
 * @returns {Promise<StoryStateResult>}
 */
function _enqueueRun(kind, params) {
    const uuid = params?.uuid;
    if (!uuid) return Promise.resolve({ status: 'skipped', reason: 'no_chat', message: 'No chat is open.' });
    const entry = _inFlight.get(uuid);
    if (entry) {
        if (outdatedRun(uuid, params.messages, params.boundary)) return Promise.resolve(rewindResult());
        let waiter;
        const promise = new Promise((resolve) => { waiter = resolve; });
        if (entry.queued) {
            // Last boundary wins: replace the queued params, keep every waiter.
            entry.queued.kind = kind;
            entry.queued.params = params;
            entry.queued.waiters.push(waiter);
        } else {
            entry.queued = { kind, params, waiters: [waiter] };
        }
        return promise;
    }
    const fresh = { queued: null };
    _inFlight.set(uuid, fresh);
    let firstWaiter;
    const firstPromise = new Promise((resolve) => { firstWaiter = resolve; });
    // The driver: run batches sequentially until no coalesced follow-up remains.
    (async () => {
        let current = { kind, params, waiters: [firstWaiter] };
        while (current) {
            let result;
            try {
                // Ordinary updates have no caller signal. Cancel their queue wait or
                // request immediately on deletion. Preserve an explicit caller signal.
                fresh.controller = current.params.signal ? null : new AbortController();
                const run = fresh.controller ? { ...current.params, signal: fresh.controller.signal } : current.params;
                // A queued snapshot can become obsolete while the preceding call runs.
                if (outdatedRun(uuid, run.messages, current.kind === 'rebuild' ? undefined : run.boundary)) result = rewindResult();
                else result = current.kind === 'rebuild' ? await _runRebuild(run) : await _runUpdate(run);
            } catch (err) {
                const label = current.kind === 'rebuild' ? 'rebuild' : 'update';
                log.warn(`[StoryState] ${label} crashed (state untouched):`, err);
                result = { status: 'failed', reason: 'error', message: `Story State ${label} failed: ${err?.message || err}` };
            }
            for (const resolve of current.waiters) resolve(result);
            current = fresh.queued;
            fresh.queued = null;
        }
        if (_inFlight.get(uuid) === fresh) _inFlight.delete(uuid);
    })();
    return firstPromise;
}

/**
 * @typedef {object} StoryStateResult
 * @property {'updated'|'skipped'|'failed'} status
 * @property {string} reason   machine-readable cause
 * @property {string} message  short human sentence (shown by "Update now")
 */

/**
 * Run one incremental update. Never throws; never overwrites the stored note on
 * any failure.
 *
 * @param {object} params
 * @param {string} params.uuid
 * @param {object[]} params.messages  filtered chat messages (non-empty `mes`)
 * @param {number} [params.boundary]  messages [0, boundary) may be folded in (default: all)
 * @param {object} params.settings
 * @returns {Promise<StoryStateResult>}
 */
export function updateStoryState(params) {
    return _enqueueRun('update', params);
}

async function _runUpdate({ uuid, messages, boundary, settings: rawSettings, signal, _auto }) {
    const settings = rawSettings;
    const cfg = resolveStoryStateConfig(rawSettings);
    const list = Array.isArray(messages) ? messages : [];
    const end = Math.max(0, Math.min(list.length, Number.isFinite(boundary) ? boundary : list.length));

    if (signal?.aborted) return _abortedResult('update');
    const live = historyForRun(uuid, list);
    checkHistory(uuid, live);
    const before = getStoryStateRecord(uuid);
    if (cfg.locked) return { status: 'skipped', reason: 'locked', message: 'Story State is locked — unlock it to allow updates.' };
    // Auto-updates honour the failure backoff; a manual "Update now" bypasses it.
    if (_auto && before.nextRetryAt > Date.now()) {
        return { status: 'skipped', reason: 'backoff', message: '' };
    }
    // Windows counted up to this run's start: success settles exactly this
    // snapshot (by delta), so windows counted by a concurrent run survive.
    if (before.coveredIdx > end) {
        // A shorter settled boundary alone is not a deletion. checkHistory already
        // handled an actual rewind against the entire story.
        return { status: 'skipped', reason: 'no_new_messages', message: 'No new settled messages.' };
    }
    const prefix = historyOf(live);
    // Hand edits may refer to a turn still held back by AutoSync. An update
    // based on that text must retain the longer evidence boundary.
    const anchorAt = index => prefix(Math.max(index, before.anchor?.end ?? 0));
    const pendingSnapshot = before.pendingWindows;

    // Cursor: where the last update stopped — or where a checkpointed partial
    // walk stopped, whose working note resumes as the prompt's previous note.
    // A first run or a shrunken chat (stale positional cursor) walks from 0:
    // `coveredIdx` only ever advances over messages this run actually read.
    const draft = (before.rebuildDraft?.kind === 'update' && Number.isFinite(before.rebuildDraft.coveredIdx))
        ? before.rebuildDraft : null;
    let cursor;
    let working;
    if (draft && draft.coveredIdx >= 0 && draft.coveredIdx <= end) {
        cursor = draft.coveredIdx;
        working = (typeof draft.text === 'string' && draft.text) ? draft.text : before.text;
    } else if (before.coveredIdx !== null && before.coveredIdx <= end) {
        cursor = before.coveredIdx;
        working = before.text;
    } else {
        cursor = 0;
        working = before.text;
    }
    const start = cursor;

    const commitWorking = (finalText) => {
        const now = getStoryStateRecord(uuid);
        _saveRecord(uuid, {
            ...now,
            text: finalText,
            ...previousVersion(before),
            anchor: anchorAt(end),
            updatedAt: Date.now(),
            coveredIdx: end,
            pendingWindows: _settledPending(now.pendingWindows, pendingSnapshot),
            attempts: 0,
            nextRetryAt: 0,
            rebuildDraft: null,
        });
        log.lifecycle(`[StoryState] updated (${before.text.length} → ${finalText.length} chars, covered ${start}-${end})`);
        _notifyUpdated(uuid);
        return { status: 'updated', reason: 'ok', message: `Story State updated (${finalText.length} characters).` };
    };

    if (cursor >= end) {
        // A checkpoint that reached the end but stopped on lock/abort after its
        // last chunk commits now, with no further paid call.
        if (draft && cursor === end && typeof draft.text === 'string' && draft.text) {
            const guard = _guardAfterStep({
                uuid, before, rawSettings, signal, what: 'update',
                draft: { kind: 'update', text: draft.text, coveredIdx: end, anchor: anchorAt(end) },
            });
            if (guard) return guard;
            return commitWorking(draft.text);
        }
        // Nothing new: settle a snapshot whose messages a just-finished run
        // already covered (a coalesced duplicate), so pending cannot strand.
        if (!draft && before.coveredIdx === end && pendingSnapshot > 0) {
            _saveRecord(uuid, { ...before, pendingWindows: _settledPending(before.pendingWindows, pendingSnapshot) });
        }
        return { status: 'skipped', reason: 'no_new_messages', message: 'No new messages since the last update.' };
    }

    let resultText = working;
    let chunks = 0;
    while (cursor < end) {
        if (signal?.aborted) {
            if (chunks > 0) _saveDraft(uuid, { kind: 'update', text: resultText, coveredIdx: cursor, anchor: anchorAt(cursor) });
            return _abortedResult('update');
        }
        const { text: formatted, next } = takeBackfillChunk(list, cursor, end);
        if (next <= cursor) break;
        if (!formatted) { cursor = next; continue; }
        if (chunks >= MAX_UPDATE_CHUNKS_PER_RUN) {
            _saveDraft(uuid, { kind: 'update', text: resultText, coveredIdx: cursor, anchor: anchorAt(cursor) });
            return { status: 'skipped', reason: 'partial', message: 'Story State update is partway through a large gap — it will resume on the next update.' };
        }

        const step = await _callAndParseStep({ previous: resultText, formatted, settings, cfg, signal });
        if (_editedSince(getStoryStateRecord(uuid), before)) return { status: 'skipped', reason: 'edited_during_update', message: 'Story State changed during the call.' };
        if (step.kind === 'aborted') return _abortedResult('update');
        if (step.kind === 'failed') {
            _recordUpdateFailure(uuid);
            return step.described;
        }
        if (step.kind === 'unusable') {
            log.warn(`[StoryState] reply rejected (${step.reason}) — keeping the previous state. Reply start: ${String(step.reply ?? '').slice(0, 200)}`);
            _recordUpdateFailure(uuid);
            return { status: 'failed', reason: step.reason, message: `The model's reply was unusable (${step.reason}) — the previous state was kept.` };
        }
        if (step.kind === 'suspect') {
            log.warn(`[StoryState] reply rejected (suspect shrink ${step.text.length} vs ${resultText.length} chars) — keeping the previous state`);
            _recordUpdateFailure(uuid);
            return { status: 'failed', reason: 'suspect', message: 'The new state was much shorter than the old one — treated as unreliable, the previous state was kept.' };
        }

        resultText = step.text;
        cursor = next;
        chunks++;
        // Between chunks: honour a lock, hand edit or cancellation made during
        // the call BEFORE paying for the next chunk; checkpoint this chunk.
        const guard = _guardAfterStep({
            uuid, before, rawSettings, signal, what: 'update',
            draft: { kind: 'update', text: resultText, coveredIdx: cursor, anchor: anchorAt(cursor) },
        });
        if (guard) return guard;
    }

    if (chunks === 0) return { status: 'skipped', reason: 'no_new_messages', message: 'No new messages since the last update.' };
    return commitWorking(resultText);
}

// ---------------------------------------------------------------------------
// Rebuild from the whole chat
// ---------------------------------------------------------------------------
// Rebuild walks the whole chat oldest → newest in chunks, feeding the working
// note back in each time. Every step is checkpointed as a draft (never
// injected), so a failed or cancelled rebuild resumes instead of re-paying;
// the stored note itself is committed only once EVERY step succeeded.

/**
 * Take the next chunk of a chat for a rebuild, walking FORWARD from `start`
 * (the newest-first rule of an incremental update would drop the oldest lines).
 * Always consumes at least one readable message so the walk cannot stall.
 *
 * @param {object[]} list
 * @param {number} start
 * @param {number} end
 * @returns {{ text: string, next: number }} next = index to continue from
 */
export function takeBackfillChunk(list, start, end) {
    const lines = [];
    let total = 0;
    let i = start;
    for (; i < end && lines.length < FEED_MAX_MESSAGES; i++) {
        const line = _formatFeedLine(list[i]);
        if (!line) continue;
        if (lines.length && total + line.length > FEED_TOTAL_CHAR_CAP) break;
        lines.push(line);
        total += line.length;
    }
    return { text: lines.join('\n\n'), next: i };
}

/**
 * How many LLM calls a rebuild of this chat would make (for the confirm dialog).
 * @param {object[]} messages
 * @returns {number}
 */
export function estimateRebuildCalls(messages) {
    const list = Array.isArray(messages) ? messages : [];
    let i = 0;
    let calls = 0;
    while (i < list.length) {
        const { text, next } = takeBackfillChunk(list, i, list.length);
        if (next <= i) break;
        if (text) calls++;
        i = next;
    }
    return calls;
}

/**
 * Rebuild the note from the whole chat. Never throws; never touches the stored
 * note unless every step succeeded. The previous note becomes the undo target.
 *
 * @param {object} params
 * @param {string} params.uuid
 * @param {object[]} params.messages  filtered chat messages (non-empty `mes`)
 * @param {object} params.settings
 * @param {(done: number, total: number) => void} [params.onProgress]
 * @returns {Promise<StoryStateResult>}
 */
export function rebuildStoryState(params) {
    return _enqueueRun('rebuild', params);
}

async function _runRebuild({ uuid, messages, settings: rawSettings, onProgress, signal }) {
    const settings = rawSettings;
    const cfg = resolveStoryStateConfig(rawSettings);
    if (signal?.aborted) return _abortedResult('rebuild');
    if (cfg.locked) return { status: 'skipped', reason: 'locked', message: 'Story State is locked — unlock it to allow a rebuild.' };

    const list = Array.isArray(messages) ? messages : [];
    checkHistory(uuid, historyForRun(uuid, list));
    const total = estimateRebuildCalls(list);
    if (total === 0) return { status: 'skipped', reason: 'no_new_messages', message: 'The chat has no readable messages to build a note from.' };

    const before = getStoryStateRecord(uuid);
    const anchorAt = historyOf(list);
    const pendingSnapshot = before.pendingWindows;
    // Resume a checkpointed rebuild from its draft (never injected); a stale
    // draft past the end of this list is ignored and the walk restarts.
    const draft = (before.rebuildDraft?.kind === 'rebuild' && Number.isFinite(before.rebuildDraft.coveredIdx)
        && before.rebuildDraft.coveredIdx >= 0 && before.rebuildDraft.coveredIdx <= list.length)
        ? before.rebuildDraft : null;
    let working = draft ? (typeof draft.text === 'string' ? draft.text : '') : '';
    let cursor = draft ? draft.coveredIdx : 0;
    let done = draft ? (Number.isFinite(draft.done) ? draft.done : _countStepsBefore(list, cursor)) : 0;

    while (cursor < list.length) {
        if (signal?.aborted) return _abortedResult('rebuild');
        const { text: formatted, next } = takeBackfillChunk(list, cursor, list.length);
        if (next <= cursor) break;
        if (!formatted) { cursor = next; continue; }

        const step = await _callAndParseStep({ previous: working, formatted, settings, cfg, signal });
        if (_editedSince(getStoryStateRecord(uuid), before)) return { status: 'skipped', reason: 'edited_during_update', message: 'Story State changed during the call.' };
        if (step.kind === 'aborted') return _abortedResult('rebuild');
        if (step.kind === 'failed') {
            const r = step.described;
            return { ...r, message: `Rebuild stopped at step ${done + 1}/${total}: ${r.message} The existing note was not changed.` };
        }
        if (step.kind === 'unusable') {
            log.warn(`[StoryState] rebuild step ${done + 1}/${total} rejected (${step.reason}). Reply start: ${String(step.reply ?? '').slice(0, 200)}`);
            return { status: 'failed', reason: step.reason, message: `Rebuild stopped at step ${done + 1}/${total}: the model's reply was unusable (${step.reason}). The existing note was not changed.` };
        }
        if (step.kind === 'suspect') {
            return { status: 'failed', reason: 'suspect', message: `Rebuild stopped at step ${done + 1}/${total}: the note shrank sharply, so it was treated as unreliable. The existing note was not changed.` };
        }
        working = step.text;
        cursor = next;
        done++;
        try { onProgress?.(done, total); } catch { /* progress is cosmetic */ }
        // Between steps: honour a lock, hand edit or cancellation BEFORE paying
        // for the next step, and checkpoint this step for a resume.
        const guard = _guardAfterStep({
            uuid, before, rawSettings, signal, what: 'rebuild',
            draft: { kind: 'rebuild', text: working, coveredIdx: cursor, anchor: anchorAt(cursor), done },
        });
        if (guard) return guard;
    }

    // A resumed draft already at the end still passes the final guards (an edit
    // between runs clears the draft, see setStoryStateText) before committing.
    const finalGuard = _guardAfterStep({
        uuid, before, rawSettings, signal, what: 'rebuild',
        draft: { kind: 'rebuild', text: working, coveredIdx: cursor, anchor: anchorAt(cursor), done },
    });
    if (finalGuard) return finalGuard;

    const now = getStoryStateRecord(uuid);
    _saveRecord(uuid, {
        ...now,
        text: working,
        ...previousVersion(before),
        anchor: anchorAt(),
        updatedAt: Date.now(),
        coveredIdx: list.length,
        pendingWindows: _settledPending(now.pendingWindows, pendingSnapshot),
        attempts: 0,
        nextRetryAt: 0,
        rebuildDraft: null,
    });
    log.lifecycle(`[StoryState] rebuilt from ${list.length} message(s) in ${done} step(s) (${before.text.length} → ${working.length} chars)`);
    _notifyUpdated(uuid);
    return { status: 'updated', reason: 'ok', message: `Story State rebuilt from the whole chat (${done} step(s), ${working.length} characters).` };
}

/**
 * Map a failed call to a result. Only model-config errors raise a toast here, via
 * the shared de-duped notifier; connection and upstream-rejection toasts are raised
 * by postChatCompletion itself. Auth/config problems also break EventBase
 * extraction (same credentials), which already surfaces them — here they are
 * logged and returned for "Update now" to display.
 * @param {unknown} err
 * @returns {StoryStateResult}
 */
function _describeCallFailure(err) {
    if (isInvalidModelConfigError(err) || (err instanceof LlmCallError && err.kind === 'model_config')) {
        notifyInvalidModel(err.message);
        return { status: 'failed', reason: 'model_config', message: err.message };
    }
    // The provider's request deadline: TauriTavern reports it as an AbortError, which the provider turns into a
    // TimeoutError (llm-provider-call), so a timeout is a failed update whose backoff is armed, not a silent cancel.
    if (err?.name === 'TimeoutError') {
        log.warn(`[StoryState] LLM call timed out: ${err?.message || err}`);
        return { status: 'failed', reason: 'timeout', message: 'Story State update failed (timeout): the model did not answer in time.' };
    }
    if (err instanceof LlmCallError) {
        log.warn(`[StoryState] LLM call failed (${err.kind}): ${err.message}`);
        return { status: 'failed', reason: err.kind, message: `Story State update failed (${err.kind}): ${err.message}` };
    }
    if (err instanceof StoryStateConfigError) {
        log.warn(`[StoryState] ${err.message}`);
        return { status: 'failed', reason: 'config', message: err.message };
    }
    throw err; // unknown → caught by updateStoryState's crash handler
}

/**
 * Auto-update hook, called at the end of an EventBase auto-sync ingestion run.
 * Counts extraction windows and updates every `story_state_update_every`.
 * Cheap and safe to call unconditionally: exits when the feature is off, the
 * master switch is off, or the note is locked. Never throws.
 *
 * @param {object} params
 * @param {string} params.uuid
 * @param {object[]} params.messages     filtered chat messages (same list the run used)
 * @param {number} params.boundary       commit boundary: messages [0, boundary) are settled
 * @param {number} params.windowsProcessed extraction windows this run completed
 * @param {object} params.settings
 * @returns {Promise<StoryStateResult>}
 */
export async function onExtractionRun({ uuid, messages, boundary, windowsProcessed, settings }) {
    try {
        const cfg = resolveStoryStateConfig(settings);
        if (!cfg.enabled || !isVectFoxEnabled(settings) || !uuid || !(windowsProcessed > 0)) {
            return { status: 'skipped', reason: 'off', message: '' };
        }
        if (cfg.locked) return { status: 'skipped', reason: 'locked', message: '' };

        if (outdatedRun(uuid, messages, boundary)) return rewindResult();
        checkHistory(uuid, historyForRun(uuid, messages));
        const rec = getStoryStateRecord(uuid);
        const pending = rec.pendingWindows + windowsProcessed;
        // Counted first, always: even a backed-off batch stays counted, it just
        // does not pay for a retry until the backoff window has passed.
        _saveRecord(uuid, { ...rec, pendingWindows: pending });
        if (pending < cfg.updateEvery) {
            return { status: 'skipped', reason: 'not_due', message: '' };
        }
        if (rec.nextRetryAt > Date.now()) {
            return { status: 'skipped', reason: 'backoff', message: '' };
        }
        return await updateStoryState({ uuid, messages, boundary, settings, _auto: true });
    } catch (err) {
        log.warn('[StoryState] auto-update hook failed (non-fatal):', err);
        return { status: 'failed', reason: 'error', message: String(err?.message || err) };
    }
}

/**
 * Hook for a finished manual / backfill ingestion (Vectorize Content, Resume): it
 * has just read the whole chat, so build the note too instead of leaving the user to
 * press "Rebuild" separately. Deliberately conservative — it only runs when the chat
 * has NO note yet, so a note the user wrote or edited is never overwritten.
 * Never throws.
 *
 * @param {object} params
 * @param {string} params.uuid
 * @param {object[]} params.messages  the chat messages the ingestion covered
 * @param {object} params.settings
 * @param {(done: number, total: number) => void} [params.onProgress]
 * @returns {Promise<StoryStateResult>}
 */
export async function onFullIngestionRun({ uuid, messages, settings, onProgress, signal }) {
    try {
        const cfg = resolveStoryStateConfig(settings);
        if (!cfg.enabled || !isVectFoxEnabled(settings) || !uuid) {
            return { status: 'skipped', reason: 'off', message: '' };
        }
        if (cfg.locked) return { status: 'skipped', reason: 'locked', message: '' };
        if (getStoryStateRecord(uuid).text.trim()) {
            return { status: 'skipped', reason: 'has_note', message: '' };
        }
        const readable = (Array.isArray(messages) ? messages : []).filter(m => m?.mes && String(m.mes).trim());
        return await rebuildStoryState({ uuid, messages: readable, settings, onProgress, signal });
    } catch (err) {
        log.warn('[StoryState] post-ingestion rebuild failed (non-fatal):', err);
        return { status: 'failed', reason: 'error', message: String(err?.message || err) };
    }
}

// ---------------------------------------------------------------------------
// Injection
// ---------------------------------------------------------------------------

const _encoder = new TextEncoder();
const utf8Bytes = text => _encoder.encode(text).length;

/**
 * Inject (or clear) the story-state block. Synchronous and self-clearing: empty
 * note, feature off, master switch off or no chat all leave the slot empty.
 * Never throws — a failure here must not break generation.
 *
 * @param {object} settings - extension_settings.vecttauri
 * @returns {{injected: boolean, chars: number}}
 */
export function runStoryStateInjection(settings) {
    try {
        const cfg = resolveStoryStateConfig(settings);
        const uuid = (cfg.enabled && isVectFoxEnabled(settings)) ? getChatUUID() : null;
        if (uuid && _map(false)?.[uuid]) checkHistory(uuid, storyMessages());
        const stored = uuid ? getStoryStateText(uuid) : '';
        let note = truncateAtLine(stored, cfg.maxChars);
        const requestedLines = stored ? stored.split('\n').length : 0;
        let droppedLines = 0;
        if (stored && note !== stored) {
            const keptLines = note ? note.split('\n').length : 0;
            droppedLines = Math.max(0, requestedLines - keptLines);
            log.domain('injection', 'trace', `[StoryState] Max characters (${cfg.maxChars}) trimmed ${droppedLines} line(s) of the note`);
        }
        // A split scene budget cuts it further to its share, in UTF-8 bytes, including the
        // block wrapper, with no floor: when the wrapper itself leaves no room the note is
        // left out, and any trimming of the note is logged with its line count.
        const share = settings._sceneBudget?.caps?.state;
        if (note && Number.isSafeInteger(share)) {
            const original = note;
            const wrapperBytes = utf8Bytes(buildStoryStateBlock('x')) - 1;
            const bodyBytes = Math.max(0, share - wrapperBytes);
            const kept = bodyBytes > 0 ? truncateAtLine(original, bodyBytes, utf8Bytes) : '';
            const originalLines = original.split('\n').length;
            const keptLines = kept ? kept.split('\n').length : 0;
            const shareDropped = Math.max(0, originalLines - keptLines);
            if (kept !== original) {
                log.domain('injection', 'trace', `[StoryState] The scene's share (${share} bytes) trimmed ${shareDropped} line(s) of the note${kept ? '' : ' (the block wrapper leaves no room, so the note is left out)'}`);
            }
            droppedLines += shareDropped;
            note = kept;
        }
        if (requestedLines > 0) noteMemoryBlockBudget('state', { requested: requestedLines, dropped: droppedLines });
        const block = note ? buildStoryStateBlock(note) : '';
        placePromptBlock(STORY_STATE_PROMPT_TAG, block, settings);
        if (block) log.domain('injection', 'trace', `[StoryState] Injected ${block.length} chars under ${STORY_STATE_PROMPT_TAG}`);
        return { injected: !!block, chars: block.length };
    } catch (err) {
        log.warn('[StoryState] injection failed (non-fatal):', err);
        return { injected: false, chars: 0 };
    }
}
