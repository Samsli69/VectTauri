/**
 * Summarizer Injection reads the recent windows, not the whole collection. These tests lock in the request it
 * sends (a source_window_end filter over Similharity's /chunks/list) and that the recap still holds the same
 * most-recent events, in the same order, as an unfiltered read would give.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    setExtensionPrompt: vi.fn(),
    listChunks: vi.fn(),
    getChatUUID: vi.fn(() => 'uuid-1'),
    collectionInUse: vi.fn(),
    ensureVectorizationTip: vi.fn(),
}));
const IN_USE = {
    collection: { collectionId: 'c', registryKey: 'qdrant:c', backend: 'qdrant', isPaused: false },
    reason: null,
    collections: [],
    lockedElsewhere: [],
};

vi.mock('../../../../../script.js', () => ({
    setExtensionPrompt: mocks.setExtensionPrompt,
    getRequestHeaders: vi.fn(() => ({ 'Content-Type': 'application/json' })),
}));
vi.mock('../../../../extensions.js', () => ({ getContext: vi.fn(() => ({ chat: [] })) }));
vi.mock('../../../../world-info.js', () => ({ getWorldInfoSettings: vi.fn(() => ({})), getSortedEntries: vi.fn(async () => []) }));
vi.mock('../../../../utils.js', () => ({}));
vi.mock('../src/features/vector-backend/backend-registry.js', () => ({ getBackend: vi.fn(async () => ({ listChunks: mocks.listChunks })) }));
vi.mock('../src/shared/collection-ids.js', () => ({ getChatUUID: mocks.getChatUUID, resolveBackendForCollection: id => ({ backend: null, collectionId: id }) }));
vi.mock('../src/features/eventbase/eventbase-store.js', () => ({
    ensureVectorizationTip: mocks.ensureVectorizationTip,
    messageReadCheckOf: vi.fn(), messageReadCheckAsItStands: vi.fn(), loadEventWindows: vi.fn(),
}));
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', () => ({
    NOT_IN_USE_REASON: { NO_CHAT: 'no-chat', NO_COLLECTION: 'no-collection', NONE_IN_USE: 'none-in-use' },
    collectionInUse: mocks.collectionInUse,
    noCollectionInUseText: () => null,
}));
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn() {}, error() {}, domain() {}, trace() {}, verbose() {}, lifecycle() {}, enabled: () => false } }));
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../../../../textgen-settings.js', () => ({}));

import { buildSummarizerInjection } from '../src/features/eventbase/summarizer-injection.js';

const SETTINGS = (over = {}) => ({
    summarizer_injection_enabled: true,
    summarizer_injection_count: 15,
    summarizer_injection_full_detail: false,
    summarizer_injection_max_chars: 0,
    position: 1,
    depth: 4,
    vector_backend: 'qdrant',
    ...over,
});

const point = (swe, text = `event ${swe}`) => ({
    hash: swe,
    text,
    index: swe,
    metadata: { eventbase: true, source_window_end: swe },
});

const matchesClause = (clause, item) => {
    if (clause.match) return item.metadata?.[clause.key] === clause.match.value;
    if (clause.range) {
        const actual = Number(item.metadata?.[clause.key]);
        const { gt, gte, lt, lte } = clause.range;
        if (gt !== undefined && !(actual > gt)) return false;
        if (gte !== undefined && !(actual >= gte)) return false;
        if (lt !== undefined && !(actual < lt)) return false;
        if (lte !== undefined && !(actual <= lte)) return false;
        return true;
    }
    return true;
};
const matches = (filter, item) => {
    if (!filter) return true;
    if (filter.must && !filter.must.every(clause => matchesClause(clause, item))) return false;
    if (filter.must_not && filter.must_not.some(clause => matchesClause(clause, item))) return false;
    return true;
};

/** A /chunks/list endpoint over `items`, applying the request's window filter and tenant filters. */
function pluginListing(items) {
    const requests = [];
    globalThis.fetch = vi.fn(async (url, init = {}) => {
        expect(String(url)).toContain('/api/plugins/similharity/chunks/list');
        const body = init.body ? JSON.parse(init.body) : {};
        requests.push(body);
        const tenant = body.filters?.content_type;
        const visible = items.filter(item => (
            matches(body.filter, item)
            && (tenant === undefined || item.metadata?.content_type === tenant)
        ));
        return {
            ok: true,
            status: 200,
            statusText: 'OK',
            json: async () => ({ success: true, items: visible, total: visible.length, hasMore: false }),
        };
    });
    return requests;
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.collectionInUse.mockReturnValue(IN_USE);
    mocks.ensureVectorizationTip.mockResolvedValue(10000);
});

