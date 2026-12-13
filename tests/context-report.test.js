import { beforeEach, it, expect } from 'vitest';
import { clearContextReport, contextPlan, contextReport, finishContextReport, recordMemoryBlocks, startContextReport } from '../src/shared/context-report.js';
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
