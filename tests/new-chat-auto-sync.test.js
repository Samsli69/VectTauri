/**
 * Auto-sync for new chats (docs/superpowers/specs/2026-12-10-auto-sync-new-chats-design.md): a chat with no EventBase
 * collection and at most 4 story messages gets one, with auto-sync on, at the user's first message, while the setting
 * is on. Starting it reuses New collection's path, locks it in use, turns auto-sync on and reads from message 0.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    calls: [],
    startNewChatCollection: vi.fn(),
    log: { error: vi.fn(), warn: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), enabled: () => false },
}));

vi.mock('../src/sillytavern/log.js', () => ({ log: mocks.log }));
vi.mock('../src/features/collections/index.js', () => ({
    setCollectionAutoSync: vi.fn((key, on) => mocks.calls.push(['setCollectionAutoSync', key, on])),
    setCollectionMeta: vi.fn((key, parts) => mocks.calls.push(['setCollectionMeta', key, parts])),
}));
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', () => ({
    startNewChatCollection: mocks.startNewChatCollection,
    useChatCollection: vi.fn(key => mocks.useChatCollection(key)),
}));
vi.mock('../src/features/eventbase/eventbase-store.js', () => ({
    writeEventBaseProgress: vi.fn((key, parts) => mocks.calls.push(['writeEventBaseProgress', key, parts])),
}));
vi.mock('../src/features/eventbase/eventbase-workflow.js', () => ({ getAutoSyncWindowSize: vi.fn(() => 2) }));

const { startNewChatAutoSync } = await import('../src/features/eventbase/new-chat-auto-sync.js');
const { isNewChatForAutoSync } = await import('../src/features/eventbase/new-chat-auto-sync-core.js');

const ON = { eventbase_auto_sync_new_chats: true };
const NEW_CHAT = { settings: ON, isUserSend: true, ownCollectionCount: 0, messageCount: 2, isBranch: false };

beforeEach(() => {
    vi.clearAllMocks();
    mocks.calls.length = 0;
    globalThis.toastr = { info: vi.fn(), warning: vi.fn() };
    globalThis.document = { dispatchEvent: vi.fn(event => mocks.calls.push(['dispatchEvent', event.type])) };
    mocks.useChatCollection = key => mocks.calls.push(['useChatCollection', key]);
});

describe('a new chat for auto-sync', () => {
    it('is one with the setting on, the user sending, no collection and at most 4 messages', () => {
        expect(isNewChatForAutoSync(NEW_CHAT)).toBe(true);
        expect(isNewChatForAutoSync({ ...NEW_CHAT, messageCount: 4 })).toBe(true);
        expect(isNewChatForAutoSync({ ...NEW_CHAT, messageCount: 0 })).toBe(true);
    });

    it('is not one in a branch or a checkpoint, however short', () => {
        expect(isNewChatForAutoSync({ ...NEW_CHAT, isBranch: true })).toBe(false);
    });

    it('is not one with 5 messages', () => {
        expect(isNewChatForAutoSync({ ...NEW_CHAT, messageCount: 5 })).toBe(false);
    });

    it('is not one with the setting off or unset', () => {
        expect(isNewChatForAutoSync({ ...NEW_CHAT, settings: { eventbase_auto_sync_new_chats: false } })).toBe(false);
        expect(isNewChatForAutoSync({ ...NEW_CHAT, settings: {} })).toBe(false);
    });

    it('is not one when a reply or a swipe, not the user, set the sync off', () => {
        expect(isNewChatForAutoSync({ ...NEW_CHAT, isUserSend: false })).toBe(false);
    });

    it('is not one when the chat has a collection, even on another backend', () => {
        expect(isNewChatForAutoSync({ ...NEW_CHAT, ownCollectionCount: 1 })).toBe(false);
    });
});

describe('starting auto-sync in a new chat', () => {
    it('makes the collection, uses it, turns auto-sync on and reads from message 0, then says so', () => {
        mocks.startNewChatCollection.mockReturnValue({ registryKey: 'qdrant:vf_eventbase_new', collectionId: 'vf_eventbase_new', name: 'Mira' });

        expect(startNewChatAutoSync(ON)).toBe('qdrant:vf_eventbase_new');

        expect(mocks.startNewChatCollection).toHaveBeenCalledWith(ON, { windowSize: 2, isFirst: true });
        expect(mocks.calls).toEqual([
            ['setCollectionMeta', 'qdrant:vf_eventbase_new', { madeForNewChat: true }],
            ['useChatCollection', 'qdrant:vf_eventbase_new'],
            ['setCollectionAutoSync', 'qdrant:vf_eventbase_new', true],
            ['writeEventBaseProgress', 'qdrant:vf_eventbase_new', { autoSyncStartMarker: 0 }],
            // Once all is set, so the AutoSync page's switch shows it on.
            ['dispatchEvent', 'vectfox:collections-updated'],
        ]);
        expect(globalThis.toastr.info).toHaveBeenCalledWith('Auto-sync is on for this chat.', 'VectFox');
    });

    it('gives null and tells the user why, in a yellow toast and the log, when the collection cannot be made', () => {
        mocks.startNewChatCollection.mockImplementation(() => { throw new Error('No chat is open.'); });

        expect(startNewChatAutoSync(ON)).toBeNull();

        expect(mocks.calls).toEqual([]);
        expect(mocks.log.warn).toHaveBeenCalled();
        expect(globalThis.toastr.warning).toHaveBeenCalledWith(expect.stringContaining('No chat is open.'), 'VectFox — Auto-sync new chats');
        expect(globalThis.toastr.info).not.toHaveBeenCalled();
    });

    it('gives null and says nothing when a step after making it fails', () => {
        mocks.startNewChatCollection.mockReturnValue({ registryKey: 'qdrant:vf_eventbase_new', collectionId: 'vf_eventbase_new', name: 'Mira' });
        mocks.useChatCollection = () => { throw new Error('settings not loaded'); };

        expect(startNewChatAutoSync(ON)).toBeNull();

        expect(mocks.log.warn).toHaveBeenCalled();
        expect(globalThis.toastr.info).not.toHaveBeenCalled();
    });
});
