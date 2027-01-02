/**
 * A collection exported and imported through the Database Browser keeps each point's hash, its StoryArc links, the
 * lists of StoryArc's Entity tab, and Entity-Lore's record of the entries written from its events. A file from an older
 * VectFox carries fewer of those lists, and from 3.6 none, and leaves the others of the collection it replaces.
 *
 * Runs the real exportCollection, importCollection, the Qdrant backend's insert an import writes through, and the
 * link graph. Only the host and the plugin's chunk endpoints are faked; the fake stores points the way the plugin
 * does, where a point's hash comes from the item and its other metadata travels as sent.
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

import { extension_settings } from '../../../../extensions.js';
import { getStringHash } from '../../../../utils.js';
import { log } from '../src/sillytavern/log.js';
import { getBackend, getSavedHashes, purgeVectorIndex } from '../src/features/vector-backend/index.js';
import { QdrantBackend } from '../src/features/vector-backend/qdrant.js';
import {
    downloadExport,
    exportCollection,
    exportSizeLimitProblem,
    importCollection,
    readImportTarget,
    serializedExportBytes,
} from '../src/features/collections/collection-export.js';
import { getCollectionMeta, setCollectionMeta } from '../src/features/collections/collection-metadata.js';
import { buildRegistryKey } from '../src/shared/collection-ids.js';
import { buildStoryLinkGraph, measureStoryLinkCoverage } from '../src/features/eventbase/story-arc-links-core.js';

const SETTINGS = { vector_backend: 'qdrant', embedding_provider: 'openrouter' };
const REGISTRY_KEY = buildRegistryKey(COLLECTION_ID, SETTINGS);
const FIRST_HASH = 9007199254740001;
const SECOND_HASH = 9007199254740002;
const THIRD_HASH = 9007199254740003;
const ENTITY_LISTS = {
    storyEntityMerges: { Rose: ['Rosie'] },
    storyEntityCategories: { 'harbor guild': 'concepts' },
    storyEntityWordKinds: { rose: 'name', captain: 'everyday_word' },
    storyEntityWordKindsByUser: { captain: 'name' },
    storyEntityHiddenNames: ['Waitress'],
};

let storedItems = [];

function storedEvent(hash, text, position, storyLinks) {
    return {
        hash,
        text,
        vector: [0.1, 0.2, 0.3],
        metadata: { eventbase: true, hash, text, event_id: `event-${position}`, source_window_start: position, source_window_end: position + 1, story_links: storyLinks },
    };
}

function fakePluginFetch(url, request) {
    const body = JSON.parse(request.body);
    if (url.endsWith('/chunks/list')) {
        return Promise.resolve({ ok: true, json: async () => ({ success: true, items: storedItems }) });
    }
    if (url.endsWith('/chunks/insert')) {
        const inserted = body.items.map(item => ({
            hash: item.hash,
            text: item.text,
            vector: item.vector,
            metadata: { ...item.metadata, text: item.text, hash: item.hash },
        }));
        storedItems = [...storedItems, ...inserted];
        return Promise.resolve({ ok: true, json: async () => ({ success: true, inserted: inserted.length }), text: async () => '' });
    }
    throw new Error(`Unexpected request: ${url}`);
}

function eventsAsRetrievalReadsThem() {
    return storedItems
        .filter(item => item.metadata?.eventbase === true)
        .map(item => ({ ...item.metadata, text: item.text, _hash: Number(item.hash) }));
}

describe('a Database Browser export and import of a linked collection', () => {
    let exportFile;

    beforeEach(async () => {
        vi.clearAllMocks();
        extension_settings.vecttauri = { collections: {}, vecttauri_collection_registry: [] };
        vi.stubGlobal('fetch', fakePluginFetch);
        getBackend.mockResolvedValue(new QdrantBackend());
        purgeVectorIndex.mockImplementation(async () => {
            storedItems = [];
            return true;
        });
        storedItems = [
            storedEvent(FIRST_HASH, 'the gate opens', 10, []),
            storedEvent(SECOND_HASH, 'the guard falls', 20, [{ event_id: 'event-10', type: 'continues', thread: 'the gate' }]),
            storedEvent(THIRD_HASH, 'the city answers', 30, [{ event_id: 'event-20', type: 'caused_by', thread: 'the gate' }]),
        ];
        exportFile = await exportCollection(COLLECTION_ID, SETTINGS, { backend: 'qdrant', source: 'openrouter', model: '' });
    });

    it('writes the links into the export file', () => {
        expect(exportFile.chunks.map(chunk => chunk.metadata.story_links.length)).toEqual([0, 1, 1]);
    });

    it('reads a collection embedded with another model than the one set now in its own index', async () => {
        const listings = [];
        vi.stubGlobal('fetch', (url, request) => {
            if (url.endsWith('/chunks/list')) listings.push(JSON.parse(request.body));
            return fakePluginFetch(url, request);
        });
        await exportCollection(COLLECTION_ID, { ...SETTINGS, vector_backend: 'standard' }, { backend: 'standard', source: 'ollama', model: 'old-model', quiet: true });
        expect(listings[0]).toMatchObject({ backend: 'vectra', source: 'ollama', model: 'old-model' });
    });

    it('keeps the hash each point was exported with, the ID EventBase finds an event by', async () => {
        await importCollection(exportFile, SETTINGS, { overwrite: true });

        expect(eventsAsRetrievalReadsThem().map(event => event._hash)).toEqual([FIRST_HASH, SECOND_HASH, THIRD_HASH]);
    });

    it("gives a point its text's hash when the file carries none", async () => {
        const fileWithoutHashes = { ...exportFile, chunks: exportFile.chunks.map(({ hash: _hash, ...chunk }) => chunk) };

        await importCollection(fileWithoutHashes, SETTINGS, { overwrite: true });

        expect(eventsAsRetrievalReadsThem().map(event => event._hash)).toEqual(['the gate opens', 'the guard falls', 'the city answers'].map(getStringHash));
    });

    it("always writes the events pinned to Core Facts, an empty list included, and clears a collection's pins when the file carries none", async () => {
        expect(exportFile.settings.pinnedEventHashes).toEqual([]);
        setCollectionMeta(REGISTRY_KEY, { pinnedEventHashes: [THIRD_HASH] });

        await importCollection(exportFile, SETTINGS, { overwrite: true });

        expect(getCollectionMeta(REGISTRY_KEY).pinnedEventHashes).toEqual([]);
    });

    it("carries the events pinned to Core Facts, those the file's chunks hold, and leaves a collection's pins when the file has none", async () => {
        setCollectionMeta(REGISTRY_KEY, { pinnedEventHashes: [SECOND_HASH] });
        const pinned = JSON.parse(JSON.stringify(await exportCollection(COLLECTION_ID, SETTINGS, { backend: 'qdrant', source: 'openrouter', model: '' })));
        pinned.settings.pinnedEventHashes.push(12345, 'x');
        extension_settings.vecttauri.collections = {};

        await importCollection(pinned, SETTINGS, { overwrite: true });
        expect(getCollectionMeta(REGISTRY_KEY).pinnedEventHashes).toEqual([SECOND_HASH]);

        setCollectionMeta(REGISTRY_KEY, { pinnedEventHashes: [THIRD_HASH] });
        const olderFile = { ...exportFile, settings: { ...exportFile.settings } };
        delete olderFile.settings.pinnedEventHashes;
        await importCollection(olderFile, SETTINGS, { overwrite: true });
        expect(getCollectionMeta(REGISTRY_KEY).pinnedEventHashes).toEqual([THIRD_HASH]);
    });

    it('keeps every link walkable after the import', async () => {
        const before = buildStoryLinkGraph(eventsAsRetrievalReadsThem());

        await importCollection(exportFile, SETTINGS, { overwrite: true });

        const after = buildStoryLinkGraph(eventsAsRetrievalReadsThem());
        expect(before.parents.size).toBe(2);
        expect(after.parents.size).toBe(2);
        expect(measureStoryLinkCoverage(eventsAsRetrievalReadsThem())).toMatchObject({ linkedCount: 2, hasUsableLinks: true });
    });

    it('keeps every list of the Entity tab, and the record has no other', async () => {
        const registryKey = buildRegistryKey(COLLECTION_ID, SETTINGS);
        // The fork's refused merge suggestions are the one StoryArc list beyond the Entity tab's own.
        expect(Object.keys(getCollectionMeta(registryKey)).filter(field => field.startsWith('storyEntity')).sort())
            .toEqual([...Object.keys(ENTITY_LISTS), 'storyEntityDismissedMerges'].sort());
        setCollectionMeta(registryKey, ENTITY_LISTS);
        const fileWithNames = await exportCollection(COLLECTION_ID, SETTINGS, { backend: 'qdrant', source: 'openrouter', model: '' });
        extension_settings.vecttauri.collections = {};

        await importCollection(fileWithNames, SETTINGS, { overwrite: true });

        expect(getCollectionMeta(registryKey)).toMatchObject(ENTITY_LISTS);
    });

    it("keeps the Entity tab's refused merge suggestions, a file from before them leaving the collection's own", async () => {
        const registryKey = buildRegistryKey(COLLECTION_ID, SETTINGS);
        const dismissed = ['Rose\u0000Rosie', 'Guard\u0000Sailor'];
        setCollectionMeta(registryKey, { storyEntityDismissedMerges: dismissed });
        const fileWithDismissed = await exportCollection(COLLECTION_ID, SETTINGS, { backend: 'qdrant', source: 'openrouter', model: '' });
        expect(fileWithDismissed.settings.storyEntityDismissedMerges).toEqual(dismissed);
        extension_settings.vecttauri.collections = {};

        await importCollection(fileWithDismissed, SETTINGS, { overwrite: true });
        expect(getCollectionMeta(registryKey).storyEntityDismissedMerges).toEqual(dismissed);

        // An export from before the field existed carries none: the collection's refused suggestions stay.
        setCollectionMeta(registryKey, { storyEntityDismissedMerges: dismissed });
        const olderFile = { ...exportFile, settings: { ...exportFile.settings } };
        delete olderFile.settings.storyEntityDismissedMerges;
        await importCollection(olderFile, SETTINGS, { overwrite: true });
        expect(getCollectionMeta(registryKey).storyEntityDismissedMerges).toEqual(dismissed);

        // A file that carries an empty list writes it, as for the other StoryArc lists.
        setCollectionMeta(registryKey, { storyEntityDismissedMerges: dismissed });
        await importCollection(exportFile, SETTINGS, { overwrite: true });
        expect(getCollectionMeta(registryKey).storyEntityDismissedMerges).toEqual([]);
    });

    it('fails the export when the collection cannot be read, rather than writing part of it', async () => {
        vi.stubGlobal('fetch', async (url) => {
            if (String(url).endsWith('/chunks/list')) {
                return { ok: false, status: 500, statusText: 'Internal Server Error', json: async () => ({ success: false, error: 'store could not read a chunk' }) };
            }
            throw new Error(`Unexpected request: ${url}`);
        });

        await expect(exportCollection(COLLECTION_ID, SETTINGS, { backend: 'qdrant', source: 'openrouter', model: '' }))
            .rejects.toThrow(/Failed to fetch chunks: 500/);
    });

    it("keeps Entity-Lore's record of the entries written from its events, and imports a collection without one with none", async () => {
        const registryKey = buildRegistryKey(COLLECTION_ID, SETTINGS);
        const entityLore = { bookName: 'VectFox NPCs - Tamsin', entries: { Rose: { state: 'written', uid: '0', writtenAtEvents: 12, contentHash: '42' }, Waitress: { state: 'not_named' } } };
        setCollectionMeta(registryKey, { entityLore });
        const fileWithRecord = await exportCollection(COLLECTION_ID, SETTINGS, { backend: 'qdrant', source: 'openrouter', model: '' });
        expect(fileWithRecord.settings.entityLore).toEqual(entityLore);
        extension_settings.vecttauri.collections = {};

        await importCollection(fileWithRecord, SETTINGS, { overwrite: true });
        expect(getCollectionMeta(registryKey).entityLore).toEqual(entityLore);

        extension_settings.vecttauri.collections = {};
        await importCollection(exportFile, SETTINGS, { overwrite: true });
        expect(getCollectionMeta(registryKey).entityLore).toBeUndefined();
    });

    it('imports a file from before hidden names with none hidden', async () => {
        const registryKey = buildRegistryKey(COLLECTION_ID, SETTINGS);
        delete exportFile.settings.storyEntityHiddenNames;

        await importCollection(exportFile, SETTINGS, { overwrite: true });

        expect(getCollectionMeta(registryKey).storyEntityHiddenNames).toEqual([]);
    });

    it('keeps the lists of the collection a file from VectFox 3.6 replaces, as the file carries none', async () => {
        const registryKey = buildRegistryKey(COLLECTION_ID, SETTINGS);
        setCollectionMeta(registryKey, ENTITY_LISTS);
        const releasedFile = { ...exportFile, settings: { alwaysActive: false, triggers: [], triggerMatchMode: 'any', context: '', xmlTag: '' } };

        await importCollection(releasedFile, SETTINGS, { overwrite: true });

        expect(getCollectionMeta(registryKey)).toMatchObject(ENTITY_LISTS);
    });

    it('keeps the categories and the sorted names of the collection a file with merges and hidden names alone replaces', async () => {
        const registryKey = buildRegistryKey(COLLECTION_ID, SETTINGS);
        setCollectionMeta(registryKey, ENTITY_LISTS);
        const earlierFile = { ...exportFile, settings: { storyEntityMerges: { Heron: ['Captain Heron'] }, storyEntityHiddenNames: [] } };

        await importCollection(earlierFile, SETTINGS, { overwrite: true });

        expect(getCollectionMeta(registryKey)).toMatchObject({ ...ENTITY_LISTS, storyEntityMerges: { Heron: ['Captain Heron'] }, storyEntityHiddenNames: [] });
    });

    it("writes a file's StoryArc lists over the collection's as they are, empty ones too", async () => {
        const registryKey = buildRegistryKey(COLLECTION_ID, SETTINGS);
        const emptyLists = { storyEntityMerges: {}, storyEntityCategories: {}, storyEntityWordKinds: {}, storyEntityWordKindsByUser: {}, storyEntityHiddenNames: [] };
        expect(exportFile.settings).toMatchObject(emptyLists);
        setCollectionMeta(registryKey, ENTITY_LISTS);

        await importCollection(exportFile, SETTINGS, { overwrite: true });

        for (const [field, emptyList] of Object.entries(emptyLists)) expect(getCollectionMeta(registryKey)[field], field).toEqual(emptyList);
    });

    // What an event stored by EventBase carries in its metadata goes through an export and an import whole.
    it('keeps every field an event carries through an export and an import', async () => {
        const richMetadata = {
            eventbase: true,
            event_id: 'event-10',
            event_type: 'dialogue_significant',
            importance: 7,
            DateTime: '2026-01-01T00:00:00.000Z',
            scene_time: 'the third bell',
            cause: 'the gate opened',
            result: 'the guard turned',
            characters: ['Rose'],
            locations: ['the harbor'],
            items: ['a brass key'],
            concepts: ['the tide'],
            keywords: ['gate'],
            open_threads: ['who holds the key'],
            sub_tags: { Rose: ['title'] },
            should_persist: true,
            source_message_ids: [10, 11],
            source_message_hashes: [66, 'abc123'],
            source_window_start: 10,
            source_window_end: 11,
            window_event_order: 0,
            timeline_sort_key: 100000,
            created_at: 1767225600000,
            real_world_date: '2026-01-01T00:00:00.000Z',
            schema_version: 1.4,
            eventbase_schema_version: 1.4,
            change_number: 3,
            embeddingSource: 'openrouter',
            embeddingModel: 'baai/bge-m3',
            story_links: [],
        };
        storedItems = [{ hash: FIRST_HASH, text: 'the gate opens', vector: [0.1, 0.2, 0.3], metadata: richMetadata }];
        const richFile = await exportCollection(COLLECTION_ID, SETTINGS, { backend: 'qdrant', source: 'openrouter', model: '' });

        await importCollection(richFile, SETTINGS, { overwrite: true });

        const [stored] = storedItems;
        for (const [field, value] of Object.entries(richMetadata)) {
            expect(stored.metadata[field], field).toEqual(value);
        }
    });

    // A file a shared shelf hands around may carry metadata of shapes no writer stores: none is written as it
    // came, and a chunk marked an event with no event_id is stored as a plain chunk.
    it('writes none of a chunk metadata\'s shapes no writer stores', async () => {
        storedItems = [
            {
                hash: FIRST_HASH, text: 'the gate opens', vector: [0.1, 0.2, 0.3],
                metadata: { eventbase: true, event_id: 'event-10', story_links: 'abc', keywords: 'gate harbor', characters: 'Rose', anything: { nested: true } },
            },
            {
                hash: SECOND_HASH, text: 'the guard falls', vector: [0.1, 0.2, 0.3],
                metadata: { eventbase: true, source_window_start: 20, story_links: [null] },
            },
        ];
        const bancalFile = await exportCollection(COLLECTION_ID, SETTINGS, { backend: 'qdrant', source: 'openrouter', model: '' });

        await importCollection(bancalFile, SETTINGS, { overwrite: true });

        const [first, second] = storedItems;
        expect(first.metadata).toMatchObject({ eventbase: true, event_id: 'event-10' });
        expect(first.metadata).not.toHaveProperty('story_links');
        // The keywords string of the file is not stored; the payload's own empty list is what the insert stamps.
        expect(first.metadata.keywords).toEqual([]);
        expect(first.metadata).not.toHaveProperty('characters');
        expect(first.metadata).not.toHaveProperty('anything');
        expect(second.metadata).not.toHaveProperty('eventbase');
        expect(second.metadata).not.toHaveProperty('story_links');
        expect(second.text).toBe('the guard falls');
        // And nothing stored can throw the next retrieval over.
        expect(buildStoryLinkGraph(eventsAsRetrievalReadsThem())).toBeDefined();
        expect(measureStoryLinkCoverage(eventsAsRetrievalReadsThem())).toBeDefined();
    });

    it('leaves an event_id repeated in the file on the first chunk that carries it', async () => {
        storedItems = [
            storedEvent(FIRST_HASH, 'the gate opens', 10, []),
            { hash: SECOND_HASH, text: 'the guard falls', vector: [0.1, 0.2, 0.3], metadata: { eventbase: true, event_id: 'event-10', source_window_start: 20, source_window_end: 21, story_links: [] } },
        ];
        const doubledFile = await exportCollection(COLLECTION_ID, SETTINGS, { backend: 'qdrant', source: 'openrouter', model: '' });

        await importCollection(doubledFile, SETTINGS, { overwrite: true });

        const events = eventsAsRetrievalReadsThem();
        expect(events).toHaveLength(1);
        expect(events[0].event_id).toBe('event-10');
        expect(storedItems.map(item => item.text)).toEqual(['the gate opens', 'the guard falls']);
        expect(storedItems[1].metadata).not.toHaveProperty('event_id');
        expect(storedItems[1].metadata).not.toHaveProperty('eventbase');
    });

    // An export an import would refuse is refused before it becomes a file. Sizes are measured chunk by chunk, so a
    // collection near the 400 MiB import cap is measured without allocating its JSON, and each format has its ceiling.
    it('measures the pretty JSON download and the compact PNG payload exactly, chunk by chunk', () => {
        const sample = {
            version: '1.0.0',
            collection: { id: COLLECTION_ID },
            settings: { storyEntityMerges: { Rose: ['Rosie'] } },
            embedding: { source: 'openrouter', dimension: 3 },
            chunks: [
                storedEvent(FIRST_HASH, 'the gate opens', 10, []),
                { ...storedEvent(SECOND_HASH, 'the guard falls', 20, []), vector: [0.25, -1, 2] },
                { ...storedEvent(THIRD_HASH, 'the city answers', 30, []), text: 'the city answers — é' },
            ],
            stats: { chunkCount: 3 },
        };
        expect(serializedExportBytes(sample, { pretty: true })).toBe(Buffer.byteLength(JSON.stringify(sample, null, 2)));
        expect(serializedExportBytes(sample, { pretty: false })).toBe(Buffer.byteLength(JSON.stringify(sample)));
        const empty = { ...sample, chunks: [] };
        expect(serializedExportBytes(empty, { pretty: true })).toBe(Buffer.byteLength(JSON.stringify(empty, null, 2)));
        expect(serializedExportBytes(empty, { pretty: false })).toBe(Buffer.byteLength(JSON.stringify(empty)));

        const jsonTooLarge = exportSizeLimitProblem(sample, { format: 'json', maxBytes: 100 });
        expect(jsonTooLarge.problem).toMatch(/the file would take .* over the .* an import accepts/);
        expect(exportSizeLimitProblem(sample, { format: 'json', maxBytes: 10_000_000 }).problem).toBe('');

        const pngTooLarge = exportSizeLimitProblem(sample, { format: 'png', maxBytes: 100 });
        expect(pngTooLarge.problem).toMatch(/PNG card can be imported from; export it as JSON instead/);
        // The two formats' sizes differ: pretty JSON is never smaller than the compact payload.
        expect(serializedExportBytes(sample, { pretty: true })).toBeGreaterThan(serializedExportBytes(sample, { pretty: false }));
    });

    it('refuses an oversized JSON export before returning it, with the format and its ceiling named', async () => {
        await expect(exportCollection(COLLECTION_ID, SETTINGS, {
            backend: 'qdrant', source: 'openrouter', model: '', format: 'json', maxExportBytes: 100,
        })).rejects.toThrow(/Export refused: the file would take .* over the 100 B an import accepts/);
    });

    it('refuses an oversized PNG export, naming the PNG read-back ceiling and the JSON alternative', async () => {
        await expect(exportCollection(COLLECTION_ID, SETTINGS, {
            backend: 'qdrant', source: 'openrouter', model: '', format: 'png', maxExportBytes: 100,
        })).rejects.toThrow(/Export refused: its data would take .* over the 100 B a PNG card can be imported from; export it as JSON instead/);

        // A collection within its ceiling still exports.
        await expect(exportCollection(COLLECTION_ID, SETTINGS, {
            backend: 'qdrant', source: 'openrouter', model: '', format: 'png', maxExportBytes: 10_000_000,
        })).resolves.toMatchObject({ chunks: expect.any(Array) });
    });

    it('refuses to download a JSON file the import would refuse, creating no Blob, URL or download', () => {
        const realDocument = globalThis.document;
        const realURL = globalThis.URL;
        const createElement = vi.fn(() => ({ click: vi.fn(), download: '' }));
        const createObjectURL = vi.fn(() => 'blob:export');
        const revokeObjectURL = vi.fn();
        globalThis.document = { createElement, body: { appendChild: vi.fn(), removeChild: vi.fn() } };
        globalThis.URL = { createObjectURL, revokeObjectURL };
        try {
            const small = { type: 'collection', collection: { id: 'c' }, chunks: [{ text: 'hi' }] };
            expect(() => downloadExport(small, 'c', { maxImportBytes: 10 }))
                .toThrow(/too large to import: the file would take .* over the 10 B an import accepts/);
            expect(createObjectURL).not.toHaveBeenCalled();
            expect(createElement).not.toHaveBeenCalled();

            downloadExport(small, 'c', { maxImportBytes: 10_000_000 });
            expect(createObjectURL).toHaveBeenCalledTimes(1);
            expect(revokeObjectURL).toHaveBeenCalledTimes(1);
            const anchor = createElement.mock.results[0].value;
            expect(anchor.download).toBe('c.vectfox.json');
            expect(anchor.click).toHaveBeenCalledTimes(1);
        } finally {
            globalThis.document = realDocument;
            globalThis.URL = realURL;
        }
    });
});

describe('what an import writes over, read before the Database Browser asks', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        extension_settings.vecttauri = { collections: {}, vecttauri_collection_registry: [] };
    });

    const fileFromAnotherAccount = () => ({
        collection: { id: 'vf_eventbase_qdrant_wanderer_tamsin_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa', name: 'Tamsin at sea' },
        embedding: { source: 'openrouter', backend: 'qdrant' },
        settings: { storyEntityMerges: {}, storyEntityHiddenNames: [] },
        chunks: [{ text: 'the gate opens', index: 0, metadata: {} }],
    });

    it('reads the collection under the ID the import writes to, with its record and chunk count', async () => {
        const registryKey = buildRegistryKey(COLLECTION_ID, SETTINGS);
        setCollectionMeta(registryKey, { storyEntityMerges: { Rose: ['Rosie'] } });
        getSavedHashes.mockResolvedValue([FIRST_HASH, SECOND_HASH]);

        const target = await readImportTarget(fileFromAnotherAccount(), SETTINGS);

        expect(target).toMatchObject({ collectionId: COLLECTION_ID, registryKey, file: { typedName: 'Tamsin at sea' } });
        expect(target.here).toMatchObject({ chunkCount: 2, meta: { storyEntityMerges: { Rose: ['Rosie'] } }, chatLockCount: 0, characterLockCount: 0 });
        expect(getSavedHashes).toHaveBeenCalledWith(COLLECTION_ID, SETTINGS);
    });

    it('gives no count, and logs why, when the backend refuses to list the chunks', async () => {
        getSavedHashes.mockRejectedValue(new Error('503 Service Unavailable'));

        const target = await readImportTarget(fileFromAnotherAccount(), SETTINGS);

        expect(target.here.chunkCount).toBeNull();
        expect(log.warn).toHaveBeenCalledWith(expect.stringContaining(COLLECTION_ID), expect.any(Error));
    });
});
