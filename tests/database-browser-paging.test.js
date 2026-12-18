/**
 * @vitest-environment jsdom
 *
 * The Database Browser's StoryArc links rows read one page of each collection at open, not the whole collection
 * (src/features/database-browser/database-browser.js): the page the Chunk Visualizer's size names, through the route
 * it reads a collection with, with the collection's own total from the transport; the next page when the pager asks
 * for it, the same events in the same order a whole-collection read used to reach; the page's link counts filled in;
 * and the header's per-collection counters still right, without a second full scan of every collection.
 *
 * The real browser and its markup run; the collections, the transport, EventBase's links route, LoreBase's storage,
 * the dialogs and the host modules are stubbed, and the browser's dialog is the page.
 */
/* global document -- this file runs under the jsdom environment */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import $ from 'jquery';
import { LIST_PAGE_SIZE } from '../src/features/database-browser/chunk-visualizer-core.js';

const host = vi.hoisted(() => ({ close: null, collections: [], calls: [], events: [] }));
const eventbase = vi.hoisted(() => ({ readCollectionLinkCoverage: vi.fn() }));

vi.mock('../src/features/collections/index.js', () => ({
    loadAllCollections: async () => host.collections.map(collection => ({ ...collection })),
    clearCollectionRegistry: vi.fn(),
    deleteCollection: vi.fn(),
    sanitizeHandleId: name => String(name ?? '').toLowerCase(),
    getCollectionListing: () => [],
    cleanupOrphanedMeta: () => ({ removed: 0 }),
    setCollectionEnabled: vi.fn(),
    getCollectionLockCount: () => 0,
    getCollectionCharacterLockCount: () => 0,
    exportCollection: vi.fn(),
    exportFileKind: vi.fn(),
    importCollection: vi.fn(),
    describeImportOverCollection: vi.fn(),
    downloadExport: vi.fn(),
    readImportFile: vi.fn(),
    readImportTarget: vi.fn(),
    storyArcListsLine: vi.fn(),
    validateImportData: vi.fn(),
    getExportInfo: vi.fn(),
    MAX_IMPORT_FILE_BYTES: 400 * 1024 * 1024,
    embedDataInPNG: vi.fn(),
    extractDataFromPNG: vi.fn(),
    downloadPNG: vi.fn(),
    readPNGFile: vi.fn(),
    convertToPNG: vi.fn(),
}));
vi.mock('../src/features/eventbase/index.js', async () => {
    const core = await import('../src/features/eventbase/story-arc-links-core.js');
    return {
        ...eventbase,
        STORY_LINKS_FILE_TYPE: 'vectfox-story-links',
        describeStoryLinkCoverage: core.describeStoryLinkCoverage,
        buildCollectionLinksFile: vi.fn(),
        compactCollection: vi.fn(),
        deleteStoryLinks: vi.fn(),
        describeCompaction: vi.fn(),
        describeStoryLinksImport: vi.fn(),
        planCollectionCompaction: vi.fn(),
        planStoryLinksDelete: vi.fn(),
        planStoryLinksImport: vi.fn(),
        writeImportedStoryLinks: vi.fn(),
    };
});
vi.mock('../src/features/lorebase/index.js', () => ({
    KEYS: 'keys',
    VECTORS: 'vectors',
    LOREBASE_KEYS_FILE_TYPE: 'vectfox-lorebase-keys',
    LOREBASE_LOREBOOK_FILE_TYPE: 'vectfox-lorebase-lorebook',
    LOREBASE_VECTORS_FILE_TYPE: 'vectfox-lorebase-vectors',
    currentEmbeddingModel: () => ({}),
    deleteStoredRow: vi.fn(),
    describeDelete: vi.fn(),
    describeExport: vi.fn(),
    describeImport: vi.fn(),
    describeImported: vi.fn(),
    describeLorebookExport: vi.fn(),
    describeLorebookImport: vi.fn(),
    describeLorebookImported: vi.fn(),
    exportLoreBook: vi.fn(),
    planLoreBookImport: vi.fn(),
    writeLoreBookImport: vi.fn(),
    describeRemovedLoreBook: vi.fn(),
    editLoreBookEntry: vi.fn(),
    exportStored: vi.fn(),
    loreBaseImportRow: vi.fn(),
    loreBaseStorageRows: async () => [],
    modelWords: vi.fn(),
    nothingToImportText: vi.fn(),
    openLoreBaseSelection: vi.fn(),
    planImport: vi.fn(),
    removeLoreBookAfterConfirm: vi.fn(),
    tenantChunkSource: vi.fn(),
    writeImport: vi.fn(),
}));
vi.mock('../src/features/vector-backend/index.js', () => ({
    clearCollectionMetadataCache: vi.fn(),
    qdrantTarget: (collectionId) => ({ collectionId, filters: {} }),
    queryMultipleCollections: vi.fn(),
    // The page route the browser reads: offset and limit as asked, the collection's total from the transport.
    listChunks: vi.fn(async (collectionId, settings, options = {}) => {
        const offset = options.offset ?? 0;
        const limit = options.limit ?? host.events.length;
        host.calls.push({ collectionId, offset, limit });
        return { items: host.events.slice(offset, offset + limit), total: host.events.length, offset, limit };
    }),
}));
vi.mock('../src/features/embedding/index.js', () => ({ searchPieces: text => [text] }));
vi.mock('../src/shared/similharity-plugin.js', () => ({ checkPluginAvailable: async () => true }));
vi.mock('../src/shared/pick-files.js', () => ({ pickFiles: vi.fn() }));
vi.mock('../src/sillytavern/popup.js', () => ({
    confirmPopup: vi.fn(async () => true),
    openPanelPopup: vi.fn((root) => {
        document.body.append(root);
        return new Promise((resolve) => { host.close = resolve; });
    }),
}));
vi.mock('../src/sillytavern/chat.js', () => ({ getCurrentChatId: () => 'chat-1', getContext: () => ({ name1: 'Rook' }), chat_metadata: {} }));
vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { error: vi.fn(), warn: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn() } }));
vi.mock('../src/features/database-browser/chunk-visualizer.js', () => ({ openChunkVisualizer: vi.fn() }));
vi.mock('../src/features/database-browser/size-inspector.js', () => ({ bindSizeInspector: vi.fn() }));
vi.mock('../src/features/database-browser/collection-dialogs.js', () => ({ editCollectionSettings: vi.fn(), renameCollection: vi.fn(), switchCollectionModel: vi.fn() }));

