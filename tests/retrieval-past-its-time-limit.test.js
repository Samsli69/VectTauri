/**
 * A reply's EventBase search in its timed run (runWithinTimeLimit, src/shared/timed-run.js; GitHub issue #28, part 3).
 * One that settles after its run ended publishes nothing: the reply went without it, so it sets no EventBase block,
 * which would wait for whatever SillyTavern sends next, and shows no toast of what it found after the run's own toast.
 * A setup that cannot run is still said. The run's toast names the step still running at the time limit, or the step
 * whose failure ended the run, and cancels the requests still running. One inside its time limit injects and says so;
 * a preview injects nothing, answers at a reply search's time limit whatever it still waits on, and answers with why
 * its run ended; and after a failed search the result toast does not say "no events matched".
 *
 * Drives the real runWithinTimeLimit and runEventBaseRetrieval on a fake clock, with the archive search and
 * retrieveEventsForTurn held until the test lets them settle, or running steps of the run themselves, and the real
 * notifier against a stubbed toastr.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { forgetReusableSearch } from '../src/shared/eventbase-search-reuse.js';

const state = vi.hoisted(() => ({
    extensionSettings: { vecttauri: {} },
    prompts: {},
    // What retrieveEventsForTurn gives, or a function of its params that runs steps of their run.
    turn: null,
    archive: null,
    // The open chat, which story order reads (src/shared/chat-messages.js).
    chat: [], slots: {},
}));

/** A promise and the function that settles it, so the test decides when a search answers. */
function held() {
    let settle;
    const promise = new Promise(resolve => { settle = resolve; });
    return { promise, settle };
}

vi.mock('../../../../../script.js', () => ({
    extension_prompt_roles: { SYSTEM: 0, USER: 1, ASSISTANT: 2 }, extension_prompt_types: { IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2 },
    setExtensionPrompt: vi.fn((key, value) => { state.prompts[key] = value; state.slots[key] = { value }; }),
    extension_prompts: state.slots, getCurrentChatId: () => 'late-memory-chat', substituteParams: (s) => s,
    saveSettingsDebounced: vi.fn(), getRequestHeaders: () => ({}),
}));
vi.mock('../../../../extensions.js', () => ({ extension_settings: state.extensionSettings, getContext: () => ({ chat: state.chat, chatMetadata: {} }) }));
vi.mock('../src/shared/collection-ids.js', () => ({
    getChatUUID: () => 'late-memory-uuid', parseRegistryKey: (k) => ({ collectionId: k }),
    COLLECTION_PREFIXES: { VECTFOX_ARCHIVE_EVENT: 'vf_archiveevent_', VECTFOX_EVENTBASE: 'vf_eventbase_' },
    buildRegistryKey: (id) => `qdrant:${id}`, buildEventBaseCollectionId: () => 'vf_eventbase_late', getRegistryBackend: () => 'qdrant',
}));
vi.mock('../src/features/collections/collection-loader.js', () => ({ getCollectionRegistry: () => ['vf_eventbase_late'], registerCollection: vi.fn(), getCollectionListing: vi.fn() }));
// The chat's collection in use, from the one route (collectionInUse), with an archive locked in beside it.
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', () => {
    const collection = { registryKey: 'qdrant:vf_eventbase_late', collectionId: 'vf_eventbase_late', isPaused: false };
    const archive = { registryKey: 'qdrant:vf_archiveevent_harbor', collectionId: 'vf_archiveevent_harbor', isPaused: false };
    return {
        collectionInUse: () => ({ collection, reason: null, collections: [collection], lockedElsewhere: [] }),
        noCollectionInUseText: () => null,
        resolveEventBaseRunTarget: () => collection,
        sharedCollectionsLockedHere: () => ({ otherChats: [], archives: [archive] }),
        useChatCollection: vi.fn(),
    };
});
vi.mock('../src/features/collections/collection-metadata.js', () => ({
    isCollectionEnabled: () => true, isCollectionActiveHere: () => true,
    setCollectionLock: vi.fn(), setCollectionMeta: vi.fn(), getCollectionMeta: () => ({}), getChatLockedCollections: () => [],
}));
vi.mock('../src/features/vector-backend/vector-api.js', () => ({
    queryCollection: vi.fn(), insertVectorItems: vi.fn(), deleteVectorItems: vi.fn(), getSavedHashes: vi.fn(),
}));
vi.mock('../src/features/vector-backend/backend-registry.js', () => ({ getBackend: vi.fn() }));
vi.mock('../src/shared/constants.js', async () => ({ ...(await vi.importActual('../src/shared/constants.js')), EVENTBASE_PROMPT_TAG: '3_vectfox_eventbase' }));
vi.mock('../src/features/eventbase/eventbase-schema.js', () => ({
    EventBaseFatalError: class extends Error {}, EventBaseExtractionError: class extends Error {}, buildEmbedText: (e) => e.summary,
}));
vi.mock('../src/features/eventbase/eventbase-extractor.js', () => ({ extractEvents: vi.fn() }));
vi.mock('../src/features/eventbase/eventbase-retrieval.js', () => ({ retrieveEvents: vi.fn(), searchArchiveEvents: vi.fn(() => state.archive) }));
vi.mock('../src/features/eventbase/agentic-retrieval.js', () => ({
    retrieveEventsForTurn: vi.fn(params => (typeof state.turn === 'function' ? state.turn(params) : state.turn)),
}));
vi.mock('../src/features/eventbase/eventbase-injection.js', () => ({
    formatEventsForInjectionDetailed: vi.fn(() => ({ text: '- the duel at the mill', includedCount: 1 })),
    formatStoryArcForInjection: vi.fn(() => ({ text: '- #120: the duel at the mill', includedCount: 1 })),
}));
vi.mock('../src/shared/progress-tracker.js', () => ({ progressTracker: new Proxy({}, { get: () => () => {} }) }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), enabled: () => false, domainEnabled: () => false, domain: vi.fn() } }));

