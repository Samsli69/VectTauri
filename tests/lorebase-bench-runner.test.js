import { describe, it, expect, vi } from 'vitest';
import { proposeLabels, runBench, tuneBench } from '../src/features/lorebase/lorebase-bench-runner.js';
import { accuracyPresetOf } from '../src/features/lorebase/lorebase-reply-core.js';

const LIGHTHOUSE = { uid: 0, comment: 'Lighthouse of Vell', content: 'A tall white tower on the north cliff.', key: ['lighthouse'] };
const ORRIN = { uid: 4, comment: 'Keeper Orrin', content: 'Orrin keeps the lamp.', key: ['Orrin'] };
const BOOKS = [{ bookName: 'Harbor Atlas', entries: [LIGHTHOUSE, ORRIN], keysByUid: {} }];
const CHAT = [
    { name: 'Keeper Orrin', is_user: false, mes: 'Welcome to Vell.' },
    { name: 'Wren', is_user: true, mes: 'Hello.' },
    { name: 'Keeper Orrin', is_user: false, mes: 'The lamp is lit.' },
    { name: 'Wren', is_user: true, mes: 'Who keeps the lighthouse tonight?' },
    { name: 'Keeper Orrin', is_user: false, mes: 'Orrin does.' },
    { name: 'Wren', is_user: true, mes: 'Then find Orrin.' },
];
const asPick = entry => ({ bookName: 'Harbor Atlas', uid: entry.uid, title: entry.comment });
const lore = entries => ({ picks: entries.map(asPick), sentPicks: entries.map(asPick), failure: null });

function seams(overrides = {}) {
    return {
        chat: () => CHAT,
        chatId: () => 'chat-harbor',
        sceneAt: index => [{ name: CHAT[index].name, text: CHAT[index].mes }],
        readBooks: vi.fn(async () => BOOKS),
        pick: vi.fn(async ({ settings }) => ({
            lore: lore(settings.isWide ? [LIGHTHOUSE, ORRIN] : [LIGHTHOUSE]), books: BOOKS, tokensSent: 100, seconds: 1,
        })),
        judge: vi.fn(async ({ candidates }) => ({ verdicts: new Map(candidates.map((_, index) => [index + 1, { needed: index === 0, why: `reason ${index + 1}` }])), isReadable: true })),
        judgeConnection: () => ({ ok: true }),
        modelProblem: () => '',
        ...overrides,
    };
}

const dataset = (scenes = [
    { id: 's3', messageIndex: 3, lastUserMessage: 'Who keeps the lighthouse tonight?', needed: [{ book: 'Harbor Atlas', uid: 0, title: 'Lighthouse of Vell' }] },
    { id: 's5', messageIndex: 5, lastUserMessage: 'Then find Orrin.', needed: [{ book: 'Harbor Atlas', uid: 4, title: 'Keeper Orrin' }] },
]) => ({ kind: 'lorebase-bench', version: 1, name: 'Harbor', chatId: 'chat-harbor', scenes });

const settings = { lorebase_accuracy: 'high', lorebase_pick_limit: 12, openrouter_api_key: 'secret' };

