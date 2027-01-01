/**
 * The WorldInfo page's LoreBase bench card (lorebase-bench-markup.js draws it), on the LoreBase tester tab. Propose
 * labels for scenes of the open chat, after a confirmation, as they may be billed; check, uncheck, add and skip in the
 * checklist; export the labels as a dataset, load one, or load the chat's scenes labelled from the tester; run it on profile A, and on profile B with overrides; stop a
 * run; export the report. Labels live in the card until the page reloads: the exported file is what keeps them.
 */
import { confirmPopup } from '../../sillytavern/popup.js';
import { download } from '../../sillytavern/extension-runtime.js';
import { labFileName } from '../../shared/lab-report.js';
import { pickFiles, pickedFileTooLarge } from '../../shared/pick-files.js';
import {
    SCENES_DEFAULT, SCENES_MAX, benchDatasetOf, keepRewrite, oftenMissed, proposeLabels, proposeRewrite, runBench, testerLabelsHere, tuneBench,
    tuneCallCount, tuneGrid, tuneModelCallsMost, validateBenchDataset,
} from '../lorebase/index.js';
import { BENCH_ID, TUNE_ACCURATE_REFUSAL, benchChecklistMarkup, benchErrorMarkup, benchNotesMarkup, benchReportMarkup, tuneReportMarkup } from './lorebase-bench-markup.js';

/** Ceiling for a dataset file read whole. */
const MAX_DATASET_BYTES = 2 * 1024 * 1024;
const DATASET_FILE_PREFIX = 'vectfox-lorebase-bench-dataset';
const REPORT_FILE_PREFIX = 'vectfox-lorebase-bench';

/**
 * The card's state: the labels being checked (null before a proposal or a load), the last report, and the running
 * proposal's or run's controller.
 */
const bench = { labels: null, report: null, missed: [], tune: null, controller: null };

const element = id => document.getElementById(id);

function setStatus(text) {
    const status = element(BENCH_ID.status);
    if (status) status.textContent = text;
}

function setResult(markup) {
    const result = element(BENCH_ID.result);
    if (result) result.innerHTML = markup;
}

function drawButtons() {
    const isBusy = Boolean(bench.controller);
    for (const id of [BENCH_ID.propose, BENCH_ID.load, BENCH_ID.loadTester, BENCH_ID.run, BENCH_ID.tune]) element(id).disabled = isBusy;
    element(BENCH_ID.stop).disabled = !isBusy;
    element(BENCH_ID.exportDataset).disabled = isBusy || !bench.labels;
    element(BENCH_ID.exportReport).disabled = isBusy || !bench.report;
}

function drawLabels() {
    element(BENCH_ID.checklist).innerHTML = bench.labels ? benchChecklistMarkup(bench.labels) : '';
    drawButtons();
}

const scenesCount = () => Math.min(SCENES_MAX, Math.max(1, Math.round(Number(element(BENCH_ID.scenes).value) || SCENES_DEFAULT)));

/** A proposal's scenes as labels to check: the judge's needed marks checked. */
function labelsOfProposal(proposal) {
    return {
        chatId: proposal.chatId,
        name: null,
        notes: proposal.notes,
        entries: proposal.entries,
        scenes: proposal.scenes.map(scene => ({
            ...scene,
            note: null,
            isSkipped: false,
            candidates: scene.candidates.map(candidate => ({ ...candidate, isChecked: candidate.judged === true })),
        })),
    };
}

/** A loaded dataset's scenes as labels to check: each fact checked, a group as one row. */
function labelsOfDataset(dataset) {
    return {
        chatId: dataset.chatId,
        name: dataset.name,
        notes: [],
        entries: [],
        scenes: dataset.scenes.map(scene => ({
            id: scene.id,
            messageIndex: scene.messageIndex,
            lastUserMessage: scene.lastUserMessage,
            note: scene.note,
            isCapped: false,
            isSkipped: false,
            candidates: scene.needed.map(fact => ({
                ...fact[0],
                title: fact.map(entry => entry.title || `entry ${entry.uid}`).join(' or '),
                ...(fact.length > 1 ? { group: fact } : {}),
                sources: [],
                why: '',
                judged: null,
                isChecked: true,
            })),
        })),
    };
}

/** The checked labels of the scenes not skipped, as a dataset file. */
function labelledDataset() {
    const { labels } = bench;
    return benchDatasetOf({
        name: labels.name ?? `LoreBase bench, ${labels.chatId ?? 'chat'}`,
        chatId: labels.chatId,
        scenes: labels.scenes.filter(scene => !scene.isSkipped).map(scene => ({
            id: scene.id,
            messageIndex: scene.messageIndex,
            lastUserMessage: scene.lastUserMessage,
            note: scene.note,
            needed: scene.candidates.filter(candidate => candidate.isChecked)
                .map(candidate => candidate.group ?? [{ book: candidate.book, uid: candidate.uid, title: candidate.title }]),
        })),
    });
}

