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
vi.mock('../src/features/vector-backend/index.js', () => ({ clearCollectionMetadataCache: vi.fn(), queryMultipleCollections: vi.fn(async () => ({})) }));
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
    expect(collectionIds).toEqual([COLLECTION_ID]);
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
