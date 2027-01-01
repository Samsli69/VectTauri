/**
 * Where a branch chat's events come from (findEventBaseForkSource in src/features/eventbase/eventbase-fork.js, §2.2,
 * §2.3 and §2.5 of InternalProject/Vectfox/plans/executed/vectfox-multi-collection-per-chat.md): another chat's collection, a
 * later one included, and never one of the branch's own, its later ones included, whichever way the parent is found:
 * by the window records of the parent's collections in use there, or by reading a collection locked to the branch. A
 * collection of the parent not in use there is never read, and the fork says so (D18).
 *
 * The real ID module reads each collection's chat UUID, and the real fork core ranks the window records; the rest of
 * what the module reaches is stubbed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ids = vi.hoisted(() => ({ branch: '5d7e9f1a-2b4c-4d6e-8f0a-1b3c5d7e9f2a', parent: '3f2a9c1e-7b4d-4e8a-9c61-2d5f8e0b7a43' }));
const host = vi.hoisted(() => ({ openChat: null, listing: [], windows: {}, lockedToBranch: [], lockedToParent: new Set(), chunks: {} }));

vi.mock('../src/sillytavern/chat.js', () => ({
    getCurrentChatId: () => host.openChat.id,
    getContext: () => ({
        name1: 'wren',
        name2: 'keeper',
        chatMetadata: { main_chat: 'Harbor Night' },
        chat: [101, 102, 103, 104].map(hash => ({ name: 'Wren', mes: `Message ${hash}`, hash })),
    }),
    chat_metadata: { get integrity() { return host.openChat.uuid; } },
}));
vi.mock('../src/features/collections/index.js', () => ({
    getCollectionListing: () => host.listing,
    getCollectionMeta: () => ({}),
    registerCollection: vi.fn(),
    // A lock as the Database Browser's Active here reads it: here, to the parent chat.
    isCollectionActiveHere: (key, { chatId }) => chatId === 'Harbor Night' && host.lockedToParent.has(key),
    removeCollectionLock: vi.fn(),
    setCollectionLock: vi.fn(),
    setCollectionMeta: vi.fn(),
    getPinnedHashes: () => [],
    setEventsPinned: vi.fn(),
    fetchPortableChunks: async collectionId => host.chunks[collectionId] ?? [],
    insertChunksWithVectors: vi.fn(),
}));
vi.mock('../src/features/vector-backend/index.js', () => ({
    clearCollectionMetadataCache: vi.fn(),
    getSavedHashes: vi.fn(async () => []),
    deleteVectorItems: vi.fn(async () => {}),
}));
vi.mock('../src/features/embedding/index.js', () => ({ getModelFromSettings: vi.fn() }));
vi.mock('../src/features/eventbase/eventbase-store.js', () => ({
    markWindowExtracted: vi.fn(),
    setVectorizationTip: vi.fn(),
    getCollectionWindowSize: vi.fn(),
    setCollectionWindowSize: vi.fn(),
    loadEventWindows: vi.fn(async () => ({ isRead: true })),
    windowsReadOf: registryKey => host.windows[registryKey] ?? [],
    writeEventBaseProgress: vi.fn(),
}));
// Other chats' collections locked to the branch, never its own (sharedCollectionsLockedHere).
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', () => ({
    // The chat the branch was made from, as SillyTavern names it in the branch's metadata (main_chat).
    branchParentChatId: () => 'Harbor Night',
    sharedCollectionsLockedHere: ({ chatUUID }) => ({
        otherChats: host.lockedToBranch.filter(key => !key.includes(chatUUID)).map(registryKey => ({ registryKey, collectionId: registryKey.slice(7), isPaused: false })),
        archives: [],
    }),
    useChatCollection: vi.fn(),
}));
const progress = vi.hoisted(() => ({
    show: vi.fn(), updateCurrentItem: vi.fn(), setCancelHandler: vi.fn(), clearCancelHandler: vi.fn(), updateProgress: vi.fn(),
    updateChunks: vi.fn(), updateEmbeddingProgress: vi.fn(), addError: vi.fn(), complete: vi.fn(),
}));
vi.mock('../src/shared/progress-tracker.js', () => ({ progressTracker: progress }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const { findEventBaseForkSource, forkEventBaseFromSource } = await import('../src/features/eventbase/eventbase-fork.js');
const { insertChunksWithVectors, removeCollectionLock } = await import('../src/features/collections/index.js');
const { deleteVectorItems, getSavedHashes } = await import('../src/features/vector-backend/index.js');
const { useChatCollection } = await import('../src/features/eventbase/eventbase-chat-collections.js');
const { markWindowExtracted, setVectorizationTip, writeEventBaseProgress } = await import('../src/features/eventbase/eventbase-store.js');
const { progressTracker } = await import('../src/shared/progress-tracker.js');
const { rememberChatRename } = await import('../src/shared/renamed-chat.js');

const SETTINGS = { vector_backend: 'qdrant' };
const BRANCH_FIRST = `vf_eventbase_qdrant_wren_keeper_${ids.branch}`;
const BRANCH_LATER = `${BRANCH_FIRST}_mh3k2x1a`;
const PARENT_FIRST = `vf_eventbase_qdrant_wren_keeper_${ids.parent}`;
const PARENT_LATER = `${PARENT_FIRST}_mh3k2x1b`;
const listed = collectionId => ({ registryKey: `qdrant:${collectionId}`, collectionId, backend: 'qdrant', isOwn: true });

beforeEach(() => {
    vi.clearAllMocks();
    host.openChat = { id: 'Harbor Night - branch', uuid: ids.branch };
    host.listing = [listed(BRANCH_FIRST), listed(BRANCH_LATER), listed(PARENT_LATER)];
    // The branch's own collections have read its 4 messages; the parent's later collection the 2 the branch shares.
    host.windows = {
        [`qdrant:${BRANCH_FIRST}`]: ['101,102', '103,104'],
        [`qdrant:${BRANCH_LATER}`]: ['101,102', '103,104'],
        [`qdrant:${PARENT_LATER}`]: ['101,102'],
    };
    host.lockedToBranch = [];
    host.lockedToParent = new Set([`qdrant:${PARENT_LATER}`]);
    host.chunks = {};
});

describe("a branch chat's fork source", () => {
    it("takes the parent's later collection in use there from the window records, never one of the branch's own", async () => {
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toMatchObject({
            source: { origin: 'window-record', collectionId: PARENT_LATER, registryKey: `qdrant:${PARENT_LATER}`, sharedPrefixLength: 2 },
            problem: null,
        });
    });

    it('takes the one in use in the parent chat over one sharing more messages that is not', async () => {
        host.listing.push(listed(PARENT_FIRST));
        host.windows[`qdrant:${PARENT_FIRST}`] = ['101,102', '103,104'];
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toMatchObject({ source: { collectionId: PARENT_LATER, sharedPrefixLength: 2 } });
    });

    it('reads none of the parent\'s collections while none is in use there, and says so', async () => {
        host.lockedToParent = new Set();
        const found = await findEventBaseForkSource(SETTINGS);
        expect(found.source).toBeNull();
        expect(found.problem).toBe('Collections of another chat hold the first 2 messages of this branch, but none is in use in its parent '
            + 'chat, so nothing is forked. Open the parent chat and choose one in Collection in use here, on the AutoSync page, '
            + 'then turn auto-sync on here again.');
    });

    it('finds nothing, and no problem, for a branch whose history no collection holds', async () => {
        host.windows = {};
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toEqual({ source: null, problem: null });
    });

    it("reads a collection locked to the branch when no window record shares a window, never the branch's own later one", async () => {
        host.windows = {};
        host.lockedToBranch = [`qdrant:${BRANCH_LATER}`, `qdrant:${PARENT_LATER}`];
        const events = [{ metadata: { source_message_hashes: [101, 102], source_window_end: 1 } }];
        host.chunks = { [BRANCH_LATER]: events, [PARENT_LATER]: events };
        await expect(findEventBaseForkSource(SETTINGS)).resolves.toMatchObject({
            source: { origin: 'locked-collection', collectionId: PARENT_LATER, registryKey: `qdrant:${PARENT_LATER}`, sharedPrefixLength: 2 },
            problem: null,
        });
    });
});

// A copy stopped halfway deletes only the events it wrote: it must never be another chat's, nor a collection's own.
describe('the chat a fork writes into', () => {
    const OTHER_CHAT = { id: 'Lantern Street', uuid: '7a1b3c5d-9e2f-4a6b-8c0d-2e4f6a8b0c1d' };
    const EVENTS = [{ hash: 1, text: 'They met.', vector: [1, 0], metadata: { source_message_hashes: [101, 102], source_window_end: 1 } }];

    beforeEach(() => { host.chunks = { [PARENT_LATER]: EVENTS }; });

    it('is the branch the parent was looked up for', async () => {
        const { source } = await findEventBaseForkSource(SETTINGS);
        await expect(forkEventBaseFromSource(SETTINGS, source)).resolves.toMatchObject({ registryKey: `qdrant:${BRANCH_FIRST}`, eventCount: 1 });
        expect(insertChunksWithVectors.mock.calls[0][0]).toBe(BRANCH_FIRST);
        expect(useChatCollection).toHaveBeenCalledWith(`qdrant:${BRANCH_FIRST}`, { chatId: 'Harbor Night - branch' });
    });

    it('drives its panel through the handle show returns, so a run that took the panel since keeps its own', async () => {
        const handle = {
            updateCurrentItem: vi.fn(), setCancelHandler: vi.fn(), clearCancelHandler: vi.fn(), updateProgress: vi.fn(),
            updateChunks: vi.fn(), updateEmbeddingProgress: vi.fn(), addError: vi.fn(), complete: vi.fn(),
        };
        progressTracker.show.mockReturnValueOnce(handle);
        const { source } = await findEventBaseForkSource(SETTINGS);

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
        ['the branch, its metadata not loaded yet', { id: 'Harbor Night - branch', uuid: OTHER_CHAT.uuid }],
    ])('is never %s, opened since: nothing is written, and nothing deleted', async (_, openChat) => {
        const { source } = await findEventBaseForkSource(SETTINGS);
        host.openChat = openChat;
        await expect(forkEventBaseFromSource(SETTINGS, source)).rejects.toThrow('Another chat was opened, so nothing was forked. Open Harbor Night - branch');
        expect(insertChunksWithVectors).not.toHaveBeenCalled();
        expect(deleteVectorItems).not.toHaveBeenCalled();
        expect(useChatCollection).not.toHaveBeenCalled();
        expect(removeCollectionLock).not.toHaveBeenCalled();
    });

    it('stays the branch when another chat is opened during the copy', async () => {
        const { source } = await findEventBaseForkSource(SETTINGS);
        insertChunksWithVectors.mockImplementationOnce(async () => { host.openChat = OTHER_CHAT; });
        await expect(forkEventBaseFromSource(SETTINGS, source)).resolves.toMatchObject({ registryKey: `qdrant:${BRANCH_FIRST}` });
        expect(useChatCollection).toHaveBeenCalledWith(`qdrant:${BRANCH_FIRST}`, { chatId: 'Harbor Night - branch' });
    });

    it('locks the branch under the name it was renamed to during the copy, and unlocks the parent there', async () => {
        host.lockedToBranch = [`qdrant:${PARENT_LATER}`];
        const { source } = await findEventBaseForkSource(SETTINGS);
        const renamed = 'Harbor Night - storm';
        insertChunksWithVectors.mockImplementationOnce(async () => {
            rememberChatRename('Harbor Night - branch', renamed);
            host.openChat = { id: renamed, uuid: ids.branch };
        });
        await expect(forkEventBaseFromSource(SETTINGS, source)).resolves.toMatchObject({ registryKey: `qdrant:${BRANCH_FIRST}` });
        expect(useChatCollection).toHaveBeenCalledWith(`qdrant:${BRANCH_FIRST}`, { chatId: renamed });
        expect(removeCollectionLock).toHaveBeenCalledWith(`qdrant:${PARENT_LATER}`, 'Harbor Night - branch');
        expect(removeCollectionLock).toHaveBeenCalledWith(`qdrant:${PARENT_LATER}`, renamed);
    });

    it('follows a rename followed during the copy even when another chat is open by the end', async () => {
        host.lockedToBranch = [`qdrant:${PARENT_LATER}`];
        const { source } = await findEventBaseForkSource(SETTINGS);
        insertChunksWithVectors.mockImplementationOnce(async () => {
            rememberChatRename('Harbor Night - branch', 'Harbor Night - bay');
            rememberChatRename('Harbor Night - bay', 'Harbor Night - cape');
            host.openChat = OTHER_CHAT;
        });
        await expect(forkEventBaseFromSource(SETTINGS, source)).resolves.toMatchObject({ registryKey: `qdrant:${BRANCH_FIRST}` });
        expect(useChatCollection).toHaveBeenCalledWith(`qdrant:${BRANCH_FIRST}`, { chatId: 'Harbor Night - cape' });
        expect(removeCollectionLock).toHaveBeenCalledWith(`qdrant:${PARENT_LATER}`, 'Harbor Night - cape');
    });

    it('is the branch under the name it was renamed to since the source was looked up', async () => {
        const { source } = await findEventBaseForkSource(SETTINGS);
        const renamed = 'Harbor Night - renamed';
        host.openChat = { id: renamed, uuid: ids.branch };
        await expect(forkEventBaseFromSource(SETTINGS, source)).resolves.toMatchObject({ registryKey: `qdrant:${BRANCH_FIRST}` });
        expect(useChatCollection).toHaveBeenCalledWith(`qdrant:${BRANCH_FIRST}`, { chatId: renamed });
    });

    it('marks the parent\'s windows read before the split, empty ones included, so the branch does not pay for them again', async () => {
        // The parent read four messages in two windows; only the first window gave an event. Its third window lies
        // after the split (the parent's own continuation) and must not be carried over.
        host.windows[`qdrant:${PARENT_LATER}`] = ['101,102', '103,104', '105,106'];
        host.chunks = { [PARENT_LATER]: EVENTS };
        const { source } = await findEventBaseForkSource(SETTINGS);
        expect(source.sharedPrefixLength).toBe(4);

        const result = await forkEventBaseFromSource(SETTINGS, source);

        expect(result).toMatchObject({ eventCount: 1, tip: 4 });
        expect(markWindowExtracted).toHaveBeenCalledWith([101, 102], `qdrant:${BRANCH_FIRST}`);
        expect(markWindowExtracted).toHaveBeenCalledWith(['103', '104'], `qdrant:${BRANCH_FIRST}`);
        expect(markWindowExtracted).not.toHaveBeenCalledWith(['105', '106'], expect.anything());
        expect(markWindowExtracted.mock.calls.every(([, registryKey]) => registryKey === `qdrant:${BRANCH_FIRST}`)).toBe(true);
        expect(setVectorizationTip).toHaveBeenCalledWith(`qdrant:${BRANCH_FIRST}`, 4);
    });

    it('forks a parent whose shared windows all came back empty: creates the branch collection, marks the read windows and tip, and copies nothing', async () => {
        // The parent read its four shared messages in two windows, both with no events.
        host.windows[`qdrant:${PARENT_LATER}`] = ['101,102', '103,104'];
        host.chunks = { [PARENT_LATER]: [] };
        host.lockedToBranch = [`qdrant:${PARENT_LATER}`];
        const { source } = await findEventBaseForkSource(SETTINGS);
        expect(source).toMatchObject({ collectionId: PARENT_LATER, sharedPrefixLength: 4 });

        const result = await forkEventBaseFromSource(SETTINGS, source);

        expect(result).toMatchObject({ registryKey: `qdrant:${BRANCH_FIRST}`, eventCount: 0, tip: 4 });
        expect(insertChunksWithVectors).not.toHaveBeenCalled();
        expect(deleteVectorItems).not.toHaveBeenCalled();
        expect(markWindowExtracted).toHaveBeenCalledWith(['101', '102'], `qdrant:${BRANCH_FIRST}`);
        expect(markWindowExtracted).toHaveBeenCalledWith(['103', '104'], `qdrant:${BRANCH_FIRST}`);
        expect(setVectorizationTip).toHaveBeenCalledWith(`qdrant:${BRANCH_FIRST}`, 4);
        expect(writeEventBaseProgress).toHaveBeenCalledWith(`qdrant:${BRANCH_FIRST}`, { hasNoEventsYet: true });
        expect(useChatCollection).toHaveBeenCalledWith(`qdrant:${BRANCH_FIRST}`, { chatId: 'Harbor Night - branch' });
        expect(removeCollectionLock).toHaveBeenCalledWith(`qdrant:${PARENT_LATER}`, 'Harbor Night - branch');
    });

    it('refuses before writing when the split has neither events nor read windows', async () => {
        host.windows[`qdrant:${PARENT_LATER}`] = [];
        const source = {
            origin: 'window-record', collectionId: PARENT_LATER, registryKey: `qdrant:${PARENT_LATER}`,
            sharedPrefixLength: 2, chatMessageCount: 4, chunks: [], branch: { chatId: 'Harbor Night - branch', chatUUID: ids.branch },
        };
        await expect(forkEventBaseFromSource(SETTINGS, source)).rejects.toThrow('has no events and no read windows before message 2, so nothing was forked');
        expect(insertChunksWithVectors).not.toHaveBeenCalled();
        expect(markWindowExtracted).not.toHaveBeenCalled();
        expect(useChatCollection).not.toHaveBeenCalled();
    });

    it('refuses to fork into a collection that already holds events, leaving them untouched', async () => {
        const { source } = await findEventBaseForkSource(SETTINGS);
        getSavedHashes.mockResolvedValueOnce([99, 100]);

        await expect(forkEventBaseFromSource(SETTINGS, source))
            .rejects.toThrow(/already holds 2 event\(s\), so nothing was forked: a fork only fills an empty collection/);
        expect(insertChunksWithVectors).not.toHaveBeenCalled();
        expect(deleteVectorItems).not.toHaveBeenCalled();
        expect(useChatCollection).not.toHaveBeenCalled();
    });

    it('forks nothing when it cannot tell whether the target holds events', async () => {
        const { source } = await findEventBaseForkSource(SETTINGS);
        getSavedHashes.mockRejectedValueOnce(new Error('Qdrant is down'));

        await expect(forkEventBaseFromSource(SETTINGS, source))
            .rejects.toThrow(/Could not check whether collection .* already holds events \(Qdrant is down\), so nothing was forked/);
        expect(insertChunksWithVectors).not.toHaveBeenCalled();
        expect(deleteVectorItems).not.toHaveBeenCalled();
    });

    it('removes only the hashes it wrote when the copy fails mid-way, not the host collection or another event', async () => {
        const { source } = await findEventBaseForkSource(SETTINGS);
        host.chunks[PARENT_LATER] = [
            { hash: 11, text: 'one', vector: [1, 0], metadata: { source_message_hashes: [101], source_window_end: 0 } },
            { hash: 12, text: 'two', vector: [0, 1], metadata: { source_message_hashes: [102], source_window_end: 1 } },
        ];
        insertChunksWithVectors.mockImplementationOnce(async (collectionId, chunks, settings, onProgress) => {
            onProgress?.(1, chunks.length);
            throw new Error('host went away');
        });

        await expect(forkEventBaseFromSource(SETTINGS, source)).rejects.toThrow('host went away');
        expect(deleteVectorItems).toHaveBeenCalledTimes(1);
        expect(deleteVectorItems).toHaveBeenCalledWith(BRANCH_FIRST, [11, 12], SETTINGS);
        expect(useChatCollection).not.toHaveBeenCalled();
    });

    it('deletes nothing when the fork succeeds', async () => {
        const { source } = await findEventBaseForkSource(SETTINGS);
        await expect(forkEventBaseFromSource(SETTINGS, source)).resolves.toMatchObject({ eventCount: 1 });
        expect(deleteVectorItems).not.toHaveBeenCalled();
    });
});
