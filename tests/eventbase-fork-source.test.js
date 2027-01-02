/**
 * Which collection a chat with none of its own in use copies its events from (findEventBaseForkSource in
 * src/features/eventbase/eventbase-fork.js): of another chat's collections locked to it, and, for a branch, those in use
 * in its parent chat, the one with the most events that are this chat's; never one of its own, its later ones included,
 * never one of the other backend. A branch's history held by a collection not in use in the parent is not copied, and is
 * said (D18). A collection that cannot be read stops the copy rather than passing for one that does not match. And what
 * the copy's record takes from the source's (forkEventBaseFromSource).
 *
 * The real ID module reads each collection's chat UUID, and the real fork core matches the events; the collections
 * locked and in use, the listings and the copy's writes are stubbed. The second half covers the copy itself: the chat it
 * writes into, a branch renamed during it, the parent's empty windows carried over, and the target proven empty.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { distinguishRepeats, hashSourceMessage } from '../src/features/eventbase/eventbase-message-hash.js';

const ids = vi.hoisted(() => ({ chat: '5d7e9f1a-2b4c-4d6e-8f0a-1b3c5d7e9f2a', other: '3f2a9c1e-7b4d-4e8a-9c61-2d5f8e0b7a43' }));
const host = vi.hoisted(() => ({
    parentChatId: null, messages: [], inUse: {}, listing: [], lockedHere: [], lockedToParent: new Set(), events: {}, recordWindows: {},
    windowsRead: {}, chunks: {}, savedHashes: [], pins: [], openChat: null, target: null, nextCollection: null,
}));

vi.mock('../src/sillytavern/chat.js', () => ({
    getCurrentChatId: () => host.openChat?.id,
    getContext: () => ({ chatMetadata: host.parentChatId ? { main_chat: 'Harbor Night' } : {}, chat: host.messages }),
    chat_metadata: { get integrity() { return host.openChat?.uuid; } },
}));
vi.mock('../src/features/collections/index.js', async () => ({
    storyArcListsIn: (await import('../src/features/collections/collection-import-core.js')).storyArcListsIn,
    collectionNameOf: registryKey => `the name of ${registryKey}`,
    deleteCollection: vi.fn(async () => ({ success: true })),
    getCollectionListing: () => host.listing,
    getCollectionMeta: vi.fn(() => ({ storyEntityMerges: {}, storyEntityHiddenNames: [], storyEntityDismissedMerges: [] })),
    registerCollection: vi.fn(),
    // A lock as the Database Browser's Active here reads it: here, to the parent chat.
    isCollectionActiveHere: (key, { chatId }) => chatId === 'Harbor Night' && host.lockedToParent.has(key),
    removeCollectionLock: vi.fn(),
    setCollectionMeta: vi.fn(),
    getPinnedHashes: () => host.pins,
    setEventsPinned: vi.fn(),
    fetchPortableChunks: vi.fn(async collectionId => host.chunks[collectionId] ?? []),
    insertChunksWithVectors: vi.fn(),
}));
vi.mock('../src/features/vector-backend/index.js', () => ({
    deleteVectorItems: vi.fn(async () => {}),
    getSavedHashes: vi.fn(async () => {
        if (host.savedHashes instanceof Error) throw host.savedHashes;
        return host.savedHashes;
    }),
}));
vi.mock('../src/features/embedding/index.js', () => ({ getModelFromSettings: vi.fn() }));
vi.mock('../src/features/eventbase/eventbase-store.js', () => ({
    markWindowExtracted: vi.fn(),
    setVectorizationTip: vi.fn(),
    writeEventBaseProgress: vi.fn(),
    getCollectionWindowSize: vi.fn(() => 2),
    setCollectionWindowSize: vi.fn(),
    readEventBaseProgress: registryKey => ({ extractedWindows: host.recordWindows[registryKey] }),
    readStoredEvents: vi.fn(async (collectionId) => {
        const events = host.events[collectionId] ?? [];
        if (events instanceof Error) throw events;
        return events;
    }),
    loadEventWindows: vi.fn(async () => ({ isRead: true })),
    windowsReadOf: registryKey => host.windowsRead[registryKey] ?? [],
}));
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', async () => {
    const { parseCollectionId } = await import('../src/shared/collection-ids.js');
    return {
        NOT_IN_USE_REASON: { SEVERAL_IN_USE: 'several-in-use' },
        branchParentChatId: () => host.parentChatId,
        collectionInUse: () => host.inUse,
        isOtherChatsCollection: (collectionId, chatUUID) => parseCollectionId(collectionId).chatUUID !== chatUUID,
        nextChatCollection: vi.fn(() => host.nextCollection),
        resolveEventBaseRunTarget: vi.fn(() => host.target),
        sharedCollectionsLockedHere: () => ({ otherChats: host.lockedHere.map(registryKey => ({ registryKey, collectionId: registryKey.slice(registryKey.indexOf(':') + 1), isPaused: false })), archives: [] }),
        useChatCollection: vi.fn(),
    };
});
const progressTracker = vi.hoisted(() => ({
    show: vi.fn(), updateCurrentItem: vi.fn(), setCancelHandler: vi.fn(), clearCancelHandler: vi.fn(), updateProgress: vi.fn(),
    updateChunks: vi.fn(), updateEmbeddingProgress: vi.fn(), addError: vi.fn(), complete: vi.fn(),
}));
progressTracker.show.mockImplementation(() => progressTracker);
vi.mock('../src/shared/progress-tracker.js', () => ({ progressTracker }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const { findEventBaseForkSource, forkEventBaseFromSource } = await import('../src/features/eventbase/eventbase-fork.js');
const { fetchPortableChunks, getCollectionMeta, setCollectionMeta } = await import('../src/features/collections/index.js');
const { nextChatCollection, resolveEventBaseRunTarget } = await import('../src/features/eventbase/eventbase-chat-collections.js');
const { readStoredEvents, loadEventWindows } = await import('../src/features/eventbase/eventbase-store.js');
const { insertChunksWithVectors, removeCollectionLock, deleteCollection, setEventsPinned } = await import('../src/features/collections/index.js');
const { deleteVectorItems } = await import('../src/features/vector-backend/index.js');
const { useChatCollection } = await import('../src/features/eventbase/eventbase-chat-collections.js');
const { markWindowExtracted, setVectorizationTip, writeEventBaseProgress } = await import('../src/features/eventbase/eventbase-store.js');
const { rememberChatRename } = await import('../src/shared/renamed-chat.js');

const SETTINGS = { vector_backend: 'qdrant' };
const OWN = `vf_eventbase_qdrant_wren_keeper_${ids.chat}`;
const OTHER = `vf_eventbase_qdrant_wren_keeper_${ids.other}`;
const OTHER_LATER = `${OTHER}_mh3k2x1b`;
const keyOf = collectionId => `qdrant:${collectionId}`;
const listed = collectionId => ({ registryKey: keyOf(collectionId), collectionId, backend: 'qdrant', isOwn: true });
/** An event of the window from start to end, of messages whose own hash is 100 and their place. */
const eventOf = (start, end) => ({
    source_window_start: start, source_window_end: end, source_message_hashes: Array.from({ length: end - start + 1 }, (_, index) => 100 + start + index),
});
/** A stored chunk holding an event, with a vector, as the export's read returns it. */
const chunkOf = (event, hash, vector = [1, 0]) => ({ hash, text: `event ${hash}`, vector, metadata: { ...event, embeddingSource: 'openrouter', embeddingModel: 'baai/bge-m3' } });
const NOTHING = { source: null, problem: null };

