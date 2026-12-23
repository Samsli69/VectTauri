/**
 * The trial of Jev on made-up cases (src/features/living-lore/living-lore-trial-core.js and living-lore-trial.js): each
 * case asks what the living lorebook asks, sends no chat text, and is compared with the answer it should get.
 *
 * Names are made up and match no story.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ settings: {}, connection: null, askJev: null, isYes: true }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: vi.fn(), error: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn() } }));
vi.mock('../src/sillytavern/popup.js', () => ({ confirmPopup: vi.fn(async () => host.isYes) }));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: { get vecttauri() { return host.settings; } } }));
vi.mock('../src/features/lorebase/index.js', () => ({
    INPUT_FILTER_REFUSAL: 'input_filter_refusal', JEV_PROFILE_SETTING: 'lorebase_jev_connection_profile_id',
    resolveJevConnection: () => host.connection, askJevInTurn: (...args) => host.askJev(...args),
}));
// The real thinking-block reader (withoutThinking), without loading the host modules the LLM provider needs.
vi.mock('../src/features/llm-provider/index.js', async () => {
    const parser = await vi.importActual('../src/features/llm-provider/llm-provider-call.js');
    return { withoutThinking: parser.withoutThinking };
});
vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({}) }));

const { confirmPopup } = await import('../src/sillytavern/popup.js');
const { TRIAL_CASES, trialReport, trialReportText, trialRequests } = await import('../src/features/living-lore/living-lore-trial-core.js');
const { runJevTrial } = await import('../src/features/living-lore/living-lore-trial.js');

const REQUESTS = trialRequests();
/** A Jev that answers every case as it should: `sure` for yes, 1 - `sure` for no. */
const rightAnswers = (sure = 0.9) => async (_jev, state, questions) => {
    const { trial, isBefore } = REQUESTS.find(request => request.asked.state === state);
    const yes = Object.fromEntries(Object.keys(questions).map((name) => {
        if (isBefore) return [name, trial.isWorth ? sure : 1 - sure];
        const isRight = trial.edits[Number(name.match(/\d+/)[0]) - 1].isRight;
        return [name, isRight === name.startsWith('proven') ? sure : 1 - sure];
    }));
    return { yes, usd: 0.0001 };
};

beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(host, {
        settings: { lorebase_jev_connection_profile_id: 'p' }, connection: { ok: true, profileName: 'Jev' }, isYes: true, askJev: vi.fn(rightAnswers()),
    });
});

describe('the cases', () => {
    it('each ask something, and hold edits the living lorebook would apply', () => {
        expect(TRIAL_CASES.length).toBeGreaterThanOrEqual(12);
        expect(new Set(TRIAL_CASES.map(({ name }) => name)).size).toBe(TRIAL_CASES.length);
        for (const { trial, asked, isBefore } of REQUESTS) {
            expect(Object.keys(asked.questions).length, trial.name).toBeGreaterThan(0);
            if (!isBefore) expect(Object.keys(asked.questions).filter(name => name.startsWith('proven')), trial.name).toHaveLength(trial.edits.length);
        }
    });

    it('hold both answers for each question, several times', () => {
        const worth = TRIAL_CASES.map(({ isWorth }) => isWorth);
        const right = TRIAL_CASES.flatMap(({ edits = [] }) => edits.map(({ isRight }) => isRight));
        for (const answers of [worth, right]) for (const answer of [true, false]) expect(answers.filter(each => each === answer).length).toBeGreaterThanOrEqual(3);
    });
});

