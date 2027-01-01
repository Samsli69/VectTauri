/**
 * Messages deleted at the end of a chat: auto-sync removes the events of the windows that reach past the chat's new
 * end, with the pins and StoryArc links that point at them, and reads the kept messages of a window cut in two again.
 *
 * Drives the real runEventBaseIngestion with the real window record, tip and marker; only ST, the LLM extractor and
 * the vector backend are stubbed. The stub backend keeps its points in `state.points`.
 */

import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';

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
vi.mock('../src/features/collections/collection-loader.js', () => ({ getCollectionRegistry: () => [], registerCollection: vi.fn(), getCollectionListing: vi.fn(), collectionNameOf: key => key }));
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

const formerNames = await import('../src/shared/former-names.js');
const { runEventBaseIngestion } = await import('../src/features/eventbase/eventbase-workflow.js');
const { hashSourceMessage } = await import('../src/features/eventbase/eventbase-message-hash.js');
const { clearCachesForDeletedOrImportedCollection, clearExtractionCaches, getDeletedTailRefusal, getVectorizationTip, markWindowExtracted, writeEventBaseProgress, markWindowUnfinished, readEventBaseProgress, removeDeletedTailRefusalKeys, removeEventsOfDeletedMessages, setVectorizationTip, stampAutoSyncMarker } = await import('../src/features/eventbase/eventbase-store.js');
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
/** The summary a summarizer put where messages `from` to `to` were. */
const summaryOf = (from, to) => ({ name: 'Summary', is_user: false, mes: `Summary of messages ${from} to ${to}.` });
/** The summary a summarizer put where messages 0 to 4 were. */
const SUMMARY = summaryOf(0, 4);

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

/** Vectorize Content at a window size of 6. */
const vectorizeBySix = (messages, chatUUID) => runEventBaseIngestion({
    messages, chatUUID, settings: { ...SETTINGS, eventbase_window_size: 6 }, isAutoSync: false, parallelWindows: 8,
    collectionIdOverride: collectionIdOf(chatUUID),
});