beforeEach(() => {
    vi.clearAllMocks();
    // Each describe sets its own stand-ins; restore the default ones so another describe's leave no trace.
    fetchPortableChunks.mockImplementation(async collectionId => host.chunks[collectionId] ?? []);
    getCollectionMeta.mockImplementation(() => ({ storyEntityMerges: {}, storyEntityHiddenNames: [], storyEntityDismissedMerges: [] }));
    resolveEventBaseRunTarget.mockImplementation(() => host.target);
    nextChatCollection.mockImplementation(() => host.nextCollection);
    host.openChat = { id: 'Harbor Night - copy', uuid: ids.chat };
    Object.assign(host, {
        parentChatId: null,
        messages: Array.from({ length: 7 }, (_, place) => ({ name: 'Wren', is_user: place % 2 === 1, mes: `Message ${place}`, hash: 100 + place })),
        inUse: { collection: null, reason: 'no-collection', collections: [] },
        listing: [listed(OWN), listed(OTHER), listed(OTHER_LATER)],
        lockedHere: [], lockedToParent: new Set(), recordWindows: {}, windowsRead: {}, chunks: {}, savedHashes: [], pins: [],
        target: { collectionId: OWN, registryKey: keyOf(OWN) },
        nextCollection: { collectionId: `${OWN}_mh3k2x1c`, registryKey: keyOf(`${OWN}_mh3k2x1c`), name: 'Harbor Keeper 2' },
        events: { [OWN]: [eventOf(1, 2)], [OTHER]: [eventOf(0, 0), eventOf(1, 2), eventOf(3, 4)], [OTHER_LATER]: [eventOf(1, 2)] },
    });
});

