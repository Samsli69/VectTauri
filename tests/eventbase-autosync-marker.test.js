/**
 * Auto-sync's windows start at its start marker. A marker that is not a multiple of auto-sync's window size, as
 * max(source_window_end) + 1 from windows of another size or the chat's length at Keep up from here leave it, has a
 * window start exactly there, so auto-sync reads no message before the marker again and skips none after it. The
 * quick-exit and the AutoSync page's status count windows the same way, and the stamp counts the chat as a run does.
 *
 * Drives the real runEventBaseIngestion and stampAutoSyncMarker with the real window record, tip and marker; only ST,
 * the LLM extractor and the vector backend are stubbed. The stub backend keeps its points in `state.points`.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
    extensionSettings: { vecttauri: {} },
    points: [],
    chat: [],
    clock: 1000,
    pageSize: 0,
    collectionInUse: null,
}));

vi.mock('../../../../../script.js', () => ({
    setExtensionPrompt: vi.fn(), extension_prompts: {}, getCurrentChatId: () => 'marker-chat', substituteParams: (s) => s,
    saveSettingsDebounced: vi.fn(), getRequestHeaders: () => ({}),
}));
vi.mock('../../../../extensions.js', () => ({ extension_settings: state.extensionSettings, getContext: () => ({ chat: state.chat }) }));
vi.mock('../src/shared/collection-ids.js', () => ({
    getChatUUID: () => 'marker-chat-uuid', parseRegistryKey: (k) => ({ collectionId: k }),
    COLLECTION_PREFIXES: { VECTFOX_ARCHIVE_EVENT: 'vf_archiveevent_', VECTFOX_EVENTBASE: 'vf_eventbase_' },
    buildRegistryKey: (id) => `qdrant:${id}`, buildEventBaseCollectionId: () => 'vf_eventbase_marker_chat', getRegistryBackend: () => 'qdrant',
    parseCollectionId: () => ({ scope: 'chat' }),
}));
vi.mock('../src/features/collections/collection-loader.js', () => ({ getCollectionRegistry: () => [], registerCollection: vi.fn(), getCollectionListing: vi.fn() }));
vi.mock('../src/features/vector-backend/vector-api.js', () => ({
    queryCollection: vi.fn(), insertVectorItems: vi.fn(), updateChunkMetadata: vi.fn(),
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
        collectionInUse: () => state.collectionInUse ?? ({ collection: null, reason: 'no-collection', collections: [], lockedElsewhere: [] }),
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
    // With a page size, the listing answers a page at a time, as a long collection's does.
    getBackend: async () => ({ listChunks: async (collectionId, settings, { offset = 0 } = {}) => {
        const items = state.points.map(point => ({ hash: point.hash, text: point.text, metadata: point.metadata }));
        if (!state.pageSize) return { items };
        return { items: items.slice(offset, offset + state.pageSize), total: items.length, hasMore: offset + state.pageSize < items.length };
    } }),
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

const { getChatAutoSyncStatus, isChatFullyVectorized, runEventBaseIngestion } = await import('../src/features/eventbase/eventbase-workflow.js');
const { autoSyncFirstWindowStart, getAutoSyncMarker, stampAutoSyncMarker, markWindowUnfinished } = await import('../src/features/eventbase/eventbase-store.js');
const { hashSourceMessage } = await import('../src/features/eventbase/eventbase-message-hash.js');
const { chatStatusOf, chatStatusText } = await import('../src/features/slash-commands/slash-commands-core.js');
const { extractEvents } = await import('../src/features/eventbase/eventbase-extractor.js');

// Vectorize Content reads windows of 2. Auto-sync reads the AutoSync page's turns, two messages each, and holds back
// the latest turn.
const settingsAtTurns = turns => ({ eventbase_window_size: 2, eventbase_window_overlap: 0, eventbase_min_importance_store: 1, eventbase_autosync_window_turns: turns });
const SETTINGS = settingsAtTurns(1);

/** Messages `from` to `to` of the story, inclusive. */
const story = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({
    name: (from + i) % 2 === 0 ? 'Bot' : 'User', is_user: (from + i) % 2 === 1, mes: `message ${from + i}`,
}));

