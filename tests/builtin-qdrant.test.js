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
let mockUserHandle = null;
vi.mock('../src/sillytavern/user.js', () => ({
    getCurrentUserHandle: () => mockUserHandle,
}));
vi.mock('../../../../utils.js', () => ({
    getStringHash: (str) => String(str).split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1000003, 7),
}));
// The update path's ensure gate (tokenizer-lock) sits at this unit boundary;
// tests flip it to simulate a loader that fails or a slow one that loaded.
const ensureHost = vi.hoisted(() => ({ ensureTokenizerModeLoaded: vi.fn(async () => true) }));
const invalidateHost = vi.hoisted(() => ({ invalidateCollectionMetadata: vi.fn() }));
vi.mock('../src/features/vector-backend/tokenizer-lock.js', () => ({
    ensureTokenizerModeLoaded: ensureHost.ensureTokenizerModeLoaded,
    invalidateCollectionMetadata: invalidateHost.invalidateCollectionMetadata,
}));

import { builtinFetch, isBuiltinRoute } from '../src/features/vector-backend/builtin-similharity.js';
import { handleBuiltinQdrant } from '../src/features/vector-backend/builtin-qdrant.js';
import { ensureTokenizerModeLoaded, invalidateCollectionMetadata } from '../src/features/vector-backend/tokenizer-lock.js';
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
    mockUserHandle = null;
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

    it('sends a supplied Cloud key as the api-key header on every Qdrant request', async () => {
        const CLOUD_KEY = 'qd-cloud-key-0123456789abcdef';
        const calls = mockQdrant();

        const response = await post(`${H}/backend/init/qdrant`, {
            url: 'https://cluster.cloud.qdrant.io', host: null, port: null, apiKey: CLOUD_KEY,
        });

        expect(response.ok).toBe(true);
        expect(calls.length).toBeGreaterThan(0);
        expect(calls.every(call => call.url.startsWith('https://cluster.cloud.qdrant.io'))).toBe(true);
        for (const call of calls) expect(call.headers['api-key']).toBe(CLOUD_KEY);
    });

    it('forbids the native fetch it falls back on to follow a redirect, so the key reaches no other host', async () => {
        const CLOUD_KEY = 'qd-cloud-key-0123456789abcdef';
        // What the WebView's fetch throws for a refused redirect, and for a host it may not reach: one cannot be told from the other.
        globalThis.fetch = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
        const nativeFetch = vi.fn(async () => json({ result: {} }, 302));
        const hadWindow = globalThis.window;
        globalThis.window = { ...(hadWindow ?? {}), __TAURI__: { http: { fetch: nativeFetch } } };
        try {
            const response = await post(`${H}/backend/init/qdrant`, {
                url: 'https://cluster.cloud.qdrant.io', host: null, port: null, apiKey: CLOUD_KEY,
            });

            expect(nativeFetch).toHaveBeenCalled();
            for (const [, init] of nativeFetch.mock.calls) expect(init.maxRedirections).toBe(0);
            // The redirect it was answered is a failure, not a place to go.
            expect(response.ok).toBe(false);
        } finally {
            if (hadWindow === undefined) delete globalThis.window; else globalThis.window = hadWindow;
        }
    });

    it('sends an external Qdrant request through the host /proxy/<URL> route when the WebView fetch refuses it', async () => {
        const CLOUD_KEY = 'qd-cloud-key-0123456789abcdef';
        const proxyCalls = [];
        globalThis.fetch = vi.fn(async (url, init = {}) => {
            const requested = String(url);
            if (!requested.startsWith('/proxy/')) throw new TypeError('Failed to fetch');
            const call = {
                url: requested,
                method: String(init.method || 'GET').toUpperCase(),
                headers: init.headers || {},
                redirect: init.redirect,
            };
            proxyCalls.push(call);
            const target = new URL(decodeURIComponent(requested.slice('/proxy/'.length)));
            if (target.pathname === '/collections' && call.method === 'GET') return json({ result: { collections: [] } });
            if (target.pathname === '/') return json({ version: '1.7.0' });
            if (call.method === 'GET' && target.pathname.startsWith('/collections/')) return json({ result: { payload_schema: {} } });
            return json({ result: true });
        });
        const hadWindow = globalThis.window;
        globalThis.window = { ...(hadWindow ?? {}), location: { origin: 'http://tauri.localhost' }, __TAURITAVERN__: { abiVersion: 2 } };
        try {
            const response = await post(`${H}/backend/init/qdrant`, {
                url: 'https://cluster.cloud.qdrant.io', host: null, port: null, apiKey: CLOUD_KEY,
            });

            expect(response.ok).toBe(true);
            // A write whose Qdrant route carries a query string stays one encoded /proxy/<URL> path.
            const inserted = await post(`${H}/chunks/insert`, {
                backend: 'qdrant', collectionId: 'c', source: 'custom', model: 'm',
                items: [{ hash: 7, text: 'memory', index: 0, vector: [1, 0] }],
            });
            expect(inserted.ok).toBe(true);
            expect(proxyCalls.length).toBeGreaterThan(0);
            // One encoded /proxy/<URL> path: the target's query string stays inside the target, not in the route.
            expect(proxyCalls.every(call => !call.url.includes('?'))).toBe(true);
            expect(proxyCalls.some(call => call.url === `/proxy/${encodeURIComponent('https://cluster.cloud.qdrant.io/collections')}`)).toBe(true);
            expect(proxyCalls.some(call => call.url.includes('collections%2Fc%2Fpoints%3Fwait%3Dtrue'))).toBe(true);
            for (const call of proxyCalls) {
                expect(call.redirect).toBe('error');
                expect(call.headers['api-key']).toBe(CLOUD_KEY);
                expect(decodeURIComponent(call.url.slice('/proxy/'.length)).startsWith('https://cluster.cloud.qdrant.io')).toBe(true);
            }
        } finally {
            if (hadWindow === undefined) delete globalThis.window; else globalThis.window = hadWindow;
        }
    });

    it('forbids the host proxy fallback to follow a redirect, so the key reaches no other host', async () => {
        const CLOUD_KEY = 'qd-cloud-key-0123456789abcdef';
        const proxyCalls = [];
        globalThis.fetch = vi.fn(async (url, init = {}) => {
            const requested = String(url);
            if (!requested.startsWith('/proxy/')) throw new TypeError('Failed to fetch');
            proxyCalls.push({ url: requested, redirect: init.redirect });
            return json({ result: {} }, 302);
        });
        const hadWindow = globalThis.window;
        globalThis.window = { ...(hadWindow ?? {}), location: { origin: 'http://tauri.localhost' }, __TAURITAVERN__: { abiVersion: 2 } };
        try {
            const response = await post(`${H}/backend/init/qdrant`, {
                url: 'https://cluster.cloud.qdrant.io', host: null, port: null, apiKey: CLOUD_KEY,
            });

            expect(proxyCalls).toHaveLength(1);
            expect(proxyCalls[0].url).toBe(`/proxy/${encodeURIComponent('https://cluster.cloud.qdrant.io/collections')}`);
            expect(proxyCalls[0].redirect).toBe('error');
            expect(response.ok).toBe(false);
        } finally {
            if (hadWindow === undefined) delete globalThis.window; else globalThis.window = hadWindow;
        }
    });

    it('keeps the native fetch as a fallback when the host proxy route fails, still following no redirect', async () => {
        const CLOUD_KEY = 'qd-cloud-key-0123456789abcdef';
        const proxyCalls = [];
        globalThis.fetch = vi.fn(async (url) => {
            const requested = String(url);
            if (requested.startsWith('/proxy/')) proxyCalls.push(requested);
            throw new TypeError('Failed to fetch');
        });
        const nativeFetch = vi.fn(async () => json({ result: {} }, 302));
        const hadWindow = globalThis.window;
        globalThis.window = {
            ...(hadWindow ?? {}),
            location: { origin: 'http://tauri.localhost' },
            __TAURITAVERN__: { abiVersion: 2 },
            __TAURI__: { http: { fetch: nativeFetch } },
        };
        try {
            const response = await post(`${H}/backend/init/qdrant`, {
                url: 'https://cluster.cloud.qdrant.io', host: null, port: null, apiKey: CLOUD_KEY,
            });

            expect(proxyCalls[0]).toBe(`/proxy/${encodeURIComponent('https://cluster.cloud.qdrant.io/collections')}`);
            expect(nativeFetch).toHaveBeenCalled();
            for (const [, init] of nativeFetch.mock.calls) expect(init.maxRedirections).toBe(0);
            expect(response.ok).toBe(false);
        } finally {
            if (hadWindow === undefined) delete globalThis.window; else globalThis.window = hadWindow;
        }
    });

    it('treats a host that only starts with the page origin as external, not as same-origin (VB-O3)', async () => {
        const proxyCalls = [];
        globalThis.fetch = vi.fn(async (url) => {
            const requested = String(url);
            if (!requested.startsWith('/proxy/')) throw new TypeError('Failed to fetch');
            proxyCalls.push(requested);
            const target = new URL(decodeURIComponent(requested.slice('/proxy/'.length)));
            if (target.pathname === '/collections') return json({ result: { collections: [] } });
            if (target.pathname === '/') return json({ version: '1.15.0' });
            return json({ result: { payload_schema: {} } });
        });
        const hadWindow = globalThis.window;
        globalThis.window = { ...(hadWindow ?? {}), location: { origin: 'http://127.0.0.1:3080' }, __TAURITAVERN__: { abiVersion: 2 } };
        try {
            const response = await post(`${H}/backend/init/qdrant`, {
                // Starts with the page origin as a string, but its parsed origin is attacker.tld.
                url: 'http://127.0.0.1:3080@attacker.tld', host: null, port: null, apiKey: 'qd-key',
            });

            expect(response.ok).toBe(true);
            expect(proxyCalls[0]).toBe(`/proxy/${encodeURIComponent('http://127.0.0.1:3080@attacker.tld/collections')}`);
        } finally {
            if (hadWindow === undefined) delete globalThis.window; else globalThis.window = hadWindow;
        }
    });

    it('keeps a same-origin Qdrant URL out of the host proxy (VB-O3)', async () => {
        const proxyCalls = [];
        let failHealth = false;
        globalThis.fetch = vi.fn(async (url) => {
            const requested = String(url);
            if (requested.startsWith('/proxy/')) {
                proxyCalls.push(requested);
                return json({ result: {} });
            }
            if (failHealth) throw new TypeError('Failed to fetch');
            const parsed = new URL(requested);
            if (parsed.pathname === '/collections') return json({ result: { collections: [] } });
            if (parsed.pathname === '/') return json({ version: '1.15.0' });
            if (parsed.pathname.startsWith('/collections/')) return json({ result: { payload_schema: {} } });
            return json({ result: true });
        });
        const hadWindow = globalThis.window;
        globalThis.window = { ...(hadWindow ?? {}), location: { origin: 'http://127.0.0.1:3080' }, __TAURITAVERN__: { abiVersion: 2 } };
        try {
            const initialized = await post(`${H}/backend/init/qdrant`, { host: '127.0.0.1', port: 3080, url: null, apiKey: null });
            expect(initialized.ok).toBe(true);
            failHealth = true;
            const health = await builtinFetch(`${H}/backend/health/qdrant`, { method: 'GET' });
            expect((await health.json()).healthy).toBe(false);
            expect(proxyCalls).toEqual([]);
        } finally {
            if (hadWindow === undefined) delete globalThis.window; else globalThis.window = hadWindow;
        }
    });

    it('refuses Cloud without a key and names the Qdrant key box on the Core page', async () => {
        const response = await post(`${H}/backend/init/qdrant`, {
            url: 'https://cluster.cloud.qdrant.io', host: null, port: null, apiKey: null,
        });

        expect(response.status).toBe(403);
        const data = await response.json();
        expect(data.error).toMatch(/Qdrant key box on the Core page/);
        expect(data.error).not.toMatch(/host-side credential bridge|native backend/i);
    });

    it('never puts a Cloud key in the error text of a refused request', async () => {
        const CLOUD_KEY = 'qd-cloud-key-fedcba9876543210';
        globalThis.fetch = vi.fn(async () => json({ status: { error: `Invalid api-key ${CLOUD_KEY}` } }, 401));

        const response = await post(`${H}/backend/init/qdrant`, {
            url: 'https://cluster.cloud.qdrant.io', host: null, port: null, apiKey: CLOUD_KEY,
        });
        const data = await response.json();

        expect(response.ok).toBe(false);
        expect(data.error).toMatch(/refused the API key/i);
        expect(data.error).not.toContain(CLOUD_KEY);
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

    it('refuses a sparse insert into an existing collection made before sparse vectors, with a clear message and no upsert (VB-7)', async () => {
        const calls = mockQdrant(call => {
            if (call.path === '/collections' && call.method === 'GET') {
                return json({ result: { collections: [{ name: 'old-collection' }] } });
            }
            if (call.path === '/collections/old-collection' && call.method === 'GET') {
                // A schema from before sparse vectors: dense vector only, no sparse_vectors map.
                return json({ result: { config: { params: { vectors: { size: 2 } } } } });
            }
            return null;
        });
        await initializeLocal();

        const inserted = await post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'old-collection', source: 'custom', model: 'm',
            nativeSparse: true, cjkTokenizerMode: 'intl',
            items: [{
                hash: 7, text: 'memory', index: 0, vector: [1, 0],
                sparseVector: { indices: [42], values: [1] }, metadata: {},
            }],
        });

        expect(inserted.ok).toBe(false);
        expect(inserted.status).toBe(400);
        const data = await inserted.json();
        expect(data.error).toMatch(/made before VectFox stored sparse \(BM25\) vectors/);
        expect(data.error).toMatch(/no "text_sparse" vector/);
        expect(data.error).toMatch(/Delete this collection and vectorize it again/);
        expect(calls.filter(call => call.path === '/collections/old-collection/points' && call.method === 'PUT')).toHaveLength(0);
    });

    // Fix round 1 (Lot B T7 review Critical): the sentinel must carry the mode
    // that actually cut the tokens (the encoder's effective mode on the item),
    // never the request body's settings label, and tokenizerMode stays internal.
    it('stamps the sentinel with the effective mode carried by the encoded sparse vector', async () => {
        const calls = mockQdrant(call => {
            if (call.path === '/collections/c' && call.method === 'GET') {
                return json({ result: { config: { params: { vectors: { size: 2 }, sparse_vectors: { text_sparse: {} } } } } });
            }
            return null;
        });
        await initializeLocal();

        const inserted = await post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'c', source: 'custom', model: 'm',
            nativeSparse: true, cjkTokenizerMode: 'jieba',
            items: [{
                hash: 7, text: 'memory', index: 3, vector: [1, 0],
                sparseVector: { indices: [42], values: [1], tokenizerMode: 'intl' }, metadata: { importance: 8 },
            }],
        });
        expect(inserted.ok).toBe(true);

        const sentinel = calls.filter(call => call.method === 'PUT' && call.path === '/collections/c/points')
            .map(call => call.body.points[0])
            .find(point => point.payload?.type === '_vecttauri_meta');
        expect(sentinel.payload.cjk_tokenizer_mode).toBe('intl');

        const dataUpsert = calls.filter(call => call.method === 'PUT' && call.path === '/collections/c/points')
            .map(call => call.body.points[0])
            .find(point => point.payload?.hash === 7);
        expect(Object.keys(dataUpsert.vector.text_sparse).sort()).toEqual(['indices', 'values']);
    });

    it('refuses a text update when the locked tokenizer cannot be loaded, storing nothing', async () => {
        const calls = mockQdrant(call => {
            if (call.path === '/collections/c' && call.method === 'GET') {
                return json({ result: { config: { params: { vectors: { size: 2 }, sparse_vectors: { text_sparse: {} } } } } });
            }
            if (call.path === '/collections/c/points' && call.method === 'POST' && call.body?.ids) {
                return json({ result: [{ payload: { cjk_tokenizer_mode: 'jieba_tw' } }] });
            }
            if (call.path === '/collections/c/points/scroll') {
                return json({
                    result: {
                        points: [{
                            id: '11111111-2222-4333-8444-555555555555',
                            payload: { hash: 1, text: 'old text', type: 'chat', sourceId: 's1' },
                            vector: { '': [1, 0], text_sparse: { indices: [1], values: [1] } },
                        }],
                    },
                });
            }
            return null;
        });
        await initializeLocal();
        ensureTokenizerModeLoaded.mockResolvedValueOnce(false);

        const updated = await builtinFetch(`${H}/chunks/1/text`, {
            method: 'PATCH',
            body: JSON.stringify({ backend: 'qdrant', collectionId: 'c', text: 'changed text', vector: [1, 0] }),
        });

        expect(updated.status).toBe(400);
        expect((await updated.json()).error).toMatch(/could not be loaded/);
        expect(calls.filter(call => call.method === 'PUT' && call.path === '/collections/c/points')).toHaveLength(0);
    });

    it('applies a text update under a coherent lock, with a clean sparse wire shape', async () => {
        const calls = mockQdrant(call => {
            if (call.path === '/collections/c' && call.method === 'GET') {
                return json({ result: { config: { params: { vectors: { size: 2 }, sparse_vectors: { text_sparse: {} } } } } });
            }
            if (call.path === '/collections/c/points' && call.method === 'POST' && call.body?.ids) {
                return json({ result: [{ payload: { cjk_tokenizer_mode: 'intl' } }] });
            }
            if (call.path === '/collections/c/points/scroll') {
                return json({
                    result: {
                        points: [{
                            id: '11111111-2222-4333-8444-555555555555',
                            payload: { hash: 1, text: 'old text', type: 'chat', sourceId: 's1' },
                            vector: { '': [1, 0], text_sparse: { indices: [1], values: [1] } },
                        }],
                    },
                });
            }
            return null;
        });
        await initializeLocal();

        const updated = await builtinFetch(`${H}/chunks/1/text`, {
            method: 'PATCH',
            body: JSON.stringify({ backend: 'qdrant', collectionId: 'c', text: 'brand new text', vector: [1, 0] }),
        });

        expect(updated.ok).toBe(true);
        const upsert = calls.filter(call => call.method === 'PUT' && call.path === '/collections/c/points').at(-1);
        const sparse = upsert.body.points[0].vector.text_sparse;
        expect(Object.keys(sparse).sort()).toEqual(['indices', 'values']);
        expect(sparse.indices.length).toBeGreaterThan(0);
    });

    it('embeds an insert\'s items outside the query cache, so ingestion neither fills it nor joins a request in flight', async () => {
        const calls = mockQdrant(call => (call.path === '/v1/embeddings'
            ? json({ data: call.body.input.map((_, index) => ({ index, embedding: [1, 0] })) })
            : null));
        await initializeLocal();
        const insert = hash => post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'c', source: 'vllm', model: 'm', apiUrl: 'http://embed.test:8000',
            items: [{ hash, text: 'the same text', index: 0, metadata: {} }],
        });

        expect((await insert(1)).ok).toBe(true);
        expect((await insert(2)).ok).toBe(true);

        expect(calls.filter(call => call.path === '/v1/embeddings')).toHaveLength(2);
    });

    it('stops an insert\'s embedding, and rejects as fetch does, when the browser cancels', async () => {
        const embeddingSignals = [];
        mockQdrant();
        const qdrantFetch = globalThis.fetch;
        globalThis.fetch = vi.fn((url, init = {}) => {
            if (!String(url).includes('/v1/embeddings')) return qdrantFetch(url, init);
            embeddingSignals.push(init.signal);
            return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal.reason)));
        });
        await initializeLocal();
        const controller = new AbortController();
        const insert = builtinFetch(`${H}/chunks/insert`, {
            method: 'POST',
            signal: controller.signal,
            body: JSON.stringify({
                backend: 'qdrant', collectionId: 'c', source: 'vllm', model: 'm', apiUrl: 'http://embed.test:8000',
                items: [{ hash: 1, text: 'chunk', index: 0, metadata: {} }],
            }),
        });
        await vi.waitFor(() => expect(embeddingSignals).toHaveLength(1));

        controller.abort();

        await expect(insert).rejects.toMatchObject({ name: 'AbortError' });
        expect(embeddingSignals[0]?.aborted).toBe(true);
    });

    it('ends a 429/5xx Qdrant retry wait as soon as its signal aborts, instead of waiting out the backoff (VB-O2)', async () => {
        const controller = new AbortController();
        let searchCalls = 0;
        mockQdrant(call => {
            if (call.path === '/collections/c/points/search') {
                searchCalls++;
                if (searchCalls === 1) setTimeout(() => controller.abort(), 10);
                return json({ status: { error: 'busy' } }, 503);
            }
            return null;
        });
        await initializeLocal();

        const started = Date.now();
        const result = await handleBuiltinQdrant(`${H}/chunks/query`, {
            method: 'POST',
            signal: controller.signal,
            body: JSON.stringify({ backend: 'qdrant', collectionId: 'c', queryVector: [1, 0], topK: 1 }),
        });

        expect(result.status).toBe(500);
        expect(result.body.error).toMatch(/abort/i);
        expect(searchCalls).toBe(1);
        expect(Date.now() - started).toBeLessThan(500);
    });

    it('ends a network-failure Qdrant retry wait as soon as its signal aborts, instead of waiting out the backoff (VB-O2)', async () => {
        const controller = new AbortController();
        let searchCalls = 0;
        mockQdrant();
        const qdrantFetch = globalThis.fetch;
        globalThis.fetch = vi.fn(async (url, init = {}) => {
            if (String(url).includes('/collections/c/points/search')) {
                searchCalls++;
                if (searchCalls === 1) setTimeout(() => controller.abort(), 10);
                throw new TypeError('Failed to fetch');
            }
            return qdrantFetch(url, init);
        });
        await initializeLocal();

        const started = Date.now();
        const result = await handleBuiltinQdrant(`${H}/chunks/query`, {
            method: 'POST',
            signal: controller.signal,
            body: JSON.stringify({ backend: 'qdrant', collectionId: 'c', queryVector: [1, 0], topK: 1 }),
        });

        expect(result.status).toBe(500);
        expect(result.body.error).toMatch(/abort/i);
        expect(searchCalls).toBe(1);
        expect(Date.now() - started).toBeLessThan(500);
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
        // The hash is matched in the payload alone, as Similharity does: a has_id clause would miss every point
        // stored under a UUID (LoreBase's, and a branch's copies in the shared collection).
        expect(deleteCall.body.filter.must).toEqual([
            { key: 'content_type', match: { value: 'chat-a' } },
            { key: 'hash', match: { any: [7] } },
        ]);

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
        // T1 decomposition: the client sends no RRF scale and the builtin
        // reads none, so the hybrid $score enters the formula unscaled. The
        // native ranking is NOT equivalent to the JS one at the displayed
        // weights (real measurement: median Spearman 0.719, same-pool 0.900
        // vs 0.909 at scale 3) — see builtin-qdrant.js.
        expect(rerankCall.body.query.formula.sum[0]).toEqual({ mult: [0.4, '$score'] });
        // Missing-field tolerance (01-10): a point without importance /
        // source_window_end is NOT excluded by a hard range filter (same
        // outcome as the JS path, eventbase-retrieval.js:818); present-field
        // points still face the min-importance / dedup-depth bounds.
        expect(rerankCall.body.filter.must).toContainEqual({
            should: [
                { key: 'importance', range: { gte: 3 } },
                { is_empty: { key: 'importance' } },
            ],
        });
        expect(rerankCall.body.filter.must).toContainEqual({
            should: [
                { key: 'source_window_end', range: { lt: 90 } },
                { is_empty: { key: 'source_window_end' } },
            ],
        });
        expect(rerankCall.body.filter.must).not.toContainEqual({ key: 'importance', range: { gte: 3 } });
        // Formula defaults mirror the JS scoring missing-field defaults:
        // importance ?? 5 (_jsFinalScore), windowEnd ?? 0 (_recencyBonus :76 —
        // the recency term is the only formula consumer of the default; the
        // dedup filter tolerance is the is_empty clause above, not this).
        expect(rerankCall.body.query.defaults).toEqual({ importance: 5, source_window_end: 0 });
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
        // The old copy goes by its old payload hash, never by point ID: the upsert rewrote
        // the existing point in place under its own ID, so a {points: [id]} delete would
        // kill the point just written.
        expect(calls.some(call => call.path === '/collections/c/points/delete'
            && call.body.points === undefined
            && call.body.filter.must.some(clause => clause.key === 'hash' && clause.match?.any?.[0] === 1))).toBe(true);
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
    function statefulQdrant({ version = '1.15.0' } = {}) {
        const calls = [];
        const stores = new Map();
        const control = { failPointDeletes: false };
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
            if (call.path === '/') return json({ version });
            if (call.path === '/collections' && call.method === 'GET') {
                return json({ result: { collections: [...stores.keys()].map(name => ({ name })) } });
            }
            const match = call.path.match(/^\/collections\/([^/]+)(\/.*)?$/);
            if (!match) return json({ result: {} });
            const name = decodeURIComponent(match[1]);
            const suffix = match[2] || '';
            if (!suffix && call.method === 'GET') {
                if (!stores.has(name)) return json({ status: { error: 'not found' } }, 404);
                return json({ result: { config: { params: { vectors: { size: 2 }, sparse_vectors: { text_sparse: {} } } }, points_count: storeOf(name).points.size } });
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
                if (control.failPointDeletes) return json({ status: { error: 'delete boom' } }, 400);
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
            control,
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

    it('deletes a UUID-stored point without a tenant scope, counts it truthfully, and journals it', async () => {
        const { stores, seed } = statefulQdrant();
        await initializeLocal();
        const UUID = '11111111-2222-4333-8444-555555555555';
        seed('c', [{ id: UUID, vector: [1, 0], payload: { hash: 42, text: 'fork', event_id: 'e-fork', content_type: 'tenant-a', change_number: 5 } }]);

        const deleted = await post(`${H}/chunks/delete`, { backend: 'qdrant', collectionId: 'c', hashes: [42] });
        expect(deleted.ok).toBe(true);
        expect((await deleted.json()).deleted).toBe(1);
        expect(stores.get('c').points.has(UUID)).toBe(false);
        const records = [...stores.get('vecttauri_changes').points.values()];
        expect(records.map(record => record.payload)).toEqual([
            expect.objectContaining({ collection: 'c', kind: 'removed', hash: 42, event_id: 'e-fork', change_number: 6 }),
            // The delete removed the collection's last point, so the collection is emptied too.
            expect.objectContaining({ collection: 'c', kind: 'emptied', change_number: 7 }),
        ]);
    });

    it('journals the removal of a legacy event that has no change number, and records emptied when the delete empties the collection (EB-I7)', async () => {
        const { stores, seed } = statefulQdrant();
        await initializeLocal();
        seed('old-events', [
            { id: 101, vector: [1, 0], payload: { hash: 101, text: 'legacy one', event_id: 'e-legacy-1', eventbase: true } },
            { id: 102, vector: [0, 1], payload: { hash: 102, text: 'legacy two', event_id: 'e-legacy-2', eventbase: true } },
        ]);

        // First delete leaves a point in the collection: a removed record carries the legacy event's ID.
        const first = await post(`${H}/chunks/delete`, { backend: 'qdrant', collectionId: 'old-events', hashes: [101] });
        expect(first.ok).toBe(true);
        const page = await (await post(`${H}/chunks/changes`, { backend: 'qdrant', collectionId: 'old-events', after: 0 })).json();
        expect(page.removed).toEqual([{ hash: 101, event_id: 'e-legacy-1', change_number: 1 }]);
        expect(page).toMatchObject({ emptied: false, cursor: 1 });

        // Start over deletes every event the same way: the last delete empties the collection and records it.
        const second = await post(`${H}/chunks/delete`, { backend: 'qdrant', collectionId: 'old-events', hashes: [102] });
        expect(second.ok).toBe(true);
        const emptiedPage = await (await post(`${H}/chunks/changes`, { backend: 'qdrant', collectionId: 'old-events', after: 1 })).json();
        expect(emptiedPage).toMatchObject({ emptied: true, removed: [], points: [], cursor: 3, hasMore: false });
        const records = [...stores.get('vecttauri_changes').points.values()].map(record => record.payload);
        expect(records).toEqual([
            expect.objectContaining({ collection: 'old-events', kind: 'removed', hash: 101, event_id: 'e-legacy-1', change_number: 1 }),
            expect.objectContaining({ collection: 'old-events', kind: 'removed', hash: 102, event_id: 'e-legacy-2', change_number: 2 }),
            expect.objectContaining({ collection: 'old-events', kind: 'emptied', change_number: 3 }),
        ]);
    });

    it('updates metadata of a UUID-stored point without a tenant scope, and refuses a hash no point holds', async () => {
        const { stores, seed } = statefulQdrant();
        await initializeLocal();
        const UUID = '11111111-2222-4333-8444-555555555555';
        seed('c', [{ id: UUID, vector: [1, 0], payload: { hash: 42, text: 'fork', content_type: 'tenant-a', change_number: 5 } }]);

        const patched = await builtinFetch(`${H}/chunks/42/metadata`, {
            method: 'PATCH',
            body: JSON.stringify({ backend: 'qdrant', collectionId: 'c', metadata: { importance: 9 } }),
        });
        expect(patched.ok).toBe(true);
        const point = stores.get('c').points.get(UUID);
        expect(point.payload.importance).toBe(9);
        expect(point.payload.change_number).toBe(6);

        const missing = await builtinFetch(`${H}/chunks/999/metadata`, {
            method: 'PATCH',
            body: JSON.stringify({ backend: 'qdrant', collectionId: 'c', metadata: { importance: 9 } }),
        });
        expect(missing.status).toBe(404);
    });

    it('does not reuse a deleted max change number after a restart, even for a point with no event_id', async () => {
        const { calls, stores } = statefulQdrant();
        await initializeLocal();

        await post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'c', source: 'custom', model: 'm',
            items: [
                { hash: 11, text: 'one', index: 0, vector: [1, 0], metadata: { event_id: 'e1' } },
                { hash: 12, text: 'two', index: 1, vector: [0, 1], metadata: {} },
            ],
        });
        const deleted = await post(`${H}/chunks/delete`, { backend: 'qdrant', collectionId: 'c', hashes: [12] });
        expect(deleted.ok).toBe(true);
        const records = [...stores.get('vecttauri_changes').points.values()];
        expect(records.map(record => record.payload)).toEqual([
            expect.objectContaining({ collection: 'c', kind: 'removed', hash: 12, change_number: 3 }),
        ]);

        await initializeLocal();
        const inserted = await post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'c', source: 'custom', model: 'm',
            items: [{ hash: 13, text: 'three', index: 2, vector: [1, 1], metadata: {} }],
        });
        expect(inserted.ok).toBe(true);
        const upsert = calls.filter(call => call.path === '/collections/c/points' && call.method === 'PUT').at(-1);
        expect(upsert.body.points[0].payload.change_number).toBe(4);
    });

    it('journals no removal when the Qdrant delete itself fails', async () => {
        const { stores, seed, control } = statefulQdrant();
        await initializeLocal();
        seed('c', [{ id: 8, vector: [1, 0], payload: { hash: 8, text: 'one', event_id: 'e1', change_number: 1 } }]);
        control.failPointDeletes = true;

        const deleted = await post(`${H}/chunks/delete`, { backend: 'qdrant', collectionId: 'c', hashes: [8] });
        expect(deleted.ok).toBe(false);
        expect(stores.get('c').points.has('8')).toBe(true);
        expect(stores.get('vecttauri_changes')?.points.size ?? 0).toBe(0);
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

    /** The ID a version before the plain-JS SHA-256 gave Alice's entry 1 in Book where the page had no crypto.subtle. */
    const LEGACY_ID = '62747abe-4b68-af51-cdd3-27ac552eb277';
    const legacyPoint = () => ({ id: LEGACY_ID, vector: {}, payload: { user: 'Alice', book: 'Book', uid: '1', keys: ['old'], written_at: '2026-01-01T00:00:00.000Z' } });

    it('drops the key point an earlier plain-http version stored under its old ID when the entry is written again', async () => {
        const { stores, seed } = statefulQdrant();
        await initializeLocal();
        seed('vecttauri_lorebase_keys', [legacyPoint()]);

        expect((await post(`${H}/lorebase/keys/write`, { user: 'Alice', book: 'Book', entries: [{ uid: 1, keys: ['new'] }] })).ok).toBe(true);

        expect(stores.get('vecttauri_lorebase_keys').points.has(LEGACY_ID)).toBe(false);
        const read = await post(`${H}/lorebase/keys/read`, { user: 'Alice', books: ['Book'] });
        expect((await read.json()).books).toEqual({ Book: { 1: ['new'] } });
    });

    it("deletes an entry's key point stored under its old plain-http ID", async () => {
        const { seed } = statefulQdrant();
        await initializeLocal();
        seed('vecttauri_lorebase_keys', [legacyPoint()]);

        const deleted = await post(`${H}/lorebase/keys/delete`, { user: 'Alice', books: ['Book'], uids: [1] });

        expect((await deleted.json()).deleted).toBe(1);
        const read = await post(`${H}/lorebase/keys/read`, { user: 'Alice', books: ['Book'] });
        expect((await read.json()).books).toEqual({ Book: {} });
    });
    it('keeps one tokenizer sentinel per tenant of a shared collection, so another tenant may use another mode (SENTINEL-MULTITENANT)', async () => {
        const { stores } = statefulQdrant({ version: '1.7.0' });
        await initializeLocal();
        const insert = (tenant, hash, mode) => post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'vecttauri_main', source: 'custom', model: 'm',
            nativeSparse: true, cjkTokenizerMode: mode,
            items: [{
                hash, text: `memory ${hash}`, index: 0, vector: [1, 0],
                sparseVector: { indices: [42], values: [1], tokenizerMode: mode },
                metadata: { content_type: tenant },
            }],
        });

        expect((await insert('tenant-a', 1, 'intl')).ok).toBe(true);
        expect((await insert('tenant-b', 2, 'jieba')).ok).toBe(true);
        // Each tenant's own mode still refuses the other tokenizer.
        const aAgain = await insert('tenant-a', 3, 'jieba');
        expect(aAgain.status).toBe(400);
        expect((await aAgain.json()).error).toMatch(/Tokenizer mode mismatch: collection "vecttauri_main" uses "intl", not "jieba"/);
        const bAgain = await insert('tenant-b', 4, 'intl');
        expect(bAgain.status).toBe(400);
        expect((await bAgain.json()).error).toMatch(/uses "jieba", not "intl"/);

        const sentinels = [...stores.get('vecttauri_main').points.values()]
            .filter(point => point.payload?.type === '_vecttauri_meta');
        expect(sentinels).toHaveLength(2);
        expect(sentinels.map(point => point.payload.cjk_tokenizer_mode).sort()).toEqual(['intl', 'jieba']);
        expect(sentinels.every(point => point.id !== '00000000-0000-0000-0000-0000feedf00d')).toBe(true);
    });

    it('keeps the legacy shared sentinel lock for existing tenants while a new tenant may pick another mode (SENTINEL-MULTITENANT)', async () => {
        const LEGACY = '00000000-0000-0000-0000-0000feedf00d';
        const { stores, seed } = statefulQdrant({ version: '1.7.0' });
        await initializeLocal();
        seed('vecttauri_main', [
            { id: LEGACY, vector: { '': [0, 0], text_sparse: { indices: [], values: [] } }, payload: { type: '_vecttauri_meta', _vecttauri_sentinel: true, cjk_tokenizer_mode: 'intl' } },
            { id: 7, vector: { '': [1, 0], text_sparse: { indices: [42], values: [1] } }, payload: { hash: 7, text: 'old memory', type: 'chat', sourceId: 'unknown', content_type: 'tenant-a' } },
        ]);
        const insert = (tenant, hash, mode) => post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'vecttauri_main', source: 'custom', model: 'm',
            nativeSparse: true, cjkTokenizerMode: mode,
            items: [{
                hash, text: `memory ${hash}`, index: 0, vector: [1, 0],
                sparseVector: { indices: [42], values: [1], tokenizerMode: mode },
                metadata: { content_type: tenant },
            }],
        });

        // tenant-a already has points made under the legacy intl lock: another mode is still refused.
        const refused = await insert('tenant-a', 8, 'jieba');
        expect(refused.status).toBe(400);
        expect((await refused.json()).error).toMatch(/uses "intl", not "jieba"/);
        // A new tenant has no point cut under the legacy mode: it may use its own.
        expect((await insert('tenant-b', 9, 'jieba')).ok).toBe(true);
        expect((await insert('tenant-a', 10, 'intl')).ok).toBe(true);
        const sentinels = [...stores.get('vecttauri_main').points.values()]
            .filter(point => point.payload?.type === '_vecttauri_meta' && point.id !== LEGACY);
        expect(sentinels.map(point => point.payload.cjk_tokenizer_mode).sort()).toEqual(['intl', 'jieba']);
    });

    it('drops a purged tenant sentinel, so re-vectorizing that tenant may use another tokenizer (SENTINEL-MULTITENANT)', async () => {
        const { stores } = statefulQdrant({ version: '1.7.0' });
        await initializeLocal();
        const insert = mode => post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'vecttauri_main', source: 'custom', model: 'm',
            nativeSparse: true, cjkTokenizerMode: mode,
            items: [{
                hash: 7, text: 'memory', index: 0, vector: [1, 0],
                sparseVector: { indices: [42], values: [1], tokenizerMode: mode },
                metadata: { content_type: 'tenant-a' },
            }],
        });
        expect((await insert('intl')).ok).toBe(true);
        expect([...stores.get('vecttauri_main').points.values()]
            .filter(point => point.payload?.type === '_vecttauri_meta')).toHaveLength(1);

        const purged = await post(`${H}/chunks/purge`, {
            backend: 'qdrant', collectionId: 'vecttauri_main', filters: { content_type: 'tenant-a' },
        });
        expect(purged.ok).toBe(true);
        expect([...stores.get('vecttauri_main').points.values()]
            .filter(point => point.payload?.type === '_vecttauri_meta')).toHaveLength(0);

        expect((await insert('jieba')).ok).toBe(true);
        expect(invalidateCollectionMetadata).toHaveBeenCalledWith('vecttauri_main', 'tenant-a');
    });

    it('drops the tenant sentinel when a delete empties the tenant (Start over) and invalidates its cached lock (VEC-02)', async () => {
        const { stores } = statefulQdrant();
        await initializeLocal();
        const insert = mode => post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'vecttauri_main', source: 'custom', model: 'm',
            nativeSparse: true, cjkTokenizerMode: mode,
            items: [{
                hash: 7, text: 'memory', index: 0, vector: [1, 0],
                sparseVector: { indices: [42], values: [1], tokenizerMode: mode },
                metadata: { content_type: 'tenant-a' },
            }],
        });
        expect((await insert('intl')).ok).toBe(true);
        expect([...stores.get('vecttauri_main').points.values()]
            .filter(point => point.payload?.type === '_vecttauri_meta')).toHaveLength(1);
        // Writing the sentinel documents the new lock.
        expect(invalidateCollectionMetadata).toHaveBeenCalledWith('vecttauri_main', 'tenant-a');

        invalidateCollectionMetadata.mockClear();
        const deleted = await post(`${H}/chunks/delete`, {
            backend: 'qdrant', collectionId: 'vecttauri_main',
            filters: { content_type: 'tenant-a' }, hashes: [7],
        });
        expect(deleted.ok).toBe(true);
        expect([...stores.get('vecttauri_main').points.values()]
            .filter(point => point.payload?.type === '_vecttauri_meta')).toHaveLength(0);
        expect(invalidateCollectionMetadata).toHaveBeenCalledWith('vecttauri_main', 'tenant-a');

        // Re-vectorizing the emptied tenant stamps its new sentinel and invalidates the cached lock again.
        invalidateCollectionMetadata.mockClear();
        expect((await insert('jieba')).ok).toBe(true);
        expect(invalidateCollectionMetadata).toHaveBeenCalledWith('vecttauri_main', 'tenant-a');
    });

    it('answers a shared collection\'s tokenizer lock per tenant and reads its own tenant lock on a text update (SENTINEL-MULTITENANT)', async () => {
        const { calls } = statefulQdrant({ version: '1.7.0' });
        await initializeLocal();
        const insert = (tenant, hash, mode) => post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'vecttauri_main', source: 'custom', model: 'm',
            nativeSparse: true, cjkTokenizerMode: mode,
            items: [{
                hash, text: `memory ${hash}`, index: 0, vector: [1, 0],
                sparseVector: { indices: [42], values: [1], tokenizerMode: mode },
                metadata: { content_type: tenant },
            }],
        });
        expect((await insert('tenant-a', 7, 'intl')).ok).toBe(true);
        expect((await insert('tenant-b', 8, 'jieba')).ok).toBe(true);

        const metadata = async body => (await post(`${H}/chunks/collection-metadata`, body)).json();
        expect((await metadata({ backend: 'qdrant', collectionId: 'vecttauri_main', filters: { content_type: 'tenant-a' } })).payload.cjk_tokenizer_mode).toBe('intl');
        expect((await metadata({ backend: 'qdrant', collectionId: 'vecttauri_main', filters: { content_type: 'tenant-b' } })).payload.cjk_tokenizer_mode).toBe('jieba');
        expect((await metadata({ backend: 'qdrant', collectionId: 'vecttauri_main', filters: { content_type_any: ['tenant-a', 'tenant-b'] } })).payload.cjk_tokenizer_modes.sort()).toEqual(['intl', 'jieba']);
        expect((await metadata({ backend: 'qdrant', collectionId: 'vecttauri_main' })).payload).toBeNull();

        // Updating tenant-a's text reads tenant-a's sentinel (intl), never tenant-b's jieba lock.
        const updated = await builtinFetch(`${H}/chunks/7/text`, {
            method: 'PATCH',
            body: JSON.stringify({
                backend: 'qdrant', collectionId: 'vecttauri_main', text: 'changed text',
                vector: [0, 1], filters: { content_type: 'tenant-a' },
            }),
        });
        expect(updated.ok).toBe(true);
        expect(ensureTokenizerModeLoaded).toHaveBeenLastCalledWith('intl');
        const readIds = calls.filter(call => call.path === '/collections/vecttauri_main/points' && call.method === 'POST').at(-1).body.ids;
        expect(readIds).toHaveLength(2);
        expect(readIds).toContain('00000000-0000-0000-0000-0000feedf00d');
        expect(readIds.some(id => id !== '00000000-0000-0000-0000-0000feedf00d')).toBe(true);
    });

    it('still refuses another tokenizer in a collection that holds one logical collection (SENTINEL-MULTITENANT)', async () => {
        const { stores } = statefulQdrant({ version: '1.7.0' });
        await initializeLocal();
        const insert = mode => post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'c', source: 'custom', model: 'm',
            nativeSparse: true, cjkTokenizerMode: mode,
            items: [{
                hash: 7, text: 'memory', index: 0, vector: [1, 0],
                sparseVector: { indices: [42], values: [1], tokenizerMode: mode },
                metadata: {},
            }],
        });
        expect((await insert('intl')).ok).toBe(true);
        const refused = await insert('jieba');
        expect(refused.status).toBe(400);
        expect((await refused.json()).error).toMatch(/Tokenizer mode mismatch: collection "c" uses "intl", not "jieba"/);
        const sentinels = [...stores.get('c').points.values()]
            .filter(point => point.payload?.type === '_vecttauri_meta');
        expect(sentinels).toHaveLength(1);
        expect(sentinels[0].id).toBe('00000000-0000-0000-0000-0000feedf00d');
    });
});

