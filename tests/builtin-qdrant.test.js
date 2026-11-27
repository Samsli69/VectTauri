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

import { builtinFetch, isBuiltinRoute } from '../src/features/vector-backend/builtin-similharity.js';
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
    delete globalThis.SillyTavern;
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
describe('builtin Qdrant change numbers and LoreBase routes', () => {
    /** Minimal Qdrant REST fake: stores points and answers scroll/facet/count by payload. */
    function statefulQdrant() {
        const calls = [];
        const stores = new Map();
        const storeOf = name => {
            if (!stores.has(name)) stores.set(name, { points: new Map() });
            return stores.get(name);
        };
        const valueOf = point => point?.payload ?? {};
        const matchesClause = (clause, point) => {
            const payload = valueOf(point);
            if (clause.must) return clause.must.every(part => matchesClause(part, point));
            if (clause.should) return clause.should.some(part => matchesClause(part, point));
            if (clause.has_id) return clause.has_id.some(id => String(id) === String(point.id));
            if (clause.is_empty) return payload[clause.key] === undefined || payload[clause.key] === null;
            if (clause.match) {
                const expected = clause.match.value ?? clause.match.any;
                if (expected === undefined) return true;
                return (Array.isArray(expected) ? expected : [expected]).some(value => payload[clause.key] === value);
            }
            if (clause.range) {
                const actual = Number(payload[clause.key]);
                const { gt, gte, lt, lte } = clause.range;
                if (gt !== undefined && !(actual > gt)) return false;
                if (gte !== undefined && !(actual >= gte)) return false;
                if (lt !== undefined && !(actual < lt)) return false;
                if (lte !== undefined && !(actual <= lte)) return false;
                return true;
            }
            return true;
        };
        const matches = (filter, point) => {
            if (!filter) return true;
            if (filter.must && !filter.must.every(clause => matchesClause(clause, point))) return false;
            if (filter.must_not && filter.must_not.some(clause => matchesClause(clause, point))) return false;
            if (filter.should?.length && !filter.should.some(clause => matchesClause(clause, point))) return false;
            return true;
        };
        const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;

        globalThis.fetch = vi.fn(async (url, init = {}) => {
            const parsed = new URL(String(url));
            const call = {
                url: String(url),
                path: parsed.pathname,
                method: String(init.method || 'GET').toUpperCase(),
                body: init.body ? JSON.parse(init.body) : null,
            };
            calls.push(call);
            if (call.path === '/') return json({ version: '1.15.0' });
            if (call.path === '/collections' && call.method === 'GET') {
                return json({ result: { collections: [...stores.keys()].map(name => ({ name })) } });
            }
            const match = call.path.match(/^\/collections\/([^/]+)(\/.*)?$/);
            if (!match) return json({ result: {} });
            const name = decodeURIComponent(match[1]);
            const suffix = match[2] || '';
            if (!suffix && call.method === 'GET') {
                if (!stores.has(name)) return json({ status: { error: 'not found' } }, 404);
                return json({ result: { config: { params: { vectors: { size: 2 } } }, points_count: storeOf(name).points.size } });
            }
            if (!suffix && call.method === 'PUT') {
                storeOf(name);
                return json({ result: true });
            }
            if (!suffix && call.method === 'DELETE') {
                stores.delete(name);
                return json({ result: true });
            }
            const info = storeOf(name);
            if (suffix === '/index') return json({ result: true });
            if (suffix === '/points' && call.method === 'PUT') {
                for (const point of call.body.points) info.points.set(String(point.id), point);
                return json({ result: {} });
            }
            if (suffix === '/points' && call.method === 'POST') {
                return json({ result: (call.body.ids ?? []).map(id => info.points.get(String(id))).filter(Boolean) });
            }
            if (suffix === '/points/count' && call.method === 'POST') {
                const count = [...info.points.values()].filter(point => matches(call.body.filter, point)).length;
                return json({ result: { count } });
            }
            if (suffix === '/points/delete' && call.method === 'POST') {
                if (call.body.points) {
                    for (const id of call.body.points) info.points.delete(String(id));
                } else {
                    for (const [id, point] of [...info.points]) {
                        if (matches(call.body.filter, point)) info.points.delete(id);
                    }
                }
                return json({ result: {} });
            }
            if (suffix === '/points/payload' && call.method === 'POST') {
                const ids = call.body.points
                    ?? [...info.points.values()].filter(point => matches(call.body.filter, point)).map(point => point.id);
                for (const id of ids) {
                    const point = info.points.get(String(id));
                    if (point) point.payload = { ...point.payload, ...call.body.payload };
                }
                return json({ result: {} });
            }
            if (suffix === '/points/scroll' && call.method === 'POST') {
                let points = [...info.points.values()].filter(point => matches(call.body.filter, point));
                if (call.body.order_by) {
                    const direction = call.body.order_by.direction === 'desc' ? -1 : 1;
                    points.sort((a, b) => direction * (
                        number(valueOf(a)[call.body.order_by.key]) - number(valueOf(b)[call.body.order_by.key])
                    ));
                }
                const start = call.body.offset === undefined
                    ? 0
                    : Math.max(0, points.findIndex(point => String(point.id) === String(call.body.offset)) + 1);
                const page = points.slice(start, start + (call.body.limit || 10));
                const next = start + page.length < points.length ? page.at(-1)?.id : null;
                return json({ result: { points: page, next_page_offset: next ?? null } });
            }
            if (suffix === '/facet' && call.method === 'POST') {
                const counts = new Map();
                for (const point of info.points.values()) {
                    if (!matches(call.body.filter, point)) continue;
                    const raw = valueOf(point)[call.body.key];
                    if (raw === undefined) continue;
                    const key = Array.isArray(raw) ? raw.map(String).join(',') : String(raw);
                    counts.set(key, (counts.get(key) ?? 0) + 1);
                }
                return json({ result: { hits: [...counts].map(([hitValue, count]) => ({ value: hitValue, count })) } });
            }
            return json({ result: {} });
        });
        return {
            calls,
            stores,
            seed(collectionId, points) {
                const info = storeOf(collectionId);
                for (const point of points) info.points.set(String(point.id), point);
            },
        };
    }

    it('numbers writes, journals removals and empties, and reads full and paginated changes', async () => {
        const { calls } = statefulQdrant();
        await initializeLocal();

        const inserted = await post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'c', source: 'custom', model: 'm',
            items: [
                { hash: 7, text: 'one', index: 0, vector: [1, 0], metadata: { event_id: 'e1' } },
                { hash: 8, text: 'two', index: 1, vector: [0, 1], metadata: { event_id: 'e2' } },
            ],
        });
        expect(inserted.ok).toBe(true);
        const upsert = calls.filter(call => call.path === '/collections/c/points' && call.method === 'PUT').at(-1);
        expect(upsert.body.points.map(point => point.payload.change_number)).toEqual([1, 2]);

        const deleted = await post(`${H}/chunks/delete`, { backend: 'qdrant', collectionId: 'c', hashes: [7] });
        expect(deleted.ok).toBe(true);
        const recordWrites = calls.filter(call => call.path === '/collections/vecttauri_changes/points' && call.method === 'PUT');
        expect(recordWrites).toHaveLength(1);
        expect(recordWrites[0].body.points[0].vector).toEqual({});
        expect(recordWrites[0].body.points[0].payload).toMatchObject({
            collection: 'c', kind: 'removed', change_number: 3, hash: 7, event_id: 'e1',
        });

        const full = await post(`${H}/chunks/changes`, { backend: 'qdrant', collectionId: 'c' });
        const fullData = await full.json();
        expect(fullData).toMatchObject({ success: true, supported: true, collectionId: 'c', cursor: 3, hasMore: false, emptied: false });
        expect(fullData.points.map(point => point.hash)).toEqual([8]);
        expect(fullData.removed).toEqual([]);

        const page = await post(`${H}/chunks/changes`, { backend: 'qdrant', collectionId: 'c', after: 0, limit: 1 });
        const pageData = await page.json();
        expect(pageData).toMatchObject({ supported: true, cursor: 2, hasMore: true });
        expect(pageData.points.map(point => point.hash)).toEqual([8]);

        const next = await post(`${H}/chunks/changes`, { backend: 'qdrant', collectionId: 'c', after: 2, limit: 10 });
        const nextData = await next.json();
        expect(nextData.points).toEqual([]);
        expect(nextData.removed).toEqual([{ hash: 7, event_id: 'e1', change_number: 3 }]);
        expect(nextData).toMatchObject({ cursor: 3, hasMore: false, emptied: false });

        const purged = await post(`${H}/chunks/purge`, { backend: 'qdrant', collectionId: 'c' });
        expect(purged.ok).toBe(true);
        const emptiedRecord = calls.filter(call => call.path === '/collections/vecttauri_changes/points' && call.method === 'PUT').at(-1);
        expect(emptiedRecord.body.points.at(-1).payload).toMatchObject({ collection: 'c', kind: 'emptied', change_number: 4 });

        const afterPurge = await post(`${H}/chunks/changes`, { backend: 'qdrant', collectionId: 'c', after: 3 });
        const afterData = await afterPurge.json();
        expect(afterData.points).toEqual([]);
        expect(afterData.removed).toEqual([]);
        expect(afterData).toMatchObject({ emptied: true, cursor: 4, hasMore: false });
    });

    it('validates change pages and hides the internal collections from discovery', async () => {
        const { calls } = statefulQdrant();
        await initializeLocal();

        const badAfter = await post(`${H}/chunks/changes`, { backend: 'qdrant', collectionId: 'c', after: 1.5 });
        expect(badAfter.status).toBe(400);
        const badLimit = await post(`${H}/chunks/changes`, { backend: 'qdrant', collectionId: 'c', limit: 0 });
        expect(badLimit.status).toBe(400);

        const collections = await builtinFetch(`${H}/collections`, { method: 'GET' });
        const data = await collections.json();
        expect(data.collections.map(collection => collection.id)).toEqual([]);
        expect(calls.some(call => call.body?.collectionId === 'vecttauri_changes')).toBe(false);
    });

    it('answers supported:false for a standard backend without contacting Qdrant', async () => {
        const calls = mockQdrant();
        const response = await post(`${H}/chunks/changes`, { backend: 'vectra', collectionId: 'c' });
        expect(response.ok).toBe(true);
        expect(await response.json()).toMatchObject({ success: true, supported: false, collectionId: 'c' });
        expect((await response.json()).reason).toMatch(/Qdrant only/);
        expect(calls).toHaveLength(0);
    });

    it('writes, reads and deletes LoreBase keys with deterministic IDs and per-user isolation', async () => {
        const { calls } = statefulQdrant();
        await initializeLocal();

        const body = { user: 'Alice', book: 'Book', entries: [{ uid: 1, keys: ['joy'], title: 'Title' }, { uid: 2, keys: [] }] };
        const written = await post(`${H}/lorebase/keys/write`, body);
        expect(written.ok).toBe(true);
        expect((await written.json()).written).toBe(2);
        const writes = calls.filter(call => call.path === '/collections/vecttauri_lorebase_keys/points' && call.method === 'PUT');
        expect(writes).toHaveLength(1);
        const points = writes[0].body.points;
        expect(points.every(point => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(point.id))).toBe(true);
        expect(points[0].vector).toEqual({});
        expect(points[0].payload).toMatchObject({ user: 'Alice', book: 'Book', uid: '1', keys: ['joy'], title: 'Title' });

        await post(`${H}/lorebase/keys/write`, body);
        const rewritten = calls.filter(call => call.path === '/collections/vecttauri_lorebase_keys/points' && call.method === 'PUT').at(-1);
        expect(rewritten.body.points.map(point => point.id)).toEqual(points.map(point => point.id));

        await post(`${H}/lorebase/keys/write`, {
            user: 'Bob', book: 'Book', entries: [{ uid: 1, keys: ['bob'] }],
        });
        const read = await post(`${H}/lorebase/keys/read`, { user: 'Alice', books: ['Book', 'Other'] });
        expect(await read.json()).toMatchObject({
            books: { Book: { 1: ['joy'], 2: [] }, Other: {} },
            titles: { Book: { 1: 'Title' }, Other: {} },
        });
        const bobRead = await post(`${H}/lorebase/keys/read`, { user: 'Bob', books: ['Book'] });
        expect((await bobRead.json()).books).toEqual({ Book: { 1: ['bob'] } });

        const deleted = await post(`${H}/lorebase/keys/delete`, { user: 'Alice', books: ['Book'], uids: [1] });
        expect((await deleted.json()).deleted).toBe(1);
        const aliceAfter = await post(`${H}/lorebase/keys/read`, { user: 'Alice', books: ['Book'] });
        expect((await aliceAfter.json()).books).toEqual({ Book: { 2: [] } });
        const bobAfter = await post(`${H}/lorebase/keys/read`, { user: 'Bob', books: ['Book'] });
        expect((await bobAfter.json()).books).toEqual({ Book: { 1: ['bob'] } });
    });

    it('lists the requesting user\'s LoreBase keys and vector tenants, with the handle from the host context', async () => {
        const { seed } = statefulQdrant();
        await initializeLocal();
        const user = 'Alice Smith';
        const segment = 'alice-smith';
        await post(`${H}/lorebase/keys/write`, {
            user, book: 'Book', entries: [{ uid: 1, keys: ['k'] }],
        });
        const account = `vf_lorebase_${segment}`;
        const tenant = `vf_lorebase_qdrant_${segment}_Book_x`;
        const otherTenant = `vf_lorebase_qdrant_${segment}_Other_y`;
        seed(account, [{ id: 1, payload: {
            content_type: tenant, lorebookName: 'Book', embeddingSource: 'custom', embeddingModel: 'm',
        } }]);
        seed('vecttauri_main', [
            { id: 2, payload: { content_type: otherTenant, lorebookName: 'Other' } },
            { id: 3, payload: { content_type: 'vf_lorebase_qdrant_bob_z', lorebookName: 'Bob' } },
        ]);
        globalThis.SillyTavern = { getContext: () => ({ name1: user }) };

        const response = await post(`${H}/lorebase/books`, {});
        expect(response.ok).toBe(true);
        const data = await response.json();
        expect(data.keys).toEqual([{ book: 'Book', entryCount: 1 }]);
        expect(data.vectors).toEqual(expect.arrayContaining([
            { collection: account, tenant, book: 'Book', pointCount: 1, embeddingSource: 'custom', embeddingModel: 'm' },
            { collection: 'vecttauri_main', tenant: otherTenant, book: 'Other', pointCount: 1, embeddingSource: 'unknown', embeddingModel: '' },
        ]));
        expect(data.vectors.some(vector => vector.tenant.includes('bob'))).toBe(false);
    });
});

describe('builtin Qdrant metadata change numbers', () => {
    it('gives a metadata patch the next number from the collection counter', async () => {
        const calls = mockQdrant(call => {
            if (call.path === '/collections/c/points/scroll') return json({ result: { points: [], next_page_offset: null } });
            if (call.path === '/collections' && call.method === 'GET') return json({ result: { collections: [{ name: 'c' }] } });
            if (call.path === '/collections/c' && call.method === 'GET') {
                return json({ result: { config: { params: { vectors: { size: 2 } } } } });
            }
            return null;
        });
        await initializeLocal();
        const inserted = await post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'c', source: 'custom', model: 'm',
            items: [{ hash: 7, text: 'one', vector: [1, 0] }],
        });
        expect(inserted.ok).toBe(true);

        const patched = await builtinFetch(`${H}/chunks/7/metadata`, {
            method: 'PATCH',
            body: JSON.stringify({ backend: 'qdrant', collectionId: 'c', metadata: { importance: 9 } }),
        });
        expect(patched.ok).toBe(true);
        const payloadCall = calls.filter(call => call.path === '/collections/c/points/payload' && call.method === 'POST').at(-1);
        expect(payloadCall.body.payload).toMatchObject({ importance: 9, change_number: 2 });
    });
});