describe('a trial', () => {
    it('asks nothing before the user says yes to the number of requests', async () => {
        host.isYes = false;
        expect(await runJevTrial()).toEqual({ problem: null, report: null });
        expect(confirmPopup.mock.calls[0][0][0].text).toContain(`${REQUESTS.length} requests`);
        expect(confirmPopup.mock.calls[0][1]).toMatchObject({ isCostly: true });
        expect(host.askJev).not.toHaveBeenCalled();
    });

    it('sends each request once, tells how far it is, and says every answer is right when it is', async () => {
        const progress = vi.fn();
        const { problem, report } = await runJevTrial(progress);
        expect(problem).toBeNull();
        expect(host.askJev).toHaveBeenCalledTimes(REQUESTS.length);
        expect(progress).toHaveBeenLastCalledWith(REQUESTS.length, REQUESTS.length);
        expect(report.answers.every(answer => answer.isRight)).toBe(true);
        expect(report.usd).toBeCloseTo(REQUESTS.length * 0.0001);
        expect(report.before).toMatchObject({ cut: 0.25 });
        expect(report.before.lowestYes).toBeCloseTo(0.9);
        expect(report.before.highestNo).toBeCloseTo(0.1);
        expect(report.after.lowestYes).toBeCloseTo(0.9);
        expect(report.after.highestNo).toBeCloseTo(0.1);
    });

    it('names each answer that is wrong, with what Jev said', async () => {
        host.askJev = vi.fn(async (_jev, _state, questions) => ({ yes: Object.fromEntries(Object.keys(questions).map(name => [name, 0])), usd: null }));
        const { report } = await runJevTrial();
        const wrong = report.answers.filter(answer => !answer.isRight);
        expect(wrong).toHaveLength(report.answers.filter(answer => answer.isExpected).length);
        expect(report.usd).toBeNull();
        expect(trialReportText(report)).toContain(`${report.answers.length - wrong.length} of ${report.answers.length} answers right`);
        expect(trialReportText(report)).toContain('WRONG');
        expect(trialReportText(report)).toContain('proven1 0.00');
    });

    it("goes on past what Google's filter blocks, and says so", async () => {
        const right = rightAnswers();
        let calls = 0;
        host.askJev = vi.fn(async (...args) => {
            calls += 1;
            if (calls === 1) throw Object.assign(new Error('blocked'), { kind: 'input_filter_refusal' });
            return right(...args);
        });
        const { report } = await runJevTrial();
        expect(host.askJev).toHaveBeenCalledTimes(REQUESTS.length);
        expect(report.blockedCount).toBe(1);
        expect(trialReportText(report)).toContain('1 request blocked');
    });

    it('stops at the first failure, and gives its reason', async () => {
        host.askJev = vi.fn(async () => { throw new Error('HTTP 502: no key'); });
        expect(await runJevTrial()).toEqual({ problem: 'HTTP 502: no key', report: null });
        expect(host.askJev.mock.calls.length).toBeLessThanOrEqual(3);
    });

    it('tells no more of how far it is once it failed, as the reason is then on the card', async () => {
        let calls = 0;
        host.askJev = vi.fn(async (_jev, _state, _questions, { signal }) => {
            calls += 1;
            if (calls === 1) throw new Error('HTTP 429');
            // A request in flight ends a little after the abort, as the real transport does.
            await new Promise((resolve) => { setTimeout(resolve, 5); });
            throw signal.reason;
        });
        const progress = vi.fn();
        expect((await runJevTrial(progress)).problem).toBe('HTTP 429');
        await new Promise((resolve) => { setTimeout(resolve, 20); });
        expect(progress).not.toHaveBeenCalled();
    });

    it('refuses a second one meanwhile', async () => {
        const first = runJevTrial();
        expect((await runJevTrial()).problem).toContain('already');
        await first;
        expect((await runJevTrial()).problem).toBeNull();
    });

    it.each([
        ['no profile', () => { host.settings = {}; }, 'Choose a Jev profile'],
        ['a profile that cannot be used', () => { host.connection = { ok: false, problem: 'It names no model.' }; }, 'It names no model.'],
    ])('asks nothing with %s', async (_, change, words) => {
        change();
        expect((await runJevTrial()).problem).toContain(words);
        expect(confirmPopup).not.toHaveBeenCalled();
    });
});

describe('the report', () => {
    it('gives no bound for a side no case answered', () => {
        const report = trialReport([], { usd: null, blockedCount: 0 });
        expect([report.before.lowestYes, report.before.highestNo]).toEqual([null, null]);
        expect(trialReportText(report)).toContain('0 of 0');
    });
});
