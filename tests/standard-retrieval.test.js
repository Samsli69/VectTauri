/**
 * Standard backend retrieval: which queries the fork embeds itself, and what
 * standard.js sends to the built-in Similharity transport.
 *
 * The fork keeps the vectors for the client-side sources (Custom, Electron Hub)
 * only. Every other source is embedded by the host, so standard.js must not
 * spend a WebView embedding call on it and must always send the search text
 * (the keyword boost needs it).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../script.js', () => ({
    getRequestHeaders: () => ({ 'Content-Type': 'application/json', 'X-CSRF-Token': 'test-token' }),
}));
vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: {} },
}));
vi.mock('../src/sillytavern/connection-settings.js', () => ({
    oai_settings: {},
}));
vi.mock('../src/features/embedding/index.js', () => ({
    getModelFromSettings: () => 'test-model',
    embeddingProfileKind: () => null,
    embeddingProfileRequestFields: async () => ({}),
    refuseSillyTavernEmbeddingRoute: () => {},
    resolveProviderApiUrl: () => 'http://127.0.0.1:8000',
    throwIfEmbeddingConfigError: () => {},
    warnIfEmbeddingSlow: () => {},
    fetchQueryEmbedding: vi.fn(async () => [0.25, 0.75]),
    fetchQueryEmbeddings: vi.fn(async texts => texts.map(() => [0.25, 0.75])),
}));
vi.mock('../src/shared/similharity-plugin.js', () => ({
    checkPluginAvailable: vi.fn(async () => true),
}));

import { StandardBackend } from '../src/features/vector-backend/standard.js';
import { fetchQueryEmbedding, fetchQueryEmbeddings } from '../src/features/embedding/index.js';

const SETTINGS = {
    embedding_provider: 'transformers',
    score_threshold: 0,
};

function jsonResponse(payload) {
    return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => payload,
        text: async () => JSON.stringify(payload),
    };
}

describe('StandardBackend.embedQuery', () => {
    let backend;

    beforeEach(() => {
        backend = new StandardBackend();
        backend.pluginAvailable = true;
        fetchQueryEmbedding.mockClear();
    });

    it('returns null for a source the host embeds itself', async () => {
        const vector = await backend.embedQuery('the duel', { ...SETTINGS, embedding_provider: 'transformers' });

        expect(vector).toBeNull();
        expect(fetchQueryEmbedding).not.toHaveBeenCalled();
    });

    it.each(['custom', 'electronhub'])('embeds the query for the client-side source %s', async (source) => {
        const vector = await backend.embedQuery('the duel', { ...SETTINGS, embedding_provider: source });

        expect(vector).toEqual([0.25, 0.75]);
        expect(fetchQueryEmbedding).toHaveBeenCalledTimes(1);
    });

    it('returns null without the transport, even for a client-side source', async () => {
        backend.pluginAvailable = false;

        const vector = await backend.embedQuery('the duel', { ...SETTINGS, embedding_provider: 'custom' });

        expect(vector).toBeNull();
        expect(fetchQueryEmbedding).not.toHaveBeenCalled();
    });
});

describe('StandardBackend.embedQueries', () => {
    let backend;

    beforeEach(() => {
        backend = new StandardBackend();
        backend.pluginAvailable = true;
        fetchQueryEmbeddings.mockClear();
    });

    it('returns null for a source the host embeds itself', async () => {
        const vectors = await backend.embedQueries(['the duel', 'the key'], { ...SETTINGS, embedding_provider: 'transformers' });

        expect(vectors).toBeNull();
        expect(fetchQueryEmbeddings).not.toHaveBeenCalled();
    });

    it.each(['custom', 'electronhub'])('embeds the query texts in one request for the client-side source %s', async (source) => {
        const settings = { ...SETTINGS, embedding_provider: source };
        const controller = new AbortController();

        const vectors = await backend.embedQueries(['the duel', 'the key'], settings, { signal: controller.signal });

        expect(vectors).toEqual([[0.25, 0.75], [0.25, 0.75]]);
        expect(fetchQueryEmbeddings).toHaveBeenCalledExactlyOnceWith(['the duel', 'the key'], settings, {}, { signal: controller.signal });
    });

    it('returns null without the transport, even for a client-side source', async () => {
        backend.pluginAvailable = false;

        const vectors = await backend.embedQueries(['the duel'], { ...SETTINGS, embedding_provider: 'custom' });

        expect(vectors).toBeNull();
        expect(fetchQueryEmbeddings).not.toHaveBeenCalled();
    });
});

describe('StandardBackend.queryCollection against the built-in transport', () => {
    let backend;
    let postedBodies;

    beforeEach(() => {
        backend = new StandardBackend();
        backend.pluginAvailable = true;
        postedBodies = [];
        globalThis.fetch = vi.fn(async (url, init) => {
            postedBodies.push({ url: String(url), body: JSON.parse(init.body) });
            return jsonResponse({ success: true, count: 0, results: [] });
        });
    });

    it('sends searchText and no vector for a host-embedded source', async () => {
        await backend.queryCollection('standard:vf_eventbase', 'the duel', 5, {
            ...SETTINGS,
            embedding_provider: 'transformers',
        });

        expect(postedBodies).toHaveLength(1);
        expect(postedBodies[0].url).toBe('/api/plugins/similharity/chunks/query');
        expect(postedBodies[0].body.searchText).toBe('the duel');
        expect(postedBodies[0].body).not.toHaveProperty('queryVector');
    });

    it('sends both the vector and the searchText for a client-side source', async () => {
        await backend.queryCollection('standard:vf_eventbase', 'the duel', 5, {
            ...SETTINGS,
            embedding_provider: 'custom',
        }, [0.5, 0.5]);

        expect(postedBodies[0].body.searchText).toBe('the duel');
        expect(postedBodies[0].body.queryVector).toEqual([0.5, 0.5]);
    });

    it('sends only the searchText for a client-side source when the caller has no vector', async () => {
        await backend.queryCollection('standard:vf_eventbase', 'the duel', 5, {
            ...SETTINGS,
            embedding_provider: 'custom',
        });

        expect(postedBodies[0].body.searchText).toBe('the duel');
        expect(postedBodies[0].body).not.toHaveProperty('queryVector');
    });
});

describe('StandardBackend query threshold (the removed score_threshold setting is never read)', () => {
    let backend;
    let postedBodies;

    beforeEach(() => {
        backend = new StandardBackend();
        backend.pluginAvailable = true;
        postedBodies = [];
        globalThis.fetch = vi.fn(async (url, init) => {
            postedBodies.push({ url: String(url), body: JSON.parse(init.body) });
            return jsonResponse({ success: true, count: 0, results: [] });
        });
    });

    it('sends 0 when the caller gives no threshold, even with a score_threshold left in the settings', async () => {
        await backend.queryCollection('standard:vf_eventbase', 'the duel', 5, { ...SETTINGS, score_threshold: 0.9 });

        expect(postedBodies[0].body.threshold).toBe(0);
    });

    it('sends the explicit threshold option it is handed', async () => {
        await backend.queryCollection('standard:vf_eventbase', 'the duel', 5, SETTINGS, null, { threshold: 0.4 });

        expect(postedBodies[0].body.threshold).toBe(0.4);
    });

    it('hands queryMultipleCollections\' threshold to every per-collection query, never a stale setting', async () => {
        await backend.queryMultipleCollections(['c1', 'c2'], 'the duel', 5, 0.6, { ...SETTINGS, score_threshold: 0.9 });

        const queries = postedBodies.sort((a, b) => a.body.collectionId.localeCompare(b.body.collectionId));
        expect(queries.map(entry => [entry.body.collectionId, entry.body.threshold])).toEqual([['c1', 0.6], ['c2', 0.6]]);
    });

    it('keeps the threshold on the native query-multi fallback and its per-collection queries', async () => {
        backend.pluginAvailable = false;
        postedBodies = [];
        globalThis.fetch = vi.fn(async (url, init) => {
            postedBodies.push({ url: String(url), body: JSON.parse(init.body) });
            if (String(url) === '/api/vector/query-multi') {
                return { ok: false, status: 500, statusText: 'Internal Server Error', json: async () => ({}), text: async () => 'boom' };
            }
            return jsonResponse({ hashes: [], metadata: [] });
        });

        await backend.queryMultipleCollections(['c1', 'c2'], 'the duel', 5, 0.6, { ...SETTINGS, score_threshold: 0.9 });

        expect(postedBodies[0].url).toBe('/api/vector/query-multi');
        expect(postedBodies[0].body.threshold).toBe(0.6);
        const singles = postedBodies.filter(entry => entry.url === '/api/vector/query').sort((a, b) => a.body.collectionId.localeCompare(b.body.collectionId));
        expect(singles.map(entry => [entry.body.collectionId, entry.body.threshold])).toEqual([['c1', 0.6], ['c2', 0.6]]);
    });
});