/** The text of the stored event read from messages `from` to `to`, as the stub extractor writes it. */
const eventTextOf = (from, to) => story(from, to).map(message => message.mes).join(' | ');
const storedTexts = () => state.points.map(point => point.text);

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
    // Each read of the clock is a later time, so the start of each extraction call (read_started_at) follows the order
    // the calls were made in, as a slower clock in production does across runs and across the windows of one batch.
    let now = 1_700_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => ++now);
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
        expect(getVectorizationTip(key(chatUUID))).toBe(5);
    });

    it('reads again the kept message of a window the cut splits', async () => {
        const chatUUID = await chatReadTo11();
        await autoSync(story(0, 5), chatUUID);
        expect(state.points.some(point => point.metadata.source_window_end >= 6)).toBe(false);
        vi.clearAllMocks();
        await autoSync([...story(0, 5), ...routeB(6, 11)], chatUUID);
        expect(windowsSent()).toContain(5);
        const call = extractEvents.mock.calls.find(([{ windowStart }]) => windowStart === 5);
        expect(call[0].messages.map(message => message.mes)).toEqual(['message 5', 'route B 6']);
        expect(state.points.some(point => point.text.includes('message 8'))).toBe(false);
    });

    it('reads again the kept message of a split window that stored no event', async () => {
        const chatUUID = await chatReadTo11();
        // The turn window at 5 was read and stored nothing: only the record holds it.
        state.points = state.points.filter(point => point.metadata.source_window_start !== 5);
        const originalExtract = extractEvents.getMockImplementation();
        extractEvents.mockImplementation(async ({ messages, windowStart, windowEnd }) => (windowStart === 5 ? [] : [{
            event_id: `eb_${++state.clock}_${windowStart}_0_t`, importance: 5, summary: messages.map(message => message.mes).join(' | '),
            source_window_start: windowStart, source_window_end: windowEnd, source_message_hashes: messages.map(hashSourceMessage),
            window_event_order: 0, created_at: state.clock,
        }]));
        await autoSync(story(0, 5), chatUUID);
        vi.clearAllMocks();
        await autoSync([...story(0, 5), ...routeB(6, 11)], chatUUID);
        const call = extractEvents.mock.calls.find(([{ windowStart }]) => windowStart === 5);
        extractEvents.mockImplementation(originalExtract);
        expect(call[0].messages.map(message => message.mes)).toEqual(['message 5', 'route B 6']);
    });

    it('keeps the failed windows still in the chat on their record, and drops those past its end', async () => {
        const chatUUID = await chatReadTo11();
        const hashes = (from, to) => story(from, to).map(hashSourceMessage);
        markWindowUnfinished(hashes(0, 0), key(chatUUID));
        markWindowUnfinished(hashes(1, 2), key(chatUUID));
        markWindowUnfinished(hashes(7, 8), key(chatUUID));
        markWindowUnfinished(hashes(6, 8), key(chatUUID), true);

        await autoSync(story(0, 5), chatUUID);

        expect(getVectorizationTip(key(chatUUID))).toBe(5);
        expect(readEventBaseProgress(key(chatUUID)).unfinishedWindows).toEqual([
            `v2:${hashes(0, 0).join(',')}`, `v2:${hashes(1, 2).join(',')}`,
        ]);
    });

    it('removes nothing on a regenerate of the turn auto-sync held back', async () => {
        const chatUUID = newChatUUID();
        await vectorize(story(0, 9), chatUUID);
        await stampAutoSyncMarker(key(chatUUID), SETTINGS);
        extractEvents.mockClear();
        await autoSync(story(0, 13), chatUUID);
        expect(windowsSent()).toEqual([9, 11]);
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
        const doomed = pointOf(7);
        const kept = pointOf(0);
        setEventsPinned(key(chatUUID), [doomed.hash, kept.hash], true);
        const linker = pointOf(3);
        linker.metadata.story_links = [{ event_id: doomed.metadata.event_id, type: 'continues', thread: '' }];
        linker.metadata.updates = doomed.metadata.event_id;
        await autoSync(story(0, 5), chatUUID);
        expect(getPinnedHashes(key(chatUUID))).toEqual([kept.hash]);
        expect(linker.metadata.story_links).toEqual([]);
        expect(linker.metadata.updates).toBeNull();
    });

    it('lists the collection once for a summary put in front of the chat', async () => {
        const chatUUID = await chatReadTo11();
        const candidates = state.points.filter(point => point.metadata.source_window_end >= 7).map(point => point.metadata.event_id);
        await autoSync([SUMMARY, ...story(5, 10)], chatUUID);
        // A refused check changes nothing: the tip stays past the chat's end.
        expect(getVectorizationTip(key(chatUUID))).toBe(11);
        expect(getDeletedTailRefusal(key(chatUUID))).toEqual({ reason: 'story-moved', tip: 11, chatLength: 7, eventKeys: candidates, eventCount: 2 });
        // The refusal and its keys are in the collection's record, not only in memory.
        expect(readEventBaseProgress(key(chatUUID)).deletedTailRefusal).toEqual({ reason: 'story-moved', tip: 11, chatLength: 7, eventKeys: candidates, eventCount: 2 });
        state.listChunks.mockClear();
        await autoSync([SUMMARY, ...story(5, 10)], chatUUID);
        expect(state.listChunks).not.toHaveBeenCalled();
        expect(deleteVectorItems).not.toHaveBeenCalled();
        // A reset clears the remembered refusal, so the next run checks the collection again.
        clearExtractionCaches(key(chatUUID));
        expect(getDeletedTailRefusal(key(chatUUID))).toBeNull();
        expect(readEventBaseProgress(key(chatUUID)).deletedTailRefusal).toBeUndefined();
        state.listChunks.mockClear();
        await autoSync([SUMMARY, ...story(5, 10)], chatUUID);
        expect(state.listChunks).toHaveBeenCalled();
    });

    it('reports a refused end-of-chat purge until a later check passes', async () => {
        const chatUUID = await chatReadTo11();
        const candidates = state.points.filter(point => point.metadata.source_window_end >= 7).map(point => point.metadata.event_id);
        await autoSync([SUMMARY, ...story(5, 10)], chatUUID);
        expect(getDeletedTailRefusal(key(chatUUID))).toEqual({ reason: 'story-moved', tip: 11, chatLength: 7, eventKeys: candidates, eventCount: 2 });
        await autoSync(story(0, 5), chatUUID);
        expect(getDeletedTailRefusal(key(chatUUID))).toBeNull();
        expect(state.points.length).toBeGreaterThan(0);
        expect(state.points.every(point => point.metadata.source_window_end < 6)).toBe(true);
    });

    it('records the events a refused purge kept, and forgets the keys deleted by hand until none is left', async () => {
        const chatUUID = newChatUUID();
        await vectorize(story(0, 11), chatUUID);
        const snapshot = [SUMMARY, ...story(5, 10)];
        const candidates = state.points.filter(point => point.metadata.source_window_end >= snapshot.length).map(point => point.metadata.event_id);
        expect(candidates).toHaveLength(2);

        expect(await removeEventsOfDeletedMessages(key(chatUUID), snapshot, SETTINGS)).toBe(0);
        expect(getDeletedTailRefusal(key(chatUUID))).toEqual({ reason: 'story-moved', tip: 11, chatLength: 7, eventKeys: candidates, eventCount: 2 });

        // Deleting one flagged event leaves the refusal for the other two, and drops the cached check so the next
        // check re-reads the collection and lists what is left.
        expect(removeDeletedTailRefusalKeys(key(chatUUID), [candidates[0]])).toMatchObject({ eventKeys: candidates.slice(1), eventCount: 1 });
        state.points = state.points.filter(point => point.metadata.event_id !== candidates[0]);
        state.listChunks.mockClear();
        expect(await removeEventsOfDeletedMessages(key(chatUUID), snapshot, SETTINGS)).toBe(0);
        expect(state.listChunks).toHaveBeenCalledTimes(1);
        expect(getDeletedTailRefusal(key(chatUUID))).toMatchObject({ reason: 'story-moved', eventKeys: candidates.slice(1), eventCount: 1 });
        // A key the refusal does not list changes nothing.
        expect(removeDeletedTailRefusalKeys(key(chatUUID), ['not-a-candidate'])).toMatchObject({ eventKeys: candidates.slice(1), eventCount: 1 });

        // Deleting the last flagged events clears the refusal and its cached check, so the shorter chat is read again.
        state.points = state.points.filter(point => !candidates.includes(point.metadata.event_id));
        expect(removeDeletedTailRefusalKeys(key(chatUUID), candidates.slice(1))).toBeNull();
        expect(getDeletedTailRefusal(key(chatUUID))).toBeNull();
        state.listChunks.mockClear();
        expect(await removeEventsOfDeletedMessages(key(chatUUID), snapshot, SETTINGS)).toBe(0);
        expect(state.listChunks).toHaveBeenCalledTimes(1);
        expect(getDeletedTailRefusal(key(chatUUID))).toBeNull();
        expect(getVectorizationTip(key(chatUUID))).toBe(7);
        // Nothing to remove and nothing to clear: a second call is a settled no-op.
        expect(removeDeletedTailRefusalKeys(key(chatUUID), ['anything'])).toBeNull();
    });

    it('names the candidates of a nothing-kept refusal and a moved-at-the-cut refusal', async () => {
        // Read a chat of 12 messages, then delete all but its first: no stored window ends before the new end.
        const shortUUID = newChatUUID();
        await vectorize(story(0, 11), shortUUID);
        const allKeys = state.points.map(point => point.metadata.event_id);
        expect(await removeEventsOfDeletedMessages(key(shortUUID), [], SETTINGS)).toBe(0);
        expect(getDeletedTailRefusal(key(shortUUID))).toEqual({ reason: 'nothing-kept', tip: 11, chatLength: 0, eventKeys: allKeys, eventCount: 6 });

        // Fresh state: read 12 messages, then let a summary take the place of message 9 at the cut.
        state.points = [];
        const cutUUID = newChatUUID();
        await vectorize(story(0, 11), cutUUID);
        const pastCut = state.points.filter(point => point.metadata.source_window_end >= 10).map(point => point.metadata.event_id);
        expect(pastCut).toHaveLength(1);
        expect(await removeEventsOfDeletedMessages(key(cutUUID), [...story(0, 8), SUMMARY], SETTINGS)).toBe(0);
        expect(getDeletedTailRefusal(key(cutUUID))).toEqual({ reason: 'moved-at-the-cut', tip: 11, chatLength: 10, eventKeys: pastCut, eventCount: 1 });
    });

    it('keeps reading when the collection cannot be listed', async () => {
        const chatUUID = await chatReadTo11();
        const list = state.listChunks;
        state.listChunks = vi.fn().mockRejectedValueOnce(new Error('Qdrant is unreachable')).mockImplementation(list);
        await expect(autoSync(story(0, 5), chatUUID)).resolves.not.toThrow();
        expect(state.points).toHaveLength(6);
        expect(log.warn).toHaveBeenCalled();
    });

    it('keeps everything as it was when the events cannot be removed', async () => {
        const chatUUID = await chatReadTo11();
        const tipBefore = getVectorizationTip(key(chatUUID));
        const windowsBefore = readEventBaseProgress(key(chatUUID)).extractedWindows;
        deleteVectorItems.mockRejectedValueOnce(new Error('Qdrant is unreachable'));
        await expect(autoSync(story(0, 5), chatUUID)).resolves.not.toThrow();
        expect(state.points).toHaveLength(6);
        expect(log.warn).toHaveBeenCalled();
        expect(log.lifecycle).not.toHaveBeenCalledWith(expect.stringContaining('of messages deleted at the end of the chat'));
        expect(getVectorizationTip(key(chatUUID))).toBe(tipBefore);
        expect(readEventBaseProgress(key(chatUUID)).extractedWindows).toEqual(windowsBefore);
    });

    it('keeps fresh events of a regrown chat when the purge of a deletion-time snapshot runs late', async () => {
        const chatUUID = await chatReadTo11();
        const batch = [...story(0, 5), ...routeB(6, 9)];
        state.chat = batch;
        // The new messages were extracted before the snapshot's purge reached the store.
        const fresh = [[6, 7, 'new six'], [8, 9, 'new eight']].map(([start, end, text]) => ({
            hash: 8_000_000 + start,
            text,
            metadata: {
                event_id: `fresh_${start}`, event_type: 'other', importance: 6, summary: text,
                source_window_start: start, source_window_end: end,
                source_message_hashes: batch.slice(start, end + 1).map(hashSourceMessage),
                read_started_at: Date.now() + 100_000, eventbase: true,
            },
        }));
        state.points.push(...fresh);
        const removed = await removeEventsOfDeletedMessages(key(chatUUID), story(0, 5), SETTINGS, { chatUUID: 'deleted-chat-uuid' });
        expect(removed).toBe(3);
        expect(storedTexts()).toEqual(expect.arrayContaining(['new six', 'new eight']));
        expect(storedTexts()).toHaveLength(5);
        expect(state.points.some(point => point.metadata.source_window_start >= 6 && point.metadata.event_id.startsWith('eb_'))).toBe(false);
    });

    it('counts repeated messages by occurrence when the snapshot copies the host chat', async () => {
        const chatUUID = newChatUUID();
        const repeated = story(0, 7);
        // The same speaker says the same words at messages 0, 2 and 6: EventBase numbers the occurrences.
        for (const at of [2, 6]) repeated[at] = { ...repeated[at], name: repeated[0].name, mes: repeated[0].mes };
        await vectorize(repeated, chatUUID);
        expect(storedTexts()).toHaveLength(4);
        // Deletion leaves messages 0..3; the snapshot is copied from the host chat, without occurrence hashes.
        const snapshot = repeated.slice(0, 4).map(({ name, mes }) => ({ name, mes }));
        state.chat = repeated.slice(0, 4);
        const removed = await removeEventsOfDeletedMessages(key(chatUUID), snapshot, SETTINGS, { chatUUID: 'deleted-chat-uuid' });
        expect(removed).toBe(2);
        expect(storedTexts()).toHaveLength(2);
        expect(state.points.every(point => point.metadata.source_window_end < 4)).toBe(true);
    });

    it('leaves a tip another read advanced while the purge was running alone', async () => {
        const chatUUID = await chatReadTo11();
        state.chat = story(0, 5);
        const remove = deleteVectorItems.getMockImplementation();
        deleteVectorItems.mockImplementationOnce(async (collectionId, hashes) => {
            await remove(collectionId, hashes);
            // A manual read (or a run that started before the purge could hold it) advances the tip meanwhile.
            setVectorizationTip(key(chatUUID), 99);
        });
        const removed = await removeEventsOfDeletedMessages(key(chatUUID), story(0, 5), SETTINGS, { chatUUID: 'deleted-chat-uuid' });
        expect(removed).toBe(3);
        expect(getVectorizationTip(key(chatUUID))).toBe(99);
        expect(state.points.every(point => point.metadata.source_window_end < 6)).toBe(true);
    });
});

