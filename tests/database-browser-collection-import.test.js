/**
 * @vitest-environment jsdom
 *
 * The Database Browser's Import a collection, pressed as a user would, with a collection file: before it imports, its
 * confirm names what the file holds, StoryArc's lists included, then everything the import replaces in the collection
 * here with the file's ID, and what of that collection it keeps because the file carries none, as a file from
 * VectFox 3.6 carries no StoryArc lists. With nothing here to replace, it says the import replaces nothing. Cancel
 * imports nothing. Done, failed or stopped, it scans the collections again, as opening the browser does, so the row of the
 * collection it replaced counts the chunks that collection holds now, not those the scan on opening read.
 *
 * The real browser and the words of collection-import-core.js run; the collections' reads and import, the file picker,
 * the dialogs and the host modules are stubbed, and its dialog is the page.
 */
/* global document -- this file runs under the jsdom environment */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import $ from 'jquery';
import { describeTruncatedBulkExport, describeTruncatedExport, summarizeTruncatedExport } from '../src/features/database-browser/truncated-export-core.js';

const host = vi.hoisted(() => ({ answer: true, close: null, fileData: null, target: null, collections: [], exportData: null }));

vi.mock('../src/features/collections/index.js', async () => {
    const words = await import('../src/features/collections/collection-import-core.js');
    return {
        loadAllCollections: vi.fn(async () => host.collections.map(collection => ({ ...collection }))),
        exportCollection: vi.fn(async () => host.exportData),
        embedDataInPNG: vi.fn(async () => new Uint8Array([137, 80, 78, 71])),
        downloadPNG: vi.fn(),
        convertToPNG: vi.fn(async () => null),
        getCollectionListing: () => [],
        cleanupOrphanedMeta: () => ({ removed: 0 }),
        sanitizeHandleId: name => String(name ?? '').toLowerCase(),
        downloadExport: vi.fn(),
        readImportFile: vi.fn(async () => host.fileData),
        exportFileKind: data => (typeof data?.type === 'string' && data.type !== 'multi' ? data.type : 'collection'),
        MAX_IMPORT_FILE_BYTES: 400 * 1024 * 1024,
        getExportInfo: data => ({
            collections: [{ name: data.collection.name }],
            totalChunks: data.chunks.length,
            totalChunksWithVectors: data.chunks.length,
            embedding: null,
        }),
        validateImportData: () => ({ valid: true, errors: [], warnings: [], compatible: true }),
        readImportTarget: vi.fn(async () => host.target),
        describeImportOverCollection: words.describeImportOverCollection,
        storyArcListsLine: words.storyArcListsLine,
        importCollection: vi.fn(async () => ({ success: true, chunkCount: 2, usedVectors: true })),
    };
});
vi.mock('../src/features/lorebase/index.js', () => ({
    KEYS: 'keys',
    VECTORS: 'vectors',
    LOREBASE_KEYS_FILE_TYPE: 'vectfox-lorebase-keys',
    LOREBASE_LOREBOOK_FILE_TYPE: 'vectfox-lorebase-lorebook',
    LOREBASE_VECTORS_FILE_TYPE: 'vectfox-lorebase-vectors',
    loreBaseStorageRows: async () => [],
}));
vi.mock('../src/features/eventbase/index.js', () => ({ STORY_LINKS_FILE_TYPE: 'vectfox-story-links' }));
vi.mock('../src/features/vector-backend/index.js', () => ({ clearCollectionMetadataCache: vi.fn() }));
vi.mock('../src/features/embedding/index.js', () => ({ searchPieces: text => [text], getModelFromSettings: () => 'baai/bge-m3' }));
vi.mock('../src/shared/similharity-plugin.js', () => ({ checkPluginAvailable: async () => true }));
vi.mock('../src/shared/pick-files.js', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        pickFiles: vi.fn(async () => [{ name: 'tamsin.vectfox.json', size: 100, type: 'application/json' }]),
        imageFileProblem: vi.fn(async (file) => actual.imageFileProblem(file)),
    };
});
vi.mock('../src/sillytavern/popup.js', () => ({
    confirmPopup: vi.fn(async () => host.answer),
    // The dialog door: the browser is on the page while it is open, until the test closes it.
    openPanelPopup: vi.fn((root) => {
        document.body.append(root);
        return new Promise((resolve) => { host.close = resolve; });
    }),
}));
vi.mock('../src/sillytavern/chat.js', () => ({ getCurrentChatId: () => 'chat-1', getContext: () => ({ name1: 'Heron' }), chat_metadata: {} }));
vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { error: vi.fn(), warn: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn() } }));
vi.mock('../src/features/database-browser/chunk-visualizer.js', () => ({ openChunkVisualizer: vi.fn() }));
vi.mock('../src/features/database-browser/size-inspector.js', () => ({ bindSizeInspector: vi.fn() }));
vi.mock('../src/features/database-browser/collection-dialogs.js', () => ({ editCollectionSettings: vi.fn(), renameCollection: vi.fn(), switchCollectionModel: vi.fn() }));
vi.mock('../src/shared/progress-tracker.js', () => ({
    progressTracker: { show: vi.fn(), updateProgress: vi.fn(), setCancelHandler: vi.fn(), clearCancelHandler: vi.fn(), complete: vi.fn(), hide: vi.fn() },
}));