let chatNumber = 0;
const newChatUUID = () => `marker-chat-uuid-${++chatNumber}`;
const collectionIdOf = chatUUID => `vf_eventbase_marker_${chatUUID}`;
const collectionKeyOf = chatUUID => `qdrant:${collectionIdOf(chatUUID)}`;

const vectorize = (messages, chatUUID) => runEventBaseIngestion({
    messages, chatUUID, settings: SETTINGS, isAutoSync: false, parallelWindows: 8, collectionIdOverride: collectionIdOf(chatUUID),
});
const autoSync = (messages, chatUUID, turns = 1) => runEventBaseIngestion({
    messages, chatUUID, settings: settingsAtTurns(turns), isAutoSync: true, parallelWindows: 1, collectionIdOverride: collectionIdOf(chatUUID),
    windowSizeOverride: turns * 2, windowOverlapOverride: 0,
});

/** The messages of each window sent to the extractor, in the order sent. */
const windowsRead = () => extractEvents.mock.calls.map(([{ messages }]) => messages.map(message => message.mes));

beforeEach(() => {
    globalThis.toastr = { info: vi.fn(), error: vi.fn(), success: vi.fn(), warning: vi.fn() };
    state.points = [];
    state.chat = [];
    state.clock = 1000;
    state.pageSize = 0;
    state.collectionInUse = null;
    state.extensionSettings.vecttauri = {};
    vi.clearAllMocks();
});

describe('auto-sync from a marker that is not a multiple of its window size', () => {
    it('reads from the marker at a new window size, neither reading the messages before it again nor skipping those after it', async () => {
        const chatUUID = newChatUUID();
        const registryKey = collectionKeyOf(chatUUID);
        // Messages 0 and 1 read at a window of 2; auto-sync then reads at 2 turns, a window of 4.
        await vectorize(story(0, 1), chatUUID);
        expect(await stampAutoSyncMarker(registryKey, SETTINGS)).toBe(2);
        expect(autoSyncFirstWindowStart(registryKey, 4)).toBe(2);
        extractEvents.mockClear();

        // 10 messages, the latest turn of 4 held back: the window of messages 2 to 5 is read.
        await autoSync(story(0, 9), chatUUID, 2);
        expect(windowsRead()).toEqual([['message 2', 'message 3', 'message 4', 'message 5']]);

        // 14 messages: the next window, of messages 6 to 9.
        extractEvents.mockClear();
        await autoSync(story(0, 13), chatUUID, 2);
        expect(windowsRead()).toEqual([['message 6', 'message 7', 'message 8', 'message 9']]);
    });

    it('reads the first message after Keep up from here on a chat with an odd number of messages', async () => {
        const chatUUID = newChatUUID();
        const registryKey = collectionKeyOf(chatUUID);
        // Messages 0 to 3 read, then Keep up from here at 13 messages: 4 to 12 are left unread on purpose.
        await vectorize(story(0, 3), chatUUID);
        state.chat = story(0, 12);
        expect(await stampAutoSyncMarker(registryKey, SETTINGS, { floor: 'chatLength' })).toBe(13);
        extractEvents.mockClear();

        // Messages 13 and 14 are the latest turn, held back.
        await autoSync(story(0, 14), chatUUID);
        expect(windowsRead()).toEqual([]);

        // The next turn settles them: messages 13 and 14 are read, and none left unread before the marker.
        await autoSync(story(0, 16), chatUUID);
        expect(windowsRead()).toEqual([['message 13', 'message 14']]);

        // The status counts windows as the run does: up to date, though message 12 before the marker was never read,
        // and still once message 15 starts the next window.
        const firstWindowStart = autoSyncFirstWindowStart(registryKey, 2);
        expect(isChatFullyVectorized(story(0, 14), SETTINGS, registryKey, 2, 0, firstWindowStart)).toBe(true);
        expect(isChatFullyVectorized(story(0, 14), SETTINGS, registryKey, 2, 0, 0)).toBe(false);
        expect(isChatFullyVectorized(story(0, 15), SETTINGS, registryKey, 2, 0, firstWindowStart)).toBe(true);

        // And the next run with nothing new takes the quick-exit, building no window.
        extractEvents.mockClear();
        expect(await autoSync(story(0, 16), chatUUID)).toEqual({ eventsExtracted: 0, windowsProcessed: 0, windowsSkipped: 0 });
        expect(windowsRead()).toEqual([]);

        // Catch up in Vectorize Content counts its windows from the chat's first message, marker or not, and reads
        // the messages Keep up from here left unread.
        extractEvents.mockClear();
        await vectorize(story(0, 16), chatUUID);
        expect(extractEvents.mock.calls.map(([{ windowStart }]) => windowStart).sort((a, b) => a - b)).toEqual([4, 6, 8, 10, 12, 14]);
    });
});

