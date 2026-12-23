/**
 * Auto-sync writes only the chat's collection in use (runAutoSync, src/features/eventbase/eventbase-chat-sync.js;
 * §2.2 and D18 of InternalProject/Vectfox/plans/executed/vectfox-multi-collection-per-chat.md): it asks the one route
 * (collectionInUse) and writes the collection it gives, while that one's auto-sync is on. With none in use it writes
 * nothing, and while one of the chat's collections has auto-sync on, it says so in red for each message; a model the
 * provider no longer knows turns auto-sync off for the collection in use alone. It runs one run at a time, an auto-sync
 * asked for meanwhile joining the run going on; before a reply (runAutoSyncBeforeReply) it waits for the run going on,
 * then runs with no popup, at most the Retrieval timeout, a failure logged and the reply going on.
 *
 * The module's SillyTavern wrappers and its EventBase and backend imports are stubbed; the route is a stub that gives
 * what each test sets.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    chat: [],
    inUse: null,
    runEventBaseIngestion: vi.fn(async () => ({ eventsExtracted: 0, windowsProcessed: 0, windowsSkipped: 0 })),
    showNoCollectionInUse: vi.fn(),
    pauseCollectionAutoSync: vi.fn(),
    notifyInvalidModel: vi.fn(),
    ownCollections: [],
    branchParent: null,
    startNewChatAutoSync: vi.fn(() => null),
    removeEventsOfDeletedMessages: vi.fn(async () => 0),
    log: { error: vi.fn(), warn: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), enabled: () => false },
}));

vi.mock('../src/sillytavern/chat.js', () => ({ getContext: vi.fn(() => ({ chat: mocks.chat })), getCurrentChatId: vi.fn(() => 'chat-1') }));
vi.mock('../src/sillytavern/generation.js', () => ({ is_send_press: false }));
vi.mock('../src/sillytavern/log.js', () => ({ log: mocks.log }));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: { vecttauri: {} } }));
vi.mock('../src/shared/collection-ids.js', () => ({ getChatUUID: vi.fn(() => 'uuid-1') }));
vi.mock('../src/shared/model-config-notifier.js', () => ({
    isInvalidModelConfigError: error => error?.code === 'invalid_model_config',
    notifyInvalidModel: mocks.notifyInvalidModel,
}));
vi.mock('../src/shared/progress-tracker.js', () => ({ progressTracker: { complete: vi.fn() } }));
vi.mock('../src/features/vector-backend/index.js', () => ({ clearCollectionMetadataCache: vi.fn(), isBackendAvailable: vi.fn(async () => true), probeBackendHealth: vi.fn(async () => true) }));
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', () => ({
    collectionInUse: vi.fn(() => mocks.inUse),
    branchParentChatId: vi.fn(() => mocks.branchParent),
    showNoCollectionInUse: mocks.showNoCollectionInUse,
}));
vi.mock('../src/features/eventbase/eventbase-store.js', () => ({
    pauseCollectionAutoSync: mocks.pauseCollectionAutoSync,
    findEventBaseCollectionsForChat: vi.fn(() => mocks.ownCollections),
    removeEventsOfDeletedMessages: mocks.removeEventsOfDeletedMessages,
}));
vi.mock('../src/features/eventbase/new-chat-auto-sync.js', () => ({ startNewChatAutoSync: mocks.startNewChatAutoSync }));
vi.mock('../src/features/eventbase/eventbase-workflow.js', () => ({
    EVENT_WINDOWS_UNREAD: 'event_windows_unread', runEventBaseIngestion: mocks.runEventBaseIngestion, countUnfinishedWindows: vi.fn(() => 0), getAutoSyncWindowSize: vi.fn(() => 2), notifyUnfinishedWindows: vi.fn(),
    SLOW_EXTRACTION_ADVICE: 'Pick a faster EventBase model, or raise Retrieval timeout (Advanced view), on the Core page.',
}));

const { noteChatCreated, resetNewChatStart, newChatStartStatus, noteUserMessageSent, noteMessagesDeleted, purgeDeletedTailEventsBeforeReply, runAutoSync, runAutoSyncBeforeReply } = await import('../src/features/eventbase/eventbase-chat-sync.js');
const { collectionInUse } = await import('../src/features/eventbase/eventbase-chat-collections.js');
const { getChatUUID } = await import('../src/shared/collection-ids.js');
const { isBackendAvailable, probeBackendHealth } = await import('../src/features/vector-backend/index.js');

const SETTINGS = { enabled: true, vector_backend: 'qdrant' };
const collection = (registryKey, isAutoSyncOn) => ({ registryKey, collectionId: registryKey.slice(7), isAutoSyncOn, isLockedHere: false, isPaused: false });
const FIRST = collection('qdrant:vf_eventbase_first', true);
const LATER = collection('qdrant:vf_eventbase_later', false);

beforeEach(() => {
    vi.clearAllMocks();
    mocks.removeEventsOfDeletedMessages.mockReset();
    mocks.removeEventsOfDeletedMessages.mockImplementation(async () => 0);
    mocks.ownCollections = [];
    mocks.startNewChatAutoSync.mockImplementation(() => null);
    mocks.chat.splice(0, mocks.chat.length, { mes: 'The gate is shut.' }, { mes: 'Open it.' });
    globalThis.toastr = { warning: vi.fn() };
});

describe('the messages auto-sync reads', () => {
    it('are the open chat in story order: those with text, a summary a message source answers for as its messages', async () => {
        const { setMessageSource } = await import('../src/shared/chat-messages.js');
        const inUse = { ...FIRST, isLockedHere: true };
        mocks.inUse = { collection: inUse, reason: null, collections: [inUse], lockedElsewhere: [] };
        const kept = [{ mes: 'The gate is shut.' }, { mes: 'Open it.' }];
        mocks.chat.splice(0, mocks.chat.length, { mes: 'They argued at the gate.', stands: kept }, { mes: '' }, { mes: 'It opens.' });
        setMessageSource(message => (message.stands ? { owner: 'Gate Summaries', originals: message.stands } : null));
        try {
            await runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
        } finally {
            setMessageSource(null);
        }
        expect(mocks.runEventBaseIngestion.mock.calls[0][0].messages).toEqual([...kept, { mes: 'It opens.' }]);
    });
});

describe('messages deleted at the end of the chat', () => {
    it('purges against the chat as it was at the deletion, even once the resend has regrown it past the old end', async () => {
        const inUse = { collection: FIRST, reason: null, collections: [FIRST], lockedElsewhere: [] };
        mocks.inUse = inUse;
        mocks.chat.splice(0, mocks.chat.length,
            { mes: 'one' }, { mes: 'two' }, { mes: 'three' }, { mes: 'four' }, { mes: 'old five' }, { mes: 'old six' });
        let endPurge;
        mocks.removeEventsOfDeletedMessages.mockImplementationOnce(() => new Promise((resolve) => {
            endPurge = resolve;
        }));

        // The deletion: the chat ends at "four". The purge starts against that snapshot and stays in flight...
        mocks.chat.splice(4);
        noteMessagesDeleted(SETTINGS);
        // ...while the user resends and the chat regrows past its old end with a different route.
        mocks.chat.push({ mes: 'new five' }, { mes: 'new six' }, { mes: 'new seven' });
        const beforeReply = purgeDeletedTailEventsBeforeReply(SETTINGS, inUse);
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(mocks.removeEventsOfDeletedMessages).toHaveBeenCalledTimes(1);
        const [, snapshot] = mocks.removeEventsOfDeletedMessages.mock.calls[0];
        expect(snapshot.map(message => message.mes)).toEqual(['one', 'two', 'three', 'four']);

        endPurge(2);
        await beforeReply;
    });

    it('purges on a deletion even while auto-sync is off for the collection, and not when no collection is in use', async () => {
        mocks.inUse = { collection: LATER, reason: null, collections: [LATER], lockedElsewhere: [] };
        await noteMessagesDeleted(SETTINGS);
        expect(mocks.removeEventsOfDeletedMessages).toHaveBeenCalledWith(LATER.registryKey, expect.any(Array), SETTINGS, { chatUUID: 'uuid-1' });

        mocks.inUse = { collection: null, reason: 'none-locked', collections: [], lockedElsewhere: [] };
        mocks.removeEventsOfDeletedMessages.mockClear();
        await purgeDeletedTailEventsBeforeReply(SETTINGS, mocks.inUse);
        expect(mocks.removeEventsOfDeletedMessages).not.toHaveBeenCalled();
    });

    it('before a reply with no deletion noted, purges against the open chat when a collection is in use', async () => {
        mocks.inUse = { collection: FIRST, reason: null, collections: [FIRST], lockedElsewhere: [] };
        await purgeDeletedTailEventsBeforeReply(SETTINGS, mocks.inUse);
        expect(mocks.removeEventsOfDeletedMessages).toHaveBeenCalledWith(FIRST.registryKey,
            [{ mes: 'The gate is shut.' }, { mes: 'Open it.' }], SETTINGS, { chatUUID: 'uuid-1' });
    });

    it('keeps the deletion-time snapshot even when the host rewrites its messages while the purge waits', async () => {
        const inUse = { collection: FIRST, reason: null, collections: [FIRST], lockedElsewhere: [] };
        mocks.inUse = inUse;
        mocks.chat.splice(0, mocks.chat.length, { mes: 'one' }, { mes: 'two' }, { mes: 'three' });
        let endPurge;
        mocks.removeEventsOfDeletedMessages.mockImplementationOnce(() => new Promise((resolve) => {
            endPurge = resolve;
        }));
        const purge = noteMessagesDeleted(SETTINGS);
        // An edit, swipe or host cleanup changes the message objects in place after the deletion was taken.
        mocks.chat[0].mes = 'one, rewritten by another extension';
        mocks.chat.push({ mes: 'new after deletion' });
        const snapshot = mocks.removeEventsOfDeletedMessages.mock.calls[0][1];
        expect(snapshot.map(message => message.mes)).toEqual(['one', 'two', 'three']);
        expect(snapshot[0].mes).toBe('one');
        endPurge(0);
        await purge;
    });

    it('bounds the wait before a reply and lets the purge finish in the background', async () => {
        const inUse = { collection: FIRST, reason: null, collections: [FIRST], lockedElsewhere: [] };
        mocks.inUse = inUse;
        let endPurge;
        mocks.removeEventsOfDeletedMessages.mockImplementationOnce(() => new Promise((resolve) => {
            endPurge = resolve;
        }));
        const purge = noteMessagesDeleted(SETTINGS);
        const started = Date.now();
        await purgeDeletedTailEventsBeforeReply(SETTINGS, inUse, 25);
        expect(Date.now() - started).toBeLessThan(1000);
        // The purge was still in flight when the reply went on; it finishes in the background.
        expect(mocks.log.warn).toHaveBeenCalledWith(expect.stringContaining('still runs after the Reply timeout'));
        endPurge(0);
        await purge;
    });

    it('keeps another collection\'s snapshot while one purge waits, and neither waits on a run that waits for the purge', async () => {
        const inUse = { ...FIRST, isAutoSyncOn: true };
        mocks.inUse = { collection: inUse, reason: null, collections: [inUse], lockedElsewhere: [] };
        let endFirst;
        mocks.removeEventsOfDeletedMessages.mockImplementationOnce(() => new Promise((resolve) => {
            endFirst = resolve;
        }));
        const purge = noteMessagesDeleted(SETTINGS);
        const running = runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
        // A second deletion while the first purge runs and the run waits for it: the second snapshot must not await
        // the run (it would deadlock), and must not be lost either.
        mocks.chat.push({ mes: 'three' });
        noteMessagesDeleted(SETTINGS);
        endFirst(0);
        await purge;
        await running;
        expect(mocks.removeEventsOfDeletedMessages).toHaveBeenCalledTimes(2);
        expect(mocks.runEventBaseIngestion).toHaveBeenCalledTimes(1);
    });

    it('keeps a second collection\'s deletion while a purge for another collection is running', async () => {
        mocks.inUse = { collection: FIRST, reason: null, collections: [FIRST], lockedElsewhere: [] };
        let endFirst;
        mocks.removeEventsOfDeletedMessages.mockImplementationOnce(() => new Promise((resolve) => {
            endFirst = resolve;
        }));
        const purge = noteMessagesDeleted(SETTINGS);
        mocks.inUse = { collection: LATER, reason: null, collections: [LATER], lockedElsewhere: [] };
        noteMessagesDeleted(SETTINGS);
        endFirst(0);
        await purge;
        expect(mocks.removeEventsOfDeletedMessages.mock.calls.map(call => call[0])).toEqual([FIRST.registryKey, LATER.registryKey]);
    });
});

describe('auto-sync and the collection in use', () => {
    it('does not send a second request during recovery and resumes after a failure', async () => {
        const { runEventBaseOnOpenChat } = await import('../src/features/eventbase/eventbase-chat-sync.js');
        mocks.inUse = { collection: FIRST, collections: [FIRST], lockedElsewhere: [] };
        mocks.runEventBaseIngestion.mockImplementationOnce(async () => {
            await runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
            throw new Error('Recovery failed');
        });
        const recovery = { chatId: 'chat-1', chatUUID: 'uuid-1', registryKey: FIRST.registryKey };
        await expect(runEventBaseOnOpenChat(SETTINGS, null, { recovery })).rejects.toThrow('Recovery failed');
        expect(mocks.runEventBaseIngestion).toHaveBeenCalledTimes(1);
        await runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
        expect(mocks.runEventBaseIngestion).toHaveBeenCalledTimes(2);
    });

    it('asks the one route for the open chat, and writes the collection it gives while that one has auto-sync on', async () => {
        const inUse = { ...LATER, isAutoSyncOn: true, isLockedHere: true };
        mocks.inUse = { collection: inUse, reason: null, collections: [FIRST, inUse], lockedElsewhere: [] };
        await runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
        expect(collectionInUse).toHaveBeenCalledWith(SETTINGS, { chatUUID: 'uuid-1', chatId: 'chat-1' });
        expect(mocks.runEventBaseIngestion).toHaveBeenCalledWith(expect.objectContaining({ collectionIdOverride: 'vf_eventbase_later', isAutoSync: true }));
        expect(mocks.showNoCollectionInUse).not.toHaveBeenCalled();
    });

    it("writes nothing while the collection in use has auto-sync off, a flag on another of the chat's collections counting for nothing", async () => {
        const inUse = { ...LATER, isLockedHere: true };
        mocks.inUse = { collection: inUse, reason: null, collections: [FIRST, inUse], lockedElsewhere: [] };
        await runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
        expect(mocks.runEventBaseIngestion).not.toHaveBeenCalled();
        expect(mocks.showNoCollectionInUse).not.toHaveBeenCalled();
    });

    it('writes nothing with none in use, and says so in red for the message while one of the chat\'s collections has auto-sync on', async () => {
        mocks.inUse = { collection: null, reason: 'none-in-use', collections: [FIRST, LATER], lockedElsewhere: [] };
        await runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
        expect(mocks.runEventBaseIngestion).not.toHaveBeenCalled();
        expect(mocks.showNoCollectionInUse).toHaveBeenCalledWith(mocks.inUse, 'auto-sync wrote nothing for this message');
    });

    it('says so too for one with auto-sync on that is locked here on the other backend', async () => {
        mocks.inUse = { collection: null, reason: 'other-backend', collections: [], lockedElsewhere: [collection('vectra:vf_eventbase_first', true)] };
        await runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
        expect(mocks.showNoCollectionInUse).toHaveBeenCalledTimes(1);
    });

    it('says nothing with none in use while none of the chat\'s collections has auto-sync on, nor for a chat with none', async () => {
        mocks.inUse = { collection: null, reason: 'none-in-use', collections: [LATER], lockedElsewhere: [] };
        await runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
        mocks.inUse = { collection: null, reason: 'no-collection', collections: [], lockedElsewhere: [] };
        await runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
        expect(mocks.showNoCollectionInUse).not.toHaveBeenCalled();
        expect(mocks.runEventBaseIngestion).not.toHaveBeenCalled();
    });

    it('turns auto-sync off for the collection in use alone when the provider no longer knows the model', async () => {
        const inUse = { ...LATER, isAutoSyncOn: true, isLockedHere: true };
        mocks.inUse = { collection: inUse, reason: null, collections: [FIRST, inUse], lockedElsewhere: [] };
        mocks.runEventBaseIngestion.mockRejectedValueOnce(Object.assign(new Error('model not found'), { code: 'invalid_model_config' }));
        await runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
        expect(mocks.notifyInvalidModel).toHaveBeenCalledWith('model not found');
        expect(mocks.pauseCollectionAutoSync).toHaveBeenCalledTimes(1);
        expect(mocks.pauseCollectionAutoSync).toHaveBeenCalledWith('qdrant:vf_eventbase_later');
        expect(newChatStartStatus(LATER.registryKey)).toContain('model configuration');
        expect(newChatStartStatus(FIRST.registryKey)).toBeNull();
    });

    it('turns auto-sync off the same way when the provider refuses the API key', async () => {
        const inUse = { ...LATER, isAutoSyncOn: true, isLockedHere: true };
        mocks.inUse = { collection: inUse, reason: null, collections: [FIRST, inUse], lockedElsewhere: [] };
        const refusal = Object.assign(new Error('EventBase: OpenRouter authentication failed (401). Check your API key.'), { code: 'invalid_api_key' });
        mocks.runEventBaseIngestion.mockRejectedValueOnce(refusal);
        await expect(runAutoSync(SETTINGS, 'MESSAGE_RECEIVED')).resolves.toBeUndefined();
        expect(mocks.notifyInvalidModel).toHaveBeenCalledWith(refusal.message);
        expect(mocks.pauseCollectionAutoSync).toHaveBeenCalledTimes(1);
        expect(mocks.pauseCollectionAutoSync).toHaveBeenCalledWith('qdrant:vf_eventbase_later');
        expect(newChatStartStatus(LATER.registryKey)).toContain('API key');
        expect(newChatStartStatus(FIRST.registryKey)).toBeNull();
    });

    it('pauses on an auth failure told only by the failure\'s words, as an embedding insert can raise one', async () => {
        const inUse = { ...LATER, isAutoSyncOn: true, isLockedHere: true };
        mocks.inUse = { collection: inUse, reason: null, collections: [FIRST, inUse], lockedElsewhere: [] };
        const failure = new Error('[Qdrant] Failed to insert 4 vectors into c: 502 Bad Gateway - {"error":"OpenRouter: 401 Unauthorized (the server refused the API key)"}');
        mocks.runEventBaseIngestion.mockRejectedValueOnce(failure);
        await expect(runAutoSync(SETTINGS, 'MESSAGE_RECEIVED')).resolves.toBeUndefined();
        expect(mocks.pauseCollectionAutoSync).toHaveBeenCalledWith('qdrant:vf_eventbase_later');
        expect(newChatStartStatus(LATER.registryKey)).toContain('API key');
    });

    it('turns auto-sync off the same way when the model spending limit is reached', async () => {
        const inUse = { ...LATER, isAutoSyncOn: true, isLockedHere: true };
        mocks.inUse = { collection: inUse, reason: null, collections: [FIRST, inUse], lockedElsewhere: [] };
        const spent = Object.assign(new Error('Model spending limit: daily budget insufficient. No call sent.'), { code: 'spending_limit' });
        mocks.runEventBaseIngestion.mockRejectedValueOnce(spent);
        await expect(runAutoSync(SETTINGS, 'MESSAGE_RECEIVED')).resolves.toBeUndefined();
        expect(mocks.notifyInvalidModel).toHaveBeenCalledWith(spent.message);
        expect(mocks.pauseCollectionAutoSync).toHaveBeenCalledWith('qdrant:vf_eventbase_later');
        expect(newChatStartStatus(LATER.registryKey)).toContain('spending limit');
    });

    // src/index.js runs auto-sync fire-and-forget: an unreachable endpoint must not reject into nothing, and the LLM
    // call circuit breaker bounds the calls the next turns make.
    it('catches a connection failure without pausing the collection or leaving an unhandled rejection', async () => {
        const inUse = { ...LATER, isAutoSyncOn: true, isLockedHere: true };
        mocks.inUse = { collection: inUse, reason: null, collections: [FIRST, inUse], lockedElsewhere: [] };
        // The URL names a key word: the connection failure is still the breaker's to bound, never an auth pause.
        mocks.runEventBaseIngestion.mockRejectedValueOnce(Object.assign(new Error("EventBase: couldn't reach https://api.apikey.example/v1"), { code: 'connection_failed' }));
        await expect(runAutoSync(SETTINGS, 'MESSAGE_RECEIVED')).resolves.toBeUndefined();
        expect(mocks.pauseCollectionAutoSync).not.toHaveBeenCalled();
        expect(mocks.notifyInvalidModel).not.toHaveBeenCalled();
        expect(mocks.log.warn).toHaveBeenCalledWith(expect.stringContaining('The EventBase connection failed'));
    });
});

// Before the runs-at-a-time tests: one of them leaves its auto-sync going on, which a later run would join.
describe('auto-sync in a new chat', () => {
    afterEach(() => {
        resetNewChatStart();
        vi.useRealTimers();
    });
    const NEW_SETTINGS = { ...SETTINGS, eventbase_auto_sync_new_chats: true };
    const NONE = { collection: null, reason: 'no-collection', collections: [], lockedElsewhere: [] };
    const MADE = collection('qdrant:vf_eventbase_made', true);

    it("makes the chat's collection at the user's message and reads into it", async () => {
        mocks.inUse = NONE;
        noteUserMessageSent();
        // Made and locked here, the route gives it in use.
        mocks.startNewChatAutoSync.mockImplementation(() => {
            mocks.inUse = { collection: { ...MADE, isLockedHere: true }, reason: null, collections: [MADE], lockedElsewhere: [] };
            return MADE.registryKey;
        });
        await runAutoSync(NEW_SETTINGS, 'MESSAGE_SENT');
        expect(mocks.startNewChatAutoSync).toHaveBeenCalledWith(NEW_SETTINGS);
        expect(mocks.runEventBaseIngestion).toHaveBeenCalledWith(expect.objectContaining({ collectionIdOverride: 'vf_eventbase_made' }));
    });

    // A branch's first read is a question with Cancel first, and turning auto-sync on there offers the fork.
    it('makes none in a branch or a checkpoint, which keeps its own first-read question', async () => {
        mocks.inUse = NONE;
        mocks.branchParent = 'Parent chat';
        try {
            noteUserMessageSent();
            await runAutoSync(NEW_SETTINGS, 'MESSAGE_SENT');
            expect(mocks.startNewChatAutoSync).not.toHaveBeenCalled();
            expect(mocks.runEventBaseIngestion).not.toHaveBeenCalled();
        } finally {
            mocks.branchParent = null;
        }
    });

    it('makes none with the setting off', async () => {
        mocks.inUse = NONE;
        noteUserMessageSent();
        await runAutoSync(SETTINGS, 'MESSAGE_SENT');
        expect(mocks.startNewChatAutoSync).not.toHaveBeenCalled();
        expect(mocks.runEventBaseIngestion).not.toHaveBeenCalled();
    });

    it("makes it when the user sent, though the reply's event came inside the same wait and the run names it", async () => {
        mocks.inUse = NONE;
        noteUserMessageSent();
        await runAutoSync(NEW_SETTINGS, 'MESSAGE_RECEIVED');
        expect(mocks.startNewChatAutoSync).toHaveBeenCalledTimes(1);
    });

    it('makes none before a reply the user sent no message for (a swipe, regenerate, continue or impersonate)', async () => {
        mocks.inUse = NONE;
        await runAutoSyncBeforeReply(NEW_SETTINGS, 60000);
        expect(mocks.startNewChatAutoSync).not.toHaveBeenCalled();
    });

    it("makes it before a reply to the user's message", async () => {
        mocks.inUse = NONE;
        noteUserMessageSent();
        await runAutoSyncBeforeReply(NEW_SETTINGS, 60000);
        expect(mocks.startNewChatAutoSync).toHaveBeenCalledTimes(1);
    });

    it('asks once for one message sent: a later run with no new message makes none', async () => {
        mocks.inUse = NONE;
        noteUserMessageSent();
        await runAutoSync(NEW_SETTINGS, 'MESSAGE_SENT');
        await runAutoSync(NEW_SETTINGS, 'MESSAGE_SWIPED');
        expect(mocks.startNewChatAutoSync).toHaveBeenCalledTimes(1);
    });

    it('makes none while the vector backend does not answer, and says so', async () => {
        mocks.inUse = NONE;
        noteUserMessageSent();
        isBackendAvailable.mockResolvedValueOnce(false);
        await runAutoSync(NEW_SETTINGS, 'MESSAGE_SENT');
        expect(isBackendAvailable).toHaveBeenCalledWith('qdrant', NEW_SETTINGS);
        expect(mocks.startNewChatAutoSync).not.toHaveBeenCalled();
        expect(globalThis.toastr.warning).toHaveBeenCalledWith(expect.stringContaining('not reachable'), 'VectFox — Auto-sync new chats');
    });

    it('makes none for a reply or a swipe', async () => {
        mocks.inUse = NONE;
        await runAutoSync(NEW_SETTINGS, 'MESSAGE_RECEIVED');
        await runAutoSync(NEW_SETTINGS, 'MESSAGE_SWIPED');
        expect(mocks.startNewChatAutoSync).not.toHaveBeenCalled();
    });

    it('makes none when the chat has a collection on another backend', async () => {
        mocks.inUse = NONE;
        noteUserMessageSent();
        mocks.ownCollections = [{ registryKey: 'vectra:vf_eventbase_first' }];
        await runAutoSync(NEW_SETTINGS, 'MESSAGE_SENT');
        expect(mocks.startNewChatAutoSync).not.toHaveBeenCalled();
    });

    it('cancels the timer on leaving a chat or disabling the switch', async () => {
        vi.useFakeTimers();
        mocks.inUse = NONE;
        isBackendAvailable.mockResolvedValueOnce(false);
        noteUserMessageSent();
        await runAutoSync(NEW_SETTINGS, 'MESSAGE_SENT');
        resetNewChatStart();
        await vi.runAllTimersAsync();
        expect(probeBackendHealth).not.toHaveBeenCalled();
        expect(mocks.startNewChatAutoSync).not.toHaveBeenCalled();
    });

    it('makes none in an older chat even if a different chat was just created', async () => {
        noteChatCreated('other.jsonl');
        mocks.inUse = NONE;
        mocks.chat.splice(0, mocks.chat.length, ...['a', 'b', 'c', 'd', 'e'].map(mes => ({ mes })));
        noteUserMessageSent();
        await runAutoSync(NEW_SETTINGS, 'MESSAGE_SENT');
        expect(mocks.startNewChatAutoSync).not.toHaveBeenCalled();
    });

    it('rechecks the backend without a second send, even after the first four messages', async () => {
        vi.useFakeTimers();
        mocks.inUse = NONE;
        isBackendAvailable.mockResolvedValueOnce(false);
        noteUserMessageSent();
        mocks.chat.push({ mes: '3' }, { mes: '4' }, { mes: '5' });
        await runAutoSync(NEW_SETTINGS, 'MESSAGE_RECEIVED');
        expect(newChatStartStatus()).toContain('Retrying');
        mocks.startNewChatAutoSync.mockImplementation(() => {
            mocks.inUse = { collection: MADE, collections: [MADE], lockedElsewhere: [] };
            return MADE.registryKey;
        });
        await vi.advanceTimersByTimeAsync(5000);
        expect(probeBackendHealth).toHaveBeenCalledOnce();
        expect(mocks.startNewChatAutoSync).toHaveBeenCalledOnce();
        expect(mocks.runEventBaseIngestion.mock.calls[0][0].messages).toHaveLength(5);
        expect(newChatStartStatus()).toBeNull();
    });

    it('accepts a host-identified new chat even with a long greeting', async () => {
        mocks.inUse = NONE;
        mocks.chat.push({ mes: '3' }, { mes: '4' }, { mes: '5' });
        noteChatCreated('chat-1.jsonl');
        noteUserMessageSent();
        await runAutoSync(NEW_SETTINGS, 'MESSAGE_SENT');
        expect(mocks.startNewChatAutoSync).toHaveBeenCalledOnce();
    });

    it('queues the first send while a previous collection is finishing', async () => {
        let finish;
        mocks.inUse = { collection: FIRST, collections: [FIRST], lockedElsewhere: [] };
        mocks.runEventBaseIngestion.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        const previous = runAutoSync(NEW_SETTINGS, 'MESSAGE_RECEIVED');
        await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
        mocks.inUse = NONE;
        noteUserMessageSent();
        const queued = runAutoSync(NEW_SETTINGS, 'MESSAGE_SENT');
        expect(mocks.startNewChatAutoSync).not.toHaveBeenCalled();
        finish({ eventsExtracted: 0, windowsProcessed: 0 });
        await Promise.all([previous, queued]);
        expect(mocks.startNewChatAutoSync).toHaveBeenCalledOnce();
    });

    it('stops after four background probes and resumes on a new send', async () => {
        vi.useFakeTimers();
        mocks.inUse = NONE;
        isBackendAvailable.mockRejectedValueOnce(new Error('offline'));
        probeBackendHealth.mockResolvedValue(false);
        noteUserMessageSent();
        await runAutoSync(NEW_SETTINGS, 'MESSAGE_SENT');
        await vi.runAllTimersAsync();
        expect(probeBackendHealth).toHaveBeenCalledTimes(4);
        expect(globalThis.toastr.warning).toHaveBeenCalledOnce();
        expect(newChatStartStatus()).toContain('next message');
        probeBackendHealth.mockResolvedValue(true);
        noteUserMessageSent();
        await runAutoSync(NEW_SETTINGS, 'MESSAGE_SENT');
        expect(mocks.startNewChatAutoSync).toHaveBeenCalledOnce();
    });

    it.each(['chat', 'off', 'collection', 'branch'])('does not start after a change during the probe: %s', async which => {
        const settings = { ...NEW_SETTINGS };
        mocks.inUse = NONE;
        noteUserMessageSent();
        isBackendAvailable.mockImplementationOnce(async () => {
            if (which === 'chat') getChatUUID.mockReturnValue('different');
            if (which === 'off') settings.eventbase_auto_sync_new_chats = false;
            if (which === 'collection') mocks.inUse = { collection: LATER, collections: [LATER], lockedElsewhere: [] };
            if (which === 'branch') mocks.branchParent = 'Parent';
            return true;
        });
        try {
            await runAutoSync(settings, 'MESSAGE_SENT');
            expect(mocks.startNewChatAutoSync).not.toHaveBeenCalled();
            expect(mocks.runEventBaseIngestion).not.toHaveBeenCalled();
        } finally {
            getChatUUID.mockReturnValue('uuid-1');
            mocks.branchParent = null;
        }
    });

    it('reads nothing when the collection could not be made', async () => {
        mocks.inUse = NONE;
        noteUserMessageSent();
        await runAutoSync(NEW_SETTINGS, 'MESSAGE_SENT');
        expect(mocks.startNewChatAutoSync).toHaveBeenCalled();
        expect(mocks.runEventBaseIngestion).not.toHaveBeenCalled();
    });
});

describe('one auto-sync run at a time', () => {
    const inUse = { ...FIRST, isLockedHere: true };
    /** Holds runEventBaseIngestion until the test ends it, and counts its runs. */
    function holdIngestion() {
        const ends = [];
        mocks.runEventBaseIngestion.mockImplementation(() => new Promise((resolve, reject) => {
            ends.push({ resolve: () => resolve({ eventsExtracted: 1, windowsProcessed: 1, windowsSkipped: 0 }), reject });
        }));
        return ends;
    }

    let chatsMade = 0;
    beforeEach(() => {
        mocks.inUse = { collection: inUse, reason: null, collections: [inUse], lockedElsewhere: [] };
        // A chat of its own for each test, as a stop before a reply is told once a chat.
        chatsMade += 1;
        getChatUUID.mockReturnValue(`uuid-before-reply-${chatsMade}`);
    });

    it('joins the run going on, and starts a new one once it ends', async () => {
        const ends = holdIngestion();
        const first = runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
        const joined = runAutoSync(SETTINGS, 'MESSAGE_SENT');
        await vi.waitFor(() => expect(mocks.runEventBaseIngestion).toHaveBeenCalledTimes(1));
        expect(joined).toBe(first);
        ends[0].resolve();
        await first;
        const next = runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
        await vi.waitFor(() => expect(mocks.runEventBaseIngestion).toHaveBeenCalledTimes(2));
        ends[1].resolve();
        await next;
    });

    it('before a reply, waits for the run going on, which read the chat without the message just sent, then runs with no popup in a run of its own', async () => {
        const ends = holdIngestion();
        const earlier = runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
        await vi.waitFor(() => expect(mocks.runEventBaseIngestion).toHaveBeenCalledTimes(1));
        const beforeReply = runAutoSyncBeforeReply(SETTINGS, 60000);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(mocks.runEventBaseIngestion).toHaveBeenCalledTimes(1);

        ends[0].resolve();
        await earlier;
        await vi.waitFor(() => expect(mocks.runEventBaseIngestion).toHaveBeenCalledTimes(2));
        const [earlierRun, ownRun] = mocks.runEventBaseIngestion.mock.calls.map(([params]) => params);
        expect(earlierRun).toMatchObject({ suppressAutoSyncPopup: false, run: null });
        expect(ownRun.suppressAutoSyncPopup).toBe(true);
        expect(ownRun.run).toMatchObject({ name: 'Auto-sync', timeLimitMs: 60000 });
        ends[1].resolve();
        await expect(beforeReply).resolves.toBeUndefined();
        // Its run ends once its work settled, and nothing was told.
        expect(ownRun.run.isCurrent()).toBe(false);
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
        expect(mocks.log.warn).not.toHaveBeenCalled();
    });

    it('ends its run at the Retrieval timeout, which stops its work, the reply going on, and says why in a yellow toast and the console', async () => {
        vi.useFakeTimers();
        try {
            const ends = holdIngestion();
            const beforeReply = runAutoSyncBeforeReply(SETTINGS, 12000);
            await vi.advanceTimersByTimeAsync(0);
            const { run } = mocks.runEventBaseIngestion.mock.calls[0][0];
            await vi.advanceTimersByTimeAsync(12000);
            await expect(beforeReply).resolves.toBeUndefined();
            expect(run.signal.aborted).toBe(true);
            const message = 'Auto-sync stopped at its 12.0 s limit while none of its requests was running, before its first request.';
            expect(globalThis.toastr.warning).toHaveBeenCalledWith(
                `${message} The reply still goes out, with the messages auto-sync did not read in its prompt; auto-sync reads them after the reply.`,
                'VectFox — auto-sync before the reply',
                { timeOut: 15000, extendedTimeOut: 5000 },
            );
            expect(mocks.log.warn).toHaveBeenCalledWith(`[AutoSync] ${message} The reply still goes out, with the messages auto-sync did not read in its prompt. Steps: no requests.`);
            ends[0].resolve();
            await vi.advanceTimersByTimeAsync(0);
        } finally {
            vi.useRealTimers();
        }
    });

    it('names the step that failed, with its advice, and ends the run there', async () => {
        mocks.runEventBaseIngestion.mockImplementation(async ({ run }) => {
            await run.step({
                kind: 'model-call',
                label: 'the extraction call for messages 3 to 4',
                detail: 'openrouter (made-up/model)',
                advice: { whenSlow: 'Pick a faster EventBase model, or raise Retrieval timeout (Advanced view), on the Core page.', whenFailed: 'Test connection under EventBase model on the Core page tests it.' },
                onFailure: 'end-run',
            }, async () => { throw new Error('502 Bad Gateway'); }).catch(() => {});
            return { eventsExtracted: 0, windowsProcessed: 0, windowsSkipped: 0 };
        });
        await runAutoSyncBeforeReply(SETTINGS, 60000);
        expect(globalThis.toastr.warning).toHaveBeenCalledTimes(1);
        expect(globalThis.toastr.warning.mock.calls[0][0]).toBe('Auto-sync stopped, as the extraction call for messages 3 to 4 on openrouter (made-up/model) failed: 502 Bad Gateway. '
            + 'Test connection under EventBase model on the Core page tests it. The reply still goes out, with the messages auto-sync did not read in its prompt; auto-sync reads them after the reply.');
        expect(mocks.notifyInvalidModel).not.toHaveBeenCalled();
    });

    it('turns auto-sync off when a step met a model the provider no longer knows, with its sticky popup and no yellow toast', async () => {
        mocks.runEventBaseIngestion.mockImplementation(async ({ run }) => {
            await run.step({
                kind: 'model-call',
                label: 'the extraction call for messages 3 to 4',
                advice: { whenSlow: 'slow', whenFailed: 'failed' },
                onFailure: 'end-run',
            }, async () => { throw Object.assign(new Error('model not found'), { code: 'invalid_model_config' }); }).catch(() => {});
            return { eventsExtracted: 0, windowsProcessed: 0, windowsSkipped: 0 };
        });
        await runAutoSyncBeforeReply(SETTINGS, 60000);
        await vi.waitFor(() => expect(mocks.pauseCollectionAutoSync).toHaveBeenCalledWith('qdrant:vf_eventbase_first'));
        expect(mocks.notifyInvalidModel).toHaveBeenCalledWith('model not found');
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });

    it('turns auto-sync off when a step met a refused key, with its sticky popup and no yellow toast', async () => {
        mocks.runEventBaseIngestion.mockImplementation(async ({ run }) => {
            await run.step({
                kind: 'model-call',
                label: 'the extraction call for messages 3 to 4',
                advice: { whenSlow: 'slow', whenFailed: 'failed' },
                onFailure: 'end-run',
            }, async () => { throw Object.assign(new Error('EventBase: OpenRouter authentication failed (401). Check your API key.'), { code: 'invalid_api_key' }); }).catch(() => {});
            return { eventsExtracted: 0, windowsProcessed: 0, windowsSkipped: 0 };
        });
        await runAutoSyncBeforeReply(SETTINGS, 60000);
        await vi.waitFor(() => expect(mocks.pauseCollectionAutoSync).toHaveBeenCalledWith('qdrant:vf_eventbase_first'));
        expect(mocks.notifyInvalidModel).toHaveBeenCalledWith('EventBase: OpenRouter authentication failed (401). Check your API key.');
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });

    it('says it once a chat until a run before a reply finishes in time', async () => {
        vi.useFakeTimers();
        try {
            const ends = holdIngestion();
            const stopAtLimit = async () => {
                const beforeReply = runAutoSyncBeforeReply(SETTINGS, 12000);
                await vi.advanceTimersByTimeAsync(12000);
                await beforeReply;
                ends.at(-1).resolve();
                await vi.advanceTimersByTimeAsync(0);
            };
            await stopAtLimit();
            await stopAtLimit();
            expect(globalThis.toastr.warning).toHaveBeenCalledTimes(1);

            const inTime = runAutoSyncBeforeReply(SETTINGS, 12000);
            await vi.advanceTimersByTimeAsync(0);
            ends.at(-1).resolve();
            await inTime;
            await stopAtLimit();
            expect(globalThis.toastr.warning).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it('is not joined once its run has ended: the next auto-sync waits for its insert on its way, then reads what it left', async () => {
        vi.useFakeTimers();
        try {
            const ends = holdIngestion();
            const beforeReply = runAutoSyncBeforeReply(SETTINGS, 12000);
            await vi.advanceTimersByTimeAsync(12000);
            await beforeReply;
            const afterReply = runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
            await vi.advanceTimersByTimeAsync(0);
            expect(mocks.runEventBaseIngestion).toHaveBeenCalledTimes(1);
            ends[0].resolve();
            await vi.advanceTimersByTimeAsync(0);
            expect(mocks.runEventBaseIngestion).toHaveBeenCalledTimes(2);
            expect(mocks.runEventBaseIngestion.mock.calls[1][0].run).toBeNull();
            ends[1].resolve();
            await afterReply;
        } finally {
            vi.useRealTimers();
        }
    });

    it('says so when its time went in waiting for the auto-sync going on, which carries on, and starts nothing', async () => {
        vi.useFakeTimers();
        try {
            const ends = holdIngestion();
            const earlier = runAutoSync(SETTINGS, 'MESSAGE_RECEIVED');
            await vi.advanceTimersByTimeAsync(0);
            const beforeReply = runAutoSyncBeforeReply(SETTINGS, 12000);
            await vi.advanceTimersByTimeAsync(12000);
            await beforeReply;
            expect(globalThis.toastr.warning.mock.calls[0][0]).toBe('Auto-sync stopped at its 12.0 s limit while it waited for the auto-sync already reading the chat, so it read nothing itself. '
                + 'Pick a faster EventBase model, or raise Retrieval timeout (Advanced view), on the Core page. The reply still goes out, with the messages auto-sync did not read in its prompt; auto-sync reads them after the reply.');
            ends[0].resolve();
            await earlier;
            await vi.advanceTimersByTimeAsync(0);
            expect(mocks.runEventBaseIngestion).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('logs a fault of auto-sync itself, outside its steps, and lets the reply go on with no toast', async () => {
        const ends = holdIngestion();
        const beforeReply = runAutoSyncBeforeReply(SETTINGS, 60000);
        await vi.waitFor(() => expect(mocks.runEventBaseIngestion).toHaveBeenCalledTimes(1));
        const failure = new Error('the collection could not be resolved');
        ends[0].reject(failure);
        await expect(beforeReply).resolves.toBeUndefined();
        expect(mocks.log.warn).toHaveBeenCalledWith('[AutoSync] Auto-sync before the reply failed, so the messages it did not read stay in the prompt:', failure);
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });
});
