/**
 * @vitest-environment jsdom
 *
 * The Database Browser's StoryArc links rows count every event of a collection
 * (src/features/database-browser/database-browser.js), asking the transport for the two fields they count and nothing
 * else, so a long collection costs a small read; no pager is drawn, since a slice of the collection's events in storage
 * order told the user nothing; a redraw reads nothing again; and the header's counters keep the transport's counts.
 *
 * The real browser and its markup run; the collections, the transport, EventBase's links route, LoreBase's storage,
 * the dialogs and the host modules are stubbed, and the browser's dialog is the page.
 */
/* global document -- this file runs under the jsdom environment */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import $ from 'jquery';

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
    // The list route: the calls as asked, the page from offset up to limit, with hasMore when points follow it, and
    // each point's payload cut to the fields asked for, as Qdrant does.
    listChunks: vi.fn(async (collectionId, settings, options = {}) => {
        host.calls.push({ collectionId, ...options });
        const fields = options.withPayload;
        const offset = options.offset ?? 0;
        const page = host.events.slice(offset, offset + (options.limit ?? 100));
        const items = page.map(item => ({
            ...item,
            metadata: Array.isArray(fields)
                ? Object.fromEntries(fields.filter(field => field in item.metadata).map(field => [field, item.metadata[field]]))
                : item.metadata,
        }));
        const hasMore = offset + page.length < host.events.length;
        return { items, total: host.events.length, ...(host.withoutHasMore ? {} : { hasMore }) };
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
 * A collection of `count` events: the first `decided` have decided links, every third of those linking to the event
 * before it, and the rest are undecided. One point that is not an event sits among them, and is not counted.
 */
function eventsOf(count, decided) {
    const events = Array.from({ length: count }, (_, index) => {
        const metadata = { eventbase: true, event_id: `event-${index}`, source_window_start: index };
        if (index < decided) metadata.story_links = index % 3 === 0 ? [{ event_id: `event-${index - 1}`, type: 'reply' }] : [];
        return { hash: index + 1, text: `event ${index}`, metadata };
    });
    events.push({ hash: count + 1, text: 'a summary', metadata: { type: 'summary' } });
    return events;
}

const linksRow = key => document.querySelector(`[data-story-links-row="${key}"]`);

async function openBrowser() {
    void openDatabaseBrowser();
    await vi.waitFor(() => expect(document.querySelectorAll('[data-collection-entry]').length).toBe(host.collections.length));
    await vi.waitFor(() => expect(linksRow(MIRA.registryKey)?.textContent).toMatch(/events? decided|No events yet/));
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('$', $);
    vi.stubGlobal('toastr', { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() });
    host.collections = [MIRA];
    MIRA.chunkCount = 184;
    host.events = eventsOf(183, 7);
    host.calls = [];
    host.withoutHasMore = false;
});

afterEach(async () => {
    host.close?.();
    await new Promise(resolve => setTimeout(resolve, 0));
    document.body.innerHTML = '';
});

describe('opening the Database Browser', () => {
    it('counts every event of the collection, not a slice of it', async () => {
        await openBrowser();

        // 7 decided, of which events 0, 3 and 6 carry a link; the point that is not an event is left out.
        expect(linksRow(MIRA.registryKey).textContent).toContain('7 of 183 events decided, 3 with links');
    });

    it('asks only for the two fields it counts, in one read', async () => {
        await openBrowser();

        expect(host.calls).toHaveLength(1);
        expect(host.calls[0].withPayload).toEqual(['eventbase', 'story_links']);
        expect(host.calls[0].offset ?? 0).toBe(0);
        expect(eventbase.readCollectionLinkCoverage).not.toHaveBeenCalled();
    });

    it('draws no pager under the links row', async () => {
        await openBrowser();

        expect(document.querySelectorAll(`[data-collection-entry="${MIRA.registryKey}"] .vfx-pager`)).toHaveLength(0);
        expect(document.querySelectorAll('[data-story-links-page]')).toHaveLength(0);
    });

    it('keeps the header and row counters right from the transport\'s own count', async () => {
        await openBrowser();

        expect(document.querySelector('[data-browser-count="collections"]').textContent).toBe('1 collection');
        expect(document.querySelector('[data-browser-count="chunks"]').textContent).toBe('184 chunks');
        expect(document.querySelector(`[data-collection-entry="${MIRA.registryKey}"]`).textContent).toContain('Chunks: 184');
    });

    it('counts past the first page of a collection longer than one listing', async () => {
        host.events = eventsOf(10_050, 10_050);
        MIRA.chunkCount = 10_051;
        await openBrowser();

        // Every event decided; events 0, 3, 6, … 10 047 carry a link.
        expect(linksRow(MIRA.registryKey).textContent).toContain('10050 of 10050 events decided, 3350 with links');
        expect(host.calls.length).toBeGreaterThan(1);
        expect(host.calls.every(call => JSON.stringify(call.withPayload) === '["eventbase","story_links"]')).toBe(true);
    });

    it('counts past the first page from the total when the route gives no hasMore', async () => {
        host.withoutHasMore = true;
        host.events = eventsOf(10_050, 10_050);
        MIRA.chunkCount = 10_051;
        await openBrowser();

        expect(linksRow(MIRA.registryKey).textContent).toContain('10050 of 10050 events decided, 3350 with links');
        expect(host.calls).toHaveLength(2);
    });

    it('says so for a collection with no events yet', async () => {
        host.events = [];
        MIRA.chunkCount = 0;
        await openBrowser();

        expect(linksRow(MIRA.registryKey).textContent).toContain('No events yet');
    });
});

describe('a redraw', () => {
    it('reads nothing again for the search box, whose every keystroke redraws the list', async () => {
        await openBrowser();
        const reads = host.calls.length;

        $('#vectfox_collection_search').val('mira').trigger('input');
        await vi.waitFor(() => expect(document.querySelectorAll('[data-collection-entry]').length).toBe(1));

        expect(host.calls).toHaveLength(reads);
        expect(linksRow(MIRA.registryKey).textContent).toContain('7 of 183 events decided, 3 with links');
    });
});

describe('the keyword scan', () => {
    it('counts the keywords of every chunk, past the first page of a long collection', async () => {
        // 12 000 chunks, each tagged "harbor"; every 1 000th also tagged "storm".
        const chunks = Array.from({ length: 12_000 }, (_, index) => ({
            hash: index + 1,
            text: `chunk ${index}`,
            metadata: { keywords: index % 1000 === 0 ? ['Harbor', { text: 'storm' }] : ['harbor'] },
        }));
        const bodies = [];
        vi.stubGlobal('fetch', vi.fn(async (url, init) => {
            const body = JSON.parse(init.body);
            bodies.push(body);
            const page = chunks.slice(body.offset, body.offset + body.limit);
            return new Response(JSON.stringify({ items: page, total: chunks.length, hasMore: body.offset + page.length < chunks.length }));
        }));
        try {
            await openBrowser();
            document.querySelector('[data-browser-action="scan-keywords"]').click();

            await vi.waitFor(() => expect(document.querySelector('#vectfox_keyword_tags').textContent).toContain('harbor (12000)'));
            expect(document.querySelector('#vectfox_keyword_tags').textContent).toContain('storm (12)');
            expect(bodies.map(body => body.offset)).toEqual([0, 10_000]);
        } finally {
            vi.unstubAllGlobals();
        }
    });
});