describe('the auto-sync start marker\'s stamp', () => {
    it('counts the chat as a run does, leaving out messages with no text', async () => {
        const chatUUID = newChatUUID();
        const registryKey = collectionKeyOf(chatUUID);
        // 8 messages, one of them with no text: a run reads 7, at positions 0 to 6.
        state.chat = [...story(0, 4), { name: 'Bot', is_user: false, mes: '' }, ...story(5, 6)];

        expect(await stampAutoSyncMarker(registryKey, SETTINGS, { floor: 'chatLength' })).toBe(7);
        // An empty collection starts from the chat's end the same way.
        expect(await stampAutoSyncMarker(registryKey, SETTINGS)).toBe(7);
        expect(getAutoSyncMarker(registryKey)).toBe(7);
    });

    it('reads every page of a collection longer than one, so its latest events set the marker', async () => {
        const chatUUID = newChatUUID();
        const registryKey = collectionKeyOf(chatUUID);
        state.chat = story(0, 19);
        // Listed in hash order: the event that reaches furthest comes on the last page.
        state.points = [3, 7, 1, 15].map((end, index) => ({ hash: index + 1, text: `event ${index}`, metadata: { eventbase: true, source_window_end: end } }));
        state.pageSize = 2;

        expect(await stampAutoSyncMarker(registryKey, SETTINGS)).toBe(16);
    });
});

