/**
 * Unit tests for WebView OpenRouter embeddings in builtin-embedding.js.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: {} },
}));
vi.mock('\0sillytavern-host:/script.js', () => ({
    getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
}));
vi.mock('\0sillytavern-host:/scripts/extensions.js', () => ({
    extension_settings: { vecttauri: {} },
}));
vi.mock('\0sillytavern-host:/extensions.js', () => ({
    extension_settings: { vecttauri: {} },
}));

import { extension_settings } from '../../../../extensions.js';
import {
    CLIENT_SIDE_SOURCES,
    canEmbedInWebView,
    embedTextsInWebView,
} from '../src/features/vector-backend/builtin-embedding.js';
import { clearEmbeddingCache } from '../src/features/vector-backend/embedding-cache.js';
import { KEY_SLOTS, rememberBuiltinKey } from '../src/features/vector-backend/builtin-credentials.js';
import { resetBuiltinStoreProbe } from '../src/features/vector-backend/builtin-store.js';

describe('builtin-embedding (OpenRouter)', () => {
    const realFetch = globalThis.fetch;

    beforeEach(() => {
        clearEmbeddingCache();
        resetBuiltinStoreProbe();
        extension_settings.vecttauri = {};
        vi.unstubAllGlobals();
    });

    afterEach(() => {
        globalThis.fetch = realFetch;
        vi.unstubAllGlobals();
    });

    it('includes openrouter in WEBVIEW_SOURCES but not CLIENT_SIDE_SOURCES', () => {
        expect(canEmbedInWebView('openrouter')).toBe(true);
        expect(CLIENT_SIDE_SOURCES).not.toContain('openrouter');
    });

    it('throws 501 when no OpenRouter key is available in local store or host', async () => {
        globalThis.fetch = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({}) }));
        await expect(embedTextsInWebView(['hello'], {
            source: 'openrouter',
            model: 'openai/text-embedding-3-large',
        })).rejects.toMatchObject({ status: 501 });
    });

    it('throws 400 when no OpenRouter model is configured', async () => {
        await expect(embedTextsInWebView(['hello'], { source: 'openrouter' }))
            .rejects.toMatchObject({ status: 400 });
    });

    it('embeds batches of 32 with Authorization Bearer key, sorts by index, and enforces redirect: error', async () => {
        const memory = new Map();
        vi.stubGlobal('window', {
            __TAURI_RUNNING__: true,
            __TAURITAVERN__: {
                api: {
                    extension: {
                        store: {
                            setJson: vi.fn(async ({ namespace, key, value }) => { memory.set(`${namespace}:${key}`, value); }),
                            tryGetJson: vi.fn(async ({ namespace, key }) => (
                                memory.has(`${namespace}:${key}`)
                                    ? { found: true, value: memory.get(`${namespace}:${key}`) }
                                    : { found: false }
                            )),
                            getJson: vi.fn(),
                            deleteJson: vi.fn(),
                        },
                    },
                },
            },
        });
        await rememberBuiltinKey(KEY_SLOTS.openrouter, 'sk-or-embed-123');
        extension_settings.vecttauri.embedding_openrouter_model = 'openai/text-embedding-3-small';

        const calls = [];
        globalThis.fetch = vi.fn(async (url, init) => {
            const payload = JSON.parse(init.body);
            calls.push({ url: String(url), init, payload });
            const data = payload.input
                .map((_, index) => ({ index, embedding: [index + 1, calls.length] }))
                .reverse();
            return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({ data }),
            };
        });

        const texts = Array.from({ length: 35 }, (_, i) => `text-${i}`);
        const vectors = await embedTextsInWebView(texts, { source: 'openrouter' });

        expect(calls).toHaveLength(2);
        expect(calls[0].url).toBe('https://openrouter.ai/api/v1/embeddings');
        expect(calls[0].init.headers.Authorization).toBe('Bearer sk-or-embed-123');
        expect(calls[0].init.headers['X-Title']).toBe('VectTauri');
        expect(calls[0].init.redirect).toBe('error');
        expect(calls[0].payload).toEqual({
            input: texts.slice(0, 32),
            model: 'openai/text-embedding-3-small',
        });
        expect(calls[1].payload.input).toEqual(texts.slice(32));
        expect(vectors).toHaveLength(35);
        expect(vectors[0]).toEqual([1, 1]);
        expect(vectors[31]).toEqual([32, 1]);
        expect(vectors[32]).toEqual([1, 2]);
        expect(vectors[34]).toEqual([3, 2]);
    });

    it('sends Authorization Bearer key for Custom OpenAI-compatible endpoints (e.g. NanoGPT) and omits it when keyless', async () => {
        const memory = new Map();
        vi.stubGlobal('window', {
            __TAURI_RUNNING__: true,
            __TAURITAVERN__: {
                api: {
                    extension: {
                        store: {
                            setJson: vi.fn(async ({ namespace, key, value }) => { memory.set(`${namespace}:${key}`, value); }),
                            tryGetJson: vi.fn(async ({ namespace, key }) => (
                                memory.has(`${namespace}:${key}`)
                                    ? { found: true, value: memory.get(`${namespace}:${key}`) }
                                    : { found: false }
                            )),
                            getJson: vi.fn(),
                            deleteJson: vi.fn(),
                        },
                    },
                },
            },
        });

        const calls = [];
        globalThis.fetch = vi.fn(async (url, init) => {
            calls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
            if (url === '/api/secrets/find') return { ok: false, status: 404, json: async () => ({}) };
            return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({ data: [{ index: 0, embedding: [0.1, 0.2] }] }),
            };
        });

        // Keyless custom profile omits Authorization
        const keyless = await embedTextsInWebView(['hi'], {
            source: 'custom',
            apiUrl: 'http://127.0.0.1:8080/v1',
            model: 'local-embed',
        });
        expect(keyless).toEqual([[0.1, 0.2]]);
        const keylessCall = calls.find(c => c.url === 'http://127.0.0.1:8080/v1/embeddings');
        expect(keylessCall.headers.Authorization).toBeUndefined();

        // With stored KEY_SLOTS.custom (e.g. NanoGPT), attaches Authorization Bearer
        await rememberBuiltinKey(KEY_SLOTS.custom, 'nano-secret-key');
        const authed = await embedTextsInWebView(['hi'], {
            source: 'custom',
            apiUrl: 'https://nano-gpt.com/api/v1',
            model: 'text-embedding-3-small',
        });
        expect(authed).toEqual([[0.1, 0.2]]);
        const nanoCall = calls.find(c => c.url === 'https://nano-gpt.com/api/v1/embeddings');
        expect(nanoCall).toBeDefined();
        expect(nanoCall.headers.Authorization).toBe('Bearer nano-secret-key');
    });

    function stubTauriStore() {
        const memory = new Map();
        vi.stubGlobal('window', {
            __TAURI_RUNNING__: true,
            __TAURITAVERN__: {
                api: {
                    extension: {
                        store: {
                            setJson: vi.fn(async ({ namespace, key, value }) => { memory.set(`${namespace}:${key}`, value); }),
                            tryGetJson: vi.fn(async ({ namespace, key }) => (
                                memory.has(`${namespace}:${key}`)
                                    ? { found: true, value: memory.get(`${namespace}:${key}`) }
                                    : { found: false }
                            )),
                            getJson: vi.fn(),
                            deleteJson: vi.fn(),
                        },
                    },
                },
            },
        });
        return memory;
    }

    function embeddingFetch(calls) {
        return vi.fn(async (url, init) => {
            const target = String(url);
            if (target === '/api/secrets/find') return { ok: false, status: 404, json: async () => ({}) };
            calls.push({ url: target, headers: init.headers, body: JSON.parse(init.body) });
            return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({ data: [{ index: 0, embedding: [0.1, 0.2] }] }),
            };
        });
    }

    it('embeds Electron Hub with the key from its secret slot, never a plaintext settings key', async () => {
        stubTauriStore();
        await rememberBuiltinKey(KEY_SLOTS.electronhub, 'sk-slot-electronhub');
        extension_settings.vecttauri = {
            embedding_electronhub_url: 'https://hub.example/v1',
            embedding_electronhub_model: 'hub-embed-model',
            embedding_electronhub_api_key: 'sk-plaintext-must-not-send',
        };
        const calls = [];
        globalThis.fetch = embeddingFetch(calls);

        const vectors = await embedTextsInWebView(['electronhub slot text'], { source: 'electronhub' });

        expect(vectors).toEqual([[0.1, 0.2]]);
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe('https://hub.example/v1/embeddings');
        expect(calls[0].headers.Authorization).toBe('Bearer sk-slot-electronhub');
        expect(calls[0].body.model).toBe('hub-embed-model');
    });

    it('refuses Electron Hub embedding when only a plaintext settings key remains', async () => {
        stubTauriStore();
        extension_settings.vecttauri = {
            embedding_electronhub_url: 'https://hub.example/v1',
            embedding_electronhub_model: 'hub-embed-model',
            embedding_electronhub_api_key: 'sk-plaintext-must-not-send',
        };
        const calls = [];
        globalThis.fetch = embeddingFetch(calls);

        await expect(embedTextsInWebView(['electronhub plaintext text'], { source: 'electronhub' }))
            .rejects.toMatchObject({ status: 400 });
        expect(calls).toEqual([]);
    });

    it('treats a Custom key in its secret slot as the stored key, so the settings path (not the bare custom+URL path) runs', async () => {
        stubTauriStore();
        await rememberBuiltinKey(KEY_SLOTS.custom, 'sk-slot-custom');
        extension_settings.vecttauri = {
            embedding_custom_url: 'https://settings.example/v1',
            embedding_custom_model: 'settings-custom-model',
        };
        const calls = [];
        globalThis.fetch = embeddingFetch(calls);

        const vectors = await embedTextsInWebView(['custom slot path text'], {
            source: 'custom',
            apiUrl: 'https://profile.example/v1',
        });

        expect(vectors).toEqual([[0.1, 0.2]]);
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe('https://profile.example/v1/embeddings');
        expect(calls[0].headers.Authorization).toBe('Bearer sk-slot-custom');
        // The bare custom+URL path sends no model; the settings path sends the saved model.
        expect(calls[0].body.model).toBe('settings-custom-model');
    });

    it('sends Authorization Bearer key for vLLM OpenAI-compatible endpoints (e.g. NanoGPT)', async () => {
        const memory = new Map();
        vi.stubGlobal('window', {
            __TAURI_RUNNING__: true,
            __TAURITAVERN__: {
                api: {
                    extension: {
                        store: {
                            setJson: vi.fn(async ({ namespace, key, value }) => { memory.set(`${namespace}:${key}`, value); }),
                            tryGetJson: vi.fn(async ({ namespace, key }) => (
                                memory.has(`${namespace}:${key}`)
                                    ? { found: true, value: memory.get(`${namespace}:${key}`) }
                                    : { found: false }
                            )),
                            getJson: vi.fn(),
                            deleteJson: vi.fn(),
                        },
                    },
                },
            },
        });
        await rememberBuiltinKey(KEY_SLOTS.vllm, 'vllm-nano-key');

        const calls = [];
        globalThis.fetch = vi.fn(async (url, init) => {
            calls.push({ url: String(url), headers: init.headers });
            return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({ data: [{ index: 0, embedding: [0.3, 0.4] }] }),
            };
        });

        const vectors = await embedTextsInWebView(['hi'], {
            source: 'vllm',
            apiUrl: 'https://nano-gpt.com/api/v1',
            model: 'text-embedding-3-small',
        });
        expect(vectors).toEqual([[0.3, 0.4]]);
        expect(calls[0].url).toBe('https://nano-gpt.com/api/v1/embeddings');
        expect(calls[0].headers.Authorization).toBe('Bearer vllm-nano-key');
    });

    it('embeds a repeated text once and serves the second request from the exact cache', async () => {
        const calls = [];
        globalThis.fetch = vi.fn(async (url) => {
            calls.push(String(url));
            return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({ data: [{ index: 0, embedding: [0.5, 0.25] }] }),
            };
        });
        const body = { source: 'custom', apiUrl: 'http://127.0.0.1:8099/v1', model: 'cache-embed' };

        const first = await embedTextsInWebView(['a swipe text'], body);
        const second = await embedTextsInWebView(['  a swipe text  '], body);

        expect(first).toEqual([[0.5, 0.25]]);
        expect(second).toEqual(first);
        expect(calls).toHaveLength(1);
    });

    it('misses the cache for another text and another model, never returning the wrong vector', async () => {
        const calls = [];
        globalThis.fetch = vi.fn(async (url, init) => {
            calls.push({ url: String(url), input: JSON.parse(init.body).input });
            const vector = [calls.length];
            return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({ data: [{ index: 0, embedding: vector }] }),
            };
        });
        const body = { source: 'custom', apiUrl: 'http://127.0.0.1:8099/v1', model: 'cache-embed' };

        await embedTextsInWebView(['one text'], body);
        await embedTextsInWebView(['another text'], body);
        const otherModel = await embedTextsInWebView(['one text'], { ...body, model: 'other-embed' });

        expect(calls).toHaveLength(3);
        expect(otherModel).toEqual([[3]]);
    });
});
