/**
 * EventBase Retrieval Tests
 *
 * Primary purpose: REGRESSION GUARD for the "log is not defined" class of bug.
 * retrieveEvents() once referenced `log` (via log.enabled) without importing it,
 * throwing "ReferenceError: log is not defined" the moment the function ran —
 * but only at message-send time, never at import time, so npm test stayed green
 * and it shipped. This test CALLS retrieveEvents so any missing import / runtime
 * reference error inside the function body surfaces as a failure here.
 *
 * Isolation strategy (important — do NOT replace with a global vitest alias):
 * the modules eventbase-retrieval.js and eventbase-search.js read are mocked below,
 * and the SillyTavern host modules the vector-backend barrel still reaches are
 * empty mocks. This keeps the blast radius to this one file and needs no
 * vitest.config.js change. See [[project_vitest_host_stub]] for why the global
 * alias approach was abandoned (it collided with other tests' vi.mock calls).
 *
 * It also guards a search text over the embedding provider's piece size: it is searched in pieces, each embedded
 * once, and every event comes out once, at its best score, as from the two texts searched today.
 *
 * It also guards the similarity threshold: re-ranked events read their similarity
 * from a plain search, and Standard's query gets EventBase's threshold, never ChunkBase's.
 *
 * And the search's timed run (src/shared/timed-run.js): each embedding and each collection's search is a step of it,
 * with its step's signal. A text that fails to embed, or a failed search of the chat's own collection, ends the run, as
 * the turn needs both texts; another chat's collection and an archive continue, costing only their own events.
 *
 * NOTE on mocking ./log.js: the `import { log }` line must still EXIST in the
 * source for the `log` binding to resolve to this mock. If someone deletes that
 * import again, `log` becomes an undefined reference and the call-time tests
 * below throw — exactly the regression we are guarding against.
 * 
 * npx vitest run --reporter=verbose 2>&1 | Tee-Object -FilePath C:\tmp\vitest-out.txt
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// --- mock every DIRECT dependency of src/features/eventbase/eventbase-retrieval.js ---
const queryCollectionMock = vi.fn();
const getQueryVectorMock = vi.fn();
vi.mock('../src/features/vector-backend/vector-api.js', () => ({
    queryCollection: (...a) => queryCollectionMock(...a),
    getQueryVector: (...a) => getQueryVectorMock(...a),
}));

/** A distinct fake embedding per query text, so tests can tell which vector went where. */
const vectorFor = (text) => [text.length, 0.5];

// The native-rerank path's backend: none, so the plain path runs, except where the
// similarity threshold tests hand it a Qdrant backend.
vi.mock('../src/features/vector-backend/backend-registry.js', () => ({
    getBackendForCollection: vi.fn(async () => null),
    getBackend: vi.fn(async () => null),
}));

vi.mock('../src/shared/collection-ids.js', () => ({
    parseRegistryKey: vi.fn((id) => ({ backend: null, collectionId: id })),
    resolveBackendForCollection: vi.fn((id) => ({ backend: id.includes(':') ? id.split(':')[0] : null, collectionId: id })),
    getChatUUID: vi.fn(() => 'chat-uuid-test'),
}));

vi.mock('../src/sillytavern/chat.js', () => ({
    getCurrentChatId: vi.fn(() => 'chat-id-test'),
}));

vi.mock('../src/features/collections/index.js', () => ({
    dedupeAgainstCoreFacts: vi.fn((retrieved) => retrieved),
    getCollectionMeta: vi.fn(() => ({})),
    setCollectionMeta: vi.fn(),
}));

vi.mock('../src/features/eventbase/eventbase-schema.js', () => ({
    parseEmbedText: vi.fn(() => ({})),
}));

const checkPluginAvailableMock = vi.fn(async () => true);
vi.mock('../src/shared/similharity-plugin.js', () => ({
    checkPluginAvailable: (...a) => checkPluginAvailableMock(...a),
}));

// Permissive log stub: every level is a no-op, predicates return false so the
// debug branches stay quiet. Mocking this avoids loading log.js -> extensions.js
// while STILL requiring the `import { log }` line to exist in the source.
const logMock = vi.hoisted(() => ({ lifecycle: vi.fn(), verbose: vi.fn() }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: {
        enabled: () => false,
        domainEnabled: () => false,
        error: () => {},
        warn: () => {},
        lifecycle: logMock.lifecycle,
        verbose: logMock.verbose,
        trace: () => {},
        domain: () => {},
    },
}));

// SillyTavern modules the feature barrels reach; nothing this test runs uses them. SECRET_KEYS is
// read when embedding/providers.js loads.
vi.mock('../../../../extensions.js', () => ({}));
vi.mock('../../../../../script.js', () => ({}));
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../../../../textgen-settings.js', () => ({}));

import {
    dedupeEventsByIdentity,
    isDuplicateEvent,
    retrieveEvents as retrieveEventsInRun,
    searchArchiveEvents as searchArchiveEventsInRun,
} from '../src/features/eventbase/eventbase-retrieval.js';
import { addIndexedEvents, forgetIndexedEvents, indexCollectionEvents } from '../src/features/eventbase/eventbase-subject-index.js';
import { searchTokens, splitSearchText } from '../src/features/embedding/search-pieces-core.js';
import { getBackend } from '../src/features/vector-backend/backend-registry.js';
import { RunEndedError, startTimedRun } from '../src/shared/timed-run.js';

/** A run with no time limit, as a preview's. */
const searchRun = () => startTimedRun({ name: 'EventBase search', timeLimitMs: null });
/** retrieveEvents in a run of its own; a test that looks at the run passes it. */
const retrieveEvents = params => retrieveEventsInRun({ run: searchRun(), ...params });
/** searchArchiveEvents in a run of its own; a test that looks at the run passes it. */
const searchArchiveEvents = (archives, searchText, topK, settings, run = searchRun()) => searchArchiveEventsInRun(archives, searchText, topK, settings, run);

const baseSettings = {
    vector_backend: 'standard',
    eventbase_retrieval_top_k: 8,
    eventbase_retrieval_min_importance: 1,
};

