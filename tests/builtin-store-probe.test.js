/**
 * Builtin store hardening (Phase 0 T9; findings M7 + R4):
 *   - M7: the settings-backed global* functions mutate extension_settings, so they must persist it
 *     (saveSettingsDebounced) like registerCollection does — otherwise a restart loses registry writes
 *     that no other writer happened to save.
 *   - R4: the TauriTavern store probe must not lose the `api.extension.store` candidate when the
 *     `api.chat()` factory throws, and must not cache a null resolution for the session's lifetime:
 *     only positive resolutions are cached, so a store that appears late is still found.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: {} },
}));
// builtin-store reads the settings through the facade, which the host's script.js serves.
vi.mock('../src/sillytavern/settings.js', () => ({
    extension_settings: { vecttauri: {} },
    saveSettings: vi.fn(),
    saveSettingsDebounced: vi.fn(),
}));

import { extension_settings, saveSettingsDebounced } from '../src/sillytavern/settings.js';
import {
    globalSetJson,
    globalGetJson,
    globalDeleteJson,
    storeSetJson,
    storeGetJson,
    storeDeleteJson,
    storeListKeys,
    storeDropNamespace,
    parallelInSlices,
    resetBuiltinStoreProbe,
    sanitizeStoreComponent,
} from '../src/features/vector-backend/builtin-store.js';

function ttStoreFake() {
    const data = new Map();
    return {
        data,
        setJson: vi.fn(async ({ namespace, key, value }) => { data.set(`${namespace}/${key}`, value); }),
        getJson: vi.fn(async ({ namespace, key }) => data.get(`${namespace}/${key}`) ?? null),
        deleteJson: vi.fn(async ({ namespace, key }) => { data.delete(`${namespace}/${key}`); }),
        listKeys: vi.fn(async ({ namespace }) => [...data.keys()]
            .filter(entry => entry.startsWith(`${namespace}/`))
            .map(entry => entry.slice(namespace.length + 1))),
    };
}

beforeEach(() => {
    resetBuiltinStoreProbe();
    vi.clearAllMocks();
    extension_settings.vecttauri = {};
});

afterEach(() => {
    vi.unstubAllGlobals();
    resetBuiltinStoreProbe();
});

describe('global registry persistence (M7)', () => {
    it('globalSetJson persists settings via saveSettingsDebounced', async () => {
        await globalSetJson('__vecttauri_registry', 'col1', { chunkCount: 3 });

        expect(saveSettingsDebounced).toHaveBeenCalledTimes(1);
        await expect(globalGetJson('__vecttauri_registry', 'col1')).resolves.toEqual({ chunkCount: 3 });
    });

    it('globalDeleteJson persists settings via saveSettingsDebounced', async () => {
        await globalSetJson('__vecttauri_registry', 'col1', { chunkCount: 3 });
        saveSettingsDebounced.mockClear();

        await globalDeleteJson('__vecttauri_registry', 'col1');

        expect(saveSettingsDebounced).toHaveBeenCalledTimes(1);
        await expect(globalGetJson('__vecttauri_registry', 'col1')).resolves.toBeNull();
    });
});

describe('TT store probe (R4)', () => {
    it('keeps the extension.store candidate when the chat() factory throws', async () => {
        const store = ttStoreFake();
        vi.stubGlobal('window', {
            __TAURITAVERN__: {
                api: {
                    extension: { store },
                    chat: vi.fn(async () => { throw new Error('chat factory unavailable'); }),
                },
            },
        });

        await storeSetJson('chunkmeta::col', 'hash1', { text: 'x' });

        expect(store.setJson).toHaveBeenCalledTimes(1);
        await expect(storeGetJson('chunkmeta::col', 'hash1')).resolves.toEqual({ text: 'x' });
    });

    it('does not cache a null resolution for life: an API appearing after the first call is found', async () => {
        // First call: no TauriTavern API at all → settings fallback.
        vi.stubGlobal('window', {});
        await storeSetJson('ns', 'early', { n: 1 });
        await expect(storeGetJson('ns', 'early')).resolves.toEqual({ n: 1 });

        // The API appears later (late host init): the next call must re-probe and find it.
        const store = ttStoreFake();
        vi.stubGlobal('window', { __TAURITAVERN__: { api: { extension: { store } } } });

        await storeSetJson('ns', 'late', { n: 2 });

        expect(store.setJson).toHaveBeenCalledWith(
            expect.objectContaining({ key: 'late', value: { n: 2 } }),
        );
        await expect(storeGetJson('ns', 'late')).resolves.toEqual({ n: 2 });
    });
});

describe('settings fallback persistence and Tauri split-brain guard', () => {
    it('fallback writes outside TauriTavern persist settings like the global functions do', async () => {
        vi.stubGlobal('window', {});
        await storeSetJson('ns', 'k', { n: 1 });
        expect(saveSettingsDebounced).toHaveBeenCalledTimes(1);

        saveSettingsDebounced.mockClear();
        await storeDeleteJson('ns', 'k');
        expect(saveSettingsDebounced).toHaveBeenCalledTimes(1);
        await expect(storeGetJson('ns', 'k')).resolves.toBeNull();
    });

    it('while TauriTavern runs, an unresolved store refuses writes instead of splitting data into settings', async () => {
        vi.stubGlobal('window', { __TAURI_RUNNING__: true });

        await expect(storeSetJson('chunkmeta::col', 'hash1', { text: 'x' })).rejects.toThrow(/store/i);
        await expect(storeDeleteJson('chunkmeta::col', 'hash1')).rejects.toThrow(/store/i);
        await expect(storeListKeys('chunkmeta::col')).rejects.toThrow(/store/i);
        expect(extension_settings.vecttauri.builtinStores).toBeUndefined();
        expect(saveSettingsDebounced).not.toHaveBeenCalled();

        // Once the host store appears, the same calls go through it.
        const store = ttStoreFake();
        vi.stubGlobal('window', {
            __TAURI_RUNNING__: true,
            __TAURITAVERN__: { api: { extension: { store } } },
        });
        await storeSetJson('chunkmeta::col', 'hash1', { text: 'x' });
        expect(store.setJson).toHaveBeenCalledTimes(1);
        await expect(storeGetJson('chunkmeta::col', 'hash1')).resolves.toEqual({ text: 'x' });
    });
});

describe('storeDropNamespace batching', () => {
    it('deletes 200 keys in parallel slices and empties the namespace', async () => {
        const data = new Map();
        let inFlight = 0;
        let max = 0;
        const store = {
            setJson: async ({ namespace, key, value }) => { data.set(`${namespace}/${key}`, value); },
            getJson: async ({ namespace, key }) => data.get(`${namespace}/${key}`) ?? null,
            deleteJson: async ({ namespace, key }) => {
                inFlight += 1;
                max = Math.max(max, inFlight);
                try {
                    await new Promise(resolve => setTimeout(resolve, 1));
                    data.delete(`${namespace}/${key}`);
                } finally {
                    inFlight -= 1;
                }
            },
            listKeys: async ({ namespace }) => [...data.keys()]
                .filter(k => k.startsWith(`${namespace}/`))
                .map(k => k.slice(namespace.length + 1)),
        };
        vi.stubGlobal('window', { __TAURITAVERN__: { api: { extension: { store } } } });

        for (let i = 0; i < 200; i++) await storeSetJson('chunkmeta::col', `h${i}`, { n: i });

        await storeDropNamespace('chunkmeta::col');

        expect(max).toBeGreaterThanOrEqual(8);
        await expect(storeListKeys('chunkmeta::col')).resolves.toEqual([]);
    });
});

// A read that failed must not look like an entry that is not there: listing and export would go on with part of the
// data missing. Absence is still null, and an empty store — where getJson may refuse a missing entry — still starts.
describe('telling an absent entry from an unreadable one', () => {
    const stubStore = (store) => {
        vi.stubGlobal('window', { __TAURITAVERN__: { api: { extension: { store } } } });
        return store;
    };

    it('retries a read that fails once and returns the value the second attempt finds', async () => {
        const store = stubStore(ttStoreFake());
        store.getJson.mockRejectedValueOnce(new Error('store busy')).mockResolvedValue({ text: 'kept' });

        await expect(storeGetJson('chunkmeta::col', 'hash1')).resolves.toEqual({ text: 'kept' });
        expect(store.getJson).toHaveBeenCalledTimes(2);
    });

    it('throws after two failed reads rather than reporting the entry as absent', async () => {
        const store = stubStore(ttStoreFake());
        store.data.set(`${sanitizeStoreComponent('chunkmeta::col')}/hash1`, { text: 'kept' });
        store.getJson.mockRejectedValue(new Error('store locked'));

        await expect(storeGetJson('chunkmeta::col', 'hash1')).rejects.toThrow(/could not read .*hash1.*store locked/);
        expect(store.getJson).toHaveBeenCalledTimes(2);
    });

    it('reads a missing entry as null when getJson refuses it on an empty store', async () => {
        const store = stubStore(ttStoreFake());
        store.getJson.mockRejectedValue(new Error('Extension store entry not found'));

        await expect(storeGetJson('chunkmeta::col', 'missing')).resolves.toBeNull();
        expect(store.listKeys).toHaveBeenCalled();
    });

    it('takes tryGetJson\'s found flag as absence without falling through to getJson', async () => {
        const store = stubStore(ttStoreFake());
        store.tryGetJson = vi.fn(async () => ({ found: false }));

        await expect(storeGetJson('chunkmeta::col', 'missing')).resolves.toBeNull();
        expect(store.tryGetJson).toHaveBeenCalledTimes(1);
        expect(store.getJson).not.toHaveBeenCalled();
    });
});

describe('parallelInSlices failure settling', () => {
    it('settles the whole slice before propagating a rejection, and launches no later slice', async () => {
        // 'a' fails at once (a synchronous throw, as a store write can); 'b' is a held
        // sibling in the same slice; 'c' sits in the next slice.
        let releaseSibling;
        const siblingGate = new Promise(resolve => { releaseSibling = resolve; });
        const launched = [];
        const boom = new Error('write failed');

        const promise = parallelInSlices(['a', 'b', 'c'], 2, (value) => {
            launched.push(value);
            if (value === 'a') throw boom;
            if (value === 'b') return siblingGate.then(() => 'B');
            return Promise.resolve('C');
        });
        let settled = false;
        promise.then(() => { settled = true; }, () => { settled = true; });

        // Give the failing sibling every chance to settle the slice early.
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(launched).toEqual(['a', 'b']); // both slice members launched (async-wrapped), next slice not yet
        expect(settled).toBe(false); // the held sibling is still in flight: nothing may settle yet

        releaseSibling();
        await expect(promise).rejects.toBe(boom); // the first rejection in input order propagates
        expect(settled).toBe(true);
        expect(launched).toEqual(['a', 'b']); // the later slice never launched
    });

    it('keeps input-order results on success, empty input included', async () => {
        await expect(parallelInSlices([1, 2, 3], 2, async v => v * 10)).resolves.toEqual([10, 20, 30]);
        await expect(parallelInSlices([], 2, async v => v)).resolves.toEqual([]);
    });
});

// TauriTavern refuses to delete an entry that is not there: a deletion cut halfway could then never be finished.
describe('deleting an entry the host no longer has', () => {
    const failing = (keys) => {
        const store = ttStoreFake();
        store.deleteJson = vi.fn(async () => { throw new Error('Extension store entry not found: ns:main/k1'); });
        store.listKeys = vi.fn(keys);
        vi.stubGlobal('window', { __TAURITAVERN__: { api: { extension: { store } } } });
    };

    it('is done already when the host lists no such key', async () => {
        failing(async () => ['k2']);
        await expect(storeDeleteJson('ns', 'k1')).resolves.toBeUndefined();
    });

    it('fails when the entry is still there, or when the host cannot tell', async () => {
        failing(async () => ['k1', 'k2']);
        await expect(storeDeleteJson('ns', 'k1')).rejects.toThrow(/entry not found/);
        resetBuiltinStoreProbe();
        failing(async () => { throw new Error('locked'); });
        await expect(storeDeleteJson('ns', 'k1')).rejects.toThrow(/entry not found/);
        resetBuiltinStoreProbe();
        failing(async () => null);
        await expect(storeDeleteJson('ns', 'k1')).rejects.toThrow(/entry not found/);
    });
});
