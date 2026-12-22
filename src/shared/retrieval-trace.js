/**
 * ============================================================================
 * RETRIEVAL TRACE (Retrieval Inspector)
 * ============================================================================
 * Compact, in-memory record of the MOST RECENT EventBase retrieval per chat, so
 * the "Last retrieval" inspector can explain which events were injected, their
 * scores, and which near-miss candidates were dropped and why.
 *
 * Design constraints:
 *  - Memory only: one trace per chat, bounded chat count, never persisted.
 *  - Bounded: candidates capped at MAX_CANDIDATES, strings truncated.
 *  - Pure + defensive: buildRetrievalTrace never throws (returns null) and never
 *    mutates the retrieval pipeline's objects — retrieval results are identical
 *    with the inspector on or off.
 *  - A search's trace is provisional: it shows the search's top-K before the memory
 *    block trims it. `recordRetrievalTrace` gives it a token and
 *    `finalizeRetrievalTrace` overlays what was actually injected (events, bytes,
 *    shared-budget finalize and budget drops), only while that trace is still the
 *    current one for its chat.
 * ============================================================================
 */

import { extension_settings } from '../sillytavern/settings.js';

export const MAX_CANDIDATES = 60;
export const MAX_SUMMARY_CHARS = 160;
export const MAX_QUERY_CHARS = 300;
/** Cap on the key lists a finalization may add to a trace (injected events, dropped events). */
export const MAX_FINAL_KEYS = 100;
/** Cap on a finalization's note. */
export const MAX_TRACE_NOTE_CHARS = 160;
const MAX_CHATS = 10;

/** Statuses a candidate can end in. Only reasons the pipeline actually computes. */
export const TRACE_STATUS = Object.freeze({
    INJECTED: 'injected',
    BELOW_TOP_K: 'below_top_k',
    BELOW_MIN_IMPORTANCE: 'below_min_importance',
    DEDUPED: 'deduped',
    FILTERED_OTHER: 'filtered_other',
    // Pinned: the Core Facts block already shows it, so the memory block leaves it out.
    ALREADY_CORE_FACT: 'already_core_fact',
    // Within top-K, but Event variety gave its seat to an event of another type.
    CEDED_TO_VARIETY: 'ceded_to_variety',
    CEDED_TO_RECALL: 'ceded_to_recall',
    // Kept by the search's top-K, then left out when formatting or the budget trimmed the block.
    TRIMMED_BY_BUDGET: 'trimmed_by_budget',
    // Kept by the pre-search, then left out because the StoryArc block replaced its events.
    REPLACED_BY_STORY_ARC: 'replaced_by_story_arc',
});

/** Hover text for the statuses whose reason the label alone does not tell. */
const STATUS_NOTES = Object.freeze({
    [TRACE_STATUS.FILTERED_OTHER]: 'already visible in recent context (dedup depth)',
    [TRACE_STATUS.ALREADY_CORE_FACT]: 'pinned, so the Core Facts block already shows it',
    [TRACE_STATUS.CEDED_TO_RECALL]: 'the last seat went to a matching pending thread or story date',
    [TRACE_STATUS.CEDED_TO_VARIETY]: 'scored within top-K, but Event variety gave its seat to an event of another type',
    [TRACE_STATUS.TRIMMED_BY_BUDGET]: 'kept by the search, then dropped when formatting or the budget trimmed the block',
    [TRACE_STATUS.REPLACED_BY_STORY_ARC]: 'the StoryArc block replaced the pre-search events for this reply',
});

/** @param {object} [settings] */
export function isInspectorEnabled(settings) {
    const target = settings ?? extension_settings?.vecttauri;
    return target?.eventbase_inspector_enabled !== false;
}

function _trunc(value, max) {
    const s = String(value ?? '').replace(/\s+/g, ' ').trim();
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function _num(value, digits = 3) {
    return typeof value === 'number' && Number.isFinite(value)
        ? Number(value.toFixed(digits))
        : null;
}

function _keyOf(e) {
    return e?.event_id ?? e?._hash ?? null;
}

/** An event key as a comparable string; '' for a missing or unusable key. */
function _keyString(key) {
    if (typeof key === 'string') return key.trim();
    if (typeof key === 'number' && Number.isFinite(key)) return String(key);
    return '';
}

function _boundedCount(value, fallback) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback;
    return Math.min(Math.floor(value), 1000000);
}

