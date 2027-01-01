/**
 * @vitest-environment jsdom
 *
 * The WorldInfo page's LoreBase bench card (src/features/settings-panel/lorebase-bench-card.js): Propose labels after a
 * confirmation, the checklist the user corrects, the dataset exported and loaded, and a run's report with profile B.
 */
/* global document, Node -- this file runs under the jsdom environment */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ pickedFile: null, testerLabels: null }));

vi.mock('../src/features/lorebase/index.js', async () => {
    const core = await vi.importActual('../src/features/lorebase/lorebase-bench-core.js');
    return {
        SCENES_DEFAULT: core.SCENES_DEFAULT,
        SCENES_MAX: core.SCENES_MAX,
        benchDatasetOf: core.benchDatasetOf,
        validateBenchDataset: core.validateBenchDataset,
        proposeLabels: vi.fn(),
        runBench: vi.fn(),
        testerLabelsHere: () => host.testerLabels,
        oftenMissed: (await vi.importActual('../src/features/lorebase/lorebase-bench-rewrite-core.js')).oftenMissed,
        proposeRewrite: vi.fn(),
        tuneBench: vi.fn(),
        tuneGrid: (await vi.importActual('../src/features/lorebase/lorebase-bench-tune-core.js')).tuneGrid,
        tuneCallCount: (await vi.importActual('../src/features/lorebase/lorebase-bench-tune-core.js')).tuneCallCount,
        tuneModelCallsMost: (await vi.importActual('../src/features/lorebase/lorebase-bench-tune-core.js')).tuneModelCallsMost,
        keepRewrite: vi.fn(async () => {}),
    };
});
vi.mock('../src/sillytavern/popup.js', () => ({ confirmPopup: vi.fn(async () => true) }));
vi.mock('../src/sillytavern/extension-runtime.js', () => ({ download: vi.fn() }));
vi.mock('../src/shared/pick-files.js', () => ({ pickFiles: vi.fn(async () => [host.pickedFile]), pickedFileTooLarge: () => null }));

const { keepRewrite, proposeLabels, proposeRewrite, runBench, tuneBench } = await import('../src/features/lorebase/index.js');
const { confirmPopup } = await import('../src/sillytavern/popup.js');
const { download } = await import('../src/sillytavern/extension-runtime.js');
const { worldInfoPageMarkup } = await import('../src/features/settings-panel/worldinfo-page-markup.js');
const { bindLoreBaseBench } = await import('../src/features/settings-panel/lorebase-bench-card.js');
const { benchReportMarkup, tuneReportMarkup } = await import('../src/features/settings-panel/lorebase-bench-markup.js');

const settings = { lorebase_accuracy: 'high' };
const LIGHTHOUSE = { book: 'Harbor Atlas', uid: 0, title: 'Lighthouse of Vell' };
const ORRIN = { book: 'Harbor Atlas', uid: 4, title: 'Keeper Orrin' };
const proposal = () => ({
    chatId: 'chat-harbor',
    notes: ['Jev is not set up, so its pick was not a candidate source.'],
    entries: [LIGHTHOUSE, ORRIN, { book: 'Keeper Notes', uid: 7, title: 'Lamp Rules' }],
    scenes: [
        {
            id: 's3', messageIndex: 3, lastUserMessage: 'Who keeps the lighthouse tonight?', isCapped: false,
            messages: [{ name: 'Keeper Orrin', text: 'The lamp is lit on the north cliff.' }, { name: 'Wren', text: 'Who keeps the lighthouse tonight?' }],
            candidates: [
                { ...LIGHTHOUSE, sources: ['keys', 'high'], judged: true, why: 'The lighthouse is asked about.' },
                { ...ORRIN, sources: ['jev'], judged: null, why: '' },
            ],
        },
        { id: 's5', messageIndex: 5, lastUserMessage: 'Then find Orrin.', isCapped: false, candidates: [{ ...ORRIN, sources: ['keys'], judged: true, why: 'Named.' }] },
    ],
});
const datasetFile = dataset => ({ name: 'bench.json', size: 100, text: async () => (typeof dataset === 'string' ? dataset : JSON.stringify(dataset)) });
const validDataset = () => ({
    kind: 'lorebase-bench', version: 1, name: 'Harbor', chatId: 'chat-harbor',
    scenes: [{ id: 's3', messageIndex: 3, lastUserMessage: 'Who keeps the lighthouse tonight?', needed: [LIGHTHOUSE, [ORRIN, { book: 'Keeper Notes', uid: 7, title: 'Orrin' }]] }],
});
const report = (withB = true) => {
    const aggregate = { precision: 0.5, recall: 0.75, f2: 0.68, pickedRecall: 1, microRecall: 0.75, avgEntriesSent: 2, avgTokensSent: 300, avgSeconds: 1.5, failedScenes: 0, sceneCount: 1 };
    const row = { id: 's3', recall: 1, precision: 0.5, f2: 0.83, pickedRecall: 1, entriesSent: 2, tokensSent: 300, seconds: 1.5, failure: null, neededCount: 2, foundCount: 2, found: [LIGHTHOUSE], missed: [], extra: [ORRIN] };
    return {
        tool: 'vectfox-lorebase-bench', version: 1, dataset: { name: 'Harbor', sceneCount: 1 }, chatId: 'chat-harbor',
        warnings: ['The scene memory budget is not applied: each pick used its full Lore budget.'],
        profiles: { A: { name: 'current settings', accuracy: 'high', aggregate }, B: withB ? { name: 'overrides', accuracy: 'fast', aggregate } : null },
        comparison: withB ? { deltas: { recall: 0, precision: 0, f2: 0, avgTokensSent: 0 }, summary: { better: 0, worse: 0, same: 1 }, outcomes: { s3: 'same' } } : null,
        perScene: [{ id: 's3', messageIndex: 3, lastUserMessage: 'Who keeps the lighthouse tonight?', neededCount: 2, A: row, ...(withB ? { B: row } : {}) }],
    };
};

