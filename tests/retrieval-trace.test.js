/**
 * Retrieval Inspector tests: trace builder (status assignment, caps, robustness),
 * the last-trace-per-chat store, and proof that the live retrieveEvents
 * (src/features/eventbase/eventbase-retrieval.js) returns identical events with the
 * inspector on or off and records a trace only when it is on. Mocks mirror
 * eventbase-retrieval.test.js.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const queryCollectionMock = vi.fn();
vi.mock('../src/features/vector-backend/vector-api.js', () => ({
    queryCollection: (...a) => queryCollectionMock(...a),
    getQueryVector: vi.fn(async (_b, text) => [text.length, 0.5]),
}));
vi.mock('../src/features/vector-backend/backend-registry.js', () => ({
    getBackendForCollection: vi.fn(async () => null),
    getBackend: vi.fn(async () => null),
}));
vi.mock('../src/shared/collection-ids.js', () => ({
    parseRegistryKey: vi.fn((id) => ({ backend: null, collectionId: id })),
    resolveBackendForCollection: vi.fn((id) => ({ backend: id.includes(':') ? id.split(':')[0] : null, collectionId: id })),
    getChatUUID: vi.fn(() => globalThis.SillyTavern?.getContext?.()?.chatMetadata?.integrity ?? ''),
}));
vi.mock('../src/sillytavern/chat.js', () => ({
    getCurrentChatId: vi.fn(() => undefined),
}));
vi.mock('../src/features/collections/index.js', () => ({
    dedupeAgainstCoreFacts: vi.fn((retrieved) => retrieved),
    getCollectionMeta: vi.fn(() => ({})),
    setCollectionMeta: vi.fn(),
}));
vi.mock('../src/features/eventbase/eventbase-schema.js', () => ({ parseEmbedText: vi.fn(() => ({})) }));
vi.mock('../src/shared/similharity-plugin.js', () => ({ checkPluginAvailable: vi.fn(async () => true) }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: {
        enabled: () => false, domainEnabled: () => false,
        error: () => {}, warn: () => {}, lifecycle: () => {}, verbose: () => {}, trace: () => {}, domain: () => {},
    },
}));
vi.mock('../src/sillytavern/vecttauri-popup.js', () => ({ openVectTauriPopup: vi.fn(async () => {}) }));
vi.mock('../../../../extensions.js', () => ({}));
vi.mock('../../../../../script.js', () => ({}));
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../../../../textgen-settings.js', () => ({}));

import {
    buildRetrievalTrace, recordRetrievalTrace, getLastRetrievalTrace, clearRetrievalTraces,
    isInspectorEnabled, MAX_CANDIDATES, MAX_SUMMARY_CHARS, TRACE_STATUS,
} from '../src/shared/retrieval-trace.js';
import { retrieveEvents } from '../src/features/eventbase/eventbase-retrieval.js';
import { renderTraceRows } from '../src/features/vecttauri/retrieval-inspector.js';
import { startTimedRun } from '../src/shared/timed-run.js';

const ev = (i, extra = {}) => ({ event_id: `e${i}`, summary: `summary ${i}`, importance: 5, _finalScore: 1 - i * 0.01, ...extra });

describe('buildRetrievalTrace', () => {
    it('assigns a status to every pipeline stage', () => {
        const inj = ev(1), topk = ev(2), dup = ev(3), ctx = ev(4), lowImp = ev(5, { importance: 1 });
        const trace = buildRetrievalTrace({
            queryText: 'q', backend: 'qdrant',
            rejected: [lowImp],
            scored: [inj, topk, dup, ctx],
            deduped: [inj, topk, ctx],
            contextDeduped: [inj, topk],
            final: [inj],
        });
        const by = Object.fromEntries(trace.candidates.map(c => [c.key, c]));
        expect(by.e1.status).toBe(TRACE_STATUS.INJECTED);
        expect(by.e2.status).toBe(TRACE_STATUS.BELOW_TOP_K);
        expect(by.e3.status).toBe(TRACE_STATUS.DEDUPED);
        expect(by.e4.status).toBe(TRACE_STATUS.FILTERED_OTHER);
        expect(by.e5.status).toBe(TRACE_STATUS.BELOW_MIN_IMPORTANCE);
        expect(by.e1.rank).toBe(1);
        expect(by.e5.rank).toBeNull();
        expect(trace.injectedCount).toBe(1);
        expect(trace.rerank).toBe('js');
    });

    it('marks an event that gave its seat to Event variety apart from one that scored too low', () => {
        const seated = ev(1), ceded = ev(2), varied = ev(3), low = ev(4);
        const trace = buildRetrievalTrace({
            rejected: [],
            scored: [seated, ceded, varied, low],
            deduped: [seated, ceded, varied, low],
            contextDeduped: [seated, ceded, varied, low],
            final: [seated, varied],
            ceded: [ceded],
        });
        const by = Object.fromEntries(trace.candidates.map(c => [c.key, c]));
        expect(by.e2.status).toBe(TRACE_STATUS.CEDED_TO_VARIETY);
        expect(by.e2.note).toMatch(/Event variety/);
        expect(by.e4.status).toBe(TRACE_STATUS.BELOW_TOP_K);
    });

    it('distinguishes a thread recall from a diversity replacement', () => {
        const first = ev(1), displaced = ev(2), recalled = ev(3, { _recallReason: 'thread' });
        const scored = [first, displaced, recalled];
        const trace = buildRetrievalTrace({
            rejected: [], scored, deduped: scored, contextDeduped: scored, displaced, final: [first, recalled],
        });
        expect(trace.candidates[1].status).toBe(TRACE_STATUS.CEDED_TO_RECALL);
        expect(trace.candidates[2]).toMatchObject({ status: TRACE_STATUS.INJECTED, note: 'Matched a pending thread' });
    });

    it('marks an event left out because it is already a Core Fact', () => {
        const kept = ev(1), pinned = ev(2), low = ev(3);
        const trace = buildRetrievalTrace({
            rejected: [],
            scored: [kept, pinned, low],
            deduped: [kept, pinned, low],
            contextDeduped: [kept, pinned, low],
            coreDeduped: [kept, low],
            final: [kept],
        });
        const by = Object.fromEntries(trace.candidates.map(c => [c.key, c]));
        expect(by.e2.status).toBe(TRACE_STATUS.ALREADY_CORE_FACT);
        expect(by.e3.status).toBe(TRACE_STATUS.BELOW_TOP_K);
    });

    it('caps candidates and truncates strings', () => {
        const many = Array.from({ length: 100 }, (_, i) => ev(i, { summary: 'x'.repeat(500) }));
        const trace = buildRetrievalTrace({
            queryText: 'q'.repeat(1000), rejected: [], scored: many, deduped: many, contextDeduped: many, final: many.slice(0, 5),
        });
        expect(trace.candidates).toHaveLength(MAX_CANDIDATES);
        expect(trace.totalCandidates).toBe(100);
        expect(trace.truncated).toBe(true);
        expect(trace.candidates[0].summary.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
        expect(trace.query.length).toBeLessThanOrEqual(300);
    });

    it('reports native rerank and carries components', () => {
        const e = ev(1, { _rerankApplied: true, score: 0.9 });
        const comps = new WeakMap([[e, { formula: 0.9, anchor: 0.2 }]]);
        const trace = buildRetrievalTrace({ rejected: [], scored: [e], deduped: [e], contextDeduped: [e], final: [e], components: comps });
        expect(trace.rerank).toBe('native');
        expect(trace.candidates[0].components).toEqual({ formula: 0.9, anchor: 0.2 });
        expect(trace.candidates[0].cosine).toBeNull();
    });

    it('never throws on malformed input', () => {
        expect(buildRetrievalTrace(undefined)).toBeNull();
        expect(buildRetrievalTrace({})).toBeNull();
        expect(buildRetrievalTrace({ rejected: 1, scored: [], deduped: [], contextDeduped: [], final: [] })).toBeNull();
        const weird = [null, 5, 'x', { summary: { toString() { throw new Error('boom'); } } }];
        expect(() => buildRetrievalTrace({ rejected: weird, scored: weird, deduped: weird, contextDeduped: weird, final: weird })).not.toThrow();
    });
});

describe('trace store and setting', () => {
    beforeEach(() => clearRetrievalTraces());

    it('keeps only the last trace per chat', () => {
        recordRetrievalTrace('chatA', { ts: 1 });
        recordRetrievalTrace('chatA', { ts: 2 });
        recordRetrievalTrace('chatB', { ts: 3 });
        expect(getLastRetrievalTrace('chatA').ts).toBe(2);
        expect(getLastRetrievalTrace('chatB').ts).toBe(3);
        expect(getLastRetrievalTrace('none')).toBeNull();
    });

    it('bounds the number of chats held', () => {
        for (let i = 0; i < 25; i++) recordRetrievalTrace(`c${i}`, { ts: i });
        expect(getLastRetrievalTrace('c0')).toBeNull();
        expect(getLastRetrievalTrace('c24').ts).toBe(24);
    });

    it('recording a null trace or odd chat id does not throw', () => {
        expect(() => recordRetrievalTrace(undefined, null)).not.toThrow();
        expect(() => recordRetrievalTrace(undefined, { ts: 1 })).not.toThrow();
    });

    it('is enabled by default and disabled only by an explicit false', () => {
        expect(isInspectorEnabled({})).toBe(true);
        expect(isInspectorEnabled(undefined)).toBe(true);
        expect(isInspectorEnabled({ eventbase_inspector_enabled: false })).toBe(false);
    });
});

describe('retrieveEvents integration', () => {
    const CHAT = 'chat-inspector';
    const run = (settings) => retrieveEvents({
        searchText: 'what happened to the hero', keywordQuery: 'hero', chatLength: 50,
        settings: { vector_backend: 'standard', eventbase_retrieval_top_k: 2, eventbase_retrieval_min_importance: 3, ...settings },
        liveCollectionIds: ['standard:vf_eventbase_x'], additionalCandidates: [], skipLiveQuery: false,
        run: startTimedRun({ name: 'EventBase search', timeLimitMs: null }),
    });

    beforeEach(() => {
        clearRetrievalTraces();
        globalThis.SillyTavern = { getContext: () => ({ chatMetadata: { integrity: CHAT } }) };
        queryCollectionMock.mockReset();
        const metadata = [1, 2, 3, 4].map(i => ({
            event_id: `evt_${i}`, event_type: `type_${i}`, text: `Event ${i}`, importance: i === 4 ? 1 : 6,
            should_persist: false, source_window_end: i * 30, score: 0.9 - i * 0.1, keywords: [], characters: [`c${i}`],
        }));
        queryCollectionMock.mockImplementation(async () => ({ hashes: metadata.map((_, i) => `h${i}`), metadata: metadata.map(m => ({ ...m })) }));
    });

    afterEach(() => { delete globalThis.SillyTavern; });

    it('returns identical events with the inspector on or off', async () => {
        const on = await run({ eventbase_inspector_enabled: true });
        const off = await run({ eventbase_inspector_enabled: false });
        expect(on.events).toEqual(off.events);
        expect(on.events.length).toBe(2);
    });

    it('records no trace when the inspector is off', async () => {
        await run({ eventbase_inspector_enabled: false });
        expect(getLastRetrievalTrace(CHAT)).toBeNull();
    });

    it('records the open chat\'s trace, each candidate with its status, when on', async () => {
        await run({});
        const trace = getLastRetrievalTrace(CHAT);
        expect(trace).not.toBeNull();
        const byKey = Object.fromEntries(trace.candidates.map(c => [c.key, c.status]));
        expect(byKey.evt_1).toBe('injected');
        expect(byKey.evt_2).toBe('injected');
        expect(byKey.evt_3).toBe('below_top_k');
        expect(byKey.evt_4).toBe('below_min_importance');
        expect(trace.candidates[0].components).toHaveProperty('cosine');
    });

    /** Two events of one type ahead of a third of another type, scores close enough for variety to reorder them. */
    const repeatTypeMetadata = () => [1, 2, 3].map(i => ({
        event_id: `evt_${i}`, event_type: i === 3 ? 'revelation' : 'combat', text: `Event ${i}`, importance: 6,
        should_persist: false, source_window_end: i * 30, score: 0.9 - i * 0.05, keywords: [], characters: [`c${i}`],
    }));

    it('marks the repeat that gave its seat to another event type as ceded to Event variety', async () => {
        const metadata = repeatTypeMetadata();
        queryCollectionMock.mockImplementation(async () => ({ hashes: metadata.map((_, i) => `h${i}`), metadata: metadata.map(m => ({ ...m })) }));
        await run({ eventbase_event_variety: 0.5 });
        const byKey = Object.fromEntries(getLastRetrievalTrace(CHAT).candidates.map(c => [c.key, c.status]));
        expect(byKey.evt_3).toBe('injected');
        expect([byKey.evt_1, byKey.evt_2].sort()).toEqual(['ceded_to_variety', 'injected']);
    });

    it('cedes no seat when Event variety is 0', async () => {
        const metadata = repeatTypeMetadata();
        queryCollectionMock.mockImplementation(async () => ({ hashes: metadata.map((_, i) => `h${i}`), metadata: metadata.map(m => ({ ...m })) }));
        await run({ eventbase_event_variety: 0 });
        const byKey = Object.fromEntries(getLastRetrievalTrace(CHAT).candidates.map(c => [c.key, c.status]));
        expect(byKey).toEqual({ evt_1: 'injected', evt_2: 'injected', evt_3: 'below_top_k' });
    });
});

describe('retrieval inspector rows', () => {
    it('shows the Event variety and Core Fact reasons in plain words', () => {
        const html = renderTraceRows({
            candidates: [
                { key: 'a', summary: 'ceded', status: 'ceded_to_variety', rank: 2 },
                { key: 'b', summary: 'pinned', status: 'already_core_fact', rank: 3 },
            ],
        });
        expect(html).toContain('Gave its seat to another event type (Event variety)');
        expect(html).toContain('Already a Core Fact');
        expect(html).not.toContain('Below top-K');
    });
});

it('simulates known similarities before applying the display filter without rewriting the trace', () => {
    const candidates = [
        { rank: 1, status: 'injected', cosine: 0.4, summary: 'A' },
        { rank: 2, status: 'below_top_k', cosine: 0.7, summary: 'B' },
        { rank: 3, status: 'deduped', cosine: 1, summary: 'C' },
        { rank: 4, status: 'injected', cosine: null, summary: 'D' },
    ];
    const html = renderTraceRows({ candidates }, { strategy: 'cosine', onlyDropped: true });
    expect(html).toContain('2 → 1');
    expect(html).not.toContain('3 →');
    expect(candidates[0].rank).toBe(1);
});