/** Run a proposal or a bench run with a controller Stop aborts, the buttons following it. */
async function withController(job) {
    bench.controller = new AbortController();
    drawButtons();
    try {
        return await job(bench.controller.signal);
    } finally {
        bench.controller = null;
        drawButtons();
    }
}

function showFailure(error, title) {
    setResult(benchErrorMarkup({ title: error?.message || title, issues: Array.isArray(error?.issues) ? error.issues : [] }));
}

async function propose(settings) {
    const count = scenesCount();
    element(BENCH_ID.scenes).value = String(count);
    // High Accuracy's pick asks again when Second look is on, so each scene may cost two calls to the LoreBase model.
    const pickCallsMost = settings.lorebase_second_look === true ? count * 2 : count;
    const secondLook = pickCallsMost > count
        ? ` With Second look on, that is up to ${pickCallsMost} calls to the LoreBase model for High Accuracy's picks.`
        : '';
    const isConfirmed = await confirmPopup([
        { name: `Proposes labels for ${count} scenes: up to ${count} Jev calls, ${count} picks and ${count} judge calls.${secondLook}` },
        { text: 'They may be billed.' },
        { text: 'The judge is the LoreBase model, as High Accuracy: its marks are only proposals.' },
    ], { okButton: 'Propose labels', isCostly: true });
    if (!isConfirmed) return;
    setResult('');
    setStatus(`Proposing labels for ${count} scenes…`);
    try {
        const proposal = await withController(signal => proposeLabels({
            count,
            settings,
            signal,
            onProgress: ({ phase, done, total, notes = [] }) => {
                setStatus(phase === 'start' ? `Proposing scene ${done + 1}/${total}…` : `Proposed ${done}/${total} scenes…`);
                if (notes.length) element(BENCH_ID.checklist).innerHTML = benchNotesMarkup(notes);
            },
        }));
        bench.labels = labelsOfProposal(proposal);
        bench.report = null;
        drawLabels();
        setStatus(`Proposed labels for ${proposal.scenes.length} scenes. Check them, then run or export them.`);
    } catch (error) {
        drawLabels();
        if (error?.name === 'AbortError') {
            setStatus('Proposal stopped.');
            return;
        }
        showFailure(error, 'Proposing labels failed.');
        setStatus('Proposing labels failed.');
    }
}

async function loadDataset() {
    const [file] = await pickFiles({ accept: '.json' });
    if (!file) return;
    const tooLarge = pickedFileTooLarge(file, MAX_DATASET_BYTES);
    if (tooLarge) {
        setResult(benchErrorMarkup({ title: 'The dataset file is too large.', issues: [tooLarge] }));
        setStatus('Dataset not loaded.');
        return;
    }
    let text;
    try {
        text = await file.text();
    } catch (error) {
        setResult(benchErrorMarkup({ title: 'The dataset file could not be read.', issues: [String(error?.message || error)] }));
        setStatus('Dataset not loaded.');
        return;
    }
    const checked = validateBenchDataset(text);
    if (!checked.ok) {
        setResult(benchErrorMarkup({ title: 'The dataset is not valid.', issues: checked.errors }));
        setStatus('Dataset not loaded.');
        return;
    }
    bench.labels = labelsOfDataset(checked.dataset);
    bench.report = null;
    setResult('');
    drawLabels();
    setStatus(`Loaded ${file.name}: ${checked.dataset.scenes.length} scenes.`);
}

/** Tester labels: the scenes of the open chat labelled from the LoreBase tester, as labels to check. */
function loadTesterLabels() {
    const labels = testerLabelsHere();
    if (!labels) {
        setStatus('No scene of this chat is labelled from the tester. In the LoreBase tester, Label for the bench labels one.');
        return;
    }
    bench.labels = labels;
    bench.report = null;
    setResult('');
    drawLabels();
    const count = labels.scenes.length;
    setStatus(`Loaded ${count} ${count === 1 ? 'scene' : 'scenes'} labelled from the tester. Check them, then run or export them.`);
}

function exportDataset() {
    if (!bench.labels) return;
    const dataset = labelledDataset();
    if (!dataset.scenes.length) {
        setStatus('Every scene is skipped: there is nothing to export.');
        return;
    }
    const checked = validateBenchDataset(dataset);
    if (!checked.ok) {
        setResult(benchErrorMarkup({ title: 'Load dataset would refuse these labels.', issues: checked.errors }));
        setStatus('Dataset not exported.');
        return;
    }
    download(JSON.stringify(dataset, null, 2), labFileName(DATASET_FILE_PREFIX, dataset.name), 'application/json');
    setStatus('Dataset exported.');
}