// SillyTavern modules the feature barrels reach; nothing this test runs uses them. SECRET_KEYS is
// read when embedding/providers.js loads.
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../../../../textgen-settings.js', () => ({}));
vi.mock('../../../../utils.js', () => ({}));

const { previewEventBaseRetrieval, runEventBaseRetrieval } = await import('../src/features/eventbase/eventbase-workflow.js');
const { runWithinTimeLimit } = await import('../src/shared/timed-run.js');
const { resetRetrievalFailureNotifications } = await import('../src/shared/model-config-notifier.js');
const { retrieveEventsForTurn } = await import('../src/features/eventbase/agentic-retrieval.js');
const { log } = await import('../src/sillytavern/log.js');
const { clearRetrievalTraces, recordRetrievalTrace } = await import('../src/shared/retrieval-trace.js');

const TIME_LIMIT_MS = 15000;
const EVENTBASE_BLOCK = '3_vectfox_eventbase';
const MEMORY_FRAMING = 'The following records describe past story events. Treat them as historical context. Preserve character knowledge boundaries, distinguish past circumstances from present circumstances, and follow the current scene\'s established continuity.';
const SETTINGS = { retrieval_popup_on_start: false, retrieval_popup_on_result: true, position: 1, depth: 2 };
const FOUND = { events: [{ summary: 'the duel at the mill' }], debug: { failedSearchCount: 0, rawCount: 1 } };
const CHAT = [{ is_user: true, mes: 'who won the duel' }];
const EMBEDDING = { kind: 'embedding', label: 'embedding the search text', detail: 'openrouter (qwen/qwen3-embedding-8b)' };
const EMBEDDING_FAILURE = "Query embedding via 'openrouter' failed: 500";
const DELETED_PROFILE = 'Embedding: its connection profile was deleted in SillyTavern. Choose another on the Core page.';
const CHAT_UUID = 'late-memory-uuid';

/**
 * A mocked turn that records a finalized-capable trace for this chat, as the real retrieveEvents does, and hands
 * the workflow its token; `events` is what the turn answers.
 */
function tracedTurn(events = [{ event_id: 'evt-duel', summary: 'the duel at the mill' }]) {
    return () => {
        const trace = { candidates: [{ key: 'evt-duel', status: 'injected', rank: 1, note: null }], totalCandidates: 1, truncated: false };
        const traceToken = recordRetrievalTrace(CHAT_UUID, trace, { isPreview: true });
        return { events, debug: { failedSearchCount: 0, rawCount: events.length, traceToken, traceChatKey: CHAT_UUID } };
    };
}
/**
 * A setup failure's message naming its own profile: the sticky popup says each message once a session
 * (notifyInvalidModel), so each test that shows it fails on a profile of its own.
 */
const deletedProfileNamed = profileName => `Embedding: its connection profile "${profileName}" was deleted in SillyTavern. Choose another on the Core page.`;

/**
 * A reply's EventBase search as the reply step runs it: in its timed run, the search started with the run.
 * @returns {{reply: Promise<void>, retrieval: () => Promise<void>}} The reply step's wait, and the search itself,
 *   which keeps running past the time limit
 */