function makeEvent(i, overrides = {}) {
    return {
        event_id: `evt_${i}`,
        event_type: `type_${i}`,
        text: `Event number ${i} happened in the story.`,
        importance: 5,
        should_persist: false,
        source_window_end: i,
        score: 0.9 - i * 0.01,
        keywords: [`kw${i}`],
        ...overrides,
    };
}

beforeEach(() => {
    queryCollectionMock.mockReset();
    getQueryVectorMock.mockReset();
    getQueryVectorMock.mockImplementation(async (_backend, text) => vectorFor(text));
    checkPluginAvailableMock.mockReset();
    checkPluginAvailableMock.mockResolvedValue(true);
    logMock.lifecycle.mockClear();
    logMock.verbose.mockClear();
});

describe('retrieveEvents', () => {
    it('runs without throwing a ReferenceError (missing-import regression guard)', async () => {
        // THE guard: the original bug threw "ReferenceError: log is not defined"
        // on the first line of the function body. This call would have failed.
        queryCollectionMock.mockResolvedValue({ hashes: [], metadata: [] });

        await expect(retrieveEvents({
            searchText: 'what happened to the hero',
            keywordQuery: 'hero',
            chatLength: 50,
            settings: baseSettings,
            liveCollectionIds: ['standard:vf_eventbase_x'],
            additionalCandidates: [],
            skipLiveQuery: false,
        })).resolves.not.toThrow();
    });

    it('returns the {events, debug} shape', async () => {
        queryCollectionMock.mockResolvedValue({ hashes: [], metadata: [] });

        const result = await retrieveEvents({
            searchText: 'recap',
            keywordQuery: 'recap',
            chatLength: 50,
            settings: baseSettings,
            liveCollectionIds: ['standard:vf_eventbase_x'],
            additionalCandidates: [],
            skipLiveQuery: false,
        });

        expect(result).toBeTypeOf('object');
        expect(Array.isArray(result.events)).toBe(true);
        expect(result.debug).toBeTypeOf('object');
    });

    it('returns ranked events from the live query (non-empty path)', async () => {
        const metadata = [makeEvent(1), makeEvent(2), makeEvent(3)];
        queryCollectionMock.mockResolvedValue({
            hashes: metadata.map(m => m.event_id),
            metadata,
        });

        const { events, debug } = await retrieveEvents({
            searchText: 'story recap',
            keywordQuery: 'story',
            chatLength: 100,
            settings: baseSettings,
            liveCollectionIds: ['standard:vf_eventbase_x'],
            additionalCandidates: [],
            skipLiveQuery: false,
        });

        expect(queryCollectionMock).toHaveBeenCalled();
        expect(events.length).toBeGreaterThan(0);
        expect(debug.rawCount).toBeGreaterThan(0);
    });

    it('embeds each query text once and passes that vector to every collection\'s query', async () => {
        queryCollectionMock.mockResolvedValue({ hashes: [], metadata: [] });

        await retrieveEvents({
            searchText: 'story recap',
            keywordQuery: 'story',
            chatLength: 100,
            settings: baseSettings,
            liveCollectionIds: ['standard:vf_eventbase_a', 'standard:vf_eventbase_b'],
            additionalCandidates: [],
            skipLiveQuery: false,
        });

        // Two query texts × two collections = four queries, but only two embeddings.
        expect(getQueryVectorMock).toHaveBeenCalledTimes(2);
        expect(queryCollectionMock).toHaveBeenCalledTimes(4);
        for (const [, queryText, , , queryVector] of queryCollectionMock.mock.calls) {
            expect(queryVector).toEqual(vectorFor(queryText));
        }
    });

    // The turn needs both texts (D3 of reply-search-steps-and-cancel.md), so no search runs without one of them.
    it('ends the run when a search text fails to embed, and searches nothing', async () => {
        getQueryVectorMock.mockImplementation(async (_backend, text) => {
            if (text === 'story') throw new Error("Query embedding via 'openrouter' failed: 500");
            return vectorFor(text);
        });
        const run = searchRun();

        await expect(retrieveEventsInRun({
            searchText: 'story recap',
            keywordQuery: 'story',
            chatLength: 100,
            settings: baseSettings,
            liveCollectionIds: ['standard:vf_eventbase_a'],
            ownCollectionKey: 'standard:vf_eventbase_a',
            additionalCandidates: [makeEvent(10)],
            skipLiveQuery: false,
            run,
        })).rejects.toThrow("Query embedding via 'openrouter' failed: 500");

        expect(run.endReason()).toMatchObject({ kind: 'step-failed', failedStep: { kind: 'embedding', label: 'embedding the search text' } });
        expect(run.signal.aborted).toBe(true);
    });

    // Searching again fails the same way until the setup is fixed, so the run ends with the error that says what to fix.
    it('ends the run with the setup\'s own error when the texts fail to embed on it, such as a deleted embedding profile', async () => {
        const problem = 'Embedding: its connection profile was deleted in SillyTavern. Choose another on the Core page.';
        getQueryVectorMock.mockRejectedValue(Object.assign(new Error(problem), { code: 'invalid_model_config' }));
        const run = searchRun();

        await expect(retrieveEventsInRun({
            searchText: 'story recap',
            keywordQuery: 'story',
            chatLength: 100,
            settings: baseSettings,
            liveCollectionIds: ['standard:vf_eventbase_a'],
            additionalCandidates: [],
            skipLiveQuery: false,
            run,
        })).rejects.toThrow(problem);

        expect(run.endReason().error).toMatchObject({ code: 'invalid_model_config' });
        expect(queryCollectionMock).not.toHaveBeenCalled();
    });

    it('ends the run when the search of the chat\'s own collection fails', async () => {
        queryCollectionMock.mockImplementation(async (_collectionId, text) => {
            if (text === 'story') throw new Error('Qdrant answered 500');
            return { hashes: [], metadata: [] };
        });
        const run = searchRun();

        await expect(retrieveEventsInRun({
            searchText: 'story recap',
            keywordQuery: 'story',
            chatLength: 100,
            settings: baseSettings,
            liveCollectionIds: ['standard:vf_eventbase_a'],
            ownCollectionKey: 'standard:vf_eventbase_a',
            additionalCandidates: [],
            skipLiveQuery: false,
            run,
        })).rejects.toThrow('Qdrant answered 500');

        expect(run.endReason()).toMatchObject({ kind: 'step-failed', failedStep: { kind: 'database-search', label: 'searching the chat\'s events', detail: 'Standard, which embeds the search text first' } });
    });

    it('counts a failed search of another chat\'s collection, and gives what the rest found', async () => {
        const metadata = [makeEvent(1)];
        queryCollectionMock.mockImplementation(async (collectionId) => {
            if (collectionId === 'standard:vf_eventbase_other') throw new Error('Qdrant answered 500');
            return { hashes: metadata.map(m => m.event_id), metadata };
        });
        const run = searchRun();

        const { events, debug } = await retrieveEventsInRun({
            searchText: 'story recap',
            keywordQuery: 'story',
            chatLength: 100,
            settings: baseSettings,
            liveCollectionIds: ['standard:vf_eventbase_a', 'standard:vf_eventbase_other'],
            ownCollectionKey: 'standard:vf_eventbase_a',
            additionalCandidates: [],
            skipLiveQuery: false,
            run,
        });

        expect(events.map(event => event.event_id)).toEqual(['evt_1']);
        expect(debug.failedSearchCount).toBe(2);
        expect(debug.searchFailureMessage).toBe('Qdrant answered 500');
        expect(run.isCurrent()).toBe(true);
    });

    it('hands each embedding and each search the signal of its step, which the run\'s end fires', async () => {
        queryCollectionMock.mockResolvedValue({ hashes: [], metadata: [] });
        const run = searchRun();

        await retrieveEventsInRun({
            searchText: 'story recap',
            keywordQuery: 'story',
            chatLength: 100,
            settings: baseSettings,
            liveCollectionIds: ['standard:vf_eventbase_a'],
            additionalCandidates: [],
            skipLiveQuery: false,
            run,
        });
        const signals = [
            ...getQueryVectorMock.mock.calls.map(call => call[3].signal),
            ...queryCollectionMock.mock.calls.map(call => call[5].signal),
        ];
        run.end();

        expect(signals).toHaveLength(4);
        for (const signal of signals) expect(signal).toBeInstanceOf(AbortSignal);
        expect(run.finishedSteps().map(step => [step.kind, step.outcome])).toEqual([
            ['embedding', 'ok'], ['embedding', 'ok'], ['database-search', 'ok'], ['database-search', 'ok'],
        ]);
    });

    it('cancels the searches still running when its run ends, and gives nothing', async () => {
        const abortedSignals = [];
        queryCollectionMock.mockImplementation((_collectionId, _text, _topK, _settings, _vector, { signal }) => new Promise((_, reject) => {
            signal.addEventListener('abort', () => {
                abortedSignals.push(signal);
                reject(signal.reason);
            });
        }));
        const run = searchRun();
        const search = retrieveEventsInRun({
            searchText: 'story recap',
            keywordQuery: 'story',
            chatLength: 100,
            settings: baseSettings,
            liveCollectionIds: ['standard:vf_eventbase_a'],
            ownCollectionKey: 'standard:vf_eventbase_a',
            additionalCandidates: [],
            skipLiveQuery: false,
            run,
        });
        await vi.waitFor(() => expect(queryCollectionMock).toHaveBeenCalledTimes(2));

        run.end();

        await expect(search).rejects.toBeInstanceOf(RunEndedError);
        expect(abortedSignals).toHaveLength(2);
        expect(run.finishedSteps().filter(step => step.kind === 'database-search').map(step => step.outcome)).toEqual(['cancelled', 'cancelled']);
    });

    it('counts no failed search when every query text embeds and every query answers', async () => {
        queryCollectionMock.mockResolvedValue({ hashes: [], metadata: [] });

        const { debug } = await retrieveEvents({
            searchText: 'story recap',
            keywordQuery: 'story',
            chatLength: 100,
            settings: baseSettings,
            liveCollectionIds: ['standard:vf_eventbase_a'],
            additionalCandidates: [],
            skipLiveQuery: false,
        });

        expect(debug.failedSearchCount).toBe(0);
        expect(debug.searchFailureMessage).toBe('');
        expect(debug.setupFailureMessage).toBe('');
    });

    it('skips the live query and folds in archive candidates without calling the backend', async () => {
        const archive = [makeEvent(10), makeEvent(11)];

        const { events, debug } = await retrieveEvents({
            searchText: 'recap',
            keywordQuery: 'recap',
            chatLength: 100,
            settings: baseSettings,
            liveCollectionIds: [],
            additionalCandidates: archive,
            skipLiveQuery: true,
        });

        expect(queryCollectionMock).not.toHaveBeenCalled();
        expect(debug.archiveCandidates).toBe(2);
        expect(Array.isArray(events)).toBe(true);
    });

    it('collapses duplicate events (same identity) from several searches into one', async () => {
        // Several searches can surface the SAME stored event.
        // Five identical copies (event_id evt_1, score 0.89) + one distinct event
        // arrive via additionalCandidates. Without identity-dedup the similarity
        // score-override escape hatch (0.89 >= 0.75) lets the duplicates through and
        // the "final" list is mostly one event repeated (observed 2026-06-02).
        const candidates = [
            makeEvent(1), makeEvent(1), makeEvent(1), makeEvent(1), makeEvent(1),
            makeEvent(2),
        ];

        const { events } = await retrieveEvents({
            searchText: 'recap',
            keywordQuery: 'recap',
            chatLength: 100,
            settings: baseSettings,
            liveCollectionIds: [],
            additionalCandidates: candidates,
            skipLiveQuery: true,
        });

        const ids = events.map(e => e.event_id);
        expect(ids.length).toBe(new Set(ids).size);                 // no repeated identity
        expect(ids.filter(id => id === 'evt_1').length).toBe(1);    // the duplicated event appears once
    });

    it('filters out events below minimum importance', async () => {
        const metadata = [
            makeEvent(1, { importance: 9 }),
            makeEvent(2, { importance: 1 }),
        ];
        queryCollectionMock.mockResolvedValue({
            hashes: metadata.map(m => m.event_id),
            metadata,
        });

        const { debug } = await retrieveEvents({
            searchText: 'q',
            keywordQuery: 'q',
            chatLength: 100,
            settings: { ...baseSettings, eventbase_retrieval_min_importance: 5 },
            liveCollectionIds: ['standard:vf_eventbase_x'],
            additionalCandidates: [],
            skipLiveQuery: false,
        });

        // Only the importance-9 event survives the >=5 filter.
        expect(debug.afterImportanceFilter).toBe(1);
    });
});

