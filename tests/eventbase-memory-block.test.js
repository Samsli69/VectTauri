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
