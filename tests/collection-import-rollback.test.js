/**
 * An import in overwrite mode is restorable (collection-export.js, Task 5): before purging, the import captures a
 * snapshot of the collection it replaces through the export read path, and on insert failure or user stop it purges
 * the partial import and reinserts that snapshot, so the original content is what remains visible. An absent
 * collection snapshots empty and the import proceeds; a real capture error aborts before anything is purged; a
 * snapshot at the export limit (50 000) refuses the purge outright. An export that reaches the limit says so:
 * `truncated: true` on the export data and a warning.
 *
 * Runs the real importCollection/exportCollection with only the backend registry and the plugin's chunks/list
 * endpoint faked; the fake backend stores what an import writes so the visible content can be asserted.
 *
 * Lot A W3: the facade's purge reports failure as `false` (it never throws), so an overwrite import whose initial
 * purge fails aborts before any insert — the original collection is no merge base. And a rollback that puts the
 * original points back also puts back the EventBase pointer deleted before the purge (marker, window size,
 * unfinished windows, tip), on insert failure and on user stop alike.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const COLLECTION_ID = 'vf_eventbase_qdrant_heron_tamsin_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';

vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: {} },
    getContext: vi.fn(() => ({ name1: 'Heron', name2: 'Tamsin', chat: [] })),
}));
vi.mock('../../../../../script.js', () => ({
    characters: [],
    saveSettingsDebounced: vi.fn(),
    getRequestHeaders: vi.fn(() => ({})),
    getCurrentChatId: vi.fn(() => 'chat.jsonl'),
}));
vi.mock('../../../../utils.js', () => ({
    getStringHash: vi.fn(text => [...text].reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) % 1000000007, 7)),
}));
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../../../../textgen-settings.js', () => ({}));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), enabled: () => false },
}));
vi.mock('../src/shared/progress-tracker.js', () => ({
    progressTracker: {
        show: vi.fn(),
        updateCurrentItem: vi.fn(),
        updateChunks: vi.fn(),
        updateProgress: vi.fn(),
        updateEmbeddingProgress: vi.fn(),
        setCancelHandler: vi.fn(),
        clearCancelHandler: vi.fn(),
        complete: vi.fn(),
        addError: vi.fn(),
    },
}));
vi.mock('../src/features/vector-backend/index.js', async () => ({
    MULTITENANCY_COLLECTION: 'vecttauri_main',
    clearCollectionMetadataCache: vi.fn(),
    insertVectorItems: vi.fn(),
    purgeVectorIndex: vi.fn(),
    textWithKeywordSuffix: vi.fn(text => text),
    encodeSparseVector: vi.fn(() => ({ indices: [], values: [] })),
    getSavedHashes: vi.fn(),
    getBackend: vi.fn(),
    setInsertedCollectionRegistrar: vi.fn(),
    qdrantTarget: (await import('../src/features/vector-backend/qdrant-target.js')).qdrantTarget,
    copiedPointId: (await import('../src/features/vector-backend/qdrant-target.js')).copiedPointId,
}));

import { extension_settings, getContext } from '../../../../extensions.js';
import { log } from '../src/sillytavern/log.js';
import { progressTracker } from '../src/shared/progress-tracker.js';
import { getBackend, getSavedHashes, purgeVectorIndex } from '../src/features/vector-backend/index.js';
import { exportCollection, importCollection, readImportTarget } from '../src/features/collections/collection-export.js';
import { discoverExistingCollections, getCollectionListing, loadAllCollections } from '../src/features/collections/collection-loader.js';
import { getCollectionMeta, setCollectionMeta } from '../src/features/collections/collection-metadata.js';
import { buildRegistryKey } from '../src/shared/collection-ids.js';
import { resetPluginAvailableCache } from '../src/shared/similharity-plugin.js';

const SETTINGS = { vector_backend: 'qdrant', embedding_provider: 'openrouter', embedding_openrouter_model: 'test-model' };
const REGISTRY_KEY = buildRegistryKey(COLLECTION_ID, SETTINGS);

const storedItem = (hash, text, index) => ({ hash, text, index, vector: [0.1, 0.2], metadata: { keywords: [] } });
const originalItems = () => [storedItem(111, 'ORIGINAL one', 0), storedItem(222, 'ORIGINAL two', 1)];
// The backend's sentinel/metadata point as a chunks/list read returns it: no text, no hash. It rides along
// every read of a real collection without being content.
const sentinelItem = () => ({ hash: undefined, text: '', index: null, vector: [0.1, 0.2], metadata: { sentinel: true } });

let storedItems = [];
let insertMode = 'ok'; // 'ok' | 'failSecond' | 'failAfterFirst' | 'stopAfterFirst'
let insertCalls = 0;
let onInsert = null; // optional hook run inside each fake insert (e.g. mutating a seeded pointer in place)
let listStatus = 200; // the chunks/list answer for the snapshot/export read

// The EventBase pointer an overwrite import deletes before purging: auto-sync marker, window size, the windows
// read and those unfinished, and the vectorization tip.
const originalProgress = () => ({
    vectorizationTip: 42,
    autoSyncStartMarker: 7,
    windowSize: 6,
    extractedWindows: ['11,22', '33,44'],
    unfinishedWindows: ['55,66'],
});
const seedEventbaseProgress = () => {
    const progress = originalProgress();
    extension_settings.vecttauri.collections[REGISTRY_KEY] = { eventbaseProgress: progress };
    return progress;
};
const storedProgress = () => extension_settings.vecttauri.collections[REGISTRY_KEY]?.eventbaseProgress;

const fileWith = count => ({
    version: '1.0.0',
    embedding: { source: 'openrouter', model: 'test-model', backend: 'qdrant', dimension: 2, hasVectors: true },
    collection: { id: COLLECTION_ID, name: 'Tamsin at sea', contentType: 'chat' },
    settings: {},
    chunks: Array.from({ length: count }, (_, i) => storedItem(1000 + i, `IMPORTED ${i}`, i)),
});

function fakeFetch(url, request) {
    if (String(url).endsWith('/chunks/list')) {
        if (listStatus !== 200) {
            return Promise.resolve({
                ok: false, status: listStatus, statusText: listStatus === 404 ? 'Not Found' : 'Server Error',
                json: async () => ({}), text: async () => '',
            });
        }
        // As the real endpoint does: the request's limit caps how many points the read returns, sentinel included.
        const limit = Number(JSON.parse(request?.body || '{}')?.limit);
        const items = Number.isFinite(limit) && limit > 0 ? storedItems.slice(0, limit) : storedItems;
        return Promise.resolve({ ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, items }) });
    }
    throw new Error(`Unexpected request: ${url}`);
}

describe('an import in overwrite mode keeps the original collection restorable', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        extension_settings.vecttauri = { collections: {}, vecttauri_collection_registry: [] };
        storedItems = originalItems();
        insertMode = 'ok';
        insertCalls = 0;
        onInsert = null;
        listStatus = 200;
        vi.stubGlobal('fetch', fakeFetch);
        purgeVectorIndex.mockImplementation(async () => {
            storedItems = [];
            return true;
        });
        getBackend.mockResolvedValue({
            insertVectorItems: vi.fn(async (_collectionId, items) => {
                insertCalls += 1;
                onInsert?.(insertCalls);
                if (insertMode === 'failSecond' && insertCalls === 2) throw new Error('backend boom on batch 2');
                if (insertMode === 'failAfterFirst' && insertCalls >= 2) throw new Error('backend boom');
                storedItems = [...storedItems, ...items.map(item => storedItem(item.hash, item.text, item.index))];
                if (insertMode === 'stopAfterFirst' && insertCalls === 1) {
                    // The user stops the import between the first and second batch.
                    progressTracker.setCancelHandler.mock.calls.at(-1)?.[0]?.();
                }
            }),
        });
    });

    it('restores the original content when the backend fails on the second batch', async () => {
        insertMode = 'failSecond';

        await expect(importCollection(fileWith(250), SETTINGS, { overwrite: true }))
            .rejects.toThrow('Failed to insert chunks: backend boom on batch 2');

        expect(storedItems.map(item => item.text)).toEqual(['ORIGINAL one', 'ORIGINAL two']);
    });

    it('restores the original content when the user stops the import mid-insert', async () => {
        insertMode = 'stopAfterFirst';

        await expect(importCollection(fileWith(250), SETTINGS, { overwrite: true }))
            .rejects.toThrow(/stopped by user/i);

        expect(storedItems.map(item => item.text)).toEqual(['ORIGINAL one', 'ORIGINAL two']);
    });

    it('proceeds when the collection an overwrite replaces is absent (empty snapshot)', async () => {
        storedItems = [];
        listStatus = 404;

        const result = await importCollection(fileWith(3), SETTINGS, { overwrite: true });

        expect(result.success).toBe(true);
        expect(purgeVectorIndex).toHaveBeenCalled();
        expect(storedItems.map(item => item.text)).toEqual(['IMPORTED 0', 'IMPORTED 1', 'IMPORTED 2']);
    });

    it('aborts before purging when capturing the snapshot fails for real', async () => {
        listStatus = 500;

        await expect(importCollection(fileWith(3), SETTINGS, { overwrite: true }))
            .rejects.toThrow(/snapshot/i);

        expect(purgeVectorIndex).not.toHaveBeenCalled();
        expect(storedItems.map(item => item.text)).toEqual(['ORIGINAL one', 'ORIGINAL two']);
    });

    it('refuses to purge when the snapshot reaches the export limit and may be truncated', async () => {
        storedItems = Array.from({ length: 50000 }, (_, i) => storedItem(i + 1, `ORIGINAL ${i}`, i));

        await expect(importCollection(fileWith(3), SETTINGS, { overwrite: true }))
            .rejects.toThrow(/truncat/i);

        expect(purgeVectorIndex).not.toHaveBeenCalled();
        expect(storedItems).toHaveLength(50000);
    });

    // The read is capped on raw points, sentinel included: a collection of 50 000 content points plus its
    // sentinel reads back 49 999 content points under the cap, a truncated snapshot that must still refuse.
    it('refuses to purge when the raw snapshot (sentinel included) reaches the export limit', async () => {
        storedItems = [sentinelItem(), ...Array.from({ length: 50000 }, (_, i) => storedItem(i + 1, `ORIGINAL ${i}`, i))];

        await expect(importCollection(fileWith(3), SETTINGS, { overwrite: true }))
            .rejects.toThrow(/truncat/i);

        expect(purgeVectorIndex).not.toHaveBeenCalled();
        expect(storedItems).toHaveLength(50001);
    });

    it('proceeds under the limit with a sentinel in the snapshot, and does not restore it as a chunk', async () => {
        storedItems = [sentinelItem(), ...originalItems()];
        insertMode = 'failSecond';

        await expect(importCollection(fileWith(250), SETTINGS, { overwrite: true }))
            .rejects.toThrow('Failed to insert chunks: backend boom on batch 2');

        // The content is restored; the sentinel (no text) is not reinserted as a chunk.
        expect(storedItems.map(item => item.text)).toEqual(['ORIGINAL one', 'ORIGINAL two']);
    });

    it('warns when the rollback itself cannot restore the snapshot, and still reports the import failure', async () => {
        insertMode = 'failAfterFirst';

        await expect(importCollection(fileWith(250), SETTINGS, { overwrite: true }))
            .rejects.toThrow(/^Failed to insert chunks: backend boom.*original content .* could not be put back/);

        expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/rollback/i), expect.anything());
    });

    // Lot A W3a: purgeVectorIndex's facade reports failure as `false` without throwing (vector-api.js), so the
    // initial purge's return value is the only signal. Ignoring it turned an overwrite into a silent merge over
    // the tenant's old points, reported as success.
    it('aborts before any insert when the initial purge reports failure, leaving the original collection and its pointer intact', async () => {
        const progress = seedEventbaseProgress();
        // The facade contract on failure: `false`, no throw, and nothing deleted (the backend stops before
        // deleting — e.g. multitenancy with an outdated Similharity plugin, qdrant.js).
        purgeVectorIndex.mockImplementation(async () => false);

        await expect(importCollection(fileWith(3), SETTINGS, { overwrite: true }))
            .rejects.toThrow(/purging .* failed/i);

        expect(purgeVectorIndex).toHaveBeenCalledTimes(1);
        expect(insertCalls).toBe(0);
        expect(storedItems.map(item => item.text)).toEqual(['ORIGINAL one', 'ORIGINAL two']);
        expect(storedProgress()).toEqual(progress);
    });

    it('aborts before any insert when the initial purge throws, leaving the original collection and its pointer intact', async () => {
        const progress = seedEventbaseProgress();
        purgeVectorIndex.mockRejectedValue(new Error('backend unreachable'));

        await expect(importCollection(fileWith(3), SETTINGS, { overwrite: true }))
            .rejects.toThrow(/purging .* failed/i);

        expect(purgeVectorIndex).toHaveBeenCalledTimes(1);
        expect(insertCalls).toBe(0);
        expect(storedItems.map(item => item.text)).toEqual(['ORIGINAL one', 'ORIGINAL two']);
        expect(storedProgress()).toEqual(progress);
    });

    // Lot A W3b: the pointer is deleted before the purge, so a rollback that only reinserts the points still
    // loses the collection's EventBase progress (auto-sync marker, windowSize, unfinished windows, tip).
    it('restores the EventBase pointer when the rollback restores the points after an insert failure', async () => {
        const progress = seedEventbaseProgress();
        // The window record is mutated in place elsewhere; the snapshot taken before the purge must not see it.
        onInsert = () => { progress.extractedWindows.push('mutated-during-import'); };
        insertMode = 'failSecond';

        await expect(importCollection(fileWith(250), SETTINGS, { overwrite: true }))
            .rejects.toThrow('Failed to insert chunks: backend boom on batch 2');

        expect(storedItems.map(item => item.text)).toEqual(['ORIGINAL one', 'ORIGINAL two']);
        expect(storedProgress()).toEqual(originalProgress());
    });

    it('restores the EventBase pointer when the rollback restores the points after the user stops the import', async () => {
        seedEventbaseProgress();
        insertMode = 'stopAfterFirst';

        await expect(importCollection(fileWith(250), SETTINGS, { overwrite: true }))
            .rejects.toThrow(/stopped by user/i);

        expect(storedItems.map(item => item.text)).toEqual(['ORIGINAL one', 'ORIGINAL two']);
        expect(storedProgress()).toEqual(originalProgress());
    });

    // A file of any shape is read chunk by chunk here, after the confirm: a chunk whose text is not a string is
    // no chunk (never a trim() on a number), and a file of several collections is refused as several, each before
    // anything is purged.
    it('refuses a chunk whose text is not a string, or that is not an object, without purging', async () => {
        for (const chunks of [
            [{ hash: 1, text: 123, index: 0, vector: [0.1, 0.2], metadata: {} }],
            [null],
        ]) {
            await expect(importCollection({ ...fileWith(1), chunks }, SETTINGS, { overwrite: true }))
                .rejects.toThrow(/No valid chunks/);
        }

        expect(purgeVectorIndex).not.toHaveBeenCalled();
        expect(insertCalls).toBe(0);
        expect(storedItems.map(item => item.text)).toEqual(['ORIGINAL one', 'ORIGINAL two']);
    });

    it('refuses a file of several collections, without purging', async () => {
        await expect(importCollection({ type: 'multi', collections: [fileWith(1)] }, SETTINGS, { overwrite: true }))
            .rejects.toThrow(/several collections/i);

        expect(purgeVectorIndex).not.toHaveBeenCalled();
        expect(insertCalls).toBe(0);
    });

    // Two chunks under one hash are one point: the second overwrites the first at insert, so the import writes
    // each hash once (the last chunk of it) and counts the duplicates it left out.
    it('writes each hash once, the last chunk of it, and counts the duplicates left out', async () => {
        const file = {
            ...fileWith(1),
            chunks: [
                storedItem(555, 'first of the hash', 0),
                storedItem(555, 'second of the hash', 1),
                storedItem(556, 'another hash', 2),
            ],
        };

        const result = await importCollection(file, SETTINGS, { overwrite: true });

        expect(result).toMatchObject({ success: true, chunkCount: 2, duplicateChunkCount: 1 });
        expect(storedItems.map(item => item.text)).toEqual(['second of the hash', 'another hash']);
    });

    it('reports a truncated export in its result, and a whole one as not truncated', async () => {
        const truncated = await importCollection({ ...fileWith(1), truncated: true }, SETTINGS, { overwrite: true });
        expect(truncated.truncated).toBe(true);

        const whole = await importCollection(fileWith(1), SETTINGS, { overwrite: true });
        expect(whole.truncated).toBe(false);
    });

    // StoryArc's lists and Entity-Lore's record reach the collection's record from the file: only their shapes are
    // written. A record that is not an object writes none, so the collection's own stands.
    it('keeps the collection\'s Entity-Lore record when the file\'s is not a record', async () => {
        const record = { bookName: 'VectFox NPCs - Tamsin', entries: { Rose: { state: 'written', uid: '0', writtenAtEvents: 12, contentHash: '42' } } };
        extension_settings.vecttauri.collections[REGISTRY_KEY] = { entityLore: record };

        await importCollection({ ...fileWith(1), settings: { entityLore: 'not a record' } }, SETTINGS, { overwrite: true });

        expect(extension_settings.vecttauri.collections[REGISTRY_KEY].entityLore).toEqual(record);
    });

    it('writes only the Entity-Lore entries of the file that have their shape', async () => {
        const file = {
            ...fileWith(1),
            settings: {
                entityLore: {
                    bookName: 'VectFox NPCs - Tamsin',
                    entries: {
                        Rose: { state: 'written', uid: {}, writtenAtEvents: 12 },
                        Tam: { state: 'written', uid: '9', writtenAtEvents: 12, contentHash: '42' },
                    },
                },
            },
        };

        await importCollection(file, SETTINGS, { overwrite: true });

        expect(extension_settings.vecttauri.collections[REGISTRY_KEY].entityLore).toEqual({
            bookName: 'VectFox NPCs - Tamsin',
            entries: { Tam: { state: 'written', uid: '9', writtenAtEvents: 12, contentHash: '42' } },
        });
    });

    it('writes StoryArc\'s lists of the file with only their names', async () => {
        const file = {
            ...fileWith(1),
            settings: { storyEntityMerges: { Rose: ['Rosie', 123, null], Tam: 'Tamara' }, storyEntityHiddenNames: [123, 'Guard', null] },
        };

        await importCollection(file, SETTINGS, { overwrite: true });

        expect(extension_settings.vecttauri.collections[REGISTRY_KEY]).toMatchObject({
            storyEntityMerges: { Rose: ['Rosie'] },
            storyEntityHiddenNames: ['Guard'],
        });
    });

    it('imports a collection made under a known longer persona handle under the shorter one, owned and visible (COL2-02)', async () => {
        const sourceId = 'vf_eventbase_qdrant_sam_ashina_tamsin_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
        const expectedId = 'vf_eventbase_qdrant_sam_tamsin_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
        const file = {
            ...fileWith(1),
            collection: { id: sourceId, name: 'Tamsin at sea', contentType: 'chat' },
        };
        getContext.mockReturnValue({ name1: 'Sam', name2: 'Tamsin', chat: [], powerUserSettings: { personas: { a: 'Sam', b: 'Sam Ashina' } } });
        try {
            const result = await importCollection(file, SETTINGS);

            expect(result.collectionId).toBe(expectedId);
            const key = buildRegistryKey(expectedId, SETTINGS);
            expect(getCollectionMeta(key).creatorHandle).toBe('sam');
            expect(getCollectionListing(SETTINGS).find(entry => entry.registryKey === key)).toMatchObject({ isOwn: true });
        } finally {
            getContext.mockReturnValue({ name1: 'Heron', name2: 'Tamsin', chat: [] });
        }
    });
});

describe('an export that reaches the chunk limit says it may be truncated', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        extension_settings.vecttauri = { collections: {}, vecttauri_collection_registry: [] };
        listStatus = 200;
        vi.stubGlobal('fetch', fakeFetch);
    });

    it('marks an export at exactly 50 000 chunks truncated and warns', async () => {
        storedItems = Array.from({ length: 50000 }, (_, i) => storedItem(i + 1, `chunk ${i}`, i));

        const file = await exportCollection(COLLECTION_ID, SETTINGS, { backend: 'qdrant', source: 'openrouter', model: '' });

        expect(file.truncated).toBe(true);
        expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/truncat/i));
    });

    it('marks a small export not truncated', async () => {
        storedItems = originalItems();

        const file = await exportCollection(COLLECTION_ID, SETTINGS, { backend: 'qdrant', source: 'openrouter', model: '' });

        expect(file.truncated).toBe(false);
        expect(log.warn).not.toHaveBeenCalledWith(expect.stringMatching(/truncat/i));
    });
});

// Lot A W2b: the export header must declare the model the carried vectors were made by
// (read from the chunks' own poinçons), never the exporter's current settings model.
describe('an export header names the carried vectors\' model, not the current settings (Lot A W2b)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        extension_settings.vecttauri = { collections: {}, vecttauri_collection_registry: [] };
        listStatus = 200;
        vi.stubGlobal('fetch', fakeFetch);
    });

    const stamped = (hash, model) => ({
        hash, text: `chunk ${hash}`, index: 0, vector: [0.1, 0.2],
        metadata: { keywords: [], embeddingSource: 'ollama', embeddingModel: model },
    });

    it('declares the chunks\' model B although the current settings say test-model', async () => {
        storedItems = [stamped(1, 'model-b'), stamped(2, 'model-b')];

        const file = await exportCollection(COLLECTION_ID, SETTINGS, { backend: 'qdrant', source: 'openrouter', model: '' });

        expect(file.embedding).toMatchObject({ source: 'ollama', model: 'model-b' });
    });

    it('declares no model at all for a mixed-model collection, so no importer reuses its vectors blindly', async () => {
        storedItems = [stamped(1, 'model-a'), stamped(2, 'model-b')];

        const file = await exportCollection(COLLECTION_ID, SETTINGS, { backend: 'qdrant', source: 'openrouter', model: '' });

        expect(file.embedding.source).toBe('');
        expect(file.embedding.model).toBe('');
    });

    it('declares no model when only part of the vector chunks carry a poinçon', async () => {
        storedItems = [stamped(1, 'model-b'), originalItems()[0]];

        const file = await exportCollection(COLLECTION_ID, SETTINGS, { backend: 'qdrant', source: 'openrouter', model: 'model-b' });

        expect(file.embedding.source).toBe('');
        expect(file.embedding.model).toBe('');
    });

    it('keeps the discovered source (and no model) for legacy chunks carrying no poinçon', async () => {
        storedItems = originalItems();

        const file = await exportCollection(COLLECTION_ID, SETTINGS, { backend: 'qdrant', source: 'openrouter', model: '' });

        expect(file.embedding).toMatchObject({ source: 'openrouter', model: '' });
    });
});

// COL-1: a collection written with "One shared collection" on, then read with it off (or the reverse), still sits
// in the other Qdrant layout. An overwrite import must count it for the confirm, snapshot it, purge it and restore
// the rollback to the layout it came from — as deleteCollection does with `_isDeletedEverywhere`.
describe('an overwrite import covers both Qdrant layouts of a collection', () => {
    const SHARED = 'vecttauri_main';
    const OFF = { ...SETTINGS, qdrant_multitenancy: false };
    const ON = { ...SETTINGS, qdrant_multitenancy: true };
    let layouts;
    let insertCalls;
    let insertMode;
    let purgeSettingsSeen;

    const pointsOf = texts => texts.map((text, i) => storedItem(9000 + i, text, i));
    const textsIn = layout => (layouts[layout] ?? []).map(item => item.text);

    beforeEach(() => {
        vi.clearAllMocks();
        extension_settings.vecttauri = { collections: {}, vecttauri_collection_registry: [] };
        layouts = { shared: [], own: [] };
        insertCalls = 0;
        insertMode = 'ok';
        purgeSettingsSeen = [];

        // The plugin's chunk list as the real one answers per layout: the shared collection filters by tenant.
        vi.stubGlobal('fetch', async (url, request) => {
            if (!String(url).endsWith('/chunks/list')) throw new Error(`Unexpected request: ${url}`);
            const body = JSON.parse(request.body || '{}');
            let items = [];
            if (body.collectionId === SHARED) {
                items = body.filters?.content_type === COLLECTION_ID ? layouts.shared : [];
            } else if (body.collectionId === COLLECTION_ID) {
                items = layouts.own;
            }
            return { ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, items }) };
        });

        getSavedHashes.mockImplementation(async (_collectionId, readSettings) => (
            (readSettings.qdrant_multitenancy ? layouts.shared : layouts.own).map(item => item.hash)
        ));
        purgeVectorIndex.mockImplementation(async (_collectionId, purgeSettings) => {
            purgeSettingsSeen.push(purgeSettings);
            if (purgeSettings?._isDeletedEverywhere) {
                layouts.shared = [];
                layouts.own = [];
            } else if (purgeSettings?.qdrant_multitenancy) {
                layouts.shared = [];
            } else {
                layouts.own = [];
            }
            return true;
        });
        getBackend.mockResolvedValue({
            insertVectorItems: vi.fn(async (_collectionId, items, insertSettings) => {
                insertCalls += 1;
                if (insertMode === 'failSecond' && insertCalls === 2) throw new Error('backend boom on batch 2');
                const layout = insertSettings.qdrant_multitenancy ? 'shared' : 'own';
                layouts[layout] = [...layouts[layout], ...items.map(item => storedItem(item.hash, item.text, item.index))];
            }),
        });
    });

    it.each([
        ['off, the old points in the shared collection', OFF, 'shared', 'own'],
        ['on, the old points in a collection of its own', ON, 'own', 'shared'],
    ])('with the option %s: confirms the content, replaces it in the current layout and purges the other one', async (_, settings, oldLayout, currentLayout) => {
        layouts[oldLayout] = pointsOf(['ORIGINAL one', 'ORIGINAL two']);

        const target = await readImportTarget(fileWith(3), settings);
        expect(target.here.chunkCount).toBe(2);

        const result = await importCollection(fileWith(3), settings, { overwrite: true });

        expect(result).toMatchObject({ success: true, chunkCount: 3 });
        expect(textsIn(oldLayout)).toEqual([]);
        expect(textsIn(currentLayout)).toEqual(['IMPORTED 0', 'IMPORTED 1', 'IMPORTED 2']);
        expect(purgeSettingsSeen.at(-1)).toMatchObject({ _isDeletedEverywhere: true });
    });

    it.each([
        ['off, the old points in the shared collection', OFF, 'shared'],
        ['on, the old points in a collection of its own', ON, 'own'],
    ])('with the option %s: puts the original points back in their own layout when the insert fails', async (_, settings, oldLayout) => {
        layouts[oldLayout] = pointsOf(['ORIGINAL one', 'ORIGINAL two']);
        insertMode = 'failSecond';

        await expect(importCollection(fileWith(250), settings, { overwrite: true }))
            .rejects.toThrow('Failed to insert chunks: backend boom on batch 2');

        expect(textsIn(oldLayout)).toEqual(['ORIGINAL one', 'ORIGINAL two']);
        expect(textsIn(oldLayout === 'shared' ? 'own' : 'shared')).toEqual([]);
        // The initial purge and the rollback purge both empty both layouts, so no point of the partial import survives.
        expect(purgeSettingsSeen.filter(settingsSeen => settingsSeen?._isDeletedEverywhere)).toHaveLength(2);
    });

    it('counts the distinct chunks of both layouts, once each, for the confirm', async () => {
        layouts.shared = [storedItem(1, 'SHARED one', 0), storedItem(2, 'BOTH one', 1)];
        layouts.own = [storedItem(3, 'OWN one', 0), storedItem(2, 'BOTH one', 1)];

        const target = await readImportTarget(fileWith(3), OFF);

        expect(target.here.chunkCount).toBe(3);
    });
});

// COL-2: on Standard with the plugin, a collection can have one index per {source, model}. An overwrite import over a
// collection whose content sits under another model/source must count, snapshot and purge every discovered index, and
// point preferredModel at the model it wrote, so the loader does not immediately read the old index again.
describe('an overwrite import covers every discovered Standard index and fixes preferredModel', () => {
    const STANDARD_ID = 'vf_eventbase_standard_heron_tamsin_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
    const STANDARD_SETTINGS = { vector_backend: 'standard', embedding_provider: 'openrouter', embedding_openrouter_model: 'new-model' };
    const STANDARD_KEY = buildRegistryKey(STANDARD_ID, STANDARD_SETTINGS);
    let indexes;
    let inserted;
    let insertCalls;
    let purgeSettingsSeen;
    let failing;
    let pluginBackend;
    let trialAttempts;

    const fileWithModel = count => ({
        version: '1.0.0',
        embedding: { source: 'openrouter', model: 'new-model', backend: 'standard', dimension: 2, hasVectors: true },
        collection: { id: STANDARD_ID, name: 'Tamsin at sea', contentType: 'chat' },
        settings: {},
        chunks: Array.from({ length: count }, (_, i) => storedItem(1000 + i, `IMPORTED ${i}`, i)),
    });

    const modelOf = readSettings => (readSettings.embedding_provider === 'openrouter'
        ? readSettings.embedding_openrouter_model
        : '');
    const indexKey = (source, model) => `${source}|${model}`;
    const indexItems = (source, model) => indexes[indexKey(source, model)] ?? [];

    function fetchForImport(url, request) {
        const path = String(url);
        if (path.includes('manifest.json')) {
            return Promise.resolve({ ok: true, json: async () => ({ version: '3.6.0', similharity_minimum_version: '1.0.0' }) });
        }
        if (path.includes('/health')) {
            return Promise.resolve({ ok: true, json: async () => ({ status: 'ok', version: '1.0.0' }) });
        }
        if (path.includes('/collections')) {
            const collections = [
                {
                    id: STANDARD_ID, backend: pluginBackend, source: 'openrouter', chunkCount: 2, model: 'old-model', models: [
                        { path: 'old-model', name: 'old-model', chunkCount: 2 },
                        { path: 'new-model', name: 'new-model', chunkCount: 0 },
                    ],
                },
                { id: STANDARD_ID, backend: pluginBackend, source: 'transformers', chunkCount: 1, model: '', models: [] },
            ];
            if (indexes[indexKey('ollama', '')]?.length) {
                collections.push({ id: STANDARD_ID, backend: pluginBackend, source: 'ollama', chunkCount: 1, model: '', models: [] });
            }
            return Promise.resolve({ ok: true, json: async () => ({ success: true, qdrantScanned: true, collections }) });
        }
        if (path.endsWith('/chunks/list')) {
            const body = JSON.parse(request.body || '{}');
            const items = body.collectionId === STANDARD_ID ? indexItems(body.source, body.model || '') : [];
            return Promise.resolve({ ok: true, status: 200, json: async () => ({ success: true, items }) });
        }
        throw new Error(`Unexpected request: ${url}`);
    }

    beforeEach(async () => {
        vi.clearAllMocks();
        extension_settings.vecttauri = { collections: {}, vecttauri_collection_registry: [] };
        indexes = {
            [indexKey('openrouter', 'old-model')]: [storedItem(111, 'ORIGINAL one', 0), storedItem(222, 'ORIGINAL two', 1)],
            [indexKey('transformers', '')]: [storedItem(333, 'ORIGINAL thrice', 0)],
        };
        inserted = [];
        insertCalls = 0;
        purgeSettingsSeen = [];
        failing = false;
        pluginBackend = 'vectra';
        trialAttempts = [];
        vi.stubGlobal('fetch', vi.fn(fetchForImport));
        resetPluginAvailableCache();
        await discoverExistingCollections(STANDARD_SETTINGS);

        getSavedHashes.mockImplementation(async (_collectionId, readSettings) => (
            indexItems(readSettings.embedding_provider, modelOf(readSettings)).map(item => item.hash)
        ));
        purgeVectorIndex.mockImplementation(async (_collectionId, purgeSettings) => {
            purgeSettingsSeen.push(purgeSettings);
            for (const { source, models } of purgeSettings?._discoveredSources ?? []) {
                for (const model of (models?.length ? models : [null])) delete indexes[indexKey(source, model?.path ?? '')];
            }
            // The rollback purge releases the failure the import was simulating.
            if (purgeSettingsSeen.length > 1) failing = false;
            return true;
        });
        getBackend.mockResolvedValue({
            insertVectorItems: vi.fn(async (_collectionId, items, insertSettings) => {
                insertCalls += 1;
                if (failing && insertCalls === 2) throw new Error('backend boom on batch 2');
                inserted.push({ settings: insertSettings, texts: items.map(item => item.text) });
            }),
        });
    });

    it('counts the chunks of every discovered index for the confirm', async () => {
        const target = await readImportTarget(fileWithModel(2), STANDARD_SETTINGS);

        expect(target.here.chunkCount).toBe(3);
        const readModels = getSavedHashes.mock.calls.map(([, readSettings]) => [
            readSettings.embedding_provider, modelOf(readSettings),
        ]);
        expect(readModels).toEqual(expect.arrayContaining([['openrouter', 'old-model'], ['transformers', '']]));
    });

    it('finds the discovered indexes when the plugin names the Standard backend "standard"', async () => {
        // buildRegistryKey names the settings' Standard backend 'vectra', so the discovery cache key differs.
        pluginBackend = 'standard';
        resetPluginAvailableCache();
        extension_settings.vecttauri = { collections: {}, vecttauri_collection_registry: [] };
        await discoverExistingCollections(STANDARD_SETTINGS);

        const target = await readImportTarget(fileWithModel(2), STANDARD_SETTINGS);

        expect(target.here.chunkCount).toBe(3);
    });

    it('purges every discovered index, writes the imported chunks under the current model and points preferredModel at it', async () => {
        setCollectionMeta(STANDARD_KEY, { preferredModel: 'old-model' });

        const result = await importCollection(fileWithModel(2), STANDARD_SETTINGS, { overwrite: true });

        expect(result).toMatchObject({ success: true, chunkCount: 2, usedVectors: true });
        expect(purgeSettingsSeen).toHaveLength(1);
        expect(purgeSettingsSeen[0]._discoveredSources).toEqual([
            {
                source: 'openrouter',
                models: [
                    { path: 'old-model', name: 'old-model', chunkCount: 2 },
                    { path: 'new-model', name: 'new-model', chunkCount: 0 },
                ],
            },
            { source: 'transformers', models: [] },
        ]);
        expect(inserted[0].texts).toEqual(['IMPORTED 0', 'IMPORTED 1']);
        expect(inserted[0].settings).toMatchObject({ embedding_provider: 'openrouter', embedding_openrouter_model: 'new-model' });
        expect(getCollectionMeta(STANDARD_KEY).preferredModel).toBe('new-model');

        // The loader must not select the old index from the discovery cache right after the import.
        const listed = (await loadAllCollections(STANDARD_SETTINGS, false)).find(collection => collection.id === STANDARD_ID);
        expect(listed.model).toBe('new-model');
    });

    it('puts the old chunks back in their own discovered indexes when the insert fails', async () => {
        failing = true;

        await expect(importCollection(fileWithModel(250), STANDARD_SETTINGS, { overwrite: true }))
            .rejects.toThrow('Failed to insert chunks: backend boom on batch 2');

        // Initial purge and rollback purge both name every discovered index.
        expect(purgeSettingsSeen).toHaveLength(2);
        for (const seen of purgeSettingsSeen) expect(seen._discoveredSources).toHaveLength(2);
        const restored = inserted.slice(1); // call 0 is the import's first batch, before the failure
        const restoredByModel = restored.map(({ settings, texts }) => [settings.embedding_provider, modelOf(settings), texts]);
        expect(restoredByModel).toEqual(expect.arrayContaining([
            ['openrouter', 'old-model', ['ORIGINAL one', 'ORIGINAL two']],
            ['transformers', '', ['ORIGINAL thrice']],
        ]));
        // The first batch the import wrote went under the current model, not an old one.
        expect([inserted[0].settings.embedding_provider, modelOf(inserted[0].settings)]).toEqual(['openrouter', 'new-model']);
    });

    it('refuses before purging when a discovered index cannot be embedded again (COL2-03)', async () => {
        // An old Ollama index whose vectors SillyTavern does not keep: restoring it needs its provider, now gone.
        indexes[indexKey('ollama', '')] = [{ hash: 444, text: 'ORIGINAL from ollama', index: 0, metadata: { keywords: [] } }];
        resetPluginAvailableCache();
        extension_settings.vecttauri = { collections: {}, vecttauri_collection_registry: [] };
        await discoverExistingCollections(STANDARD_SETTINGS);
        getBackend.mockResolvedValue({
            insertVectorItems: vi.fn(async (_collectionId, _items, insertSettings) => {
                trialAttempts.push(insertSettings);
                if (insertSettings?.embedding_provider === 'ollama') throw new Error('Ollama embedding server is unavailable');
                insertCalls += 1;
            }),
        });

        await expect(importCollection(fileWithModel(2), STANDARD_SETTINGS, { overwrite: true }))
            .rejects.toThrow(/could not be embedded again.*Ollama embedding server is unavailable.*left untouched/);

        // The proof tried the old index's own settings, not the current OpenRouter ones, and nothing was purged.
        expect(trialAttempts[0]).toMatchObject({ embedding_provider: 'ollama' });
        expect(purgeSettingsSeen.every(seen => !seen?._discoveredSources)).toBe(true);
        expect(insertCalls).toBe(0);
        expect(indexes[indexKey('openrouter', 'old-model')]).toHaveLength(2);
        expect(indexes[indexKey('transformers', '')]).toHaveLength(1);
        expect(indexes[indexKey('ollama', '')]).toHaveLength(1);
    });
});