describe('retrieveEvents: coerced rerank weights (Standard without plugin)', () => {
    it('applies the coerced weights it reports: cosine 0, share redistributed, anchor not overweighted', async () => {
        // Standard without the plugin answers score 0 for every hit (standard.js:
        // `score: m.score || 0` on the native path), so the cosine weight is coerced
        // to 0 upstream and its share redistributed. The JS scoring must apply the
        // SAME coerced weights it reports — before the fix it rebuilt the raw
        // weights from settings, leaving the anchor boost (unscaled) to dominate
        // the capped signal budget (0.45 instead of 1.0).
        checkPluginAvailableMock.mockResolvedValue(false);
        const anchored = makeEvent(1, { event_type: 'anchored', score: 0, importance: 1, should_persist: false, source_window_end: 0, keywords: ['bridge'] });
        const stronger = makeEvent(2, { event_type: 'stronger', score: 0, importance: 9, should_persist: false, source_window_end: 0, keywords: ['harbor'] });
        const metadata = [anchored, stronger];
        queryCollectionMock.mockResolvedValue({ hashes: metadata.map(m => m.event_id), metadata });

        const { events, debug } = await retrieveEvents({
            searchText: 'what happened after the duel',
            keywordQuery: 'the bridge duel',
            chatLength: 100,
            settings: baseSettings,
            liveCollectionIds: ['standard:vf_eventbase_x'],
            additionalCandidates: [],
            skipLiveQuery: false,
        });

        expect(debug.weights.cosine).toBe(0);
        expect(debug.weights.importance).toBeCloseTo(0.20 / 0.45);
        expect(debug.weights.persist).toBeCloseTo(0.15 / 0.45);
        expect(debug.weights.recency).toBeCloseTo(0.10 / 0.45);
        // The anchored event (importance 1) must not outrank the stronger one
        // (importance 9) on the anchor boost alone: with the redistributed
        // weights its signal gap (0.4444 × 0.8 ≈ 0.356) exceeds the 0.20 boost.
        expect(events.map(e => e.event_id)).toEqual(['evt_2', 'evt_1']);
    });
});

