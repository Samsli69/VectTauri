/**
 * vector-backend/vector-api.js queryMultipleCollections, the Database Browser's search: each collection is routed to
 * the backend that holds it (its registry key's or ID's, else the active backend), one embedding of the query serves
 * every collection, the caller's signal reaches the embedding and every query, a collection whose query failed keeps
 * an `error` on both paths, and the hybrid path drops results scored below the threshold, as the standard path's
 * backend does.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../src/sillytavern/chat.js', () => ({ getContext: () => ({}), getCurrentChatId: () => null, chat_metadata: {} }));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: { vecttauri: {} } }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { warn: vi.fn(), error: vi.fn(), verbose: vi.fn(), lifecycle: vi.fn(), trace: vi.fn(), enabled: () => false },
}));
vi.mock('../src/features/vector-backend/backend-registry.js', () => ({
    getBackend: vi.fn(),
    getBackendForCollection: vi.fn(),
    invalidateBackendHealth: vi.fn(),
    recordQuery: vi.fn(),
    recordInsert: vi.fn(),
    recordDelete: vi.fn(),
    recordError: vi.fn(),
}));
vi.mock('../src/features/embedding/index.js', () => ({
    getModelFromSettings: vi.fn(() => 'embed-model'),
    resolveEmbeddingProfile: vi.fn(() => null),
    resolveProviderApiUrl: vi.fn(),
}));
vi.mock('../src/shared/model-config-notifier.js', () => ({ isConnectionError: () => false, notifyConnectionError: vi.fn() }));
vi.mock('../src/features/keyword-search/index.js', () => ({
    getOverfetchAmount: topK => topK,
    applyBM25Scoring: vi.fn(results => results.map(result => ({
        ...result,
        score: result.score,
        vectorScore: result.score,
        bm25Score: 0,
        originalScore: result.score,
    }))),
    stemToken: token => token,
    extractQueryKeywords: () => [],
    RETRIEVAL_KEYWORD_LEVELS: {},
    isCJKToken: () => false,
}));
vi.mock('../src/features/vector-backend/hybrid-search.js', () => ({ hybridSearch: vi.fn() }));

import { getBackend, getBackendForCollection } from '../src/features/vector-backend/backend-registry.js';
import { hybridSearch } from '../src/features/vector-backend/hybrid-search.js';
import { clearEmbeddingCache } from '../src/features/vector-backend/embedding-cache.js';
import { queryMultipleCollections } from '../src/features/vector-backend/vector-api.js';

const QDRANT_ID = 'vf_eventbase_qdrant_wren_keeper_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const STANDARD_ID = 'vf_eventbase_standard_wren_keeper_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const VECTOR = [0.1, 0.2, 0.3];

/** A backend with the parts queryMultipleCollections reaches: query embedding, hybrid support and multi-query. */
function fakeBackend(overrides = {}) {
    return {
        embedQuery: vi.fn(async () => VECTOR),
        supportsHybridSearch: () => false,
        queryMultipleCollections: vi.fn(async ids => Object.fromEntries(ids.map(id => [id, { hashes: [], metadata: [] }]))),
        ...overrides,
    };
}

