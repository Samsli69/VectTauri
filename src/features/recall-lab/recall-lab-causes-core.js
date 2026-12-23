/**
 * ============================================================================
 * RECALL LAB — MISS CAUSES CORE
 * ============================================================================
 * Why an expected memory was missed, read from the compact trace the dry-run search left
 * (src/shared/retrieval-trace.js). A miss has one cause:
 *  - a trace row for the event's key: that row's status (deduped, below_top_k,
 *    trimmed_by_budget, ...), with its note;
 *  - no row while a trace exists: not_retrieved — the search did not return the event among
 *    its candidates (similarity threshold, ANN pool, branch isolation, or a truncated list);
 *  - no trace at all: unknown — the inspector was off, the search was reused, or it failed.
 *
 * In the two-collection (fingerprint) mode, a "not stored" fact keeps cause not-stored; a
 * "stored, not found" fact finds its matching stored event's key (event_id, else _hash)
 * in the profile's trace.
 *
 * The trace projection drops summaries and text, so a report keeps only keys, statuses,
 * ranks and short notes. Pure: no host, no I/O.
 * ============================================================================
 */

/** Causes that do not come from a trace row, and the two fingerprint miss reasons. */
export const MISS_CAUSE = Object.freeze({
    NOT_STORED: 'not-stored',
    STORED_NOT_FOUND: 'stored-not-found',
    NOT_RETRIEVED: 'not_retrieved',
    UNKNOWN: 'unknown',
});

/** Readable labels for the UI, by cause (a trace status keeps its own name when unknown here). */
export const CAUSE_LABELS = Object.freeze({
    [MISS_CAUSE.NOT_STORED]: 'not stored',
    [MISS_CAUSE.STORED_NOT_FOUND]: 'stored, not found',
    [MISS_CAUSE.NOT_RETRIEVED]: 'not retrieved',
    [MISS_CAUSE.UNKNOWN]: 'unknown',
    injected: 'injected',
    below_top_k: 'below top-k',
    below_min_importance: 'below min importance',
    deduped: 'deduped',
    filtered_other: 'already in context',
    already_core_fact: 'already a Core Fact',
    ceded_to_variety: 'ceded to event variety',
    ceded_to_recall: 'ceded to thread or date recall',
    trimmed_by_budget: 'trimmed by budget',
    replaced_by_story_arc: 'replaced by StoryArc',
});

/** The order a cause summary lists its causes in; unknown is appended when any miss is counted. */
export const CAUSE_ORDER = Object.freeze([
    MISS_CAUSE.NOT_STORED,
    MISS_CAUSE.STORED_NOT_FOUND,
    'deduped',
    'below_top_k',
    'below_min_importance',
    'ceded_to_variety',
    'ceded_to_recall',
    'filtered_other',
    'already_core_fact',
    'trimmed_by_budget',
    'replaced_by_story_arc',
    MISS_CAUSE.NOT_RETRIEVED,
    'injected',
    MISS_CAUSE.UNKNOWN,
]);

/** Notes for the statuses whose own note the trace may omit. */
const STATUS_NOTES = Object.freeze({
    [MISS_CAUSE.NOT_STORED]: 'The event is not in this profile\'s collection (not extracted, or extracted differently).',
    [MISS_CAUSE.UNKNOWN]: 'No retrieval trace was available: the inspector was off, the search was reused, or the search failed.',
    injected: 'The search marked this event injected, but it did not count as its expected label.',
    below_top_k: 'Ranked below the top-K seats.',
    below_min_importance: 'Below the minimum importance to retrieve.',
    deduped: 'Dropped as a duplicate.',
    filtered_other: 'Already visible in recent context (dedup depth).',
    already_core_fact: 'Pinned, so the Core Facts block already shows it.',
    ceded_to_variety: 'Gave its seat to another event type (Event variety).',
    ceded_to_recall: 'Gave its seat to a matching pending thread or story date.',
    trimmed_by_budget: 'Kept by the search, then dropped when formatting or the budget trimmed the block.',
    replaced_by_story_arc: 'The StoryArc block replaced the pre-search events for this reply.',
});