describe('retrieveEvents: a one-on-one scene', () => {
    const pair = { names: ['Ray', 'Mira'], spellings: [['Ray'], ['Mira']] };
    const retrieve = settings => {
        const metadata = [
            makeEvent(1, { characters: ['Ray', 'Bo'], event_type: 'travel' }),
            makeEvent(2, { characters: ['Ray', 'Mira'], event_type: 'relationship_change' }),
        ];
        queryCollectionMock.mockResolvedValue({ hashes: metadata.map(m => m.event_id), metadata });
        return retrieveEvents({
            searchText: 'by the fire', keywordQuery: '', chatLength: 100, settings,
            liveCollectionIds: ['standard:vf_eventbase_x'], additionalCandidates: [], skipLiveQuery: false,
        });
    };

    it('lifts the pair\'s shared memories, the more for what binds them', async () => {
        const { events } = await retrieve({ ...baseSettings, _sceneBudget: { pair } });
        expect(events.map(e => e.event_id)).toEqual(['evt_2', 'evt_1']);
        expect(events[0]._pairBoost).toBe(0.2);
        expect(events[1]._pairBoost).toBe(0);
    });

    it('scores as before without a scene budget', async () => {
        const { events } = await retrieve(baseSettings);
        expect(events.map(e => e.event_id)).toEqual(['evt_1', 'evt_2']);
        expect(events[0]._finalScore - events[1]._finalScore).toBeCloseTo(0.55 * 0.01);
    });
});

