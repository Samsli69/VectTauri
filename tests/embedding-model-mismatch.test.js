/**
 * Never score vectors from a different embedding model at equal dimension (Task 6, audit 0.7):
 * points whose payload/record names another embedding model (source+model composite key, as
 * LoreBase's embeddingModelKey) are excluded from a query and counted in
 * `embeddingModelMismatches`; points with no model recorded stay scorable (compatibility,
 * design §6 n°4). Qdrant filters client-side on the returned payloads (results may fall
 * below topK); Standard builtin compares per-record metadata when present, with the
 * collection registry (entry.model/entry.source, overwritten at each insert) as fallback.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../../script.js', () => ({
    getRequestHeaders: vi.fn(() => ({ 'Content-Type': 'application/json' })),
}));
vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: {} },
}));
vi.mock('../../../../secrets.js', () => ({
    SECRET_KEYS: {},
    secret_state: {},
}));
vi.mock('../../../../openai.js', () => ({ oai_settings: {} }));
vi.mock('../../../../textgen-settings.js', () => ({
    textgen_types: { OLLAMA: 'ollama', LLAMACPP: 'llamacpp', VLLM: 'vllm' },
    textgenerationwebui_settings: { server_urls: { ollama: 'http://localhost:11434' } },
}));
vi.mock('../../../../utils.js', () => ({
    getStringHash: (str) => String(str).split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1000003, 7),
}));

import { builtinFetch } from '../src/features/vector-backend/builtin-similharity.js';
import { resetBuiltinStoreProbe } from '../src/features/vector-backend/builtin-store.js';
import { QdrantBackend } from '../src/features/vector-backend/qdrant.js';
import { StandardBackend } from '../src/features/vector-backend/standard.js';

const H = '/api/plugins/similharity';

function post(path, body) {
    return builtinFetch(path, { method: 'POST', body: JSON.stringify(body ?? {}) });
}

function json(body, status = 200) {
    const text = JSON.stringify(body);
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: status === 200 ? 'OK' : 'Error',
        text: async () => text,
        json: async () => body,
    };
}

/** Qdrant REST stub (real fetch only for Qdrant URLs; ST's /api/vector/* answered empty). */
function mockQdrant(handler = null) {
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init = {}) => {
        const urlText = String(url);
        if (urlText.startsWith('/api/vector/')) {
            return { ok: true, status: 200, text: async () => '{}', json: async () => ({}) };
        }
        const parsed = new URL(urlText);
        const call = {
            url: urlText,
            path: parsed.pathname,
            method: String(init.method || 'GET').toUpperCase(),
            body: init.body ? JSON.parse(init.body) : null,
        };
        calls.push(call);
        const custom = handler?.(call);
        if (custom) return custom;
        if (call.path === '/') return json({ version: '1.15.0' });
        if (call.path === '/collections' && call.method === 'GET') return json({ result: { collections: [] } });
        return json({ result: {} });
    });
    return calls;
}

async function initializeLocal() {
    const response = await post(`${H}/backend/init/qdrant`, {
        host: '127.0.0.1', port: 6333, url: null, apiKey: null,
    });
    expect(response.ok).toBe(true);
}

const point = (hash, score, payload) => ({ score, payload: { hash, text: `chunk ${hash}`, ...payload } });
const MODEL_A = { embeddingSource: 'ollama', embeddingModel: 'model-a' };
const MODEL_B = { embeddingSource: 'ollama', embeddingModel: 'model-b' };