describe("another chat's collection locked to this chat", () => {
    it('is the source while the chat has no collection of its own, with what a copy takes and leaves', async () => {
        host.lockedHere = [keyOf(OTHER)];
        host.events[OTHER].push({ ...eventOf(5, 6), source_message_hashes: [105, 999] });
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toEqual({
            source: {
                chatId: 'Harbor Night - copy', collectionId: OTHER, registryKey: keyOf(OTHER), name: `the name of ${keyOf(OTHER)}`,
                isParentChats: false, isLockedHere: true, hasOwnCollections: false,
                eventCount: 4, matchedEventCount: 3, olderUnreadCount: 0, newerUnreadCount: 2,
            },
            problem: null,
        });
    });

    it('is the source beside collections of its own, none in use', async () => {
        host.lockedHere = [keyOf(OTHER)];
        host.inUse = { collection: null, reason: 'none-in-use', collections: [listed(OWN)] };
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toMatchObject({ source: { collectionId: OTHER, hasOwnCollections: true } });
    });

    it('is not looked for with one of its own in use, or several of its own locked, one of which is to be chosen', async () => {
        host.lockedHere = [keyOf(OTHER)];
        for (const inUse of [{ collection: listed(OWN), reason: null, collections: [listed(OWN)] }, { collection: null, reason: 'several-in-use', collections: [listed(OWN)] }]) {
            host.inUse = inUse;
            await expect(findEventBaseForkSource(SETTINGS)).resolves.toEqual(NOTHING);
        }
        expect(readStoredEvents).not.toHaveBeenCalled();
    });

    it('is the one with the most events that match, of several', async () => {
        host.lockedHere = [keyOf(OTHER_LATER), keyOf(OTHER)];
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toMatchObject({ source: { collectionId: OTHER, matchedEventCount: 3 } });
    });

    it('takes a repeated message\'s window as this chat\'s at its own occurrence', async () => {
        const repeated = [
            { name: 'Wren', is_user: false, mes: 'Greeting.' },
            { name: 'Wren', is_user: true, mes: 'Go on.' },
            { name: 'Wren', is_user: false, mes: 'The tide turns.' },
            { name: 'Wren', is_user: true, mes: 'Go on.' },
            { name: 'Wren', is_user: false, mes: 'The tide turns.' },
            { name: 'Wren', is_user: true, mes: 'Later.' },
            { name: 'Wren', is_user: false, mes: 'Later reply.' },
        ];
        const numbered = distinguishRepeats(repeated);
        const eventOfMessages = (start, end) => ({
            source_window_start: start, source_window_end: end,
            source_message_hashes: numbered.slice(start, end + 1).map(hashSourceMessage),
        });
        host.messages = repeated;
        host.lockedHere = [keyOf(OTHER)];
        host.events[OTHER] = [eventOfMessages(0, 0), eventOfMessages(1, 2), eventOfMessages(3, 4), eventOfMessages(5, 6)];
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toMatchObject({
            source: { collectionId: OTHER, eventCount: 4, matchedEventCount: 4, olderUnreadCount: 0, newerUnreadCount: 0 },
        });
    });

    it('is none when it tells another story, though the greeting is the same, or when its listing gives hashes alone', async () => {
        host.lockedHere = [keyOf(OTHER)];
        host.events[OTHER] = [eventOf(0, 0), { ...eventOf(1, 2), source_message_hashes: [901, 902] }];
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toEqual(NOTHING);
        host.events[OTHER] = [{ _hash: 1 }, { _hash: 2 }];
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toEqual(NOTHING);
    });

    it('is none for a listing without payload, even when its record holds windows of this chat', async () => {
        host.lockedHere = [keyOf(OTHER)];
        host.events[OTHER] = [{ _hash: 1 }, { _hash: 2 }];
        host.recordWindows[keyOf(OTHER)] = ['101,102'];
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toEqual(NOTHING);
    });

    it('is none on the other backend', async () => {
        host.lockedHere = [`vectra:${OTHER}`];
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toEqual(NOTHING);
        expect(readStoredEvents).not.toHaveBeenCalled();
    });

    it('that cannot be read stops the copy with why, unless another one matches', async () => {
        host.lockedHere = [keyOf(OTHER)];
        host.events[OTHER] = new Error('Qdrant did not answer');
        await expect(findEventBaseForkSource(SETTINGS)).rejects.toThrow(/could not be read, .* Qdrant did not answer/);
        host.lockedHere.push(keyOf(OTHER_LATER));
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toMatchObject({ source: { collectionId: OTHER_LATER } });
    });
});