describe('auto-sync after a summary that dropped the messages it stands for', () => {
    it('keeps the events of messages still in the chat when the route after the summary is deleted', async () => {
        const chatUUID = await chatReadTo11();
        // A Flatten puts one summary where messages 0 to 4 were; play goes on to message 19.
        for (let last = 9; last <= 19; last++) await autoSync([SUMMARY, ...story(5, last)], chatUUID);
        expect(storedTexts().join('\n')).toContain('message 10');
        expect(storedTexts().join('\n')).toContain('message 11');
        expect(storedTexts().some(text => text.includes('message 17'))).toBe(true);
        // The user deletes messages 15 to 19: messages 10 and 11 are still in the chat.
        await autoSync([SUMMARY, ...story(5, 14)], chatUUID);
        expect(storedTexts().join('\n')).toContain('message 10');
        expect(storedTexts().join('\n')).toContain('message 11');
        for (let deleted = 15; deleted <= 19; deleted++) {
            expect(storedTexts().some(text => text.includes(`message ${deleted}`))).toBe(false);
        }
    });

    it('removes nothing while the chat grows, when Vectorize Content read wider windows than auto-sync', async () => {
        const chatUUID = newChatUUID();
        await vectorizeBySix(story(0, 36), chatUUID);
        await stampAutoSyncMarker(key(chatUUID), SETTINGS);
        const readBefore = storedTexts();
        // A Flatten puts one summary where messages 0 to 9 were; play goes on, and no message is deleted.
        for (let last = 30; last <= 46; last++) await autoSync([summaryOf(0, 9), ...story(10, last)], chatUUID);
        expect(storedTexts()).toEqual(expect.arrayContaining(readBefore));
        expect(storedTexts()).toContain(eventTextOf(31, 36));
    });

    it('removes nothing when a summary of most of the chat is put in front of it', async () => {
        const chatUUID = await chatReadTo11();
        await autoSync([summaryOf(0, 9), ...story(10, 11)], chatUUID);
        expect(deleteVectorItems).not.toHaveBeenCalled();
        expect(state.points).toHaveLength(6);
    });

    it('removes nothing when a summary takes the place of the chat\'s last messages', async () => {
        const chatUUID = await chatReadTo11();
        await autoSync([...story(0, 9), summaryOf(10, 13)], chatUUID);
        expect(deleteVectorItems).not.toHaveBeenCalled();
        expect(state.points).toHaveLength(6);
    });
});