describe('Qdrant builtin query: another embedding model at equal dimension', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetBuiltinStoreProbe();
    });

    afterEach(() => {
        delete globalThis.fetch;
    });

    it('scores nothing from model A when the current model is B, and counts the refusals', async () => {
        mockQdrant(call => {
            if (call.path === '/collections/c/points/search') {
                return json({ result: [point(1, 0.9, MODEL_A), point(2, 0.8, MODEL_A)] });
            }
            return null;
        });
        await initializeLocal();

        const data = await (await post(`${H}/chunks/query`, {
            backend: 'qdrant', collectionId: 'c', source: 'ollama', model: 'model-b',
            queryVector: [1, 0], topK: 10, threshold: 0,
        })).json();

        expect(data.results).toEqual([]);
        expect(data.embeddingModelMismatches).toBe(2);
    });

    it('keeps current-model and model-less points, drops other models and other sources', async () => {
        mockQdrant(call => {
            if (call.path === '/collections/c/points/search') {
                return json({ result: [
                    point(1, 0.7, MODEL_B),
                    point(2, 0.6, {}),
                    point(3, 0.95, MODEL_A),
                    point(4, 0.99, { embeddingSource: 'openai', embeddingModel: 'model-b' }),
                ] });
            }
            return null;
        });
        await initializeLocal();

        const data = await (await post(`${H}/chunks/query`, {
            backend: 'qdrant', collectionId: 'c', source: 'ollama', model: 'model-b',
            queryVector: [1, 0], topK: 10, threshold: 0,
        })).json();

        expect(data.results.map(r => r.hash)).toEqual([1, 2]);
        expect(data.embeddingModelMismatches).toBe(2);
    });

    it('scores every point when the query names no model', async () => {
        mockQdrant(call => {
            if (call.path === '/collections/c/points/search') {
                return json({ result: [point(1, 0.9, MODEL_A)] });
            }
            return null;
        });
        await initializeLocal();

        const data = await (await post(`${H}/chunks/query`, {
            backend: 'qdrant', collectionId: 'c', queryVector: [1, 0], topK: 10, threshold: 0,
        })).json();

        expect(data.results.map(r => r.hash)).toEqual([1]);
        expect(data.embeddingModelMismatches).toBe(0);
    });

    it('refuses another model\'s points on the hybrid query too', async () => {
        mockQdrant(call => {
            if (call.path === '/collections/c/points/query') {
                return json({ result: { points: [point(1, 0.5, MODEL_A), point(2, 0.4, MODEL_B)] } });
            }
            return null;
        });
        await initializeLocal();

        const data = await (await post(`${H}/chunks/hybrid-query`, {
            backend: 'qdrant', collectionId: 'c', source: 'ollama', model: 'model-b',
            queryVector: [1, 0], sparseQueryVector: { indices: [1], values: [1] }, topK: 10,
        })).json();

        expect(data.results.map(r => r.hash)).toEqual([2]);
        expect(data.embeddingModelMismatches).toBe(1);
    });
});