describe('retrieveEvents: the similarity threshold', () => {
    const qdrantSettings = { ...baseSettings, vector_backend: 'qdrant', eventbase_native_rerank: true };
    const prefetchLimit = baseSettings.eventbase_retrieval_top_k * 2 * 4;
    let backend;

    const retrieve = (settings, liveCollectionIds = ['qdrant:vf_eventbase_x']) => retrieveEvents({
        searchText: 'the duel at the bridge',
        keywordQuery: 'the duel',
        chatLength: 100,
        settings,
        liveCollectionIds,
        additionalCandidates: [],
        skipLiveQuery: false,
    });

    beforeEach(() => {
        const reranked = [1, 2, 3].map(i => makeEvent(i, { rerankApplied: true }));
        backend = {
            hybridQueryWithRerank: vi.fn(async () => ({ hashes: [1, 2, 3], metadata: reranked })),
            queryCollection: vi.fn(async () => ({ hashes: [1, 2], metadata: [{ hash: 1, score: 0.6 }, { hash: 2, score: 0.2 }] })),
        };
        vi.mocked(getBackend).mockResolvedValue(backend);
    });

    afterEach(() => {
        vi.mocked(getBackend).mockResolvedValue(null);
    });

    it('reads re-ranked events\' similarity from a plain search as wide as the re-rank\'s, and drops those below it', async () => {
        const { events } = await retrieve({ ...qdrantSettings, eventbase_score_threshold: 0.3 });
        expect(events.map(event => event.event_id)).toEqual(['evt_1']);
        expect(backend.queryCollection.mock.calls.map(call => call[2])).toEqual([prefetchLimit, prefetchLimit]);
        expect(backend.hybridQueryWithRerank.mock.calls.map(call => call[5])).toEqual([{ prefetchLimit }, { prefetchLimit }]);
    });

    it('emits no rrfScoreScale in rerankParams and keeps re-ranked events without importance/source_window_end', async () => {
        // T1 decomposition (fix round 1): the client sends NO RRF scale — the
        // builtin default 1 applies (see builtin-qdrant.js). This test only
        // pins the JS-side exemption: an event carrying neither importance
        // nor source_window_end survives the pipeline (missing => pass);
        // native-side tolerance is proven by the builtin form test + the
        // real measurement in task-1-report.md.
        const missing = makeEvent(9, { importance: undefined, source_window_end: undefined, should_persist: undefined, rerankApplied: true });
        backend.hybridQueryWithRerank.mockResolvedValue({
            hashes: [9, 1],
            metadata: [missing, makeEvent(1, { rerankApplied: true })],
        });
        const { events } = await retrieve(qdrantSettings);
        const params = backend.hybridQueryWithRerank.mock.calls.map(call => call[4]);
        expect(params.length).toBeGreaterThan(0);
        for (const p of params) expect(Object.hasOwn(p, 'rrfScoreScale')).toBe(false);
        expect(events.map(event => event.event_id)).toContain('evt_9');
    });

    it('adds a one-on-one\'s pair bonus to the server\'s formula score too', async () => {
        backend.hybridQueryWithRerank.mockResolvedValue({
            hashes: [1, 2],
            metadata: [makeEvent(1, { rerankApplied: true }), makeEvent(2, { rerankApplied: true, characters: ['Ray', 'Mira'], event_type: 'betrayal' })],
        });
        const pair = { names: ['Ray', 'Mira'], spellings: [['Ray'], ['Mira']] };
        const { events } = await retrieve({ ...qdrantSettings, _sceneBudget: { pair } });
        expect(events.map(event => event.event_id)).toEqual(['evt_2', 'evt_1']);
        expect(events[0]._finalScore).toBeCloseTo(events[0]._formulaScore + 0.2);
    });

    it('has the server skip every event while Skip visible events covers the whole chat, and none while it is off', async () => {
        const thresholdAt = async (depth, chatLength) => {
            backend.hybridQueryWithRerank.mockClear();
            await retrieveEvents({
                searchText: 'the duel', keywordQuery: 'the duel', chatLength, settings: { ...qdrantSettings, deduplication_depth: depth },
                liveCollectionIds: ['qdrant:vf_eventbase_x'], additionalCandidates: [], skipLiveQuery: false,
            });
            return backend.hybridQueryWithRerank.mock.calls[0][4].visibleThreshold;
        };
        // Below 0 the server reads the skip as off.
        expect(await thresholdAt(50, 24)).toBe(0);
        expect(await thresholdAt(50, 100)).toBe(50);
        expect(await thresholdAt(0, 24)).toBe(-1);
    });

    it('runs no plain search at threshold 0, where every re-ranked event stays', async () => {
        const { events } = await retrieve(qdrantSettings);
        expect(backend.queryCollection).not.toHaveBeenCalled();
        expect(events).toHaveLength(3);
    });

    it('falls back to the plain path when the similarity search fails, which still applies the threshold', async () => {
        backend.queryCollection.mockRejectedValue(new Error('Qdrant answered 500'));
        queryCollectionMock.mockResolvedValue({ hashes: [1, 2], metadata: [makeEvent(1, { score: 0.6 }), makeEvent(2, { score: 0.2 })] });
        const { events } = await retrieve({ ...qdrantSettings, eventbase_score_threshold: 0.3 });
        expect(events.map(event => event.event_id)).toEqual(['evt_1']);
    });

    it('sends Standard\'s query EventBase\'s threshold, never a score_threshold the settings carry', async () => {
        vi.mocked(getBackend).mockResolvedValue(null);
        queryCollectionMock.mockResolvedValue({ hashes: [], metadata: [] });
        await retrieve({ ...baseSettings, score_threshold: 0.25 }, ['standard:vf_eventbase_x']);
        expect(queryCollectionMock.mock.calls.map(call => call[3].score_threshold)).toEqual([0, 0]);
    });
});

describe('a search text over the embedding provider\'s piece size', () => {
    // About 1,200 tokens over llama.cpp's piece size of 500: three pieces or more.
    const longText = Array.from({ length: 12 }, (_, i) => `Paragraph ${i}: ${'Wren carried the lamp up the tower stairs and watched the harbor. '.repeat(6)}`).join('\n');
    const settings = { ...baseSettings, embedding_provider: 'llamacpp' };
    // Every search finds evt_1 and evt_2; the piece holding paragraph 11 finds evt_1 closest.
    const answerEverySearch = () => queryCollectionMock.mockImplementation(async (_collectionId, queryText) => {
        const metadata = [makeEvent(1, { score: queryText.includes('Paragraph 11') ? 0.95 : 0.6 }), makeEvent(2, { score: 0.5 })];
        return { hashes: metadata.map(m => m.event_id), metadata };
    });

    it('searches it in pieces, each embedded once for every collection, and keeps each event once at its best score', async () => {
        answerEverySearch();

        const { events, debug } = await retrieveEvents({
            searchText: longText,
            keywordQuery: 'lamp',
            chatLength: 100,
            settings,
            liveCollectionIds: ['standard:vf_eventbase_a', 'standard:vf_eventbase_b'],
            additionalCandidates: [],
            skipLiveQuery: false,
        });

        const searchedTexts = [...new Set(queryCollectionMock.mock.calls.map(([, queryText]) => queryText))];
        expect(searchedTexts.length).toBeGreaterThanOrEqual(4);   // the keyword and three pieces or more
        for (const text of searchedTexts) expect(searchTokens(text)).toBeLessThanOrEqual(500);
        expect(getQueryVectorMock).toHaveBeenCalledTimes(searchedTexts.length);
        expect(queryCollectionMock).toHaveBeenCalledTimes(searchedTexts.length * 2);
        expect(events.filter(e => e.event_id === 'evt_1')).toHaveLength(1);
        expect(events.find(e => e.event_id === 'evt_1').score).toBe(0.95);
        expect(debug.dualQuery).toBe(true);
    });

    it('searches each archive in pieces, keeping each event once at its best score', async () => {
        answerEverySearch();

        const events = await searchArchiveEvents([{ registryKey: 'standard:vf_archiveevent_a', collectionId: 'vf_archiveevent_a' }], longText, 16, settings);

        expect(queryCollectionMock.mock.calls.length).toBeGreaterThanOrEqual(3);
        expect(events.map(e => e.event_id)).toEqual(['evt_1', 'evt_2']);
        expect(events[0]).toMatchObject({ score: 0.95, _hash: 'evt_1', _sortFrame: 'vf_archiveevent_a' });
    });

    it('searches an archive once with a text within the size', async () => {
        answerEverySearch();

        await searchArchiveEvents([{ registryKey: 'standard:vf_archiveevent_a', collectionId: 'vf_archiveevent_a' }], 'the lamp in the tower', 16, settings);

        expect(queryCollectionMock).toHaveBeenCalledTimes(1);
        expect(queryCollectionMock.mock.calls[0][1]).toBe('the lamp in the tower');
    });
});

