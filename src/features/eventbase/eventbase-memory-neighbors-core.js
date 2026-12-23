/**
 * ============================================================================
 * EVENTBASE MEMORY NEIGHBORS — pure logic
 * ============================================================================
 * Memory-aware extraction (docs/superpowers/specs/2026-12-20-memory-aware-extraction-design.md) shows the EventBase
 * model, beside a window's excerpt, the stored events most likely to matter to it, so it can skip what memory already
 * holds and link a changed fact to the event it changes. This module chooses those events among what the reads found,
 * writes them into the prompt's memory block, and sorts the model's reply into events, "known" markers and links.
 *
 * Only events of windows that start before the window are shown: a window read after later ones were stored never
 * sees the future, so it cannot skip a first occurrence because a later event recalls it, nor link forward in time.
 * ============================================================================
 */

import { parseEmbedText } from './eventbase-schema.js';
import { getMemoryBlockText } from './prompts-i18n.js';

/** The marker Qdrant appends to a stored text so its sparse vector carries the keywords. */
const KEYWORD_MARKER = ' [KEYWORDS: ';

/**
 * A stored text without its keyword suffix. The last marker wins, so a keyword that held `]` (older writes) or a
 * text that quoted the marker still strips only the suffix Qdrant wrote.
 * @param {unknown} text
 * @returns {string}
 */
function withoutKeywordSuffix(text) {
    const value = String(text ?? '');
    if (!value.endsWith(']')) return value;
    const start = value.lastIndexOf(KEYWORD_MARKER);
    return start >= 0 ? value.slice(0, start) : value;
}

/** How many stored windows count as recent, and how many recent and similar events a window is shown at most. */
export const MEMORY_NEIGHBOR_LIMITS = Object.freeze({ recentWindows: 2, recent: 3, similar: 3 });

/** @typedef {{event_id: string, event_type: string, DateTime: string, characters: string[], summary: string, result: string, source_window_start: number|null, timeline_sort_key: number|null}} Neighbor */

const numberOrNull = value => {
    const number = typeof value === 'string' && value.trim() ? Number(value) : value;
    return Number.isFinite(number) ? number : null;
};
const textOf = value => (typeof value === 'string' ? value.trim() : '');

/**
 * A stored event as the memory block shows it, from a listing item ({hash, text, metadata}) or a search hit (its
 * metadata with its text beside the fields). Stored metadata holds no summary, so it comes from the embed text, as
 * any other content field the metadata lacks.
 *
 * @param {object|null} item
 * @returns {Neighbor|null} null without an event_id or a summary
 */
export function neighborOf(item) {
    if (!item || typeof item !== 'object') return null;
    const fields = item.metadata && typeof item.metadata === 'object' ? item.metadata : item;
    // Qdrant appends the keywords to the stored text; strip them before reading the content fields back, or a
    // keyword suffix on the last line (RESULT, CHARS, …) would leak into that field.
    const parsed = parseEmbedText(withoutKeywordSuffix(item.text ?? fields.text ?? ''));
    const eventId = textOf(fields.event_id);
    const summary = textOf(fields.summary) || textOf(parsed.summary);
    if (!eventId || !summary) return null;
    const characters = Array.isArray(fields.characters) ? fields.characters : parsed.characters;
    return {
        event_id: eventId,
        event_type: textOf(fields.event_type) || textOf(parsed.event_type),
        DateTime: textOf(fields.DateTime) || textOf(parsed.DateTime),
        characters: (Array.isArray(characters) ? characters : []).filter(name => typeof name === 'string' && name.trim()),
        summary,
        result: textOf(fields.result) || textOf(parsed.result),
        source_window_start: numberOrNull(fields.source_window_start),
        timeline_sort_key: numberOrNull(fields.timeline_sort_key),
    };
}

/**
 * The events a window is shown: the events of the latest stored windows before it, latest last, then the most similar
 * events not among them, in the search's order, each given its id M1, M2… in that order.
 *
 * @param {{recent: Neighbor[], similar: Neighbor[], windowStart: number}} reads
 * @returns {Array<Neighbor & {id: string}>}
 */
