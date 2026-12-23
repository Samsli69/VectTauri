import { beforeEach, it, expect } from 'vitest';
import {
    clearContextReport, contextPlan, contextReport, finishContextReport, memoryBudgetLogLines,
    noteMemoryBlockBudget, recordMemoryBlocks, recordSceneBudget, reviewSample, startContextReport,
} from '../src/shared/context-report.js';
import { CORE_FACTS_PROMPT_TAG, EVENTBASE_PROMPT_TAG, EXACT_QUOTES_PROMPT_TAG, STORY_STATE_PROMPT_TAG, SUMMARIZER_PROMPT_TAG } from '../src/shared/constants.js';

beforeEach(clearContextReport);
const slots = { [EVENTBASE_PROMPT_TAG]: { value: '秘密' } };

it('measures a new swipe and keeps prepared blocks separate from the host total', () => {
    const ticket = startContextReport([{ mesId: 3 }]);
    recordMemoryBlocks(ticket, slots, 60000, 300);
    finishContextReport(4, [{ mesId: 3, oaiTotalTokens: 51000, oaiConversationTokens: 42000, worldInfoString: '世界' }]);
    const report = contextReport();
    expect(report).toMatchObject({ total: 51000, estimated: false, world: 2, history: 42000 });
    expect(JSON.stringify(report)).not.toMatch(/秘密|世界/);
    expect(contextPlan(report, 0, 4096)).toMatchObject({ limit: 60000, remaining: 9000, subtotal: 102 });
    expect(contextPlan(report, 65536, 4096)).toMatchObject({ remaining: 10440, adaptive: 3500, shared: 9216 });
    expect(contextPlan(report, 8192, 4096).remaining).toBe(-46904);
});

it('ignores stale itemization and does not invent an available balance', () => {
    const old = [{ mesId: 3, oaiTotalTokens: 100 }];
    recordMemoryBlocks(startContextReport(old), slots, 1000, undefined);
    finishContextReport(4, old);
    expect(contextPlan(contextReport(), 0, 0)).toMatchObject({ partial: true, remaining: null });
    expect(contextReport().total).toBeNull();
});

it('drops superseded snapshots and clears them on chat changes', () => {
    const old = startContextReport([]);
    const current = startContextReport([]);
    recordMemoryBlocks(current, {}, 4000, 0);
    recordMemoryBlocks(old, slots, 2, 300);
    finishContextReport(1, [{ mesId: 0, rawPrompt: '秘密' }]);
    expect(contextReport()).toMatchObject({ context: 4000, total: 2, estimated: true });
    clearContextReport();
    expect(contextReport()).toBeNull();
});

const budget = {
    contextSize: 65536, fixed: 24500, baseTokens: 9830, factor: 1.5, profile: 'recall', reasons: ['Returning: Mira'],
    totalBytes: 44235, allocate: true, caps: { eventBase: 19905, recap: 4423, pins: 6635, state: 4423, lore: 8847 },
};

it("keeps the reply's scene budget, its shares in tokens, with the report", () => {
    const ticket = startContextReport([]);
    recordSceneBudget(ticket, budget);
    recordMemoryBlocks(ticket, slots, 65536, 300);
    finishContextReport(1, []);
    expect(contextReport().scene).toEqual({
        profile: 'recall', reasons: ['Returning: Mira'], factor: 1.5, fixed: 24500, baseTokens: 9830, totalTokens: 14745,
        caps: { eventBase: 6635, recap: 1474, pins: 2211, state: 1474, lore: 2949 },
    });
});

it('writes no scene budget from a stale ticket, and none without one', () => {
    const old = startContextReport([]);
    const current = startContextReport([]);
    recordSceneBudget(old, budget);
    recordSceneBudget(current, null);
    recordMemoryBlocks(current, slots, 4000, 0);
    finishContextReport(1, []);
    expect(contextReport().scene).toBeNull();
});