describe('Keep up from here: the auto-sync status and its counters', () => {
    /** The chat's collection in use, as getChatAutoSyncStatus reads it. */
    const inUseAt = (collectionId, registryKey) => ({
        collection: { collectionId, registryKey, name: 'Harbor Keeper', isAutoSyncOn: true },
        reason: null, collections: [], lockedElsewhere: [],
    });

    it('counts the skipped backlog as read, stays up to date until a committed window past the floor is unread, and reads only from the floor on', async () => {
        const chatUUID = newChatUUID();
        const collectionId = collectionIdOf(chatUUID);
        const registryKey = collectionKeyOf(chatUUID);
        // 6 messages read first, then Keep up from here at 17 messages: messages 6 to 16 are skipped on purpose.
        state.chat = story(0, 16);
        await vectorize(story(0, 5), chatUUID);
        expect(await stampAutoSyncMarker(registryKey, SETTINGS, { floor: 'chatLength' })).toBe(17);
        state.collectionInUse = inUseAt(collectionId, registryKey);
        extractEvents.mockClear();

        // 17 messages, the latest turn of 2 held back: nothing after the floor is committed yet, so up to date, and
        // the 11 skipped messages count as read rather than as a permanent backlog.
        let status = await getChatAutoSyncStatus(SETTINGS);
        expect(status).toMatchObject({ state: 'fully-vectorized', chatMessageCount: 17, readMessageCount: 17, unfinishedWindowCount: 0, markerValue: 17 });
        const vfStatus = chatStatusOf({ isVectFoxOn: true, status });
        expect(vfStatus).toMatchObject({ state: 'up-to-date', messageCount: 17, readMessageCount: 17, unreadMessageCount: 0 });
        expect(chatStatusText(vfStatus)).toMatch(/Up to date\.$/);
        expect(chatStatusText(vfStatus)).not.toContain('waits to settle');

        // The quick exit reads nothing while no window sits after the floor.
        expect(await autoSync(story(0, 16), chatUUID)).toEqual({ eventsExtracted: 0, windowsProcessed: 0, windowsSkipped: 0 });
        expect(windowsRead()).toEqual([]);

        // 19 messages: the newest turn (17, 18) waits to settle; the count starts at the floor.
        state.chat = story(0, 18);
        status = await getChatAutoSyncStatus(SETTINGS);
        expect(status).toMatchObject({ state: 'fully-vectorized', chatMessageCount: 19, readMessageCount: 17 });
        expect(chatStatusText(chatStatusOf({ isVectFoxOn: true, status }))).toContain('The latest turn waits to settle.');

        // 21 messages: the committed window 17-18 is unread, so behind, with only what is unread from the floor on.
        state.chat = story(0, 20);
        status = await getChatAutoSyncStatus(SETTINGS);
        expect(status).toMatchObject({ state: 'partial', chatMessageCount: 21, readMessageCount: 17, unfinishedWindowCount: 0 });
        expect(chatStatusText(chatStatusOf({ isVectFoxOn: true, status }))).toMatch(/Behind\.$/);

        // Auto-sync reads the window after the floor only, never the skipped backlog, and the status follows.
        await autoSync(story(0, 20), chatUUID);
        expect(windowsRead()).toEqual([['message 17', 'message 18']]);
        status = await getChatAutoSyncStatus(SETTINGS);
        expect(status).toMatchObject({ state: 'fully-vectorized', chatMessageCount: 21, readMessageCount: 19 });
    });

    it('ignores failed windows before the floor and still counts those after it', async () => {
        const chatUUID = newChatUUID();
        const collectionId = collectionIdOf(chatUUID);
        const registryKey = collectionKeyOf(chatUUID);
        state.chat = story(0, 16);
        await vectorize(story(0, 5), chatUUID);
        await stampAutoSyncMarker(registryKey, SETTINGS, { floor: 'chatLength' });
        state.collectionInUse = inUseAt(collectionId, registryKey);
        // A window that failed before Keep up from here is skipped backlog: not "behind".
        markWindowUnfinished(story(4, 5).map(hashSourceMessage), registryKey);
        expect(await getChatAutoSyncStatus(SETTINGS)).toMatchObject({ state: 'fully-vectorized', unfinishedWindowCount: 0 });
        // A window that fails after the floor still counts.
        markWindowUnfinished(story(17, 18).map(hashSourceMessage), registryKey);
        state.chat = story(0, 20);
        expect(await getChatAutoSyncStatus(SETTINGS)).toMatchObject({ state: 'partial', unfinishedWindowCount: 1 });
    });
});

describe('a run bound to the chat and collection it was given', () => {
    it('refuses before reading anything when another chat or collection is open', async () => {
        const chatUUID = newChatUUID();
        const collectionId = collectionIdOf(chatUUID);
        const registryKey = collectionKeyOf(chatUUID);
        const run = target => runEventBaseIngestion({
            messages: story(0, 5), chatUUID, settings: SETTINGS, isAutoSync: false, collectionIdOverride: collectionId, target,
        });
        extractEvents.mockClear();
        await expect(run({ chatId: 'marker-chat', chatUUID: 'another-uuid', collectionId })).rejects.toThrow('The chat or its collection changed');
        await expect(run({ chatId: 'another-chat', chatUUID, collectionId })).rejects.toThrow('The chat or its collection changed');
        await expect(run({ chatId: 'marker-chat', chatUUID, collectionId: 'vf_eventbase_other' })).rejects.toThrow('The chat or its collection changed');
        expect(extractEvents).not.toHaveBeenCalled();
        expect(state.points).toEqual([]);

        await run({ chatId: 'marker-chat', chatUUID, collectionId, registryKey });
        expect(extractEvents).toHaveBeenCalled();
    });
});