/**
 * Build the trace for one retrieveEvents run.
 *
 * Stage arrays hold the SAME object references flowing through the pipeline, so
 * membership is decided by identity (Set) — no re-scoring, no mutation. The trace
 * is provisional until finalizeRetrievalTrace overlays the actual injection.
 *
 * @param {object} input
 * @param {string} [input.queryText]        - keywordQuery || searchText
 * @param {string} [input.backend]          - settings.vector_backend
 * @param {object[]} input.rejected         - candidates removed by the min-importance filter (never scored)
 * @param {object[]} input.scored           - post importance filter, sorted by final score (desc)
 * @param {object[]} input.deduped          - survivors of similarity dedup
 * @param {object[]} input.contextDeduped   - survivors of dedup-depth filter
 * @param {object[]} [input.coreDeduped]    - survivors of the Core Facts dedup (omitted: none left out)
 * @param {object[]} [input.ceded]          - top-K events that gave their seat to Event variety
 * @param {object|null} [input.displaced] - last event replaced by scene recall
 * @param {object[]} input.final            - top-K slice (injected by the search)
 * @param {Map<object, object>|WeakMap<object, object>} [input.components] - per-scored-object score components
 * @returns {object|null} trace, or null on malformed input
 */
export function buildRetrievalTrace(input) {
    try {
        const { rejected, scored, deduped, contextDeduped, final } = input || {};
        if (![rejected, scored, deduped, contextDeduped, final].every(Array.isArray)) return null;

        const dedupedSet = new Set(deduped);
        const contextSet = new Set(contextDeduped);
        const finalSet = new Set(final);
        const scoredSet = new Set(scored);
        const coreSet = Array.isArray(input.coreDeduped) ? new Set(input.coreDeduped) : null;
        const cededSet = new Set(Array.isArray(input.ceded) ? input.ceded : []);

        const rows = [];
        const pushRow = (e, rank, scoredEntry) => {
            if (!e || typeof e !== 'object') return;
            let status;
            if (finalSet.has(e)) status = TRACE_STATUS.INJECTED;
            else if (!scoredSet.has(e)) status = TRACE_STATUS.BELOW_MIN_IMPORTANCE;   // only reachable via `rejected`
            else if (!dedupedSet.has(e)) status = TRACE_STATUS.DEDUPED;
            else if (!contextSet.has(e)) status = TRACE_STATUS.FILTERED_OTHER;
            else if (coreSet && !coreSet.has(e)) status = TRACE_STATUS.ALREADY_CORE_FACT;
            else if (e === input.displaced) status = TRACE_STATUS.CEDED_TO_RECALL;
            else if (cededSet.has(e)) status = TRACE_STATUS.CEDED_TO_VARIETY;
            else status = TRACE_STATUS.BELOW_TOP_K;

            const comps = scoredEntry ? (input.components?.get?.(e) || null) : null;
            rows.push({
                key: _keyOf(e),
                summary: _trunc(e.summary || e.text, MAX_SUMMARY_CHARS),
                eventType: e.event_type ? _trunc(e.event_type, 40) : null,
                importance: _num(e.importance, 1),
                position: Number.isSafeInteger(e.source_window_end) ? e.source_window_end : null,
                rank,
                status,
                // Raw similarity as reported by the backend (null when it reports none).
                cosine: e._rerankApplied ? null : _num(typeof e.vectorScore === 'number' ? e.vectorScore : e.score),
                finalScore: scoredEntry ? _num(e._finalScore) : null,
                native: !!e._rerankApplied,
                components: comps,
                note: STATUS_NOTES[status] ?? (e._recallReason === 'thread' ? 'Matched a pending thread'
                    : e._recallReason === 'date' ? 'Matched an explicit story date' : null),
            });
        };

        // Ranked candidates first (pipeline order), then importance-filtered ones.
        scored.forEach((e, i) => pushRow(e, i + 1, true));
        for (const e of rejected) pushRow(e, null, false);

        const native = rows.filter(r => r.native).length;
        return {
            ts: Date.now(),
            query: _trunc(input.queryText, MAX_QUERY_CHARS),
            backend: _trunc(input.backend || 'standard', 24),
            // 'native' = Qdrant formula scored all; 'js' = client pipeline; 'mixed' = both (e.g. archive events).
            rerank: native === 0 ? 'js' : (native === rows.length ? 'native' : 'mixed'),
            totalCandidates: rows.length,
            truncated: rows.length > MAX_CANDIDATES,
            injectedCount: final.length,
            candidates: rows.slice(0, MAX_CANDIDATES),
            // Final injection fields: set by finalizeRetrievalTrace once formatting and the
            // optional shared-budget finalize have decided the block.
            finalized: false,
            injectedBytes: null,
            sharedBudgetFinalized: false,
            finalInjectedKeys: [],
            budgetDroppedCount: 0,
            budgetDroppedKeys: [],
        };
    } catch {
        return null;
    }
}

