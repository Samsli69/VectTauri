/**
 * Messages deleted at the end of a chat: auto-sync removes the events of the windows that reach past the chat's new
 * end, with the pins and StoryArc links that point at them, and reads the kept messages of a window cut in two again.
 *
 * Drives the real runEventBaseIngestion with the real window record, tip and marker; only ST, the LLM extractor and
 * the vector backend are stubbed. The stub backend keeps its points in `state.points`.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
    extensionSettings: { vecttauri: {} },
    points: [],
    clock: 1000,
    // The open chat, which story order reads (src/shared/chat-messages.js).
    chat: [],
    listChunks: null,
}));

vi.mock('../../../../../script.js', () => ({
    setExtensionPrompt: vi.fn(), extension_prompts: {}, getCurrentChatId: () => 'deleted-chat', substituteParams: (s) => s,
    saveSettingsDebounced: vi.fn(), getRequestHeaders: () => ({}),
}));
vi.mock('../../../../extensions.js', () => ({ extension_settings: state.extensionSettings, getContext: () => ({ chat: state.chat, chatMetadata: {} }) }));
vi.mock('../src/shared/collection-ids.js', () => ({
    getChatUUID: () => 'deleted-chat-uuid', parseRegistryKey: (k) => ({ collectionId: k.replace(/^qdrant:/, '') }),
    COLLECTION_PREFIXES: { VECTFOX_ARCHIVE_EVENT: 'vf_archiveevent_', VECTFOX_EVENTBASE: 'vf_eventbase_' },
    buildRegistryKey: (id) => `qdrant:${id}`, buildEventBaseCollectionId: () => 'vf_eventbase_deleted_chat', getRegistryBackend: () => 'qdrant',
    parseCollectionId: () => ({ scope: 'chat' }),
}));
vi.mock('../src/features/collections/collection-loader.js', () => ({ getCollectionRegistry: () => [], registerCollection: vi.fn(), getCollectionListing: vi.fn() }));
vi.mock('../src/features/vector-backend/vector-api.js', () => ({
    queryCollection: vi.fn(), insertVectorItems: vi.fn(),
    updateChunkMetadata: vi.fn(async (collectionId, hash, metadata) => {
        Object.assign(state.points.find(point => point.hash === hash).metadata, metadata);
    }),
    deleteVectorItems: vi.fn(async (collectionId, hashes) => {
        state.points = state.points.filter(point => !hashes.includes(point.hash));
    }),
    getSavedHashes: async () => state.points.map(point => point.hash),
}));
vi.mock('../src/shared/constants.js', () => ({ EVENTBASE_PROMPT_TAG: '3_vectfox_eventbase' }));
vi.mock('../src/features/eventbase/eventbase-schema.js', () => ({
    EventBaseFatalError: class extends Error { constructor(message, code = 'fatal') { super(message); this.code = code; } },
    EventBaseExtractionError: class extends Error {}, buildEmbedText: (e) => e.summary,
}));
vi.mock('../src/features/eventbase/eventbase-extractor.js', async () => {
    const { hashSourceMessage } = await import('../src/features/eventbase/eventbase-message-hash.js');
    return {
        extractionCallQueue: () => ({ run: call => call() }),
        extractEvents: vi.fn(async ({ messages, windowStart, windowEnd }) => {
            state.clock += 1000;
            return [{
                event_id: `eb_${state.clock}_${windowStart}_0_t`,
                importance: 5,
                summary: messages.map(message => message.mes).join(' | '),
                source_window_start: windowStart,
                source_window_end: windowEnd,
                source_message_hashes: messages.map(hashSourceMessage),
                window_event_order: 0,
                created_at: state.clock,
            }];
        }),
    };
});
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', async () => {
    const { setCollectionMeta } = await import('../src/features/collections/collection-metadata.js');
    return {
        collectionInUse: () => ({ collection: null, reason: 'no-collection', collections: [], lockedElsewhere: [] }),
        noCollectionInUseText: () => null, resolveEventBaseRunTarget: () => null,
        sharedCollectionsLockedHere: () => ({ otherChats: [], archives: [] }),
        useChatCollection: vi.fn(registryKey => setCollectionMeta(registryKey, { scope: 'chat' })),
    };
});
vi.mock('../src/features/eventbase/eventbase-store.js', async (importOriginal) => {
    const original = await importOriginal();
    return {
        ...original,
        insertEvents: vi.fn(async (events) => {
            state.points.push(...events.map(event => ({ hash: original.eventPointHash(event.event_id), text: event.summary, metadata: { ...event, eventbase: true } })));
        }),
    };
});
vi.mock('../src/features/vector-backend/backend-registry.js', () => ({
    getBackend: async () => ({ listChunks: (...args) => state.listChunks(...args) }),
}));
vi.mock('../src/features/eventbase/eventbase-retrieval.js', () => ({ retrieveEvents: vi.fn() }));
vi.mock('../src/features/eventbase/agentic-retrieval.js', () => ({ retrieveEventsForTurn: vi.fn() }));
vi.mock('../src/features/eventbase/eventbase-injection.js', () => ({ formatEventsForInjectionDetailed: vi.fn() }));
vi.mock('../src/features/collections/collection-metadata.js', async (importOriginal) => ({
    ...(await importOriginal()),
    isCollectionEnabled: () => true, isCollectionActiveHere: () => true,
    setCollectionLock: vi.fn(), getChatLockedCollections: () => [],
}));
vi.mock('../src/shared/progress-tracker.js', () => ({
    progressTracker: new Proxy({}, { get: (methods, name) => (methods[name] ??= vi.fn()) }),
}));
vi.mock('../src/sillytavern/log.js', () => ({ log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), domain: vi.fn(), enabled: () => false } }));

// SillyTavern modules the feature barrels reach; nothing this test runs uses them. SECRET_KEYS is
// read when embedding/providers.js loads.
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../../../../textgen-settings.js', () => ({}));
vi.mock('../../../../utils.js', () => ({}));

const { runEventBaseIngestion } = await import('../src/features/eventbase/eventbase-workflow.js');
const { hashSourceMessage } = await import('../src/features/eventbase/eventbase-message-hash.js');
const { getVectorizationTip, stampAutoSyncMarker } = await import('../src/features/eventbase/eventbase-store.js');
const { extractEvents } = await import('../src/features/eventbase/eventbase-extractor.js');
const { getPinnedHashes, setEventsPinned } = await import('../src/features/collections/eventbase-pins.js');
const { deleteVectorItems } = await import('../src/features/vector-backend/vector-api.js');
const { log } = await import('../src/sillytavern/log.js');

// Vectorize Content reads windows of 2; auto-sync reads windows of 2 too (one turn) and holds back the latest turn.
const SETTINGS = { eventbase_window_size: 2, eventbase_window_overlap: 0, eventbase_min_importance_store: 1, eventbase_autosync_window_turns: 1 };

/** Messages `from` to `to` of the story, inclusive. */
const story = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({
    name: (from + i) % 2 === 0 ? 'Bot' : 'User', is_user: (from + i) % 2 === 1, mes: `message ${from + i}`,
}));
/** The summary a summarizer put where messages 0 to 4 were. */
const SUMMARY = { name: 'Summary', is_user: false, mes: 'Summary of messages 0 to 4.' };

