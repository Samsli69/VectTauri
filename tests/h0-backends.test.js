/**
 * H0 Backends, WebView Shim, Qdrant Cloud, Standard, Embedding Cache & Corpus Stats tests.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockHostState = vi.hoisted(() => ({
    secretState: {},
    profiles: [],
    connectionManagerAvailable: false,
}));

vi.mock('../../../../../script.js', () => ({
    getRequestHeaders: vi.fn(() => ({
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'test-csrf',
    })),
    amount_gen: 200,
    max_context: 4096,
}));

vi.mock('../../../../extensions.js', () => ({
    extension_settings: {
        vecttauri: {},
    },
    getContext: () => globalThis.SillyTavern?.getContext?.() ?? {},
}));

vi.mock('../../../../secrets.js', () => ({
    SECRET_KEYS: {
        OPENROUTER: 'api_key_openrouter',
        CUSTOM: 'api_key_custom',
        VLLM: 'api_key_vllm',
        QDRANT: 'api_key_qdrant',
    },
    get secret_state() {
        return mockHostState.secretState;
    },
}));

vi.mock('../../../../openai.js', () => ({
    oai_settings: {},
}));

vi.mock('../../../../textgen-settings.js', () => ({
    textgen_types: {
        OLLAMA: 'ollama',
        VLLM: 'vllm',
        LLAMACPP: 'llamacpp',
        KOBOLDCPP: 'koboldcpp',
    },
    textgenerationwebui_settings: {
        server_urls: {
            ollama: 'http://127.0.0.1:11434',
            vllm: 'http://127.0.0.1:8000',
        },
    },
}));

vi.mock('../../../../utils.js', () => ({
    getStringHash: (str) => String(str).split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1000003, 7),
}));

vi.mock('../../../../tokenizers.js', () => ({
    getTokenCountAsync: vi.fn(async (t) => Math.ceil(String(t || '').length / 4)),
}));

vi.mock('../../../../world-info.js', () => ({
    world_names: [],
    loadWorldInfo: vi.fn(async () => ({ entries: {} })),
}));

vi.mock('../../../../user.js', () => ({
    getCurrentUserHandle: () => 'test-user',
}));

import { extension_settings } from '../../../../extensions.js';
import {
    KEY_SLOTS,
    clearCorpusStatsCache,
    clearEmbeddingCache,
    getQueryVector,
    rememberBuiltinKey,
    resolveQdrantApiKey,
} from '../src/features/vector-backend/index.js';
import { getCorpusStats } from '../src/features/vector-backend/corpus-stats.js';
import {
    embeddingFromCacheOr,
    embeddingsFromCacheOr,
} from '../src/features/vector-backend/embedding-cache.js';
import { builtinFetch } from '../src/features/vector-backend/builtin-similharity.js';
import { resetBuiltinStoreProbe, storeGetJson } from '../src/features/vector-backend/builtin-store.js';
import { resetHostSecretProbe } from '../src/features/vector-backend/builtin-credentials.js';
import { StandardBackend } from '../src/features/vector-backend/standard.js';
import { QdrantBackend } from '../src/features/vector-backend/qdrant.js';
import { checkQdrantBackend } from '../src/features/diagnostics/infrastructure-checks.js';
import { resetPluginAvailableCache } from '../src/shared/similharity-plugin.js';

function jsonRes(status, payload) {
    const raw = JSON.stringify(payload);
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: status >= 200 && status < 300 ? 'OK' : 'Error',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => JSON.parse(raw),
        text: async () => raw,
    };
}

describe('H0 Backends, Shim, Cache & Corpus Stats', () => {
    const realFetch = globalThis.fetch;
    const realWindow = globalThis.window;
    const realSillyTavern = globalThis.SillyTavern;

    beforeEach(() => {
        clearEmbeddingCache();
        clearCorpusStatsCache();
        resetBuiltinStoreProbe();
        resetHostSecretProbe();
        resetPluginAvailableCache();
        extension_settings.vecttauri = {};
        mockHostState.secretState = {};
        mockHostState.profiles = [];
        mockHostState.connectionManagerAvailable = false;
        // A running TauriTavern always answers with its extension store; the
        // settings fallback is only for non-Tauri contexts now.
        const ttData = new Map();
        const ttStore = {
            setJson: async ({ namespace, key, value }) => { ttData.set(`${namespace}/${key}`, value); },
            tryGetJson: async ({ namespace, key }) => {
                const stored = ttData.get(`${namespace}/${key}`);
                return stored === undefined ? { found: false } : { found: true, value: stored };
            },
            getJson: async ({ namespace, key }) => ttData.get(`${namespace}/${key}`) ?? null,
            deleteJson: async ({ namespace, key }) => { ttData.delete(`${namespace}/${key}`); },
            listKeys: async ({ namespace }) => [...ttData.keys()]
                .filter(id => id.startsWith(`${namespace}/`))
                .map(id => id.slice(namespace.length + 1)),
        };
        globalThis.window = {
            __TAURI_RUNNING__: true,
            __TAURITAVERN__: { api: { extension: { store: ttStore } } },
            location: { origin: 'http://127.0.0.1:8000' },
        };
        globalThis.SillyTavern = {
            getContext: () => ({
                name1: 'Alice',
                extensionSettings: {
                    disabledExtensions: mockHostState.connectionManagerAvailable ? [] : ['connection-manager'],
                    connectionManager: { profiles: mockHostState.profiles },
                },
                ConnectionManagerRequestService: mockHostState.connectionManagerAvailable ? {} : null,
            }),
        };
    });

    afterEach(() => {
        globalThis.fetch = realFetch;
        globalThis.window = realWindow;
        globalThis.SillyTavern = realSillyTavern;
        vi.restoreAllMocks();
    });

    describe('[P1-4] Embedding cache AbortSignal isolation, finally guard & endpoint identity', () => {
        it('cancels only the aborted subscriber when another caller awaits the same flight', async () => {
            let underlyingSignal = null;
            let resolveFetch;
            const embedFn = vi.fn((signal) => {
                underlyingSignal = signal;
                return new Promise((resolve) => {
                    resolveFetch = resolve;
                });
            });

            const ctrlA = new AbortController();
            const ctrlB = new AbortController();
            const meta = { provider: 'openrouter', model: 'embed-1', endpoint: 'https://openrouter.ai/api/v1/embeddings' };

            const promiseA = embeddingFromCacheOr('shared query', meta, embedFn, { signal: ctrlA.signal });
            const promiseB = embeddingFromCacheOr('shared query', meta, embedFn, { signal: ctrlB.signal });
            await new Promise(r => setTimeout(r, 5));

            ctrlA.abort();
            await expect(promiseA).rejects.toMatchObject({ name: 'AbortError' });
            expect(underlyingSignal.aborted).toBe(false);

            resolveFetch([0.25, 0.75]);
            await expect(promiseB).resolves.toEqual([0.25, 0.75]);
            expect(embedFn).toHaveBeenCalledTimes(1);
        });

        it('aborts the underlying request when all subscribers cancel and cleans up inFlight safely', async () => {
            let underlyingSignal = null;
            const embedFn = vi.fn((signal) => {
                underlyingSignal = signal;
                return new Promise((_, reject) => {
                    signal.addEventListener('abort', () => {
                        const err = new Error('aborted');
                        err.name = 'AbortError';
                        reject(err);
                    });
                });
            });

            const ctrlA = new AbortController();
            const ctrlB = new AbortController();
            const meta = { provider: 'openrouter', model: 'embed-1', endpoint: 'https://openrouter.ai/api/v1/embeddings' };

            const pA = embeddingFromCacheOr('cancel-both', meta, embedFn, { signal: ctrlA.signal });
            const pB = embeddingFromCacheOr('cancel-both', meta, embedFn, { signal: ctrlB.signal });
            await new Promise(r => setTimeout(r, 5));

            ctrlA.abort();
            ctrlB.abort();
            await expect(pA).rejects.toMatchObject({ name: 'AbortError' });
            await expect(pB).rejects.toMatchObject({ name: 'AbortError' });
            expect(underlyingSignal.aborted).toBe(true);

            // Subsequent call after abort starts a fresh flight cleanly
            const pNext = await embeddingFromCacheOr('cancel-both', meta, async () => [0.5, 0.5]);
            expect(pNext).toEqual([0.5, 0.5]);
        });

        it('isolates batch item failure by retrying individual texts on input error', async () => {
            const embedBatch = vi.fn(async (batch) => {
                if (batch.length > 1) {
                    throw Object.assign(new Error('invalid input on one item'), { status: 400 });
                }
                if (batch[0] === 'bad-item') {
                    throw Object.assign(new Error('bad input'), { status: 400 });
                }
                return [[0.1, 0.9]];
            });

            const meta = { provider: 'custom', model: 'm1', endpoint: 'http://localhost:1234/v1' };
            await expect(embeddingsFromCacheOr(['good-item', 'bad-item'], meta, embedBatch)).rejects.toThrow('bad input');

            // 'good-item' succeeded individually and is now served from cache without calling embedBatch again
            embedBatch.mockClear();
            const cachedGood = await embeddingsFromCacheOr(['good-item'], meta, embedBatch);
            expect(cachedGood).toEqual([[0.1, 0.9]]);
            expect(embedBatch).not.toHaveBeenCalled();
        });

        it('keys vector-api query cache by ollama/vllm URL overrides and ST connection profile URL', async () => {
            const backend = {
                embedQuery: vi.fn(async (text, s) => [Number(String(s.embedding_ollama_url || '').length), text.length]),
            };

            const baseOllama = {
                embedding_provider: 'ollama',
                embedding_ollama_model: 'nomic-embed-text',
                embedding_ollama_url_override: true,
                embedding_ollama_url: 'http://host-a:11434',
            };
            await getQueryVector(backend, 'hello world', baseOllama);
            await getQueryVector(backend, 'hello world', baseOllama);
            expect(backend.embedQuery).toHaveBeenCalledTimes(1);

            const changedOllama = {
                ...baseOllama,
                embedding_ollama_url: 'http://host-b-different:11434',
            };
            await getQueryVector(backend, 'hello world', changedOllama);
            expect(backend.embedQuery).toHaveBeenCalledTimes(2);

            // Connection profile URL mutation invalidates cache key
            mockHostState.connectionManagerAvailable = true;
            mockHostState.profiles = [
                { id: 'prof-1', name: 'Local Ollama', api: 'ollama', 'api-url': 'http://box1:11434', model: 'bge-m3' },
            ];
            globalThis.fetch = vi.fn(async (url) => {
                if (String(url).endsWith('/health')) {
                    return jsonRes(200, { status: 'ok', version: '4.0.0' });
                }
                if (String(url).endsWith('manifest.json')) {
                    return jsonRes(200, { similharity_plugin_version: '4.0.0' });
                }
                return jsonRes(404, {});
            });
            // Prime plugin probe so profile validation sees plugin >= 4.0.0 if needed
            const { checkPluginAvailable } = await import('../src/shared/similharity-plugin.js');
            await checkPluginAvailable(true);

            const profileSettings = {
                embedding_provider: 'ollama',
                embedding_connection_profile_id: 'prof-1',
            };
            await getQueryVector(backend, 'profile text', profileSettings);
            expect(backend.embedQuery).toHaveBeenCalledTimes(3);

            // Mutate the profile's URL in SillyTavern Connection Manager
            mockHostState.profiles[0]['api-url'] = 'http://box2:11434';
            await getQueryVector(backend, 'profile text', profileSettings);
            expect(backend.embedQuery).toHaveBeenCalledTimes(4);
        });

        it('avoids double caching in builtin get-embedding / batch-embeddings routes', async () => {
            await rememberBuiltinKey(KEY_SLOTS.openrouter, 'sk-or-test');
            let upstreamCalls = 0;
            globalThis.fetch = vi.fn(async (url, init) => {
                const path = String(url);
                if (path.startsWith('/api/plugins/similharity')) {
                    return builtinFetch(path, init);
                }
                if (path === 'https://openrouter.ai/api/v1/embeddings') {
                    upstreamCalls += 1;
                    return jsonRes(200, { data: [{ index: 0, embedding: [upstreamCalls, 0.5] }] });
                }
                return jsonRes(404, {});
            });

            // Direct calls to /get-embedding pass skipCache: true to embedSingleInWebView
            // so vector-api.js remains the single owner of the 256-entry query cache.
            const r1 = await (await builtinFetch('/api/plugins/similharity/get-embedding', {
                method: 'POST',
                body: JSON.stringify({ text: 'probe', source: 'openrouter', model: 'openai/text-embedding-3-small' }),
            })).json();
            const r2 = await (await builtinFetch('/api/plugins/similharity/get-embedding', {
                method: 'POST',
                body: JSON.stringify({ text: 'probe', source: 'openrouter', model: 'openai/text-embedding-3-small' }),
            })).json();
            expect(r1.embedding).toEqual([1, 0.5]);
            expect(r2.embedding).toEqual([2, 0.5]);
            expect(upstreamCalls).toBe(2);
        });
    });

    describe('[P1-5] Corpus stats generation invalidation race', () => {
        it('discards an in-flight sliced build when clearCorpusStatsCache fires mid-yield', async () => {
            let listCalls = 0;
            const firstBatch = Array.from({ length: 650 }, (_, idx) => ({
                hash: idx + 1,
                text: `stale document number ${idx} alpha beta`,
            }));
            const secondBatch = [
                { hash: 9001, text: 'fresh replacement document omega' },
            ];

            globalThis.fetch = vi.fn(async (url) => {
                const path = String(url);
                if (path.endsWith('manifest.json')) {
                    return jsonRes(200, { similharity_plugin_version: '4.0.0' });
                }
                if (path.endsWith('/api/plugins/similharity/health')) {
                    return jsonRes(200, { status: 'ok', version: '4.0.0' });
                }
                if (path.endsWith('/api/plugins/similharity/chunks/list')) {
                    listCalls += 1;
                    if (listCalls === 1) {
                        const channel = new MessageChannel();
                        channel.port1.onmessage = () => {
                            clearCorpusStatsCache('col_race');
                            channel.port1.close();
                        };
                        channel.port2.postMessage(null);
                        channel.port2.close();
                    }
                    return jsonRes(200, { items: listCalls === 1 ? firstBatch : secondBatch });
                }
                return jsonRes(404, {});
            });

            const settings = { vector_backend: 'standard', embedding_provider: 'transformers' };
            const staleResult = await getCorpusStats('col_race', settings);
            expect(staleResult).toBeNull();

            // Fresh call must re-fetch rather than reading stale stats from _cache
            const freshStats = await getCorpusStats('col_race', settings);
            expect(freshStats.totalDocs).toBe(1);
            expect(freshStats.documentFrequencies.has('omega')).toBe(true);
            expect(listCalls).toBe(2);
        });
    });

    describe('[P1-3], H0.2 & H0.3 StandardBackend + builtin-similharity', () => {
        it('reads nativeMeta[i].score without flagging synthetic and merges mixed-collection results', async () => {
            globalThis.fetch = vi.fn(async (url) => {
                const path = String(url);
                if (path === '/api/vector/insert') return jsonRes(200, { ok: true });
                if (path === '/api/vector/query') {
                    return jsonRes(200, {
                        hashes: [101],
                        metadata: [{ hash: 101, score: 0.82 }],
                    });
                }
                return jsonRes(404, {});
            });

            // Insert one vectorless native chunk (101) and one client-side vector chunk (202)
            await builtinFetch('/api/plugins/similharity/chunks/insert', {
                method: 'POST',
                body: JSON.stringify({
                    collectionId: 'mixed_col',
                    source: 'transformers',
                    items: [{ hash: 101, text: 'native stored chunk', index: 0, metadata: { tag: 'native' } }],
                }),
            });
            await builtinFetch('/api/plugins/similharity/chunks/insert', {
                method: 'POST',
                body: JSON.stringify({
                    collectionId: 'mixed_col',
                    source: 'custom',
                    items: [{ hash: 202, text: 'client vector chunk', index: 1, vector: [1, 0], metadata: { tag: 'client' } }],
                }),
            });

            const res = await builtinFetch('/api/plugins/similharity/chunks/query', {
                method: 'POST',
                body: JSON.stringify({
                    collectionId: 'mixed_col',
                    source: 'transformers',
                    searchText: 'chunk',
                    queryVector: [1, 0],
                    topK: 5,
                    threshold: 0.1,
                }),
            });
            const data = await res.json();
            expect(data.success).toBe(true);
            expect(data.scoresSynthetic).toBe(false);
            const byHash = new Map(data.results.map(r => [r.hash, r]));
            expect(byHash.has(101)).toBe(true);
            expect(byHash.has(202)).toBe(true);
            expect(byHash.get(101).score).toBeGreaterThanOrEqual(0.82);
        });

        it('routes getSavedHashes, parallel queryMultipleCollections, purgeAllVectorIndexes, filter/hashes listChunks & updateChunkText via shim', async () => {
            const nativeVectorCalls = [];
            globalThis.fetch = vi.fn(async (url, init) => {
                const path = String(url);
                if (path.endsWith('manifest.json')) {
                    return jsonRes(200, { similharity_plugin_version: '4.0.0' });
                }
                if (path.startsWith('/api/plugins/similharity')) {
                    return builtinFetch(path, init);
                }
                if (path.startsWith('/api/vector/')) {
                    nativeVectorCalls.push(path);
                    return jsonRes(200, {});
                }
                if (path === 'http://local-openai:8080/v1/embeddings' || path === 'http://local-openai:8080/embeddings') {
                    const body = JSON.parse(init.body);
                    const inputs = Array.isArray(body.input) ? body.input : [body.input];
                    return jsonRes(200, {
                        data: inputs.map((_, index) => ({ index, embedding: [0.6, 0.8] })),
                    });
                }
                return jsonRes(404, {});
            });

            const backend = new StandardBackend();
            await backend.initialize({ embedding_provider: 'electronhub' });
            expect(backend.pluginAvailable).toBe(true);

            // Seed chunks with metadata for H0.2 filter & hashes
            await builtinFetch('/api/plugins/similharity/chunks/insert', {
                method: 'POST',
                body: JSON.stringify({
                    collectionId: 'std_col_1',
                    source: 'electronhub',
                    items: [
                        { hash: 10, text: 'early window', index: 0, vector: [1, 0], metadata: { source_window_end: 5, role: 'npc' } },
                        { hash: 20, text: 'recent window', index: 1, vector: [0.8, 0.6], metadata: { source_window_end: 25, role: 'hero' } },
                        { hash: 30, text: 'latest window', index: 2, vector: [0, 1], metadata: { source_window_end: 40, role: 'hero' } },
                    ],
                }),
            });
            await builtinFetch('/api/plugins/similharity/chunks/insert', {
                method: 'POST',
                body: JSON.stringify({
                    collectionId: 'std_col_2',
                    source: 'electronhub',
                    items: [
                        { hash: 99, text: 'second collection chunk', index: 0, vector: [1, 0], metadata: { role: 'lore' } },
                    ],
                }),
            });

            const settings = {
                embedding_provider: 'electronhub',
                embedding_electronhub_url: 'http://local-openai:8080/v1',
                embedding_electronhub_model: 'local-embed',
                score_threshold: 0.1,
            };

            // getSavedHashes routes via /chunks/list (not /api/vector/list)
            const saved = await backend.getSavedHashes('std_col_1', settings);
            expect(saved.sort((a, b) => a - b)).toEqual([10, 20, 30]);
            expect(nativeVectorCalls).not.toContain('/api/vector/list');

            // H0.2 listChunks with filter (range + match) and targeted hashes
            const filtered = await backend.listChunks('std_col_1', settings, {
                filter: {
                    must: [
                        { key: 'source_window_end', range: { gte: 20, lt: 40 } },
                        { key: 'role', match: { value: 'hero' } },
                    ],
                },
            });
            expect(filtered.items.map(i => i.hash)).toEqual([20]);

            const byHashes = await backend.listChunks('std_col_1', settings, {
                hashes: [30, 10],
                limit: 2,
            });
            expect(byHashes.items.map(i => i.hash)).toEqual([30, 10]);

            // queryMultipleCollections uses plugin concurrently (not /api/vector/query-multi)
            const multi = await backend.queryMultipleCollections(
                ['std_col_1', 'std_col_2'],
                'window',
                5,
                0.1,
                settings,
                [1, 0],
            );
            expect(nativeVectorCalls).not.toContain('/api/vector/query-multi');
            expect(multi.std_col_1.hashes).toContain(10);
            expect(multi.std_col_2.hashes).toContain(99);

            // H0.3 updateChunkText on CLIENT_SIDE_SOURCES re-embeds and preserves metadata
            extension_settings.vecttauri = {
                ...extension_settings.vecttauri,
                embedding_electronhub_url: 'http://local-openai:8080/v1',
                embedding_electronhub_model: 'local-embed',
            };
            await rememberBuiltinKey(KEY_SLOTS.electronhub, 'sk-local');
            const editResult = await backend.updateChunkText('std_col_1', 20, 'updated hero text', {
                embedding_provider: 'electronhub',
                embedding_electronhub_url: 'http://local-openai:8080/v1',
                embedding_electronhub_model: 'local-embed',
            });
            expect(editResult.success).toBe(true);
            expect(editResult.newHash).not.toBe(20);
            const updatedStored = await storeGetJson('chunkmeta::std_col_1', editResult.newHash);
            expect(updatedStored.text).toBe('updated hero text');
            expect(updatedStored.vector).toEqual([0.6, 0.8]);
            // Lot A W2 (T2): the text edit re-embeds under the request's source, so the
            // record is stamped with that poinçon (embeddingSource only — this request
            // names no embedding model, verified in the stored record).
            expect(updatedStored.metadata).toEqual({ source_window_end: 25, role: 'hero', embeddingSource: 'electronhub' });

            // purgeAllVectorIndexes routes through /api/plugins/similharity/purge-all and clears chunkmeta + registry
            await backend.purgeAllVectorIndexes(settings);
            expect(nativeVectorCalls).toContain('/api/vector/purge-all');
            const afterPurge = await backend.getSavedHashes('std_col_1', settings);
            expect(afterPurge).toEqual([]);
        });
    });

    describe('[P0-4], [P1-1], H0.2 & H0.3 Qdrant Cloud, Tauri HTTP fallback, has_id, withPayload & RRF fusion', () => {
        it('resolves Qdrant Cloud key in checkQdrantBackend, initialize fallback, and keyStatus', async () => {
            await rememberBuiltinKey(KEY_SLOTS.qdrant, 'qdrant-cloud-secret-key');
            expect(await resolveQdrantApiKey()).toBe('qdrant-cloud-secret-key');

            const seenQdrantHeaders = [];
            let initPayloadSeen = null;

            globalThis.fetch = vi.fn(async (url, init) => {
                const path = String(url);
                if (path.startsWith('/api/plugins/similharity')) {
                    if (path === '/api/plugins/similharity/backend/init/qdrant' && init?.body) {
                        initPayloadSeen = JSON.parse(init.body);
                    }
                    return builtinFetch(path, init);
                }
                if (path.startsWith('https://example-cloud.qdrant.io:6333')) {
                    seenQdrantHeaders.push(init?.headers || {});
                    if (path.endsWith('/collections')) {
                        return jsonRes(200, { result: { collections: [] } });
                    }
                    if (path.endsWith(':6333/')) {
                        return jsonRes(200, { version: '1.16.2' });
                    }
                }
                return jsonRes(404, {});
            });

            // 1. checkQdrantBackend passes resolved Qdrant API key instead of null
            const diagResult = await checkQdrantBackend({
                vector_backend: 'qdrant',
                qdrant_use_cloud: true,
                qdrant_url: 'https://example-cloud.qdrant.io:6333',
            });
            expect(initPayloadSeen?.apiKey).toBe('qdrant-cloud-secret-key');
            expect(diagResult.status).toBe('pass');

            // 2. initialize fallback resolves key even when caller omits config.apiKey
            const initRes = await builtinFetch('/api/plugins/similharity/backend/init/qdrant', {
                method: 'POST',
                body: JSON.stringify({ url: 'https://example-cloud.qdrant.io:6333' }),
            });
            expect(initRes.ok).toBe(true);
            expect(seenQdrantHeaders.some(h => h['api-key'] === 'qdrant-cloud-secret-key')).toBe(true);

            // 3. keyStatus reports set: true from builtin credentials even when secret_state is empty
            const ks = await (await builtinFetch('/api/plugins/similharity/qdrant/key-status', { method: 'GET' })).json();
            expect(ks.set).toBe(true);
        });

        it('falls back to Tauri native HTTP fetch on CORS TypeError and omits forbidden accept-encoding header', async () => {
            await rememberBuiltinKey(KEY_SLOTS.qdrant, 'qdrant-key');
            const tauriCalls = [];
            globalThis.window.__TAURI__ = {
                http: {
                    fetch: vi.fn(async (url, init) => {
                        tauriCalls.push({ url: String(url), headers: init?.headers || {} });
                        if (String(url).endsWith('/collections')) {
                            return jsonRes(200, { result: { collections: [] } });
                        }
                        if (String(url).endsWith(':6333/')) {
                            return jsonRes(200, { version: '1.16.0' });
                        }
                        if (String(url).includes('/collections/test_col') && init?.method === 'GET') {
                            return jsonRes(200, { result: { payload_schema: {} } });
                        }
                        return jsonRes(200, { result: {} });
                    }),
                },
            };

            globalThis.fetch = vi.fn(async (url, init) => {
                const path = String(url);
                if (path.startsWith('/api/plugins/similharity')) {
                    return builtinFetch(path, init);
                }
                // Simulate WebView CORS block on external Qdrant Cloud URL
                throw new TypeError('Failed to fetch');
            });

            const initRes = await builtinFetch('/api/plugins/similharity/backend/init/qdrant', {
                method: 'POST',
                body: JSON.stringify({ url: 'https://cors-cloud.qdrant.io:6333' }),
            });
            expect(initRes.ok).toBe(true);
            expect(tauriCalls.length).toBeGreaterThan(0);

            const idxRes = await builtinFetch('/api/plugins/similharity/chunks/ensure-eventbase-indexes', {
                method: 'POST',
                body: JSON.stringify({ backend: 'qdrant', collectionId: 'test_col' }),
            });
            expect(idxRes.ok).toBe(true);
            for (const call of tauriCalls) {
                const headerKeys = Object.keys(call.headers).map(k => k.toLowerCase());
                expect(headerKeys).not.toContain('accept-encoding');
            }
        });

        it('supports H0.2 hashes (matched in the payload), H0.3 selective withPayload, and Qdrant\'s own RRF constant on Qdrant >= 1.16', async () => {
            const qdrantBodies = [];
            globalThis.fetch = vi.fn(async (url, init) => {
                const path = String(url);
                if (path.startsWith('/api/plugins/similharity')) {
                    return builtinFetch(path, init);
                }
                if (path.startsWith('http://127.0.0.1:6333')) {
                    const parsed = init?.body ? JSON.parse(init.body) : null;
                    qdrantBodies.push({ path, method: init?.method || 'GET', body: parsed });
                    if (path.endsWith('/collections')) {
                        return jsonRes(200, { result: { collections: [{ name: 'vecttauri_main' }] } });
                    }
                    if (path === 'http://127.0.0.1:6333/') {
                        return jsonRes(200, { version: '1.16.1' });
                    }
                    if (path.endsWith('/points/scroll')) {
                        return jsonRes(200, {
                            result: {
                                points: [
                                    { id: 101, payload: { hash: 101, text: 'pinned A' } },
                                    { id: 202, payload: { hash: 202, text: 'pinned B' } },
                                ],
                                next_page_offset: null,
                            },
                        });
                    }
                    if (path.endsWith('/points/search')) {
                        return jsonRes(200, {
                            result: [{ id: 101, score: 0.91, payload: { hash: 101 } }],
                        });
                    }
                    if (path.endsWith('/points/query')) {
                        return jsonRes(200, {
                            result: {
                                points: [{ id: 101, score: 0.016, payload: { hash: 101, text: 'pinned A', importance: 8 } }],
                            },
                        });
                    }
                }
                return jsonRes(404, {});
            });

            await builtinFetch('/api/plugins/similharity/backend/init/qdrant', {
                method: 'POST',
                body: JSON.stringify({ host: '127.0.0.1', port: 6333 }),
            });

            const backend = new QdrantBackend();
            const settings = {
                vector_backend: 'qdrant',
                qdrant_multitenancy: true,
                embedding_provider: 'transformers',
            };

            // H0.2: listChunks with targeted hashes filters on the payload's hash: a copy in the shared collection is
            // stored under a UUID, which a has_id clause never matches
            qdrantBodies.length = 0;
            const pinnedPage = await backend.listChunks('vf_eventbase_1', settings, {
                hashes: ['101', 202],
                limit: 2,
            });
            expect(pinnedPage.items).toHaveLength(2);
            const scrollCall = qdrantBodies.find(c => c.path.endsWith('/points/scroll'));
            expect(scrollCall.body.with_payload).toBe(true);
            expect(scrollCall.body.filter.must).toContainEqual({ key: 'hash', match: { any: [101, 202] } });

            // H0.3: getSavedHashes requests selective with_payload: ['hash']
            qdrantBodies.length = 0;
            const hashes = await backend.getSavedHashes('vf_eventbase_1', settings);
            expect(hashes).toEqual([101, 202]);
            const savedScroll = qdrantBodies.find(c => c.path.endsWith('/points/scroll'));
            expect(savedScroll.body.with_payload).toEqual(['hash']);

            // H0.3: hybridQuery leaves the RRF constant to Qdrant, as VectFox's plugin does (the RRF K box is hidden on
            // Qdrant, so the rrfK the client sends must not reach the server), and cosine lookup uses with_payload: ['hash']
            qdrantBodies.length = 0;
            const hybridRes = await builtinFetch('/api/plugins/similharity/chunks/hybrid-query', {
                method: 'POST',
                body: JSON.stringify({
                    backend: 'qdrant',
                    collectionId: 'vecttauri_main',
                    queryVector: [0.5, 0.5],
                    sparseQueryVector: { indices: [1, 2], values: [0.7, 0.3] },
                    topK: 5,
                    hybridOptions: { rrfK: 60 },
                }),
            });
            expect(hybridRes.ok).toBe(true);
            const queryCall = qdrantBodies.find(c => c.path.endsWith('/points/query'));
            expect(queryCall.body.query).toEqual({ fusion: 'rrf' });
            expect(queryCall.body.with_payload).toBe(true);
        });
    });
});