describe('builtin Qdrant metadata change numbers', () => {
    it('gives a metadata patch the next number from the collection counter', async () => {
        const calls = mockQdrant(call => {
            if (call.path === '/collections/c/points/scroll') {
                // The metadata patch first resolves its point by payload hash; the counter
                // seeding scrolls (order_by, no hash clause) see an empty collection.
                const isHashLookup = (call.body?.filter?.must ?? []).some(clause => clause.key === 'hash');
                return json({ result: { points: isHashLookup ? [{ id: 7, payload: { hash: 7 } }] : [], next_page_offset: null } });
            }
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

describe('builtin Qdrant Similharity-Plugin-Dev parity (gaps 1-10)', () => {
    it('supports content_type_any on hybrid routes and validates non-empty string[]', async () => {
        const calls = mockQdrant(call => {
            if (call.path === '/collections/vecttauri_main/points/query') {
                return json({ result: { points: [{ score: 0.5, payload: { hash: 1, text: 'hit' } }] } });
            }
            return null;
        });
        await initializeLocal();

        const res = await post(`${H}/chunks/hybrid-query`, {
            backend: 'qdrant',
            collectionId: 'vecttauri_main',
            queryVector: [1, 0],
            sparseQueryVector: { indices: [1], values: [1] },
            filters: { content_type_any: ['book-a', 'book-b'] },
        });
        expect(res.ok).toBe(true);
        const queryCall = calls.find(c => c.path === '/collections/vecttauri_main/points/query');
        expect(queryCall.body.prefetch[0].filter.must).toContainEqual({
            key: 'content_type',
            match: { any: ['book-a', 'book-b'] },
        });

        const badEmpty = await post(`${H}/chunks/hybrid-query`, {
            backend: 'qdrant',
            collectionId: 'vecttauri_main',
            queryVector: [1, 0],
            sparseQueryVector: { indices: [1], values: [1] },
            filters: { content_type_any: [] },
        });
        expect(badEmpty.status).toBe(400);

        const badType = await post(`${H}/chunks/hybrid-query-rerank`, {
            backend: 'qdrant',
            collectionId: 'vecttauri_main',
            queryVector: [1, 0],
            sparseQueryVector: { indices: [1], values: [1] },
            rerankParams: { weights: { cosine: 0.4, importance: 0.2, persist: 0.2, recency: 0.2 } },
            filters: { content_type_any: ['ok', 42] },
        });
        expect(badType.status).toBe(400);
    });

    it('accepts client-supplied UUID/integer item.id, rejects invalid id, and preserves content_type on updateText', async () => {
        const uuid = '11111111-2222-4333-8444-555555555555';
        const calls = mockQdrant(call => {
            if (call.path === '/collections' && call.method === 'GET') {
                return json({ result: { collections: [{ name: 'vecttauri_main' }] } });
            }
            if (call.path === '/collections/vecttauri_main' && call.method === 'GET') {
                return json({ result: { config: { params: { vectors: { size: 2 } } } } });
            }
            if (call.path === '/collections/vecttauri_main/points/scroll') {
                return json({
                    result: {
                        points: [{
                            id: uuid,
                            payload: { hash: 1, text: 'old', type: 'chat', sourceId: 's1', content_type: 'tenant-1' },
                            vector: [1, 0],
                        }],
                    },
                });
            }
            return null;
        });
        await initializeLocal();

        const badId = await post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'vecttauri_main', source: 'custom',
            items: [{ id: 'not-a-uuid', hash: 1, text: 'x', vector: [1, 0] }],
        });
        expect(badId.status).toBe(400);

        const ins = await post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'vecttauri_main', source: 'custom',
            items: [{ id: uuid, hash: 1, text: 'x', vector: [1, 0], metadata: { content_type: 'tenant-1' } }],
        });
        expect(ins.ok).toBe(true);
        const upsert = calls.filter(c => c.path === '/collections/vecttauri_main/points' && c.method === 'PUT').at(-1);
        expect(upsert.body.points[0].id).toBe(uuid);
        expect(upsert.body.points[0].payload.hash).toBe(1);
        expect(calls.some(c => c.path === '/collections/vecttauri_main/index' && c.body?.field_name === 'content_type')).toBe(true);

        const updated = await builtinFetch(`${H}/chunks/1/text`, {
            method: 'PATCH',
            body: JSON.stringify({
                backend: 'qdrant',
                collectionId: 'vecttauri_main',
                text: 'new text',
                vector: [0, 1],
                filters: { content_type: 'tenant-1' },
            }),
        });
        expect(updated.ok).toBe(true);
        const reUpsert = calls.filter(c => c.path === '/collections/vecttauri_main/points' && c.method === 'PUT').at(-1);
        expect(reUpsert.body.points[0].id).toBe(uuid);
        expect(reUpsert.body.points[0].payload.content_type).toBe('tenant-1');
        const deleteCall = calls.filter(c => c.path === '/collections/vecttauri_main/points/delete').at(-1);
        expect(deleteCall.body.filter.must).toEqual(expect.arrayContaining([
            { key: 'content_type', match: { value: 'tenant-1' } },
            { key: 'hash', match: { any: [1] } },
        ]));
    });

    it('discovers Qdrant tenants via /facet, uses countPoints + 1-point sample, and handles truncation/errors', async () => {
        mockQdrant(call => {
            if (call.path === '/collections' && call.method === 'GET') {
                return json({ result: { collections: [{ name: 'vecttauri_main' }, { name: 'solo_col' }] } });
            }
            if (call.path === '/collections/vecttauri_main/facet') {
                return json({ result: { hits: [{ value: 'tenant_a', count: 5 }, { value: 'tenant_empty', count: 0 }] } });
            }
            if (call.path === '/collections/vecttauri_main/points/scroll') {
                return json({ result: { points: [{ payload: { embeddingSource: 'custom', embeddingModel: 'm-a' } }] } });
            }
            if (call.path === '/collections/solo_col/points/scroll') {
                return json({ result: { points: [{ payload: { embeddingSource: 'ollama', embeddingModel: 'm-solo' } }] } });
            }
            if (call.path === '/collections/solo_col/points/count') {
                return json({ result: { count: 12 } });
            }
            return null;
        });
        await initializeLocal();

        const res = await builtinFetch(`${H}/collections`, { method: 'GET' });
        const data = await res.json();
        expect(data.qdrantScanned).toBe(true);
        expect(data.qdrantTenantsScanned).toBe(true);
        expect(data.collections).toEqual(expect.arrayContaining([
            expect.objectContaining({
                id: 'tenant_a', backend: 'qdrant', chunkCount: 5, sharedCollection: 'vecttauri_main',
                source: 'custom', model: 'm-a', models: [{ name: 'm-a', path: 'm-a', chunkCount: 5 }],
            }),
            expect.objectContaining({
                id: 'solo_col', backend: 'qdrant', chunkCount: 12,
                source: 'ollama', model: 'm-solo', models: [{ name: 'm-solo', path: 'm-solo', chunkCount: 12 }],
            }),
        ]));
        expect(data.collections.some(c => c.id === 'tenant_empty')).toBe(false);

        // Facet >= 10000 sets qdrantTenantsScanned=false and falls back to whole vecttauri_main
        mockQdrant(call => {
            if (call.path === '/collections' && call.method === 'GET') {
                return json({ result: { collections: [{ name: 'vecttauri_main' }] } });
            }
            if (call.path === '/collections/vecttauri_main/facet') {
                return json({
                    result: { hits: Array.from({ length: 10000 }, (_, i) => ({ value: `t-${i}`, count: 1 })) },
                });
            }
            if (call.path === '/collections/vecttauri_main/points/count') {
                return json({ result: { count: 10000 } });
            }
            return null;
        });
        await initializeLocal();
        const truncated = await (await builtinFetch(`${H}/collections`, { method: 'GET' })).json();
        expect(truncated.qdrantScanned).toBe(true);
        expect(truncated.qdrantTenantsScanned).toBe(false);
        expect(truncated.collections.map(c => c.id)).toEqual(['vecttauri_main']);
    });

    it('enforces tenant-safety on purge/delete and rejects internal collections on chunk routes', async () => {
        const calls = mockQdrant(call => {
            if (call.path === '/collections' && call.method === 'GET') {
                return json({ result: { collections: [{ name: 'vecttauri_main' }] } });
            }
            if (call.path === '/collections/vecttauri_main' && call.method === 'GET') {
                return json({ result: { config: { params: { vectors: { size: 2 } } }, payload_schema: {} } });
            }
            return null;
        });
        await initializeLocal();

        const badPurge = await post(`${H}/chunks/purge`, {
            backend: 'qdrant', collectionId: 'vecttauri_main', filters: { minImportance: 10 },
        });
        expect(badPurge.status).toBe(400);
        expect((await badPurge.json()).error).toMatch(/needs a tenant/i);

        // Delete with a non-tenant filter still resolves by payload hash (plus that filter),
        // never by point ID alone: a point stored under a UUID would survive a {points: [hash]}
        // selector while the route reported it deleted.
        const del = await post(`${H}/chunks/delete`, {
            backend: 'qdrant', collectionId: 'vecttauri_main', hashes: [7], filters: { minImportance: 10 },
        });
        expect(del.ok).toBe(true);
        const delCall = calls.filter(c => c.path === '/collections/vecttauri_main/points/delete').at(-1);
        expect(delCall.body.points).toBeUndefined();
        expect(delCall.body.filter.must).toEqual(expect.arrayContaining([
            { key: 'hash', match: { any: [7] } },
            { key: 'importance', range: { gte: 10 } },
        ]));

        for (const internal of ['vecttauri_changes', 'vecttauri_lorebase_keys']) {
            expect((await post(`${H}/chunks/insert`, {
                backend: 'qdrant', collectionId: internal, items: [{ hash: 1, text: 'a', vector: [1, 0] }],
            })).status).toBe(400);
            expect((await post(`${H}/chunks/list`, { backend: 'qdrant', collectionId: internal })).status).toBe(400);
            expect((await post(`${H}/chunks/purge`, { backend: 'qdrant', collectionId: internal })).status).toBe(400);
        }
    });

    it('diffs payload_schema on startup backfill and auto-heals missing should_persist index on rerank', async () => {
        let rerankAttempts = 0;
        const calls = mockQdrant(call => {
            if (call.path === '/collections' && call.method === 'GET') {
                return json({ result: { collections: [{ name: 'vecttauri_main' }] } });
            }
            if (call.path === '/collections/vecttauri_main' && call.method === 'GET') {
                // Report content_type WITHOUT is_tenant:true so only non-matching / missing indexes are rebuilt
                return json({
                    result: {
                        config: { params: { vectors: { size: 2 } } },
                        payload_schema: {
                            content_type: { data_type: 'keyword' },
                            hash: { data_type: 'integer' },
                        },
                    },
                });
            }
            if (call.path === '/collections/vecttauri_main/points/query') {
                rerankAttempts++;
                if (rerankAttempts === 1) {
                    return json({ status: { error: 'Index required but not found for "should_persist"' } }, 400);
                }
                return json({ result: { points: [{ score: 0.9, payload: { hash: 5, text: 'healed' } }] } });
            }
            return null;
        });
        await initializeLocal();

        const indexPuts = calls.filter(c => c.path === '/collections/vecttauri_main/index' && c.method === 'PUT');
        // hash matched {data_type:'integer'}, so it was skipped; content_type lacked is_tenant:true so it WAS rebuilt
        expect(indexPuts.some(c => c.body.field_name === 'hash')).toBe(false);
        expect(indexPuts.some(c => c.body.field_name === 'content_type')).toBe(true);

        const rerank = await post(`${H}/chunks/hybrid-query-rerank`, {
            backend: 'qdrant',
            collectionId: 'vecttauri_main',
            queryVector: [1, 0],
            sparseQueryVector: { indices: [1], values: [1] },
            rerankParams: { weights: { cosine: 0.4, importance: 0.2, persist: 0.2, recency: 0.2 } },
        });
        expect(rerank.ok).toBe(true);
        expect(rerankAttempts).toBe(2);
        const healPut = calls.filter(c => c.path === '/collections/vecttauri_main/index' && c.body?.field_name === 'should_persist');
        expect(healPut.length).toBeGreaterThanOrEqual(1);
    });

    it('serializes writes and lets later delete overtake slow in-flight insert', async () => {
        let resolveEmbed;
        const calls = mockQdrant(call => {
            if (call.path === '/collections' && call.method === 'GET') {
                return json({ result: { collections: [{ name: 'c' }] } });
            }
            if (call.path === '/collections/c' && call.method === 'GET') {
                return json({ result: { config: { params: { vectors: { size: 2 } } }, payload_schema: {} } });
            }
            return null;
        });
        await initializeLocal();
        const prevFetch = globalThis.fetch;
        globalThis.fetch = vi.fn(async (url, init = {}) => {
            if (String(url).includes('/v1/embeddings')) {
                await new Promise(resolve => { resolveEmbed = resolve; });
                return json({ data: [{ index: 0, embedding: [1, 0] }] });
            }
            return prevFetch(url, init);
        });

        const slowInsert = post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'c', source: 'llamacpp', apiUrl: 'http://127.0.0.1:8080',
            items: [{ hash: 77, text: 'slow', index: 0 }],
        });
        await vi.waitFor(() => expect(resolveEmbed).toBeTypeOf('function'));

        const del = await post(`${H}/chunks/delete`, { backend: 'qdrant', collectionId: 'c', hashes: [77] });
        expect(del.ok).toBe(true);

        resolveEmbed();
        expect((await slowInsert).ok).toBe(true);
        expect(calls.some(c => c.path === '/collections/c/points' && c.method === 'PUT')).toBe(false);
    });

    it('uses getCurrentUserHandle() for lorebase and throws on bookTenantsIn facet errors or limit', async () => {
        mockUserHandle = 'handle_user';
        globalThis.SillyTavern = { getContext: () => ({ name1: 'Persona Display Name' }) };
        mockQdrant(call => {
            if (call.path === '/collections' && call.method === 'GET') {
                return json({ result: { collections: [{ name: 'vf_lorebase_handle-user' }] } });
            }
            if (call.path === '/collections/vf_lorebase_handle-user/facet') {
                return json({ status: { error: 'facet unsupported' } }, 404);
            }
            return null;
        });
        await initializeLocal();
        const failed = await post(`${H}/lorebase/books`, {});
        expect(failed.ok).toBe(false);
        expect(failed.status).toBe(404);

        // >= 10000 limit guard in keyCountsByBook
        mockQdrant(call => {
            if (call.path === '/collections/vecttauri_lorebase_keys/facet') {
                return json({
                    result: { hits: Array.from({ length: 10000 }, (_, i) => ({ value: `b-${i}`, count: 1 })) },
                });
            }
            return null;
        });
        await initializeLocal();
        const tooManyBooks = await post(`${H}/lorebase/books`, {});
        expect(tooManyBooks.status).toBe(500);
        expect((await tooManyBooks.json()).error).toMatch(/10000/);
    });

    it('embeds searchText in hybridQuery when queryVector is absent, validates headers, exposes cause, and returns KEY_SAVED_MARK', async () => {
        mockQdrant(call => {
            if (call.path === '/collections/c/points/query') {
                return json({ result: { points: [{ score: 0.4, payload: { hash: 9, text: 'match' } }] } });
            }
            return null;
        });
        await initializeLocal();

        const prevFetch = globalThis.fetch;
        globalThis.fetch = vi.fn(async (url, init = {}) => {
            if (String(url).includes('/v1/embeddings')) {
                return json({ data: [{ index: 0, embedding: [1, 0] }] });
            }
            return prevFetch(url, init);
        });

        const hybrid = await post(`${H}/chunks/hybrid-query`, {
            backend: 'qdrant',
            collectionId: 'c',
            source: 'llamacpp',
            apiUrl: 'http://127.0.0.1:8080',
            searchText: 'dragon',
            sparseQueryVector: { indices: [1], values: [1] },
        });
        expect(hybrid.ok).toBe(true);
        const hybridData = await hybrid.json();
        expect(hybridData.timings.embedMs).toBeTypeOf('number');
        expect(hybridData.results[0].hash).toBe(9);

        // KEY_SAVED_MARK
        const { secret_state } = await import('../../../../secrets.js');
        secret_state.api_key_qdrant = [{ label: 'key' }];
        const statusSet = await (await builtinFetch(`${H}/qdrant/key-status`, { method: 'GET' })).json();
        expect(statusSet).toMatchObject({ set: true, masked: '********' });
        delete secret_state.api_key_qdrant;

        // assertSendableHeaders rejects newline in api-key without quoting it
        const badHeader = await post(`${H}/backend/init/qdrant`, {
            url: 'https://qdrant.example', apiKey: 'bad\nkey',
        });
        expect(badHeader.status).toBe(500);
        const badHeaderData = await badHeader.json();
        expect(badHeaderData.error).toMatch(/line break or another control character/i);
        expect(badHeaderData.error).not.toContain('bad\nkey');

        // 401 redacts masked key material via serverFailureText
        globalThis.fetch = vi.fn(async () => json({ status: { error: 'Invalid api-key sk-abc***xyz' } }, 401));
        const refused = await post(`${H}/backend/init/qdrant`, { url: 'https://qdrant.example', apiKey: 'secret' });
        const refusedData = await refused.json();
        expect(refusedData.error).toMatch(/refused the API key/i);
        expect(refusedData.error).not.toContain('sk-abc');

        // error.cause + code preserved on network failure
        globalThis.fetch = vi.fn(async () => {
            const cause = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:6333'), { code: 'ECONNREFUSED' });
            throw Object.assign(new TypeError('fetch failed'), { cause });
        });
        const netErr = await post(`${H}/backend/init/qdrant`, { host: '127.0.0.1', port: 6333 });
        const netErrData = await netErr.json();
        expect(netErrData.error).toContain('ECONNREFUSED');
    });
});