export function selectNeighbors({ recent, similar, windowStart }) {
    const isEarlier = event => event && event.source_window_start !== null && event.source_window_start < windowStart;
    // A listing can return the same event twice (a retried page, a merged result): show it once.
    const seenRecent = new Set();
    const earlierRecent = (recent || []).filter(isEarlier).filter(event => {
        if (seenRecent.has(event.event_id)) return false;
        seenRecent.add(event.event_id);
        return true;
    });
    const latestStarts = [...new Set(earlierRecent.map(event => event.source_window_start))]
        .sort((a, b) => b - a)
        .slice(0, MEMORY_NEIGHBOR_LIMITS.recentWindows);
    const chosenRecent = earlierRecent
        .filter(event => latestStarts.includes(event.source_window_start))
        .sort((a, b) => (a.timeline_sort_key ?? 0) - (b.timeline_sort_key ?? 0))
        .slice(-MEMORY_NEIGHBOR_LIMITS.recent);
    const seen = new Set(chosenRecent.map(event => event.event_id));
    const chosenSimilar = [];
    for (const event of similar || []) {
        if (chosenSimilar.length >= MEMORY_NEIGHBOR_LIMITS.similar) break;
        if (!isEarlier(event) || seen.has(event.event_id)) continue;
        seen.add(event.event_id);
        chosenSimilar.push(event);
    }
    return [...chosenRecent, ...chosenSimilar].map((event, i) => ({ ...event, id: `M${i + 1}` }));
}

/**
 * The memory block of a window's extraction prompt: a heading, one line per event (its id, type, date when set, cast,
 * summary and result when set, nothing else), and the rules, in the prompt mode's language.
 *
 * @param {Array<Neighbor & {id: string}>} neighbors
 * @param {string} promptMode
 * @returns {string} '' without neighbors
 */
export function formatMemoryBlock(neighbors, promptMode) {
    if (!neighbors?.length) return '';
    const { heading, rules } = getMemoryBlockText(promptMode);
    const lines = neighbors.map(n => [
        n.id,
        n.event_type,
        n.DateTime,
        (n.characters || []).join(', '),
        n.summary,
        n.result ? `result: ${n.result}` : '',
    ].filter(Boolean).join(' | '));
    return `${heading}\n${lines.join('\n')}\n${rules}`;
}

const idKey = value => (typeof value === 'string' ? value.trim().toUpperCase() : null);
const isKnownMarker = item => item !== null && typeof item === 'object' && !Array.isArray(item)
    && typeof item.known === 'string' && !('summary' in item);

/**
 * Sorts a reply given a memory block: its "known" markers name events the window repeats with nothing new, and an
 * event's "updates" names the event it changes, turned into that event's event_id. An id the block did not give, a
 * malformed value, or an id an event updates and a marker calls known at once is left out, with a reason.
 *
 * @param {unknown[]} rawArray - The parsed reply
 * @param {Array<Neighbor & {id: string}>} neighbors - The window's block
 * @returns {{eventItems: Array<{raw: unknown, updates: string|null}>, known: Array<Neighbor & {id: string}>, dropped: string[]}}
 */
export function readMemoryReply(rawArray, neighbors) {
    const byId = new Map((neighbors || []).map(n => [idKey(n.id), n]));
    const dropped = [];
    const known = [];
    const knownIds = new Set();
    const eventItems = [];
    for (const item of rawArray || []) {
        if (!isKnownMarker(item)) {
            eventItems.push(item);
            continue;
        }
        const neighbor = byId.get(idKey(item.known));
        if (!neighbor) {
            dropped.push(`known "${item.known}" names no event of the block`);
        } else if (!knownIds.has(idKey(neighbor.id))) {
            knownIds.add(idKey(neighbor.id));
            known.push(neighbor);
        }
    }
    const read = eventItems.map((raw) => {
        const value = raw && typeof raw === 'object' ? /** @type {any} */ (raw).updates : undefined;
        if (value === undefined || value === null) return { raw, updates: null };
        const neighbor = byId.get(idKey(value));
        if (!neighbor) {
            dropped.push(`updates ${JSON.stringify(value)} names no event of the block`);
            return { raw, updates: null };
        }
        if (knownIds.has(idKey(neighbor.id))) {
            dropped.push(`updates "${neighbor.id}" also called known`);
            return { raw, updates: null };
        }
        return { raw, updates: neighbor.event_id };
    });
    return { eventItems: read, known, dropped };
}
