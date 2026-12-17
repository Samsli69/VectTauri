/**
 * The retrieval trace after formatting and the shared-budget finalize
 * (src/features/eventbase/eventbase-workflow.js): the search's provisional trace is
 * overlaid with the events the final block really holds, the UTF-8 bytes of the complete
 * block, whether the shared-budget finalize produced it, and the events formatting or the
 * budget left out. Covers the plain path, the shared-budget finalize, a dry-run preview,
 * an empty search, a chat that changed since the search, and a trace a newer search
 * replaced. Drives the real runEventBaseRetrieval with the real formatRetrievedMemories;
 * the turn and the event formatter are the test's fakes.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    extensionSettings: { vecttauri: {} },
    prompts: {},
    slots: {},
    turn: null,
    archive: null,
    chat: [{ is_user: true, mes: 'who won the duel' }],
    chatUUID: 'trace-chat-uuid',
    chatId: 'trace-chat-id',
}));

vi.mock('../../../../../script.js', () => ({
    setExtensionPrompt: vi.fn((key, value) => { state.prompts[key] = value; state.slots[key] = { value }; }),
    extension_prompts: state.slots, getCurrentChatId: () => state.chatId, substituteParams: (s) => s,
    saveSettingsDebounced: vi.fn(), getRequestHeaders: () => ({}),
}));
vi.mock('../../../../extensions.js', () => ({ extension_settings: state.extensionSettings, getContext: () => ({ chat: state.chat, chatMetadata: {} }) }));
vi.mock('../src/shared/collection-ids.js', () => ({
    getChatUUID: () => state.chatUUID, parseRegistryKey: (k) => ({ collectionId: k }),
    COLLECTION_PREFIXES: { VECTFOX_ARCHIVE_EVENT: 'vf_archiveevent_', VECTFOX_EVENTBASE: 'vf_eventbase_' },
    buildRegistryKey: (id) => `qdrant:${id}`, buildEventBaseCollectionId: () => 'vf_eventbase_late', getRegistryBackend: () => 'qdrant',
}));
vi.mock('../src/features/collections/collection-loader.js', () => ({ getCollectionRegistry: () => ['vf_eventbase_late'], registerCollection: vi.fn(), getCollectionListing: vi.fn() }));
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', () => {
    const collection = { registryKey: 'qdrant:vf_eventbase_late', collectionId: 'vf_eventbase_late', isPaused: false };
    return {
        collectionInUse: () => ({ collection, reason: null, collections: [collection], lockedElsewhere: [] }),
        noCollectionInUseText: () => null,
        resolveEventBaseRunTarget: () => collection,
        sharedCollectionsLockedHere: () => ({ otherChats: [], archives: [] }),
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
// The formatter echoes the event ids it was handed, so a budget trim changes the text.
vi.mock('../src/features/eventbase/eventbase-injection.js', () => ({
    formatEventsForInjectionDetailed: vi.fn(events => ({ text: events.map(e => e.event_id).join('\n'), includedCount: events.length })),
    formatStoryArcForInjection: vi.fn(events => ({ text: 'ARC\n' + events.map(e => e.event_id).join('\n'), includedCount: events.length })),
}));
vi.mock('../src/shared/progress-tracker.js', () => ({ progressTracker: new Proxy({}, { get: () => () => {} }) }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), enabled: () => false, domainEnabled: () => false, domain: vi.fn() } }));
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../../../../textgen-settings.js', () => ({}));
vi.mock('../../../../utils.js', () => ({}));

const { runEventBaseRetrieval } = await import('../src/features/eventbase/eventbase-workflow.js');
const { startTimedRun } = await import('../src/shared/timed-run.js');
const { buildRetrievalTrace, clearRetrievalTraces, getLastRetrievalTrace, recordRetrievalTrace, finalizeRetrievalTrace, TRACE_STATUS } = await import('../src/shared/retrieval-trace.js');
const { retrieveEventsForTurn } = await import('../src/features/eventbase/agentic-retrieval.js');
const { forgetReusableSearch } = await import('../src/shared/eventbase-search-reuse.js');

const EVENTBASE_BLOCK = '3_vectfox_eventbase';
const encoder = new TextEncoder();
const event = id => ({
    event_id: id, summary: `summary_${id}`, event_type: 'fact', importance: 6, characters: ['Nora'],
    source_window_end: 10, text: `[fact] summary_${id}`, score: 0.5, vectorScore: 0.5,
});
const events = () => [event('a'), event('b'), event('c')];
const run = () => startTimedRun({ name: 'EventBase search', timeLimitMs: null });

/** Record a provisional trace of `list` and return the turn the workflow will receive. */
function turnWith(list, { traceChatKey = state.chatUUID, final = list } = {}) {
    const trace = buildRetrievalTrace({
        queryText: 'who won the duel', backend: 'qdrant', rejected: [],
        scored: list, deduped: list, contextDeduped: list, final,
    });
    const token = recordRetrievalTrace(traceChatKey, trace);
    return {
        trace,
        token,
        turn: { events: list, debug: { failedSearchCount: 0, rawCount: list.length, traceToken: token, traceChatKey } },
    };
}

