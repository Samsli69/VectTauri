/**
 * ============================================================================
 * EVENTBASE MEMORY NEIGHBORS — reads
 * ============================================================================
 * Before a window's extraction call, memory-aware extraction reads the stored events it may repeat or change: the
 * events of the stretch of messages just before it, by position, and the events most similar to its messages. Both
 * reads run side by side within MEMORY_NEIGHBOR_TIMEOUT_MS; one that fails or runs out of time shows no events and is
 * named for the caller, which tells it once, and never fails the window. Only the caller's own signal (the run's end,
 * the user's Stop) throws.
 * ============================================================================
 */

import { fetchWindowRangeItems } from './eventbase-window-range-read.js';
import { searchEventCollection } from './eventbase-search.js';
import { searchPiecesWithinCap } from './eventbase-retrieval.js';
import { neighborOf, selectNeighbors } from './eventbase-memory-neighbors-core.js';
import { cleanText } from '../text-cleaning/index.js';

/** How long a window waits for its neighbors before it is read without them. */
export const MEMORY_NEIGHBOR_TIMEOUT_MS = 3000;

/** Hits each similar search asks for: room for the events of later windows it leaves out. */
const SIMILAR_SEARCH_TOP_K = 10;

/** The backends whose filtered listing reads events by message position (fetchWindowRangeItems). */
const RANGE_READ_BACKENDS = Object.freeze({ qdrant: 'qdrant', standard: 'standard', vectra: 'standard' });

/** How many window steps back the recent read looks: first wide, then, when that is over one page, just before. */
const RECENT_SPANS_IN_STEPS = Object.freeze([4, 1]);

async function readRecent({ collectionId, settings, backend, messages, windowStart, step, signal }) {
    const backendName = RANGE_READ_BACKENDS[String(backend || settings?.vector_backend || 'standard').toLowerCase()];
    if (!backendName) return [];
    // By where windows end: with overlap, the windows just before this one end inside it (selectNeighbors keeps only
    // those that start before it).
    const lt = windowStart + Math.max(step, messages.length);
    for (const steps of RECENT_SPANS_IN_STEPS) {
        const range = { gte: Math.max(0, windowStart - steps * step), lt };
        const { items, hasMore } = await fetchWindowRangeItems(collectionId, settings, range, backendName, signal);
        // A page of a longer listing comes in point-id order, not story order: it may miss the latest windows.
        if (!hasMore) return items.map(neighborOf).filter(Boolean);
    }
    throw new Error('the stretch before the window holds more events than one page');
}

async function readSimilar({ collectionId, settings, messages, signal }) {
    const text = messages
        .map(m => `${m.name || (m.is_user ? 'User' : 'Assistant')}: ${cleanText(String(m.mes || '')).trim()}`)
        .join('\n\n');
    const pieces = searchPiecesWithinCap(text, settings);
    if (!pieces.length) return [];
    // Each piece of a long window is searched, so its end counts as much as its start; hits are taken rank by rank.
    const results = await Promise.all(pieces.map(piece => searchEventCollection(collectionId, piece, SIMILAR_SEARCH_TOP_K, settings, { signal })));
    const lists = results.map(result => (result?.metadata || []).map(neighborOf).filter(Boolean));
    const merged = [];
    const seen = new Set();
    for (let rank = 0; lists.some(list => rank < list.length); rank++) {
        for (const list of lists) {
            const neighbor = list[rank];
            if (neighbor && !seen.has(neighbor.event_id)) {
                seen.add(neighbor.event_id);
                merged.push(neighbor);
            }
        }
    }
    return merged;
}

/**
 * @typedef {object} MemoryNeighborRead
 * @property {Array<import('./eventbase-memory-neighbors-core.js').Neighbor & {id: string}>} neighbors - What the window
 *   is shown: what could be read
 * @property {string[]} problems - Each part that could not be read ("recent: …", "similar: …"), for the caller to tell
 */

/**
 * The stored events a window is shown (selectNeighbors), read from the collection its events are written to. The
 * recent and similar reads run side by side within MEMORY_NEIGHBOR_TIMEOUT_MS; a part that fails or runs out of time
 * shows none and is named in problems. Only the caller's own signal throws, at once.
 *
 * @param {object} params
 * @param {string} params.collectionId - The collection the run writes to
 * @param {object} params.settings
 * @param {string} [params.backend] - The collection's own backend ('qdrant', 'vectra', …); the setting's when absent
 * @param {object[]} params.messages - The window's messages
 * @param {number} params.windowStart - The window's first message
 * @param {number} params.step - The run's window step
 * @param {AbortSignal|null} [params.signal] - The run's end or the user's Stop: the only cause that throws
 * @returns {Promise<MemoryNeighborRead>}
 */
export async function readMemoryNeighbors({ collectionId, settings, backend, messages, windowStart, step, signal = null }) {
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(new Error(`no answer within ${MEMORY_NEIGHBOR_TIMEOUT_MS} ms`)), MEMORY_NEIGHBOR_TIMEOUT_MS);
    const readSignal = signal ? AbortSignal.any([signal, limit.signal]) : limit.signal;
    // Ends both reads when time runs out or the caller stops, even through a transport that ignores its signal.
    const ended = new Promise((_, reject) => {
        if (readSignal.aborted) reject(readSignal.reason);
        else readSignal.addEventListener('abort', () => reject(readSignal.reason), { once: true });
    });
    ended.catch(() => {});
    const problems = [];
    const settle = async (label, read) => {
        try {
            return await Promise.race([read(), ended]);
        } catch (error) {
            if (signal?.aborted) throw signal.reason ?? error;
            problems.push(`${label}: ${error?.message || error}`);
            return [];
        }
    };
    const params = { collectionId, settings, backend, messages, windowStart, step, signal: readSignal };
    try {
        const [recent, similar] = await Promise.all([
            settle('recent', () => readRecent(params)),
            settle('similar', () => readSimilar(params)),
        ]);
        signal?.throwIfAborted();
        return { neighbors: selectNeighbors({ recent, similar, windowStart }), problems };
    } finally {
        clearTimeout(timer);
        limit.abort();
    }
}
