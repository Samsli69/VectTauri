/**
 * @vitest-environment jsdom
 *
 * The Database Browser's Search, pressed as a user would: it searches every collection the browser lists as the
 * persona's own, one whose name holds a space included, and a lowest score of 0 is sent as 0.
 *
 * The real browser runs; the collections' listing, the query, the dialogs and the host modules are stubbed, and its
 * dialog is the page.
 */
/* global document, KeyboardEvent -- this file runs under the jsdom environment */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import $ from 'jquery';

const COLLECTION_ID = 'vf_eventbase_qdrant_mary_jane_tamsin_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const host = vi.hoisted(() => ({ close: null, collections: [] }));

vi.mock('../src/features/collections/index.js', async () => ({
    loadAllCollections: async () => host.collections.map(collection => ({ ...collection })),
    getCollectionListing: () => host.collections.map(collection => ({ ...collection, collectionId: collection.id, isOwn: true })),
    cleanupOrphanedMeta: () => ({ removed: 0 }),
    sanitizeHandleId: (await import('../src/shared/collection-ids.js')).sanitizeHandleId,
}));
vi.mock('../src/features/lorebase/index.js', () => ({
    KEYS: 'keys',
    VECTORS: 'vectors',
    LOREBASE_KEYS_FILE_TYPE: 'vectfox-lorebase-keys',
    LOREBASE_LOREBOOK_FILE_TYPE: 'vectfox-lorebase-lorebook',
    LOREBASE_VECTORS_FILE_TYPE: 'vectfox-lorebase-vectors',
    loreBaseStorageRows: async () => [],
}));
vi.mock('../src/features/eventbase/index.js', () => ({ STORY_LINKS_FILE_TYPE: 'vectfox-story-links' }));
vi.mock('../src/features/vector-backend/index.js', () => ({
    clearCollectionMetadataCache: vi.fn(),
    queryMultipleCollections: vi.fn(async () => ({})),
    qdrantTarget: (collectionId) => ({ collectionId, filters: {} }),
}));
vi.mock('../src/features/embedding/index.js', () => ({ searchPieces: text => [text], getModelFromSettings: () => 'baai/bge-m3' }));
vi.mock('../src/shared/similharity-plugin.js', () => ({ checkPluginAvailable: async () => true }));
vi.mock('../src/sillytavern/popup.js', () => ({
    confirmPopup: vi.fn(),
    // The dialog door: the browser is on the page while it is open, until the test closes it.
    openPanelPopup: vi.fn((root) => {
        document.body.append(root);
        return new Promise((resolve) => { host.close = resolve; });
    }),
}));
vi.mock('../src/sillytavern/chat.js', () => ({ getCurrentChatId: () => 'chat-1', getContext: () => ({ name1: 'Mary Jane' }), chat_metadata: {} }));
vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { error: vi.fn(), warn: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn() } }));
vi.mock('../src/features/database-browser/chunk-visualizer.js', () => ({ openChunkVisualizer: vi.fn() }));
vi.mock('../src/features/database-browser/size-inspector.js', () => ({ bindSizeInspector: vi.fn() }));
vi.mock('../src/features/database-browser/collection-dialogs.js', () => ({ editCollectionSettings: vi.fn(), renameCollection: vi.fn(), switchCollectionModel: vi.fn() }));
vi.mock('../src/shared/progress-tracker.js', () => ({
    progressTracker: { show: vi.fn(), updateProgress: vi.fn(), setCancelHandler: vi.fn(), clearCancelHandler: vi.fn(), complete: vi.fn(), hide: vi.fn() },
}));

const { initializeDatabaseBrowser, openDatabaseBrowser } = await import('../src/features/database-browser/database-browser.js');
const { queryMultipleCollections } = await import('../src/features/vector-backend/index.js');
initializeDatabaseBrowser({ vector_backend: 'qdrant', embedding_provider: 'openrouter' });

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('$', $);
    vi.stubGlobal('toastr', { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() });
    host.collections = [{ id: COLLECTION_ID, registryKey: `qdrant:${COLLECTION_ID}`, name: 'Tamsin', type: 'eventbase', backend: 'qdrant', chunkCount: 4, enabled: true, scope: 'chat' }];
});

afterEach(async () => {
    host.close?.();
    await new Promise(resolve => setTimeout(resolve, 0));
    document.body.innerHTML = '';
});

async function search(lowestScore) {
    void openDatabaseBrowser();
    await vi.waitFor(() => expect(document.body.innerHTML).toContain(COLLECTION_ID));
    document.querySelector('#vectfox_semantic_search').value = 'the gate';
    document.querySelector('#vectfox_search_threshold').value = lowestScore;
    document.querySelector('#vectfox_search_btn').click();
    await vi.waitFor(() => expect(queryMultipleCollections).toHaveBeenCalled());
    return queryMultipleCollections.mock.calls[0];
}

it('searches the collection of a persona whose name holds a space', async () => {
    const [collectionIds] = await search('0.2');
    // The registry key, not the bare ID: it carries the collection's backend for routing (COL-5).
    expect(collectionIds).toEqual([`qdrant:${COLLECTION_ID}`]);
});