async function run(settings) {
    if (!bench.labels) {
        setStatus('Propose labels or load a dataset first.');
        return;
    }
    const dataset = labelledDataset();
    if (!dataset.scenes.length) {
        setStatus('Every scene is skipped: there is nothing to run.');
        return;
    }
    bench.report = null;
    setResult('');
    setStatus(`Running ${dataset.scenes.length} scenes…`);
    try {
        const report = await withController(signal => runBench({
            dataset,
            settings,
            overridesB: element(BENCH_ID.overrides).value,
            signal,
            onProgress: ({ phase, done, total, profile }) => setStatus(phase === 'start' ? `Picking ${done + 1}/${total} (profile ${profile})…` : `Picked ${done}/${total}…`),
        }));
        bench.report = report;
        bench.missed = oftenMissed(report);
        setResult(benchReportMarkup(report, bench.missed));
        drawButtons();
        setStatus(`Ran ${report.dataset.sceneCount} scenes${report.profiles.B ? ' on profiles A and B' : ''}.`);
    } catch (error) {
        if (error?.name === 'AbortError') {
            setStatus('Run stopped.');
            return;
        }
        showFailure(error, 'The run failed.');
        setStatus('The run failed.');
    }
}

/**
 * Tune: after a confirmation naming how many picks it runs, as they may be billed, run the labels over a small grid of
 * Pick limits and Lore budgets and show each point, the best marked. No setting changes.
 * @param {object} settings
 */
async function tune(settings) {
    if (!bench.labels) {
        setStatus('Propose labels or load a dataset first.');
        return;
    }
    const dataset = labelledDataset();
    if (!dataset.scenes.length) {
        setStatus('Every scene is skipped: there is nothing to tune on.');
        return;
    }
    const grid = tuneGrid(settings);
    if (grid.accuracy === 'accurate') {
        setStatus(TUNE_ACCURATE_REFUSAL);
        return;
    }
    const calls = tuneCallCount(grid, dataset.scenes.length);
    const callsMost = tuneModelCallsMost(grid, dataset.scenes.length, settings);
    const secondLook = callsMost > calls ? ` With Second look on, that is up to ${callsMost} calls to the LoreBase model.` : '';
    const tried = grid.accuracy === 'high'
        ? `Pick limits ${grid.pickLimits.join(', ')} and Lore budgets ${grid.loreBudgets.join(', ')}`
        : `Lore budgets ${grid.loreBudgets.join(', ')}`;
    const isConfirmed = await confirmPopup([
        { name: `Tunes on ${dataset.scenes.length} scenes: ${tried}. That is ${calls} picks.${secondLook}` },
        { text: 'Each Lore budget is scored from the same picks, so it needs no call of its own. They may be billed.' },
        { text: 'Your settings are not changed.' },
    ], { okButton: 'Tune', isCostly: true });
    if (!isConfirmed) return;
    setResult('');
    setStatus(`Tuning on ${dataset.scenes.length} scenes…`);
    try {
        bench.tune = await withController(signal => tuneBench({
            dataset, settings, signal,
            onProgress: ({ phase, done, total }) => setStatus(phase === 'start' ? `Picking ${done + 1}/${total}…` : `Picked ${done}/${total}…`),
        }));
        setResult(tuneReportMarkup(bench.tune));
        setStatus(bench.tune.best
            ? `Tuned: the best is ${grid.accuracy === 'high' ? `Pick limit ${bench.tune.best.pickLimit}, ` : ''}Lore budget ${bench.tune.best.loreBudget}.`
            : 'Tuned, but every pick failed.');
    } catch (error) {
        if (error?.name === 'AbortError') {
            setStatus('Tune stopped.');
            return;
        }
        showFailure(error, 'Tune failed.');
        setStatus('Tune failed.');
    }
}

/** Put Tune's best point in profile B's overrides, for Run to compare with the current settings. */
function putBestInProfileB() {
    const best = bench.tune?.best;
    if (!best) return;
    element(BENCH_ID.overrides).value = JSON.stringify({ lorebase_pick_limit: best.pickLimit, lorebase_lore_budget_tokens: best.loreBudget });
    setStatus('Profile B now holds the best point. Run compares it with your settings.');
}

function exportReport() {
    if (!bench.report) return;
    download(JSON.stringify(bench.report, null, 2), labFileName(REPORT_FILE_PREFIX, bench.report.dataset.name), 'application/json');
    setStatus('Report exported.');
}