const { initializeDatabaseBrowser, openDatabaseBrowser } = await import('../src/features/database-browser/database-browser.js');
const { confirmPopup } = await import('../src/sillytavern/popup.js');
const { imageFileProblem } = await import('../src/shared/pick-files.js');
const { importCollection, loadAllCollections, readImportTarget, downloadExport, downloadPNG } = await import('../src/features/collections/index.js');

const SETTINGS = { vector_backend: 'qdrant', embedding_provider: 'openrouter', superadmin: true, story_arc_mode_enabled: true };
const COLLECTION_ID = 'vf_eventbase_qdrant_heron_tamsin_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const EMPTY_META = { enabled: true, autoSync: false, displayName: null, storyEntityMerges: {}, storyEntityHiddenNames: [] };
const MERGES_HERE = { Tamsin: ['Tam'], Heron: ['the captain', 'Captain Heron'] };
// The settings block VectFox 3.6 writes into every collection file: no StoryArc lists.
const RELEASED_FILE_SETTINGS = { alwaysActive: false, triggers: [], triggerMatchMode: 'any', context: '', xmlTag: '' };
initializeDatabaseBrowser(SETTINGS);

const sentencesOf = lines => lines.flatMap(line => [line.text, line.name, ...(line.parts ?? []).map(part => part.name)]).filter(Boolean);
const collectionFile = settings => ({
    version: '1.0.0',
    collection: { id: COLLECTION_ID, name: 'Tamsin at sea' },
    settings,
    chunks: [{ text: 'the gate opens' }, { text: 'the guard falls' }],
});
const targetHere = (here, file) => ({
    collectionId: COLLECTION_ID,
    registryKey: `qdrant:${COLLECTION_ID}`,
    here: { name: 'Tamsin, first voyage', chunkCount: 0, meta: EMPTY_META, chatLockCount: 0, characterLockCount: 0, ...here },
    file: { settings: file.settings, typedName: 'Tamsin at sea' },
});

async function pressImport() {
    void openDatabaseBrowser();
    await vi.waitFor(() => expect(document.querySelector('[data-browser-action="import"]')).not.toBeNull());
    document.querySelector('[data-browser-action="import"]').click();
    await vi.waitFor(() => expect(confirmPopup).toHaveBeenCalled());
    return sentencesOf(confirmPopup.mock.calls[0][0]);
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('$', $);
    vi.stubGlobal('toastr', { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() });
    host.answer = true;
    host.collections = [];
    host.exportData = null;
});

afterEach(async () => {
    host.close?.();
    await new Promise(resolve => setTimeout(resolve, 0));
    document.body.innerHTML = '';
});

