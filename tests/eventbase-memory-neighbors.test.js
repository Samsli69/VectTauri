/**
 * Memory-aware extraction reads a window's neighbors: the events of the latest stored windows before it (by message
 * position) and the events most similar to its messages, under a time limit, never failing the window.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
    fetchWindowRangeItems: vi.fn(),
    searchEventCollection: vi.fn(),
    warn: vi.fn(),
}));

vi.mock('../src/features/eventbase/eventbase-window-range-read.js', () => ({ fetchWindowRangeItems: mocks.fetchWindowRangeItems }));
vi.mock('../src/features/eventbase/eventbase-search.js', () => ({ searchEventCollection: mocks.searchEventCollection }));
vi.mock('../src/features/eventbase/eventbase-retrieval.js', () => ({ searchPiecesWithinCap: text => (text ? [text] : []) }));
vi.mock('../src/features/text-cleaning/index.js', () => ({ cleanText: text => text }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: mocks.warn, error: vi.fn(), domain: vi.fn(), enabled: () => false },
}));

const { readMemoryNeighbors, MEMORY_NEIGHBOR_TIMEOUT_MS } = await import('../src/features/eventbase/eventbase-memory-neighbors.js');

const item = (id, start, key) => ({ hash: key, text: `[other] ${id} happens.`, metadata: { event_id: id, event_type: 'other', source_window_start: start, source_window_end: start + 1, timeline_sort_key: key } });
const hit = (id, start, key) => ({ ...item(id, start, key).metadata, text: `[other] ${id} happens.` });
const read = (settings = {}, extra = {}) => readMemoryNeighbors({
    collectionId: 'vf_eventbase_chat',
    settings: { vector_backend: 'qdrant', ...settings },
    messages: [{ name: 'Tav', mes: 'I sell the breastplate.' }, { name: 'Shopkeeper', mes: 'Eighty gold.', extra: { reasoning: 'hidden thoughts' } }],
    windowStart: 20,
    step: 2,
    ...extra,
});

describe('readMemoryNeighbors', () => {
    beforeEach(() => {
        mocks.fetchWindowRangeItems.mockReset();
        mocks.searchEventCollection.mockReset();
        mocks.warn.mockReset();
    });
    afterEach(() => vi.useRealTimers());

    it('merges recent and similar from earlier windows', async () => {
        mocks.fetchWindowRangeItems.mockResolvedValue({ items: [item('a', 16, 160000), item('b', 18, 180000), item('later', 22, 220000)], hasMore: false });
        mocks.searchEventCollection.mockResolvedValue({ hashes: [1, 2, 3], metadata: [hit('far', 2, 20000), hit('future', 40, 400000), hit('b', 18, 180000)] });
        const out = await read();
        expect(out.map(n => [n.id, n.event_id])).toEqual([['M1', 'a'], ['M2', 'b'], ['M3', 'far']]);
    });

    it('reads the recent stretch by message position on the run\'s collection and backend', async () => {
        mocks.fetchWindowRangeItems.mockResolvedValue({ items: [], hasMore: false });
        mocks.searchEventCollection.mockResolvedValue({ hashes: [], metadata: [] });
        await read({ vector_backend: 'vectra' });
        expect(mocks.fetchWindowRangeItems).toHaveBeenCalledWith('vf_eventbase_chat', expect.any(Object), { gte: 12, lt: 22 }, 'standard', expect.any(AbortSignal));
    });

    it('with overlap, the recent read reaches the windows ending inside this one', async () => {
        mocks.fetchWindowRangeItems.mockResolvedValue({ items: [], hasMore: false });
        mocks.searchEventCollection.mockResolvedValue({ hashes: [], metadata: [] });
        const messages = Array.from({ length: 6 }, (_, i) => ({ name: 'Tav', mes: `m${i}` }));
        await read({}, { messages, step: 2 });
        expect(mocks.fetchWindowRangeItems.mock.calls[0][2]).toEqual({ gte: 12, lt: 26 });
    });

    it('searches the window\'s messages without their reasoning, top 10', async () => {
        mocks.fetchWindowRangeItems.mockResolvedValue({ items: [], hasMore: false });
        mocks.searchEventCollection.mockResolvedValue({ hashes: [], metadata: [] });
        await read();
        const [collectionId, query, topK, , options] = mocks.searchEventCollection.mock.calls[0];
        expect(collectionId).toBe('vf_eventbase_chat');
        expect(query).toBe('Tav: I sell the breastplate.\n\nShopkeeper: Eighty gold.');
        expect(topK).toBe(10);
        expect(options.signal).toBeInstanceOf(AbortSignal);
    });

    it('a backend without the filtered listing reads no recent events', async () => {
        mocks.searchEventCollection.mockResolvedValue({ hashes: [1], metadata: [hit('far', 2, 20000)] });
        const out = await read({ vector_backend: 'milvus' });
        expect(mocks.fetchWindowRangeItems).not.toHaveBeenCalled();
        expect(out.map(n => n.event_id)).toEqual(['far']);
    });

    it('a failed search still gives the recent neighbors', async () => {
        mocks.fetchWindowRangeItems.mockResolvedValue({ items: [item('b', 18, 180000)], hasMore: false });
        mocks.searchEventCollection.mockRejectedValue(new Error('embedding failed'));
        const out = await read();
        expect(out.map(n => n.event_id)).toEqual(['b']);
        expect(mocks.warn).toHaveBeenCalledTimes(1);
    });

    it('gives up after the time limit', async () => {
        vi.useFakeTimers();
        mocks.fetchWindowRangeItems.mockReturnValue(new Promise(() => {}));
        mocks.searchEventCollection.mockReturnValue(new Promise(() => {}));
        const pending = read();
        await vi.advanceTimersByTimeAsync(MEMORY_NEIGHBOR_TIMEOUT_MS);
        await expect(pending).resolves.toEqual([]);
        expect(MEMORY_NEIGHBOR_TIMEOUT_MS).toBe(3000);
    });

    it('rethrows when the caller aborts', async () => {
        const controller = new AbortController();
        mocks.fetchWindowRangeItems.mockImplementation(() => new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(controller.signal.reason))));
        mocks.searchEventCollection.mockResolvedValue({ hashes: [], metadata: [] });
        const pending = read({}, { signal: controller.signal });
        controller.abort(new Error('Stop'));
        await expect(pending).rejects.toThrow('Stop');
    });
});
