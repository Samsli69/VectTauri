/**
 * The reply step's independent reads run together (runEventBaseReplyStep, src/features/eventbase/eventbase-reply.js):
 * what EventBase has read (for ghosting), the Summarizer injection and the Core Facts / Story State injection all start
 * before any of them resolves, so the reply waits for the largest of their time limits rather than their sum. Ghosting
 * still waits for the read that says what EventBase has read, a failing step still lets the reply go on, and the
 * auto-sync's own wait keeps its limit (its run, in eventbase-chat-sync.js, says why it stopped).
 *
 * The module's SillyTavern wrappers and its EventBase, auto-sync and VectTauri imports are stubbed; each read runs in a
 * real timed run (src/shared/timed-run.js), which swallows a failure and says why.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mocks = vi.hoisted(() => {
    const extensionPrompts = {};
    return {
        extensionPrompts,
        setExtensionPrompt: vi.fn((key, value) => {
            extensionPrompts[key] = { value };
        }),
        notifyRetrievalFailure: vi.fn(),
        runEventBaseRetrieval: vi.fn(async () => {}),
        runSummarizerInjection: vi.fn(async () => {}),
        applyGhosting: vi.fn(() => ({ takenOutCount: 0, charsRemoved: 0 })),
        loadMessagesReadForGhosting: vi.fn(async () => {}),
        isMessageRead: () => true,
        messagesReadForGhosting: vi.fn(),
        runAutoSyncBeforeReply: vi.fn(async () => true),
        purgeDeletedTailEventsBeforeReply: vi.fn(async () => undefined),
        collectionInUse: vi.fn(),
        showNoCollectionInUse: vi.fn(),
        fetchCoreFacts: vi.fn(async () => ({ events: [] })),
        runStoryStateInjection: vi.fn(),
        resolveEventBaseRetrievalTimeoutMs: vi.fn(() => 15000),
        resolveRetrievalTimeoutMs: vi.fn(() => 12000),
        lastGeneration: null,
        log: {
            error: vi.fn(), warn: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(),
            domain: vi.fn(), enabled: () => false, domainEnabled: () => false,
        },
    };
});

vi.mock('../src/sillytavern/chat.js', () => ({
    getCurrentChatId: vi.fn(() => 'chat-1'), substituteParams: vi.fn(text => text), getContext: vi.fn(() => ({ chat: [] })),
}));
vi.mock('../src/sillytavern/prompt-injection.js', () => ({
    extension_prompt_roles: { SYSTEM: 0, USER: 1, ASSISTANT: 2 }, extension_prompt_types: { IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2 },
    setExtensionPrompt: mocks.setExtensionPrompt,
}));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: { vecttauri: {} } }));
vi.mock('../src/sillytavern/log.js', () => ({ log: mocks.log }));
vi.mock('../src/shared/collection-ids.js', () => ({ getChatUUID: vi.fn(() => 'uuid-1') }));
vi.mock('../src/shared/retrieval-budget.js', () => ({
    resolveEventBaseRetrievalTimeoutMs: mocks.resolveEventBaseRetrievalTimeoutMs,
    resolveRetrievalTimeoutMs: mocks.resolveRetrievalTimeoutMs,
}));
vi.mock('../src/shared/last-generation.js', () => ({ lastGenerationPastCommands: () => mocks.lastGeneration }));
vi.mock('../src/features/vector-backend/index.js', () => ({
    clearCollectionMetadataCache: vi.fn(),
    readCollectionChanges: vi.fn(), textWithoutKeywordSuffix: text => String(text ?? ''),
}));
vi.mock('../src/shared/model-config-notifier.js', () => ({
    isInvalidModelConfigError: () => false, notifyRetrievalFailure: mocks.notifyRetrievalFailure,
}));
vi.mock('../src/features/eventbase/eventbase-workflow.js', () => ({
    EVENTBASE_SEARCH_RUN_NAME: 'EventBase search', previewEventBaseRetrieval: vi.fn(), runEventBaseRetrieval: mocks.runEventBaseRetrieval,
}));
vi.mock('../src/features/eventbase/summarizer-injection.js', () => ({
    applyGhosting: mocks.applyGhosting, loadMessagesReadForGhosting: mocks.loadMessagesReadForGhosting,
    runSummarizerInjection: mocks.runSummarizerInjection, messagesReadForGhosting: mocks.messagesReadForGhosting,
    isGhostingOn: settings => Boolean(settings?.eventbase_ghost_enabled && settings?.summarizer_injection_enabled),
}));
vi.mock('../src/features/eventbase/eventbase-chat-sync.js', () => ({
    runAutoSyncBeforeReply: mocks.runAutoSyncBeforeReply,
    purgeDeletedTailEventsBeforeReply: mocks.purgeDeletedTailEventsBeforeReply,
}));
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', () => ({
    collectionInUse: mocks.collectionInUse, showNoCollectionInUse: mocks.showNoCollectionInUse,
}));
vi.mock('../src/features/text-cleaning/index.js', () => ({ cleanText: text => text }));
vi.mock('../src/features/eventbase/exact-quotes.js', () => ({ injectExactQuotes: vi.fn() }));
vi.mock('../src/features/vecttauri/index.js', () => ({
    fetchCoreFacts: mocks.fetchCoreFacts, runStoryStateInjection: mocks.runStoryStateInjection,
}));

import { runEventBaseReplyStep } from '../src/features/eventbase/eventbase-reply.js';

const CHAT = [{ mes: 'Where did we leave the map?', is_user: true }];
const COLLECTION = { registryKey: 'qdrant:vf_eventbase_c1' };
const IN_USE = { collection: COLLECTION, reason: null, collections: [COLLECTION], lockedElsewhere: [] };
const BASE = { enabled: true, query: 2, position: 1, depth: 2 };
const CORE_FACTS = { ...BASE, eventbase_core_facts_max: 4 };

/** A promise that settles only when the test says, and remembers whether it has. */
function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    const state = { promise, resolve, reject, resolved: false };
    promise.then(() => { state.resolved = true; }, () => { state.resolved = true; });
    return state;
}