afterEach(() => {
    delete globalThis.fetch;
});

describe('Summarizer reads the recent windows', () => {
    it('asks for the recent window range, not the whole collection, and keeps the same top-N', async () => {
        const items = Array.from({ length: 10000 }, (_, swe) => point(swe));
        const requests = pluginListing(items);

        const out = await buildSummarizerInjection(SETTINGS());

        // One request, filtered to the recent windows; no unbounded listing.
        expect(requests).toHaveLength(1);
        expect(requests[0].filter.must).toContainEqual({
            key: 'source_window_end', range: { gte: 9500 },
        });
        expect(requests[0].limit).toBeUndefined();
        expect(requests[0].collectionId).toBe('c');

        // The same fifteen newest events, oldest→newest, as an unfiltered read gives.
        const expected = [...items]
            .sort((a, b) => b.metadata.source_window_end - a.metadata.source_window_end)
            .slice(0, 15);
        const expectedLines = expected
            .map(event => `(recorded at msg ${event.metadata.source_window_end}) ${event.text}`)
            .reverse();
        expect(out.count).toBe(15);
        expect(out.text).toBe(`<VectFoxSummarizer>\n${expectedLines.join('\n')}\n</VectFoxSummarizer>`);
        expect(out.text).toContain('(recorded at msg 9999) event 9999');
        expect(out.text).toContain('(recorded at msg 9985) event 9985');
        expect(mocks.listChunks).not.toHaveBeenCalled();
    });

    it('widens the window when the recent stretch is sparse, until it holds enough events', async () => {
        // One event every hundred messages: 500 messages hold 5, 1 000 hold 10, 2 000 hold 20.
        const items = Array.from({ length: 100 }, (_, step) => point(step * 100));
        const requests = pluginListing(items);

        const out = await buildSummarizerInjection(SETTINGS());

        expect(requests.map(body => body.filter.must[0].range)).toEqual([
            { gte: 9500 }, { gte: 9000, lt: 9500 }, { gte: 8000, lt: 9000 },
        ]);
        const expected = [...items]
            .sort((a, b) => b.metadata.source_window_end - a.metadata.source_window_end)
            .slice(0, 15);
        expect(out.count).toBe(15);
        expect(out.text).toContain(`(recorded at msg 9900) ${expected[0].text}`);
        expect(out.text).toContain(`(recorded at msg 8500) ${expected.at(-1).text}`);
        expect(mocks.listChunks).not.toHaveBeenCalled();
    });

    it('skips the 50k fallback when windowStart reaches 0 without hasMore', async () => {
        const items = [point(4), point(9), point(2)];
        pluginListing(items);

        const out = await buildSummarizerInjection(SETTINGS());

        expect(mocks.listChunks).not.toHaveBeenCalled();
        expect(out.count).toBe(3);
        expect(out.text).toBe([
            '<VectFoxSummarizer>',
            '(recorded at msg 2) event 2',
            '(recorded at msg 4) event 4',
            '(recorded at msg 9) event 9',
            '</VectFoxSummarizer>',
        ].join('\n'));
    });

    it('falls back to the whole collection when windowStart reaches 0 with hasMore', async () => {
        const items = [point(4), point(9), point(2)];
        globalThis.fetch = vi.fn(async () => ({
            ok: true,
            status: 200,
            statusText: 'OK',
            json: async () => ({ success: true, items: items.slice(0, 2), total: 3, hasMore: true }),
        }));
        mocks.listChunks.mockResolvedValue({ items });

        const out = await buildSummarizerInjection(SETTINGS());

        expect(mocks.listChunks).toHaveBeenCalledTimes(1);
        expect(mocks.listChunks.mock.calls[0][2]).toMatchObject({ limit: 50000 });
        expect(out.count).toBe(3);
    });

    it('widens past unusable rows and includes a boundary event only once', async () => {
        const requests = pluginListing([point(9999, ' '), point(9888, '[TALK]'), point(9500), point(9499)]);
        const out = await buildSummarizerInjection(SETTINGS({ summarizer_injection_count: 2 }));
        expect(requests).toHaveLength(2);
        expect(out.text).toContain('(recorded at msg 9499) event 9499\n(recorded at msg 9500) event 9500');
    });

    it('looks beyond a full but partial filtered page and a paged fallback for the newest event', async () => {
        const first = { items: [point(9500), point(9501)], total: 3, hasMore: true };
        globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => first }));
        mocks.listChunks.mockResolvedValueOnce(first)
            .mockResolvedValueOnce({ items: [point(9999)], total: 3, hasMore: false });
        const out = await buildSummarizerInjection(SETTINGS({ summarizer_injection_count: 2 }));
        expect(mocks.listChunks.mock.calls[1][2].offset).toBe(2);
        expect(out.text).toContain('event 9999');
        expect(out.text).not.toContain('event 9500');
    });

    it('does not count the same window twice when an older transport ignores the upper bound', async () => {
        globalThis.fetch = vi.fn(async () => ({
            ok: true,
            json: async () => ({ items: [point(9900), point(9100), point(8500)] }),
        }));
        const out = await buildSummarizerInjection(SETTINGS({ summarizer_injection_count: 3 }));
        expect(out.count).toBe(3);
        expect(out.text).toContain('event 8500');
        expect(out.text.match(/event 9900/g)).toHaveLength(1);
    });

    it('stops if an older transport ignores the page offset', async () => {
        mocks.ensureVectorizationTip.mockResolvedValue(null);
        const first = { items: [point(123)], hasMore: true };
        mocks.listChunks.mockResolvedValueOnce(first).mockResolvedValueOnce(first)
            .mockRejectedValueOnce(new Error('unexpected additional page'));
        const out = await buildSummarizerInjection(SETTINGS());
        expect(out.reason).toBe('listchunks-error');
        expect(mocks.listChunks).toHaveBeenCalledTimes(2);
        mocks.listChunks.mockReset();
    });

    it('does not request another interval or fallback after cancellation', async () => {
        const controller = new AbortController();
        const run = { step: (_, read) => read(controller.signal) };
        globalThis.fetch = vi.fn(async () => {
            controller.abort();
            return { ok: true, json: async () => ({ items: [] }) };
        });
        await buildSummarizerInjection(SETTINGS(), null, run);
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        expect(mocks.listChunks).not.toHaveBeenCalled();
    });

    it('uses fetchRecentWindowItems for Standard backend as well', async () => {
        const stdInUse = {
            collection: { collectionId: 'c', registryKey: 'standard:c', backend: 'standard', isPaused: false },
            reason: null,
            collections: [],
            lockedElsewhere: [],
        };
        mocks.collectionInUse.mockReturnValue(stdInUse);
        const items = Array.from({ length: 100 }, (_, swe) => point(9900 + swe));
        const requests = pluginListing(items);

        const out = await buildSummarizerInjection(SETTINGS({ vector_backend: 'standard' }));

        expect(requests).toHaveLength(1);
        expect(requests[0].backend).toBe('vectra');
        expect(requests[0].filter.must).toContainEqual({ key: 'source_window_end', range: { gte: 9500 } });
        expect(mocks.listChunks).not.toHaveBeenCalled();
        expect(out.count).toBe(15);
    });

    it('carries the tenant filter when the collections share one Qdrant collection', async () => {
        const items = Array.from({ length: 10000 }, (_, swe) => ({
            ...point(swe),
            metadata: { ...point(swe).metadata, content_type: 'c' },
        }));
        const requests = pluginListing(items);

        await buildSummarizerInjection(SETTINGS({ qdrant_multitenancy: true }));

        expect(requests[0].collectionId).toBe('vecttauri_main');
        expect(requests[0].filters).toEqual({ content_type: 'c' });
        expect(requests[0].filter.must).toContainEqual({ key: 'source_window_end', range: { gte: 9500 } });
    });

    it('falls back to the whole collection when the collection has no tip yet', async () => {
        mocks.ensureVectorizationTip.mockResolvedValue(null);
        const items = [point(2), point(4)];
        pluginListing(items);
        mocks.listChunks.mockResolvedValue({ items });

        const out = await buildSummarizerInjection(SETTINGS());

        expect(mocks.listChunks).toHaveBeenCalledTimes(1);
        expect(out.count).toBe(2);
    });

    it('falls back to the whole collection when the transport rejects the window filter', async () => {
        globalThis.fetch = vi.fn(async () => ({
            ok: false,
            status: 400,
            statusText: 'Bad Request',
            json: async () => ({}),
        }));
        const items = [point(2), point(4)];
        mocks.listChunks.mockResolvedValue({ items });

        const out = await buildSummarizerInjection(SETTINGS());

        expect(mocks.listChunks).toHaveBeenCalledTimes(1);
        expect(out.count).toBe(2);
        expect(out.text).toContain('(recorded at msg 4) event 4');
    });
});