/**
 * Overlay a final block onto a current trace. A row previously marked injected whose
 * event is not in `injectedEventIds` becomes `droppedStatus` with `droppedNote`; the
 * trace's counts, byte size and key lists are clamped and capped. Never throws.
 *
 * @param {object} trace - The current trace object for a chat
 * @param {object} overlay
 * @param {unknown[]} [overlay.injectedEventIds] - Keys of the events actually injected (event_id, else hash)
 * @param {number} [overlay.injectedCount] - Actual events in the block (defaults to the key list's length)
 * @param {number} [overlay.injectedBytes] - UTF-8 bytes of the complete block, framing included
 * @param {boolean} [overlay.sharedBudgetFinalized] - Whether the shared-budget finalize produced the block
 * @param {unknown[]} [overlay.droppedEventKeys] - Keys of events kept by the search and left out of the block
 * @param {number} [overlay.droppedCount] - Actual number dropped (defaults to the key list's length)
 * @param {string} [overlay.droppedStatus] - TRIMMED_BY_BUDGET (default) or REPLACED_BY_STORY_ARC
 * @param {string} [overlay.droppedNote] - Hover note for dropped rows; the status's default note when absent
 * @returns {boolean} Whether the overlay was applied
 */
function _applyFinalization(trace, overlay) {
    const droppedStatus = overlay.droppedStatus === TRACE_STATUS.REPLACED_BY_STORY_ARC
        ? TRACE_STATUS.REPLACED_BY_STORY_ARC
        : TRACE_STATUS.TRIMMED_BY_BUDGET;
    const droppedNote = typeof overlay.droppedNote === 'string' && overlay.droppedNote.trim()
        ? _trunc(overlay.droppedNote, MAX_TRACE_NOTE_CHARS)
        : STATUS_NOTES[droppedStatus];
    const finalKeys = [];
    const finalSet = new Set();
    for (const raw of Array.isArray(overlay.injectedEventIds) ? overlay.injectedEventIds : []) {
        const key = _keyString(raw);
        if (!key || finalSet.has(key)) continue;
        finalSet.add(key);
        finalKeys.push(key);
        if (finalKeys.length >= MAX_FINAL_KEYS) break;
    }
    const rows = Array.isArray(trace.candidates) ? trace.candidates : [];
    let transitioned = 0;
    const transitionedKeys = [];
    for (const row of rows) {
        if (!row || row.status !== TRACE_STATUS.INJECTED) continue;
        const rowKey = _keyString(row.key);
        if (rowKey && finalSet.has(rowKey)) continue;
        row.status = droppedStatus;
        row.note = droppedNote;
        transitioned++;
        if (rowKey && !transitionedKeys.includes(rowKey) && transitionedKeys.length < MAX_FINAL_KEYS) transitionedKeys.push(rowKey);
    }
    const hasProvidedDropped = Array.isArray(overlay.droppedEventKeys);
    const droppedKeys = [];
    const droppedSeen = new Set();
    for (const raw of hasProvidedDropped ? overlay.droppedEventKeys : transitionedKeys) {
        const key = _keyString(raw);
        if (!key || droppedSeen.has(key)) continue;
        droppedSeen.add(key);
        droppedKeys.push(key);
        if (droppedKeys.length >= MAX_FINAL_KEYS) break;
    }
    const droppedCount = hasProvidedDropped
        ? _boundedCount(overlay.droppedCount, droppedKeys.length)
        : transitioned;
    const budgetDropped = droppedStatus === TRACE_STATUS.TRIMMED_BY_BUDGET;
    trace.finalized = true;
    trace.injectedCount = _boundedCount(overlay.injectedCount, finalKeys.length);
    trace.injectedBytes = _boundedCount(overlay.injectedBytes, 0);
    trace.sharedBudgetFinalized = overlay.sharedBudgetFinalized === true;
    trace.finalInjectedKeys = finalKeys;
    trace.budgetDroppedCount = budgetDropped ? droppedCount : 0;
    trace.budgetDroppedKeys = budgetDropped ? droppedKeys : [];
    trace.finalizedAt = Date.now();
    return true;
}