function startReplyRetrieval(settings = SETTINGS, searchText = 'who won the duel') {
    let retrieval;
    const reply = runWithinTimeLimit(
        run => (retrieval = runEventBaseRetrieval({ chat: CHAT, searchText, settings, run })),
        { name: 'EventBase search', contextLabel: 'EventBase', sourceName: 'event memory', timeLimitMs: TIME_LIMIT_MS },
    );
    return { reply, retrieval: () => retrieval };
}

/** A turn whose search embeds as a step of its run, the embedding failing with `error`. */
const turnWhoseEmbeddingFails = error => ({ run }) => run.step({ ...EMBEDDING, onFailure: 'end-run' }, async () => { throw error; });

/** Each toast's text, by kind. */
function toastsShown() {
    return Object.fromEntries(['error', 'warning', 'info', 'success'].map(kind => [kind, globalThis.toastr[kind].mock.calls.map(call => call[0])]));
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    resetRetrievalFailureNotifications();
    // Each test's reply reads what the one before read: it must search, not reuse that search.
    forgetReusableSearch();
    state.prompts = {};
    state.archive = Promise.resolve([]);
    state.turn = Promise.resolve(FOUND);
    globalThis.toastr = { error: vi.fn(), warning: vi.fn(), info: vi.fn(), success: vi.fn() };
});

afterEach(() => {
    vi.useRealTimers();
});

describe('an EventBase search that settles after its time limit', () => {
    it('sets no block and shows no toast of what it found, after the run\'s own toast', async () => {
        const search = held();
        state.turn = search.promise;
        const { reply, retrieval } = startReplyRetrieval();

        await vi.advanceTimersByTimeAsync(TIME_LIMIT_MS);
        await reply;
        expect(toastsShown().error).toHaveLength(1);
        expect(toastsShown().error[0]).toContain('EventBase search stopped at its 15.0 s limit');

        search.settle(FOUND);
        await retrieval();

        expect(state.prompts).toEqual({});
        expect(toastsShown()).toMatchObject({ error: [expect.stringContaining('15.0 s limit')], warning: [], info: [], success: [] });
    });

    it('says nothing of a search that failed in it, as the run\'s toast already said the reply went without memory', async () => {
        const search = held();
        state.turn = search.promise;
        const { reply, retrieval } = startReplyRetrieval();

        await vi.advanceTimersByTimeAsync(TIME_LIMIT_MS);
        await reply;
        search.settle({ events: [], debug: { failedSearchCount: 2, searchFailureMessage: EMBEDDING_FAILURE } });
        await retrieval();

        expect(state.prompts).toEqual({});
        expect(toastsShown()).toMatchObject({ warning: [], info: [], success: [] });
    });

    it('still says a setup that cannot run, which fails every turn until it is fixed', async () => {
        const search = held();
        state.turn = search.promise;
        const { reply, retrieval } = startReplyRetrieval();

        await vi.advanceTimersByTimeAsync(TIME_LIMIT_MS);
        await reply;
        search.settle({ events: [], debug: { failedSearchCount: 1, searchFailureMessage: 'failed', setupFailureMessage: DELETED_PROFILE } });
        await retrieval();

        expect(globalThis.toastr.error).toHaveBeenCalledWith(DELETED_PROFILE, 'VectFox — configuration invalid', { timeOut: 0, extendedTimeOut: 0 });
        expect(state.prompts).toEqual({});
    });

    it('sends no request of the turn\'s path when its time limit passed during the archive search', async () => {
        const archiveSearch = held();
        state.archive = archiveSearch.promise;
        const embeddingWork = vi.fn(async () => [0.1, 0.2, 0.3]);
        state.turn = ({ run }) => run.step({ ...EMBEDDING, onFailure: 'end-run' }, embeddingWork);
        const { reply, retrieval } = startReplyRetrieval();

        await vi.advanceTimersByTimeAsync(TIME_LIMIT_MS);
        await reply;
        archiveSearch.settle([]);
        await retrieval();

        expect(retrieveEventsForTurn).toHaveBeenCalledTimes(1);
        expect(embeddingWork).not.toHaveBeenCalled();
        expect(state.prompts).toEqual({});
    });

    it('names the step still running at the limit and what to change for it, and cancels its request', async () => {
        let embeddingSignal;
        state.turn = ({ run }) => run.step({ ...EMBEDDING, onFailure: 'end-run' }, signal => {
            embeddingSignal = signal;
            return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
        });
        const { reply, retrieval } = startReplyRetrieval();

        await vi.advanceTimersByTimeAsync(TIME_LIMIT_MS);
        await reply;
        await retrieval();

        expect(embeddingSignal.aborted).toBe(true);
        expect(toastsShown().error).toEqual([expect.stringContaining(
            'EventBase search stopped at its 15.0 s limit while embedding the search text on openrouter (qwen/qwen3-embedding-8b) was still running. '
            + 'Pick a faster embedding model, or raise Retrieval timeout (Advanced view) on the Core page.',
        )]);
        expect(state.prompts).toEqual({});
    });
});