it('keeps no scene budget for a reply that sent no memory', () => {
    const ticket = startContextReport([]);
    recordSceneBudget(ticket, budget);
    recordMemoryBlocks(ticket, {}, 65536, 0);
    finishContextReport(1, []);
    expect(contextReport().scene).toBeNull();
});

it('reports one match per selected event without retaining the lore or memories', () => {
    const lore = 'Elena garde la clef du vieux pont dans son coffre secret.';
    const ticket = startContextReport([]);
    recordMemoryBlocks(ticket, slots, 65536, 0, [
        { text: '[arrival] Mira arrive au port.\n' + lore },
        { text: '[fact] ' + lore.replace('vieux', 'grand') },
        { text: '[fact] ' + lore.toUpperCase() },
    ]);
    finishContextReport(4, [{ mesId: 3, worldInfoString: lore + '\n' + lore }]);
    expect(contextReport().overlaps).toEqual([{ rank: 2, kind: 'similar' }, { rank: 3, kind: 'exact' }]);
    expect(JSON.stringify(contextReport())).not.toMatch(/Elena|Mira|coffre/i);
});

it('does not compare events with a previous swipe or short generic phrases', () => {
    const old = { mesId: 3, worldInfoString: 'La reine retrouve son ancien ami près du vieux moulin.' };
    const events = [{ text: old.worldInfoString }, { text: 'Il est ici.' }];
    recordMemoryBlocks(startContextReport([old]), slots, 65536, 0, events);
    finishContextReport(4, [old]);
    expect(contextReport().overlaps).toBeNull();
    recordMemoryBlocks(startContextReport([]), slots, 65536, 0, events);
    finishContextReport(4, [{ mesId: 3, worldInfoString: 'Il est ici.' }]);
    expect(contextReport().overlaps).toEqual([]);
});

it('links paraphrases across languages and separates possible canon changes', () => {
    recordMemoryBlocks(startContextReport([]), slots, 65536, 0, [
        { text: 'Valoria is the capital of Asteria.' }, { text: 'Ana est en vie.' }, { text: 'Léo est mort.' },
    ]);
    finishContextReport(4, [{ mesId: 3, worldInfoString: "La capitale d’Asteria est Valoria. Ana is alive. Léo is alive." }]);
    expect(contextReport().overlaps).toEqual([{ rank: 1, kind: 'fact' }, { rank: 2, kind: 'fact' }]);
    expect(contextReport().conflicts).toEqual([{ rank: 3, kind: 'Alive or dead' }]);
});