/** A second route from message `from` to `to`, as a chat continued after its end was deleted. */
const routeB = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({
    name: (from + i) % 2 === 0 ? 'Bot' : 'User', is_user: (from + i) % 2 === 1, mes: `route B ${from + i}`,
}));

let chatNumber = 0;
const newChatUUID = () => `deleted-chat-uuid-${++chatNumber}`;
const collectionIdOf = chatUUID => `vf_eventbase_deleted_${chatUUID}`;
const collectionKeyOf = chatUUID => `qdrant:${collectionIdOf(chatUUID)}`;

const vectorize = (messages, chatUUID) => runEventBaseIngestion({
    messages, chatUUID, settings: SETTINGS, isAutoSync: false, parallelWindows: 8, collectionIdOverride: collectionIdOf(chatUUID),
});
const autoSync = (messages, chatUUID) => runEventBaseIngestion({
    messages, chatUUID, settings: SETTINGS, isAutoSync: true, parallelWindows: 1, collectionIdOverride: collectionIdOf(chatUUID),
    windowSizeOverride: 2, windowOverlapOverride: 0,
});

/** The first message of each window sent to the extractor, counted from 0. */
const windowsSent = () => extractEvents.mock.calls.map(([{ windowStart }]) => windowStart).sort((a, b) => a - b);

beforeEach(() => {
    globalThis.toastr = { info: vi.fn(), error: vi.fn(), success: vi.fn(), warning: vi.fn() };
    state.points = [];
    state.clock = 1000;
    state.extensionSettings.vecttauri = {};
    state.chat = [];
    state.listChunks = vi.fn(async () => ({ items: state.points.map(point => ({ hash: point.hash, text: point.text, metadata: point.metadata })) }));
    vi.clearAllMocks();
});


const key = chatUUID => collectionKeyOf(chatUUID);
/** A chat read through message 11 with auto-sync stamped, as an auto-sync chat in play. */
async function chatReadTo11() {
    const chatUUID = newChatUUID();
    await vectorize(story(0, 11), chatUUID);
    await stampAutoSyncMarker(key(chatUUID), SETTINGS);
    extractEvents.mockClear();
    return chatUUID;
}