const { initializeDatabaseBrowser, openDatabaseBrowser } = await import('../src/features/database-browser/database-browser.js');

const MIRA = {
    id: 'vf_eventbase_qdrant_rook_mira_aaaa',
    registryKey: 'qdrant:vf_eventbase_qdrant_rook_mira_aaaa',
    name: 'Mira',
    type: 'chat',
    backend: 'qdrant',
    chunkCount: 1000,
    enabled: true,
    scope: 'chat',
};
const SETTINGS = { vector_backend: 'qdrant', story_arc_mode_enabled: true, superadmin: true };
initializeDatabaseBrowser(SETTINGS);

/**
 * A collection of `count` events, in the order the transport lists them. The first page is decided with no links, the
 * second links each event to the one before it (its first to an event off the page), and the rest are undecided.
 */
function eventsOf(count) {
    return Array.from({ length: count }, (_, index) => {
        const metadata = { eventbase: true, event_id: `event-${index}`, source_window_start: index };
        if (index < LIST_PAGE_SIZE) metadata.story_links = [];
        else if (index < LIST_PAGE_SIZE * 2) metadata.story_links = [{ event_id: `event-${index - 1}`, type: 'reply' }];
        return { hash: index + 1, text: `event ${index}`, metadata };
    });
}

const linksRow = key => document.querySelector(`[data-story-links-row="${key}"]`);
const pageButtons = () => [...document.querySelectorAll('[data-story-links-page]')];

async function openBrowser() {
    void openDatabaseBrowser();
    await vi.waitFor(() => expect(document.querySelectorAll('[data-collection-entry]').length).toBe(host.collections.length));
    await vi.waitFor(() => expect(linksRow(MIRA.registryKey)?.textContent).toMatch(/events decided/));
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('$', $);
    vi.stubGlobal('toastr', { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() });
    host.collections = [MIRA];
    MIRA.chunkCount = 1000;
    host.events = eventsOf(1000);
    host.calls = [];
});

afterEach(async () => {
    host.close?.();
    await new Promise(resolve => setTimeout(resolve, 0));
    document.body.innerHTML = '';
});