describe("a copy's record", () => {
    const ENTITY_LISTS = {
        storyEntityMerges: { Rose: ['Rosie', 'the keeper'] },
        storyEntityCategories: { 'harbor guild': 'concepts' },
        storyEntityWordKinds: { rose: 'name', 'the keeper': 'everyday_word' },
        storyEntityWordKindsByUser: { rosie: 'name' },
        storyEntityHiddenNames: ['Sailor'],
    };
    const SOURCE = { chatId: 'Harbor Night - copy', collectionId: OTHER, registryKey: keyOf(OTHER), name: 'Harbor Night' };

    beforeEach(() => {
        getCollectionMeta.mockReturnValue({ ...ENTITY_LISTS, scope: 'chat', displayName: 'Harbor Night', enabled: false, entityLore: { entries: {} } });
        fetchPortableChunks.mockResolvedValue([{ hash: 1, text: 'The keeper lights the lamp.', vector: [0.1, 0.2], metadata: eventOf(1, 2) }]);
        resolveEventBaseRunTarget.mockReturnValue({ collectionId: OWN, registryKey: keyOf(OWN) });
        nextChatCollection.mockReturnValue({ collectionId: OWN, registryKey: keyOf(OWN), name: 'Harbor Night, 2' });
    });

    it("takes every list of the source's Entity tab, as lists of its own, and nothing else of its record", async () => {
        await forkEventBaseFromSource(SETTINGS, SOURCE);
        expect(getCollectionMeta).toHaveBeenCalledWith(keyOf(OTHER));
        expect(setCollectionMeta.mock.calls).toEqual([[keyOf(OWN), { scope: 'chat', ...ENTITY_LISTS }]]);
        setCollectionMeta.mock.calls[0][1].storyEntityMerges.Rose.push('Rosalind');
        expect(ENTITY_LISTS.storyEntityMerges.Rose).toEqual(['Rosie', 'the keeper']);
    });

    it('has the name of a later collection of the chat beside them', async () => {
        host.inUse = { collection: null, reason: 'none-in-use', collections: [listed(OWN)] };
        await forkEventBaseFromSource(SETTINGS, SOURCE);
        expect(setCollectionMeta).toHaveBeenCalledWith(keyOf(OWN), { scope: 'chat', ...ENTITY_LISTS, displayName: 'Harbor Night, 2' });
    });

    it('is not made when the events were not all written', async () => {
        insertChunksWithVectors.mockRejectedValueOnce(new Error('Qdrant did not answer'));
        await expect(forkEventBaseFromSource(SETTINGS, SOURCE)).rejects.toThrow('Qdrant did not answer');
        expect(setCollectionMeta).not.toHaveBeenCalled();
    });
});

