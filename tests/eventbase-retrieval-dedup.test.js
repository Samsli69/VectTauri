/**
 * EventBase duplicate suppression reads the RAW similarity: `eventSimilarityOf` (cosine
 * `vectorScore` first, `.score` only when no raw value is present), never a fused blend,
 * a formula score or an anchor boost. A high fused `.score` with a low raw similarity stays
 * a duplicate; a genuinely high raw similarity still escapes. Native formula and mixed
 * paths keep their existing rule (the override does not judge formula scores).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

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
    getChatUUID: vi.fn(() => 'chat-dedup-uuid'),
}));
vi.mock('../src/sillytavern/chat.js', () => ({ getCurrentChatId: vi.fn(() => 'chat-dedup-id') }));
vi.mock('../src/features/collections/index.js', () => ({
    dedupeAgainstCoreFacts: vi.fn((retrieved) => retrieved),
    getCollectionMeta: vi.fn(() => ({})),
    setCollectionMeta: vi.fn(),
}));
vi.mock('../src/features/eventbase/eventbase-schema.js', () => ({ parseEmbedText: vi.fn(() => ({})) }));
vi.mock('../src/shared/similharity-plugin.js', () => ({ checkPluginAvailable: vi.fn(async () => true) }));

const logState = vi.hoisted(() => ({ enabled: false, verbose: vi.fn() }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: {
        enabled: () => logState.enabled,
        domainEnabled: () => false,
        verbose: (...a) => logState.verbose(...a),
        lifecycle: () => {}, trace: () => {}, warn: () => {}, error: () => {}, domain: () => {},
    },
}));
vi.mock('../../../../extensions.js', () => ({}));
vi.mock('../../../../../script.js', () => ({}));
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../../../../textgen-settings.js', () => ({}));

import { isDuplicateEvent, retrieveEvents as retrieveEventsInRun } from '../src/features/eventbase/eventbase-retrieval.js';
import { startTimedRun } from '../src/shared/timed-run.js';

const retrieveEvents = params => retrieveEventsInRun({ run: startTimedRun({ name: 'EventBase search', timeLimitMs: null }), ...params });
const settings = { eventbase_dedup_window_gap: 10 };
const pair = (candidate = {}, accepted = {}, shared = {}) => [
    {
        event_type: 'combat', characters: ['Aria'], source_window_end: 100,
        score: 0.4, vectorScore: 0.4, ...accepted, ...shared,
    },
    {
        event_type: 'combat', characters: ['Aria'], source_window_end: 102,
        score: 0.4, vectorScore: 0.4, ...candidate, ...shared,
    },
];

beforeEach(() => {
    logState.enabled = false;
    logState.verbose.mockClear();
});

describe('isDuplicateEvent reads raw similarity', () => {
    it('keeps a duplicate when the fused score is high but the raw vectorScore is low', () => {
        const [accepted, candidate] = pair({ score: 0.95, vectorScore: 0.3 }, { score: 0.6, vectorScore: 0.6 });
        expect(isDuplicateEvent(candidate, accepted, settings)).toBe(true);
    });

    it('lets an event escape when its raw vectorScore is high, whatever the fused score says', () => {
        const [accepted, candidate] = pair({ score: 0.2, vectorScore: 0.9 }, { score: 0.5, vectorScore: 0.5 });
        expect(isDuplicateEvent(candidate, accepted, settings)).toBe(false);
        expect(logState.verbose.mock.calls.some(([line]) => String(line).includes('ESCAPED dedup') && String(line).includes('sim=0.900'))).toBe(true);
        expect(logState.verbose.mock.calls.some(([line]) => String(line).includes('sim=0.200'))).toBe(false);
    });

    it('falls back to score only when there is no vectorScore', () => {
        const [accepted, below] = pair({ score: 0.5, vectorScore: undefined }, { score: 0.6, vectorScore: 0.6 });
        expect(isDuplicateEvent(below, accepted, settings)).toBe(true);
        const [accepted2, above] = pair({ score: 0.9, vectorScore: undefined }, { score: 0.6, vectorScore: 0.6 });
        expect(isDuplicateEvent(above, accepted2, settings)).toBe(false);
    });

    it('is not swayed by an anchor boost or a final score', () => {
        const [accepted, candidate] = pair(
            { score: 0.95, vectorScore: 0.3, _anchorBoost: 0.5, _finalScore: 0.9 },
            { score: 0.7, vectorScore: 0.7, _anchorBoost: 0.2, _finalScore: 0.5 },
        );
        expect(isDuplicateEvent(candidate, accepted, settings)).toBe(true);
    });

    it('leaves the native formula path and mixed native/JS pairs on the existing rule', () => {
        const [nativeAccepted, nativeCandidate] = pair(
            { _rerankApplied: true, score: 0.95, vectorScore: undefined },
            { _rerankApplied: true, score: 0.95, vectorScore: undefined },
        );
        expect(isDuplicateEvent(nativeCandidate, nativeAccepted, settings)).toBe(true);
        const [jsAccepted, nativeMixed] = pair(
            { _rerankApplied: false, score: 0.4, vectorScore: 0.4 },
            { _rerankApplied: true, score: 0.95, vectorScore: undefined },
        );
        expect(isDuplicateEvent(nativeMixed, jsAccepted, settings)).toBe(true);
        const [nativeAccepted2, jsMixed] = pair(
            { _rerankApplied: true, score: 0.95, vectorScore: undefined },
            { _rerankApplied: false, score: 0.2, vectorScore: 0.99 },
        );
        expect(isDuplicateEvent(jsMixed, nativeAccepted2, settings)).toBe(true);
    });
});

describe('retrieveEvents dedup and its log use the raw similarity', () => {
    const base = {
        vector_backend: 'standard', eventbase_retrieval_top_k: 8, eventbase_retrieval_min_importance: 1,
        eventbase_event_variety: 0, eventbase_anchor_boost: 0,
        eventbase_rerank_w_cosine: 0, eventbase_rerank_w_importance: 1, eventbase_rerank_w_persist: 0, eventbase_rerank_w_recency: 0,
    };
    const event = (id, fields = {}) => ({
        event_id: id, event_type: 'combat', characters: ['Aria'], source_window_end: 100,
        importance: 5, score: 0.4, vectorScore: 0.4, text: id, keywords: [], ...fields,
    });
    const search = async (candidates, overrides = {}) => retrieveEvents({
        searchText: 'what happened', keywordQuery: 'what happened', chatLength: 200,
        settings: { ...base, ...overrides }, liveCollectionIds: [], additionalCandidates: candidates, skipLiveQuery: true,
    });

    it('suppresses a duplicate with a high fused score and a low vectorScore, and logs the raw value', async () => {
        logState.enabled = true;
        const { events } = await search([
            event('accepted', { importance: 9, score: 0.7, vectorScore: 0.7 }),
            event('candidate', { importance: 5, score: 0.95, vectorScore: 0.3 }),
        ]);
        expect(events.map(e => e.event_id)).toEqual(['accepted']);
        const suppressed = logState.verbose.mock.calls.map(([line]) => String(line)).filter(line => line.includes('suppressed'));
        expect(suppressed).toHaveLength(1);
        expect(suppressed[0]).toMatch(/sim=0\.300/);
        expect(suppressed[0]).not.toMatch(/sim=0\.950/);
    });

    it('lets a candidate with a high raw similarity escape, and logs that raw value', async () => {
        logState.enabled = true;
        const { events } = await search([
            event('accepted', { importance: 9, score: 0.5, vectorScore: 0.5 }),
            event('candidate', { importance: 5, score: 0.2, vectorScore: 0.9 }),
        ]);
        expect(events.map(e => e.event_id)).toEqual(['accepted', 'candidate']);
        const escaped = logState.verbose.mock.calls.map(([line]) => String(line)).filter(line => line.includes('ESCAPED dedup'));
        expect(escaped).toHaveLength(1);
        expect(escaped[0]).toMatch(/sim=0\.900/);
        expect(escaped[0]).not.toMatch(/sim=0\.200/);
    });

    it('does not let an anchor boost turn a raw-similarity duplicate into an escape', async () => {
        const { events } = await search([
            event('accepted', { importance: 9, score: 0.7, vectorScore: 0.7, keywords: ['nora'] }),
            event('candidate', { importance: 5, score: 0.95, vectorScore: 0.3, keywords: ['nora'] }),
        ], { eventbase_anchor_boost: 0.5 });
        expect(events).toHaveLength(1);
        expect(events[0].event_id).toBe('accepted');
    });

    it('keeps two distinct events of one type when the candidate raw similarity is high', async () => {
        const { events } = await search([
            event('a', { importance: 9, score: 0.5, vectorScore: 0.5 }),
            event('b', { importance: 5, score: 0.2, vectorScore: 0.9 }),
            event('c', { importance: 4, score: 0.2, vectorScore: 0.1, source_window_end: 104 }),
        ]);
        expect(events.map(e => e.event_id).sort()).toEqual(['a', 'b']);
        expect(events.some(e => e.event_id === 'c')).toBe(false);
    });
});