describe('eventbase_max_search_pieces', () => {
    // About 3,300 tokens over llama.cpp's piece size of 500: six pieces or more.
    const longText = Array.from({ length: 30 }, (_, i) => `Paragraph ${i}: ${'Wren carried the lamp up the tower stairs and watched the harbor. '.repeat(6)}`).join('\n');
    const settings = { ...baseSettings, embedding_provider: 'llamacpp' };
    const search = (overrides = {}) => retrieveEvents({
        searchText: longText,
        keywordQuery: 'lamp',
        chatLength: 100,
        settings: { ...settings, ...overrides },
        liveCollectionIds: ['standard:vf_eventbase_x'],
        additionalCandidates: [],
        skipLiveQuery: false,
    });
    const searched = () => queryCollectionMock.mock.calls.map(([, queryText]) => queryText);

    beforeEach(() => {
        queryCollectionMock.mockResolvedValue({ hashes: [], metadata: [] });
    });

    const evenlySampled = (pieces, cap) => {
        if (pieces.length <= cap) return [...pieces];
        if (cap === 1) return [pieces[0]];
        return Array.from({ length: cap }, (_, i) => pieces[Math.round((i * (pieces.length - 1)) / (cap - 1))]);
    };

    it('logs how many events are left after the dedups and the trim', async () => {
        await search({});

        const finalLines = logMock.lifecycle.mock.calls.map(call => String(call[0])).filter(line => line.includes('Final events after dedup + trim'));
        expect(finalLines).toHaveLength(1);
        expect(finalLines[0]).toMatch(/^\[EventBase\] Final events after dedup \+ trim: \d+$/);
    });

    it('reads the cap as a whole number of at least 1', async () => {
        const pieces = splitSearchText(longText, 500);

        await search({ eventbase_max_search_pieces: 0 });
        expect(searched()).toEqual(['lamp', pieces[0]]);
        logMock.lifecycle.mockClear();

        queryCollectionMock.mockClear();
        await search({ eventbase_max_search_pieces: '2.7' });
        expect(searched()).toEqual(['lamp', pieces[0], pieces.at(-1)]);
        logMock.lifecycle.mockClear();

        queryCollectionMock.mockClear();
        await search({ eventbase_max_search_pieces: 'none' });
        expect(searched()).toEqual(['lamp', ...evenlySampled(pieces, 4)]);
    });

    it('distributes the kept pieces evenly from start to end over the cap, saying how many were dropped', async () => {
        const pieces = splitSearchText(longText, 500);
        expect(pieces.length).toBeGreaterThan(4);
        const expected = evenlySampled(pieces, 4);

        await search({ eventbase_max_search_pieces: 4 });

        expect(searched()).toEqual(['lamp', ...expected]);
        const droppedLine = logMock.lifecycle.mock.calls.map(([line]) => line).find(line => line.includes('dropped'));
        expect(droppedLine).toContain(`kept 4 evenly spaced pieces, dropped ${pieces.length - 4} piece(s)`);
    });

    it('keeps only the first piece for a cap of 1', async () => {
        const pieces = splitSearchText(longText, 500);
        await search({ eventbase_max_search_pieces: 1 });

        expect(searched()).toEqual(['lamp', pieces[0]]);
    });

    it('applies the cap to each search text, keeping the union of both texts\' pieces', async () => {
        const keywordText = Array.from({ length: 30 }, (_, i) => `Keyword paragraph ${i}: ${'Nora asked about the gate and the keeper of the harbor bell. '.repeat(6)}`).join('\n');
        const keywordPieces = splitSearchText(keywordText, 500);
        const searchPieces = splitSearchText(longText, 500);
        expect(keywordPieces.length).toBeGreaterThan(4);
        expect(searchPieces.length).toBeGreaterThan(4);

        await retrieveEvents({
            searchText: longText,
            keywordQuery: keywordText,
            chatLength: 100,
            settings: { ...settings, eventbase_max_search_pieces: 2 },
            liveCollectionIds: ['standard:vf_eventbase_x'],
            additionalCandidates: [],
            skipLiveQuery: false,
        });

        expect(searched()).toEqual([keywordPieces[0], keywordPieces.at(-1), searchPieces[0], searchPieces.at(-1)]);
    });

    it('leaves a short text as its one piece, unchanged', async () => {
        await retrieveEvents({
            searchText: 'the duel at the bridge',
            keywordQuery: 'duel',
            chatLength: 100,
            settings: { ...settings, eventbase_max_search_pieces: 2 },
            liveCollectionIds: ['standard:vf_eventbase_x'],
            additionalCandidates: [],
            skipLiveQuery: false,
        });

        expect(searched()).toEqual(['duel', 'the duel at the bridge']);
        expect(logMock.lifecycle.mock.calls.map(call => String(call[0])).filter(line => line.includes('was cut to the cap'))).toEqual([]);
    });
});

describe('the archive search in its run', () => {
    const settings = { ...baseSettings, embedding_provider: 'llamacpp' };
    const archives = [
        { registryKey: 'standard:vf_archiveevent_down', collectionId: 'vf_archiveevent_down' },
        { registryKey: 'standard:vf_archiveevent_up', collectionId: 'vf_archiveevent_up' },
    ];

    it('embeds the text once for every archive, and goes on without an archive whose search fails', async () => {
        queryCollectionMock.mockImplementation(async (collectionId) => {
            if (collectionId === 'standard:vf_archiveevent_down') throw new Error('Qdrant answered 500');
            const metadata = [makeEvent(1)];
            return { hashes: metadata.map(m => m.event_id), metadata };
        });
        const run = searchRun();

        const events = await searchArchiveEvents(archives, 'the lamp in the tower', 16, settings, run);

        expect(getQueryVectorMock).toHaveBeenCalledTimes(1);
        expect(queryCollectionMock.mock.calls.map(call => call[4])).toEqual([vectorFor('the lamp in the tower'), vectorFor('the lamp in the tower')]);
        expect(events.map(event => event._sortFrame)).toEqual(['vf_archiveevent_up']);
        expect(run.isCurrent()).toBe(true);
    });

    it('searches no archive with a text that failed to embed, and the run goes on', async () => {
        getQueryVectorMock.mockRejectedValue(new Error("Query embedding via 'llamacpp' failed: 500"));
        const run = searchRun();

        const events = await searchArchiveEvents(archives, 'the lamp in the tower', 16, settings, run);

        expect(queryCollectionMock).not.toHaveBeenCalled();
        expect(events).toEqual([]);
        expect(run.isCurrent()).toBe(true);
        expect(run.finishedSteps().map(step => [step.label, step.outcome])).toEqual([['embedding the search text for the archives', 'failed']]);
    });
});

