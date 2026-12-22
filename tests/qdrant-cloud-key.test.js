/**
 * The Qdrant Cloud init path: QdrantBackend.initialize() resolves the key from
 * VectTauri's own store (the Core page's Qdrant key box copy) and passes it to
 * the built-in transport in the init config. When there is none it passes null,
 * so the transport's 403 asks the user to paste a key.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The SillyTavern host modules qdrant.js reaches, as backends.test.js mocks them.
vi.mock('../../../../../script.js', () => ({
    getRequestHeaders: vi.fn(() => ({ 'Content-Type': 'application/json' })),
}));
vi.mock('../../../../extensions.js', () => ({ extension_settings: { vecttauri: {} } }));
vi.mock('../../../../textgen-settings.js', () => ({
    textgen_types: { OLLAMA: 'ollama', LLAMACPP: 'llamacpp', VLLM: 'vllm' },
    textgenerationwebui_settings: { server_urls: {} },
}));
vi.mock('../../../../openai.js', () => ({ oai_settings: {} }));
vi.mock('../../../../secrets.js', () => ({ secret_state: {} }));
vi.mock('../src/features/embedding/providers.js', () => ({
    getModelField: vi.fn(() => null),
    getModelFromSettings: vi.fn(() => 'test-model'),
    getProviderConfig: vi.fn(() => null),
    embeddingProfileRequestFields: vi.fn(async () => ({})),
}));
vi.mock('../src/shared/constants.js', () => ({
    VECTOR_LIST_LIMIT: 10000,
    RETRIEVAL_TIMEOUT_DEFAULT_MS: 15000,
    RETRIEVAL_TIMEOUT_MIN_MS: 3000,
    RETRIEVAL_TIMEOUT_MAX_MS: 120000,
    AGENTIC_PLANNER_TIMEOUT_DEFAULT_MS: 30000,
    AGENTIC_QUERY_TIMEOUT_DEFAULT_MS: 10000,
    AGENTIC_TIMEOUT_MIN_MS: 1000,
    AGENTIC_TIMEOUT_MAX_MS: 60000,
}));
vi.mock('../src/shared/similharity-plugin.js', () => ({
    checkPluginAvailable: vi.fn(async () => false),
    resetPluginAvailableCache: vi.fn(),
    similharityStanding: vi.fn(() => ({ isFound: false, version: null, requiredVersion: '3.4.8', isCurrent: false })),
    getPluginProbe: vi.fn(() => ({ isFound: false, status: 'missing', version: null, backends: [] })),
    isSimilharityVersionBehind: vi.fn(() => false),
    PLUGIN_UPDATE_INSTRUCTIONS: 'Restart SillyTavern so it can auto-update the server plugin.',
}));

import { QdrantBackend } from '../src/features/vector-backend/qdrant.js';
import {
    KEY_SLOTS,
    forgetBuiltinKey,
    rememberBuiltinKey,
} from '../src/features/vector-backend/builtin-credentials.js';
import { resetBuiltinStoreProbe } from '../src/features/vector-backend/builtin-store.js';
import { log } from '../src/sillytavern/log.js';

const INIT_URL = '/api/plugins/similharity/backend/init/qdrant';
const CLOUD_KEY = 'qd-cloud-key-0123456789abcdef';

/** A TauriTavern window whose extension store is the given Map. */
function stubTauriStore(memory) {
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
                        getJson: vi.fn(async ({ namespace, key }) => memory.get(`${namespace}:${key}`) ?? null),
                        deleteJson: vi.fn(async ({ namespace, key }) => { memory.delete(`${namespace}:${key}`); }),
                    },
                },
            },
        },
    });
}

function cloudSettings() {
    return {
        qdrant_use_cloud: true,
        qdrant_url: 'https://cluster.cloud.qdrant.io',
        qdrant_host: null,
        qdrant_port: null,
        embedding_provider: 'transformers',
    };
}

beforeEach(() => {
    resetBuiltinStoreProbe();
    globalThis.fetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({}),
        text: async () => '',
    }));
});

afterEach(() => {
    vi.unstubAllGlobals();
    delete globalThis.fetch;
    delete globalThis.window;
});

describe('QdrantBackend.initialize on Qdrant Cloud', () => {
    it('passes the key saved by the Core page Qdrant key box to the transport', async () => {
        stubTauriStore(new Map());
        await rememberBuiltinKey(KEY_SLOTS.qdrant, CLOUD_KEY);
        const lifecycle = vi.spyOn(log, 'lifecycle').mockImplementation(() => {});

        await new QdrantBackend().initialize(cloudSettings());

        const initCall = globalThis.fetch.mock.calls.find(([url]) => url === INIT_URL);
        expect(initCall).toBeTruthy();
        const body = JSON.parse(initCall[1].body);
        expect(body).toMatchObject({
            url: 'https://cluster.cloud.qdrant.io',
            apiKey: CLOUD_KEY,
            host: null,
            port: null,
        });

        // The key travels in the config only; logs never carry it.
        expect(JSON.stringify(lifecycle.mock.calls)).not.toContain(CLOUD_KEY);
        lifecycle.mockRestore();
    });

    it('passes null when there is no key, so the transport can ask for one', async () => {
        stubTauriStore(new Map());
        await forgetBuiltinKey(KEY_SLOTS.qdrant);
        // The host lookup is the last resort: answer that it has no plaintext key.
        globalThis.fetch = vi.fn(async (url) => (
            url === '/api/secrets/find'
                ? { ok: false, status: 404, json: async () => ({}) }
                : { ok: true, status: 200, statusText: 'OK', json: async () => ({}) }
        ));

        await new QdrantBackend().initialize(cloudSettings());

        const initCall = globalThis.fetch.mock.calls.find(([url]) => url === INIT_URL);
        const body = JSON.parse(initCall[1].body);
        expect(body.apiKey).toBeNull();
        expect(JSON.stringify(globalThis.fetch.mock.calls)).not.toContain(CLOUD_KEY);
    });

    it('never logs a key or password written into the URL, which the config still carries', async () => {
        stubTauriStore(new Map());
        const spies = ['verbose', 'trace', 'lifecycle'].map(level => vi.spyOn(log, level).mockImplementation(() => {}));
        const qdrant_url = 'https://cluster.example/?api-key=SECRET123';
        await new QdrantBackend().initialize({ ...cloudSettings(), qdrant_url });
        const initCall = globalThis.fetch.mock.calls.find(([url]) => url === INIT_URL);
        expect(JSON.parse(initCall[1].body).url).toBe(qdrant_url);
        const logged = JSON.stringify(spies.map(spy => spy.mock.calls));
        expect(logged).toContain('cluster.example');
        expect(logged).not.toContain('SECRET123');
        for (const spy of spies) spy.mockRestore();
    });
});
