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
vi.mock('../../../../textgen-settings.js', () => ({ textgen_types: {}, textgenerationwebui_settings: {} }));
vi.mock('../../../../utils.js', () => ({
    getStringHash: (str) => String(str).split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1000003, 7),
}));

import { builtinFetch } from '../src/features/vector-backend/builtin-similharity.js';
import { resetBuiltinStoreProbe } from '../src/features/vector-backend/builtin-store.js';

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
});