/** The note a "not stored" fingerprint miss carries, beside its reason. */
export const NOT_STORED_NOTE = STATUS_NOTES[MISS_CAUSE.NOT_STORED];

/** The note for a miss with no trace, or a stored event whose key could not be read. */
export const UNKNOWN_NOTE = STATUS_NOTES[MISS_CAUSE.UNKNOWN];

/** A summary object made by summarizeTrace, recognised so it is not summarized again. */
const summaries = new WeakSet();
/** Each summary's key → row lookup, built once. */
const lookups = new WeakMap();
/** Maximum length of a kept trace note. */
const NOTE_CHARS = 200;

function keyOf(value) {
    if (value === undefined || value === null) return '';
    return String(value).trim();
}

/**
 * A compact projection of a retrieval trace: `{candidates: [{key, status, rank, note}], truncated,
 * totalCandidates}`. Summaries, texts and scores are dropped; a malformed trace answers null.
 * An already summarized trace comes back as itself.
 *
 * @param {unknown} trace - From the dry-run preview (`retrievalTrace`) or an earlier summarizeTrace
 * @returns {{candidates: Array<{key: string|null, status: string, rank: number|null, note: string|null}>,
 *   truncated: boolean, totalCandidates: number}|null}
 */
export function summarizeTrace(trace) {
    if (trace && typeof trace === 'object' && summaries.has(trace)) return trace;
    if (!trace || typeof trace !== 'object' || Array.isArray(trace) || !Array.isArray(trace.candidates)) return null;
    const candidates = [];
    for (const row of trace.candidates) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        const key = keyOf(row.key);
        const status = typeof row.status === 'string' && row.status.trim() ? row.status.trim() : MISS_CAUSE.UNKNOWN;
        const rank = Number.isSafeInteger(row.rank) && row.rank >= 0 ? row.rank : null;
        const note = typeof row.note === 'string' && row.note.trim() ? row.note.trim().slice(0, NOTE_CHARS) : null;
        candidates.push({ key: key || null, status, rank, note });
    }
    const listed = candidates.length;
    const rawTotal = Number.isFinite(trace.totalCandidates) ? Math.max(0, Math.floor(trace.totalCandidates)) : listed;
    const totalCandidates = Math.max(rawTotal, listed);
    const summary = {
        candidates,
        truncated: trace.truncated === true || totalCandidates > listed,
        totalCandidates,
    };
    summaries.add(summary);
    return summary;
}

function lookupOf(summary) {
    let map = lookups.get(summary);
    if (map) return map;
    map = new Map();
    for (const row of summary.candidates) {
        if (!row.key) continue;
        const existing = map.get(row.key);
        // A duplicate key prefers the row that says injected, as the final trace is the truth of what was kept.
        if (!existing || (row.status === 'injected' && existing.status !== 'injected')) map.set(row.key, row);
    }
    lookups.set(summary, map);
    return map;
}

function statusNote(status) {
    return STATUS_NOTES[status] ?? null;
}

function notRetrievedNote(summary, { stored = false } = {}) {
    if (!summary.truncated) {
        return stored
            ? 'Not among the candidates the search returned: below the similarity threshold, outside the ANN pool, or filtered by branch isolation.'
            : 'Not among the candidates the search returned: below the similarity threshold, outside the ANN pool, filtered by branch isolation, or absent from this collection.';
    }
    const listed = summary.candidates.length;
    if (summary.totalCandidates > listed) {
        return `Not among the ${listed} of ${summary.totalCandidates} candidates the trace holds; the trace is truncated.`;
    }
    return 'Not among the candidates the trace holds; the trace is truncated.';
}

/**
 * The cause of one missed event key, from a trace (raw or summarized). A trace row for the key
 * gives its status and note; no row with a trace gives not_retrieved; no trace gives unknown.
 *
 * @param {string|number|null|undefined} key - The event's key: event_id, else vector hash
 * @param {unknown} trace - Raw or summarized trace
 * @param {{stored?: boolean}} [options] - stored: the event is known to be in the profile's collection (a fingerprint
 *   "stored, not found" miss), so the note does not suggest it may be absent
 * @returns {{cause: string, note: string|null, rank: number|null}}
 */