const byId = id => document.getElementById(id);
const click = id => byId(id).click();
const card = () => byId('VectFox_lorebase_bench_card');
const status = () => byId('VectFox_lorebase_bench_status').textContent;
const settle = () => new Promise(resolve => { setTimeout(resolve, 0); });
const checks = () => [...card().querySelectorAll('input[data-bench-check]')];

async function propose() {
    proposeLabels.mockResolvedValueOnce(proposal());
    click('VectFox_lorebase_bench_propose');
    await settle();
}

async function load(dataset) {
    host.pickedFile = datasetFile(dataset);
    click('VectFox_lorebase_bench_load');
    await settle();
    await settle();
}

beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = `<div id="VectFox_settings">${worldInfoPageMarkup()}</div>`;
    bindLoreBaseBench(settings);
});

describe('the LoreBase bench card', () => {
    it("sits after the tester card on the tester tab, with Scenes at its default", () => {
        expect(card().closest('[data-vfx-subtab-panel]').dataset.vfxSubtabPanel).toBe('tester');
        expect(byId('VectFox_lorebase_tester_card').compareDocumentPosition(card()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(byId('VectFox_lorebase_bench_scenes').value).toBe('20');
        expect(byId('VectFox_lorebase_bench_stop').disabled).toBe(true);
    });

    it('asks before proposing, with the scenes clamped to 50, and proposes nothing when cancelled', async () => {
        byId('VectFox_lorebase_bench_scenes').value = '80';
        confirmPopup.mockResolvedValueOnce(false);
        click('VectFox_lorebase_bench_propose');
        await settle();
        expect(confirmPopup.mock.calls[0][0].map(line => line.name ?? line.text)).toEqual([
            'Proposes labels for 50 scenes: up to 50 Jev calls, 50 picks and 50 judge calls.',
            'They may be billed.',
            'The judge is the LoreBase model, as High Accuracy: its marks are only proposals.',
        ]);
        expect(proposeLabels).not.toHaveBeenCalled();
        await propose();
        expect(proposeLabels).toHaveBeenCalledWith(expect.objectContaining({ count: 50, settings }));
    });

    it("names up to twice the High Accuracy pick calls when Second look is on", async () => {
        document.body.innerHTML = `<div id="VectFox_settings">${worldInfoPageMarkup()}</div>`;
        bindLoreBaseBench({ ...settings, lorebase_second_look: true });
        byId('VectFox_lorebase_bench_scenes').value = '3';
        confirmPopup.mockResolvedValueOnce(false);
        click('VectFox_lorebase_bench_propose');
        await settle();
        expect(JSON.stringify(confirmPopup.mock.calls.at(-1)[0])).toContain('up to 6 calls to the LoreBase model for High Accuracy\'s picks');
        expect(proposeLabels).not.toHaveBeenCalled();
    });

    it("lists each scene's candidates with their sources, the judge's marks checked, its notes and a Skip", async () => {
        await propose();
        expect(checks().map(box => box.checked)).toEqual([true, false, true]);
        const text = card().textContent;
        for (const words of ['Keys', 'Luna', 'Jev', 'The lighthouse is asked about.', 'Who keeps the lighthouse tonight?', 'Jev is not set up']) expect(text).toContain(words);
        expect(card().querySelectorAll('[data-bench-action="skip"]')).toHaveLength(2);
    });

    it('exports the checked labels of the scenes not skipped as a dataset', async () => {
        await propose();
        checks()[0].click();
        checks()[1].click();
        card().querySelectorAll('[data-bench-action="skip"]')[1].click();
        click('VectFox_lorebase_bench_export_dataset');
        const [text, fileName] = download.mock.calls[0];
        const exported = JSON.parse(text);
        expect(fileName).toMatch(/^vectfox-lorebase-bench-dataset-.+\.json$/);
        expect(exported).toMatchObject({ kind: 'lorebase-bench', chatId: 'chat-harbor' });
        expect(exported.scenes).toEqual([{ id: 's3', messageIndex: 3, lastUserMessage: 'Who keeps the lighthouse tonight?', needed: [ORRIN] }]);
    });

    it('adds an entry the candidates missed, checked', async () => {
        await propose();
        const scene = card().querySelector('select[data-bench-add-scene="1"]');
        scene.value = '2';
        card().querySelector('[data-bench-action="add"][data-bench-scene="1"]').click();
        click('VectFox_lorebase_bench_export_dataset');
        expect(JSON.parse(download.mock.calls[0][0]).scenes[1].needed).toEqual([ORRIN, { book: 'Keeper Notes', uid: 7, title: 'Lamp Rules' }]);
    });

    it('lists why a dataset file cannot be read, and reopens a valid one with its labels and groups checked', async () => {
        await load({ kind: 'other' });
        expect(byId('VectFox_lorebase_bench_result').textContent).toContain('dataset.kind');
        await load(validDataset());
        expect(checks().map(box => box.checked)).toEqual([true, true]);
        expect(card().textContent).toContain('Keeper Orrin or Orrin');
        click('VectFox_lorebase_bench_export_dataset');
        expect(JSON.parse(download.mock.calls[0][0]).scenes[0].needed).toEqual(validDataset().scenes[0].needed);
    });

    it('runs the labels on profile A and B, shows the figures and the deltas, and exports the report', async () => {
        await load(validDataset());
        byId('VectFox_lorebase_bench_overrides').value = '{"lorebase_accuracy":"fast"}';
        runBench.mockResolvedValueOnce(report());
        click('VectFox_lorebase_bench_run');
        await settle();
        expect(runBench).toHaveBeenCalledWith(expect.objectContaining({ settings, overridesB: '{"lorebase_accuracy":"fast"}', dataset: expect.objectContaining({ chatId: 'chat-harbor' }) }));
        const shown = byId('VectFox_lorebase_bench_result').textContent;
        for (const words of ['Precision', 'Recall', 'F2', '75.0%', 'Better / worse / same', '0 / 0 / 1', 'Keeper Orrin', 'The scene memory budget']) expect(shown).toContain(words);
        click('VectFox_lorebase_bench_export_report');
        expect(download.mock.calls[0][1]).toMatch(/^vectfox-lorebase-bench-harbor-.+\.json$/);
    });

    it('stops a run and says so', async () => {
        await load(validDataset());
        runBench.mockImplementationOnce(({ signal }) => new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), { name: 'AbortError' })), { once: true });
        }));
        click('VectFox_lorebase_bench_run');
        await settle();
        expect(byId('VectFox_lorebase_bench_stop').disabled).toBe(false);
        click('VectFox_lorebase_bench_stop');
        await settle();
        expect(status()).toBe('Run stopped.');
        expect(byId('VectFox_lorebase_bench_run').disabled).toBe(false);
    });

    it('asks for labels before a run', async () => {
        click('VectFox_lorebase_bench_run');
        await settle();
        expect(runBench).not.toHaveBeenCalled();
        expect(status()).toBe('Propose labels or load a dataset first.');
    });

    it("folds the scene's earlier messages under its last one", async () => {
        await propose();
        const folded = card().querySelector('details[data-bench-scene-messages="0"]');
        expect(folded.open).toBe(false);
        expect(folded.textContent).toContain('Keeper Orrin: The lamp is lit on the north cliff.');
    });

    it('refuses to export a dataset that Load dataset would refuse, and lists why', async () => {
        const crowded = proposal();
        crowded.scenes = [{ ...crowded.scenes[1], candidates: Array.from({ length: 31 }, (_, uid) => ({ book: 'Harbor Atlas', uid, title: `Entry ${uid}`, sources: ['keys'], judged: true, why: '' })) }];
        proposeLabels.mockResolvedValueOnce(crowded);
        click('VectFox_lorebase_bench_propose');
        await settle();
        click('VectFox_lorebase_bench_export_dataset');
        expect(download).not.toHaveBeenCalled();
        expect(byId('VectFox_lorebase_bench_result').textContent).toContain('needed');
        expect(status()).toBe('Dataset not exported.');
    });

    it("shows the proposal's notes while it runs", async () => {
        let finish;
        proposeLabels.mockImplementationOnce(({ onProgress }) => new Promise(resolve => {
            onProgress({ phase: 'start', done: 0, total: 2, sceneId: 's3', notes: ['Jev is not set up, so its pick was not a candidate source.'] });
            finish = () => resolve(proposal());
        }));
        click('VectFox_lorebase_bench_propose');
        await settle();
        expect(byId('VectFox_lorebase_bench_checklist').textContent).toContain('Jev is not set up');
        finish();
        await settle();
    });

    it('leaves no report to read or export after Stop', async () => {
        await load(validDataset());
        runBench.mockImplementationOnce(({ signal }) => new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), { name: 'AbortError' })), { once: true });
        }));
        click('VectFox_lorebase_bench_run');
        await settle();
        click('VectFox_lorebase_bench_stop');
        await settle();
        expect(byId('VectFox_lorebase_bench_result').innerHTML).toBe('');
        expect(byId('VectFox_lorebase_bench_export_report').disabled).toBe(true);
    });
});

