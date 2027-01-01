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
vi.mock('../src/sillytavern/secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../src/features/embedding/index.js', async (importOriginal) => ({
    ...(await importOriginal()),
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

    it.each(['openrouter', 'ollama'])('embeds the query texts for %s in the built-in transport, whose batch route embeds it (VEC-03)', async (source) => {
        globalThis.window = { __TAURI_RUNNING__: true };
        try {
            const settings = {
                ...SETTINGS,
                embedding_provider: source,
                ...(source === 'openrouter'
                    ? { embedding_openrouter_model: 'openai/text-embedding-3-small' }
                    : { embedding_ollama_url_override: true, embedding_ollama_url: 'http://127.0.0.1:11434', embedding_ollama_model: 'nomic-embed-text' }),
            };

            const vectors = await backend.embedQueries(['the duel', 'the key'], settings);

            expect(vectors).toEqual([[0.25, 0.75], [0.25, 0.75]]);
            expect(fetchQueryEmbeddings).toHaveBeenCalledTimes(1);
        } finally {
            delete globalThis.window;
        }
    });

    it('still returns null for transformers in the built-in transport, which only the host embeds (VEC-03)', async () => {
        globalThis.window = { __TAURI_RUNNING__: true };
        try {
            const vectors = await backend.embedQueries(['the duel'], { ...SETTINGS, embedding_provider: 'transformers' });

            expect(vectors).toBeNull();
            expect(fetchQueryEmbeddings).not.toHaveBeenCalled();
        } finally {
            delete globalThis.window;
        }
    });

    it('keeps a single query host-embedded on Standard in the built-in transport, as only the batch route returns vectors (VEC-03)', async () => {
        globalThis.window = { __TAURI_RUNNING__: true };
        try {
            const openrouter = { ...SETTINGS, embedding_provider: 'openrouter', embedding_openrouter_model: 'openai/text-embedding-3-small' };
            const ollama = { ...SETTINGS, embedding_provider: 'ollama', embedding_ollama_url_override: true, embedding_ollama_url: 'http://127.0.0.1:11434', embedding_ollama_model: 'nomic-embed-text' };

            expect(await backend.embedQuery('the duel', openrouter)).toBeNull();
            expect(await backend.embedQuery('the duel', ollama)).toBeNull();
            expect(fetchQueryEmbedding).not.toHaveBeenCalled();
        } finally {
            delete globalThis.window;
        }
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

describe('StandardBackend registry keys reach the transport as bare collection IDs', () => {
    let backend;
    let requests;

    beforeEach(() => {
        backend = new StandardBackend();
        backend.pluginAvailable = true;
        requests = [];
        globalThis.fetch = vi.fn(async (url, init = {}) => {
            const body = init.body ? JSON.parse(init.body) : null;
            requests.push({ url: String(url), method: init.method || 'GET', body });
            const path = new URL(String(url), 'http://local').pathname;
            if (path === '/api/plugins/similharity/chunks/list') return jsonResponse({ success: true, items: [{ hash: 1 }, { hash: 2 }], total: 2 });
            if (path === '/api/plugins/similharity/chunks/stats') return jsonResponse({ success: true, stats: { count: 3 } });
            if (path.endsWith('/metadata') || path.endsWith('/text')) return jsonResponse({ success: true });
            if (path.startsWith('/api/plugins/similharity/chunks/')) return jsonResponse({ success: true, chunk: { hash: 1, text: 'x' } });
            return jsonResponse({ success: true });
        });
    });

    const collectionIdSent = request => request.body?.collectionId
        ?? new URL(request.url, 'http://local').searchParams.get('collectionId');

    it('strips the prefix on listChunks, getChunk, updates, purge, getStats and getSavedHashes, leaving a bare ID alone', async () => {
        const KEY = 'standard:vf_test_abc';
        await backend.getSavedHashes(KEY, SETTINGS);
        await backend.listChunks(KEY, SETTINGS, { limit: 5 });
        await backend.getChunk(KEY, 1, SETTINGS);
        await backend.updateChunkMetadata(KEY, 1, { enabled: true }, SETTINGS);
        await backend.updateChunkText(KEY, 1, 'new text', SETTINGS);
        await backend.purgeVectorIndex(KEY, SETTINGS);
        await backend.getStats(KEY, SETTINGS);

        expect(requests).toHaveLength(7);
        for (const request of requests) {
            expect(collectionIdSent(request), `${request.method} ${request.url}`).toBe('vf_test_abc');
        }

        requests = [];
        await backend.getSavedHashes('vf_plain', SETTINGS);
        expect(requests[0].body.collectionId).toBe('vf_plain');
    });

    it('strips the prefix on the native fallbacks too (saved hashes, purge)', async () => {
        backend.pluginAvailable = false;
        requests = [];

        await backend.getSavedHashes('vectra:vf_test_abc', SETTINGS);
        await backend.purgeVectorIndex('vectra:vf_test_abc', SETTINGS);

        expect(requests.map(request => [request.url, request.body.collectionId])).toEqual([
            ['/api/vector/list', 'vf_test_abc'],
            ['/api/vector/purge', 'vf_test_abc'],
        ]);
    });
});

describe('StandardBackend rank-derived scores (scoresSynthetic)', () => {
    let backend;
    let payloadFor;

    beforeEach(() => {
        backend = new StandardBackend();
        backend.pluginAvailable = true;
        payloadFor = () => ({ success: true, count: 0, results: [] });
        globalThis.fetch = vi.fn(async (url, init) => {
            const body = init?.body ? JSON.parse(init.body) : {};
            return jsonResponse(payloadFor(body));
        });
    });

    it('keeps the transport order and scores, and flags the result as synthetic', async () => {
        const results = [
            { hash: 2, text: 'two', score: 0.95, metadata: {} },
            { hash: 1, text: 'one', score: 0.5, metadata: {} },
        ];
        payloadFor = () => ({ success: true, count: 2, scoresSynthetic: true, results });

        const answer = await backend.queryCollection('standard:vf_test', 'q', 5, SETTINGS);

        expect(answer.scoresSynthetic).toBe(true);
        expect(answer.hashes).toEqual([2, 1]);
        expect(answer.metadata.map(meta => meta.score)).toEqual([0.95, 0.5]);
    });

    it('leaves the result shape unchanged when the scores are real cosines', async () => {
        payloadFor = () => ({ success: true, count: 1, scoresSynthetic: false, results: [{ hash: 1, text: 'one', score: 0.8, metadata: {} }] });

        const answer = await backend.queryCollection('standard:vf_test', 'q', 5, SETTINGS);

        expect(answer).toEqual({ hashes: [1], metadata: [expect.objectContaining({ hash: 1, score: 0.8 })] });
        expect(Object.prototype.hasOwnProperty.call(answer, 'scoresSynthetic')).toBe(false);
    });

    it('flags each collection of a per-collection plugin query that got rank-derived scores', async () => {
        payloadFor = body => (body.collectionId === 'c1'
            ? { success: true, count: 1, scoresSynthetic: true, results: [{ hash: 11, text: 'a', score: 0.9, metadata: {} }] }
            : { success: true, count: 1, scoresSynthetic: false, results: [{ hash: 22, text: 'b', score: 0.7, metadata: {} }] });

        const answers = await backend.queryMultipleCollections(['c1', 'c2'], 'q', 5, 0, SETTINGS);

        expect(answers.c1.scoresSynthetic).toBe(true);
        expect(Object.prototype.hasOwnProperty.call(answers.c2, 'scoresSynthetic')).toBe(false);
    });
});
