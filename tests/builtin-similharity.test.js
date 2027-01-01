/**
 * Built-in Similharity shim contract tests.
 *
 * These pin the response shapes that VectTauri consumers rely on (see
 * D:\Kilo Projects\VectTauri-Builtin-Mode-Plan.md §3). The shim is exercised
 * through builtinFetch() with the settings fallback store (no TauriTavern).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock host modules before importing the shim
vi.mock('../../../../../script.js', () => ({
    getRequestHeaders: vi.fn(() => ({
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'test-token',
    })),
}));

vi.mock('../../../../extensions.js', () => ({
    extension_settings: {
        vecttauri: {},
    },
}));

vi.mock('../../../../secrets.js', () => ({
    SECRET_KEYS: {},
    secret_state: {},
}));

vi.mock('../../../../openai.js', () => ({
    oai_settings: {},
}));

vi.mock('../../../../textgen-settings.js', () => ({
    textgen_types: {},
    textgenerationwebui_settings: {},
}));

// Deterministic stand-in for ST's getStringHash (loaded lazily by PATCH /text).
vi.mock('../../../../utils.js', () => ({
    getStringHash: (str) => String(str).split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1000003, 7),
}));

import { builtinFetch, isBuiltinRoute, BUILTIN_PLUGIN_VERSION } from '../src/features/vector-backend/builtin-similharity.js';
import { resetBuiltinStoreProbe } from '../src/features/vector-backend/builtin-store.js';
import { resetHostSecretProbe } from '../src/features/vector-backend/builtin-credentials.js';
import { extension_settings } from '../../../../extensions.js';

const H = '/api/plugins/similharity';

function post(path, body) {
    return builtinFetch(path, { method: 'POST', body: JSON.stringify(body ?? {}) });
}

describe('builtin shim routing', () => {
    beforeEach(() => {
        resetBuiltinStoreProbe();
    });

    it('routes health to a green builtin response', async () => {
        const r = await builtinFetch(`${H}/health`, { method: 'GET' });
        expect(r.ok).toBe(true);
        const data = await r.json();
        expect(data.status).toBe('ok');
        expect(data.version).toBe(BUILTIN_PLUGIN_VERSION);
        expect(data.features).toContain('native-vector');
    });

    it('recognizes all consumed plugin paths as builtin routes', () => {
        const paths = [
            `${H}/health`,
            `${H}/collections`,
            `${H}/chunks/insert`,
            `${H}/chunks/list`,
            `${H}/chunks/query`,
            `${H}/chunks/delete`,
            `${H}/chunks/purge`,
            `${H}/chunks/stats`,
            `${H}/chunks/collection-metadata`,
            `${H}/chunks/ensure-eventbase-indexes`,
            `${H}/purge-all`,
            `${H}/get-embedding`,
            `${H}/chunks/changes`,
            `${H}/lorebase/books`,
            `${H}/lorebase/keys/read`,
            `${H}/lorebase/keys/write`,
            `${H}/lorebase/keys/delete`,
            `${H}/lorebase/decisions`,
            `${H}/batch-embeddings`,
            `${H}/sources`,
            `${H}/backend/init/vectra`,
        ];
        for (const p of paths) {
            expect(isBuiltinRoute(p)).toBe(true);
        }
        expect(isBuiltinRoute('/api/vector/insert')).toBe(false);
        expect(isBuiltinRoute('/api/plugins/other/health')).toBe(false);
    });

    it('returns 404 for unknown plugin routes', async () => {
        const r = await post(`${H}/chunks/nonexistent`, {});
        expect(r.ok).toBe(false);
        expect(r.status).toBe(404);
    });
});

describe('builtin shim chunks contract', () => {
    beforeEach(() => {
        resetBuiltinStoreProbe();
    });

    it('insert validates required fields', async () => {
        const r = await post(`${H}/chunks/insert`, {});
        expect(r.status).toBe(400);
    });

    // An import or a fork carries the vectors it was exported with: the host gets them, so it need not embed again.
    it('hands the host the vectors an insert carries, and none when an item has no vector', async () => {
        const bodies = [];
        const realFetch = globalThis.fetch;
        globalThis.fetch = async (url, init) => {
            if (String(url).includes('/api/vector/insert')) bodies.push(JSON.parse(init.body));
            return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        };
        try {
            await post(`${H}/chunks/insert`, {
                backend: 'vectra', collectionId: 'similharity_chat_V', source: 'openai', model: 'text-embedding-3-small',
                items: [{ hash: 1, text: 'one', index: 0, vector: [1, 0] }, { hash: 2, text: 'two', index: 1, vector: [0, 1] }],
            });
            await post(`${H}/chunks/insert`, {
                backend: 'vectra', collectionId: 'similharity_chat_V', source: 'openai', model: 'text-embedding-3-small',
                items: [{ hash: 3, text: 'three', index: 2, vector: [1, 1] }, { hash: 4, text: 'four', index: 3 }],
            });
            expect(bodies[0].embeddings).toEqual({ one: [1, 0], two: [0, 1] });
            expect(bodies[1].embeddings).toBeUndefined();
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('insert → list round-trips metadata with paging', async () => {
        // insert calls native /api/vector/insert via global fetch — stub it.
        const nativeCalls = [];
        const realFetch = globalThis.fetch;
        globalThis.fetch = async (url, init) => {
            nativeCalls.push({ url, init });
            return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        };
        try {
            const items = [
                { hash: 'h2', text: 'two', index: 1, vector: [0, 1], metadata: { importance: 150, keywords: ['b'] } },
                { hash: 'h1', text: 'one', index: 0, vector: [1, 0], metadata: { importance: 100, keywords: ['a'] } },
                { hash: 'h3', text: 'three', index: 2, vector: [1, 1], metadata: {} },
            ];
            const ins = await post(`${H}/chunks/insert`, {
                backend: 'vectra', collectionId: 'similharity_chat_A', items,
                source: 'transformers', model: 'Xenova/test-model',
            });
            expect(ins.ok).toBe(true);
            const insData = await ins.json();
            expect(insData.success).toBe(true);
            expect(insData.inserted).toBe(3);
            expect(nativeCalls.some(c => String(c.url).includes('/api/vector/insert'))).toBe(true);

            const list = await post(`${H}/chunks/list`, {
                backend: 'vectra', collectionId: 'similharity_chat_A', offset: 0, limit: 2,
            });
            const listData = await list.json();
            expect(listData.success).toBe(true);
            expect(listData.total).toBe(3);
            expect(listData.items).toHaveLength(2);
            // deterministic ordering (sorted by hash)
            expect(listData.items.map(i => i.hash)).toEqual(['h1', 'h2']);
            expect(listData.items[1].metadata.importance).toBe(150);

            const page2 = await post(`${H}/chunks/list`, {
                backend: 'vectra', collectionId: 'similharity_chat_A', offset: 2, limit: 2, includeVectors: true,
            });
            const page2Data = await page2.json();
            expect(page2Data.items).toHaveLength(1);
            expect(page2Data.items[0].vector).toEqual([1, 1]);
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('strips a backend prefix so list/query read the same namespace insert wrote', async () => {
        const realFetch = globalThis.fetch;
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
        try {
            const ins = await post(`${H}/chunks/insert`, {
                backend: 'vectra', collectionId: 'vf_eventbase_standard_hero_abc123',
                source: 'transformers', model: 'm',
                items: [{ hash: 'h1', text: 'remembered', index: 0, vector: [1, 0], metadata: { importance: 120 } }],
            });
            expect(ins.ok).toBe(true);

            // Read back via the registry-key form (with the "builtin:" backend prefix
            // the Database Browser / export actually pass) — must hit the same namespace.
            const list = await post(`${H}/chunks/list`, { backend: 'builtin', collectionId: 'builtin:vf_eventbase_standard_hero_abc123' });
            const listData = await list.json();
            expect(listData.total).toBe(1);
            expect(listData.items[0].hash).toBe('h1');
            expect(listData.items[0].metadata.importance).toBe(120);

            const stats = await post(`${H}/chunks/stats`, { collectionId: 'vectra:vf_eventbase_standard_hero_abc123' });
            const statsData = await stats.json();
            expect(statsData.stats.chunkCount).toBe(1);
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('query scores client-side from queryVector and honors threshold + topK', async () => {
        const realFetch = globalThis.fetch;
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
        try {
            await post(`${H}/chunks/insert`, {
                collectionId: 'c-q', source: 'transformers', model: 'm',
                items: [
                    { hash: 'a', text: 'alpha', index: 0, vector: [1, 0], metadata: { importance: 100 } },
                    { hash: 'b', text: 'beta', index: 1, vector: [0, 1], metadata: { importance: 100 } },
                    { hash: 'c', text: 'gamma', index: 2, vector: [0.9, 0.1], metadata: { importance: 100 } },
                ],
            });

            const r = await post(`${H}/chunks/query`, {
                collectionId: 'c-q', topK: 2, threshold: 0.5, queryVector: [1, 0],
            });
            const data = await r.json();
            expect(data.success).toBe(true);
            expect(data.count).toBe(2);
            expect(data.results[0].hash).toBe('a');
            expect(data.results[0].score).toBeCloseTo(1, 5);
            expect(data.results[0].text).toBe('alpha');
            expect(data.results[1].hash).toBe('c');
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('maps numeric hashes from the native query response { hashes: [i64] }', async () => {
        // TauriTavern's /api/vector/query answers { hashes: [i64, ...], metadata: [...] }.
        // Those hashes are NUMBERS with no score, so the shim must not read `.hash`
        // off them (undefined) — that used to drop every hit and make retrieval
        // report "no events matched" even though the collection was full.
        const realFetch = globalThis.fetch;
        const HASH_A = 1191389692891003;
        const HASH_B = 2267538684203703;
        globalThis.fetch = async (url) => {
            if (String(url).includes('/api/vector/query')) {
                const payload = { hashes: [HASH_A, HASH_B], metadata: [{}, {}] };
                return {
                    ok: true, status: 200,
                    text: async () => JSON.stringify(payload),
                    json: async () => payload,
                };
            }
            return { ok: true, status: 200, text: async () => '', json: async () => ({}) };
        };
        try {
            await post(`${H}/chunks/insert`, {
                collectionId: 'c-native', source: 'ollama', model: 'snowflake-arctic-embed',
                items: [
                    { hash: HASH_A, text: 'yorichi vs gojo', index: 0, metadata: { importance: 100 } },
                    { hash: HASH_B, text: 'solar flare', index: 1, metadata: { importance: 100 } },
                ],
            });

            const r = await post(`${H}/chunks/query`, {
                collectionId: 'c-native', topK: 5, threshold: 0.25,
                searchText: 'yorichi', source: 'ollama', model: 'snowflake-arctic-embed',
            });
            const data = await r.json();
            expect(data.success).toBe(true);
            expect(data.count).toBe(2);
            expect(data.results.map(x => x.hash)).toEqual([HASH_A, HASH_B]);
            expect(data.results[0].text).toBe('yorichi vs gojo');
            expect(data.results[0].score).toBeGreaterThan(0);
            // Native ordering (similarity desc) must be preserved by the ramp.
            expect(data.results[0].score).toBeGreaterThan(data.results[1].score);
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('query requires queryVector or searchText', async () => {
        const r = await post(`${H}/chunks/query`, { collectionId: 'c-x' });
        expect(r.status).toBe(400);
    });

    it('delete, purge and stats operate on the metadata store', async () => {
        const realFetch = globalThis.fetch;
        const nativeCalls = [];
        globalThis.fetch = async (url, init) => {
            nativeCalls.push({ url: String(url), init });
            return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        };
        try {
            await post(`${H}/chunks/insert`, {
                collectionId: 'c-del', source: 'transformers', model: 'm',
                items: [
                    { hash: 'h1', text: 'x', index: 0, vector: [1], metadata: { importance: 5 } },
                    { hash: 'h2', text: 'y', index: 1, vector: [1], metadata: {} },
                ],
            });

            const del = await post(`${H}/chunks/delete`, { collectionId: 'c-del', hashes: ['h1'] });
            expect(del.ok).toBe(true);
            expect(nativeCalls.some(c => c.url.includes('/api/vector/delete'))).toBe(true);

            const stats1 = await post(`${H}/chunks/stats`, { collectionId: 'c-del' });
            const stats1Data = await stats1.json();
            expect(stats1Data.stats.chunkCount).toBe(1);

            const purge = await post(`${H}/chunks/purge`, { collectionId: 'c-del' });
            expect(purge.ok).toBe(true);
            expect(nativeCalls.some(c => c.url.includes('/api/vector/purge'))).toBe(true);

            const stats2 = await post(`${H}/chunks/stats`, { collectionId: 'c-del' });
            const stats2Data = await stats2.json();
            expect(stats2Data.stats.chunkCount).toBe(0);
            expect(stats2Data.stats.exists).toBe(false);
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('a failed native purge answers an error and leaves the metadata and registry intact (VB-4)', async () => {
        const realFetch = globalThis.fetch;
        const COL = 'similharity_native_purge_failure';
        globalThis.fetch = async (url) => {
            if (String(url).includes('/api/vector/purge')) {
                return { ok: false, status: 500, statusText: 'Internal Server Error', text: async () => 'host refused the purge', json: async () => ({}) };
            }
            return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        };
        try {
            await post(`${H}/chunks/insert`, {
                collectionId: COL, source: 'transformers', model: 'm',
                items: [{ hash: 'h1', text: 'kept', index: 0, vector: [1], metadata: {} }],
            });

            const purge = await post(`${H}/chunks/purge`, { collectionId: COL });
            expect(purge.ok).toBe(false);
            expect(purge.status).toBeGreaterThanOrEqual(500);
            expect(await purge.json()).toMatchObject({
                success: false,
                error: expect.stringMatching(/native vector purge failed:.*host refused the purge/),
            });

            // The collection keeps its chunks, its stats and its registration, so it can be purged again.
            const list = await (await post(`${H}/chunks/list`, { collectionId: COL })).json();
            expect(list.items).toHaveLength(1);
            const stats = await (await post(`${H}/chunks/stats`, { collectionId: COL })).json();
            expect(stats.stats).toMatchObject({ chunkCount: 1, exists: true });
            const collections = await (await builtinFetch(`${H}/collections`, { method: 'GET' })).json();
            expect(collections.collections.map(collection => collection.collectionId ?? collection.id)).toContain(COL);
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('collections lists registered collections with counts', async () => {
        const realFetch = globalThis.fetch;
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
        try {
            await post(`${H}/chunks/insert`, {
                collectionId: 'similharity_global', source: 'qdrant', model: 'm',
                items: [{ hash: 'k1', text: 't', index: 0, vector: [0], metadata: {} }],
            });
            const r = await builtinFetch(`${H}/collections`, { method: 'GET' });
            const data = await r.json();
            expect(data.success).toBe(true);
            const entry = data.collections.find(c => c.id === 'similharity_global');
            expect(entry).toBeTruthy();
            expect(entry.backend).toBe('vectra');
            expect(entry.chunkCount).toBe(1);
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('collection-metadata reports chunk totals', async () => {
        const realFetch = globalThis.fetch;
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
        try {
            await post(`${H}/chunks/insert`, {
                collectionId: 'c-meta', source: 'transformers', model: 'Xenova/m',
                items: [{ hash: 'z', text: 'text-here', index: 0, vector: [0], metadata: {} }],
            });
            const r = await post(`${H}/chunks/collection-metadata`, { collectionId: 'c-meta' });
            const data = await r.json();
            expect(data.success).toBe(true);
            expect(data.info.totalChunks).toBe(1);
            expect(data.info.models[0].name).toBe('Xenova/m');
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('eventbase indexes is a no-op success', async () => {
        const r = await post(`${H}/chunks/ensure-eventbase-indexes`, {});
        const data = await r.json();
        expect(data.success).toBe(true);
    });

    it('get-embedding returns a clear 501 in builtin mode', async () => {
        const r = await post(`${H}/get-embedding`, { text: 'hello' });
        expect(r.status).toBe(501);
    });
});

describe('builtin shim cross-chat scoping', () => {
    beforeEach(() => {
        resetBuiltinStoreProbe();
    });

    it('registry is global: collections registered in one chat context are listed from another', async () => {
        const realFetch = globalThis.fetch;
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
        try {
            // Register a collection (registry writes go to extension_settings — global).
            await post(`${H}/chunks/insert`, {
                collectionId: 'vf_chat_A_1', source: 'transformers', model: 'm',
                items: [{ hash: 'x1', text: 't', index: 0, vector: [0], metadata: {} }],
            });

            // Simulate switching chats: chunk metadata store is per-chat in TT,
            // but the registry namespace must survive the switch. Verify the
            // registry data physically lives in extension_settings (global).
            const { extension_settings } = await import('../../../../extensions.js');
            const globalTree = extension_settings.vecttauri.builtinGlobal;
            expect(globalTree.__vecttauri_registry.vf_chat_A_1).toBeTruthy();

            // Collections listing reads the global registry, not a chat store.
            const r = await builtinFetch(`${H}/collections`, { method: 'GET' });
            const data = await r.json();
            const entry = data.collections.find(c => c.id === 'vf_chat_A_1');
            expect(entry).toBeTruthy();
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('chunk metadata is keyed per collection, so distinct chats never mix', async () => {
        const realFetch = globalThis.fetch;
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
        try {
            await post(`${H}/chunks/insert`, {
                collectionId: 'vf_chat_A_1', source: 'transformers', model: 'm',
                items: [{ hash: 'onlyA', text: 'chat A chunk', index: 0, vector: [1], metadata: {} }],
            });
            await post(`${H}/chunks/insert`, {
                collectionId: 'vf_chat_B_2', source: 'transformers', model: 'm',
                items: [{ hash: 'onlyB', text: 'chat B chunk', index: 0, vector: [1], metadata: {} }],
            });

            const listA = await post(`${H}/chunks/list`, { collectionId: 'vf_chat_A_1' });
            const a = (await listA.json()).items.map(i => i.hash);
            expect(a).toContain('onlyA');
            expect(a).not.toContain('onlyB');
        } finally {
            globalThis.fetch = realFetch;
        }
    });
});

describe('builtin shim query scores', () => {
    beforeEach(() => {
        resetBuiltinStoreProbe();
    });

    it('answers with the cosine similarity alone, as Similharity does: a keyword in the search text lifts no result', async () => {
        const realFetch = globalThis.fetch;
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
        try {
            // Unit vectors chosen so the cosine scores are 0.9 and 0.85.
            await post(`${H}/chunks/insert`, {
                collectionId: 'c-hybrid', source: 'transformers', model: 'm',
                items: [
                    {
                        // Dense winner (0.9), but no keyword overlap with the query.
                        hash: 'dense-win', text: 'the weather was pleasant', index: 0,
                        vector: [0.9, 0.43589], metadata: { importance: 100, keywords: ['weather'] },
                    },
                    {
                        // Dense runner-up (0.85), with a keyword of the search text. The keyword scoring the
                        // settings choose runs once, on what this answers (vector-api.js), not here too.
                        hash: 'kw-win', text: 'a dragon attacked the village', index: 1,
                        vector: [0.85, 0.52678], metadata: { importance: 100, keywords: ['dragon'] },
                    },
                ],
            });

            const r = await post(`${H}/chunks/query`, {
                collectionId: 'c-hybrid', topK: 2, threshold: 0,
                queryVector: [1, 0], searchText: 'dragon attack on the village',
            });
            const data = await r.json();
            expect(data.success).toBe(true);
            expect(data.results.map(result => result.hash)).toEqual(['dense-win', 'kw-win']);
            expect(data.results[0].score).toBeCloseTo(0.9, 2);
            expect(data.results[1].score).toBeCloseTo(0.85, 2);
            expect(data.results[1].keywordBoosted).toBeFalsy();
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('query without searchText skips boosting (pure dense)', async () => {
        const realFetch = globalThis.fetch;
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
        try {
            await post(`${H}/chunks/insert`, {
                collectionId: 'c-pure', source: 'transformers', model: 'm',
                items: [
                    { hash: 'a', text: 'alpha', index: 0, vector: [1, 0], metadata: { keywords: ['alpha'] } },
                    { hash: 'b', text: 'beta', index: 1, vector: [0.9, 0.1], metadata: { keywords: [] } },
                ],
            });

            const r = await post(`${H}/chunks/query`, {
                collectionId: 'c-pure', topK: 2, threshold: 0, queryVector: [1, 0],
            });
            const data = await r.json();
            for (const res of data.results) {
                expect(res.keywordBoosted).toBeFalsy();
                expect(res.originalScore).toBeUndefined();
            }
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('forwards provider fields (apiUrl) to the native insert for URL-based sources', async () => {
        // TT's Rust backend validates apiUrl for vllm/ollama/llamacpp sources;
        // dropping it produced "Bad request: apiUrl is required" mid-vectorization.
        const nativeBodies = [];
        const realFetch = globalThis.fetch;
        globalThis.fetch = async (url, init) => {
            if (String(url).includes('/api/vector/insert')) {
                nativeBodies.push(JSON.parse(init.body));
                return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
            }
            return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        };
        try {
            const r = await post(`${H}/chunks/insert`, {
                backend: 'vectra', collectionId: 'c-url', source: 'vllm', model: 'my-model',
                apiUrl: 'http://192.168.88.251:8000/v1',
                items: [{ hash: 'u1', text: 'chunk', index: 0, vector: [1], metadata: {} }],
            });
            expect(r.ok).toBe(true);
            expect(nativeBodies).toHaveLength(1);
            expect(nativeBodies[0].source).toBe('vllm');
            expect(nativeBodies[0].apiUrl).toBe('http://192.168.88.251:8000/v1');
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('forwards apiUrl to the native query for URL-based sources', async () => {
        const nativeBodies = [];
        const realFetch = globalThis.fetch;
        globalThis.fetch = async (url, init) => {
            if (String(url).includes('/api/vector/query')) {
                nativeBodies.push(JSON.parse(init.body));
                return { ok: true, status: 200, json: async () => ({ hashes: [] }), text: async () => '' };
            }
            return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        };
        try {
            await post(`${H}/chunks/insert`, {
                collectionId: 'c-url-q', source: 'vllm', model: 'my-model', apiUrl: 'http://host:8000/v1',
                items: [{ hash: 'q1', text: 'chunk', index: 0, vector: [1], metadata: {} }],
            });
            await post(`${H}/chunks/query`, {
                collectionId: 'c-url-q', topK: 5, threshold: 0,
                searchText: 'hello', source: 'vllm', model: 'my-model', apiUrl: 'http://host:8000/v1',
            });
            expect(nativeBodies[nativeBodies.length - 1].apiUrl).toBe('http://host:8000/v1');
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it("hands the request's signal to the native query it sends, and rejects as fetch does when the browser cancels", async () => {
        const nativeSignals = [];
        const realFetch = globalThis.fetch;
        globalThis.fetch = async (url, init = {}) => {
            if (!String(url).includes('/api/vector/query')) return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
            nativeSignals.push(init.signal);
            return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
        };
        try {
            await post(`${H}/chunks/insert`, {
                collectionId: 'c-cancel', source: 'vllm', model: 'my-model', apiUrl: 'http://host:8000/v1',
                items: [{ hash: 'k1', text: 'chunk', index: 0, metadata: {} }],
            });
            const controller = new AbortController();
            const query = builtinFetch(`${H}/chunks/query`, {
                method: 'POST',
                signal: controller.signal,
                body: JSON.stringify({ collectionId: 'c-cancel', topK: 5, searchText: 'hello', source: 'vllm', model: 'my-model', apiUrl: 'http://host:8000/v1' }),
            });
            await vi.waitFor(() => expect(nativeSignals).toHaveLength(1));

            controller.abort();

            expect(nativeSignals[0].aborted).toBe(true);
            await expect(query).rejects.toMatchObject({ name: 'AbortError' });
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('rejects an insert the browser cancels while the host has not answered it', async () => {
        const realFetch = globalThis.fetch;
        const sent = vi.fn();
        // A host that never answers and does not look at the signal: nothing but the shim can end the wait.
        globalThis.fetch = (url) => {
            if (!String(url).includes('/api/vector/insert')) return Promise.resolve({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
            sent();
            return new Promise(() => {});
        };
        try {
            const controller = new AbortController();
            const insert = builtinFetch(`${H}/chunks/insert`, {
                method: 'POST',
                signal: controller.signal,
                body: JSON.stringify({ collectionId: 'c-stuck', source: 'transformers', items: [{ hash: 'k1', text: 'chunk', index: 0, metadata: {} }] }),
            });
            await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1));

            controller.abort();

            await expect(Promise.race([insert, new Promise(resolve => setTimeout(() => resolve('still waiting'), 200))]))
                .rejects.toMatchObject({ name: 'AbortError' });
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it("stops the embedding of an insert's items when the browser cancels", async () => {
        const embeddingSignals = [];
        const realFetch = globalThis.fetch;
        globalThis.fetch = (url, init = {}) => {
            if (!String(url).includes('/embeddings')) return Promise.resolve({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
            embeddingSignals.push(init.signal);
            return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal.reason)));
        };
        try {
            const controller = new AbortController();
            const insert = builtinFetch(`${H}/chunks/insert`, {
                method: 'POST',
                signal: controller.signal,
                body: JSON.stringify({
                    collectionId: 'c-embed-cancel', source: 'custom', model: 'm', apiUrl: 'http://embed.test/v1',
                    items: [{ hash: 'k1', text: 'chunk', index: 0, metadata: {} }],
                }),
            });
            await vi.waitFor(() => expect(embeddingSignals).toHaveLength(1));

            controller.abort();

            await expect(insert).rejects.toMatchObject({ name: 'AbortError' });
            expect(embeddingSignals[0]?.aborted).toBe(true);
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('rejects a request the browser cancelled before it reached the shim, and sends nothing', async () => {
        const controller = new AbortController();
        controller.abort();
        const sent = vi.fn();
        const realFetch = globalThis.fetch;
        globalThis.fetch = sent;
        try {
            await expect(builtinFetch(`${H}/chunks/query`, { method: 'POST', signal: controller.signal, body: '{}' }))
                .rejects.toMatchObject({ name: 'AbortError' });
            expect(sent).not.toHaveBeenCalled();
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('treats a successful native insert with an EMPTY body as success (TT empty_response)', async () => {
        // TT answers successful insert/delete/purge with Response(null). Parsing
        // that as JSON threw SyntaxError, which the shim reported as a 500 —
        // turning successful writes into "insert failed after 3 retries".
        const realFetch = globalThis.fetch;
        globalThis.fetch = async () => ({
            ok: true,
            status: 200,
            // Mimic a Response(null) body: empty text, and json() that throws.
            text: async () => '',
            json: async () => { throw new SyntaxError('Unexpected end of input'); },
        });
        try {
            const r = await post(`${H}/chunks/insert`, {
                collectionId: 'c-empty', source: 'ollama', model: 'embeddinggemma', apiUrl: 'http://127.0.0.1:11434',
                items: [{ hash: 'e1', text: 'chunk', index: 0, vector: [1], metadata: {} }],
            });
            expect(r.ok).toBe(true);
            const data = await r.json();
            expect(data.success).toBe(true);
            expect(data.inserted).toBe(1);
        } finally {
            globalThis.fetch = realFetch;
        }
    });
});


describe('builtin shim per-chunk routes (plugin parity)', () => {
    const COL = 'similharity_chunkroutes';
    let nativeCalls;
    let realFetch;

    const patch = (path, body) => builtinFetch(path, { method: 'PATCH', body: JSON.stringify(body) });
    const get = (path) => builtinFetch(path, { method: 'GET' });

    beforeEach(async () => {
        resetBuiltinStoreProbe();
        nativeCalls = [];
        realFetch = globalThis.fetch;
        globalThis.fetch = async (url, init) => {
            // A credential lookup is not a native vector call.
            if (String(url).includes('/api/secrets/find')) return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
            nativeCalls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
            return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        };
        await post(`${H}/chunks/purge`, { collectionId: COL });
        await post(`${H}/chunks/insert`, {
            collectionId: COL, source: 'transformers', model: 'm',
            items: [{ hash: 111, text: 'alpha', index: 3, metadata: { keywords: ['a'], enabled: true } }],
        });
        nativeCalls = [];
    });

    afterEach(() => { globalThis.fetch = realFetch; });

    it('recognizes the dynamic chunk paths, but not the fixed routes, as hash routes', () => {
        expect(isBuiltinRoute(`${H}/chunks/111`)).toBe(true);
        expect(isBuiltinRoute(`${H}/chunks/-42/text`)).toBe(true);
        expect(isBuiltinRoute(`${H}/chunks/111/metadata`)).toBe(true);
        expect(isBuiltinRoute(`${H}/chunks/111?collectionId=x`)).toBe(true);
        expect(isBuiltinRoute(`${H}/chunks/nope`)).toBe(false);
    });

    it('GET /chunks/:hash returns the chunk, 404 when missing, 400 without collectionId', async () => {
        const hit = await get(`${H}/chunks/111?collectionId=${COL}&backend=vectra`);
        const data = await hit.json();
        expect(data.success).toBe(true);
        expect(data.chunk).toMatchObject({ hash: 111, text: 'alpha', index: 3 });
        expect(data.chunk.metadata.keywords).toEqual(['a']);

        expect((await get(`${H}/chunks/999?collectionId=${COL}`)).status).toBe(404);
        expect((await get(`${H}/chunks/111`)).status).toBe(400);
    });

    it('PATCH metadata merges, protects hash/text, and makes no native call', async () => {
        const r = await patch(`${H}/chunks/111/metadata`, {
            collectionId: COL, metadata: { keywords: ['a', 'b'], hash: 5, text: 'evil', name: 'N' },
        });
        const data = await r.json();
        expect(data.success).toBe(true);
        // The insert stamped this record's poinçon (Lot A W2: source transformers, model m);
        // the metadata patch merges over it without touching it.
        expect(data.metadata).toEqual({
            keywords: ['a', 'b'], enabled: true, name: 'N',
            embeddingSource: 'transformers', embeddingModel: 'm',
        });

        const chunk = (await (await get(`${H}/chunks/111?collectionId=${COL}`)).json()).chunk;
        expect(chunk.text).toBe('alpha');
        expect(chunk.hash).toBe(111);
        expect(chunk.metadata.enabled).toBe(true);
        expect(nativeCalls).toHaveLength(0);
    });

    it('PATCH metadata validates input and reports unknown chunks', async () => {
        expect((await patch(`${H}/chunks/111/metadata`, { collectionId: COL })).status).toBe(400);
        expect((await patch(`${H}/chunks/999/metadata`, { collectionId: COL, metadata: { a: 1 } })).status).toBe(404);
    });

    it('PATCH text re-embeds via the native store: inserts the new hash, deletes the old, keeps metadata', async () => {
        const r = await patch(`${H}/chunks/111/text`, { collectionId: COL, text: 'beta', source: 'transformers', model: 'm' });
        const data = await r.json();
        expect(data.success).toBe(true);
        expect(data.oldHash).toBe(111);
        expect(data.newHash).not.toBe(111);
        expect(data.text).toBe('beta');

        const calls = nativeCalls.map(c => c.url.replace(/^.*\/api\/vector\//, ''));
        // New point is written BEFORE the old one is removed.
        expect(calls).toEqual(['insert', 'delete']);
        expect(nativeCalls[0].body.items).toEqual([{ hash: data.newHash, text: 'beta', index: 3 }]);
        expect(nativeCalls[1].body.hashes).toEqual([111]);

        expect((await get(`${H}/chunks/111?collectionId=${COL}`)).status).toBe(200); // via alias
        const moved = (await (await get(`${H}/chunks/${data.newHash}?collectionId=${COL}`)).json()).chunk;
        expect(moved.text).toBe('beta');
        expect(moved.metadata.keywords).toEqual(['a']);
    });

    it('a metadata write using the OLD hash right after a text edit still lands (saveAllChanges order)', async () => {
        const t = await (await patch(`${H}/chunks/111/text`, { collectionId: COL, text: 'gamma', source: 'transformers' })).json();
        const m = await patch(`${H}/chunks/111/metadata`, { collectionId: COL, metadata: { enabled: false } });
        expect(m.ok).toBe(true);
        const moved = (await (await get(`${H}/chunks/${t.newHash}?collectionId=${COL}`)).json()).chunk;
        expect(moved.metadata.enabled).toBe(false);
    });

    it('PATCH text refuses unconfigured client-embedded sources instead of writing a vector-less chunk, and re-embeds when configured', async () => {
        const rUnconfigured = await patch(`${H}/chunks/111/text`, { collectionId: COL, text: 'delta', source: 'custom' });
        expect(rUnconfigured.ok).toBe(false);
        expect(nativeCalls).toHaveLength(0);
        expect((await (await get(`${H}/chunks/111?collectionId=${COL}`)).json()).chunk.text).toBe('alpha');

        const rEmbedded = await patch(`${H}/chunks/111/text`, {
            collectionId: COL,
            text: 'delta',
            source: 'custom',
            vector: [0.9, 0.1, 0],
        });
        expect(rEmbedded.status).toBe(200);
        const body = await rEmbedded.json();
        expect(body.oldHash).toBe(111);
        expect(body.newHash).not.toBe(111);
        expect(nativeCalls).toHaveLength(0);
        const moved = (await (await get(`${H}/chunks/${body.newHash}?collectionId=${COL}`)).json()).chunk;
        expect(moved.text).toBe('delta');
        expect(moved.metadata.keywords).toEqual(['a']);
    });

    it('PATCH text with text that hashes to the same value makes no native call', async () => {
        const { getStringHash } = await import('../../../../utils.js');
        const sameHash = getStringHash('same text');
        await post(`${H}/chunks/insert`, {
            collectionId: COL, source: 'transformers', model: 'm',
            items: [{ hash: sameHash, text: 'same text', index: 0 }],
        });
        nativeCalls = [];
        const r = await (await patch(`${H}/chunks/${sameHash}/text`, { collectionId: COL, text: 'same text', source: 'transformers' })).json();
        expect(r.success).toBe(true);
        expect(r.newHash).toBe(r.oldHash);
        expect(nativeCalls).toHaveLength(0);
    });

    it('rejects unsupported methods on chunk paths', async () => {
        expect((await builtinFetch(`${H}/chunks/111/text`, { method: 'GET' })).status).toBe(405);
        expect((await builtinFetch(`${H}/chunks/111`, { method: 'DELETE' })).status).toBe(405);
    });
});

describe('builtin shim list / stats parity with the plugin', () => {
    const COL = 'similharity_paritystats';
    let realFetch;
    beforeEach(async () => {
        resetBuiltinStoreProbe();
        realFetch = globalThis.fetch;
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
        await post(`${H}/chunks/purge`, { collectionId: COL });
        await post(`${H}/chunks/insert`, {
            collectionId: COL, source: 'transformers', model: 'm',
            items: [
                { hash: 1, text: 'abcd', index: 0, vector: [1, 0, 0], metadata: { originalMessageHash: 'x' } },
                { hash: 2, text: 'abcdefgh', index: 1, metadata: { originalMessageHash: 'x' } },
                { hash: 3, text: 'abcd', index: 2, metadata: { originalMessageHash: 'y' } },
            ],
        });
    });
    afterEach(() => { globalThis.fetch = realFetch; });

    it('list: limit 0/absent returns everything; paging reports offset/limit/hasMore', async () => {
        const all = await (await post(`${H}/chunks/list`, { collectionId: COL })).json();
        expect(all.items).toHaveLength(3);
        expect(all).toMatchObject({ total: 3, offset: 0, limit: 0, hasMore: false });

        const p1 = await (await post(`${H}/chunks/list`, { collectionId: COL, offset: 0, limit: 2 })).json();
        expect(p1).toMatchObject({ total: 3, offset: 0, limit: 2, hasMore: true });
        const p2 = await (await post(`${H}/chunks/list`, { collectionId: COL, offset: 2, limit: 2 })).json();
        expect(p2).toMatchObject({ offset: 2, limit: 2, hasMore: false });
        expect(p2.items).toHaveLength(1);
    });

    it('stats: plugin-shaped fields plus the legacy builtin ones', async () => {
        const r = await (await post(`${H}/chunks/stats`, { collectionId: COL })).json();
        expect(r.backend).toBe('vectra');
        expect(r.stats).toMatchObject({
            chunkCount: 3, totalCharacters: 16, totalTokens: 4, avgChunkSize: 5,
            embeddingDimensions: 3, messageCount: 2, storageSize: 0, backend: 'vectra',
            sources: { transformers: 3 },
            // legacy
            totalSize: 16, exists: true, model: 'm', source: 'transformers',
        });
    });

    it('stats on an empty collection is all zeros, not an error', async () => {
        const r = await (await post(`${H}/chunks/stats`, { collectionId: 'similharity_nothing_here' })).json();
        expect(r.stats).toMatchObject({ chunkCount: 0, totalCharacters: 0, avgChunkSize: 0, exists: false, sources: {} });
    });
});

describe('builtin shim record cache and purge-all', () => {
    const COL = 'similharity_purge_race';
    let realFetch;
    beforeEach(() => {
        resetBuiltinStoreProbe();
        realFetch = globalThis.fetch;
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
    });
    afterEach(() => {
        globalThis.fetch = realFetch;
        vi.unstubAllGlobals();
        resetBuiltinStoreProbe();
    });

    it('does not keep records a list read before a purge-all that ran while the read was pending', async () => {
        // A TauriTavern store whose reads can be held: a held read takes the
        // value the store has when it is asked, and answers only when released.
        const data = new Map();
        const slot = (ns) => { if (!data.has(ns)) data.set(ns, new Map()); return data.get(ns); };
        let holdReads = false;
        let releaseRead;
        let readReached;
        const readHeld = new Promise(resolve => { readReached = resolve; });
        let listCalls = 0;
        const store = {
            setJson: async ({ namespace, key, value }) => { slot(namespace).set(key, value); },
            getJson: async ({ namespace, key }) => slot(namespace).get(key) ?? null,
            tryGetJson: async ({ namespace, key }) => {
                const ns = slot(namespace);
                const res = ns.has(key) ? { found: true, value: ns.get(key) } : { found: false };
                if (!holdReads) return res;
                holdReads = false;
                readReached();
                await new Promise(resolve => { releaseRead = resolve; });
                return res;
            },
            deleteJson: async ({ namespace, key }) => { slot(namespace).delete(key); },
            listKeys: async ({ namespace }) => { listCalls += 1; return Array.from(slot(namespace).keys()); },
        };
        vi.stubGlobal('window', { __TAURITAVERN__: { api: { extension: { store } } } });

        await post(`${H}/chunks/insert`, {
            collectionId: COL, source: 'transformers', model: 'm',
            items: [{ hash: 'h1', text: 'kept from before', index: 0, vector: [1], metadata: {} }],
        });
        // As after a reload: the collection has had no write in this session.
        resetBuiltinStoreProbe();

        holdReads = true;
        const firstList = post(`${H}/chunks/list`, { collectionId: COL });
        await readHeld;
        const purge = await post(`${H}/purge-all`, {});
        expect(purge.ok).toBe(true);
        releaseRead();
        await firstList;

        const listsBefore = listCalls;
        const second = await (await post(`${H}/chunks/list`, { collectionId: COL })).json();
        expect(second.items).toHaveLength(0);
        expect(listCalls).toBeGreaterThan(listsBefore);
    });
});

// A chunk the store could not read is a failed read, never a missing chunk: a list (which export reads) answers an
// error instead of a collection with holes in it.
describe('builtin shim honest store reads', () => {
    let realFetch;
    beforeEach(() => {
        resetBuiltinStoreProbe();
        realFetch = globalThis.fetch;
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
    });
    afterEach(() => {
        globalThis.fetch = realFetch;
        vi.unstubAllGlobals();
        resetBuiltinStoreProbe();
    });

    it('fails chunks/list when one chunk cannot be read, instead of answering with the rest', async () => {
        const data = new Map();
        const slot = ns => { if (!data.has(ns)) data.set(ns, new Map()); return data.get(ns); };
        let unreadableKey = null;
        const failIfUnreadable = (key) => {
            if (key === unreadableKey) throw new Error('Extension store unavailable');
        };
        const store = {
            setJson: async ({ namespace, key, value }) => { slot(namespace).set(key, value); },
            getJson: async ({ namespace, key }) => { failIfUnreadable(key); return slot(namespace).get(key) ?? null; },
            tryGetJson: async ({ namespace, key }) => {
                failIfUnreadable(key);
                const ns = slot(namespace);
                return ns.has(key) ? { found: true, value: ns.get(key) } : { found: false };
            },
            deleteJson: async ({ namespace, key }) => { slot(namespace).delete(key); },
            listKeys: async ({ namespace }) => Array.from(slot(namespace).keys()),
        };
        vi.stubGlobal('window', { __TAURITAVERN__: { api: { extension: { store } } } });
        const collectionId = 'similharity_unreadable_chunk';
        const inserted = await post(`${H}/chunks/insert`, {
            collectionId, source: 'transformers', model: 'm',
            items: [
                { hash: 'h1', text: 'one', index: 0, vector: [1, 0], metadata: {} },
                { hash: 'h2', text: 'two', index: 1, vector: [0, 1], metadata: {} },
            ],
        });
        expect(inserted.ok).toBe(true);
        const namespace = [...data.keys()][0];
        unreadableKey = [...data.get(namespace).keys()][0];
        resetBuiltinStoreProbe(); // the store is re-probed as after a reload: no cache holds the records

        const response = await post(`${H}/chunks/list`, { collectionId });
        expect(response.ok).toBe(false);
        expect(response.status).toBe(500);
        const body = await response.json();
        expect(body.success).toBe(false);
        expect(body.error).toMatch(/could not read/i);
        expect(body.items).toBeUndefined();
    });
});

describe('builtin shim query score honesty', () => {
    const COL = 'similharity_scores';
    let realFetch;
    beforeEach(async () => {
        resetBuiltinStoreProbe();
        realFetch = globalThis.fetch;
        await post(`${H}/chunks/purge`, { collectionId: COL });
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
        await post(`${H}/chunks/insert`, {
            collectionId: COL, source: 'transformers', model: 'm',
            items: [{ hash: 1, text: 'one', index: 0 }, { hash: 2, text: 'two', index: 1 }],
        });
    });
    afterEach(() => { globalThis.fetch = realFetch; });

    const nativeReturns = (payload) => {
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) });
    };

    it('flags rank-derived scores as synthetic when the native store returns no scores', async () => {
        nativeReturns({ hashes: [2, 1], metadata: [] });
        const r = await (await post(`${H}/chunks/query`, { collectionId: COL, searchText: 'q', topK: 5 })).json();
        expect(r.scoresSynthetic).toBe(true);
        expect(r.results.map(x => x.hash)).toEqual([2, 1]);          // native ORDER is preserved
        expect(r.results[0].score).toBeGreaterThan(r.results[1].score);
    });

    it('uses real scores when the native store provides them, and does not flag them', async () => {
        nativeReturns({ hashes: [2, 1], metadata: [], scores: [0.91, 0.42] });
        const r = await (await post(`${H}/chunks/query`, { collectionId: COL, searchText: 'q', topK: 5 })).json();
        expect(r.scoresSynthetic).toBe(false);
        expect(r.results.map(x => x.score)).toEqual([0.91, 0.42]);
    });

    it('client-side cosine path (stored vectors) is never flagged synthetic', async () => {
        await post(`${H}/chunks/insert`, {
            collectionId: COL, source: 'custom', model: 'm',
            items: [{ hash: 7, text: 'v', index: 0, vector: [1, 0] }],
        });
        const r = await (await post(`${H}/chunks/query`, { collectionId: COL, queryVector: [1, 0], topK: 5 })).json();
        expect(r.scoresSynthetic).toBe(false);
        expect(r.results.find(x => x.hash === 7).score).toBeCloseTo(1, 5);
    });
});

describe('builtin shim alpha routes', () => {
    it('answers supported:false for change requests on a standard backend', async () => {
        const calls = [];
        const realFetch = globalThis.fetch;
        globalThis.fetch = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200 }; };
        try {
            const response = await post(`${H}/chunks/changes`, { backend: 'vectra', collectionId: 'c' });
            expect(response.ok).toBe(true);
            expect(await response.json()).toMatchObject({
                success: true, supported: false, collectionId: 'c', reason: expect.stringMatching(/Qdrant only/),
            });
            expect(calls).toEqual([]);
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('validates LoreBase decisions requests and returns 501 when OpenRouter has no key', async () => {
        const bad = await post(`${H}/lorebase/decisions`, { state: {}, questions: [] });
        expect(bad.status).toBe(400);

        const realFetch = globalThis.fetch;
        globalThis.fetch = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({}) }));
        try {
            const noKey = await post(`${H}/lorebase/decisions`, {
                source: 'openrouter',
                model: 'typesafe/jev-1.14',
                state: 'Scene text',
                questions: { e1: { type: 'noul', instructions: 'Need lighthouse?' } },
            });
            expect(noKey.status).toBe(501);
            expect((await noKey.json()).error).toMatch(/OpenRouter key/i);
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('answers 500, not 502, when a LoreBase decisions call fails, so a proxy passes its text on', async () => {
        const realFetch = globalThis.fetch;
        globalThis.fetch = vi.fn(async (url) => (String(url).includes('jev.example.com')
            ? { ok: false, status: 503, statusText: 'Service Unavailable', text: async () => 'upstream down' }
            : { ok: false, status: 404, json: async () => ({}) }));
        try {
            const failed = await post(`${H}/lorebase/decisions`, {
                source: 'custom',
                apiUrl: 'https://jev.example.com/api',
                model: 'jev',
                state: 'Scene text',
                questions: { e1: { type: 'noul', instructions: 'Need lighthouse?' } },
            });
            expect(failed.status).toBe(500);
            expect((await failed.json()).error).toMatch(/upstream down|503/i);
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('serves sources and Vectra initialization locally', async () => {
        const sources = await builtinFetch(`${H}/sources`, { method: 'GET' });
        expect(sources.ok).toBe(true);
        expect((await sources.json()).sources).toEqual(expect.arrayContaining(['custom', 'electronhub', 'transformers']));

        const init = await post(`${H}/backend/init/vectra`, {});
        expect(init.ok).toBe(true);
        expect(await init.json()).toMatchObject({ success: true, backend: 'vectra' });
    });

    it.each([
        ['custom', 'embedding_custom_url', 'embedding_custom_model', 'https://embed.example/v1'],
        ['electronhub', 'embedding_electronhub_url', 'embedding_electronhub_model', 'https://hub.example/v1'],
    ])('embeds a %s batch through the WebView OpenAI-compatible provider', async (source, urlField, modelField, url) => {
        resetHostSecretProbe();
        const settings = extension_settings.vecttauri;
        const fields = ['embedding_provider', urlField, modelField];
        const saved = Object.fromEntries(fields.map(field => [field, settings[field]]));
        Object.assign(settings, {
            embedding_provider: source,
            [urlField]: url,
            [modelField]: 'text-embedding-test',
        });
        const calls = [];
        const realFetch = globalThis.fetch;
        globalThis.fetch = async (endpoint, init) => {
            // The key comes from the secret slot, as after the legacy-settings drain.
            if (String(endpoint).includes('/api/secrets/find')) {
                return { ok: true, status: 200, json: async () => ({ value: 'test-key' }), text: async () => '{"value":"test-key"}' };
            }
            calls.push({ endpoint: String(endpoint), init });
            const body = {
                object: 'list',
                // Providers may reorder; the client-side helper must restore input order.
                data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }],
            };
            return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
        };
        try {
            const response = await post(`${H}/batch-embeddings`, { texts: ['a', 'b'], source, model: 'text-embedding-test' });
            expect(response.ok).toBe(true);
            expect((await response.json()).embeddings).toEqual([[1, 0], [0, 1]]);
            expect(calls).toHaveLength(1);
            expect(calls[0].endpoint).toBe(`${url}/embeddings`);
            expect(JSON.parse(calls[0].init.body)).toMatchObject({ input: ['a', 'b'], model: 'text-embedding-test' });
        } finally {
            globalThis.fetch = realFetch;
            for (const field of fields) {
                if (saved[field] === undefined) delete settings[field];
                else settings[field] = saved[field];
            }
        }
    });

    it('refuses batch embeddings for sources the shim cannot embed', async () => {
        const response = await post(`${H}/batch-embeddings`, { texts: ['a'], source: 'transformers' });
        expect(response.status).toBe(501);
        const invalid = await post(`${H}/batch-embeddings`, { texts: [], source: 'custom' });
        expect(invalid.status).toBe(400);
    });

    it('supports get-embedding and batch-embeddings with body.apiUrl, body.model, and URL normalization', async () => {
        const calls = [];
        const realFetch = globalThis.fetch;
        globalThis.fetch = vi.fn(async (endpoint, init) => {
            calls.push({ endpoint: String(endpoint), body: JSON.parse(init.body) });
            return {
                ok: true,
                status: 200,
                json: async () => ({ data: [{ index: 0, embedding: [0.5, 0.5] }] }),
                text: async () => JSON.stringify({ data: [{ index: 0, embedding: [0.5, 0.5] }] }),
            };
        });
        try {
            const single = await post(`${H}/get-embedding`, {
                text: 'hello', source: 'llamacpp', apiUrl: 'http://127.0.0.1:8080/v1', model: 'nomic',
            });
            expect(single.ok).toBe(true);
            expect((await single.json()).embedding).toEqual([0.5, 0.5]);
            expect(calls[0].endpoint).toBe('http://127.0.0.1:8080/v1/embeddings');
            expect(calls[0].body).toEqual({ input: ['hello'], model: 'nomic' });

            const exactUrl = await post(`${H}/batch-embeddings`, {
                texts: ['world'], source: 'koboldcpp', apiUrl: 'http://127.0.0.1:5001/custom/embeddings', model: 'bge',
            });
            expect(exactUrl.ok).toBe(true);
            expect(calls[1].endpoint).toBe('http://127.0.0.1:5001/custom/embeddings');
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('redacts masked keys from Custom embedding errors via serverFailureText', async () => {
        resetHostSecretProbe();
        const settings = extension_settings.vecttauri;
        settings.embedding_custom_url = 'https://embed.example/v1';
        settings.embedding_custom_model = 'm';
        const realFetch = globalThis.fetch;
        globalThis.fetch = vi.fn(async (url) => {
            if (String(url).includes('/api/secrets/find')) {
                return { ok: true, status: 200, json: async () => ({ value: 'sk-real-secret' }), text: async () => '' };
            }
            return {
                ok: false,
                status: 401,
                statusText: 'Unauthorized',
                text: async () => 'Incorrect API key provided: sk-real***cret',
            };
        });
        try {
            const res = await post(`${H}/batch-embeddings`, { texts: ['hi'], source: 'custom' });
            expect(res.status).toBe(502);
            const data = await res.json();
            expect(data.error).toMatch(/refused the API key/i);
            expect(data.error).not.toContain('sk-real');
        } finally {
            globalThis.fetch = realFetch;
            delete settings.embedding_custom_url;
            delete settings.embedding_custom_model;
        }
    });

    it('keeps an over-long input 400 readable in the summary, without echoing the provider body', async () => {
        resetHostSecretProbe();
        const settings = extension_settings.vecttauri;
        settings.embedding_custom_url = 'https://embed.example/v1';
        settings.embedding_custom_model = 'm';
        const realFetch = globalThis.fetch;
        globalThis.fetch = vi.fn(async (url) => {
            if (String(url).includes('/api/secrets/find')) {
                return { ok: true, status: 200, json: async () => ({ value: 'sk-real-secret' }), text: async () => '' };
            }
            return {
                ok: false,
                status: 400,
                statusText: 'Bad Request',
                text: async () => '{"error":{"message":"This model\'s maximum context length is 8192 tokens. However, you requested 9000 tokens."}}',
            };
        });
        try {
            const res = await post(`${H}/batch-embeddings`, { texts: ['hi'], source: 'custom' });
            expect(res.status).toBe(502);
            const data = await res.json();
            expect(data.error).toMatch(/400 Bad Request \(the server says the input is too long\)/i);
            expect(data.error).not.toContain('9000');
        } finally {
            globalThis.fetch = realFetch;
            delete settings.embedding_custom_url;
            delete settings.embedding_custom_model;
        }
    });

    it('includes timings in handleQuery and lets delete overtake slow insert on Vectra', async () => {
        const realFetch = globalThis.fetch;
        let releaseNativeInsert;
        globalThis.fetch = vi.fn(async (url) => {
            if (String(url).includes('/api/vector/insert')) {
                await new Promise(resolve => { releaseNativeInsert = resolve; });
            }
            return { ok: true, status: 200, text: async () => '', json: async () => ({}) };
        });
        try {
            const slowInsert = post(`${H}/chunks/insert`, {
                collectionId: 'c-timings', source: 'transformers', model: 'm',
                items: [{ hash: 'h1', text: 'one', index: 0, vector: [1, 0] }],
            });
            await vi.waitFor(() => expect(releaseNativeInsert).toBeTypeOf('function'));
            const delPromise = post(`${H}/chunks/delete`, { collectionId: 'c-timings', hashes: ['h1'] });
            releaseNativeInsert();
            expect((await slowInsert).ok).toBe(true);
            expect((await delPromise).ok).toBe(true);

            const listed = await (await post(`${H}/chunks/list`, { collectionId: 'c-timings' })).json();
            expect(listed.items).toHaveLength(0);

            await post(`${H}/chunks/insert`, {
                collectionId: 'c-timings', source: 'custom', model: 'm',
                items: [{ hash: 'h2', text: 'two', index: 0, vector: [1, 0] }],
            });
            const q = await (await post(`${H}/chunks/query`, {
                collectionId: 'c-timings', queryVector: [1, 0], topK: 5,
            })).json();
            expect(q.timings).toMatchObject({ embedMs: null });
            expect(q.timings.queryMs).toBeTypeOf('number');
        } finally {
            globalThis.fetch = realFetch;
        }
    });
});

describe('builtin shim Standard retrieval', () => {
    let realFetch;

    beforeEach(() => {
        resetBuiltinStoreProbe();
        realFetch = globalThis.fetch;
    });

    afterEach(() => {
        globalThis.fetch = realFetch;
    });

    it('embeds only the client-side items that arrive without a vector, and persists the vector', async () => {
        resetHostSecretProbe();
        const settings = extension_settings.vecttauri;
        const saved = {
            embedding_custom_url: settings.embedding_custom_url,
            embedding_custom_model: settings.embedding_custom_model,
        };
        Object.assign(settings, {
            embedding_custom_url: 'https://embed.example/v1',
            embedding_custom_model: 'test-embed',
        });
        const embeddingBodies = [];
        const nativeCalls = [];
        globalThis.fetch = async (url, init) => {
            if (String(url).includes('/api/secrets/find')) {
                return { ok: true, status: 200, json: async () => ({ value: 'test-key' }), text: async () => '{"value":"test-key"}' };
            }
            if (String(url).endsWith('/embeddings')) {
                const body = JSON.parse(init.body);
                embeddingBodies.push(body);
                const payload = {
                    data: body.input.map((text, index) => ({ index, embedding: [text.length, index + 1] })),
                };
                return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
            }
            nativeCalls.push(String(url));
            return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        };
        try {
            const response = await post(`${H}/chunks/insert`, {
                collectionId: 'similharity_standard_insert', source: 'custom', model: 'test-embed',
                items: [
                    { hash: 'a', text: 'alpha', index: 0, metadata: {} },
                    { hash: 'b', text: 'beta', index: 1, vector: [9, 9], metadata: {} },
                ],
            });
            expect(response.ok).toBe(true);
            expect(embeddingBodies).toHaveLength(1);
            expect(embeddingBodies[0].input).toEqual(['alpha']);
            expect(nativeCalls).toHaveLength(0);

            const list = await (await post(`${H}/chunks/list`, { collectionId: 'similharity_standard_insert', includeVectors: true })).json();
            const vectors = Object.fromEntries(list.items.map(item => [item.hash, item.vector]));
            expect(vectors.a).toEqual([5, 1]);
            expect(vectors.b).toEqual([9, 9]);
        } finally {
            for (const [field, value] of Object.entries(saved)) {
                if (value === undefined) delete settings[field];
                else settings[field] = value;
            }
        }
    });

    it('scores stored client-side vectors with cosine and makes no native query', async () => {
        const nativeCalls = [];
        globalThis.fetch = async (url) => {
            nativeCalls.push(String(url));
            return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        };

        await post(`${H}/chunks/insert`, {
            collectionId: 'similharity_standard_cosine', source: 'custom', model: 'm',
            items: [
                { hash: 'a', text: 'a dragon attacked', index: 0, vector: [1, 0], metadata: { keywords: ['dragon'] } },
                { hash: 'b', text: 'the weather was pleasant', index: 1, vector: [0, 1], metadata: { keywords: ['weather'] } },
            ],
        });
        nativeCalls.length = 0;

        const data = await (await post(`${H}/chunks/query`, {
            collectionId: 'similharity_standard_cosine', topK: 2, threshold: 0, source: 'custom',
            queryVector: [1, 0], searchText: 'dragon attack',
        })).json();

        expect(data.success).toBe(true);
        expect(data.results[0].hash).toBe('a');
        expect(data.results[0].score).toBeCloseTo(1, 5);
        expect(data.results[0].keywordBoosted).toBeFalsy();
        expect(nativeCalls).toHaveLength(0);
    });

    it('falls through to the native query when records carry no vectors, joins metadata, and keeps the native scores', async () => {
        const nativeBodies = [];
        globalThis.fetch = async (url, init) => {
            if (String(url).includes('/api/vector/query')) {
                nativeBodies.push(JSON.parse(init.body));
                const payload = { hashes: ['b', 'a'], metadata: [{}, {}], scores: [0.7, 0.68] };
                return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
            }
            return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        };

        await post(`${H}/chunks/insert`, {
            collectionId: 'similharity_standard_native', source: 'transformers', model: 'm',
            items: [
                { hash: 'a', text: 'a dragon attacked', index: 0, metadata: { keywords: ['dragon'] } },
                { hash: 'b', text: 'the weather was pleasant', index: 1, metadata: { keywords: ['weather'] } },
            ],
        });

        const data = await (await post(`${H}/chunks/query`, {
            collectionId: 'similharity_standard_native', topK: 2, threshold: 0, source: 'transformers', model: 'm',
            queryVector: [1, 0], searchText: 'dragon attack',
        })).json();

        expect(nativeBodies).toHaveLength(1);
        expect(nativeBodies[0]).toMatchObject({
            collectionId: 'similharity_standard_native',
            searchText: 'dragon attack',
            source: 'transformers',
        });
        expect(data.success).toBe(true);
        expect(data.scoresSynthetic).toBe(false);
        // The native order and scores, b (0.7) then a (0.68): a keyword of the search text lifts nothing here.
        expect(data.results.map(item => [item.hash, item.score])).toEqual([['b', 0.7], ['a', 0.68]]);
        expect(data.results.find(item => item.hash === 'b').text).toBe('the weather was pleasant');
    });

    it('fails clearly when a query vector meets vector-less records and there is no searchText', async () => {
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });

        await post(`${H}/chunks/insert`, {
            collectionId: 'similharity_standard_vectorless', source: 'transformers', model: 'm',
            items: [{ hash: 'a', text: 'alpha', index: 0, metadata: {} }],
        });

        const response = await post(`${H}/chunks/query`, {
            collectionId: 'similharity_standard_vectorless', topK: 2, queryVector: [1, 0],
        });

        expect(response.status).toBe(400);
        expect((await response.json()).error).toMatch(/no vectors/i);
    });

    // TauriTavern refuses a KoboldCPP insert that carries no embeddings: the WebView embeds the texts it can, the
    // built-in store keeps the vectors, and cosine scores them, as for a client-side source.
    it('indexes KoboldCPP items without vectors through the WebView embeddings and the store, with no native insert', async () => {
        const embeddingBodies = [];
        const nativeCalls = [];
        globalThis.fetch = async (url, init) => {
            if (String(url).endsWith('/v1/embeddings')) {
                const body = JSON.parse(init.body);
                embeddingBodies.push(body);
                const payload = { data: body.input.map((text, index) => ({ index, embedding: [text.length, 1] })) };
                return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
            }
            nativeCalls.push(String(url));
            return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        };

        const collectionId = 'similharity_standard_kobold_embed';
        const response = await post(`${H}/chunks/insert`, {
            collectionId, source: 'koboldcpp', model: 'kobold-embed', apiUrl: 'http://127.0.0.1:5001',
            items: [
                { hash: 'a', text: 'alpha', index: 0, metadata: {} },
                { hash: 'b', text: 'beta', index: 1, metadata: {} },
            ],
        });
        expect(response.ok).toBe(true);
        expect(nativeCalls).toEqual([]);
        expect(embeddingBodies).toEqual([{ input: ['alpha', 'beta'], model: 'kobold-embed' }]);

        const listed = await (await post(`${H}/chunks/list`, { collectionId, includeVectors: true })).json();
        expect(listed.items.map(item => [item.hash, item.vector])).toEqual([['a', [5, 1]], ['b', [4, 1]]]);

        const queried = await (await post(`${H}/chunks/query`, {
            collectionId, source: 'koboldcpp', model: 'kobold-embed', topK: 1, queryVector: [5, 1],
        })).json();
        expect(queried.results[0].hash).toBe('a');
        expect(queried.results[0].score).toBeCloseTo(1, 5);
        expect(nativeCalls).toEqual([]);
    });

    it('still sends a KoboldCPP insert that carries vectors to the host, embeddings included', async () => {
        const nativeBodies = [];
        const embeddingCalls = [];
        globalThis.fetch = async (url, init) => {
            const body = JSON.parse(init.body);
            if (String(url).endsWith('/v1/embeddings')) {
                embeddingCalls.push(body);
                return { ok: true, status: 200, json: async () => ({ data: body.input.map((_, index) => ({ index, embedding: [1, 2] })) }), text: async () => '{}' };
            }
            nativeBodies.push({ url: String(url), body });
            return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        };

        await post(`${H}/chunks/insert`, {
            collectionId: 'similharity_standard_kobold_vectors', source: 'koboldcpp', model: 'kobold-embed',
            apiUrl: 'http://127.0.0.1:5001',
            items: [{ hash: 'a', text: 'alpha', index: 0, vector: [1, 2], metadata: {} }],
        });
        expect(embeddingCalls).toEqual([]);
        expect(nativeBodies).toHaveLength(1);
        expect(nativeBodies[0]).toMatchObject({
            url: expect.stringContaining('/api/vector/insert'),
            body: { collectionId: 'similharity_standard_kobold_vectors', embeddings: { alpha: [1, 2] } },
        });
    });

    it('leaves any other source without vectors on the native insert path', async () => {
        const nativeBodies = [];
        globalThis.fetch = async (url, init) => {
            if (String(url).endsWith('/v1/embeddings')) throw new Error('unexpected WebView embedding');
            nativeBodies.push({ url: String(url), body: JSON.parse(init.body) });
            return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        };

        await post(`${H}/chunks/insert`, {
            collectionId: 'similharity_standard_other_source', source: 'llamacpp', model: 'm', apiUrl: 'http://127.0.0.1:8080',
            items: [{ hash: 'a', text: 'alpha', index: 0, metadata: {} }],
        });
        expect(nativeBodies).toHaveLength(1);
        expect(nativeBodies[0].body).toMatchObject({ collectionId: 'similharity_standard_other_source' });
        expect(nativeBodies[0].body.embeddings).toBeUndefined();
    });
});

describe('builtin shim batched record loads', () => {
    const COL = 'similharity_batched';
    let realFetch;
    let tracking;

    const hashOf = (i) => `h${String(i).padStart(3, '0')}`;
    const expectedHashes = Array.from({ length: 200 }, (_, i) => hashOf(i));

    // A TT store whose reads wait a macrotask and record the peak number in
    // flight, so a parallel (sliced) load is observable next to a sequential one.
    // `holdNextRead` parks the next read until released, holding a load open
    // deterministically while a write lands.
    function delayedStore() {
        const data = new Map();
        tracking = { inFlight: 0, max: 0, calls: 0, holdNextRead: false, onHeldRead: null, releaseRead: null };
        const slot = (ns) => { if (!data.has(ns)) data.set(ns, new Map()); return data.get(ns); };
        const read = async (produce) => {
            tracking.inFlight += 1;
            tracking.calls += 1;
            tracking.max = Math.max(tracking.max, tracking.inFlight);
            try {
                if (tracking.holdNextRead) {
                    tracking.holdNextRead = false;
                    tracking.onHeldRead?.();
                    await new Promise(resolve => { tracking.releaseRead = resolve; });
                }
                await new Promise(resolve => setTimeout(resolve, 1));
                return produce();
            } finally {
                tracking.inFlight -= 1;
            }
        };
        return {
            setJson: async ({ namespace, key, value }) => { slot(namespace).set(key, value); },
            getJson: async ({ namespace, key }) => read(() => slot(namespace).get(key) ?? null),
            tryGetJson: async ({ namespace, key }) => read(() => {
                const ns = slot(namespace);
                return ns.has(key) ? { found: true, value: ns.get(key) } : { found: false };
            }),
            deleteJson: async ({ namespace, key }) => { slot(namespace).delete(key); },
            listKeys: async ({ namespace }) => Array.from(slot(namespace).keys()),
        };
    }

    async function seed200() {
        const r = await post(`${H}/chunks/insert`, {
            collectionId: COL, source: 'transformers', model: 'm',
            items: expectedHashes.map((hash, i) => ({ hash, text: `chunk ${i}`, index: i, vector: [1, 0], metadata: {} })),
        });
        expect((await r.json()).inserted).toBe(200);
    }

    const resetTracking = () => { tracking.inFlight = 0; tracking.max = 0; tracking.calls = 0; };

    const seedOne = async (collectionId) => {
        const r = await post(`${H}/chunks/insert`, {
            collectionId, source: 'transformers', model: 'm',
            items: [{ hash: 'x1', text: `in ${collectionId}`, index: 0, vector: [1], metadata: {} }],
        });
        expect((await r.json()).inserted).toBe(1);
    };
    const listCol = async (collectionId) => (await (await post(`${H}/chunks/list`, { collectionId })).json());

    beforeEach(() => {
        resetBuiltinStoreProbe();
        realFetch = globalThis.fetch;
        globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
        vi.stubGlobal('window', { __TAURITAVERN__: { api: { extension: { store: delayedStore() } } } });
    });

    afterEach(() => {
        globalThis.fetch = realFetch;
        vi.unstubAllGlobals();
        resetBuiltinStoreProbe();
        delete extension_settings.vecttauri.builtin_collection_cache_max;
    });

    it('loads a 200-chunk collection through chunks/list in parallel slices, sorted as before', async () => {
        await seed200();
        resetTracking();

        const data = await (await post(`${H}/chunks/list`, { collectionId: COL })).json();

        expect(data.success).toBe(true);
        expect(data.items.map(i => i.hash)).toEqual(expectedHashes);
        expect(tracking.max).toBeGreaterThanOrEqual(8);
    });

    it('does not cache a load a write landed during, and still completes it', async () => {
        await seed200();
        resetTracking();

        let readHeldResolve;
        const readHeld = new Promise(resolve => { readHeldResolve = resolve; });
        tracking.onHeldRead = readHeldResolve;
        tracking.holdNextRead = true;
        const first = post(`${H}/chunks/list`, { collectionId: COL });
        await readHeld;

        // A write lands while the load is held open.
        await post(`${H}/chunks/insert`, {
            collectionId: COL, source: 'transformers', model: 'm',
            items: [{ hash: 'h200', text: 'chunk 200', index: 200, vector: [1, 0], metadata: {} }],
        });
        tracking.releaseRead();

        const firstData = await (await first).json();
        expect(firstData.items).toHaveLength(200);

        resetTracking();
        const second = await (await post(`${H}/chunks/list`, { collectionId: COL })).json();
        // The interrupted load was not cached: this list re-reads the store and sees the write.
        expect(tracking.calls).toBeGreaterThan(0);
        expect(second.items.map(i => i.hash)).toEqual([...expectedHashes, 'h200']);
    });

    it('fetches explicitly requested hashes in parallel slices on a cold cache, in request order', async () => {
        await seed200();
        resetTracking();

        const requested = [...expectedHashes].reverse();
        const data = await (await post(`${H}/chunks/list`, { collectionId: COL, hashes: requested })).json();

        expect(data.items.map(i => i.hash)).toEqual(requested);
        expect(data.items[0].text).toBe('chunk 199');
        expect(tracking.max).toBeGreaterThanOrEqual(8);
    });

    it('batches a 200-item insert: parallel store reads, merged metadata, fill-only poinçon kept', async () => {
        await seed200();
        resetTracking();

        const r = await post(`${H}/chunks/insert`, {
            collectionId: COL, source: 'transformers', model: 'other-model',
            items: expectedHashes.map((hash, i) => ({ hash, text: `updated ${i}`, index: i, vector: [1, 0], metadata: { fresh: true } })),
        });
        expect((await r.json()).inserted).toBe(200);
        expect(tracking.max).toBeGreaterThanOrEqual(8);

        const data = await (await post(`${H}/chunks/list`, { collectionId: COL })).json();
        expect(data.items).toHaveLength(200);
        expect(data.items[0]).toMatchObject({ hash: 'h000', text: 'updated 0' });
        expect(data.items[0].metadata).toMatchObject({ embeddingModel: 'm', fresh: true });
        // Carried-vector items keep their own poinçon; the body's model only fills gaps.
        expect(data.items.every(i => i.metadata.embeddingModel === 'm')).toBe(true);
    });

    it('stores the last item when one batch repeats a hash (String-keyed)', async () => {
        const r = await post(`${H}/chunks/insert`, {
            collectionId: COL, source: 'transformers', model: 'm',
            items: [
                { hash: 42, text: 'first', index: 0, vector: [1, 0], metadata: {} },
                { hash: '42', text: 'second', index: 0, vector: [1, 0], metadata: {} },
            ],
        });
        expect((await r.json()).inserted).toBe(2);

        const data = await (await post(`${H}/chunks/list`, { collectionId: COL })).json();
        expect(data.items).toHaveLength(1);
        expect(data.items[0].text).toBe('second');
    });

    it('reads existing records from the warm cache on insert, issuing no store reads', async () => {
        await post(`${H}/chunks/insert`, {
            collectionId: COL, source: 'transformers', model: 'm',
            items: [
                { hash: 'w1', text: 'one', index: 0, vector: [1], metadata: { keep: 'yes' } },
                { hash: 'w2', text: 'two', index: 1, vector: [1], metadata: { keep: 'yes' } },
            ],
        });
        await post(`${H}/chunks/list`, { collectionId: COL }); // warms the record cache
        resetTracking();

        await post(`${H}/chunks/insert`, {
            collectionId: COL, source: 'transformers', model: 'm',
            items: [
                { hash: 'w1', text: 'one v2', index: 0, vector: [1], metadata: { fresh: 1 } },
                { hash: 'w2', text: 'two v2', index: 1, vector: [1], metadata: { fresh: 1 } },
            ],
        });
        expect(tracking.calls).toBe(0);

        const data = await (await post(`${H}/chunks/list`, { collectionId: COL })).json();
        expect(data.items.map(i => i.text)).toEqual(['one v2', 'two v2']);
        expect(data.items[0].metadata).toMatchObject({ keep: 'yes', fresh: 1 });
    });

    it('merges pre-existing store metadata on a cold-cache insert', async () => {
        await post(`${H}/chunks/insert`, {
            collectionId: COL, source: 'transformers', model: 'm',
            items: [{ hash: 'c1', text: 'orig', index: 0, vector: [1, 0], metadata: { keep: 1, embeddingModel: 'orig-model', embeddingSource: 'orig-src' } }],
        });
        resetTracking();

        await post(`${H}/chunks/insert`, {
            collectionId: COL, source: 'transformers', model: 'new-model',
            items: [{ hash: 'c1', text: 'orig', index: 0, vector: [1, 0], metadata: { fresh: 2 } }],
        });
        expect(tracking.calls).toBeGreaterThan(0); // cache cold: existing record read from the store

        const data = await (await post(`${H}/chunks/list`, { collectionId: COL })).json();
        expect(data.items).toHaveLength(1);
        expect(data.items[0].metadata).toMatchObject({ keep: 1, fresh: 2, embeddingModel: 'orig-model', embeddingSource: 'orig-src' });
    });

    it('bounds the collection cache: loading A, B, C with max 2 evicts A, B stays cached', async () => {
        extension_settings.vecttauri.builtin_collection_cache_max = 2;
        await seedOne('lru_a');
        await seedOne('lru_b');
        await seedOne('lru_c');
        await listCol('lru_a');
        await listCol('lru_b');
        await listCol('lru_c');

        resetTracking();
        await listCol('lru_b');
        expect(tracking.calls).toBe(0); // B still cached: no store reads

        resetTracking();
        await listCol('lru_a');
        expect(tracking.calls).toBeGreaterThan(0); // A was evicted: re-reads the store
    });

    it('touching a cached collection protects it from eviction (LRU order)', async () => {
        extension_settings.vecttauri.builtin_collection_cache_max = 2;
        await seedOne('lru_a');
        await seedOne('lru_b');
        await seedOne('lru_c');
        await listCol('lru_b');
        await listCol('lru_a');
        await listCol('lru_b'); // touch B: now most-recently used
        await listCol('lru_c'); // evicts the oldest — A, not B

        resetTracking();
        await listCol('lru_b');
        expect(tracking.calls).toBe(0);

        resetTracking();
        await listCol('lru_a');
        expect(tracking.calls).toBeGreaterThan(0);
    });

    it('clamps builtin_collection_cache_max to 1..16 and falls back to 4 on garbage', async () => {
        const setMax = (v) => {
            extension_settings.vecttauri.builtin_collection_cache_max = v;
            resetBuiltinStoreProbe(); // clears the cache via the epoch
        };
        await seedOne('lru_a');
        await seedOne('lru_b');
        await seedOne('lru_c');
        await seedOne('lru_d');
        await seedOne('lru_e');

        for (const v of [0, -3]) { // both clamp to 1: loading B evicts A
            setMax(v);
            await listCol('lru_a');
            await listCol('lru_b');
            resetTracking();
            await listCol('lru_a');
            expect(tracking.calls, `max=${v}`).toBeGreaterThan(0);
        }

        setMax(999); // clamps to 16: nothing evicted
        await listCol('lru_a');
        await listCol('lru_b');
        await listCol('lru_c');
        resetTracking();
        await listCol('lru_a');
        await listCol('lru_b');
        await listCol('lru_c');
        expect(tracking.calls).toBe(0);

        // Garbage, and an emptied field (null or ''), fall back to the default 4, not to the floor of 1.
        for (const v of ['junk', null, '']) {
            setMax(v);
            await listCol('lru_a');
            await listCol('lru_b');
            await listCol('lru_c');
            await listCol('lru_d');
            resetTracking();
            await listCol('lru_a');
            await listCol('lru_d');
            expect(tracking.calls, `max=${JSON.stringify(v)}`).toBe(0); // four fit under the default
            await listCol('lru_e'); // fifth evicts B, the least recently used
            resetTracking();
            await listCol('lru_b');
            expect(tracking.calls, `max=${JSON.stringify(v)}`).toBeGreaterThan(0);
        }
    });

    it('losing a cache entry to eviction does not lose a still-queued insert', async () => {
        extension_settings.vecttauri.builtin_collection_cache_max = 1;
        await seedOne('lru_x');
        await seedOne('lru_y');
        await listCol('lru_x'); // caches X

        // Hold the first insert's native call open, so the second insert queues behind it.
        const stubbedFetch = globalThis.fetch;
        let releaseInsert;
        let insertEntered = false;
        globalThis.fetch = async (url) => {
            if (String(url).includes('/api/vector/insert') && !insertEntered) {
                insertEntered = true;
                await new Promise(resolve => { releaseInsert = resolve; });
            }
            return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        };
        try {
            const slow = post(`${H}/chunks/insert`, {
                collectionId: 'lru_x', source: 'transformers', model: 'm',
                items: [{ hash: 'x2', text: 'slow', index: 1, vector: [1], metadata: {} }],
            });
            await vi.waitFor(() => expect(insertEntered).toBe(true));
            const queued = post(`${H}/chunks/insert`, {
                collectionId: 'lru_x', source: 'transformers', model: 'm',
                items: [{ hash: 'x3', text: 'queued', index: 2, vector: [1], metadata: {} }],
            });

            await listCol('lru_y'); // caching Y (max 1) evicts X while its inserts are in flight

            releaseInsert();
            expect((await slow).ok).toBe(true);
            expect((await queued).ok).toBe(true);
        } finally {
            globalThis.fetch = stubbedFetch;
        }

        const data = await listCol('lru_x');
        expect(data.items.map(i => i.text)).toEqual(['in lru_x', 'slow', 'queued']);
    });
});

// The rules of TauriTavern's vector_service.rs (SourceContext::from_request): a source it does not know is refused, and a
// server the user runs is named by its URL, which is part of where its vectors are kept.
describe('deleting and editing on Standard, on a host that answers as TauriTavern does', () => {
    const KNOWN = ['transformers', 'openrouter', 'electronhub', 'ollama', 'llamacpp', 'vllm', 'koboldcpp'];
    const NEEDS_URL = ['ollama', 'llamacpp', 'vllm', 'koboldcpp'];
    const URL_FIELD = { apiUrl: 'http://127.0.0.1:11434' };
    let realFetch;
    let native;

    const scopeOf = body => JSON.stringify([body.collectionId, body.source, body.model, body.apiUrl ?? '']);
    const refuse = message => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: true, message }) });
    const patchText = (hash, body) => builtinFetch(`${H}/chunks/${hash}/text`, { method: 'PATCH', body: JSON.stringify(body) });
    const listed = async collectionId => (await (await post(`${H}/chunks/list`, { collectionId })).json()).items.map(item => item.text);

    beforeEach(() => {
        resetBuiltinStoreProbe();
        native = new Map();
        realFetch = globalThis.fetch;
        globalThis.fetch = async (url, init) => {
            const body = JSON.parse(init.body);
            if (!KNOWN.includes(body.source)) return refuse(`Unknown vector source: ${body.source}`);
            if (NEEDS_URL.includes(body.source) && !body.apiUrl) return refuse('apiUrl is required');
            if (body.source === 'koboldcpp' && !body.model) return refuse('model is required');
            if (body.source === 'koboldcpp' && body.items && !body.embeddings) return refuse('KoboldCpp embeddings and reported model are required');
            const kept = native.get(scopeOf(body)) ?? new Set();
            if (String(url).endsWith('/insert')) body.items.forEach(item => kept.add(item.hash));
            if (String(url).endsWith('/delete')) body.hashes.forEach(hash => kept.delete(hash));
            native.set(scopeOf(body), kept);
            return { ok: true, status: 200, text: async () => '' };
        };
    });
    afterEach(() => { globalThis.fetch = realFetch; });

    const CASES = [
        ['transformers', {}], ['openrouter', {}], ['ollama', URL_FIELD], ['llamacpp', URL_FIELD], ['vllm', URL_FIELD],
        ['custom', URL_FIELD], ['electronhub', {}],
    ];
    const itemsOf = () => [
        { hash: 1, text: 'forget me', index: 0, vector: [1, 0], metadata: {} }, { hash: 2, text: 'keep me', index: 1, vector: [0, 1], metadata: {} },
    ];

    it.each([...CASES, ['koboldcpp', URL_FIELD]])('deletes a memory on %s, from the store and from the host', async (source, fields) => {
        const request = { collectionId: `c-del-${source}`, source, model: 'm', ...fields };
        expect((await post(`${H}/chunks/insert`, { ...request, items: itemsOf() })).ok).toBe(true);
        const answer = await post(`${H}/chunks/delete`, { ...request, hashes: [1] });
        expect(await answer.json()).toEqual({ success: true, deleted: 1 });
        expect(await listed(request.collectionId)).toEqual(['keep me']);
        expect([...native.values()].flatMap(kept => [...kept])).not.toContain(1);
    });

    it.each(CASES)('replaces a memory\'s text on %s, leaving no copy of the old one', async (source, fields) => {
        const request = { collectionId: `c-edit-${source}`, source, model: 'm', ...fields };
        await post(`${H}/chunks/insert`, { ...request, items: itemsOf() });
        const answer = await patchText(1, { ...request, text: 'new words', vector: [1, 1] });
        expect(answer.ok).toBe(true);
        expect((await listed(request.collectionId)).sort()).toEqual(['keep me', 'new words']);
        expect([...native.values()].flatMap(kept => [...kept])).not.toContain(1);
    });

    it('deletes on a KoboldCPP profile that names no model, under which the host can hold nothing', async () => {
        const collectionId = 'c-del-kobold-no-model';
        await post(`${H}/chunks/insert`, { collectionId, source: 'transformers', model: 'm', items: itemsOf() });
        expect((await post(`${H}/chunks/delete`, { collectionId, source: 'koboldcpp', model: '', ...URL_FIELD, hashes: [1] })).ok).toBe(true);
        expect(await listed(collectionId)).toEqual(['keep me']);
    });

    it('still fails, and keeps the memory, when the host refuses the deletion', async () => {
        const request = { collectionId: 'c-del-refused', source: 'ollama', model: 'm', ...URL_FIELD };
        await post(`${H}/chunks/insert`, { ...request, items: itemsOf() });
        const answer = await post(`${H}/chunks/delete`, { ...request, apiUrl: undefined, hashes: [1] });
        expect(answer.ok).toBe(false);
        expect(await listed(request.collectionId)).toEqual(['forget me', 'keep me']);
    });
});