describe('Standard builtin query: stored model compared before scoring', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetBuiltinStoreProbe();
        mockQdrant();
    });

    afterEach(() => {
        delete globalThis.fetch;
    });

    it('scores nothing when the registry model differs from the current model', async () => {
        const inserted = await post(`${H}/chunks/insert`, {
            backend: 'vectra', collectionId: 'c-t6-registry', source: 'openai', model: 'model-a',
            items: [
                { hash: 'a', text: 'alpha', index: 0, vector: [1, 0], metadata: {} },
                { hash: 'b', text: 'beta', index: 1, vector: [0, 1], metadata: {} },
            ],
        });
        expect(inserted.ok).toBe(true);

        const data = await (await post(`${H}/chunks/query`, {
            backend: 'vectra', collectionId: 'c-t6-registry', source: 'openai', model: 'model-b',
            queryVector: [1, 0], topK: 10, threshold: 0,
        })).json();

        expect(data.results).toEqual([]);
        expect(data.embeddingModelMismatches).toBe(2);
    });

    it('per-record metadata wins over the registry fallback', async () => {
        const inserted = await post(`${H}/chunks/insert`, {
            backend: 'vectra', collectionId: 'c-t6-record', source: 'openai', model: 'model-b',
            items: [
                { hash: 'old', text: 'made by A', index: 0, vector: [1, 0], metadata: { embeddingSource: 'openai', embeddingModel: 'model-a' } },
                { hash: 'new', text: 'made by B', index: 1, vector: [1, 0], metadata: { embeddingSource: 'openai', embeddingModel: 'model-b' } },
            ],
        });
        expect(inserted.ok).toBe(true);

        const data = await (await post(`${H}/chunks/query`, {
            backend: 'vectra', collectionId: 'c-t6-record', source: 'openai', model: 'model-b',
            queryVector: [1, 0], topK: 10, threshold: 0,
        })).json();

        expect(data.results.map(r => r.hash)).toEqual(['new']);
        expect(data.embeddingModelMismatches).toBe(1);
    });

    it('scores records with no model anywhere (no metadata model, no registry model)', async () => {
        const inserted = await post(`${H}/chunks/insert`, {
            backend: 'vectra', collectionId: 'c-t6-nomodel',
            items: [
                { hash: 'a', text: 'alpha', index: 0, vector: [1, 0], metadata: {} },
            ],
        });
        expect(inserted.ok).toBe(true);

        const data = await (await post(`${H}/chunks/query`, {
            backend: 'vectra', collectionId: 'c-t6-nomodel', source: 'openai', model: 'model-b',
            queryVector: [1, 0], topK: 10, threshold: 0,
        })).json();

        expect(data.results.map(r => r.hash)).toEqual(['a']);
        expect(data.embeddingModelMismatches).toBe(0);
    });

    it('stamps each record with the insert model, so a mixed A-then-B collection scores per model', async () => {
        // Model A records, then model B records, same collection and dimension (Lot A W2a:
        // hunt03#1 / hunt21#2). Before the fix no record carried a poinçon and the registry
        // held B, so an A query rejected everything and a B query scored A's vectors.
        for (const [model, hashes] of [['model-a', ['a1', 'a2']], ['model-b', ['b1', 'b2']]]) {
            const inserted = await post(`${H}/chunks/insert`, {
                backend: 'vectra', collectionId: 'c-t6-mixed-ab', source: 'openai', model,
                items: hashes.map((hash, index) => ({ hash, text: `chunk ${hash}`, index, vector: [1, 0], metadata: {} })),
            });
            expect(inserted.ok).toBe(true);
        }

        const queryA = await (await post(`${H}/chunks/query`, {
            backend: 'vectra', collectionId: 'c-t6-mixed-ab', source: 'openai', model: 'model-a',
            queryVector: [1, 0], topK: 10, threshold: 0,
        })).json();
        expect(queryA.results.map(r => r.hash).sort()).toEqual(['a1', 'a2']);
        expect(queryA.results.every(r => r.metadata.embeddingModel === 'model-a' && r.metadata.embeddingSource === 'openai')).toBe(true);
        expect(queryA.embeddingModelMismatches).toBe(2);

        const queryB = await (await post(`${H}/chunks/query`, {
            backend: 'vectra', collectionId: 'c-t6-mixed-ab', source: 'openai', model: 'model-b',
            queryVector: [1, 0], topK: 10, threshold: 0,
        })).json();
        expect(queryB.results.map(r => r.hash).sort()).toEqual(['b1', 'b2']);
        expect(queryB.embeddingModelMismatches).toBe(2);
    });

    it('keeps the first registry model for legacy consumers and lists every model seen', async () => {
        for (const model of ['model-a', 'model-b']) {
            await post(`${H}/chunks/insert`, {
                backend: 'vectra', collectionId: 'c-t6-registry-set', source: 'openai', model,
                items: [{ hash: model, text: `chunk ${model}`, index: 0, vector: [1, 0], metadata: {} }],
            });
        }

        const meta = await (await post(`${H}/chunks/collection-metadata`, { collectionId: 'c-t6-registry-set' })).json();
        expect(meta.info.models.map(m => m.name).sort()).toEqual(['model-a', 'model-b']);

        const listing = await (await builtinFetch(`${H}/collections`)).json();
        const entry = listing.collections.find(c => c.id === 'c-t6-registry-set');
        expect(entry.model).toBe('model-a');
        expect(entry.models.map(m => m.name).sort()).toEqual(['model-a', 'model-b']);
        expect(entry.modelCount).toBe(2);

        const stats = await (await post(`${H}/chunks/stats`, { collectionId: 'c-t6-registry-set' })).json();
        expect(stats.stats.model).toBe('model-a');
    });

    it('does not attribute a mixed registry model to records with no poinçon', async () => {
        // A legacy record (inserted with no model known, so unstamped) in a collection that
        // has since seen two models: the registry fallback would call it B and an A query
        // would drop it for the wrong reason. With no single attested model it stays scorable.
        await post(`${H}/chunks/insert`, {
            backend: 'vectra', collectionId: 'c-t6-legacy-mixed',
            items: [{ hash: 'legacy', text: 'legacy', index: 0, vector: [1, 0], metadata: {} }],
        });
        for (const model of ['model-a', 'model-b']) {
            await post(`${H}/chunks/insert`, {
                backend: 'vectra', collectionId: 'c-t6-legacy-mixed', source: 'openai', model,
                items: [{ hash: model, text: `chunk ${model}`, index: 0, vector: [1, 0], metadata: {} }],
            });
        }

        const data = await (await post(`${H}/chunks/query`, {
            backend: 'vectra', collectionId: 'c-t6-legacy-mixed', source: 'openai', model: 'model-a',
            queryVector: [1, 0], topK: 10, threshold: 0,
        })).json();

        expect(data.results.map(r => r.hash).sort()).toEqual(['legacy', 'model-a']);
        expect(data.embeddingModelMismatches).toBe(1);
    });
});