it('routes an inherited Qdrant collection by its registry key under BM25 on Standard, and names it in the results (COL-5)', async () => {
    initializeDatabaseBrowser({ vector_backend: 'standard', embedding_provider: 'openrouter', keyword_scoring_method: 'bm25' });
    host.collections = [{ id: 'legacy_harbor', registryKey: 'qdrant:legacy_harbor', name: 'Old harbor', type: 'eventbase', backend: 'qdrant', chunkCount: 2, enabled: true, scope: 'chat' }];
    queryMultipleCollections.mockResolvedValue({
        'qdrant:legacy_harbor': { hashes: [1], metadata: [{ text: 'The old harbor gate.', score: 0.9, keywords: [] }] },
    });

    void openDatabaseBrowser();
    await vi.waitFor(() => expect(document.body.innerHTML).toContain('legacy_harbor'));
    document.querySelector('#vectfox_semantic_search').value = 'the gate';
    document.querySelector('#vectfox_search_btn').click();
    await vi.waitFor(() => expect(queryMultipleCollections).toHaveBeenCalled());

    // The Qdrant collection arrives as its qdrant: key with Standard's BM25 settings, and its results find their name.
    expect(queryMultipleCollections.mock.calls[0][0]).toEqual(['qdrant:legacy_harbor']);
    expect(queryMultipleCollections.mock.calls[0][4]).toMatchObject({ vector_backend: 'standard', keyword_scoring_method: 'bm25' });
    await vi.waitFor(() => expect(document.querySelector('#vectfox_search_results').innerHTML).toContain('Old harbor'));
    expect(document.querySelector('#vectfox_search_results').innerHTML).toContain('The old harbor gate.');
});

it('sends a lowest score of 0 as 0, and 0.3 when the box is empty', async () => {
    expect((await search('0'))[3]).toBe(0);
    queryMultipleCollections.mockClear();
    document.querySelector('#vectfox_search_threshold').value = '';
    document.querySelector('#vectfox_search_btn').click();
    await vi.waitFor(() => expect(queryMultipleCollections).toHaveBeenCalled());
    expect(queryMultipleCollections.mock.calls[0][3]).toBe(0.3);
});

it('hands every search an AbortSignal, and stops the previous one when another starts', async () => {
    const signals = [];
    const pending = [];
    queryMultipleCollections.mockImplementation((ids, piece, topK, threshold, settings, { signal }) => {
        signals.push(signal);
        return new Promise(resolve => { pending.push(() => resolve({})); });
    });
    void openDatabaseBrowser();
    await vi.waitFor(() => expect(document.body.innerHTML).toContain(COLLECTION_ID));
    document.querySelector('#vectfox_semantic_search').value = 'the gate';
    document.querySelector('#vectfox_search_btn').click();
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(signals[0].aborted).toBe(false);

    document.querySelector('#vectfox_semantic_search').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(signals).toHaveLength(2));

    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
    pending.forEach(resolve => resolve());
});

it('stops a search in flight when the browser closes', async () => {
    let signal;
    queryMultipleCollections.mockImplementation((ids, piece, topK, threshold, settings, request) => {
        signal = request.signal;
        return new Promise(() => {});
    });
    void openDatabaseBrowser();
    await vi.waitFor(() => expect(document.body.innerHTML).toContain(COLLECTION_ID));
    document.querySelector('#vectfox_semantic_search').value = 'the gate';
    document.querySelector('#vectfox_search_btn').click();
    await vi.waitFor(() => expect(signal).toBeInstanceOf(AbortSignal));
    host.close?.();
    await vi.waitFor(() => expect(signal.aborted).toBe(true));
});

it('filters on a scanned keyword that holds a comma, and paints its tag pressed', async () => {
    const chunks = [
        { hash: 1, metadata: { keywords: ['red, blue'] } },
        { hash: 2, metadata: { keywords: ['red'] } },
    ];
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ items: chunks, total: chunks.length, hasMore: false }))));
    try {
        void openDatabaseBrowser();
        await vi.waitFor(() => expect(document.body.innerHTML).toContain(COLLECTION_ID));

        document.querySelector('[data-browser-action="scan-keywords"]').click();
        await vi.waitFor(() => expect(document.querySelector('#vectfox_keyword_tags').textContent).toContain('red, blue (1)'));
        const commaTag = () => [...document.querySelectorAll('#vectfox_keyword_tags [data-keyword]')].find(button => button.dataset.keyword === 'red, blue');
        commaTag().click();
        await vi.waitFor(() => expect(document.querySelector('#vectfox_keyword_filter').value).toBe('"red, blue"'));
        expect(commaTag().getAttribute('aria-pressed')).toBe('true');

        queryMultipleCollections.mockResolvedValue({
            [`qdrant:${COLLECTION_ID}`]: {
                hashes: [1, 2],
                metadata: [
                    { text: 'The comma chunk.', score: 0.9, keywords: ['red, blue'] },
                    { text: 'The red-only chunk.', score: 0.8, keywords: ['red'] },
                ],
            },
        });
        document.querySelector('#vectfox_semantic_search').value = 'the gate';
        document.querySelector('#vectfox_search_btn').click();
        await vi.waitFor(() => expect(document.querySelector('#vectfox_search_results').innerHTML).toContain('The comma chunk.'));

        expect(document.querySelector('#vectfox_search_results').innerHTML).not.toContain('The red-only chunk.');
        expect(document.querySelector('#vectfox_search_results').innerHTML).toContain('2 before the keyword filter');

        commaTag().click();
        await vi.waitFor(() => expect(document.querySelector('#vectfox_keyword_filter').value).toBe(''));
        expect(commaTag().getAttribute('aria-pressed')).toBe('false');
    } finally {
        vi.unstubAllGlobals();
    }
});