describe('the time each window\'s read started', () => {
    it('removes a route whose windows replied before the window it follows, in the same run', async () => {
        const chatUUID = newChatUUID();
        // One run reads every window; the replies come back last window first, so each event's created_at is earlier
        // than the one of the window before it.
        const originalExtract = extractEvents.getMockImplementation();
        extractEvents.mockImplementation(async ({ messages, windowStart, windowEnd }) => [{
            event_id: `eb_${9000 - windowStart}_${windowStart}_0_t`, importance: 5, summary: messages.map(message => message.mes).join(' | '),
            source_window_start: windowStart, source_window_end: windowEnd, source_message_hashes: messages.map(hashSourceMessage),
            window_event_order: 0, created_at: 9000 - windowStart,
        }]);
        await vectorize(story(0, 11), chatUUID);
        extractEvents.mockImplementation(originalExtract);
        await stampAutoSyncMarker(key(chatUUID), SETTINGS);
        expect(state.points.every(point => typeof point.metadata.read_started_at === 'number')).toBe(true);
        await autoSync(story(0, 5), chatUUID);
        expect(storedTexts().sort()).toEqual([eventTextOf(0, 0), eventTextOf(1, 2), eventTextOf(3, 4)].sort());
    });

    it('keeps the events of summarized messages past the cut when the last turn after a Flatten is deleted', async () => {
        const chatUUID = newChatUUID();
        await vectorize(story(0, 19), chatUUID);
        await stampAutoSyncMarker(key(chatUUID), SETTINGS);
        // A Flatten puts one summary where messages 0 to 14 were; play goes on to message 27.
        const summary = summaryOf(0, 14);
        for (let last = 19; last <= 27; last++) await autoSync([summary, ...story(15, last)], chatUUID);
        await autoSync([summary, ...story(15, 23)], chatUUID);
        expect(storedTexts()).toContain(eventTextOf(9, 10));
        expect(storedTexts()).toContain(eventTextOf(11, 12));
        // New grid: the old windows that cross the cut still hold summarized messages, so the purge is refused
        // (moved-at-the-cut) and keeps the events rather than deleting the wrong ones.
        expect(getDeletedTailRefusal(key(chatUUID))).toMatchObject({ reason: 'moved-at-the-cut' });
    });

    it('keeps them when the one turn deleted is the first read after the Flatten', async () => {
        const chatUUID = newChatUUID();
        await vectorize(story(0, 19), chatUUID);
        await stampAutoSyncMarker(key(chatUUID), SETTINGS);
        const summary = summaryOf(0, 14);
        for (let last = 19; last <= 25; last++) await autoSync([summary, ...story(15, last)], chatUUID);
        await autoSync([summary, ...story(15, 23)], chatUUID);
        expect(storedTexts()).toContain(eventTextOf(9, 10));
        expect(storedTexts()).toContain(eventTextOf(11, 12));
    });
});