describe('builtin Qdrant failures and own collections (Similharity 4.0.3 and 4.0.5)', () => {
    it("makes LoreBase's keys collection again, empty, when a write finds it deleted, and sends the write once more", async () => {
        let isDeleted = false;
        let keyWrites = 0;
        const calls = mockQdrant(call => {
            if (call.path === '/collections/vecttauri_lorebase_keys' && call.method === 'GET' && isDeleted) {
                return json({ status: { error: 'Not found: Collection `vecttauri_lorebase_keys` doesn\'t exist!' } }, 404);
            }
            if (call.path === '/collections/vecttauri_lorebase_keys' && call.method === 'PUT') {
                isDeleted = false;
                return json({ result: true });
            }
            if (call.path === '/collections/vecttauri_lorebase_keys/points' && call.method === 'PUT') {
                keyWrites += 1;
                if (keyWrites === 2) {
                    isDeleted = true;
                    return json({ status: { error: 'Not found: Collection `vecttauri_lorebase_keys` doesn\'t exist!' } }, 404);
                }
            }
            return null;
        });
        await initializeLocal();
        const body = { user: 'Alice', book: 'Book', entries: [{ uid: 1, keys: ['harbor'] }] };

        expect((await post(`${H}/lorebase/keys/write`, body)).ok).toBe(true);
        // Deleted in Qdrant meanwhile: the next write makes it again and is sent once more.
        expect((await post(`${H}/lorebase/keys/write`, body)).ok).toBe(true);

        expect(keyWrites).toBe(3);
        const made = calls.filter(call => call.path === '/collections/vecttauri_lorebase_keys' && call.method === 'PUT');
        expect(made).toHaveLength(1);
    });

    it('tells discovery why Qdrant could not be scanned instead of reading it as holding no collection', async () => {
        let isFailing = false;
        mockQdrant(call => {
            if (isFailing && call.path === '/collections' && call.method === 'GET') {
                return json({ status: { error: 'Service internal error: Failed to decompress LZ4 value: OffsetZero' } }, 400);
            }
            return null;
        });
        await initializeLocal();
        isFailing = true;

        const response = await builtinFetch(`${H}/collections`, { method: 'GET' });
        const data = await response.json();

        expect(data.success).toBe(true);
        expect(data.qdrantScanned).toBe(false);
        expect(data.qdrantError).toBe('Qdrant GET /collections failed: 400 Service internal error: Failed to decompress LZ4 value: OffsetZero');
        const { noticeQdrantFailure } = await import('../src/features/vector-backend/qdrant-failure.js');
        expect(noticeQdrantFailure(data.qdrantError)).toMatchObject({ kind: 'damaged-storage' });
    });

    it("hands a failed route's reply to the Qdrant failure toast in a shape it reads", async () => {
        const { noticeQdrantFailure } = await import('../src/features/vector-backend/qdrant-failure.js');
        vi.stubGlobal('toastr', { error: vi.fn() });
        mockQdrant(call => {
            if (call.path === '/collections' && call.method === 'GET') {
                return json({ result: { collections: [{ name: 'vf_damaged' }] } });
            }
            if (call.path === '/collections/vf_damaged/points/scroll') {
                return json({ status: { error: 'Service internal error: Failed to decompress LZ4 value: OffsetZero' } }, 400);
            }
            return null;
        });
        await initializeLocal();

        const response = await post(`${H}/chunks/list`, { collectionId: 'vf_damaged', backend: 'qdrant' });

        expect(response.ok).toBe(false);
        expect(noticeQdrantFailure(await response.text())).toMatchObject({ kind: 'damaged-storage', collection: 'vf_damaged' });
        vi.unstubAllGlobals();
    });

    it('words a request Qdrant never answers as "no answer from Qdrant at <URL>"', async () => {
        mockQdrant();
        await initializeLocal();
        globalThis.fetch = vi.fn(async () => {
            throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
        });
        vi.useFakeTimers();
        try {
            const pending = builtinFetch(`${H}/collections`, { method: 'GET' });
            await vi.runAllTimersAsync();
            const data = await (await pending).json();
            expect(data.qdrantScanned).toBe(false);
            expect(data.qdrantError).toMatch(/^Qdrant GET \/collections failed: no answer from Qdrant at http:\/\/127\.0\.0\.1:6333 \(fetch failed/);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('builtin Qdrant payload indexes Qdrant refuses', () => {
    /** Qdrant refusing the keywords index in one collection only, so startup's pass over vecttauri_main is not counted. */
    const refusedIndexIn = collection => call => (call.path === `/collections/${collection}/index` && call.method === 'PUT'
        && call.body?.field_name === 'keywords'
        ? json({ status: { error: 'Wrong input: cannot index the field keywords' } }, 400)
        : null);
    const indexPuts = (calls, collection, field) => calls.filter(call => call.path === `/collections/${collection}/index`
        && call.method === 'PUT' && call.body?.field_name === field);

    it('lets the first insert into a new collection succeed when Qdrant refuses one payload index, makes the others, and warns once', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const calls = mockQdrant(refusedIndexIn('vf_new'));
            await initializeLocal();

            const response = await post(`${H}/chunks/insert`, {
                backend: 'qdrant', collectionId: 'vf_new', source: 'custom',
                items: [{ hash: 1, text: 'x', vector: [1, 0] }],
            });

            expect(response.ok).toBe(true);
            expect(indexPuts(calls, 'vf_new', 'text')).toHaveLength(1);
            expect(indexPuts(calls, 'vf_new', 'event_type')).toHaveLength(1);
            const warnings = warn.mock.calls.map(args => args.join(' ')).filter(text => text.includes('keywords'));
            expect(warnings).toHaveLength(1);
            expect(warnings[0]).toContain('vf_new');
            expect(warnings[0]).toContain('cannot index the field keywords');
        } finally {
            warn.mockRestore();
        }
    });

    it('does not run the payload index pass again on the next change read once it has finished with a refused index', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const calls = mockQdrant(call => refusedIndexIn('vf_old')(call)
                ?? (call.path.endsWith('/points/scroll') ? json({ result: { points: [], next_page_offset: null } }) : null));
            await initializeLocal();

            const first = await post(`${H}/chunks/changes`, { backend: 'qdrant', collectionId: 'vf_old' });
            const second = await post(`${H}/chunks/changes`, { backend: 'qdrant', collectionId: 'vf_old' });

            expect(first.ok).toBe(true);
            expect(second.ok).toBe(true);
            expect(indexPuts(calls, 'vf_old', 'keywords')).toHaveLength(1);
        } finally {
            warn.mockRestore();
        }
    });

    it('still fails the insert when Qdrant gives no answer to the payload index requests', async () => {
        mockQdrant(call => {
            if (call.path.endsWith('/index') && call.method === 'PUT') throw new TypeError('fetch failed');
            return null;
        });
        await initializeLocal();
        vi.useFakeTimers();
        try {
            const pending = post(`${H}/chunks/insert`, {
                backend: 'qdrant', collectionId: 'vf_new', source: 'custom',
                items: [{ hash: 1, text: 'x', vector: [1, 0] }],
            });
            await vi.runAllTimersAsync();
            const response = await pending;
            expect(response.ok).toBe(false);
            expect(await response.text()).toMatch(/no answer from Qdrant at http:\/\/127\.0\.0\.1:6333/);
        } finally {
            vi.useRealTimers();
        }
    });

    it('still fails the eventbase index route when Qdrant answers the payload index requests with a 400 saying its storage is damaged', async () => {
        mockQdrant(call => (call.path === '/collections/vf_old/index' && call.method === 'PUT'
            ? json({ status: { error: 'Service internal error: Failed to decompress LZ4 value: OffsetZero' } }, 400)
            : null));
        await initializeLocal();

        const response = await post(`${H}/chunks/ensure-eventbase-indexes`, { backend: 'qdrant', collectionId: 'vf_old' });

        expect(response.ok).toBe(false);
        expect(await response.text()).toContain('Failed to decompress LZ4 value: OffsetZero');
    });

    it.each([408, 499])('still fails the eventbase index route when the payload index request times out (%i)', async status => {
        mockQdrant(call => (call.path === '/collections/vf_old/index' && call.method === 'PUT'
            ? json({ status: { error: 'Timeout error: Operation timed out' } }, status)
            : null));
        await initializeLocal();
        vi.useFakeTimers();
        try {
            const pending = post(`${H}/chunks/ensure-eventbase-indexes`, { backend: 'qdrant', collectionId: 'vf_old' });
            await vi.runAllTimersAsync();
            expect((await pending).ok).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    });

    it('still fails the eventbase index route when Qdrant answers the payload index requests with a server error', async () => {
        mockQdrant(call => (call.path.endsWith('/index') && call.method === 'PUT'
            ? json({ status: { error: 'Service internal error' } }, 503)
            : null));
        await initializeLocal();
        vi.useFakeTimers();
        try {
            const pending = post(`${H}/chunks/ensure-eventbase-indexes`, { backend: 'qdrant', collectionId: 'vf_old' });
            await vi.runAllTimersAsync();
            expect((await pending).ok).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('builtin Qdrant payload index readiness', () => {
    // Qdrant builds a payload index asynchronously unless the PUT carries ?wait=true: an order_by scroll on the
    // field answers 400 "No range index" until the build lands, which is exactly the first-insert failure a fresh
    // vf_test_* collection hit in Diagnostics. This handler makes change_number ready only on a waited PUT.
    const changeNumberReadyWhenWaited = collection => {
        let ready = false;
        return call => {
            if (call.path === `/collections/${collection}/index` && call.method === 'PUT'
                && call.body?.field_name === 'change_number') {
                if (call.search.includes('wait=true')) ready = true;
                return json({ result: true });
            }
            if (call.path === `/collections/${collection}/points/scroll` && call.method === 'POST'
                && call.body?.order_by?.key === 'change_number' && !ready) {
                return json({ status: { error: 'Wrong input: No range index for `order_by` key: `change_number`. Please create one to use `order_by`.' } }, 400);
            }
            return null;
        };
    };

    it('waits for the change_number payload index on a new collection before seeding, so its first insert succeeds', async () => {
        mockQdrant(changeNumberReadyWhenWaited('vf_wait_new'));
        await initializeLocal();

        const inserted = await post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'vf_wait_new', source: 'custom',
            items: [{ hash: 1, text: 'x', vector: [1, 0] }],
        });
        expect(inserted.ok).toBe(true);

        const purged = await post(`${H}/chunks/purge`, { backend: 'qdrant', collectionId: 'vf_wait_new' });
        expect(purged.ok).toBe(true);
    });

    it('waits for the change_number payload index on an existing collection at first seeding, so its first insert succeeds', async () => {
        let exists = false;
        const readyWhenWaited = changeNumberReadyWhenWaited('vf_wait_existing');
        mockQdrant(call => {
            if (call.path === '/collections' && call.method === 'GET') {
                return json({ result: { collections: exists ? [{ name: 'vf_wait_existing' }] : [] } });
            }
            if (call.path === '/collections/vf_wait_existing' && call.method === 'GET') {
                return json({ result: { config: { params: { vectors: { size: 2 } } }, payload_schema: {} } });
            }
            return readyWhenWaited(call);
        });
        await initializeLocal();
        exists = true;

        const inserted = await post(`${H}/chunks/insert`, {
            backend: 'qdrant', collectionId: 'vf_wait_existing', source: 'custom',
            items: [{ hash: 1, text: 'x', vector: [1, 0] }],
        });
        expect(inserted.ok).toBe(true);
    });
});

describe('builtin Qdrant LoreBase key IDs without crypto.subtle', () => {
    it('gives an entry the same key point ID where the WebView has no crypto.subtle (plain http on a LAN address)', async () => {
        const calls = mockQdrant();
        await initializeLocal();
        const body = { user: 'Alice', book: 'Book', entries: [{ uid: 1, keys: ['harbor'] }] };
        const keyIds = () => calls
            .filter(call => call.path === '/collections/vecttauri_lorebase_keys/points' && call.method === 'PUT')
            .at(-1).body.points.map(point => point.id);

        expect((await post(`${H}/lorebase/keys/write`, body)).ok).toBe(true);
        const secureIds = keyIds();
        vi.stubGlobal('crypto', {});
        try {
            expect((await post(`${H}/lorebase/keys/write`, body)).ok).toBe(true);
        } finally {
            vi.unstubAllGlobals();
        }

        // SHA-256 of "Alice\0Book\01", its first 16 bytes written as a UUID.
        expect(secureIds).toEqual(['bbd5dcfd-a9ae-2f89-ae6b-b2b9249401dd']);
        expect(keyIds()).toEqual(secureIds);
    });
});