export function causeOfKey(key, trace, { stored = false } = {}) {
    const summary = summarizeTrace(trace);
    const traceKey = keyOf(key);
    if (!summary) return { cause: MISS_CAUSE.UNKNOWN, note: UNKNOWN_NOTE, rank: null };
    if (traceKey) {
        const row = lookupOf(summary).get(traceKey);
        if (row) return { cause: row.status, note: row.note ?? statusNote(row.status), rank: row.rank };
    }
    return { cause: MISS_CAUSE.NOT_RETRIEVED, note: notRetrievedNote(summary, { stored }), rank: null };
}

/**
 * The causes of the expected IDs an exact-mode row missed: one entry per missed ID, keyed by the
 * ID. A row with no missed ID gets an empty map.
 *
 * @param {object} row - A scored exact-mode row (evaluateQuestion / evaluateRun)
 * @param {unknown} trace - Raw or summarized trace of that question's search
 * @returns {Record<string, {cause: string, note: string|null, rank?: number}>}
 */
export function missCausesForRow(row, trace) {
    const missed = Array.isArray(row?.missedExpectedIds) ? row.missedExpectedIds : [];
    const summary = summarizeTrace(trace);
    const causes = {};
    for (const raw of missed) {
        const id = keyOf(raw);
        if (!id) continue;
        const found = causeOfKey(id, summary);
        causes[id] = {
            cause: found.cause,
            note: found.note,
            ...(found.rank !== null ? { rank: found.rank } : {}),
        };
    }
    return causes;
}

/**
 * Counts causes: from a list of cause strings/entries, or from a map (a row's missCauses).
 *
 * @param {Array<string|{cause?: string}|null|undefined>|Record<string, {cause?: string}>|null|undefined} causes
 * @returns {Record<string, number>}
 */
export function countMissCauses(causes) {
    const list = Array.isArray(causes)
        ? causes
        : causes && typeof causes === 'object'
            ? Object.values(causes)
            : [];
    const counts = {};
    for (const entry of list) {
        const cause = typeof entry === 'string' ? entry : entry?.cause;
        const name = typeof cause === 'string' && cause.trim() ? cause.trim() : MISS_CAUSE.UNKNOWN;
        counts[name] = (counts[name] ?? 0) + 1;
    }
    return counts;
}

/**
 * The readable label of a cause, for the dialog and the cause summary.
 *
 * @param {string} cause
 * @returns {string}
 */
export function causeLabel(cause) {
    return CAUSE_LABELS[cause] ?? String(cause);
}

/**
 * A one-line summary of an aggregate's causes, e.g. "deduped 3 · below top-k 2 · not retrieved 4 · unknown 0".
 * Empty when no cause is counted; unknown is always shown when any cause is.
 *
 * @param {unknown} reasons - An aggregate's missReasons map
 * @returns {string}
 */
export function missReasonsSummary(reasons) {
    if (!reasons || typeof reasons !== 'object' || Array.isArray(reasons)) return '';
    const counts = {};
    for (const [cause, raw] of Object.entries(reasons)) {
        const count = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
        if (count > 0) counts[cause] = count;
    }
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    if (!total) return '';
    const parts = [];
    for (const cause of CAUSE_ORDER) {
        if (cause === MISS_CAUSE.UNKNOWN) continue;
        if (counts[cause]) parts.push(`${causeLabel(cause)} ${counts[cause]}`);
    }
    for (const [cause, count] of Object.entries(counts)) {
        if (!CAUSE_ORDER.includes(cause) && cause !== MISS_CAUSE.UNKNOWN) parts.push(`${causeLabel(cause)} ${count}`);
    }
    parts.push(`${causeLabel(MISS_CAUSE.UNKNOWN)} ${counts[MISS_CAUSE.UNKNOWN] ?? 0}`);
    return parts.join(' · ');
}