beforeEach(() => {
    for (const key of Object.keys(mocks.extensionPrompts)) delete mocks.extensionPrompts[key];
    vi.clearAllMocks();
    globalThis.toastr = { error: vi.fn(), warning: vi.fn(), info: vi.fn(), success: vi.fn() };
    mocks.lastGeneration = null;
    mocks.collectionInUse.mockReturnValue(IN_USE);
    mocks.resolveRetrievalTimeoutMs.mockReturnValue(12000);
    mocks.loadMessagesReadForGhosting.mockResolvedValue(undefined);
    mocks.runSummarizerInjection.mockResolvedValue(undefined);
    mocks.fetchCoreFacts.mockResolvedValue({ events: [] });
    mocks.messagesReadForGhosting.mockReturnValue(mocks.isMessageRead);
    mocks.runAutoSyncBeforeReply.mockResolvedValue(true);
});

afterEach(() => {
    vi.useRealTimers();
});

describe("the reply step's independent reads", () => {
    it('starts the ghosting read, the Summarizer injection and the Core Facts injection before any of them resolves', async () => {
        const ghosting = deferred();
        const recap = deferred();
        const coreFacts = deferred();
        mocks.loadMessagesReadForGhosting.mockImplementation(() => ghosting.promise);
        mocks.runSummarizerInjection.mockImplementation(() => recap.promise);
        mocks.fetchCoreFacts.mockImplementation(() => coreFacts.promise);

        const step = runEventBaseReplyStep(CHAT, CORE_FACTS, 'normal');

        await vi.waitFor(() => {
            expect(mocks.loadMessagesReadForGhosting).toHaveBeenCalledTimes(1);
            expect(mocks.runSummarizerInjection).toHaveBeenCalledTimes(1);
            expect(mocks.fetchCoreFacts).toHaveBeenCalledTimes(1);
        });
        // All three were in flight at once: none had resolved, and ghosting had not run.
        expect(ghosting.resolved).toBe(false);
        expect(recap.resolved).toBe(false);
        expect(coreFacts.resolved).toBe(false);
        expect(mocks.applyGhosting).not.toHaveBeenCalled();

        ghosting.resolve();
        recap.resolve();
        coreFacts.resolve({ events: [] });
        await step;
        expect(mocks.applyGhosting).toHaveBeenCalledTimes(1);
    });

    it('applies ghosting only after the read of what EventBase has read resolves', async () => {
        const ghosting = deferred();
        mocks.loadMessagesReadForGhosting.mockImplementation(() => ghosting.promise);

        const step = runEventBaseReplyStep(CHAT, BASE, 'normal');

        await vi.waitFor(() => expect(mocks.loadMessagesReadForGhosting).toHaveBeenCalledTimes(1));
        // The recap and the Core Facts injection may have settled; the ghosting read has not.
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(mocks.applyGhosting).not.toHaveBeenCalled();
        expect(mocks.messagesReadForGhosting).not.toHaveBeenCalled();

        ghosting.resolve();
        await step;
        expect(mocks.messagesReadForGhosting).toHaveBeenCalledWith(BASE, IN_USE);
        expect(mocks.applyGhosting).toHaveBeenCalledWith(CHAT, BASE, IN_USE, mocks.isMessageRead);
        expect(mocks.applyGhosting.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.messagesReadForGhosting.mock.invocationCallOrder[0]);
    });

    it('a step that fails does not abort the reply, and the other steps still run', async () => {
        mocks.loadMessagesReadForGhosting.mockRejectedValue(new Error('listing failed'));
        mocks.runSummarizerInjection.mockRejectedValue(new Error('summarizer failed'));
        mocks.fetchCoreFacts.mockRejectedValue(new Error('core facts failed'));

        await expect(runEventBaseReplyStep(CHAT, CORE_FACTS, 'normal')).resolves.toBeUndefined();

        expect(mocks.runSummarizerInjection).toHaveBeenCalledTimes(1);
        expect(mocks.fetchCoreFacts).toHaveBeenCalledTimes(1);
        expect(mocks.messagesReadForGhosting).toHaveBeenCalledWith(CORE_FACTS, IN_USE);
        expect(mocks.applyGhosting).toHaveBeenCalledWith(CHAT, CORE_FACTS, IN_USE, mocks.isMessageRead);
        // The Ghosting and Summarizer reads that failed each say so; Core Facts' listing is a step that continues, so
        // the reply only goes without the block.
        expect(mocks.notifyRetrievalFailure.mock.calls.map(([label]) => label).sort()).toEqual(['Ghosting', 'Summarizer']);
        expect(mocks.extensionPrompts['3_vecttauri_corefacts']?.value).toBe('');
    });

    it('goes on after the auto-sync bound, which auto-sync\'s own run tells, and still runs the other steps', async () => {
        mocks.resolveRetrievalTimeoutMs.mockReturnValue(20);
        mocks.runAutoSyncBeforeReply.mockImplementation(
            (settings, timeoutMs) => new Promise(resolve => setTimeout(() => resolve(false), timeoutMs)),
        );
        const settings = { ...BASE, summarizer_injection_enabled: true, eventbase_ghost_enabled: true };

        const startedAt = Date.now();
        await runEventBaseReplyStep(CHAT, settings, 'normal');
        const elapsedMs = Date.now() - startedAt;

        expect(mocks.runAutoSyncBeforeReply).toHaveBeenCalledWith(settings, 20);
        expect(elapsedMs).toBeLessThan(1000);
        expect(mocks.runSummarizerInjection).toHaveBeenCalledTimes(1);
        expect(mocks.applyGhosting).toHaveBeenCalledWith(CHAT, settings, IN_USE, mocks.isMessageRead);
    });
});