describe('Import a collection with a collection file', () => {
    it('names what it replaces in the collection here with the file\'s ID, and Cancel imports nothing', async () => {
        host.answer = false;
        host.fileData = collectionFile({ storyEntityMerges: { Rose: ['Rosie'] }, storyEntityHiddenNames: [] });
        host.target = targetHere({ chunkCount: 1100, meta: { ...EMPTY_META, storyEntityMerges: MERGES_HERE, autoSync: true }, chatLockCount: 2 }, host.fileData);

        const sentences = await pressImport();

        expect(readImportTarget).toHaveBeenCalledWith(host.fileData, SETTINGS);
        expect(sentences).toEqual([
            'Import this collection?',
            'Name:', 'Tamsin at sea',
            'Chunks:', '2, 2 with vectors',
            "StoryArc's Entity tab:", '1 name merged into another',
            'Import replaces, in the collection here with this ID:', 'Tamsin, first voyage',
            'Deleted:', '1100 chunks, with the StoryArc links of their events',
            "Names merged into another on StoryArc's Entity tab:", "3, with the file's 1",
            'Locked to:', '2 chats, unlocked',
            'Auto-sync:', 'on, turned off',
            'Import replaces them. Cancel leaves everything as it is.',
        ]);
        expect(importCollection).not.toHaveBeenCalled();
    });

    it('says it replaces nothing when no collection here has the ID, and imports once confirmed', async () => {
        host.fileData = collectionFile({ storyEntityMerges: {}, storyEntityHiddenNames: [] });
        host.target = targetHere({}, host.fileData);

        const sentences = await pressImport();

        expect(sentences).not.toContain('Import replaces, in the collection here with this ID:');
        expect(sentences.at(-1)).toBe('Import adds it and replaces nothing here. Cancel leaves everything as it is.');
        await vi.waitFor(() => expect(importCollection).toHaveBeenCalledWith(host.fileData, SETTINGS, { overwrite: true }));
    });

    it('names the ID it imports under when the file carries no typed name, never the old ID a file whose ID was changed by hand still carries', async () => {
        const branchId = 'vf_eventbase_qdrant_heron_tamsin_bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
        host.answer = false;
        host.fileData = { ...collectionFile({ storyEntityMerges: {}, storyEntityHiddenNames: [] }), collection: { id: branchId, name: COLLECTION_ID } };
        host.target = { ...targetHere({}, host.fileData), collectionId: branchId, registryKey: `qdrant:${branchId}`, file: { settings: host.fileData.settings, typedName: undefined } };

        const sentences = await pressImport();

        expect(sentences.slice(0, 3)).toEqual(['Import this collection?', 'Name:', branchId]);
        expect(sentences).not.toContain(COLLECTION_ID);
        expect(importCollection).not.toHaveBeenCalled();
    });

    it('keeps the StoryArc lists of the collection a file from VectFox 3.6 replaces, and says so', async () => {
        host.answer = false;
        host.fileData = collectionFile(RELEASED_FILE_SETTINGS);
        host.target = targetHere({ chunkCount: 40, meta: { ...EMPTY_META, storyEntityMerges: MERGES_HERE, storyEntityHiddenNames: ['Guard'] } }, host.fileData);

        const sentences = await pressImport();

        expect(sentences).not.toContain("StoryArc's Entity tab:");
        expect(sentences.slice(-5)).toEqual([
            'Deleted:', '40 chunks, with the StoryArc links of their events',
            'Kept, as the file carries none:', '3 names merged into another, 1 name hidden',
            'Import replaces them. Cancel leaves everything as it is.',
        ]);
    });

    // The first scan is the one opening makes; the second is the import's, which reads the chunk counts it left.
    it('scans the collections again once it has imported', async () => {
        host.fileData = collectionFile({ storyEntityMerges: {}, storyEntityHiddenNames: [] });
        host.target = targetHere({ chunkCount: 1822 }, host.fileData);

        await pressImport();

        await vi.waitFor(() => expect(loadAllCollections).toHaveBeenCalledTimes(2));
        expect(loadAllCollections).toHaveBeenNthCalledWith(1, SETTINGS, true);
        expect(loadAllCollections).toHaveBeenLastCalledWith(SETTINGS, true);
    });

    it('scans the collections again when the import is stopped, as it may have written part of the file', async () => {
        importCollection.mockRejectedValueOnce(Object.assign(new Error('Import stopped by user'), { name: 'AbortError' }));
        host.fileData = collectionFile({ storyEntityMerges: {}, storyEntityHiddenNames: [] });
        host.target = targetHere({ chunkCount: 1822 }, host.fileData);

        await pressImport();

        await vi.waitFor(() => expect(loadAllCollections).toHaveBeenCalledTimes(2));
        expect(globalThis.toastr.info).toHaveBeenCalledWith('Import stopped', 'VectFox');
        expect(loadAllCollections).toHaveBeenLastCalledWith(SETTINGS, true);
    });

    it('ends the Reading progress when the file read is stopped, so a reopened Progress is not left frozen', async () => {
        const { progressTracker } = await import('../src/shared/progress-tracker.js');
        const { readImportFile } = await import('../src/features/collections/index.js');
        readImportFile.mockRejectedValueOnce(Object.assign(new Error('Import stopped by user'), { name: 'AbortError' }));

        void openDatabaseBrowser();
        await vi.waitFor(() => expect(document.querySelector('[data-browser-action="import"]')).not.toBeNull());
        progressTracker.complete.mockClear();
        document.querySelector('[data-browser-action="import"]').click();

        await vi.waitFor(() => expect(globalThis.toastr.info).toHaveBeenCalledWith('Import stopped', 'VectFox'));
        expect(confirmPopup).not.toHaveBeenCalled();
        expect(progressTracker.complete).toHaveBeenCalledWith(false, 'Import stopped');
        expect(progressTracker.clearCancelHandler).toHaveBeenCalled();
        expect(progressTracker.hide).toHaveBeenCalled();
        // The run is marked over before the panel is hidden (complete stops its timer and verdict).
        expect(progressTracker.complete.mock.invocationCallOrder[0])
            .toBeLessThan(progressTracker.hide.mock.invocationCallOrder.at(-1));
    });

    it('ends the Reading progress when the file read succeeds, before the import starts its own', async () => {
        const { progressTracker } = await import('../src/shared/progress-tracker.js');
        host.fileData = collectionFile({ storyEntityMerges: {}, storyEntityHiddenNames: [] });
        host.target = targetHere({ chunkCount: 1822 }, host.fileData);

        await pressImport();

        expect(progressTracker.complete).toHaveBeenCalledWith(true, 'Read import file');
    });

    it('scans the collections again when the import fails, as the collection it replaced may be gone', async () => {
        importCollection.mockRejectedValueOnce(new Error('The original content could not be put back'));
        host.fileData = collectionFile({ storyEntityMerges: {}, storyEntityHiddenNames: [] });
        host.target = targetHere({ chunkCount: 1822 }, host.fileData);

        await pressImport();

        await vi.waitFor(() => expect(globalThis.toastr.error).toHaveBeenCalled());
        await vi.waitFor(() => expect(loadAllCollections).toHaveBeenCalledTimes(2));
        expect(loadAllCollections).toHaveBeenLastCalledWith(SETTINGS, true);
    });

    it('warns in the import confirmation, before overwriting, when the file is a truncated export', async () => {
        host.answer = false;
        host.fileData = {
            ...collectionFile({ storyEntityMerges: {}, storyEntityHiddenNames: [] }),
            truncated: true,
            chunks: Array.from({ length: 50000 }, () => ({ text: 'the gate opens' })),
            stats: { chunkCount: 50000, chunksWithVectors: 50000, truncated: true },
        };
        host.target = targetHere({ chunkCount: 60000 }, host.fileData);

        const sentences = await pressImport();

        const warning = sentences.find(sentence => String(sentence).toLowerCase().includes('truncated'));
        expect(warning).toBeTruthy();
        expect(warning).toContain('50000');
        expect(warning).toContain('may be missing');
        // The warning sits in the confirmation itself, ahead of the overwrite's own lines.
        expect(sentences.indexOf(warning)).toBeLessThan(sentences.indexOf('Import replaces them. Cancel leaves everything as it is.'));
        expect(importCollection).not.toHaveBeenCalled();
    });
});