describe('opening the Database Browser', () => {
    it('reads one page of each collection, never the whole collection', async () => {
        await openBrowser();

        expect(host.calls).toHaveLength(1);
        expect(host.calls[0]).toEqual({ collectionId: MIRA.id, offset: 0, limit: LIST_PAGE_SIZE });
        expect(host.calls.some(call => call.limit >= host.events.length)).toBe(false);
        // The whole-collection route the row used before is gone, so it is never asked again.
        expect(eventbase.readCollectionLinkCoverage).not.toHaveBeenCalled();
    });

    it('fills the link information of the events on the page, not of the whole collection', async () => {
        await openBrowser();

        // Page one is 50 decided events with no links: the row says exactly that, not "1000 of 1000".
        expect(linksRow(MIRA.registryKey).textContent).toContain('50 of 50 events decided, 0 with links');
        expect(linksRow(MIRA.registryKey).textContent).not.toContain('1000');
    });

    it('keeps the header and row counters right from the transport\'s own count', async () => {
        await openBrowser();

        expect(document.querySelector('[data-browser-count="collections"]').textContent).toBe('1 collection');
        expect(document.querySelector('[data-browser-count="chunks"]').textContent).toBe('1000 chunks');
        expect(document.querySelector(`[data-collection-entry="${MIRA.registryKey}"]`).textContent).toContain('Chunks: 1000');
    });
});

describe('paging a collection\'s events', () => {
    it('reads the next page on the pager, and the page holds the events a whole read reached at that offset', async () => {
        await openBrowser();
        expect(pageButtons().map(button => button.dataset.storyLinksPage)).toEqual(['-1', '1']);

        document.querySelector(`[data-story-links-page="1"][data-collection-key="${MIRA.registryKey}"]`).click();
        await vi.waitFor(() => expect(host.calls).toHaveLength(2));

        expect(host.calls[1]).toEqual({ collectionId: MIRA.id, offset: LIST_PAGE_SIZE, limit: LIST_PAGE_SIZE });
        // Page two is the events at 50 to 99 of the old whole read: 50 decided, including the first event whose link points off the page.
        await vi.waitFor(() => expect(linksRow(MIRA.registryKey).textContent).toContain('50 of 50 events decided, 50 with links'));
        expect(linksRow(MIRA.registryKey).textContent).not.toContain('Reading…');
    });

    it('reads the page before again on Previous, without reading the whole collection', async () => {
        await openBrowser();
        document.querySelector(`[data-story-links-page="1"][data-collection-key="${MIRA.registryKey}"]`).click();
        await vi.waitFor(() => expect(linksRow(MIRA.registryKey).textContent).toContain('50 with links'));
        expect(host.calls).toHaveLength(2);

        document.querySelector(`[data-story-links-page="0"][data-collection-key="${MIRA.registryKey}"]`).click();
        await vi.waitFor(() => expect(host.calls).toHaveLength(3));

        expect(host.calls[2]).toEqual({ collectionId: MIRA.id, offset: 0, limit: LIST_PAGE_SIZE });
        await vi.waitFor(() => expect(linksRow(MIRA.registryKey).textContent).toContain('50 of 50 events decided, 0 with links'));
    });

    it('keeps one pager under the row however many pages are turned', async () => {
        await openBrowser();
        const pagers = () => document.querySelectorAll(`[data-collection-entry="${MIRA.registryKey}"] .vfx-pager`);
        expect(pagers()).toHaveLength(1);

        for (const target of ['1', '2', '1']) {
            const reads = host.calls.length;
            document.querySelector(`[data-story-links-page="${target}"][data-collection-key="${MIRA.registryKey}"]`).click();
            await vi.waitFor(() => expect(host.calls).toHaveLength(reads + 1));
            await vi.waitFor(() => expect(pagers()[0]?.textContent).toContain(`${Number(target) + 1} / `));
        }

        expect(pagers()).toHaveLength(1);
    });

    it('shows no pager for a collection that fits on one page', async () => {
        host.events = eventsOf(LIST_PAGE_SIZE);
        MIRA.chunkCount = LIST_PAGE_SIZE;
        await openBrowser();

        expect(pageButtons()).toHaveLength(0);
        expect(linksRow(MIRA.registryKey).textContent).toContain('50 of 50 events decided, 0 with links');
    });
});

describe('a redraw', () => {
    it('reads nothing again for the search box, whose every keystroke redraws the list', async () => {
        await openBrowser();
        const reads = host.calls.length;

        $('#vectfox_collection_search').val('mira').trigger('input');
        await vi.waitFor(() => expect(document.querySelectorAll('[data-collection-entry]').length).toBe(1));

        expect(host.calls).toHaveLength(reads);
    });
});