describe('retrieveEvents event variety', () => {
    const candidates = () => [1, 2, 3, 4].map(i => makeEvent(i, { event_type: 'combat' })).concat(makeEvent(5, { event_type: 'revelation' }));
    const search = settings => retrieveEvents({
        searchText: 'recap', keywordQuery: 'recap', chatLength: 100, settings: { ...baseSettings, eventbase_retrieval_top_k: 4, ...settings },
        liveCollectionIds: [], additionalCandidates: candidates(), skipLiveQuery: true,
    });

    it('gives a repeated type\'s last seat to another type by default', async () => {
        const { events } = await search({});
        expect(events.map(e => e.event_id)).toEqual(['evt_1', 'evt_2', 'evt_3', 'evt_5']);
    });

    it('keeps the top scores at variety 0', async () => {
        const { events } = await search({ eventbase_event_variety: 0 });
        expect(events.map(e => e.event_id)).toEqual(['evt_1', 'evt_2', 'evt_3', 'evt_4']);
    });
});

describe('isDuplicateEvent: normalized comparison (case, accents, merges)', () => {
    const settings = {};
    const ev = (overrides = {}) => ({
        event_type: 'combat',
        characters: ['Aria'],
        source_window_end: 100,
        score: 0.4,
        ...overrides,
    });

    it('recognizes Zoë/Zoe, NFC/NFD and trailing-space spellings as the same cast', () => {
        expect(isDuplicateEvent(ev({ characters: ['Zoe'] }), ev({ characters: ['Zoë'] }), settings)).toBe(true);
        expect(isDuplicateEvent(ev({ characters: ['Zoë'] }), ev({ characters: ['Zoë'] }), settings)).toBe(true);
        expect(isDuplicateEvent(ev({ characters: ['Aria '] }), ev({ characters: ['Aria'] }), settings)).toBe(true);
    });

    it('recognizes Combat/combat as the same type', () => {
        expect(isDuplicateEvent(ev({ event_type: 'Combat' }), ev({ event_type: 'combat' }), settings)).toBe(true);
        expect(isDuplicateEvent(ev({ event_type: 'Combat' }), ev({ event_type: 'travel' }), settings)).toBe(false);
    });

    it('resolves a merged alias to its kept name, without mutating either event', () => {
        const candidate = ev({ characters: ['the Queen'] });
        const accepted = ev({ characters: ['Aria'] });
        expect(isDuplicateEvent(candidate, accepted, settings, { Aria: ['the Queen'] })).toBe(true);
        expect(isDuplicateEvent(candidate, accepted, settings)).toBe(false);
        expect(candidate.characters).toEqual(['the Queen']);
        expect(accepted.characters).toEqual(['Aria']);
    });

    it('treats two empty casts explicitly: same type in one window duplicates, one empty cast does not', () => {
        expect(isDuplicateEvent(ev({ characters: [] }), ev({ characters: [] }), settings)).toBe(true);
        expect(isDuplicateEvent(ev({ characters: [] }), ev({ characters: ['Aria'] }), settings)).toBe(false);
        expect(isDuplicateEvent(ev({ characters: ['Aria'] }), ev({ characters: [] }), settings)).toBe(false);
        // No type and no cast on either side is no evidence of a repeat at all.
        expect(isDuplicateEvent({ characters: [], source_window_end: 100, score: 0.4 }, { characters: [], source_window_end: 100, score: 0.4 }, settings)).toBe(false);
    });

    it('still separates different casts and far-apart windows', () => {
        expect(isDuplicateEvent(ev({ characters: ['Bram'] }), ev({ characters: ['Aria'] }), settings)).toBe(false);
        expect(isDuplicateEvent(ev({ source_window_end: 200 }), ev({ source_window_end: 100 }), settings)).toBe(false);
    });

    it('suppresses an alias duplicate in retrieveEvents when merges are given, stored names unchanged', async () => {
        const kept = {
            event_id: 'a', event_type: 'Combat', characters: ['Aria'],
            source_window_end: 100, importance: 5, score: 0.4, vectorScore: 0.4, text: 'Aria fights',
        };
        const duplicate = {
            event_id: 'b', event_type: 'combat', characters: ['the Queen'],
            source_window_end: 102, importance: 5, score: 0.3, vectorScore: 0.3, text: 'the Queen fights',
        };
        const { events } = await retrieveEvents({
            searchText: 'q',
            keywordQuery: 'q',
            chatLength: 200,
            settings: baseSettings,
            liveCollectionIds: [],
            additionalCandidates: [duplicate, kept],
            skipLiveQuery: true,
            entityMerges: { Aria: ['the Queen'] },
        });
        expect(events.map(e => e.event_id)).toEqual(['a']);
        expect(events[0].characters).toEqual(['Aria']);
    });
});