describe('Truncated exports in the Database Browser', () => {
    const ROAD = {
        id: 'vf_character_qdrant_heron_mirasroad_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
        registryKey: 'qdrant:vf_character_qdrant_heron_mirasroad_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
        name: "Mira's road",
        type: 'character',
        backend: 'qdrant',
        chunkCount: 50000,
        enabled: true,
        scope: 'character',
    };
    const exportDataOf = (truncated, chunkCount) => ({
        truncated,
        stats: { chunkCount, chunksWithVectors: chunkCount, truncated },
        chunks: Array.from({ length: Math.min(chunkCount, 3) }, () => ({ text: 'the gate opens' })),
    });
    const warningText = () => globalThis.toastr.warning.mock.calls.map(([message]) => String(message)).join('\n');

    async function openWithRoad() {
        host.collections = [ROAD];
        host.answer = true;
        void openDatabaseBrowser();
        await vi.waitFor(() => expect(document.querySelector('[data-collection-action="export-json"]')).not.toBeNull());
    }

    it('warns on a truncated JSON export instead of only saying it exported, carrying the chunk count', async () => {
        host.exportData = exportDataOf(true, 50000);
        await openWithRoad();

        document.querySelector('[data-collection-action="export-json"]').click();

        await vi.waitFor(() => expect(globalThis.toastr.warning).toHaveBeenCalled());
        expect(downloadExport).toHaveBeenCalledWith(host.exportData, ROAD.name);
        expect(warningText()).toContain('truncated at the export limit');
        expect(warningText()).toContain('50000');
        expect(warningText()).toContain('may be missing');
        expect(globalThis.toastr.success.mock.calls.map(([message]) => String(message)).join('\n')).not.toContain('truncated');
    });

    it('still says Exported on an untruncated JSON export', async () => {
        host.exportData = exportDataOf(false, 3);
        await openWithRoad();

        document.querySelector('[data-collection-action="export-json"]').click();

        await vi.waitFor(() => expect(globalThis.toastr.success).toHaveBeenCalled());
        expect(globalThis.toastr.success).toHaveBeenCalledWith('Exported 3 chunks (3 with vectors)', 'VectFox Export');
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });

    it('warns on a truncated PNG export, carrying the chunk count', async () => {
        host.exportData = exportDataOf(true, 50000);
        await openWithRoad();

        document.querySelector('[data-collection-action="export-png"]').click();

        await vi.waitFor(() => expect(globalThis.toastr.warning).toHaveBeenCalled());
        expect(downloadPNG).toHaveBeenCalled();
        expect(warningText()).toContain('truncated at the export limit');
        expect(warningText()).toContain('50000');
        expect(warningText()).toContain('may be missing');
    });

    it('refuses a PNG card over the import file cap, downloading nothing', async () => {
        host.exportData = exportDataOf(false, 3);
        const { embedDataInPNG } = await import('../src/features/collections/index.js');
        embedDataInPNG.mockResolvedValueOnce({ length: 400 * 1024 * 1024 + 1 });
        await openWithRoad();

        document.querySelector('[data-collection-action="export-png"]').click();

        await vi.waitFor(() => expect(globalThis.toastr.error).toHaveBeenCalled());
        expect(String(globalThis.toastr.error.mock.calls.at(-1)[0])).toMatch(/PNG export failed: the PNG file would take .* over the .* an import accepts/);
        expect(downloadPNG).not.toHaveBeenCalled();
    });

    it('refuses its own picture over the image ceilings and exports nothing', async () => {
        imageFileProblem.mockResolvedValueOnce('Image too large: 20000×20000 (400000000 pixels, max 32000000).');
        await openWithRoad();

        document.querySelector('[data-collection-action="export-png"]').click();

        await vi.waitFor(() => expect(globalThis.toastr.error).toHaveBeenCalledWith('Image too large: 20000×20000 (400000000 pixels, max 32000000).', 'VectFox Export'));
        expect(downloadPNG).not.toHaveBeenCalled();
    });

    it('warns on a bulk export when one of the ticked collections truncated, naming it and its count', async () => {
        host.exportData = exportDataOf(true, 50000);
        await openWithRoad();
        const box = document.querySelector('[data-collection-select]');
        $(box).prop('checked', true).trigger('change');

        document.querySelector('[data-browser-action="bulk-export"]').click();

        await vi.waitFor(() => expect(globalThis.toastr.warning).toHaveBeenCalled());
        expect(warningText()).toContain('truncated at the export limit');
        expect(warningText()).toContain('50000');
        expect(warningText()).toContain(ROAD.name);
        expect(warningText()).toContain('may be missing');
    });
});

