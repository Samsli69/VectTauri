import { describe, it, expect, vi } from 'vitest';
vi.mock('../src/sillytavern/log.js', () => ({
    log: { enabled: () => false, domainEnabled: () => false, verbose: vi.fn(), lifecycle: vi.fn(), trace: vi.fn() },
}));
import { formatRetrievedMemories } from '../src/features/eventbase/eventbase-memory-block.js';

const long = 'Ana and Bo argue at length about the bridge toll, the ferry, the old debts and the weather. '.repeat(30);
const events = Array.from({ length: 10 }, (_, i) => ({
    event_id: `e${i}`, source_window_end: i * 4, event_type: 'dialogue_significant', text: `${i}: ${long}`,
    summary: `${i}: ${long}`, importance: 6, score: 0.5, characters: ['Ana', 'Bo'],
}));
const settings = { eventbase_adaptive_budget: true, eventbase_injection_format: 'jsonarray' };
const budget = factor => ({
    contextSize: 65536, fixed: null, baseTokens: 9830, factor, profile: 'continuity', reasons: [],
    totalBytes: Math.floor(9830 * factor) * 3, allocate: false, caps: null,
});
const render = extra => formatRetrievedMemories({ events, contextSize: 65536, ...extra });

describe('memory block under a scene budget', () => {
    it('applies the profile to shared retrieval even with adaptive trimming off', () => {
        const profile = { ...budget(1), contextProfile: 8, allocate: true, caps: { eventBase: 1500 } };
        const result = render({
            settings: { ...settings, eventbase_adaptive_budget: false, _sceneBudget: profile },
            shared: { usedBytes: 0 }, topSimilarity: 0.99,
        });
        expect(result.selectedEvents).toEqual([events[0]]);
    });

    it('keeps fewer events in a continuous scene than in a recall', () => {
        const quiet = render({ settings: { ...settings, _sceneBudget: budget(0.6) } });
        const recall = render({ settings: { ...settings, _sceneBudget: budget(1.5) } });
        expect(quiet.includedCount).toBeLessThan(recall.includedCount);
        expect(new TextEncoder().encode(quiet.text).length).toBeLessThanOrEqual(Math.floor(3500 * 0.6) * 3);
    });

    it('gives the event share a bonus for a strong match', () => {
        const plain = render({ settings: { ...settings, _sceneBudget: budget(1) }, topSimilarity: 0.4 });
        const strong = render({ settings: { ...settings, _sceneBudget: budget(1) }, topSimilarity: 0.9 });
        expect(strong.includedCount).toBeGreaterThan(plain.includedCount);
    });

    it('formats exactly as before without a scene budget', () => {
        const before = render({ settings });
        expect(render({ settings, topSimilarity: 0.9 })).toEqual(before);
    });
});

it('limits social cues to observed memories from the active branch and keeps cached events clean', async () => {
    const { hashSourceMessage } = await import('../src/features/eventbase/eventbase-message-hash.js');
    const message = { name: 'Ana', mes: 'I trust you.' };
    const sourceChat = [message];
    const event = {
        event_id: 'pair', _sortFrame: 'mine', characters: ['Ana', 'Bo'], event_type: 'relationship_change',
        source_window_start: 0, source_window_end: 0, source_message_ids: [0],
        source_message_hashes: [String(hashSourceMessage(message))], state_basis: 'observed', text: 'Ana trusts Bo.',
    };
    const draw = (changes, enabled = true) => formatRetrievedMemories({
        events: [{ ...event, ...changes }], ownCollection: { collectionId: 'mine', registryKey: 'qdrant:mine' },
        sourceChat, settings: { eventbase_state_hints: enabled },
    }).text;
    expect(draw({})).toContain('Ana → Bo: Trust then');
    expect(draw({ informed_characters: ['Bo'] })).toContain('Informed then: Bo.');
    expect(draw({ state_basis: 'report' })).not.toContain('Reciprocity');
    expect(draw({ _sortFrame: 'other' })).not.toContain('Reciprocity');
    expect(draw({}, false)).not.toContain('Reciprocity');
    sourceChat[0] = { ...message, mes: 'I doubt it.' };
    expect(draw({})).not.toContain('Reciprocity');
});

describe('RP recall after a rewind', () => {
    const ownCollection = { collectionId: 'c', registryKey: 'qdrant:c' };
    const sourceChat = Array.from({ length: 10 }, (_, hash) => ({ hash }));
    const memory = i => ({
        event_id: 'e' + i, _sortFrame: ownCollection.registryKey, text: 'Souvenir ' + i,
        source_window_start: i, source_window_end: i, source_message_ids: [i],
        source_message_hashes: [i], characters: ['Ana', 'Bo'], state_basis: 'observed',
    });
    const draw = (rows, extra = {}) => render({ events: rows, settings: {
        eventbase_state_hints: true, eventbase_injection_format: 'densetext',
    }, sourceChat, ownCollection, ...extra });

    it('excludes a deleted tail after a newer read without deleting moved or foreign memories', () => {
        const kept = { ...memory(2), read_started_at: 200 };
        const gone = { ...memory(11), read_started_at: 100 };
        const moved = { ...memory(12), source_message_hashes: [3] };
        const other = { ...memory(13), _sortFrame: 'other' };
        expect(draw([kept, gone, moved, other]).selectedEvents).toEqual([kept, moved, other]);
        expect(draw([kept, gone], { storyArcShape: 'chain' }).includedCount).toBe(0);
        const grown = [...sourceChat, { hash: 20 }, { hash: 21 }];
        expect(draw([kept, gone], { sourceChat: grown }).selectedEvents).toEqual([kept]);
        expect(draw([kept, gone], { sourceChat: [] }).includedCount).toBe(0);
    });

    it('keeps every private audience even without a basis or beyond four social hints', () => {
        const rows = [1, 2, 3, 4, 5].map(i => ({ ...memory(i), informed_characters: ['Ana'] }));
        expect(draw(rows).text.match(/Informed then: Ana/g)).toHaveLength(5);
        expect(draw([{ ...rows[0], state_basis: undefined }]).text).toContain('Informed then: Ana');
        expect(draw(rows, { settings }).text.match(/Informed then: Ana/g)).toHaveLength(5);
    });

    it('does not repeat recap or pinned memories just to add tier labels', () => {
        const shared = { ...ownCollection, recapIds: ['e2'], pinnedIds: ['e3'], usedBytes: 50 };
        const result = draw([memory(2), memory(3), memory(4)], { settings: { ...settings, eventbase_memory_tiers: true }, shared });
        expect(result.selectedEvents).toEqual([memory(4)]);
        expect(result.text).toContain('Memory: immediate');
    });

    it('recalls a local calendar day across midnight and ignores stale offsets after edits', async () => {
        const { validateEvent } = await import('../src/features/eventbase/eventbase-schema.js');
        const { sceneRecall } = await import('../src/features/eventbase/eventbase-scene-recall.js');
        const { event } = validateEvent({ event_type: 'discovery', importance: 5, summary: 'They found the key.',
            DateTime: '2026-03-10T00:30:00+02:00' });
        const hit = query => sceneRecall({ candidates: [{ ...memory(2), ...event }], selected: [memory(0), memory(1)],
            query, settings: { eventbase_date_recall: true }, ownCollectionKey: ownCollection.registryKey, collectionId: 'c', sourceChat });
        expect(hit('2026-03-10')?.reason).toBe('date');
        expect(hit('2026-03-09')).toBeNull();
        event.DateTime = '2026-03-12T00:30:00Z';
        expect(hit('2026-03-12')?.reason).toBe('date');
    });
});