describe('queryMultipleCollections', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // The cache is global: one test's vector would answer the next test's query.
        clearEmbeddingCache();
    });

    it('keeps the reason a collection could not be searched on the hybrid path', async () => {
        const backend = fakeBackend({ supportsHybridSearch: () => true });
        getBackend.mockResolvedValue(backend);
        const hit = { hashes: [7], metadata: [{ text: 'river', score: 0.9 }] };
        hybridSearch.mockImplementation(async (collectionId) => {
            if (collectionId === 'down') throw new Error('Query embedding failed: 500');
            return hit;
        });
        const results = await queryMultipleCollections(['down', 'up'], 'river', 5, 0.3, { embedding_provider: 'openrouter' });
        expect(results.down).toEqual({ hashes: [], metadata: [], error: 'Query embedding failed: 500' });
        expect(results.up).toEqual(hit);
        expect(hybridSearch.mock.calls[0][4]).toMatchObject({ queryVector: VECTOR, signal: null, backend });
    });

    it('drops hybrid results scored below the threshold, keeping hashes and metadata in step', async () => {
        getBackend.mockResolvedValue(fakeBackend({ supportsHybridSearch: () => true }));
        hybridSearch.mockResolvedValue({
            hashes: [1, 2, 3],
            metadata: [{ text: 'tide', score: 0.52 }, { text: 'keyword only', score: 0 }, { text: 'harbor', score: 0.3 }],
        });
        const results = await queryMultipleCollections(['notes'], 'river', 5, 0.3, { embedding_provider: 'openrouter' });
        expect(results.notes.hashes).toEqual([1, 3]);
        expect(results.notes.metadata.map(meta => meta.text)).toEqual(['tide', 'harbor']);
    });

    it('keeps the reason the backend gave on the standard path', async () => {
        const failed = { hashes: [], metadata: [], error: '500 Internal Server Error' };
        const backend = fakeBackend({
            queryMultipleCollections: vi.fn(async () => ({ down: failed, empty: { hashes: [], metadata: [] } })),
        });
        getBackend.mockResolvedValue(backend);
        const settings = { keyword_scoring_method: 'keyword' };
        const results = await queryMultipleCollections(['down', 'empty'], 'river', 5, 0.3, settings);
        expect(results.down).toEqual(failed);
        expect(results.empty).toEqual({ hashes: [], metadata: [] });
        expect(backend.queryMultipleCollections.mock.calls[0]).toEqual([
            ['down', 'empty'], 'river', 5, 0.3, settings, VECTOR, { signal: null },
        ]);
    });

    it('embeds the query once for every collection of one backend, and gives that vector and the signal to each search', async () => {
        const backend = fakeBackend({ supportsHybridSearch: () => true });
        getBackend.mockResolvedValue(backend);
        hybridSearch.mockResolvedValue({ hashes: [1], metadata: [{ text: 'river', score: 0.9 }] });
        const controller = new AbortController();

        await queryMultipleCollections(['notes-a', 'notes-b'], 'river', 5, 0.3,
            { embedding_provider: 'openrouter' }, { signal: controller.signal });

        expect(backend.embedQuery).toHaveBeenCalledTimes(1);
        expect(hybridSearch).toHaveBeenCalledTimes(2);
        for (const call of hybridSearch.mock.calls) {
            expect(call[4]).toMatchObject({ queryVector: VECTOR, signal: controller.signal, backend });
        }
    });

    it('routes each collection to the backend that holds it, sharing the query vector across backends', async () => {
        const qdrantBackend = fakeBackend({ supportsHybridSearch: () => true });
        const standardBackend = fakeBackend();
        getBackendForCollection.mockImplementation(async backendName => (backendName === 'qdrant' ? qdrantBackend : standardBackend));
        hybridSearch.mockResolvedValue({ hashes: [1], metadata: [{ text: 'river', score: 0.9 }] });
        const settings = { embedding_provider: 'openrouter', vector_backend: 'standard', keyword_scoring_method: 'bm25' };
        const controller = new AbortController();

        const results = await queryMultipleCollections([QDRANT_ID, STANDARD_ID], 'river', 5, 0.3, settings, { signal: controller.signal });

        expect(getBackendForCollection.mock.calls).toEqual([['qdrant', settings], ['standard', settings]]);
        expect(getBackend).not.toHaveBeenCalled();
        // The Qdrant group keeps its own native hybrid search, never Standard's non-hybrid route.
        expect(hybridSearch).toHaveBeenCalledExactlyOnceWith(QDRANT_ID, 'river', 5, settings, {
            // backendName lets the corpus-IDF read the collection on its own backend (VEC-04).
            queryVector: VECTOR, signal: controller.signal, backend: qdrantBackend, backendName: 'qdrant',
        });
        // The Standard group takes the standard path, with the same vector and signal.
        expect(standardBackend.queryMultipleCollections).toHaveBeenCalledExactlyOnceWith(
            [STANDARD_ID], 'river', 5, 0.3, settings, VECTOR, { signal: controller.signal },
        );
        // One provider embedding served both backends: the second group got it from the cache.
        expect(qdrantBackend.embedQuery).toHaveBeenCalledTimes(1);
        expect(standardBackend.embedQuery).not.toHaveBeenCalled();
        expect(results[QDRANT_ID].hashes).toEqual([1]);
        expect(results[STANDARD_ID]).toEqual({ hashes: [], metadata: [] });
    });

    it('routes a legacy collection by its registry key, querying the bare ID and answering under the key', async () => {
        const qdrantBackend = fakeBackend({
            supportsHybridSearch: () => false,
            queryMultipleCollections: vi.fn(async () => ({
                legacy_q: { hashes: [11], metadata: [{ text: 'river', score: 0.8 }] },
            })),
        });
        getBackendForCollection.mockResolvedValue(qdrantBackend);
        const settings = { embedding_provider: 'openrouter', vector_backend: 'standard', hybrid_native_prefer: false };

        const results = await queryMultipleCollections(['qdrant:legacy_q'], 'river', 5, 0.3, settings);

        expect(getBackendForCollection).toHaveBeenCalledWith('qdrant', settings);
        expect(getBackend).not.toHaveBeenCalled();
        expect(qdrantBackend.queryMultipleCollections.mock.calls[0].slice(0, 2)).toEqual([['legacy_q'], 'river']);
        expect(results['qdrant:legacy_q'].hashes).toEqual([11]);
    });

    it('keeps Qdrant collections off the Standard backend when BM25 on Standard searches registry keys (COL-5)', async () => {
        const qdrantBackend = fakeBackend({ supportsHybridSearch: () => false });
        const standardBackend = fakeBackend({
            queryMultipleCollections: vi.fn(async ids => Object.fromEntries(ids.map(id => [id, { hashes: [1], metadata: [{ text: 'gate', score: 0.8 }] }]))),
        });
        getBackendForCollection.mockImplementation(async backendName => (backendName === 'qdrant' ? qdrantBackend : standardBackend));
        const settings = { embedding_provider: 'openrouter', vector_backend: 'standard', keyword_scoring_method: 'bm25', hybrid_native_prefer: false };

        await queryMultipleCollections(['qdrant:legacy_q', 'standard:std_c'], 'the gate', 5, 0.3, settings);

        // The Standard backend only ever sees the Standard collection; the Qdrant one is queried on Qdrant.
        expect(standardBackend.queryMultipleCollections.mock.calls[0][0]).toEqual(['std_c']);
        expect(qdrantBackend.queryMultipleCollections.mock.calls[0][0]).toEqual(['legacy_q']);
        expect(standardBackend.queryMultipleCollections.mock.calls.flatMap(([ids]) => ids)).not.toContain('legacy_q');
    });

    it('marks every collection failed once when the one shared embedding fails, without a second request', async () => {
        const backend = fakeBackend({ embedQuery: vi.fn(async () => { throw Object.assign(new Error('bad request'), { status: 400 }); }) });
        getBackend.mockResolvedValue(backend);

        const results = await queryMultipleCollections(['down', 'up'], 'river', 5, 0.3, { embedding_provider: 'openrouter' });

        expect(backend.embedQuery).toHaveBeenCalledTimes(1);
        expect(backend.queryMultipleCollections).not.toHaveBeenCalled();
        expect(results.down).toMatchObject({ hashes: [], metadata: [], error: 'bad request' });
        expect(results.up).toMatchObject({ hashes: [], metadata: [], error: 'bad request' });
    });

    it('throws the abort once its signal fires, without sending a query', async () => {
        const backend = fakeBackend();
        getBackend.mockResolvedValue(backend);
        const controller = new AbortController();
        controller.abort();

        await expect(queryMultipleCollections(['notes'], 'river', 5, 0.3, { embedding_provider: 'openrouter' }, { signal: controller.signal }))
            .rejects.toMatchObject({ name: 'AbortError' });
        expect(getBackendForCollection).not.toHaveBeenCalled();
        expect(backend.embedQuery).not.toHaveBeenCalled();
        expect(backend.queryMultipleCollections).not.toHaveBeenCalled();
    });
});