describe('runBench', () => {
    it('scores profiles A and B on each scene and compares them', async () => {
        const report = await runBench({ dataset: dataset(), settings, overridesB: '{"isWide":true}', seams: seams() });
        expect(report.tool).toBe('vectfox-lorebase-bench');
        expect(report.perScene.map(row => [row.id, row.A.recall, row.B.recall])).toEqual([['s3', 1, 1], ['s5', 0, 1]]);
        expect(report.comparison.summary).toEqual({ better: 1, worse: 1, same: 0 });
        expect(report.comparison.outcomes).toEqual({ s3: 'worse', s5: 'better' });
        expect(report.profiles.B.overrides).toEqual({ isWide: true });
        expect(report.profiles.A.settings.openrouter_api_key).toBe('[redacted]');
        expect(report.datasetHash).toMatch(/^[0-9a-f]{64}$/);
        expect(report.warnings).toContain('The scene memory budget is not applied: each pick used its full Lore budget.');
    });

    it('keeps a key in the overrides, and the chats\' notes, out of the report', async () => {
        const overridesB = { isWide: true, openrouter_api_key: 'SECRET1' };
        const report = await runBench({
            dataset: dataset(), settings: { ...settings, story_state_by_chat: { chat: { text: 'PRIVATE note' } } }, overridesB, seams: seams(),
        });
        expect(report.profiles.B.overrides).toEqual({ isWide: true, openrouter_api_key: '[redacted]' });
        expect(JSON.stringify(report)).not.toMatch(/SECRET|PRIVATE/);
    });

    it('keeps a key out of a failed pick\'s text', async () => {
        const pick = vi.fn(async () => { throw new Error('"e.example/v1?key=SECRET1" is not a URL.'); });
        const text = JSON.stringify(await runBench({ dataset: dataset(), settings, seams: seams({ pick }) }));
        expect(text).toContain('is not a URL.');
        expect(text).not.toMatch(/SECRET/);
    });

    it('stops before any pick when the dataset was labelled on another chat', async () => {
        const run = seams({ chatId: () => 'chat-other' });
        await expect(runBench({ dataset: dataset(), settings, seams: run })).rejects.toThrow(/chat-harbor/);
        expect(run.readBooks).not.toHaveBeenCalled();
        expect(run.pick).not.toHaveBeenCalled();
    });

    it('fails a scene alone when its message is no longer the labelled one', async () => {
        const changed = dataset();
        changed.scenes[0].lastUserMessage = 'Something else.';
        const run = seams();
        const report = await runBench({ dataset: changed, settings, seams: run });
        expect(report.perScene[0].A.failure).toBe('The chat changed: message #3 is no longer the labelled one.');
        expect(report.perScene[1].A.recall).toBe(0);
        expect(run.pick).toHaveBeenCalledTimes(1);
    });

    it('warns once about a label whose entry is no longer a ready selected entry, and keeps it in the score', async () => {
        const scenes = [{ id: 's3', messageIndex: 3, lastUserMessage: 'Who keeps the lighthouse tonight?', needed: [{ book: 'Harbor Atlas', uid: 9, title: 'Gulls' }] }];
        const report = await runBench({ dataset: dataset(scenes), settings, overridesB: { isWide: true }, seams: seams() });
        expect(report.warnings.filter(line => line === '"Gulls" in "Harbor Atlas" is no longer a ready selected entry.')).toHaveLength(1);
        expect(report.perScene[0].A.recall).toBe(0);
    });

    it('refuses a dataset or overrides it cannot read, listing why', async () => {
        await expect(runBench({ dataset: { kind: 'other' }, settings, seams: seams() })).rejects.toMatchObject({ issues: expect.arrayContaining([expect.stringMatching(/kind/)]) });
        await expect(runBench({ dataset: dataset(), settings, overridesB: '{oops', seams: seams() })).rejects.toMatchObject({ issues: [expect.stringMatching(/Invalid JSON/)] });
    });

    it('rejects with an AbortError once stopped, and picks nothing more', async () => {
        const controller = new AbortController();
        const run = seams({ pick: vi.fn(async () => { controller.abort(); return { lore: lore([]), books: BOOKS, tokensSent: 0, seconds: 0 }; }) });
        await expect(runBench({ dataset: dataset(), settings, signal: controller.signal, seams: run })).rejects.toMatchObject({ name: 'AbortError' });
        expect(run.pick).toHaveBeenCalledTimes(1);
    });
});