describe("the bench card's Tester labels", () => {
    beforeEach(() => {
        document.body.innerHTML = `<div id="VectFox_settings">${worldInfoPageMarkup()}</div>`;
        bindLoreBaseBench(settings);
    });

    it("loads the chat's tester labels to check, an extra unchecked and a missing entry added, then exports them", async () => {
        const labels = await vi.importActual('../src/features/lorebase/lorebase-bench-labels-core.js');
        const scene = labels.testerSceneOf({
            sceneIndex: 3, lastUserMessage: 'Who keeps the lighthouse tonight?', failure: null,
            picks: [{ bookName: 'Harbor Atlas', uid: 0, title: 'Lighthouse of Vell', isSent: true }],
            skipped: [{ bookName: 'Harbor Atlas', uid: 4, title: 'Keeper Orrin' }],
        });
        host.testerLabels = labels.labelsOfTesterScenes([scene], 'chat-harbor');
        click('VectFox_lorebase_bench_load_tester');
        expect(status()).toBe('Loaded 1 scene labelled from the tester. Check them, then run or export them.');
        expect(checks().map(box => box.checked)).toEqual([true]);
        card().querySelector('[data-bench-action="add"]').click();
        click('VectFox_lorebase_bench_export_dataset');
        const exported = JSON.parse(download.mock.calls.at(-1)[0]);
        expect(exported.scenes[0].needed).toEqual([LIGHTHOUSE, ORRIN]);
    });

    it('says when the chat has no tester labels', () => {
        host.testerLabels = null;
        click('VectFox_lorebase_bench_load_tester');
        expect(status()).toBe('No scene of this chat is labelled from the tester. In the LoreBase tester, Label for the bench labels one.');
    });
});