describe('an EventBase search whose step failed', () => {
    it('ends at once, sends the reply without memory and names the step that failed, never "no events matched"', async () => {
        state.turn = turnWhoseEmbeddingFails(new Error(EMBEDDING_FAILURE));
        const { reply, retrieval } = startReplyRetrieval();

        await reply;
        await retrieval();

        expect(state.prompts).toEqual({});
        expect(toastsShown()).toMatchObject({
            error: [expect.stringContaining(`EventBase search stopped, as embedding the search text on openrouter (qwen/qwen3-embedding-8b) failed: ${EMBEDDING_FAILURE}. `
                + 'Test connection under Embedding on the Core page tests it.')],
            warning: [],
            info: [],
        });
    });

    it('gets the sticky configuration popup when the step failed on its setup, such as a deleted embedding profile', async () => {
        const problem = deletedProfileNamed('Ollama LAN');
        state.turn = turnWhoseEmbeddingFails(Object.assign(new Error(problem), { code: 'invalid_model_config' }));
        const { reply } = startReplyRetrieval();

        await reply;

        expect(globalThis.toastr.error).toHaveBeenCalledTimes(1);
        expect(globalThis.toastr.error).toHaveBeenCalledWith(problem, 'VectFox — configuration invalid', { timeOut: 0, extendedTimeOut: 0 });
    });
});

describe('an EventBase search inside its time limit', () => {
    it('sets its block and says what it injected', async () => {
        const { reply, retrieval } = startReplyRetrieval();

        await reply;
        await retrieval();

        expect(state.prompts[EVENTBASE_BLOCK]).toBe(MEMORY_FRAMING + '\n\n- the duel at the mill');
        expect(toastsShown()).toMatchObject({ error: [], success: ['EventBase: 1 event(s) injected'] });
    });

    it('says no events matched when every search worked and none matched', async () => {
        state.turn = Promise.resolve({ events: [], debug: { failedSearchCount: 0, rawCount: 0 } });
        const { reply } = startReplyRetrieval();

        await reply;

        expect(toastsShown()).toMatchObject({ warning: [], info: ['EventBase: no events matched'] });
    });

    it('says only that a search failed when one it went on without did, not that no events matched', async () => {
        state.turn = Promise.resolve({ events: [], debug: { failedSearchCount: 2, searchFailureMessage: EMBEDDING_FAILURE } });
        const { reply } = startReplyRetrieval();

        await reply;

        expect(toastsShown().warning).toEqual([expect.stringContaining('A memory search failed, so no memory was injected this turn')]);
        expect(toastsShown().info).toEqual([]);
    });
});

