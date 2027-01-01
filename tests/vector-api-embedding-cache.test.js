/**
 * getQueryVector and getQueryVectors serve an embedding the cache already holds, so a swipe, a regenerate or
 * Agent Mode's fan-out of searches over one text pay for one provider call, not one per search.
 *
 * Isolation: vector-api.js reaches ST modules that don't resolve under vitest, so its import graph is stubbed, as in
 * query-embedding-retry.test.js.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../../script.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../../../../extensions.js', () => ({ extension_settings: { vecttauri: {} }, modules: [] }));
vi.mock('../../../../secrets.js', () => ({ secret_state: {}, SECRET_KEYS: {}, findSecret: vi.fn(), writeSecret: vi.fn() }));
vi.mock('../../../../textgen-settings.js', () => ({ textgen_types: {}, textgenerationwebui_settings: {} }));
vi.mock('../../../../openai.js', () => ({ oai_settings: {} }));
vi.mock('../src/features/vector-backend/backend-registry.js', () => ({
    getBackend: vi.fn(), getBackendForCollection: vi.fn(), invalidateBackendHealth: vi.fn(),
    recordQuery: vi.fn(), recordInsert: vi.fn(), recordDelete: vi.fn(), recordError: vi.fn(),
}));
vi.mock('../src/sillytavern/log.js', () => ({ log: new Proxy({}, { get: () => () => {} }) }));

const { getQueryVector, getQueryVectors } = await import('../src/features/vector-backend/vector-api.js');
const { clearEmbeddingCache, embeddingCacheStats } = await import('../src/features/vector-backend/embedding-cache.js');
const { getBackend, getBackendForCollection } = await import('../src/features/vector-backend/backend-registry.js');

const SETTINGS = { embedding_provider: 'openrouter', embedding_openrouter_model: 'embed-model-a' };

beforeEach(() => {
    clearEmbeddingCache();
    getBackend.mockReset();
    getBackendForCollection.mockReset();
});

describe('getQueryVector', () => {
    it('embeds a text once: a swipe and a regenerate over the same text share one vector', async () => {
        const backend = { embedQuery: vi.fn(async () => [0.1, 0.2, 0.3]) };

        const swipe = await getQueryVector(backend, 'who won the duel', SETTINGS);
        const regenerate = await getQueryVector(backend, 'who won the duel', SETTINGS);

        expect(backend.embedQuery).toHaveBeenCalledTimes(1);
        expect(regenerate).toEqual(swipe);
        expect(embeddingCacheStats()).toMatchObject({ requested: 2, hits: 1, misses: 1, shared: 0 });
    });

    it('treats another text, model or provider as a miss', async () => {
        let call = 0;
        const backend = { embedQuery: vi.fn(async () => [++call]) };

        await getQueryVector(backend, 'first text', SETTINGS);
        await getQueryVector(backend, 'second text', SETTINGS);
        await getQueryVector(backend, 'first text', { ...SETTINGS, embedding_openrouter_model: 'embed-model-b' });
        await getQueryVector(backend, 'first text', { embedding_provider: 'ollama', embedding_ollama_model: 'embed-model-a' });

        expect(backend.embedQuery).toHaveBeenCalledTimes(4);
        await expect(getQueryVector(backend, 'second text', SETTINGS)).resolves.toEqual([2]);
    });

    it('shares one in-flight provider call between two searches that start together', async () => {
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        const backend = { embedQuery: vi.fn(() => gate.then(() => [0.5])) };

        const first = getQueryVector(backend, 'a search', SETTINGS);
        const second = getQueryVector(backend, 'a search', SETTINGS);
        await vi.waitFor(() => expect(backend.embedQuery).toHaveBeenCalledTimes(1));

        release();
        await expect(Promise.all([first, second])).resolves.toEqual([[0.5], [0.5]]);
        expect(backend.embedQuery).toHaveBeenCalledTimes(1);
    });

    it('does not cache the null a server-side backend returns', async () => {
        const backend = { embedQuery: vi.fn(async () => null) };

        await expect(getQueryVector(backend, 'a search', SETTINGS)).resolves.toBeNull();
        await expect(getQueryVector(backend, 'a search', SETTINGS)).resolves.toBeNull();

        expect(backend.embedQuery).toHaveBeenCalledTimes(2);
    });

    it('keys the cache by the legacy Electron Hub model field', async () => {
        const backend = { embedQuery: vi.fn(async () => [0.1]) };
        const hub = { embedding_provider: 'electronhub', embedding_electronhub_model: 'hub-embed-a' };

        await getQueryVector(backend, 'where is the lamp', hub);
        await getQueryVector(backend, 'where is the lamp', { ...hub, embedding_electronhub_model: 'hub-embed-b' });
        await getQueryVector(backend, 'where is the lamp', hub);

        expect(backend.embedQuery).toHaveBeenCalledTimes(2);
    });
});

describe('getQueryVectors', () => {
    // LoreBase embeds its search texts here once a reply, then searches each with its vector (searchCollectionsTogether).
    it('embeds the unique texts once across calls', async () => {
        const backend = { embedQueries: vi.fn(async texts => texts.map(text => [text.length])) };
        getBackend.mockResolvedValue(backend);

        const vectors = await getQueryVectors(['alpha', 'beta', 'alpha'], SETTINGS);
        expect(vectors).toEqual([[5], [4], [5]]);
        expect(getBackend).toHaveBeenCalledWith(SETTINGS);
        expect(getBackendForCollection).not.toHaveBeenCalled();
        expect(backend.embedQueries).toHaveBeenCalledTimes(1);
        expect(backend.embedQueries.mock.calls[0][0]).toEqual(['alpha', 'beta']);

        await getQueryVectors(['alpha'], SETTINGS);
        expect(backend.embedQueries).toHaveBeenCalledTimes(1);
    });

    it("keeps a shared request going when one caller cancels, so the caller still waiting gets its vector", async () => {
        let finish;
        const sentSignals = [];
        const backend = {
            embedQueries: vi.fn((texts, settings, { signal }) => {
                sentSignals.push(signal);
                return new Promise((resolve, reject) => {
                    finish = () => resolve(texts.map(text => [text.length]));
                    signal?.addEventListener('abort', () => reject(signal.reason));
                });
            }),
        };
        getBackend.mockResolvedValue(backend);
        const lore = new AbortController();
        const search = new AbortController();

        const loreVectors = getQueryVectors(['shared'], SETTINGS, { signal: lore.signal });
        const searchVectors = getQueryVectors(['shared'], SETTINGS, { signal: search.signal });
        await vi.waitFor(() => expect(backend.embedQueries).toHaveBeenCalledTimes(1));
        lore.abort();

        await expect(loreVectors).rejects.toMatchObject({ name: 'AbortError' });
        expect(sentSignals[0].aborted).toBe(false);
        finish();
        await expect(searchVectors).resolves.toEqual([[6]]);
    });

    it('routes by the active backend, never initializing Qdrant for a Standard call', async () => {
        const backend = { embedQueries: vi.fn(async texts => texts.map(text => [text.length])) };
        getBackend.mockResolvedValue(backend);
        const settings = { ...SETTINGS, vector_backend: 'standard' };

        await expect(getQueryVectors(['alpha'], settings)).resolves.toEqual([[5]]);

        expect(getBackend).toHaveBeenCalledWith(settings);
        expect(getBackendForCollection).not.toHaveBeenCalled();
        expect(backend.embedQueries).toHaveBeenCalledWith(['alpha'], settings, { signal: expect.any(AbortSignal) });
    });

    it.each([
        ['the active backend returns no vectors for the provider', { embedQueries: vi.fn(async () => null) }],
        ['the active backend offers no batch embedding', {}],
    ])('fails clearly, without retrying, when %s', async (_, backend) => {
        getBackend.mockResolvedValue(backend);

        await expect(getQueryVectors(['alpha'], { ...SETTINGS, vector_backend: 'standard' }))
            .rejects.toMatchObject({ code: 'embedding_queries_unavailable' });
        if (backend.embedQueries) expect(backend.embedQueries).toHaveBeenCalledTimes(1);
    });
});