describe('a window cut in two wider than auto-sync\'s windows', () => {
    it('reads its kept messages again', async () => {
        const chatUUID = newChatUUID();
        await vectorizeBySix(story(0, 36), chatUUID);
        await stampAutoSyncMarker(key(chatUUID), SETTINGS);
        extractEvents.mockClear();
        // The cut falls inside the window of messages 31 to 36, read by Vectorize Content.
        await autoSync(story(0, 32), chatUUID);
        expect(storedTexts()).not.toContain(eventTextOf(31, 36));
        for (let last = 33; last <= 42; last++) await autoSync([...story(0, 32), ...routeB(33, last)], chatUUID);
        const messagesRead = extractEvents.mock.calls.flatMap(([{ messages }]) => messages.map(message => message.mes));
        expect(messagesRead).toEqual(expect.arrayContaining(['message 31', 'message 32']));
    });
});

describe('a chat whose windows have given no event yet', () => {
    const readNothing = async run => {
        const extract = extractEvents.getMockImplementation();
        extractEvents.mockImplementation(async () => []);
        try { await run(); } finally { extractEvents.mockImplementation(extract); }
    };

    it('does not pay again for the windows already read', async () => {
        const chatUUID = newChatUUID();
        await readNothing(async () => {
            await autoSync(story(0, 7), chatUUID);
            const sentOnce = extractEvents.mock.calls.length;
            expect(sentOnce).toBeGreaterThan(0);
            await autoSync(story(0, 7), chatUUID);
            await autoSync(story(0, 7), chatUUID);
            expect(extractEvents).toHaveBeenCalledTimes(sentOnce);
        });
    });

    it('is read again from the start once it held events and its collection was deleted elsewhere', async () => {
        const chatUUID = newChatUUID();
        await readNothing(() => autoSync(story(0, 3), chatUUID));
        await autoSync(story(0, 9), chatUUID);
        expect(state.points.length).toBeGreaterThan(0);
        state.points = [];
        extractEvents.mockClear();
        await autoSync(story(0, 9), chatUUID);
        expect(windowsSent()[0]).toBe(0);
    });
});