describe('a preview, as the Query Tester runs it', () => {
    it('asks for a search marked as a test', async () => {
        await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings: SETTINGS });

        expect(retrieveEventsForTurn).toHaveBeenLastCalledWith(expect.objectContaining({ isPreview: true }));
    });

    it('exposes the finalized trace of its own search, and none when the search left no trace', async () => {
        clearRetrievalTraces();
        state.turn = tracedTurn();
        const preview = await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings: SETTINGS, testMessage: 'who won the duel' });
        expect(preview.retrievalTrace).toMatchObject({
            finalized: true,
            injectedCount: 1,
            candidates: [expect.objectContaining({ key: 'evt-duel', status: 'injected' })],
        });
        expect(state.prompts).toEqual({});

        // An empty search finalizes its trace too, and the answer still carries it.
        clearRetrievalTraces();
        state.turn = tracedTurn([]);
        const empty = await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings: SETTINGS, testMessage: 'who won the duel' });
        expect(empty).toMatchObject({ injectionText: null, events: [], eventCount: 0 });
        expect(empty.retrievalTrace).toMatchObject({ finalized: true, injectedCount: 0 });

        // No trace when the inspector is off or the mocked turn records none: no key is added.
        state.turn = () => ({ events: FOUND.events, debug: { failedSearchCount: 0, rawCount: 1 } });
        const bare = await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings: { ...SETTINGS, eventbase_inspector_enabled: false }, testMessage: 'who won the duel' });
        expect(bare).not.toHaveProperty('retrievalTrace');
    });

    it('returns what it found, its events among it, and neither injects it nor says it was injected', async () => {
        const preview = await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings: SETTINGS, testMessage: 'who won the duel' });

        expect(preview).toMatchObject({ injectionText: MEMORY_FRAMING + '\n\n- the duel at the mill', eventCount: 1, events: FOUND.events, failureMessage: '', lockedCollectionsCount: 1, archiveCollectionsCount: 1 });
        expect(state.prompts).toEqual({});
        expect(toastsShown().success).toEqual([]);
    });

    it('a preview given one collection searches it alone, without the archive locked here', async () => {
        const only = { registryKey: 'qdrant:vf_eventbase_copy2', collectionId: 'vf_eventbase_copy2', isPaused: false };
        const { searchArchiveEvents } = await import('../src/features/eventbase/eventbase-retrieval.js');
        searchArchiveEvents.mockClear();
        const preview = await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings: SETTINGS, testMessage: 'who won the duel', onlyCollection: only });

        expect(retrieveEventsForTurn).toHaveBeenLastCalledWith(expect.objectContaining({ liveCollectionIds: ['qdrant:vf_eventbase_copy2'], ownCollectionKey: 'qdrant:vf_eventbase_copy2' }));
        expect(searchArchiveEvents.mock.calls.at(-1)[0]).toEqual([]);
        expect(preview).toMatchObject({ lockedCollectionsCount: 1, archiveCollectionsCount: 0 });
    });

    it('shows a reply\'s popups, and says a search it went on without failed, as a reply does', async () => {
        const settings = { ...SETTINGS, retrieval_popup_on_start: true };
        state.turn = Promise.resolve({ events: [], debug: { failedSearchCount: 1, searchFailureMessage: EMBEDDING_FAILURE } });

        const preview = await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings, testMessage: 'who won the duel' });

        expect(preview).toMatchObject({ injectionText: null, events: [], failureMessage: EMBEDDING_FAILURE });
        expect(toastsShown().info).toEqual(['Retrieving context from EventBase...']);
        expect(toastsShown().warning).toEqual([expect.stringContaining('A memory search failed')]);
    });

    it('answers with why its run ended when a step failed, counting what it searched', async () => {
        state.turn = turnWhoseEmbeddingFails(new Error(EMBEDDING_FAILURE));

        const preview = await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings: SETTINGS, testMessage: 'who won the duel' });

        expect(preview).toMatchObject({
            injectionText: null,
            events: [],
            failureMessage: `EventBase search stopped, as embedding the search text on openrouter (qwen/qwen3-embedding-8b) failed: ${EMBEDDING_FAILURE}. Test connection under Embedding on the Core page tests it.`,
            lockedCollectionsCount: 1,
            archiveCollectionsCount: 1,
        });
        expect(toastsShown().error).toEqual([]);
    });
});

describe('a quiet preview, as a search outside a reply runs it (searchEventBaseAsReply)', () => {
    const settings = { ...SETTINGS, retrieval_popup_on_start: true };

    it('returns what it found and shows none of a reply\'s popups', async () => {
        const preview = await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings, testMessage: 'who won the duel', isQuiet: true });

        expect(preview).toMatchObject({ injectionText: MEMORY_FRAMING + '\n\n- the duel at the mill', events: FOUND.events, failureMessage: '' });
        state.turn = Promise.resolve({ events: [], debug: { failedSearchCount: 0, rawCount: 0 } });
        expect((await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings, isQuiet: true })).injectionText).toBeNull();
        expect(toastsShown()).toEqual({ error: [], warning: [], info: [], success: [] });
    });

    it('leaves a failed search it went on without to its answer, saying nothing', async () => {
        state.turn = Promise.resolve({ events: FOUND.events, debug: { failedSearchCount: 1, searchFailureMessage: 'Qdrant is down' } });

        const preview = await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings, isQuiet: true });

        expect(preview).toMatchObject({ injectionText: MEMORY_FRAMING + '\n\n- the duel at the mill', failureMessage: 'Qdrant is down' });
        expect(toastsShown()).toEqual({ error: [], warning: [], info: [], success: [] });
    });

    it('still gets the sticky configuration popup for a step that failed on its setup', async () => {
        const problem = deletedProfileNamed('NanoGPT');
        state.turn = turnWhoseEmbeddingFails(Object.assign(new Error(problem), { code: 'invalid_model_config' }));

        const preview = await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings, isQuiet: true });

        expect(preview.failureMessage).toContain(problem);
        expect(globalThis.toastr.error).toHaveBeenCalledWith(problem, 'VectFox — configuration invalid', { timeOut: 0, extendedTimeOut: 0 });
    });
});

