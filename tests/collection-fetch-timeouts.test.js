/**
 * The collection plugin reads that used to hang forever (collection-loader.js): plugin discovery, the
 * corrupted-collections cleanup's list and purges, and the vectors-folder purge all carry a 60 s
 * AbortSignal.timeout (aligned on the built-in Qdrant path's REQUEST_TIMEOUT_MS), so a Similharity
 * endpoint that never answers fails bounded instead of leaving the caller waiting. Vitest's fake
 * timers do not drive AbortSignal.timeout (measured), so the bounded-error case stubs it with a
 * controller signal on the same 60 000 ms the code asked for, captured and asserted.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: { collections: {} } },
    getContext: vi.fn(() => ({})),
}));

vi.mock('../../../../../script.js', () => ({
    characters: [],
    getRequestHeaders: vi.fn(() => ({})),
    saveSettingsDebounced: vi.fn(),
    getCurrentChatId: vi.fn(() => null),
}));

vi.mock('../src/features/vector-backend/vector-api.js', () => ({
    getSavedHashes: vi.fn(),
    queryCollection: vi.fn(),
    purgeVectorIndex: vi.fn(),
}));

vi.mock('../src/sillytavern/log.js', () => ({
    log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), enabled: () => false },
}));

vi.mock('../src/shared/similharity-plugin.js', () => ({
    checkPluginAvailable: vi.fn(async () => true),
    isPluginDetected: vi.fn(() => true),
    resetPluginAvailableCache: vi.fn(),
}));

// SillyTavern modules the feature barrels reach; nothing this test runs uses them.
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../../../../textgen-settings.js', () => ({}));

import { extension_settings } from '../../../../extensions.js';
import {
    cleanupCorruptedCollections, deleteVectorsFolder, discoverExistingCollections,
} from '../src/features/collections/collection-loader.js';

const SETTINGS = { vector_backend: 'standard', embedding_provider: 'transformers' };
const STACKED_ID = 'vectravf_eventbase_vectra_wren_harbor_keeper_1f0c2d9e';

beforeEach(() => {
    extension_settings.vecttauri = { collections: {} };
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    delete global.fetch;
});

describe('collection plugin fetches are bounded', () => {
    it('plugin discovery sends its collections read with an abort signal', async () => {
        global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ success: true, collections: [] }) }));

        await discoverExistingCollections(SETTINGS);

        expect(global.fetch).toHaveBeenCalledTimes(1);
        const [url, init] = global.fetch.mock.calls[0];
        expect(url).toBe('/api/plugins/similharity/collections');
        expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it('the corrupted-collections cleanup sends its list and each purge with an abort signal', async () => {
        global.fetch = vi.fn(async url => (String(url).endsWith('/collections')
            ? { ok: true, json: async () => ({ success: true, collections: [{ id: STACKED_ID, backend: 'standard', source: 'transformers', chunkCount: 3 }] }) }
            : { ok: true, json: async () => ({ success: true }) }));

        const result = await cleanupCorruptedCollections();

        expect(result.purged).toEqual([{ key: `standard:${STACKED_ID}`, ok: true }]);
        expect(global.fetch.mock.calls.map(([url]) => url)).toEqual([
            '/api/plugins/similharity/collections', '/api/plugins/similharity/chunks/purge',
        ]);
        for (const [, init] of global.fetch.mock.calls) expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it('(d) a hanging endpoint fails with the timeout error, bounded by the 60 s the code asked for', async () => {
        vi.useFakeTimers();
        const timeoutsAsked = [];
        vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
            timeoutsAsked.push(ms);
            const controller = new AbortController();
            setTimeout(() => controller.abort(Object.assign(new Error('TimeoutError'), { name: 'TimeoutError' })), ms);
            return controller.signal;
        });
        global.fetch = vi.fn((url, init) => new Promise((_, reject) => {
            init.signal.addEventListener('abort', () => reject(init.signal.reason));
        }));

        const call = deleteVectorsFolder();
        const assertion = expect(call).rejects.toMatchObject({ name: 'TimeoutError' });
        await vi.advanceTimersByTimeAsync(60_000);
        await assertion;

        expect(timeoutsAsked).toEqual([60_000]);
    });
});