const settings = extra => ({
    position: 1, depth: 2, retrieval_popup_on_result: false, eventbase_presence_hints: false,
    eventbase_version_labels: false, eventbase_consolidate_memories: false, eventbase_injection_format: 'densetext',
    ...extra,
});

async function retrieve({ params = {}, settingsOverride = {} } = {}) {
    return runEventBaseRetrieval({ chat: state.chat, searchText: 'who won the duel', settings: settings(settingsOverride), run: run(), ...params });
}

beforeEach(() => {
    vi.clearAllMocks();
    clearRetrievalTraces();
    forgetReusableSearch();
    state.prompts = {};
    for (const key of Object.keys(state.slots)) delete state.slots[key];
    state.archive = Promise.resolve([]);
    state.chatUUID = 'trace-chat-uuid';
    state.chatId = 'trace-chat-id';
    state.chat = [{ is_user: true, mes: 'who won the duel' }];
});

describe('trace finalized after formatting', () => {
    it('records the indexed events actually injected and the complete block bytes on the plain path', async () => {
        const list = events();
        const { trace, turn } = turnWith(list);
        state.turn = turn;
        await retrieve({
            params: { contextSize: 8 },
            settingsOverride: { eventbase_adaptive_budget: true },
        });
        expect(trace.finalized).toBe(true);
        expect(trace.injectedCount).toBe(1);
        expect(trace.finalInjectedKeys).toEqual(['a']);
        expect(trace.sharedBudgetFinalized).toBe(false);
        expect(trace.budgetDroppedCount).toBe(2);
        expect(trace.budgetDroppedKeys).toEqual(['b', 'c']);
        expect(trace.injectedBytes).toBe(encoder.encode(state.prompts[EVENTBASE_BLOCK]).length);
        const by = Object.fromEntries(trace.candidates.map(row => [row.key, row]));
        expect(by.a.status).toBe(TRACE_STATUS.INJECTED);
        expect(by.b.status).toBe(TRACE_STATUS.TRIMMED_BY_BUDGET);
        expect(by.c.status).toBe(TRACE_STATUS.TRIMMED_BY_BUDGET);
        expect(by.b.note).toMatch(/budget trimmed/);
    });

    it('records the events the shared-budget finalize keeps, and marks the shared budget finalized', async () => {
        const list = events();
        const { trace, turn } = turnWith(list);
        state.turn = turn;
        const result = await retrieve({
            params: { contextSize: 4096 },
            settingsOverride: { eventbase_shared_budget: true },
        });
        // Before finalize, the trace is still provisional: the initial block held all events.
        expect(trace.finalized).toBe(false);
        result.finalize({ collectionId: 'vf_eventbase_late', registryKey: 'qdrant:vf_eventbase_late', recapIds: [], pinnedIds: [] }, 5000);
        expect(trace.finalized).toBe(true);
        expect(trace.injectedCount).toBe(1);
        expect(trace.finalInjectedKeys).toEqual(['a']);
        expect(trace.sharedBudgetFinalized).toBe(true);
        expect(trace.budgetDroppedCount).toBe(2);
        expect(trace.budgetDroppedKeys).toEqual(['b', 'c']);
        expect(trace.injectedBytes).toBe(encoder.encode(state.prompts[EVENTBASE_BLOCK]).length);
        const by = Object.fromEntries(trace.candidates.map(row => [row.key, row]));
        expect(by.a.status).toBe(TRACE_STATUS.INJECTED);
        expect(by.b.status).toBe(TRACE_STATUS.TRIMMED_BY_BUDGET);
        expect(by.c.status).toBe(TRACE_STATUS.TRIMMED_BY_BUDGET);
    });

    it('records the preview block on a dry run, leaving the prompt slot untouched', async () => {
        const list = events();
        const { trace, turn } = turnWith(list);
        state.turn = turn;
        const preview = await retrieve({
            params: { dryRun: true, contextSize: 8 },
            settingsOverride: { eventbase_adaptive_budget: true },
        });
        expect(state.prompts[EVENTBASE_BLOCK]).toBeUndefined();
        expect(trace.finalized).toBe(true);
        expect(trace.sharedBudgetFinalized).toBe(false);
        expect(trace.injectedCount).toBe(preview.eventCount);
        expect(trace.injectedBytes).toBe(encoder.encode(preview.injectionText).length);
        expect(trace.budgetDroppedKeys).toEqual(['b', 'c']);
    });

    it('finalizes an empty search to zero injected events and zero bytes', async () => {
        const { trace, turn } = turnWith([]);
        state.turn = turn;
        await retrieve({ params: { dryRun: true } });
        expect(trace.finalized).toBe(true);
        expect(trace.injectedCount).toBe(0);
        expect(trace.injectedBytes).toBe(0);
        expect(trace.finalInjectedKeys).toEqual([]);
        expect(trace.budgetDroppedCount).toBe(0);
    });
});