const keysLine = keys => (keys.length ? keys.join(', ') : 'none');

/**
 * Propose keys for an entry the run often missed: after a confirmation, as the call may be billed, ask LoreBase's model
 * for new keys and a description, show them beside what the entry has now, and save them only on Save.
 * @param {number} index - In bench.missed
 * @param {object} settings
 */
async function proposeKeys(index, settings) {
    const missed = bench.missed[index];
    if (!missed || bench.controller) return;
    const title = missed.title || `entry ${missed.uid}`;
    const isAsked = await confirmPopup([
        { name: `Asks LoreBase's model for new keys and a description for ${title}, from the ${missed.scenes.length} scenes it was missed in.` },
        { text: 'One call, asked again if its answer cannot be read. It may be billed.' },
    ], { okButton: 'Propose keys', isCostly: true });
    if (!isAsked) return;
    setStatus(`Asking for new keys for ${title}…`);
    let proposal;
    try {
        proposal = await withController(signal => proposeRewrite(missed, settings, { signal }));
    } catch (error) {
        if (error?.name === 'AbortError') {
            setStatus('Stopped.');
            return;
        }
        showFailure(error, 'Proposing keys failed.');
        setStatus('Proposing keys failed.');
        return;
    }
    const { current, proposed } = proposal;
    const isKept = await confirmPopup([
        { name: `New keys for ${title}` },
        { text: 'Keys now', name: keysLine(current.keys) },
        { text: 'Proposed keys', name: keysLine(proposed.keys) },
        { text: 'Description now', name: current.description || 'none' },
        { text: 'Proposed description', name: proposed.description || 'none' },
        { text: "Save replaces the entry's keys and description, as its edit dialog does." },
    ], { okButton: 'Save' });
    if (!isKept) {
        setStatus(`New keys for ${title} not saved.`);
        return;
    }
    try {
        await keepRewrite(missed.book, proposal.entry, proposed);
        setStatus(`Saved new keys for ${title}. Run the bench again to see if it is found.`);
    } catch (error) {
        showFailure(error, 'Saving the keys failed.');
        setStatus('Saving the keys failed.');
    }
}

/** A click in the checklist: a box checked or unchecked, a scene skipped or included, an entry added. */
function onChecklistClick(event) {
    const box = event.target.closest('input[data-bench-check]');
    if (box) {
        const [sceneIndex, candidateIndex] = box.dataset.benchCheck.split('/').map(Number);
        bench.labels.scenes[sceneIndex].candidates[candidateIndex].isChecked = box.checked;
        return;
    }
    const action = event.target.closest('[data-bench-action]');
    if (!action) return;
    const scene = bench.labels.scenes[Number(action.dataset.benchScene)];
    if (action.dataset.benchAction === 'skip') scene.isSkipped = !scene.isSkipped;
    if (action.dataset.benchAction === 'add') {
        const picked = element(BENCH_ID.checklist).querySelector(`select[data-bench-add-scene="${action.dataset.benchScene}"]`);
        const entry = bench.labels.entries[Number(picked?.value)];
        if (!entry) return;
        scene.candidates.push({ ...entry, sources: ['added'], why: '', judged: null, isChecked: true });
    }
    drawLabels();
}

/**
 * Wire the bench card. Called once, as the panel is mounted.
 * @param {object} settings - The settings panel's settings object, which proposals and runs read
 */
export function bindLoreBaseBench(settings) {
    const scenes = element(BENCH_ID.scenes);
    if (!scenes) return;
    scenes.value = String(SCENES_DEFAULT);
    scenes.max = String(SCENES_MAX);
    element(BENCH_ID.propose).addEventListener('click', () => { void propose(settings); });
    element(BENCH_ID.load).addEventListener('click', () => { void loadDataset(); });
    element(BENCH_ID.loadTester).addEventListener('click', loadTesterLabels);
    element(BENCH_ID.exportDataset).addEventListener('click', exportDataset);
    element(BENCH_ID.run).addEventListener('click', () => { void run(settings); });
    element(BENCH_ID.tune).addEventListener('click', () => { void tune(settings); });
    element(BENCH_ID.stop).addEventListener('click', () => bench.controller?.abort());
    element(BENCH_ID.exportReport).addEventListener('click', exportReport);
    element(BENCH_ID.checklist).addEventListener('click', onChecklistClick);
    element(BENCH_ID.result).addEventListener('click', event => {
        const rewrite = event.target.closest('[data-bench-rewrite]');
        if (rewrite) void proposeKeys(Number(rewrite.dataset.benchRewrite), settings);
        if (event.target.closest('[data-bench-tune-best]')) putBestInProfileB();
    });
    bench.labels = null;
    bench.report = null;
    drawLabels();
}
