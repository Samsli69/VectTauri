import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../../script.js', () => ({
    getRequestHeaders: vi.fn(() => ({ 'Content-Type': 'application/json' })),
}));
vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: {} },
}));
vi.mock('../../../../secrets.js', () => ({
    findSecret: vi.fn(async () => null),
    secret_state: {},
}));
vi.mock('../../../../utils.js', () => ({
    getStringHash: (str) => String(str).split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1000003, 7),
}));

import { builtinFetch, isBuiltinRoute } from '../utils/builtin-similharity.js';
import { resetBuiltinStoreProbe } from '../utils/builtin-store.js';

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

function mockQdrant(handler = null) {
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init = {}) => {
        const parsed = new URL(String(url));
        const call = {
            url: String(url),
            path: parsed.pathname,
            search: parsed.search,
            method: String(init.method || 'GET').toUpperCase(),
            headers: init.headers || {},
            body: init.body ? JSON.parse(init.body) : null,
        };
        calls.push(call);
        const custom = handler?.(call);
        if (custom) return custom;
        if (call.path === '/') return json({ version: '1.15.0' });
        if (call.path === '/collections' && call.method === 'GET') {
            return json({ result: { collections: [] } });
        }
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

beforeEach(() => {
    vi.clearAllMocks();
    resetBuiltinStoreProbe();
});

afterEach(() => {
    delete globalThis.fetch;
});

describe('builtin Qdrant REST transport', () => {
    it('recognizes the Qdrant management and hybrid routes', () => {
        for (const path of [
            `${H}/backend/init/qdrant`,
            `${H}/backend/health/qdrant`,
            `${H}/qdrant/key-status`,
            `${H}/chunks/hybrid-query`,
            `${H}/chunks/hybrid-query-rerank`,
        ]) {
            expect(isBuiltinRoute(path)).toBe(true);
        }
    });

    it('initializes and health-checks a real local Qdrant instead of returning the synthetic 404', async () => {
        const calls = mockQdrant();

        await initializeLocal();
        const health = await builtinFetch(`${H}/backend/health/qdrant`, { method: 'GET' });
        const data = await health.json();

        expect(health.ok).toBe(true);
        expect(data.healthy).toBe(true);
        expect(calls[0].url).toBe('http://127.0.0.1:6333/collections');
        expect(calls[0].headers['api-key']).toBeUndefined();
        expect(calls.every(call => call.url.startsWith('http://127.0.0.1:6333'))).toBe(true);
    });

    it('upserts dense + sparse points, returns real cosine scores and lists the stored chunk', async () => {
        const calls = mockQdrant(call => {
            if (call.path === '/collections/c/points' && call.method === 'POST') return json({ result: [] });
            if (call.path === '/collections/c' && call.method === 'GET') {
                return json({ result: { config: { params: { vectors: { size: 2 }, sparse_vectors: { text_sparse: {} } } } } });
            }
            if (call.path === '/collections/c/points/search') {
                return json({ result: [{ score: 0.875, payload: { hash: 7, text: 'memory', messageIndex: 3 } }] });
            }
            if (call.path === '/collections/c/points/scroll') {
                return json({ result: { points: [{ payload: { hash: 7, text: 'memory', messageIndex: 3 }, vector: [1, 0] }], next_page_offset: null } });
            }
            return null;
        });
        await initializeLocal();

        const inserted = await post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'c', source: 'custom', model: 'm',
            nativeSparse: true, cjkTokenizerMode: 'intl',
            items: [{
                hash: 7, text: 'memory', index: 3, vector: [1, 0],
                sparseVector: { indices: [42], values: [1] }, metadata: { importance: 8 },
            }],
        });
        expect(inserted.ok).toBe(true);

        const pointUpserts = calls.filter(call => call.path === '/collections/c/points' && call.method === 'PUT');
        const dataUpsert = pointUpserts.at(-1).body.points[0];
        expect(dataUpsert.vector).toEqual({ '': [1, 0], text_sparse: { indices: [42], values: [1] } });
        expect(dataUpsert.payload.embeddingSource).toBe('custom');
        expect(dataUpsert.payload.messageIndex).toBe(3);

        const queried = await post(`${H}/chunks/query`, {
            backend: 'qdrant', collectionId: 'c', queryVector: [1, 0], topK: 5, threshold: 0.5,
            filter: { must: [{ key: 'content_type', match: { value: 'tenant-a' } }] },
        });
        const queryData = await queried.json();
        expect(queryData.results[0].score).toBe(0.875);
        expect(queryData.results[0].metadata.messageIndex).toBe(3);
        const search = calls.find(call => call.path === '/collections/c/points/search');
        expect(search.body.filter.must).toContainEqual({ key: 'content_type', match: { value: 'tenant-a' } });
        expect(search.body.filter.must_not).toContainEqual({ key: 'type', match: { value: '_vecttauri_meta' } });

        const listed = await post(`${H}/chunks/list`, {
            backend: 'qdrant', collectionId: 'c', offset: 0, limit: 10, includeVectors: true,
        });
        const listData = await listed.json();
        expect(listData.total).toBe(1);
        expect(listData.items[0]).toMatchObject({ hash: 7, text: 'memory', index: 3, vector: [1, 0] });
    });

    it('bounds deletes and purges to the logical tenant in vecttauri_main', async () => {
        const calls = mockQdrant();
        await initializeLocal();

        const deleted = await post(`${H}/chunks/delete`, {
            backend: 'qdrant', collectionId: 'vecttauri_main', hashes: [7],
            filter: { must: [{ key: 'content_type', match: { value: 'chat-a' } }] },
        });
        expect(deleted.ok).toBe(true);
        const deleteCall = calls.find(call => call.path === '/collections/vecttauri_main/points/delete');
        expect(deleteCall.body.points).toBeUndefined();
        expect(deleteCall.body.filter.must).toEqual(expect.arrayContaining([
            { key: 'content_type', match: { value: 'chat-a' } },
            { key: 'hash', match: { any: [7] } },
        ]));

        const purged = await post(`${H}/chunks/purge`, {
            backend: 'qdrant', collectionId: 'vecttauri_main', filters: { sourceId: 'chat-a' },
        });
        expect(purged.ok).toBe(true);
        const purgeCall = calls.filter(call => call.path === '/collections/vecttauri_main/points/delete').at(-1);
        expect(purgeCall.body.filter.must).toEqual([
            { key: 'content_type', match: { value: 'chat-a' } },
        ]);
    });

    it('issues native RRF and formula-rerank queries with the VectFox wire contract', async () => {
        const calls = mockQdrant(call => {
            if (call.path === '/collections/c/points/query') {
                return json({ result: { points: [{ score: 0.25, payload: { hash: 7, text: 'memory' } }] } });
            }
            return null;
        });
        await initializeLocal();

        const hybrid = await post(`${H}/chunks/hybrid-query`, {
            backend: 'qdrant', collectionId: 'c', queryVector: [1, 0],
            sparseQueryVector: { indices: [42], values: [1] }, topK: 2,
            hybridOptions: { prefetchLimit: 4 }, filters: { content_type: 'chat-a' },
        });
        expect(hybrid.ok).toBe(true);
        const hybridCall = calls.find(call => call.path === '/collections/c/points/query');
        expect(hybridCall.body.prefetch[0].query).toEqual([1, 0]);
        expect(hybridCall.body.prefetch[0].using).toBeUndefined();
        expect(hybridCall.body.prefetch[1]).toMatchObject({ using: 'text_sparse', limit: 4 });
        expect(hybridCall.body.query).toEqual({ fusion: 'rrf' });
        expect((await hybrid.json()).results[0]).toMatchObject({ hash: 7, fusionMethod: 'rrf', nativeSparse: true });

        const reranked = await post(`${H}/chunks/hybrid-query-rerank`, {
            backend: 'qdrant', collectionId: 'c', queryVector: [1, 0],
            sparseQueryVector: { indices: [42], values: [1] }, topK: 2,
            rerankParams: {
                weights: { cosine: 0.4, importance: 0.2, persist: 0.2, recency: 0.2 },
                chatLength: 100, halfLife: 40, minImportance: 3, visibleThreshold: 90,
            },
        });
        expect(reranked.ok).toBe(true);
        const rerankCall = calls.filter(call => call.path === '/collections/c/points/query').at(-1);
        expect(rerankCall.body.query.formula.sum).toHaveLength(4);
        expect(rerankCall.body.filter.must).toContainEqual({ key: 'importance', range: { gte: 3 } });
        expect((await reranked.json()).results[0]).toMatchObject({ formulaScore: 0.25, rerankApplied: true });
    });

    it('re-embeds supplied text and preserves named sparse vectors when editing a chunk', async () => {
        const calls = mockQdrant(call => {
            if (call.path === '/collections' && call.method === 'GET') {
                return json({ result: { collections: [{ name: 'c' }] } });
            }
            if (call.path === '/collections/c' && call.method === 'GET') {
                return json({ result: { config: { params: { vectors: { size: 2 }, sparse_vectors: { text_sparse: {} } } } } });
            }
            if (call.path === '/collections/c/points/scroll') {
                return json({ result: { points: [{
                    payload: { hash: 1, text: 'old', type: 'chat', sourceId: 'unknown', messageIndex: 4 },
                    vector: { '': [1, 0], text_sparse: { indices: [1], values: [1] } },
                }] } });
            }
            return null;
        });
        await initializeLocal();

        const response = await builtinFetch(`${H}/chunks/1/text`, {
            method: 'PATCH',
            body: JSON.stringify({ backend: 'qdrant', collectionId: 'c', text: 'new text', vector: [0, 1] }),
        });
        const data = await response.json();
        expect(data.error).toBeUndefined();
        expect(response.ok).toBe(true);
        expect(data.oldHash).toBe(1);
        expect(data.newHash).not.toBe(1);

        const upsert = calls.filter(call => call.path === '/collections/c/points' && call.method === 'PUT').at(-1);
        expect(upsert.body.points[0].payload.text).toBe('new text');
        expect(upsert.body.points[0].vector['']).toEqual([0, 1]);
        expect(upsert.body.points[0].vector.text_sparse.indices.length).toBeGreaterThan(0);
        expect(calls.some(call => call.path === '/collections/c/points/delete' && call.body.points?.[0] === 1)).toBe(true);
    });

    it('rejects missing dense vectors honestly instead of storing them in Vectra', async () => {
        const calls = mockQdrant();
        await initializeLocal();
        const before = calls.length;

        const response = await post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'c', source: 'transformers',
            items: [{ hash: 7, text: 'no vector' }],
        });

        expect(response.status).toBe(501);
        expect((await response.json()).error).toMatch(/client-side embedding provider/i);
        expect(calls.length).toBe(before);
        expect(calls.some(call => call.path.startsWith('/api/vector/'))).toBe(false);
    });
});