describe("a branch chat's fork source", () => {
    beforeEach(() => {
        host.parentChatId = 'Harbor Night';
        host.lockedToParent = new Set([keyOf(OTHER_LATER)]);
    });

    it("is the parent's collection in use there, not locked here, over one holding more that is not in use", async () => {
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toMatchObject({
            source: { collectionId: OTHER_LATER, isParentChats: true, isLockedHere: false, matchedEventCount: 1 }, problem: null,
        });
        expect(loadEventWindows).not.toHaveBeenCalled();
    });

    it("is the parent's once when it is locked here too, and says that lock", async () => {
        host.lockedHere = [keyOf(OTHER_LATER)];
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toMatchObject({ source: { collectionId: OTHER_LATER, isParentChats: true, isLockedHere: true } });
        expect(readStoredEvents).toHaveBeenCalledTimes(1);
    });

    it('goes on past a window that gave no event and one edited since', async () => {
        host.lockedToParent = new Set([keyOf(OTHER)]);
        // No event of messages 1 and 2, message 3 edited since, and the next turn unchanged.
        host.events[OTHER] = [eventOf(0, 0), { ...eventOf(3, 4), source_message_hashes: [999, 104] }, eventOf(5, 6)];
        host.recordWindows[keyOf(OTHER)] = ['101,102'];
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toMatchObject({ source: { matchedEventCount: 2, olderUnreadCount: 2, newerUnreadCount: 0 } });
    });

    it('goes on past a message deleted here, whose own event stays behind', async () => {
        host.lockedToParent = new Set([keyOf(OTHER)]);
        host.events[OTHER].push(eventOf(5, 6));
        host.messages.splice(3, 1);
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toMatchObject({ source: { eventCount: 4, matchedEventCount: 3, olderUnreadCount: 1, newerUnreadCount: 0 } });
    });

    it('is one locked here when none is in use in the parent chat', async () => {
        host.lockedToParent = new Set();
        host.lockedHere = [keyOf(OTHER)];
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toMatchObject({ source: { collectionId: OTHER, isParentChats: false }, problem: null });
    });

    it("is none while the parent's are not in use there, and says so; a branch with collections of its own is told nothing", async () => {
        host.lockedToParent = new Set();
        host.windowsRead = { [keyOf(OTHER)]: ['100', '101,102'] };
        const found = await findEventBaseForkSource(SETTINGS);
        expect(found.source).toBeNull();
        expect(found.problem).toBe(`"the name of ${keyOf(OTHER)}" holds messages of this branch, but it isn't in use in the parent chat, so nothing is `
            + 'copied. Open the parent chat and choose it in Collection in use here, on the AutoSync page, or lock it to this chat in the '
            + 'Database Browser. Then turn auto-sync on here again.');
        host.inUse = { collection: null, reason: 'none-in-use', collections: [listed(OWN)] };
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toEqual(NOTHING);
    });

    it('is none, with no problem said, for a branch whose history no collection holds beyond the greeting', async () => {
        host.lockedToParent = new Set();
        host.windowsRead = { [keyOf(OTHER)]: ['100', '901,902'] };
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toEqual(NOTHING);
    });
});