describe('Qdrant builtin insert: a carried poinçon is provenance, not overwritten (Lot A W2b)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetBuiltinStoreProbe();
    });

    afterEach(() => {
        delete globalThis.fetch;
    });

    it('keeps model A on a forked point inserted under current model B, and the filter then drops it for B', async () => {
        let upserted = null;
        mockQdrant(call => {
            if (call.method === 'PUT' && call.path === '/collections/c-fork/points') upserted = call.body.points[0];
            if (call.path === '/collections/c-fork/points/search') {
                return json({ result: [point(9, 0.9, MODEL_A)] });
            }
            return null;
        });
        await initializeLocal();

        const inserted = await post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'c-fork', source: 'ollama', model: 'model-b',
            items: [{
                hash: 9, text: 'forked chunk', index: 0, vector: [1, 0],
                metadata: { ...MODEL_A, importance: 5 },
            }],
        });
        expect(inserted.ok).toBe(true);
        expect(upserted.payload.embeddingModel).toBe('model-a');
        expect(upserted.payload.embeddingSource).toBe('ollama');

        const dataB = await (await post(`${H}/chunks/query`, {
            backend: 'qdrant', collectionId: 'c-fork', source: 'ollama', model: 'model-b',
            queryVector: [1, 0], topK: 10, threshold: 0,
        })).json();
        expect(dataB.results).toEqual([]);
        expect(dataB.embeddingModelMismatches).toBe(1);

        const dataA = await (await post(`${H}/chunks/query`, {
            backend: 'qdrant', collectionId: 'c-fork', source: 'ollama', model: 'model-a',
            queryVector: [1, 0], topK: 10, threshold: 0,
        })).json();
        expect(dataA.results.map(r => r.hash)).toEqual([9]);
    });

    it('fills only the absent half of a carried poinçon, and stamps a point that carries none', async () => {
        const upserts = [];
        mockQdrant(call => {
            if (call.method === 'PUT' && call.path === '/collections/c-fork/points') upserts.push(...call.body.points);
            return null;
        });
        await initializeLocal();

        await post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'c-fork', source: 'ollama', model: 'model-b',
            items: [
                { hash: 1, text: 'model only', index: 0, vector: [1, 0], metadata: { embeddingModel: 'model-a' } },
                { hash: 2, text: 'no poinçon', index: 1, vector: [1, 0], metadata: {} },
            ],
        });

        expect(upserts[0].payload.embeddingModel).toBe('model-a');
        expect(upserts[0].payload.embeddingSource).toBe('ollama');
        expect(upserts[1].payload.embeddingModel).toBe('model-b');
        expect(upserts[1].payload.embeddingSource).toBe('ollama');
    });

    it('keeps the existing poinçon on a text edit that names no model, and stamps the edit model when it does', async () => {
        const upserts = [];
        mockQdrant(call => {
            if (call.path === '/collections/c-fork' && call.method === 'GET') {
                return json({ result: { config: { params: { vectors: { size: 2 }, sparse_vectors: { text_sparse: {} } } } } });
            }
            if (call.path === '/collections/c-fork/points/scroll') {
                return json({ result: { points: [{
                    payload: { hash: 1, text: 'old', type: 'chat', sourceId: 'unknown', messageIndex: 0, ...MODEL_A },
                    vector: { '': [1, 0], text_sparse: { indices: [1], values: [1] } },
                }] } });
            }
            if (call.method === 'PUT' && call.path === '/collections/c-fork/points') upserts.push(...call.body.points);
            return null;
        });
        await initializeLocal();

        const noModel = await builtinFetch(`${H}/chunks/1/text`, {
            method: 'PATCH',
            body: JSON.stringify({ backend: 'qdrant', collectionId: 'c-fork', text: 'edited', vector: [0, 1] }),
        });
        expect(noModel.ok).toBe(true);
        expect(upserts.at(-1).payload.embeddingModel).toBe('model-a');
        expect(upserts.at(-1).payload.embeddingSource).toBe('ollama');

        const withModel = await builtinFetch(`${H}/chunks/1/text`, {
            method: 'PATCH',
            body: JSON.stringify({
                backend: 'qdrant', collectionId: 'c-fork', text: 'edited again', vector: [0, 1],
                source: 'ollama', model: 'model-b',
            }),
        });
        expect(withModel.ok).toBe(true);
        expect(upserts.at(-1).payload.embeddingModel).toBe('model-b');
    });
});