describe('proposeLabels', () => {
    it("merges keys', Jev's and High Accuracy's candidates, each pick on its preset, and pre-checks the judge's verdicts", async () => {
        const run = seams();
        const progress = vi.fn();
        const result = await proposeLabels({ count: 20, settings, seams: run, onProgress: progress });
        expect(result.chatId).toBe('chat-harbor');
        expect(result.scenes.map(scene => scene.messageIndex)).toEqual([3, 5]);
        expect(result.scenes[0]).toMatchObject({ id: 's3', lastUserMessage: 'Who keeps the lighthouse tonight?', isCapped: false });
        expect(result.scenes[0].candidates).toEqual([
            { book: 'Harbor Atlas', uid: 0, title: 'Lighthouse of Vell', sources: ['keys', 'jev', 'high'], judged: true, why: 'reason 1' },
        ]);
        expect(run.pick.mock.calls.map(([call]) => call.settings.lorebase_accuracy)).toEqual(['fast', 'high', 'fast', 'high']);
        expect(run.pick.mock.calls[0][0].settings.lorebase_lore_budget_tokens).toBe(accuracyPresetOf('fast').loreBudget);
        expect(run.pick.mock.calls[1][0].settings.lorebase_pick_limit).toBe(accuracyPresetOf('high').pickLimit);
        expect(run.judge.mock.calls[0][0].candidates[0]).toEqual({ title: 'Lighthouse of Vell', text: 'A tall white tower on the north cliff.' });
        expect(result.entries).toEqual([{ book: 'Harbor Atlas', uid: 0, title: 'Lighthouse of Vell' }, { book: 'Harbor Atlas', uid: 4, title: 'Keeper Orrin' }]);
        expect(progress).toHaveBeenLastCalledWith({ phase: 'done', done: 2, total: 2, sceneId: 's5', notes: [] });
    });

    it('skips Jev when it is not set up, and says so', async () => {
        const run = seams({ modelProblem: picked => (picked.lorebase_accuracy === 'fast' ? 'No Jev profile.' : '') });
        const result = await proposeLabels({ count: 1, settings, seams: run });
        expect(result.notes).toContain('Jev is not set up, so its pick was not a candidate source.');
        expect(run.pick.mock.calls.every(([call]) => call.settings.lorebase_accuracy === 'high')).toBe(true);
    });

    it('runs no judge and checks nothing when the LoreBase model is not set up', async () => {
        const run = seams({ judgeConnection: () => ({ ok: false }) });
        const result = await proposeLabels({ count: 2, settings, seams: run });
        expect(result.notes).toContain('The LoreBase model is not set up, so no judge ran: every candidate is unchecked.');
        expect(run.judge).not.toHaveBeenCalled();
        expect(result.scenes.flatMap(scene => scene.candidates).every(candidate => candidate.judged === null)).toBe(true);
    });

    it("leaves a scene's candidates unchecked when the judge's answer cannot be read", async () => {
        const run = seams({ judge: vi.fn(async () => ({ verdicts: new Map(), isReadable: false })) });
        const result = await proposeLabels({ count: 1, settings, seams: run });
        expect(result.notes).toContain("The judge's answer for scene s5 could not be read: its candidates are unchecked.");
        expect(result.scenes[0].candidates.every(candidate => candidate.judged === null)).toBe(true);
    });
});

describe('the bench against changes made while it runs (final review)', () => {
    it("runs profile A on the settings as they were when Run was pressed", async () => {
        const live = { ...settings };
        const run = seams();
        run.pick.mockImplementation(async ({ settings: used }) => {
            live.lorebase_accuracy = 'fast';
            live.isWide = true;
            return { lore: lore(used.isWide ? [LIGHTHOUSE, ORRIN] : [LIGHTHOUSE]), books: BOOKS, tokensSent: 100, seconds: 1 };
        });
        const report = await runBench({ dataset: dataset(), settings: live, seams: run });
        expect(run.pick.mock.calls.map(([call]) => call.settings.isWide)).toEqual([undefined, undefined]);
        expect(report.profiles.A.accuracy).toBe('high');
        expect(report.profiles.A.settings.isWide).toBeUndefined();
    });

    it('stops a proposal when the open chat changes, naming why', async () => {
        let chatId = 'chat-harbor';
        const run = seams({ chatId: () => chatId });
        run.pick.mockImplementation(async () => {
            chatId = 'chat-other';
            return { lore: lore([LIGHTHOUSE]), books: BOOKS, tokensSent: 100, seconds: 1 };
        });
        await expect(proposeLabels({ count: 2, settings, seams: run })).rejects.toThrow('The open chat changed while labels were proposed. Propose them again.');
    });

    it("gives each proposed scene its messages, for the labeller to read", async () => {
        const proposal = await proposeLabels({ count: 1, settings, seams: seams() });
        expect(proposal.scenes[0].messages).toEqual([{ name: 'Wren', text: 'Then find Orrin.' }]);
    });
});