describe('a preview cancelled by its caller\'s signal, as an agent tool run is', () => {
    const QUIET_SEARCH = { chat: CHAT, searchText: 'who won the duel', settings: SETTINGS, isQuiet: true };

    it('answers with nothing found and starts no search when the signal is already aborted', async () => {
        const controller = new AbortController();
        controller.abort();

        const preview = await previewEventBaseRetrieval({ ...QUIET_SEARCH, signal: controller.signal });

        expect(preview).toEqual({
            injectionText: null, eventCount: 0, events: [], failureMessage: '', lockedCollectionsCount: 1, archiveCollectionsCount: 1,
        });
        expect(retrieveEventsForTurn).not.toHaveBeenCalled();
        expect(toastsShown()).toEqual({ error: [], warning: [], info: [], success: [] });
    });

    it('ends the run at once when the signal aborts, cancelling its request and saying nothing', async () => {
        const controller = new AbortController();
        let embeddingSignal;
        let markStarted;
        const started = new Promise(resolve => { markStarted = resolve; });
        state.turn = ({ run }) => {
            markStarted();
            return run.step({ ...EMBEDDING, onFailure: 'end-run' }, signal => {
                embeddingSignal = signal;
                return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
            });
        };

        const pending = previewEventBaseRetrieval({ ...QUIET_SEARCH, signal: controller.signal });
        await started;
        controller.abort();

        expect(await pending).toEqual({
            injectionText: null, eventCount: 0, events: [], failureMessage: '', lockedCollectionsCount: 1, archiveCollectionsCount: 1,
        });
        expect(embeddingSignal.aborted).toBe(true);
        expect(log.warn).not.toHaveBeenCalled();
        expect(toastsShown()).toEqual({ error: [], warning: [], info: [], success: [] });
    });
});

describe('a preview past a reply search\'s time limit (D7 of reply-search-steps-and-cancel.md)', () => {
    const QUIET_SEARCH = { chat: CHAT, searchText: 'who won the duel', settings: SETTINGS, isQuiet: true };
    const EMBEDDING_STILL_RUNNING = 'EventBase search stopped at its 15.0 s limit while embedding the search text on openrouter (qwen/qwen3-embedding-8b) was still running. '
        + 'Pick a faster embedding model, or raise Retrieval timeout (Advanced view) on the Core page.';

    /** A turn whose search embeds as a step of its run, the embedding answering only its signal. */
    const turnWhoseEmbeddingStalls = ({ run }) => run.step({ ...EMBEDDING, onFailure: 'end-run' },
        signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))));

    /** The preview started, with whether it has answered yet. */
    function startPreview(params) {
        const started = { hasAnswered: false };
        started.answer = previewEventBaseRetrieval(params).finally(() => { started.hasAnswered = true; });
        return started;
    }

    it('answers at the limit with nothing found and the step still running named, cancelling its request, with no toast', async () => {
        let embeddingSignal;
        state.turn = ({ run }) => run.step({ ...EMBEDDING, onFailure: 'end-run' }, signal => {
            embeddingSignal = signal;
            return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
        });
        const preview = startPreview(QUIET_SEARCH);

        await vi.advanceTimersByTimeAsync(TIME_LIMIT_MS - 1);
        expect(preview.hasAnswered).toBe(false);
        await vi.advanceTimersByTimeAsync(1);

        expect(await preview.answer).toEqual({
            injectionText: null, eventCount: 0, events: [], failureMessage: EMBEDDING_STILL_RUNNING,
            lockedCollectionsCount: 1, archiveCollectionsCount: 1,
        });
        expect(embeddingSignal.aborted).toBe(true);
        expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('Steps: embedding the search text on openrouter (qwen/qwen3-embedding-8b): 15.0 s, cancelled.'));
        expect(toastsShown()).toEqual({ error: [], warning: [], info: [], success: [] });
    });

    it('answers at the limit even while the search waits on a request that takes no signal', async () => {
        state.turn = ({ run }) => run.step({ ...EMBEDDING, onFailure: 'end-run' }, () => new Promise(() => {}));
        const preview = startPreview(QUIET_SEARCH);

        await vi.advanceTimersByTimeAsync(TIME_LIMIT_MS);

        expect((await preview.answer).failureMessage).toBe(EMBEDDING_STILL_RUNNING);
    });

    it('gets a reply search\'s limit, which adds Agent Mode\'s timeouts on Qdrant', async () => {
        const settings = { ...SETTINGS, vector_backend: 'qdrant', agentic_retrieval_enabled: true, agentic_retrieval_timeout_ms: 4000, agentic_retrieval_query_timeout_ms: 2000 };
        state.turn = turnWhoseEmbeddingStalls;
        const preview = startPreview({ ...QUIET_SEARCH, settings });

        await vi.advanceTimersByTimeAsync(TIME_LIMIT_MS);
        expect(preview.hasAnswered).toBe(false);
        await vi.advanceTimersByTimeAsync(6000);

        expect((await preview.answer).failureMessage).toContain('EventBase search stopped at its 21.0 s limit while embedding the search text');
    });
});