describe('Standard client: the insert payload stamps each item (Lot A W2a, plugin path too)', () => {
    afterEach(() => {
        delete globalThis.fetch;
    });

    it('stamps the settings model on items without a poinçon and keeps a carried one with its vector', async () => {
        const bodies = [];
        globalThis.fetch = vi.fn(async (url, init = {}) => {
            bodies.push(JSON.parse(init.body || '{}'));
            return { ok: true, status: 200, statusText: 'OK', json: async () => ({}), text: async () => '' };
        });
        const backend = new StandardBackend();
        backend.pluginAvailable = true;
        const settings = { embedding_provider: 'ollama', embedding_ollama_model: 'model-b' };

        await backend.insertVectorItems('c-stamp', [
            { hash: 'live', text: 'live', index: 0, vector: [1, 0], metadata: {} },
            { hash: 'fork', text: 'fork', index: 1, vector: [1, 0], metadata: { ...MODEL_A } },
            { hash: 'reembed', text: 're-embed me', index: 2, metadata: { ...MODEL_A } },
        ], settings);

        const items = bodies.at(-1).items;
        expect(items[0].metadata.embeddingModel).toBe('model-b');
        expect(items[0].metadata.embeddingSource).toBe('ollama');
        expect(items[1].metadata.embeddingModel).toBe('model-a');
        expect(items[2].metadata.embeddingModel).toBe('model-b');
    });

    it('stamps the legacy Electron Hub model on inserted items and in the request', async () => {
        const bodies = [];
        globalThis.fetch = vi.fn(async (url, init = {}) => {
            bodies.push(JSON.parse(init.body || '{}'));
            return { ok: true, status: 200, statusText: 'OK', json: async () => ({}), text: async () => '' };
        });
        const backend = new StandardBackend();
        backend.pluginAvailable = true;
        const settings = { embedding_provider: 'electronhub', embedding_electronhub_model: 'hub-embed' };

        await backend.insertVectorItems('c-hub', [
            { hash: 'live', text: 'live', index: 0, vector: [1, 0], metadata: {} },
        ], settings);

        const body = bodies.at(-1);
        expect(body.source).toBe('electronhub');
        expect(body.model).toBe('hub-embed');
        expect(body.items[0].metadata).toMatchObject({ embeddingSource: 'electronhub', embeddingModel: 'hub-embed' });
    });
});