describe('the bench while it runs (deferred minors)', () => {
    it('stops a run when the open chat changes, naming why', async () => {
        let chatId = 'chat-harbor';
        const run = seams({ chatId: () => chatId });
        run.pick.mockImplementation(async () => {
            chatId = 'chat-other';
            return { lore: lore([LIGHTHOUSE]), books: BOOKS, tokensSent: 100, seconds: 1 };
        });
        await expect(runBench({ dataset: dataset(), settings, seams: run })).rejects.toThrow('The open chat changed during the run. Run it again.');
        expect(run.pick).toHaveBeenCalledTimes(1);
    });

    it('names the profile a label is no longer ready for, when only one lacks it', async () => {
        const run = seams({ readBooks: vi.fn(async ({ settings: used }) => (used.isWide ? [{ ...BOOKS[0], entries: [LIGHTHOUSE] }] : BOOKS)) });
        const report = await runBench({ dataset: dataset(), settings, overridesB: { isWide: true }, seams: run });
        expect(report.warnings).toContain('"Keeper Orrin" in "Harbor Atlas" is no longer a ready selected entry for profile B.');
        expect(report.warnings.filter(line => line.includes('Keeper Orrin'))).toHaveLength(1);
    });

    it("tells the proposal's notes as it goes, not only at the end", async () => {
        const run = seams({ modelProblem: used => (used.lorebase_accuracy === 'fast' ? 'Jev has no key.' : '') });
        const progress = vi.fn();
        await proposeLabels({ count: 1, settings, seams: run, onProgress: progress });
        expect(progress.mock.calls[0][0]).toMatchObject({ phase: 'start', notes: ['Jev is not set up, so its pick was not a candidate source.'] });
    });

    it('stops a proposal when Stop is pressed, before the judge', async () => {
        const controller = new AbortController();
        const run = seams();
        run.pick.mockImplementation(async () => {
            controller.abort();
            return { lore: lore([LIGHTHOUSE]), books: BOOKS, tokensSent: 100, seconds: 1 };
        });
        await expect(proposeLabels({ count: 2, settings, seams: run, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
        expect(run.judge).not.toHaveBeenCalled();
    });
});

describe('tuneBench', () => {
    const tuneSettings = { lorebase_accuracy: 'high', lorebase_pick_limit: 6, lorebase_lore_budget_tokens: 4000 };
    // A wider Pick limit picks Orrin too: the scene that needs him finds him.
    const tunePick = () => vi.fn(async ({ settings: used }) => ({
        lore: lore(used.lorebase_pick_limit >= 8 ? [LIGHTHOUSE, ORRIN] : [LIGHTHOUSE]), books: BOOKS, tokensSent: 0, seconds: 1,
    }));

    it('picks once per Pick limit and scene, at its widest Lore budget, scores every point, and names the best', async () => {
        const run = seams({ pick: tunePick() });
        const tune = await tuneBench({ dataset: dataset(), settings: tuneSettings, seams: run });
        expect(run.pick).toHaveBeenCalledTimes(6);
        expect(run.pick.mock.calls.map(([call]) => [call.settings.lorebase_pick_limit, call.settings.lorebase_lore_budget_tokens]))
            .toEqual([[4, 8000], [4, 8000], [6, 8000], [6, 8000], [8, 8000], [8, 8000]]);
        expect(tune).toMatchObject({ tool: 'vectfox-lorebase-bench-tune', accuracy: 'high', current: { pickLimit: 6, loreBudget: 4000 }, calls: 6 });
        expect(tune.points.map(point => [point.pickLimit, point.loreBudget])).toEqual([
            [4, 2000], [4, 4000], [4, 8000], [6, 2000], [6, 4000], [6, 8000], [8, 2000], [8, 4000], [8, 8000],
        ]);
        expect(tune.points.find(point => point.pickLimit === 8 && point.loreBudget === 4000).aggregate.recall).toBe(1);
        expect(tune.points.find(point => point.pickLimit === 6 && point.loreBudget === 4000).aggregate.recall).toBe(0.5);
        expect(tune.best).toMatchObject({ pickLimit: 8 });
    });

    it('stops before any pick when the dataset was labelled on another chat', async () => {
        const run = seams({ chatId: () => 'chat-other', pick: tunePick() });
        await expect(tuneBench({ dataset: dataset(), settings: tuneSettings, seams: run })).rejects.toThrow(/chat-harbor/);
        expect(run.pick).not.toHaveBeenCalled();
    });

    it('refuses on Accurate and Fast [Jev] without a pick or a read, saying why', async () => {
        const run = seams({ pick: tunePick() });
        await expect(tuneBench({ dataset: dataset(), settings: { ...tuneSettings, lorebase_accuracy: 'accurate' }, seams: run }))
            .rejects.toThrow(/Tune is not available on Accurate and Fast \[Jev\]/);
        expect(run.readBooks).not.toHaveBeenCalled();
        expect(run.pick).not.toHaveBeenCalled();
    });
});