describe('a character renamed in the chats already read', () => {
    const { setFormerNames } = formerNames;
    const renamed = messages => messages.map(message => (message.is_user ? message : { ...message, name: 'Botty' }));
    afterEach(() => setFormerNames({}));

    it('leaves its messages read, repeated ones included, and reads only the new ones', async () => {
        const chatUUID = newChatUUID();
        const said = [...story(0, 11)];
        said[8] = { ...said[8], mes: said[2].mes };
        await autoSync(said, chatUUID);
        const readBefore = windowsSent();
        extractEvents.mockClear();
        setFormerNames({ Botty: ['Bot'] });
        await autoSync([...renamed(said), ...renamed(story(12, 15))], chatUUID);
        expect(readBefore).toEqual([0, 1, 3, 5, 7, 9]);
        expect(windowsSent()).toEqual([11, 13]);
        expect(new Set(storedTexts()).size).toBe(storedTexts().length);
    });

    it('reads again a window that had failed under the old name', async () => {
        const chatUUID = newChatUUID();
        const windows = [[0, 0], [1, 2], [3, 4]].map(([from, to]) => story(from, to).map(hashSourceMessage));
        for (const i of [0, 2]) markWindowExtracted(windows[i], key(chatUUID));
        markWindowUnfinished(windows[1], key(chatUUID));
        writeEventBaseProgress(key(chatUUID), { hasNoEventsYet: true });
        setFormerNames({ Botty: ['Bot'] });
        await vectorize(renamed(story(0, 5)), chatUUID);
        expect(windowsSent()).toEqual([1]);
        expect(readEventBaseProgress(key(chatUUID)).unfinishedWindows).toBeUndefined();
    });
});