// The copy itself: which chat it writes into, a branch renamed meanwhile, the parent's empty windows carried over, and
// the target proven empty before anything is written.
describe('the chat a fork writes into', () => {
    const OTHER_CHAT = { id: 'Lantern Street', uuid: '7a1b3c5d-9e2f-4a6b-8c0d-2e4f6a8b0c1d' };
    const discovered = async () => (await findEventBaseForkSource(SETTINGS)).source;
    beforeEach(() => {
        host.parentChatId = 'Harbor Night';
        host.lockedToParent = new Set([keyOf(OTHER)]);
        host.lockedHere = [];
        host.recordWindows = { [keyOf(OTHER)]: ['101,102'] };
        host.chunks = { [OTHER]: [chunkOf(eventOf(1, 2), 11)] };
    });

    it('is the branch the parent was looked up for', async () => {
        const source = await discovered();
        await expect(forkEventBaseFromSource(SETTINGS, source)).resolves.toMatchObject({ registryKey: keyOf(OWN), eventCount: 1, tip: 3 });
        expect(insertChunksWithVectors.mock.calls[0][0]).toBe(OWN);
        expect(useChatCollection).toHaveBeenCalledWith(keyOf(OWN), { chatId: 'Harbor Night - copy' });
        expect(insertChunksWithVectors.mock.calls[0][1][0].metadata.chat_uuid).toBe(ids.chat);
    });

    it('drives its panel through the handle show returns, so a run that took the panel since keeps its own', async () => {
        const handle = {
            updateCurrentItem: vi.fn(), setCancelHandler: vi.fn(), clearCancelHandler: vi.fn(), updateProgress: vi.fn(),
            updateChunks: vi.fn(), updateEmbeddingProgress: vi.fn(), addError: vi.fn(), complete: vi.fn(),
        };
        progressTracker.show.mockReturnValueOnce(handle);
        const source = await discovered();
        await forkEventBaseFromSource(SETTINGS, source);
        expect(handle.setCancelHandler).toHaveBeenCalledWith(expect.any(Function));
        expect(handle.updateProgress).toHaveBeenCalled();
        expect(handle.complete).toHaveBeenCalledWith(true, expect.stringContaining('Forked 1 event'));
        expect(handle.clearCancelHandler).toHaveBeenCalled();
        expect(progressTracker.complete).not.toHaveBeenCalled();
    });

    it.each([
        ['another chat', OTHER_CHAT],
        ['no chat', { id: undefined, uuid: undefined }],
        ['another UUID under the branch name', { id: 'Harbor Night - copy', uuid: OTHER_CHAT.uuid }],
    ])('is never %s, opened since: nothing is written, and nothing deleted', async (_, openChat) => {
        const source = await discovered();
        host.openChat = openChat;
        await expect(forkEventBaseFromSource(SETTINGS, source)).rejects.toThrow('Another chat was opened, so nothing was forked. Open Harbor Night - copy');
        expect(insertChunksWithVectors).not.toHaveBeenCalled();
        expect(deleteVectorItems).not.toHaveBeenCalled();
        expect(deleteCollection).not.toHaveBeenCalled();
        expect(useChatCollection).not.toHaveBeenCalled();
        expect(removeCollectionLock).not.toHaveBeenCalled();
    });

    it('stays the branch when another chat is opened during the copy', async () => {
        const source = await discovered();
        insertChunksWithVectors.mockImplementationOnce(async () => { host.openChat = OTHER_CHAT; });
        await expect(forkEventBaseFromSource(SETTINGS, source)).resolves.toMatchObject({ registryKey: keyOf(OWN) });
        expect(useChatCollection).toHaveBeenCalledWith(keyOf(OWN), { chatId: 'Harbor Night - copy' });
    });

    it('locks the branch under the name it was renamed to during the copy, and unlocks the parent there', async () => {
        host.lockedHere = [keyOf(OTHER)];
        const source = await discovered();
        const renamed = 'Harbor Night - storm';
        insertChunksWithVectors.mockImplementationOnce(async () => {
            rememberChatRename('Harbor Night - copy', renamed);
            host.openChat = { id: renamed, uuid: ids.chat };
        });
        await expect(forkEventBaseFromSource(SETTINGS, source)).resolves.toMatchObject({ registryKey: keyOf(OWN) });
        expect(useChatCollection).toHaveBeenCalledWith(keyOf(OWN), { chatId: renamed });
        expect(removeCollectionLock).toHaveBeenCalledWith(keyOf(OTHER), 'Harbor Night - copy');
        expect(removeCollectionLock).toHaveBeenCalledWith(keyOf(OTHER), renamed);
    });

    it('follows a rename followed during the copy even when another chat is open by the end', async () => {
        host.lockedHere = [keyOf(OTHER)];
        const source = await discovered();
        insertChunksWithVectors.mockImplementationOnce(async () => {
            rememberChatRename('Harbor Night - copy', 'Harbor Night - bay');
            rememberChatRename('Harbor Night - bay', 'Harbor Night - cape');
            host.openChat = OTHER_CHAT;
        });
        await expect(forkEventBaseFromSource(SETTINGS, source)).resolves.toMatchObject({ registryKey: keyOf(OWN) });
        expect(useChatCollection).toHaveBeenCalledWith(keyOf(OWN), { chatId: 'Harbor Night - cape' });
        expect(removeCollectionLock).toHaveBeenCalledWith(keyOf(OTHER), 'Harbor Night - cape');
    });

    it('is the branch under the name it was renamed to since the source was looked up', async () => {
        const source = await discovered();
        const renamed = 'Harbor Night - renamed';
        host.openChat = { id: renamed, uuid: ids.chat };
        await expect(forkEventBaseFromSource(SETTINGS, source)).resolves.toMatchObject({ registryKey: keyOf(OWN) });
        expect(useChatCollection).toHaveBeenCalledWith(keyOf(OWN), { chatId: renamed });
    });

    it("marks the parent's windows read before the split, empty ones included, so the branch does not pay for them again", async () => {
        // The parent read its first two turns in two windows; only the first gave an event. Its third window lies past
        // this branch's seven messages (the parent's own continuation) and must not be carried over.
        host.events[OTHER] = [eventOf(1, 2)];
        host.recordWindows = { [keyOf(OTHER)]: ['101,102', '103,104', '107,108'] };
        host.chunks = { [OTHER]: [chunkOf(eventOf(1, 2), 11)] };
        const source = await discovered();
        const result = await forkEventBaseFromSource(SETTINGS, source);
        expect(result).toMatchObject({ eventCount: 1, tip: 5 });
        expect(markWindowExtracted).toHaveBeenCalledWith(['101', '102'], keyOf(OWN));
        expect(markWindowExtracted).toHaveBeenCalledWith(['103', '104'], keyOf(OWN));
        expect(markWindowExtracted).not.toHaveBeenCalledWith(['107', '108'], expect.anything());
        expect(markWindowExtracted.mock.calls.every(([, registryKey]) => registryKey === keyOf(OWN))).toBe(true);
        expect(setVectorizationTip).toHaveBeenCalledWith(keyOf(OWN), 5);
    });

    it('copies a repeated message\'s window and marks it read at its own occurrence', async () => {
        const repeated = [
            { name: 'Wren', is_user: false, mes: 'Greeting.' },
            { name: 'Wren', is_user: true, mes: 'Go on.' },
            { name: 'Wren', is_user: false, mes: 'The tide turns.' },
            { name: 'Wren', is_user: true, mes: 'Go on.' },
            { name: 'Wren', is_user: false, mes: 'The tide turns.' },
            { name: 'Wren', is_user: true, mes: 'Later.' },
            { name: 'Wren', is_user: false, mes: 'Later reply.' },
        ];
        const numbered = distinguishRepeats(repeated);
        const eventOfMessages = (start, end) => ({
            source_window_start: start, source_window_end: end,
            source_message_hashes: numbered.slice(start, end + 1).map(hashSourceMessage),
        });
        const first = eventOfMessages(1, 2);
        const repeatedEvent = eventOfMessages(3, 4);
        host.messages = repeated;
        host.events[OTHER] = [first, repeatedEvent];
        host.recordWindows = {};
        host.chunks = { [OTHER]: [chunkOf(first, 11), chunkOf(repeatedEvent, 12)] };
        const source = await discovered();
        expect(source).toMatchObject({ matchedEventCount: 2 });
        const result = await forkEventBaseFromSource(SETTINGS, source);
        expect(result).toMatchObject({ eventCount: 2, tip: 5 });
        const copied = insertChunksWithVectors.mock.calls[0][1];
        expect(copied).toHaveLength(2);
        expect(copied.map(chunk => chunk.metadata.source_message_hashes.join(','))).toContain(repeatedEvent.source_message_hashes.join(','));
        expect(markWindowExtracted.mock.calls.flatMap(([hashes]) => hashes)).toContain(String(hashSourceMessage(numbered[3])));
    });

    it('forks a parent whose shared windows all came back empty: creates the branch collection, marks the read windows and tip, and copies nothing', async () => {
        host.messages = Array.from({ length: 4 }, (_, place) => ({ name: 'Wren', is_user: place % 2 === 1, mes: `Message ${101 + place}`, hash: 101 + place }));
        host.events[OTHER] = [];
        host.recordWindows = { [keyOf(OTHER)]: ['101,102', '103,104'] };
        host.chunks = { [OTHER]: [] };
        host.lockedHere = [keyOf(OTHER)];
        const source = await discovered();
        expect(source).toMatchObject({ collectionId: OTHER, matchedEventCount: 0 });
        const result = await forkEventBaseFromSource(SETTINGS, source);
        expect(result).toMatchObject({ registryKey: keyOf(OWN), eventCount: 0, tip: 4 });
        expect(insertChunksWithVectors).not.toHaveBeenCalled();
        expect(deleteVectorItems).not.toHaveBeenCalled();
        expect(markWindowExtracted).toHaveBeenCalledWith(['101', '102'], keyOf(OWN));
        expect(markWindowExtracted).toHaveBeenCalledWith(['103', '104'], keyOf(OWN));
        expect(setVectorizationTip).toHaveBeenCalledWith(keyOf(OWN), 4);
        expect(writeEventBaseProgress).toHaveBeenCalledWith(keyOf(OWN), { hasNoEventsYet: true });
        expect(useChatCollection).toHaveBeenCalledWith(keyOf(OWN), { chatId: 'Harbor Night - copy' });
        expect(removeCollectionLock).toHaveBeenCalledWith(keyOf(OTHER), 'Harbor Night - copy');
    });

    it('refuses before writing when the source has neither matching events nor read windows', async () => {
        host.recordWindows = {};
        host.chunks = { [OTHER]: [] };
        const source = { chatId: 'Harbor Night - copy', collectionId: OTHER, registryKey: keyOf(OTHER), name: 'Harbor Night', isParentChats: true, isLockedHere: false, hasOwnCollections: false, eventCount: 0, matchedEventCount: 0, olderUnreadCount: 0, newerUnreadCount: 0 };
        await expect(forkEventBaseFromSource(SETTINGS, source)).rejects.toThrow('has no events that match this chat and no read windows to carry over, so nothing was forked');
        expect(insertChunksWithVectors).not.toHaveBeenCalled();
        expect(markWindowExtracted).not.toHaveBeenCalled();
        expect(useChatCollection).not.toHaveBeenCalled();
    });

    it('refuses to fork into a collection that already holds events, leaving them untouched', async () => {
        const source = await discovered();
        host.savedHashes = [99, 100];
        await expect(forkEventBaseFromSource(SETTINGS, source))
            .rejects.toThrow(/already holds 2 event\(s\), so nothing was forked: a fork only fills an empty collection/);
        expect(insertChunksWithVectors).not.toHaveBeenCalled();
        expect(deleteVectorItems).not.toHaveBeenCalled();
        expect(useChatCollection).not.toHaveBeenCalled();
    });

    it('forks nothing when it cannot tell whether the target holds events', async () => {
        const source = await discovered();
        host.savedHashes = new Error('Qdrant is down');
        await expect(forkEventBaseFromSource(SETTINGS, source))
            .rejects.toThrow(/Could not check whether collection .* already holds events \(Qdrant is down\), so nothing was forked/);
        expect(insertChunksWithVectors).not.toHaveBeenCalled();
        expect(deleteVectorItems).not.toHaveBeenCalled();
    });

    it('removes only the hashes it wrote when the copy fails mid-way, not the host collection or another event', async () => {
        host.chunks = { [OTHER]: [chunkOf(eventOf(1, 2), 11), chunkOf(eventOf(3, 4), 12)] };
        host.recordWindows = {};
        const source = await discovered();
        insertChunksWithVectors.mockImplementationOnce(async (collectionId, chunks, settings, onProgress) => {
            onProgress?.(1, chunks.length);
            throw new Error('host went away');
        });
        await expect(forkEventBaseFromSource(SETTINGS, source)).rejects.toThrow('host went away');
        expect(deleteVectorItems).toHaveBeenCalledTimes(1);
        expect(deleteVectorItems).toHaveBeenCalledWith(OWN, [11, 12], SETTINGS);
        expect(deleteCollection).toHaveBeenCalledWith(OWN, SETTINGS, keyOf(OWN));
        expect(useChatCollection).not.toHaveBeenCalled();
    });

    it('deletes nothing when the fork succeeds', async () => {
        const source = await discovered();
        await expect(forkEventBaseFromSource(SETTINGS, source)).resolves.toMatchObject({ eventCount: 1 });
        expect(deleteVectorItems).not.toHaveBeenCalled();
        expect(deleteCollection).not.toHaveBeenCalled();
        expect(setEventsPinned).toHaveBeenCalledWith(keyOf(OWN), [], true);
    });
});