describe('dedupeEventsByIdentity: normalized identity and best-cosine keeper', () => {
    it('(a) keeps two distinct events whose event_id is ""', () => {
        const first = { event_id: '', text: 'first distinct event', score: 0.9 };
        const second = { event_id: '', text: 'second distinct event', score: 0.8 };

        const deduped = dedupeEventsByIdentity([first, second]);

        expect(deduped).toHaveLength(2);
        expect(deduped.map(e => e.text)).toEqual(['first distinct event', 'second distinct event']);
    });

    it('falls through an empty event_id to _hash: distinct hashes kept, same hash collapsed to the best cosine', () => {
        const first = { event_id: '', _hash: 'h1', text: 'first', score: 0.9, vectorScore: 0.9 };
        const second = { event_id: '', _hash: 'h2', text: 'second', score: 0.8, vectorScore: 0.8 };
        expect(dedupeEventsByIdentity([first, second])).toHaveLength(2);

        const weakCopy = { event_id: '', _hash: 'h1', text: 'first', score: 0.95, vectorScore: 0.3, copy: 'weak' };
        const strongCopy = { event_id: '', _hash: 'h1', text: 'first', score: 0.5, vectorScore: 0.7, copy: 'strong' };
        expect(dedupeEventsByIdentity([weakCopy, strongCopy])).toEqual([strongCopy]);
    });

    it('(b) keeps the best-cosine copy in the A1 blend, not the best blended score', () => {
        // A1 blended score = 0.5*cos + 0.5*BM25norm: the low-cosine copy wins
        // .score through its BM25 term, the high-cosine copy must be the keeper.
        const lowCosine = { event_id: 'evt_a1', score: 0.5 * 0.6 + 0.5 * 1.0, vectorScore: 0.6, copy: 'low-cosine' };
        const highCosine = { event_id: 'evt_a1', score: 0.5 * 0.9 + 0.5 * 0.0, vectorScore: 0.9, copy: 'high-cosine' };

        expect(dedupeEventsByIdentity([lowCosine, highCosine])).toEqual([highCosine]);
    });

    it('(c) collapses _hash 123 (number) and "123" (string) to one copy', () => {
        const numeric = { _hash: 123, score: 0.4, vectorScore: 0.4, copy: 'numeric' };
        const stringy = { _hash: '123', score: 0.9, vectorScore: 0.9, copy: 'string' };

        const deduped = dedupeEventsByIdentity([numeric, stringy]);

        expect(deduped).toHaveLength(1);
        expect(deduped[0]).toBe(stringy);
    });

    it('collapses event_id 7 (number) and "7" (string) to one copy', () => {
        const numeric = { event_id: 7, score: 0.9, vectorScore: 0.9, copy: 'numeric' };
        const stringy = { event_id: '7', score: 0.4, vectorScore: 0.4, copy: 'string' };

        const deduped = dedupeEventsByIdentity([numeric, stringy]);

        expect(deduped).toHaveLength(1);
        expect(deduped[0]).toBe(numeric);
    });
});

describe('optional scene recall among eligible live candidates', () => {
    const own = 'standard:vf_eventbase_x';
    const sourceChat = Array.from({ length: 111 }, (_, i) => ({ hash: String(1000 + i) }));
    const first = makeEvent(40, { score: 0.99 });
    const second = makeEvent(41, { score: 0.96 });
    const pending = makeEvent(2, {
        score: 0.5, open_threads: ['Rendre la boussole à Ana'], keywords: ['boussole'], characters: ['Ana'],
        source_window_start: 1, source_message_hashes: [1001, 1002], source_message_ids: [1, 2],
        DateTime: '1620-06-15T10:00:00Z', real_world_date: '2026-01-03T22:00:00Z',
    });
    const query = 'Ana attend toujours sa boussole ?';
    const search = async ({ candidate = pending, text = query, settings = {}, ...params } = {}) => {
        queryCollectionMock.mockResolvedValue({ hashes: [40, 41, 2], metadata: [first, second, candidate] });
        return retrieveEvents({
            searchText: text, keywordQuery: text, chatLength: sourceChat.length, sourceChat,
            liveCollectionIds: [own], ownCollectionKey: own,
            settings: { ...baseSettings, eventbase_retrieval_top_k: 2, eventbase_thread_recall: true, ...settings },
            ...params,
        });
    };
    beforeEach(() => indexCollectionEvents(own, [first, second, pending]));
    afterEach(() => forgetIndexedEvents(own, null));

    it('can promote one old debt without touching the strongest hit or requesting another search', async () => {
        const { events, debug } = await search();
        expect(events.map(e => e.event_id)).toEqual([first.event_id, pending.event_id]);
        expect(events[1]._recallReason).toBe('thread');
        expect(debug.sceneRecall).toEqual({ reason: 'thread', promoted: true });
        expect(queryCollectionMock).toHaveBeenCalledTimes(1);
        expect(pending._recallReason).toBeUndefined();
    });

    it('ties promotion to a pending indexed label, including across a deleted resolution', async () => {
        addIndexedEvents(own, [{ event_id: 'paid', source_window_start: 76, source_window_end: 76, source_message_ids: [76], source_message_hashes: [1076], resolved_threads: pending.open_threads }]);
        expect((await search()).events[1].event_id).toBe(second.event_id);
        forgetIndexedEvents(own, ['paid']);
        expect((await search()).events[1]._recallReason).toBe('thread');
        forgetIndexedEvents(own, [pending.event_id]);
        expect((await search()).events[1].event_id).toBe(second.event_id);
    });

    it.each([
        { text: 'Ana entre dans la cour.' },
        { settings: { eventbase_thread_recall: false } },
        { sourceChat: [{}, { hash: 9999 }, { hash: 1002 }] },
        { sourceChat: null },
        { candidate: { ...pending, informed_characters: ['Ana'] } },
        { candidate: { ...pending, source_message_hashes: [1001] } },
        { candidate: { ...pending, importance: 1 }, settings: { eventbase_retrieval_min_importance: 4 } },
        { skipContextDedup: true },
        { ownCollectionKey: 'standard:other' },
    ])('leaves the ranking alone when eligibility or relevance is missing (case %#)', async params => {
        const { events, debug } = await search(params);
        expect(debug.sceneRecall).toBeUndefined();
        expect(events.map(e => e.event_id)).toEqual([first.event_id, second.event_id]);
    });

    it('only accepts an unambiguous in-story date and preserves the original timezone date', async () => {
        const settings = { eventbase_thread_recall: false, eventbase_date_recall: true };
        const candidate = { ...pending, DateTime: '1620-06-15T23:15:00-03:00' };
        const { events } = await search({ candidate, text: 'Et le 1620-06-15 ?', settings });
        expect(events[1]._recallReason).toBe('date');
        for (const text of ['2026-01-03', '1620-06-15 ou 1620-06-16', 'Hier', '1620-06-16']) {
            expect((await search({ candidate, text, settings })).debug.sceneRecall).toBeUndefined();
        }
    });
});