// ---------------------------------------------------------------------------
// Last-trace-per-chat store (memory only)
// ---------------------------------------------------------------------------

const _traces = new Map();
const _tokens = new Map();
// Each chat's last trace that was not a test search's, with its token: what the memory receipt counts.
const _replies = new Map();
let _tokenSequence = 0;

function _newTraceToken() {
    _tokenSequence = (_tokenSequence + 1) % 0x7fffffff;
    return `rt_${Date.now().toString(36)}_${_tokenSequence.toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Record the latest trace for a chat and give it a token for a later safe finalization.
 * The token is also attached to the trace as a non-enumerable `token` property where the
 * trace allows it. Never throws.
 *
 * @param {unknown} chatId
 * @param {object} trace
 * @param {{isPreview?: boolean}} [options] - isPreview: a test search's, which leaves the reply's trace in place
 * @returns {string|null} The trace's token, or null when nothing was recorded
 */
export function recordRetrievalTrace(chatId, trace, { isPreview = false } = {}) {
    try {
        if (!trace || typeof trace !== 'object' || Array.isArray(trace)) return null;
        const key = String(chatId ?? '');
        const token = _newTraceToken();
        _traces.delete(key);            // re-insert to keep Map order = recency
        _traces.set(key, trace);
        _tokens.set(key, token);
        if (!isPreview) _replies.set(key, { trace, token });
        try {
            Object.defineProperty(trace, 'token', { value: token, enumerable: false, configurable: true, writable: true });
        } catch {
            // A frozen trace still has its token in _tokens, which is what finalization checks.
        }
        while (_traces.size > MAX_CHATS) {
            const oldest = _traces.keys().next().value;
            _traces.delete(oldest);
            _tokens.delete(oldest);
            _replies.delete(oldest);
        }
        return token;
    } catch {
        return null; /* never throw into the generation path */
    }
}

/**
 * Overlay the final injected block on a chat's trace, only when `token` still identifies
 * that chat's latest trace or its latest reply's. A replaced trace, a different chat and malformed input all
 * answer false without changing anything. Never throws.
 *
 * @param {unknown} chatId
 * @param {unknown} token - From recordRetrievalTrace
 * @param {object} overlay - See _applyFinalization
 * @returns {boolean} Whether the overlay was applied
 */
export function finalizeRetrievalTrace(chatId, token, overlay) {
    try {
        if (typeof token !== 'string' || !token || !overlay || typeof overlay !== 'object') return false;
        const key = String(chatId ?? '');
        const reply = _replies.get(key);
        let trace = null;
        if (_tokens.get(key) === token) trace = _traces.get(key);
        else if (reply?.token === token) trace = reply.trace;
        if (!trace) return false;
        if (Object.isFrozen(trace)) return false;
        return _applyFinalization(trace, overlay);
    } catch {
        return false;
    }
}

/** @returns {object|null} */
export function getLastRetrievalTrace(chatId) {
    return _traces.get(String(chatId ?? '')) || null;
}

/** @returns {object|null} The chat's last trace that was not a test search's */
export function getReplyRetrievalTrace(chatId) {
    return _replies.get(String(chatId ?? ''))?.trace || null;
}

/** @internal Resets module state between tests. */
export function clearRetrievalTraces() {
    _traces.clear();
    _tokens.clear();
    _replies.clear();
}