describe('auto-sync on a chat whose end was deleted', () => {
    it('removes the events of a route deleted at the end of the chat', async () => {
        const chatUUID = await chatReadTo11();
        await autoSync(story(0, 5), chatUUID);
        expect(state.points).toHaveLength(3);
        expect(state.points.every(point => point.metadata.source_window_end < 6)).toBe(true);
        expect(getVectorizationTip(key(chatUUID))).toBe(6);
    });

    it('reads again the kept message of a window the cut splits', async () => {
        const chatUUID = await chatReadTo11();
        await autoSync(story(0, 6), chatUUID);
        expect(state.points.some(point => point.metadata.source_window_end >= 6)).toBe(false);
        vi.clearAllMocks();
        await autoSync([...story(0, 6), ...routeB(7, 11)], chatUUID);
        expect(windowsSent()).toContain(6);
        const call = extractEvents.mock.calls.find(([{ windowStart }]) => windowStart === 6);
        expect(call[0].messages.map(message => message.mes)).toEqual(['message 6', 'route B 7']);
        expect(state.points.some(point => point.text.includes('message 8'))).toBe(false);
    });

    it('reads again the kept message of a split window that stored no event', async () => {
        const chatUUID = await chatReadTo11();
        // The window at 6 was read and stored nothing: only the record holds it.
        state.points = state.points.filter(point => point.metadata.source_window_start !== 6);
        const originalExtract = extractEvents.getMockImplementation();
        extractEvents.mockImplementation(async ({ messages, windowStart, windowEnd }) => (windowStart === 6 ? [] : [{
            event_id: `eb_${++state.clock}_${windowStart}_0_t`, importance: 5, summary: messages.map(message => message.mes).join(' | '),
            source_window_start: windowStart, source_window_end: windowEnd, source_message_hashes: messages.map(hashSourceMessage),
            window_event_order: 0, created_at: state.clock,
        }]));
        await autoSync(story(0, 6), chatUUID);
        vi.clearAllMocks();
        await autoSync([...story(0, 6), ...routeB(7, 11)], chatUUID);
        const call = extractEvents.mock.calls.find(([{ windowStart }]) => windowStart === 6);
        extractEvents.mockImplementation(originalExtract);
        expect(call[0].messages.map(message => message.mes)).toEqual(['message 6', 'route B 7']);
    });

    it('removes nothing on a regenerate', async () => {
        const chatUUID = newChatUUID();
        await vectorize(story(0, 9), chatUUID);
        await stampAutoSyncMarker(key(chatUUID), SETTINGS);
        extractEvents.mockClear();
        await autoSync(story(0, 13), chatUUID);
        expect(windowsSent()).toEqual([10]);
        vi.clearAllMocks();
        await autoSync(story(0, 12), chatUUID);
        await autoSync([...story(0, 12), { name: 'User', is_user: true, mes: 'message 13 again' }], chatUUID);
        expect(deleteVectorItems).not.toHaveBeenCalled();
    });

    it('removes nothing when a message in the middle is deleted', async () => {
        const chatUUID = await chatReadTo11();
        const before = state.points.length;
        await autoSync([...story(0, 2), ...story(4, 11)], chatUUID);
        expect(deleteVectorItems).not.toHaveBeenCalled();
        expect(state.points).toHaveLength(before);
    });

    it('drops pins and StoryArc links of removed events', async () => {
        const chatUUID = await chatReadTo11();
        const pointOf = start => state.points.find(point => point.metadata.source_window_start === start);
        const doomed = pointOf(8);
        const kept = pointOf(0);
        setEventsPinned(key(chatUUID), [doomed.hash, kept.hash], true);
        const linker = pointOf(4);
        linker.metadata.story_links = [{ event_id: doomed.metadata.event_id, type: 'continues', thread: '' }];
        await autoSync(story(0, 5), chatUUID);
        expect(getPinnedHashes(key(chatUUID))).toEqual([kept.hash]);
        expect(linker.metadata.story_links).toEqual([]);
    });

    it('lists the collection once for a refused cut', async () => {
        const chatUUID = await chatReadTo11();
        await autoSync([SUMMARY, ...story(5, 10)], chatUUID);
        state.listChunks.mockClear();
        await autoSync([SUMMARY, ...story(5, 10)], chatUUID);
        expect(state.listChunks).not.toHaveBeenCalled();
        expect(deleteVectorItems).not.toHaveBeenCalled();
    });

    it('keeps reading when the collection cannot be listed', async () => {
        const chatUUID = await chatReadTo11();
        const list = state.listChunks;
        state.listChunks = vi.fn().mockRejectedValueOnce(new Error('Qdrant is unreachable')).mockImplementation(list);
        await expect(autoSync(story(0, 5), chatUUID)).resolves.not.toThrow();
        expect(state.points).toHaveLength(6);
        expect(log.warn).toHaveBeenCalled();
    });
});