describe('a reply that reads what the last reply read, such as a swipe', () => {
    /** Runs one reply's search to its end. */
    const reply = async (...args) => {
        const { reply: done, retrieval } = startReplyRetrieval(...args);
        await done;
        await retrieval();
    };

    it('reuses the last search: no archive search, no turn path, the same block', async () => {
        await reply();
        state.prompts = {};
        await reply();
        expect(retrieveEventsForTurn).toHaveBeenCalledTimes(1);
        const { searchArchiveEvents } = await import('../src/features/eventbase/eventbase-retrieval.js');
        expect(searchArchiveEvents).toHaveBeenCalledTimes(1);
        expect(state.prompts[EVENTBASE_BLOCK]).toBe(MEMORY_FRAMING + '\n\n- the duel at the mill');
    });

    it('searches again for another search text, or with Reuse memory on swipe off', async () => {
        await reply();
        await reply(SETTINGS, 'who lost the duel');
        expect(retrieveEventsForTurn).toHaveBeenCalledTimes(2);
        const off = { ...SETTINGS, eventbase_reuse_search_on_swipe: false };
        await reply(off);
        await reply(off);
        expect(retrieveEventsForTurn).toHaveBeenCalledTimes(4);
    });

    it('searches again after a search with a failed search, which it never keeps', async () => {
        state.turn = Promise.resolve({ events: [], debug: { failedSearchCount: 1, searchFailureMessage: EMBEDDING_FAILURE } });
        await reply();
        state.turn = Promise.resolve(FOUND);
        await reply();
        expect(retrieveEventsForTurn).toHaveBeenCalledTimes(2);
    });

    it('searches again once a collection it searched changed, whatever name the write used', async () => {
        const { invalidateStoryEventsCache } = await import('../src/features/eventbase/story-arc-events-cache.js');
        await reply();
        // The bare collection ID, as insertEvents and the event edits pass it, with nothing cached under the registry key.
        invalidateStoryEventsCache('vf_eventbase_late');
        await reply();
        expect(retrieveEventsForTurn).toHaveBeenCalledTimes(2);
    });

    it('keeps no search during which a collection changed', async () => {
        const { invalidateStoryEventsCache } = await import('../src/features/eventbase/story-arc-events-cache.js');
        state.turn = () => {
            invalidateStoryEventsCache('vf_eventbase_late');
            return FOUND;
        };
        await reply();
        state.turn = Promise.resolve(FOUND);
        await reply();
        expect(retrieveEventsForTurn).toHaveBeenCalledTimes(2);
    });

    it('is kept by no preview: two previews and the next reply each search', async () => {
        await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings: SETTINGS });
        await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings: SETTINGS });
        await reply();
        expect(retrieveEventsForTurn).toHaveBeenCalledTimes(3);
    });

    it('a preview reuses the last reply search on its exact key, and searches again for another text', async () => {
        await reply();
        expect(retrieveEventsForTurn).toHaveBeenCalledTimes(1);
        const exact = await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings: SETTINGS, testMessage: 'who won the duel', isQuiet: true });
        expect(retrieveEventsForTurn).toHaveBeenCalledTimes(1);
        expect(exact.injectionText).toBe(MEMORY_FRAMING + '\n\n- the duel at the mill');

        await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who lost the duel', settings: SETTINGS, testMessage: 'who lost the duel', isQuiet: true });
        expect(retrieveEventsForTurn).toHaveBeenCalledTimes(2);
        // The other text was searched by a preview, so it is kept nowhere: asking again searches again.
        await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who lost the duel', settings: SETTINGS, testMessage: 'who lost the duel', isQuiet: true });
        expect(retrieveEventsForTurn).toHaveBeenCalledTimes(3);
        // And the reply's search is still the one kept, for its exact text.
        await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings: SETTINGS, testMessage: 'who won the duel', isQuiet: true });
        expect(retrieveEventsForTurn).toHaveBeenCalledTimes(3);
    });

    it('a preview that reused the last reply\'s search exposes no trace of its own', async () => {
        clearRetrievalTraces();
        state.turn = tracedTurn();
        await reply();
        const preview = await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings: SETTINGS, testMessage: 'who won the duel', isQuiet: true });
        expect(retrieveEventsForTurn).toHaveBeenCalledTimes(1);
        expect(preview.injectionText).toBe(MEMORY_FRAMING + '\n\n- the duel at the mill');
        expect(preview).not.toHaveProperty('retrievalTrace');
    });
});

