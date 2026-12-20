/**
 * ============================================================================
 * EVENTBASE MEMORY NEIGHBORS — reads
 * ============================================================================
 * Before a window's extraction call, memory-aware extraction reads the stored events it may repeat or change: the
 * events of the stretch of messages just before it, by position, and the events most similar to its messages. Both
 * reads run side by side within MEMORY_NEIGHBOR_TIMEOUT_MS; one that fails or runs out of time shows no events, with
 * a warning, and never fails the window. Only the caller's own signal (the run's end, the user's Stop) throws.
 * ============================================================================
 */

import { fetchWindowRangeItems } from './eventbase-window-range-read.js';
import { searchEventCollection } from './eventbase-search.js';
import { searchPiecesWithinCap } from './eventbase-retrieval.js';
import { neighborOf, selectNeighbors } from './eventbase-memory-neighbors-core.js';
import { cleanText } from '../text-cleaning/index.js';
import { log } from '../../sillytavern/log.js';

/** How long a window waits for its neighbors before it is read without them. */
export const MEMORY_NEIGHBOR_TIMEOUT_MS = 3000;

/** Hits the similar search asks for: room for the events of later windows it leaves out. */
const SIMILAR_SEARCH_TOP_K = 10;

/** The backends whose filtered listing reads events by message position (fetchWindowRangeItems). */
const RANGE_READ_BACKENDS = Object.freeze({ qdrant: 'qdrant', standard: 'standard', vectra: 'standard' });

async function readRecent({ collectionId, settings, messages, windowStart, step, signal }) {
    const backendName = RANGE_READ_BACKENDS[String(settings?.vector_backend || 'standard').toLowerCase()];
    if (!backendName) return [];
    // By where windows end: with overlap, the windows just before this one end inside it (selectNeighbors keeps only
    // those that start before it).
    const range = { gte: Math.max(0, windowStart - 4 * step), lt: windowStart + Math.max(step, messages.length) };
    const { items } = await fetchWindowRangeItems(collectionId, settings, range, backendName, signal);
    return items.map(neighborOf).filter(Boolean);
}

async function readSimilar({ collectionId, settings, messages, signal }) {
    const text = messages
        .map(m => `${m.name || (m.is_user ? 'User' : 'Assistant')}: ${cleanText(String(m.mes || '')).trim()}`)
        .join('\n\n');
    const [query] = searchPiecesWithinCap(text, settings);
    if (!query) return [];
    const { metadata } = await searchEventCollection(collectionId, query, SIMILAR_SEARCH_TOP_K, settings, { signal });
    return (metadata || []).map(neighborOf).filter(Boolean);
}

/**
 * The stored events a window is shown (selectNeighbors), read from the collection its events are written to.
 *
 * @param {object} params
 * @param {string} params.collectionId - The collection the run writes to
 * @param {object} params.settings
 * @param {object[]} params.messages - The window's messages
 * @param {number} params.windowStart - The window's first message
 * @param {number} params.step - The run's window step
 * @param {AbortSignal|null} [params.signal] - The run's end or the user's Stop: the only cause that throws
 * @returns {Promise<Array<import('./eventbase-memory-neighbors-core.js').Neighbor & {id: string}>>}
 */
export async function readMemoryNeighbors({ collectionId, settings, messages, windowStart, step, signal = null }) {
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(new Error(`no answer within ${MEMORY_NEIGHBOR_TIMEOUT_MS} ms`)), MEMORY_NEIGHBOR_TIMEOUT_MS);
    const readSignal = signal ? AbortSignal.any([signal, limit.signal]) : limit.signal;
    const outOfTime = new Promise((_, reject) => limit.signal.addEventListener('abort', () => reject(limit.signal.reason), { once: true }));
    const settle = async (label, read) => {
        try {
            return await Promise.race([read(), outOfTime]);
        } catch (error) {
            if (signal?.aborted) throw error;
            log.warn(`[EventBase] Memory-aware extraction: the ${label} events of the window at message ${windowStart + 1} could not be read, so it is shown none: ${error?.message || error}`);
            return [];
        }
    };
    const params = { collectionId, settings, messages, windowStart, step, signal: readSignal };
    try {
        const [recent, similar] = await Promise.all([
            settle('recent', () => readRecent(params)),
            settle('similar', () => readSimilar(params)),
        ]);
        signal?.throwIfAborted();
        return selectNeighbors({ recent, similar, windowStart });
    } finally {
        clearTimeout(timer);
        limit.abort();
    }
}
