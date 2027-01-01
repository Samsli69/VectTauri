/**
 * Changing the Qdrant host/port/URL in the settings panel must reset the backend (finding M1 / Phase 0 T4):
 * the registry instance is recreated and re-initialized with the new settings, so writes go to the new server
 * instead of the old one. The panel wiring lives in a testable core
 * (src/features/settings-panel/qdrant-connection-core.js); the tokenizer sentinel cache
 * (src/features/vector-backend/tokenizer-lock.js) must not share an entry between two servers for one collection.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({
    root: { vecttauri: { qdrant_host: '127.0.0.1', qdrant_port: 6333, qdrant_use_cloud: false, qdrant_url: '' } },
    instances: [],
    failInitialization: false,
}));

vi.mock('../src/sillytavern/settings.js', () => ({
    extension_settings: host.root,
    saveSettingsDebounced: vi.fn(),
}));
vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: vi.fn(() => ({})) }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { error: vi.fn(), warn: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn() },
}));
vi.mock('../src/features/vector-backend/builtin-transport.js', () => ({
    installBuiltinSimilharityTransport: vi.fn(),
}));
vi.mock('../src/features/vector-backend/standard.js', () => ({
    StandardBackend: class FakeStandardBackend {
        async initialize() {}
        async healthCheck() { return true; }
    },
}));
vi.mock('../src/features/vector-backend/qdrant.js', () => ({
    QdrantBackend: class FakeQdrantBackend {
        constructor() { host.instances.push(this); }
        async initialize(settings) {
            this.initSettings = settings;
            if (host.failInitialization) throw new Error('connect ECONNREFUSED 127.0.0.1:6343');
        }
        async healthCheck() { return true; }
    },
    setInsertedCollectionRegistrar: vi.fn(),
}));

const { reinitializeQdrantBackend } = await import('../src/features/settings-panel/qdrant-connection-core.js');
const { resetBackendHealth, initializeBackend } = await import('../src/features/vector-backend/backend-registry.js');
const { fetchCollectionMetadata, invalidateCollectionMetadata, clearCollectionMetadataCache } =
    await import('../src/features/vector-backend/tokenizer-lock.js');

const COLLECTION = 'vf_eventbase_qdrant_heron';

const qdrantSettings = (overrides = {}) => ({
    vector_backend: 'qdrant', qdrant_host: '127.0.0.1', qdrant_port: 6333, qdrant_use_cloud: false, qdrant_url: '',
    ...overrides,
});

beforeEach(() => {
    vi.clearAllMocks();
    host.instances.length = 0;
    host.failInitialization = false;
    host.root.vecttauri = { qdrant_host: '127.0.0.1', qdrant_port: 6333, qdrant_use_cloud: false, qdrant_url: '' };
    resetBackendHealth();
    clearCollectionMetadataCache();
});

describe('reinitializeQdrantBackend (the reset sequence a host/port/URL change runs)', () => {
    it('resets the qdrant registry entry, clears the sentinel cache, then re-initializes with the new settings', async () => {
        const settings = qdrantSettings({ qdrant_port: 6343 });
        const deps = {
            resetBackendHealth: vi.fn(),
            clearCollectionMetadataCache: vi.fn(),
            initializeBackend: vi.fn(async () => ({})),
        };

        const result = await reinitializeQdrantBackend(settings, deps);

        expect(deps.resetBackendHealth).toHaveBeenCalledWith('qdrant');
        expect(deps.clearCollectionMetadataCache).toHaveBeenCalledTimes(1);
        expect(deps.initializeBackend).toHaveBeenCalledWith('qdrant', settings, false);
        expect(deps.resetBackendHealth.mock.invocationCallOrder[0])
            .toBeLessThan(deps.initializeBackend.mock.invocationCallOrder[0]);
        expect(result).toEqual({ reinitialized: true });
    });

    it('still resets on a connection change while another backend is selected, without initializing Qdrant', async () => {
        const deps = {
            resetBackendHealth: vi.fn(),
            clearCollectionMetadataCache: vi.fn(),
            initializeBackend: vi.fn(async () => ({})),
        };

        const result = await reinitializeQdrantBackend(qdrantSettings({ vector_backend: 'standard' }), deps);

        expect(deps.resetBackendHealth).toHaveBeenCalledWith('qdrant');
        expect(deps.initializeBackend).not.toHaveBeenCalled();
        expect(result).toEqual({ reinitialized: false });
    });

    it('treats a null return from initializeBackend as a failure the panel can surface', async () => {
        // Real registry contract with throwOnFail=false: an init/health failure
        // logs a warn and returns null — it never throws. The core must turn
        // that null into a visible failure, not a reported success.
        const deps = {
            resetBackendHealth: vi.fn(),
            clearCollectionMetadataCache: vi.fn(),
            initializeBackend: vi.fn(async () => null),
        };

        await expect(reinitializeQdrantBackend(qdrantSettings({ qdrant_port: 6343 }), deps))
            .rejects.toThrow(/failed to initialize/i);
        expect(deps.resetBackendHealth).toHaveBeenCalledWith('qdrant');
    });

    it('recreates the registry instance, initialized with the new connection settings', async () => {
        const before = await initializeBackend('qdrant', qdrantSettings(), false);
        expect(host.instances).toHaveLength(1);

        const moved = qdrantSettings({ qdrant_port: 6343 });
        const result = await reinitializeQdrantBackend(moved, {
            resetBackendHealth,
            clearCollectionMetadataCache,
            initializeBackend: (name, settings, throwOnFail) => initializeBackend(name, settings, throwOnFail),
        });

        expect(result).toEqual({ reinitialized: true });
        expect(host.instances).toHaveLength(2);
        expect(host.instances[1]).not.toBe(before);
        expect(host.instances[1].initSettings.qdrant_port).toBe(6343);
        // The registry now serves the recreated instance, not the pre-change one.
        expect(await initializeBackend('qdrant', moved, false)).toBe(host.instances[1]);
    });

    it('surfaces a real registry failure instead of reporting success when the new server is unreachable', async () => {
        const before = await initializeBackend('qdrant', qdrantSettings(), false);
        expect(host.instances).toHaveLength(1);

        host.failInitialization = true;
        const moved = qdrantSettings({ qdrant_port: 6343 });
        await expect(reinitializeQdrantBackend(moved, {
            resetBackendHealth,
            clearCollectionMetadataCache,
            initializeBackend: (name, settings, throwOnFail) => initializeBackend(name, settings, throwOnFail),
        })).rejects.toThrow(/failed to initialize/i);

        // The failed re-init was attempted with the new settings, and the
        // registry neither serves it nor resurrects the pre-change instance.
        expect(host.instances).toHaveLength(2);
        expect(host.instances[1]).not.toBe(before);
        expect(host.instances[1].initSettings.qdrant_port).toBe(6343);
        expect(await initializeBackend('qdrant', moved, false)).toBeNull();
    });
});

describe('tokenizer sentinel cache across Qdrant servers', () => {
    function stubSentinelReads(modes) {
        let index = 0;
        vi.stubGlobal('fetch', vi.fn(async () => ({
            ok: true,
            json: async () => ({ payload: { cjk_tokenizer_mode: modes[Math.min(index++, modes.length - 1)] } }),
        })));
        return () => index;
    }

    it('does not share a cached sentinel between two servers for the same collection', async () => {
        const reads = stubSentinelReads(['jieba', 'intl']);

        expect(await fetchCollectionMetadata(COLLECTION)).toEqual({ cjk_tokenizer_mode: 'jieba' });
        expect(await fetchCollectionMetadata(COLLECTION)).toEqual({ cjk_tokenizer_mode: 'jieba' });
        expect(reads()).toBe(1);

        host.root.vecttauri.qdrant_port = 6343;
        expect(await fetchCollectionMetadata(COLLECTION)).toEqual({ cjk_tokenizer_mode: 'intl' });
        expect(reads()).toBe(2);

        host.root.vecttauri.qdrant_port = 6333;
        expect(await fetchCollectionMetadata(COLLECTION)).toEqual({ cjk_tokenizer_mode: 'jieba' });
        expect(reads()).toBe(2);
    });

    it('treats a cloud URL with and without a trailing slash as the same server', async () => {
        const reads = stubSentinelReads(['jieba', 'intl']);
        host.root.vecttauri = { qdrant_use_cloud: true, qdrant_url: 'https://cluster.example:6333', qdrant_host: '127.0.0.1', qdrant_port: 6333 };

        expect(await fetchCollectionMetadata(COLLECTION)).toEqual({ cjk_tokenizer_mode: 'jieba' });
        host.root.vecttauri.qdrant_url = 'https://cluster.example:6333/';
        expect(await fetchCollectionMetadata(COLLECTION)).toEqual({ cjk_tokenizer_mode: 'jieba' });
        expect(reads()).toBe(1);

        host.root.vecttauri.qdrant_url = 'https://other.example:6333';
        expect(await fetchCollectionMetadata(COLLECTION)).toEqual({ cjk_tokenizer_mode: 'intl' });
        expect(reads()).toBe(2);
    });

    it('invalidateCollectionMetadata forgets the collection on every server, and clear forgets all', async () => {
        const reads = stubSentinelReads(['jieba', 'intl', 'jieba_tw', 'intl']);

        await fetchCollectionMetadata(COLLECTION);
        host.root.vecttauri.qdrant_port = 6343;
        await fetchCollectionMetadata(COLLECTION);
        expect(reads()).toBe(2);

        invalidateCollectionMetadata(COLLECTION);
        expect(await fetchCollectionMetadata(COLLECTION)).toEqual({ cjk_tokenizer_mode: 'jieba_tw' });

        clearCollectionMetadataCache();
        expect(await fetchCollectionMetadata(COLLECTION)).toEqual({ cjk_tokenizer_mode: 'intl' });
        expect(reads()).toBe(4);
    });

    it('does not cache an absent sentinel, so the first write stamps a lock the next read sees (VEC-02)', async () => {
        let payload = null;
        const read = vi.fn(async () => ({ ok: true, json: async () => ({ payload }) }));
        vi.stubGlobal('fetch', read);

        expect(await fetchCollectionMetadata(COLLECTION, 'tenant-a')).toBeNull();
        payload = { cjk_tokenizer_mode: 'intl' };
        expect(await fetchCollectionMetadata(COLLECTION, 'tenant-a')).toEqual({ cjk_tokenizer_mode: 'intl' });
        expect(read).toHaveBeenCalledTimes(2);
    });

    it('invalidates one tenant sentinel without dropping another tenant\'s cached lock (VEC-02)', async () => {
        const read = vi.fn(async (_url, init) => {
            const body = JSON.parse(init.body);
            const tenant = body.filters?.content_type;
            return { ok: true, json: async () => ({ payload: { cjk_tokenizer_mode: tenant === 'tenant-a' ? 'jieba' : 'intl' } }) };
        });
        vi.stubGlobal('fetch', read);

        expect(await fetchCollectionMetadata('vecttauri_main', 'tenant-a')).toEqual({ cjk_tokenizer_mode: 'jieba' });
        expect(await fetchCollectionMetadata('vecttauri_main', 'tenant-b')).toEqual({ cjk_tokenizer_mode: 'intl' });
        invalidateCollectionMetadata('vecttauri_main', 'tenant-a');
        expect(await fetchCollectionMetadata('vecttauri_main', 'tenant-a')).toEqual({ cjk_tokenizer_mode: 'jieba' });
        expect(read).toHaveBeenCalledTimes(3);
        // tenant-b's entry stayed cached.
        expect(await fetchCollectionMetadata('vecttauri_main', 'tenant-b')).toEqual({ cjk_tokenizer_mode: 'intl' });
        expect(read).toHaveBeenCalledTimes(3);
    });
});