describe('presence hints on a reply', () => {
    it('hands the block the characters named in the last messages that an event does not name, unless switched off', async () => {
        const { indexCollectionEvents } = await import('../src/features/eventbase/eventbase-subject-index.js');
        const { formatEventsForInjectionDetailed } = await import('../src/features/eventbase/eventbase-injection.js');
        indexCollectionEvents('vf_eventbase_late', [{ event_id: 'k', event_type: 'combat', characters: ['Aria', 'Marc'], source_window_end: 3 }]);
        const chat = [{ is_user: false, mes: 'Aria leans on the mill door.' }, { is_user: true, mes: 'who won the duel' }];
        state.turn = Promise.resolve({ events: [{ summary: 'the duel at the mill', characters: ['Marc'] }], debug: { failedSearchCount: 0, rawCount: 1 } });

        await runWithinTimeLimit(run => runEventBaseRetrieval({ chat, searchText: 'who won the duel', settings: SETTINGS, run }), { name: 'EventBase search', timeLimitMs: TIME_LIMIT_MS });
        expect(formatEventsForInjectionDetailed.mock.calls.at(-1)[2].notPresent).toEqual([['Aria']]);

        await runWithinTimeLimit(run => runEventBaseRetrieval({ chat, searchText: 'who won', settings: { ...SETTINGS, eventbase_presence_hints: false }, run }), { name: 'EventBase search', timeLimitMs: TIME_LIMIT_MS });
        expect(formatEventsForInjectionDetailed.mock.calls.at(-1)[2].notPresent).toBeUndefined();
    });
});

it('finalizes the shared budget once after lore and protects a replacement prompt', async () => {
    const { formatEventsForInjectionDetailed } = await import('../src/features/eventbase/eventbase-injection.js');
    const registryKey = 'qdrant:vf_eventbase_late';
    state.turn = Promise.resolve({ ...FOUND, events: ['a', 'b', 'c'].map(event_id => ({ event_id, _sortFrame: registryKey })) });
    formatEventsForInjectionDetailed.mockImplementation(events => ({ text: events.map(e => e.event_id).join(''), includedCount: events.length }));
    const onSelected = vi.fn();
    const settings = { ...SETTINGS, eventbase_shared_budget: true, rag_xml_tag: 'memory' };
    const result = await runWithinTimeLimit(run => runEventBaseRetrieval({
        chat: CHAT, searchText: 'duel', settings, contextSize: 4096, run, onSelected,
    }), { name: 'EventBase search', timeLimitMs: TIME_LIMIT_MS });
    const data = { collectionId: 'vf_eventbase_late', registryKey, recapIds: ['a'], pinnedIds: [] };
    expect(state.prompts[EVENTBASE_BLOCK]).toBe(MEMORY_FRAMING + '\n\n<memory>\nabc\n</memory>');
    expect(onSelected).not.toHaveBeenCalled();
    result.finalize(data, 2000);
    expect(onSelected.mock.calls[0][0].map(event => event.event_id)).toEqual(['b']);
    expect(state.prompts[EVENTBASE_BLOCK]).toBe(MEMORY_FRAMING + '\n\n<memory>\nb\n</memory>');
    result.finalize(data, 0);
    expect(onSelected).toHaveBeenCalledTimes(1);
    expect(state.prompts[EVENTBASE_BLOCK]).toBe(MEMORY_FRAMING + '\n\n<memory>\nb\n</memory>');
});

describe('past-story framing of the injected memory block', () => {
    it('prepends the framing to a non-empty block and injects none for an empty retrieval', async () => {
        // The finalize test above replaces this mock's implementation for the rest of the file.
        const { formatEventsForInjectionDetailed } = await import('../src/features/eventbase/eventbase-injection.js');
        formatEventsForInjectionDetailed.mockImplementation(() => ({ text: '- the duel at the mill', includedCount: 1 }));
        const found = await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings: SETTINGS, testMessage: 'who won the duel' });
        expect(found.injectionText.startsWith(MEMORY_FRAMING)).toBe(true);
        expect(found.injectionText.indexOf(MEMORY_FRAMING)).toBeLessThan(found.injectionText.indexOf('- the duel at the mill'));

        state.turn = Promise.resolve({ events: [], debug: { failedSearchCount: 0, rawCount: 0 } });
        const empty = await previewEventBaseRetrieval({ chat: CHAT, searchText: 'who won the duel', settings: SETTINGS, testMessage: 'who won the duel' });
        expect(empty.injectionText).toBeNull();

        const { reply, retrieval } = startReplyRetrieval();
        await reply;
        await retrieval();
        expect(state.prompts[EVENTBASE_BLOCK]).toBe('');
    });
});