describe('a refused end-of-chat purge the page reloaded over', () => {
    it('is read back from the collection record, with its keys and count, and shrinks and clears from there', async () => {
        const chatUUID = await chatReadTo11();
        const snapshot = [SUMMARY, ...story(5, 10)];
        const candidates = state.points.filter(point => point.metadata.source_window_end >= snapshot.length).map(point => point.metadata.event_id);
        await autoSync(snapshot, chatUUID);
        const refused = { reason: 'story-moved', tip: 11, chatLength: 7, eventKeys: candidates, eventCount: 2 };
        expect(readEventBaseProgress(key(chatUUID)).deletedTailRefusal).toEqual(refused);

        vi.resetModules();
        const reloaded = await import('../src/features/eventbase/eventbase-store.js');
        expect(reloaded.getDeletedTailRefusal(key(chatUUID))).toEqual(refused);

        // The keys deleted by hand and the reset act on the record read back after the reload.
        expect(reloaded.removeDeletedTailRefusalKeys(key(chatUUID), [candidates[0]])).toMatchObject({ eventKeys: candidates.slice(1), eventCount: 1 });
        expect(reloaded.getDeletedTailRefusal(key(chatUUID))).toMatchObject({ eventKeys: candidates.slice(1), eventCount: 1 });
        reloaded.clearExtractionCaches(key(chatUUID));
        expect(reloaded.getDeletedTailRefusal(key(chatUUID))).toBeNull();
        expect(readEventBaseProgress(key(chatUUID)).deletedTailRefusal).toBeUndefined();
    });

    it('is forgotten when the collection is deleted or imported, even after its keys were trimmed', async () => {
        const chatUUID = await chatReadTo11();
        await autoSync([SUMMARY, ...story(5, 10)], chatUUID);
        const refusal = getDeletedTailRefusal(key(chatUUID));
        // Deleting a kept event drops the cached check, so the refusal is only left in the record.
        removeDeletedTailRefusalKeys(key(chatUUID), [refusal.eventKeys[0]]);
        expect(readEventBaseProgress(key(chatUUID)).deletedTailRefusal).toBeTruthy();

        clearCachesForDeletedOrImportedCollection(collectionIdOf(chatUUID));
        expect(getDeletedTailRefusal(key(chatUUID))).toBeNull();
        expect(readEventBaseProgress(key(chatUUID)).deletedTailRefusal).toBeUndefined();
    });
});