describe('the real memory-budget balance in contextReport()', () => {
    const slotsOf = sizes => ({
        [EVENTBASE_PROMPT_TAG]: { value: 'e'.repeat(sizes.eventBase ?? 0) },
        [SUMMARIZER_PROMPT_TAG]: { value: 'r'.repeat(sizes.recap ?? 0) },
        [CORE_FACTS_PROMPT_TAG]: { value: 'p'.repeat(sizes.pins ?? 0) },
        [STORY_STATE_PROMPT_TAG]: { value: 's'.repeat(sizes.state ?? 0) },
    });
    const sceneBudget = {
        contextSize: 4096, fixed: null, baseTokens: 300, factor: 1, profile: 'dialogue',
        reasons: ['One-on-one: Ray and Mira'], totalBytes: 600, allocate: true,
        caps: { eventBase: 200, recap: 100, pins: 100, state: 100, lore: 100 },
    };

    it('compares each block\'s real UTF-8 bytes with its cap and the total, and says what was dropped', () => {
        const ticket = startContextReport([]);
        recordSceneBudget(ticket, sceneBudget);
        noteMemoryBlockBudget('eventBase', { requested: 4, dropped: 1, protectedOver: true });
        noteMemoryBlockBudget('recap', { requested: 5, dropped: 2 });
        noteMemoryBlockBudget('pins', { requested: 3, dropped: 1 });
        noteMemoryBlockBudget('state', { requested: 2, dropped: 1 });
        const balance = recordMemoryBlocks(ticket, slotsOf({ eventBase: 300, recap: 120, pins: 150, state: 80 }), 4096, 150);
        expect(balance).toEqual({
            source: 'scene-split',
            totalBytes: 600,
            caps: { eventBase: 200, recap: 100, pins: 100, state: 100, lore: 100 },
            targets: { eventBase: 200, recap: 100, pins: 100, state: 100, lore: 100 },
            actualBytes: { eventBase: 300, recap: 120, pins: 150, state: 80, lore: 150, quotes: 0 },
            actualTotalBytes: 800,
            overCaps: { eventBase: 100, recap: 20, pins: 50, lore: 50 },
            overTargets: { eventBase: 100, recap: 20, pins: 50, lore: 50 },
            overTotalBytes: 200,
            protectedOverTargets: { eventBase: 100 },
            dropped: { eventBase: 1, recap: 2, pins: 1, state: 1 },
        });
        finishContextReport(1, []);
        expect(contextReport().memoryBudget).toEqual(balance);
        const lines = memoryBudgetLogLines(balance);
        expect(lines[0]).toBe('[MemoryBudget] actual total 800 B (eventBase 300 B, recap 120 B, pins 150 B, state 80 B, lore 150 B, quotes 0 B) vs total budget 600 B (+200 B over) (scene-split)');
        expect(lines).toContain('[MemoryBudget] dropped: eventBase 1, recap 2, pins 1, state 1');
        expect(lines).toContain('[MemoryBudget] eventBase 300 B is 100 B over its 200 B cap (protected minimum kept whole)');
        expect(lines).toContain('[MemoryBudget] recap 120 B is 20 B over its 100 B cap');
        expect(lines).toContain('[MemoryBudget] lore 150 B is 50 B over its 100 B cap (token-derived cap; the first pick is kept whole)');
        expect(lines).toContain('[MemoryBudget] total 800 B is 200 B over the 600 B budget (protected minima kept whole)');
    });

    it('reports the shared 15% total and the adaptive EventBase target when no scene budget applies', () => {
        const shared = startContextReport([]);
        recordMemoryBlocks(shared, slotsOf({ eventBase: 2000 }), 4096, 0, [], false, { eventbase_shared_budget: true });
        finishContextReport(1, []);
        const sharedBalance = contextReport().memoryBudget;
        expect(sharedBalance).toMatchObject({
            source: 'shared', totalBytes: 1842, caps: null, targets: null,
            actualBytes: { eventBase: 2000, recap: 0, pins: 0, state: 0, lore: 0, quotes: 0 },
            actualTotalBytes: 2000, overCaps: null, overTargets: {}, overTotalBytes: 158, dropped: {},
        });
        expect(memoryBudgetLogLines(sharedBalance)).toEqual([
            '[MemoryBudget] actual total 2000 B (eventBase 2000 B, recap 0 B, pins 0 B, state 0 B, lore 0 B, quotes 0 B) vs total budget 1842 B (+158 B over) (shared)',
            '[MemoryBudget] total 2000 B is 158 B over the 1842 B budget',
        ]);

        const adaptive = startContextReport([]);
        recordMemoryBlocks(adaptive, slotsOf({ eventBase: 2000 }), 4096, 0, [], false, { eventbase_adaptive_budget: true });
        finishContextReport(1, []);
        const adaptiveBalance = contextReport().memoryBudget;
        expect(adaptiveBalance).toMatchObject({
            source: 'adaptive', totalBytes: null, caps: null, targets: { eventBase: 981 },
            overTargets: { eventBase: 1019 }, overCaps: null, overTotalBytes: 0,
        });
        expect(memoryBudgetLogLines(adaptiveBalance)).toEqual([
            '[MemoryBudget] actual total 2000 B (eventBase 2000 B, recap 0 B, pins 0 B, state 0 B, lore 0 B, quotes 0 B) vs no total budget (adaptive)',
            '[MemoryBudget] eventBase 2000 B is 1019 B over its 981 B target',
        ]);
    });

    it('reports actual bytes without targets when no budget applies, and a zero-block reply has no balance', () => {
        const plain = startContextReport([]);
        recordMemoryBlocks(plain, slotsOf({ eventBase: 200 }), 4096, 40);
        finishContextReport(1, []);
        expect(contextReport().memoryBudget).toEqual({
            source: 'none', totalBytes: null, caps: null, targets: null,
            actualBytes: { eventBase: 200, recap: 0, pins: 0, state: 0, lore: 40, quotes: 0 },
            actualTotalBytes: 240, overCaps: null, overTargets: {}, overTotalBytes: 0,
            protectedOverTargets: {}, dropped: {},
        });
        const empty = startContextReport([]);
        recordMemoryBlocks(empty, {}, 4096, 0);
        finishContextReport(1, []);
        expect(contextReport().memoryBudget).toBeNull();
    });

    it('counts the exact quotes among the memory of the reply', () => {
        recordMemoryBlocks(startContextReport([]), { [EXACT_QUOTES_PROMPT_TAG]: { value: 'q'.repeat(90) } }, 4096, 0);
        finishContextReport(1, []);
        expect(contextReport().blocks.quotes).toBe(30);
        expect(contextReport().memoryBudget).toMatchObject({ actualTotalBytes: 90, actualBytes: { quotes: 90 } });
        expect(reviewSample().texts.quotes).toHaveLength(90);
    });

    it('ignores a note outside a pending reply and on a stale ticket', () => {
        noteMemoryBlockBudget('pins', { requested: 2, dropped: 1 });
        const old = startContextReport([]);
        const current = startContextReport([]);
        noteMemoryBlockBudget('pins', { requested: 1, dropped: 0 });
        recordMemoryBlocks(old, slotsOf({ pins: 10 }), 4096, 0);
        recordMemoryBlocks(current, slotsOf({ pins: 10 }), 4096, 0);
        finishContextReport(1, []);
        expect(contextReport().memoryBudget.dropped).toEqual({ pins: 0 });
    });

    it('tolerates missing prompts, a zero context, non-text slots and incomplete budgets', () => {
        const ticket = startContextReport();
        recordMemoryBlocks(ticket, {
            [EVENTBASE_PROMPT_TAG]: { value: 42 },
            [SUMMARIZER_PROMPT_TAG]: { value: 'r' },
        }, 0, 10);
        finishContextReport(1, []);
        expect(contextReport().context).toBeNull();
        expect(contextReport().memoryBudget.actualBytes).toMatchObject({ eventBase: 0, recap: 1, lore: 10 });
        expect(contextReport().memoryBudget.source).toBe('none');

        expect(memoryBudgetLogLines(null)).toEqual([]);
        expect(memoryBudgetLogLines({})).toEqual([]);
        expect(memoryBudgetLogLines({ actualTotalBytes: 5, source: 'none' })).toHaveLength(1);
        expect(contextPlan(null, 0, 0)).toMatchObject({ limit: null, remaining: null, shared: null, adaptive: null });
    });

    it('names a scene profile or scene budget without caps, and accepts an empty cap map', () => {
        const profile = startContextReport([]);
        recordSceneBudget(profile, { contextProfile: true, totalBytes: 600, caps: {}, reasons: [] });
        recordMemoryBlocks(profile, slotsOf({ eventBase: 200 }), 4096, 0);
        finishContextReport(1, []);
        expect(contextReport().memoryBudget).toMatchObject({ source: 'scene-profile', caps: null, targets: null });

        const split = startContextReport([]);
        recordSceneBudget(split, { totalBytes: 600, caps: { eventBase: 200 }, reasons: [] });
        recordMemoryBlocks(split, slotsOf({ eventBase: 200 }), 4096, 0);
        finishContextReport(1, []);
        expect(contextReport().memoryBudget).toMatchObject({ source: 'scene-split', caps: { eventBase: 200 } });
    });
});