describe("the bench report's Often missed", () => {
    const missedTwice = () => {
        const shown = report(false);
        const row = shown.perScene[0];
        const missedRow = { ...row.A, missed: [ORRIN] };
        shown.perScene = [
            { ...row, A: missedRow },
            { ...row, id: 's5', messageIndex: 5, lastUserMessage: 'Then find Orrin.', A: missedRow },
        ];
        return shown;
    };

    beforeEach(() => {
        document.body.innerHTML = `<div id="VectFox_settings">${worldInfoPageMarkup()}</div>`;
        bindLoreBaseBench(settings);
    });

    async function runMissed() {
        await load(validDataset());
        runBench.mockResolvedValueOnce(missedTwice());
        click('VectFox_lorebase_bench_run');
        await settle();
    }

    it('names the other entries of a missed group, any one of which the scene needed', async () => {
        await load(validDataset());
        const shown = missedTwice();
        for (const sceneRow of shown.perScene) sceneRow.A = { ...sceneRow.A, missedFacts: [[ORRIN, { book: 'Harbor Atlas', uid: 0, title: 'Lighthouse of Vell' }]] };
        runBench.mockResolvedValueOnce(shown);
        click('VectFox_lorebase_bench_run');
        await settle();
        expect(card().querySelector('[data-bench-rewrite="0"]').closest('.vfx-row').textContent).toContain('or Lighthouse of Vell');
    });

    it("offers new keys for an entry missed in 2 scenes, asks before the call, shows them, and saves only on Save", async () => {
        await runMissed();
        const propose = card().querySelector('[data-bench-rewrite="0"]');
        expect(propose.closest('.vfx-row').textContent).toContain('Keeper Orrin');
        expect(propose.closest('.vfx-row').textContent).toContain('missed in 2 scenes');
        proposeRewrite.mockResolvedValueOnce({
            entry: { uid: 4 }, current: { keys: ['Orrin'], description: 'The keeper.' },
            proposed: { keys: ['Orrin', 'the keeper'], description: 'Keeper Orrin; when the keeper is asked after.' },
        });
        confirmPopup.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
        propose.click();
        await settle();
        expect(confirmPopup.mock.calls.at(-2)[1]).toMatchObject({ okButton: 'Propose keys', isCostly: true });
        expect(proposeRewrite).toHaveBeenCalledWith(expect.objectContaining({ book: 'Harbor Atlas', uid: 4 }), settings, { signal: expect.any(AbortSignal) });
        expect(JSON.stringify(confirmPopup.mock.calls.at(-1)[0])).toContain('Orrin, the keeper');
        expect(confirmPopup.mock.calls.at(-1)[1]).toMatchObject({ okButton: 'Save' });
        expect(keepRewrite).toHaveBeenCalledWith('Harbor Atlas', { uid: 4 }, expect.objectContaining({ keys: ['Orrin', 'the keeper'] }));
        expect(status()).toBe('Saved new keys for Keeper Orrin. Run the bench again to see if it is found.');
    });

    it('stops the ask on Stop, saying so, and asks nothing about saving', async () => {
        await runMissed();
        proposeRewrite.mockImplementationOnce((_missed, _settings, { signal }) => new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }));
        confirmPopup.mockResolvedValueOnce(true);
        card().querySelector('[data-bench-rewrite="0"]').click();
        await settle();
        const asked = confirmPopup.mock.calls.length;
        click('VectFox_lorebase_bench_stop');
        await settle();
        expect(status()).toBe('Stopped.');
        expect(confirmPopup).toHaveBeenCalledTimes(asked);
        expect(keepRewrite).not.toHaveBeenCalled();
    });

    it('saves nothing when the proposal is not kept', async () => {
        await runMissed();
        proposeRewrite.mockResolvedValueOnce({ entry: { uid: 4 }, current: { keys: [], description: '' }, proposed: { keys: ['x'], description: '' } });
        confirmPopup.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
        card().querySelector('[data-bench-rewrite="0"]').click();
        await settle();
        expect(keepRewrite).not.toHaveBeenCalled();
        expect(status()).toBe('New keys for Keeper Orrin not saved.');
    });
});