describe('a changed chat or a newer trace is left alone', () => {
    it('does not finalize the old chat\'s trace when the chat changed during the search', async () => {
        const list = events();
        const { trace, turn } = turnWith(list, { traceChatKey: 'trace-chat-uuid' });
        state.turn = () => {
            state.chatUUID = 'another-chat-uuid';
            return turn;
        };
        await retrieve({ params: { contextSize: 8 }, settingsOverride: { eventbase_adaptive_budget: true } });
        expect(trace.finalized).toBe(false);
        expect(trace.injectedBytes).toBeNull();
        expect(getLastRetrievalTrace('trace-chat-uuid')).toBe(trace);
    });

    it('does not overwrite a trace a newer search recorded after this one', async () => {
        const oldList = events();
        const { trace: oldTrace, token: oldToken } = turnWith(oldList);
        const newList = [event('n1')];
        const newTrace = buildRetrievalTrace({
            queryText: 'newer', backend: 'qdrant', rejected: [], scored: newList, deduped: newList, contextDeduped: newList, final: newList,
        });
        state.turn = {
            events: oldList,
            debug: { failedSearchCount: 0, rawCount: oldList.length, traceToken: oldToken, traceChatKey: state.chatUUID },
        };
        // The newer search records between the old trace's creation and this turn's formatting.
        retrieveEventsForTurn.mockImplementationOnce(async () => {
            recordRetrievalTrace(state.chatUUID, newTrace);
            return {
                events: oldList,
                debug: { failedSearchCount: 0, rawCount: oldList.length, traceToken: oldToken, traceChatKey: state.chatUUID },
            };
        });
        await retrieve({ params: { contextSize: 8 }, settingsOverride: { eventbase_adaptive_budget: true } });
        expect(getLastRetrievalTrace(state.chatUUID)).toBe(newTrace);
        expect(newTrace.finalized).toBe(false);
        expect(newTrace.injectedBytes).toBeNull();
        expect(oldTrace.finalized).toBe(false);
        expect(finalizeRetrievalTrace(state.chatUUID, oldToken, { injectedEventIds: [] })).toBe(false);
    });

    it('leaves a newer trace alone when the shared-budget finalize runs late', async () => {
        const list = events();
        const { trace, turn } = turnWith(list);
        state.turn = turn;
        const result = await retrieve({ params: { contextSize: 4096 }, settingsOverride: { eventbase_shared_budget: true } });
        const newList = [event('n1')];
        const newTrace = buildRetrievalTrace({
            queryText: 'newer', backend: 'qdrant', rejected: [], scored: newList, deduped: newList, contextDeduped: newList, final: newList,
        });
        recordRetrievalTrace(state.chatUUID, newTrace);
        result.finalize({ collectionId: 'vf_eventbase_late', registryKey: 'qdrant:vf_eventbase_late', recapIds: [], pinnedIds: [] }, 5000);
        expect(getLastRetrievalTrace(state.chatUUID)).toBe(newTrace);
        expect(newTrace.finalized).toBe(false);
        expect(trace.finalized).toBe(false);
    });

    it('does nothing when the turn carries no trace token (inspector off or a mocked search)', async () => {
        const list = events();
        state.turn = { events: list, debug: { failedSearchCount: 0, rawCount: list.length } };
        await retrieve({ params: { contextSize: 8 }, settingsOverride: { eventbase_adaptive_budget: true } });
        expect(getLastRetrievalTrace(state.chatUUID)).toBeNull();
        expect(state.prompts[EVENTBASE_BLOCK]).toContain('a');
    });
});
