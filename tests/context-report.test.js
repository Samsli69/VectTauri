import { beforeEach, it, expect } from 'vitest';
import { clearContextReport, contextPlan, contextReport, finishContextReport, recordMemoryBlocks, recordSceneBudget, startContextReport } from '../src/shared/context-report.js';
import { EVENTBASE_PROMPT_TAG } from '../src/shared/constants.js';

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
