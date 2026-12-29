/**
 * @vitest-environment jsdom
 *
 * Try Jev on the Living lorebook card (src/features/settings-panel/living-lore-trial-card.js), on its real markup and
 * report, the requests mocked: how far it is, the answers, what is wrong, and the copy.
 */
/* global document -- this file runs under the jsdom environment */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ run: null }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: vi.fn(), error: vi.fn() } }));
vi.mock('../src/shared/toast.js', () => ({ toast: { success: vi.fn(), warning: vi.fn() } }));
vi.mock('../src/features/living-lore/index.js', async () => {
    const { answerText, trialReportText, trialSummary } = await import('../src/features/living-lore/living-lore-trial-core.js');
    return { answerText, trialReportText, trialSummary, runJevTrial: (...args) => host.run(...args) };
});
// The real thinking-block reader (withoutThinking), without loading the host modules the LLM provider needs.
vi.mock('../src/features/llm-provider/index.js', async () => {
    const parser = await vi.importActual('../src/features/llm-provider/llm-provider-call.js');
    return { withoutThinking: parser.withoutThinking };
});
vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({}) }));

const { toast } = await import('../src/shared/toast.js');
const { trialReport, trialReportText } = await import('../src/features/living-lore/living-lore-trial-core.js');
const { LIVING_LORE_ELEMENT_ID: ID, worldInfoPageMarkup } = await import('../src/features/settings-panel/worldinfo-page-markup.js');
const { bindLivingLoreTrial } = await import('../src/features/settings-panel/living-lore-trial-card.js');

const answer = extra => ({ name: 'A <b>death</b>', isBefore: true, score: 0.9, isExpected: true, isRight: true, ratings: 'all 0.90', ...extra });
const REPORT = trialReport([answer(), answer({ name: 'Small talk', score: 0.6, isExpected: false, isRight: false })], { usd: 0.001, blockedCount: 0 });
const element = id => document.getElementById(id);
const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });

beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = worldInfoPageMarkup();
    host.run = vi.fn(async () => ({ problem: null, report: REPORT }));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true });
    bindLivingLoreTrial();
});

describe('Try Jev', () => {
    it('is on the Living lorebook card, with nothing to copy yet', () => {
        expect(element(ID.card).contains(element(ID.tryJev))).toBe(true);
        expect(element(ID.copyTrial).style.display).toBe('none');
    });

    it('says how far it is, with the button off meanwhile, then shows the wrong answers first, as text', async () => {
        let end;
        host.run = vi.fn((onProgress) => {
            onProgress(4, 28);
            return new Promise((resolve) => { end = resolve; });
        });
        element(ID.tryJev).click();
        expect(element(ID.trialResult).textContent).toContain('4 of 28');
        expect(element(ID.tryJev).disabled).toBe(true);
        end({ problem: null, report: REPORT });
        await settle();
        expect(element(ID.tryJev).disabled).toBe(false);
        expect(element(ID.copyTrial).style.display).toBe('');
        const lines = [...element(ID.trialResult).querySelectorAll('.vfx-result-line')].map(line => line.textContent);
        expect(lines.find(line => line.includes('should be'))).toContain('Small talk: 0.60, should be no');
        expect(element(ID.trialResult).textContent).toContain('1 of 2 answers right');
        expect(element(ID.trialResult).textContent).toContain('A <b>death</b>');
        expect(element(ID.trialResult).querySelectorAll('.is-danger')).toHaveLength(1);
    });

    it('copies the whole report, or says the clipboard refused it', async () => {
        element(ID.tryJev).click();
        await settle();
        element(ID.copyTrial).click();
        await settle();
        expect(navigator.clipboard.writeText).toHaveBeenCalledWith(trialReportText(REPORT));
        expect(toast.success).toHaveBeenCalledTimes(1);
        navigator.clipboard.writeText.mockRejectedValue(new Error('denied'));
        element(ID.copyTrial).click();
        await settle();
        expect(toast.warning.mock.calls[0][0]).toContain('denied');
    });

    it('says why nothing was tried, and nothing at all after a no', async () => {
        host.run = vi.fn(async () => ({ problem: 'Choose <a> Jev profile.', report: null }));
        element(ID.tryJev).click();
        await settle();
        expect(element(ID.trialResult).textContent).toContain('Choose <a> Jev profile.');
        host.run = vi.fn(async () => ({ problem: null, report: null }));
        element(ID.tryJev).click();
        await settle();
        expect(element(ID.trialResult).textContent).toBe('');
        expect(element(ID.copyTrial).style.display).toBe('none');
    });
});