describe('Plugin Node Qdrant (qdrant.js client): cross-model results are dropped and counted (Lot A W2c)', () => {
    const SETTINGS = { embedding_provider: 'ollama', embedding_ollama_model: 'model-b', qdrant_multitenancy: false };
    const row = (hash, modelFields) => ({
        hash, text: `chunk ${hash}`, score: 0.9,
        metadata: { hash, ...modelFields },
    });

    function mockPlugin(handler) {
        globalThis.fetch = vi.fn(async (url, init = {}) => {
            const response = handler(String(url), init.body ? JSON.parse(init.body) : null);
            return {
                ok: response.status === undefined || (response.status >= 200 && response.status < 300),
                status: response.status ?? 200,
                statusText: 'OK',
                json: async () => response.body,
                text: async () => JSON.stringify(response.body),
            };
        });
    }

    afterEach(() => {
        delete globalThis.fetch;
    });

    it('drops another model\'s dense results, keeps model-less ones, and counts the drop', async () => {
        mockPlugin(url => {
            if (url.endsWith('/chunks/collection-metadata')) return { body: { payload: null } };
            if (url.endsWith('/chunks/query')) {
                return { body: { results: [row(1, MODEL_A), row(2, MODEL_B), row(3, {})], timings: {} } };
            }
            return { body: {} };
        });

        const data = await new QdrantBackend().queryCollection('c', 'a query', 10, SETTINGS, [1, 0]);

        expect(data.hashes).toEqual([2, 3]);
        expect(data.embeddingModelMismatches).toBe(1);
    });

    it('drops another model\'s hits on the hybrid path too', async () => {
        mockPlugin(url => {
            if (url.endsWith('/chunks/collection-metadata')) return { body: { payload: null } };
            if (url.endsWith('/chunks/query')) {
                return { body: { results: [row(2, MODEL_B)], timings: {} } };
            }
            if (url.endsWith('/chunks/hybrid-query')) {
                return { body: { results: [row(1, MODEL_A), row(2, MODEL_B)], timings: {} } };
            }
            return { body: {} };
        });

        const data = await new QdrantBackend().hybridQuery('c', 'a query', 10, SETTINGS, {}, [1, 0]);

        expect(data.hashes).toEqual([2]);
        expect(data.embeddingModelMismatches).toBe(1);
    });

    it('drops another model\'s hits on the rerank path too', async () => {
        mockPlugin(url => {
            if (url.endsWith('/chunks/collection-metadata')) return { body: { payload: null } };
            if (url.endsWith('/chunks/hybrid-query-rerank')) {
                return { body: { results: [row(1, MODEL_A), row(3, {})], timings: {} } };
            }
            return { body: {} };
        });

        const data = await new QdrantBackend().hybridQueryWithRerank('c', 'a query', 10, SETTINGS, {}, {}, [1, 0]);

        expect(data.hashes).toEqual([3]);
        expect(data.metadata.map(m => m.hash)).toEqual([3]);
        expect(data.embeddingModelMismatches).toBe(1);
    });

    it('drops another model\'s hits per collection on the multi-collection query', async () => {
        mockPlugin(url => {
            if (url.endsWith('/chunks/query')) {
                return { body: { results: [row(1, MODEL_A), row(2, MODEL_B)], timings: {} } };
            }
            return { body: {} };
        });

        const data = await new QdrantBackend().queryMultipleCollections(['c1', 'c2'], 'a query', 10, 0, SETTINGS, [1, 0]);

        expect(data.c1.hashes).toEqual([2]);
        expect(data.c1.embeddingModelMismatches).toBe(1);
        expect(data.c2.hashes).toEqual([2]);
        expect(data.c2.embeddingModelMismatches).toBe(1);
    });

    it('drops another model\'s hits when the current embedding is the legacy Electron Hub provider', async () => {
        mockPlugin(url => {
            if (url.endsWith('/chunks/collection-metadata')) return { body: { payload: null } };
            if (url.endsWith('/chunks/query')) {
                return { body: { results: [row(1, { embeddingSource: 'electronhub', embeddingModel: 'hub-old' }), row(2, { embeddingSource: 'electronhub', embeddingModel: 'hub-embed' })], timings: {} } };
            }
            return { body: {} };
        });
        const settings = { embedding_provider: 'electronhub', embedding_electronhub_model: 'hub-embed', qdrant_multitenancy: false };

        const data = await new QdrantBackend().queryCollection('c', 'a query', 10, settings, [1, 0]);

        expect(data.hashes).toEqual([2]);
        expect(data.embeddingModelMismatches).toBe(1);
    });
});