describe('identity handoff after the independent reads', () => {
    const active = { ...COLLECTION, collectionId: 'vf_eventbase_c1' };
    const settings = { ...CORE_FACTS, eventbase_shared_budget: true, summarizer_injection_enabled: true, eventbase_ghost_enabled: true };
    const pin = (event_id, _sortFrame) => ({ event_id, _sortFrame, summary: 'A pinned fact', source_window_end: 6 });

    it('passes the finalizer and only actually injected active-chat IDs after ghosting', async () => {
        mocks.collectionInUse.mockReturnValue({ ...IN_USE, collection: active, collections: [active] });
        const finalize = vi.fn();
        mocks.runEventBaseRetrieval.mockResolvedValueOnce({ finalize });
        mocks.runSummarizerInjection.mockResolvedValueOnce({ injected: 2, eventIds: ['recent'] });
        mocks.fetchCoreFacts.mockResolvedValueOnce({
            events: [pin('own', active.collectionId), pin('foreign', 'other'), pin('unknown'), pin('', active.registryKey)],
            skipped: [pin('capped', active.collectionId)],
        });
        expect(await runEventBaseReplyStep(CHAT, settings, 'normal')).toEqual({
            collectionId: active.collectionId, registryKey: active.registryKey, finalize, recapIds: ['recent'], pinnedIds: ['own'],
        });
        expect(mocks.applyGhosting).toHaveBeenCalledOnce();
        expect(finalize).not.toHaveBeenCalled();
    });

    it('reads the pins of the collection in use alone, not those of the chat\'s other collections', async () => {
        const other = { ...active, registryKey: 'standard:vf_eventbase_c1' };
        const paused = { collectionId: 'vf_eventbase_old', registryKey: 'qdrant:vf_eventbase_old', isPaused: true };
        mocks.collectionInUse.mockReturnValue({ ...IN_USE, collection: active, collections: [active, other, paused] });
        await runEventBaseReplyStep(CHAT, settings, 'normal');
        expect(mocks.fetchCoreFacts.mock.calls.map(([collections]) => collections)).toEqual([[active]]);
    });

    it('reads no pins when no collection is in use, or the one in use is paused, and still sets Story State', async () => {
        const paused = { ...active, isPaused: true };
        const storyState = { ...settings, story_state_enabled: true };
        for (const collection of [null, paused]) {
            mocks.collectionInUse.mockReturnValue({ ...IN_USE, collection, collections: [paused] });
            await runEventBaseReplyStep(CHAT, storyState, 'normal');
        }
        expect(mocks.fetchCoreFacts).not.toHaveBeenCalled();
        expect(mocks.runStoryStateInjection).toHaveBeenCalledTimes(2);
    });

    it('keeps retrieval eligible when recap and pin reads fail', async () => {
        mocks.runSummarizerInjection.mockRejectedValueOnce(new Error('recap'));
        mocks.fetchCoreFacts.mockRejectedValueOnce(new Error('pins'));
        const finalize = vi.fn();
        mocks.runEventBaseRetrieval.mockResolvedValueOnce({ finalize });
        expect(await runEventBaseReplyStep(CHAT, settings, 'normal')).toMatchObject({ finalize, recapIds: [], pinnedIds: [] });
        expect(mocks.applyGhosting).toHaveBeenCalledOnce();
    });

    it.each([
        ['the search', 'runEventBaseRetrieval', BASE],
        ['the auto-sync before the reply', 'runAutoSyncBeforeReply', { ...BASE, eventbase_ghost_enabled: true, summarizer_injection_enabled: true }],
        ['the Summarizer read', 'runSummarizerInjection', BASE],
    ])("ends at once on the user's Stop during %s, starting nothing more, ghosting nothing and saying nothing", async (_name, held, settings) => {
        const stop = new AbortController();
        mocks[held].mockImplementationOnce(() => new Promise(() => {}));
        const step = runEventBaseReplyStep(CHAT, settings, 'normal', 8000, undefined, { signal: stop.signal });
        await vi.waitFor(() => expect(mocks[held]).toHaveBeenCalled());
        if (held !== 'runSummarizerInjection') await new Promise(resolve => { setTimeout(resolve, 0); });
        stop.abort();
        expect(await step).toBeUndefined();
        if (held !== 'runSummarizerInjection') expect(mocks.runSummarizerInjection).not.toHaveBeenCalled();
        expect(mocks.applyGhosting).not.toHaveBeenCalled();
        expect(mocks.notifyRetrievalFailure).not.toHaveBeenCalled();
        expect(globalThis.toastr.error).not.toHaveBeenCalled();
    });
});
