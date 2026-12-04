/**
 * The reply step's independent reads run together (runEventBaseReplyStep, src/features/eventbase/eventbase-reply.js):
 * what EventBase has read (for ghosting), the Summarizer injection and the Core Facts / Story State injection all start
 * before any of them resolves, so the reply waits for the largest of their bounds rather than their sum. Ghosting still
 * waits for the read that says what EventBase has read, a failing step still lets the reply go on, and the auto-sync's
 * own wait keeps its bound and its "still reading" log line.
 *
 * The module's SillyTavern wrappers and its EventBase, auto-sync and VectTauri imports are stubbed; the bounded-retrieval
 * helper is stubbed with the same shape (it runs the retrieval and swallows a failure, as the real one does).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mocks = vi.hoisted(() => {
    const extensionPrompts = {};
    const boundedRun = Object.freeze({ isCurrent: () => true });
    return {
        extensionPrompts,
        boundedRun,
        setExtensionPrompt: vi.fn((key, value) => {
            extensionPrompts[key] = { value };
        }),
        runBoundedRetrieval: vi.fn(),
        runEventBaseRetrieval: vi.fn(async () => {}),
        runSummarizerInjection: vi.fn(async () => {}),
        applyGhosting: vi.fn(() => ({ takenOutCount: 0, charsRemoved: 0 })),
        loadMessagesReadForGhosting: vi.fn(async () => {}),
        isMessageRead: () => true,
        messagesReadForGhosting: vi.fn(),
        runAutoSyncBeforeReply: vi.fn(async () => true),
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
vi.mock('../src/sillytavern/prompt-injection.js', () => ({ setExtensionPrompt: mocks.setExtensionPrompt }));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: { vecttauri: {} } }));
vi.mock('../src/sillytavern/log.js', () => ({ log: mocks.log }));
vi.mock('../src/shared/collection-ids.js', () => ({ getChatUUID: vi.fn(() => 'uuid-1') }));
vi.mock('../src/shared/retrieval-budget.js', () => ({
    resolveEventBaseRetrievalTimeoutMs: mocks.resolveEventBaseRetrievalTimeoutMs,
    resolveRetrievalTimeoutMs: mocks.resolveRetrievalTimeoutMs,
}));
vi.mock('../src/shared/last-generation.js', () => ({ lastGenerationPastCommands: () => mocks.lastGeneration }));
vi.mock('../src/features/vector-backend/index.js', () => ({
    runBoundedRetrieval: mocks.runBoundedRetrieval, readCollectionChanges: vi.fn(), textWithoutKeywordSuffix: text => String(text ?? ''),
}));
vi.mock('../src/features/eventbase/eventbase-workflow.js', () => ({ runEventBaseRetrieval: mocks.runEventBaseRetrieval }));
vi.mock('../src/features/eventbase/summarizer-injection.js', () => ({
    applyGhosting: mocks.applyGhosting, loadMessagesReadForGhosting: mocks.loadMessagesReadForGhosting,
    runSummarizerInjection: mocks.runSummarizerInjection, messagesReadForGhosting: mocks.messagesReadForGhosting,
    isGhostingOn: settings => Boolean(settings?.eventbase_ghost_enabled && settings?.summarizer_injection_enabled),
}));
vi.mock('../src/features/eventbase/eventbase-chat-sync.js', () => ({ runAutoSyncBeforeReply: mocks.runAutoSyncBeforeReply }));
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', () => ({
    collectionInUse: mocks.collectionInUse, showNoCollectionInUse: mocks.showNoCollectionInUse,
}));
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
    // Behave like the real helper: run the retrieval with its bounded run, and swallow a failure as the fallback.
    mocks.runBoundedRetrieval.mockImplementation(async (startRetrieval, options) => {
        try { return await startRetrieval(mocks.boundedRun); } catch { return options?.fallback; }
    });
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
        expect(globalThis.toastr.error).not.toHaveBeenCalled();
        // Core Facts' own failure is logged and carried on, as before.
        expect(mocks.log.warn).toHaveBeenCalledWith('VectTauri injection failed (non-fatal):', expect.any(Error));
    });

    it('goes on after the auto-sync bound, logs that it is still reading, and still runs the other steps', async () => {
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
        expect(mocks.log.domain).toHaveBeenCalledWith(
            'injection',
            'lifecycle',
            expect.stringContaining('Auto-sync was still reading after the Retrieval timeout'),
        );
        expect(mocks.runSummarizerInjection).toHaveBeenCalledTimes(1);
        expect(mocks.applyGhosting).toHaveBeenCalledWith(CHAT, settings, IN_USE, mocks.isMessageRead);
    });
});