describe("the bench card's Tune", () => {
    const tuneSettings = { lorebase_accuracy: 'high', lorebase_pick_limit: 6, lorebase_lore_budget_tokens: 4000 };
    const aggregate = (f2, avgTokensSent) => ({ precision: 0.5, recall: 0.75, f2, avgTokensSent, failedScenes: 0, sceneCount: 1 });
    const tuned = () => ({
        tool: 'vectfox-lorebase-bench-tune', accuracy: 'high', current: { pickLimit: 6, loreBudget: 4000 }, calls: 3,
        points: [{ pickLimit: 6, loreBudget: 4000, aggregate: aggregate(0.6, 2000) }, { pickLimit: 8, loreBudget: 4000, aggregate: aggregate(0.7, 2500) }],
        best: { pickLimit: 8, loreBudget: 4000, aggregate: aggregate(0.7, 2500) },
    });

    beforeEach(() => {
        document.body.innerHTML = `<div id="VectFox_settings">${worldInfoPageMarkup()}</div>`;
        bindLoreBaseBench(tuneSettings);
    });

    it('asks first with how many picks it runs, shows every point and the best, and puts the best in profile B on request', async () => {
        await load(validDataset());
        tuneBench.mockResolvedValueOnce(tuned());
        confirmPopup.mockResolvedValueOnce(true);
        click('VectFox_lorebase_bench_tune');
        await settle();
        expect(JSON.stringify(confirmPopup.mock.calls.at(-1)[0])).toContain('3 picks');
        expect(confirmPopup.mock.calls.at(-1)[1]).toMatchObject({ okButton: 'Tune', isCostly: true });
        expect(tuneBench).toHaveBeenCalledWith(expect.objectContaining({ settings: tuneSettings, dataset: expect.objectContaining({ chatId: 'chat-harbor' }) }));
        const shown = byId('VectFox_lorebase_bench_result').textContent;
        for (const words of ['Pick limit 8, Lore budget 4000', '70.0%', 'Best']) expect(shown).toContain(words);
        card().querySelector('[data-bench-tune-best]').click();
        expect(JSON.parse(byId('VectFox_lorebase_bench_overrides').value)).toEqual({ lorebase_pick_limit: 8, lorebase_lore_budget_tokens: 4000 });
        expect(status()).toBe('Profile B now holds the best point. Run compares it with your settings.');
    });

    it("names up to twice the calls when High Accuracy's Second look is on", async () => {
        document.body.innerHTML = `<div id="VectFox_settings">${worldInfoPageMarkup()}</div>`;
        bindLoreBaseBench({ ...tuneSettings, lorebase_second_look: true });
        await load(validDataset());
        confirmPopup.mockResolvedValueOnce(false);
        click('VectFox_lorebase_bench_tune');
        await settle();
        expect(JSON.stringify(confirmPopup.mock.calls.at(-1)[0])).toContain('up to 6 calls to the LoreBase model');
    });

    it('runs nothing when the confirmation is declined', async () => {
        await load(validDataset());
        confirmPopup.mockResolvedValueOnce(false);
        click('VectFox_lorebase_bench_tune');
        await settle();
        expect(tuneBench).not.toHaveBeenCalled();
    });

    it('refuses on Accurate and Fast [Jev] before any confirmation or pick, saying why', async () => {
        document.body.innerHTML = `<div id="VectFox_settings">${worldInfoPageMarkup()}</div>`;
        bindLoreBaseBench({ ...tuneSettings, lorebase_accuracy: 'accurate' });
        await load(validDataset());
        confirmPopup.mockClear();
        click('VectFox_lorebase_bench_tune');
        await settle();
        expect(confirmPopup).not.toHaveBeenCalled();
        expect(tuneBench).not.toHaveBeenCalled();
        expect(status()).toContain('Tune is not available on Accurate and Fast [Jev]');
        expect(status()).toContain('Profile B overrides');
    });
});

describe("the bench report's Accuracy labels", () => {
    it('names each of the three Accuracy choices beside the profile name', () => {
        const shown = report(false);
        for (const [accuracy, name] of [['fast', 'Fast and Cheap [Jev]'], ['accurate', 'Accurate and Fast [Jev]'], ['high', 'High Accuracy']]) {
            shown.profiles.A.accuracy = accuracy;
            expect(benchReportMarkup(shown)).toContain(`current settings, ${name}`);
        }
    });

    it('labels a Tune by its Lore budget alone on a Jev choice, and by both on High Accuracy', () => {
        const point = { pickLimit: 6, loreBudget: 4000, aggregate: { f2: 0.6, recall: 0.75, precision: 0.5, avgTokensSent: 2000 } };
        const tune = accuracy => ({ accuracy, current: { pickLimit: 6, loreBudget: 4000 }, calls: 3, points: [point], best: null });
        for (const accuracy of ['fast', 'accurate']) {
            const shown = tuneReportMarkup(tune(accuracy));
            expect(shown).toContain('Lore budget 4000');
            expect(shown).not.toContain('Pick limit 6, Lore budget 4000');
        }
        expect(tuneReportMarkup(tune('high'))).toContain('Pick limit 6, Lore budget 4000');
    });
});