describe('truncated-export-core summaries and counter fallbacks', () => {
    it('summarizes a truncated bulk export to name and carried count only, holding no reference to the full export', () => {
        const exportData = { truncated: true, stats: { chunkCount: 50000, truncated: true }, chunks: [{ text: 'the gate opens' }] };

        const summary = summarizeTruncatedExport("Mira's road", exportData);

        expect(summary).toEqual({ name: "Mira's road", chunkCount: 50000 });
        expect(Object.keys(summary).sort()).toEqual(['chunkCount', 'name']);
        // The summary copied the count out: changing or dropping the full export cannot reach it.
        exportData.stats.chunkCount = 1;
        exportData.chunks.length = 0;
        expect(summary.chunkCount).toBe(50000);
        expect(describeTruncatedBulkExport([summary])).toContain("Mira's road");
        expect(describeTruncatedBulkExport([summary])).toContain('50000');
        expect(describeTruncatedBulkExport([summary])).toContain('may be missing');
    });

    it('summarizes nothing for an untruncated export, so the bulk loop retains nothing for it', () => {
        expect(summarizeTruncatedExport("Mira's road", { truncated: false, stats: { chunkCount: 3 } })).toBeNull();
        expect(describeTruncatedBulkExport([])).toBeNull();
    });

    it('falls back to chunks.length when stats carries no count, and omits the count when neither carries one', () => {
        expect(describeTruncatedExport({ truncated: true, chunks: [{}, {}] })).toContain('2 chunks exported');
        expect(describeTruncatedExport({ stats: { truncated: true } })).toBe(
            'Warning: truncated at the export limit, and chunks beyond the limit may be missing.',
        );
        expect(describeTruncatedExport({ truncated: true })).toBe(
            'Warning: truncated at the export limit, and chunks beyond the limit may be missing.',
        );
        expect(summarizeTruncatedExport('Road', { truncated: true })).toEqual({ name: 'Road', chunkCount: null });
    });
});
