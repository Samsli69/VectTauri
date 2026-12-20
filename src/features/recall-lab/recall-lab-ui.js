/**
 * ============================================================================
 * RECALL LAB — DIALOG
 * ============================================================================
 * The Action page's Recall Lab dialog (recall-lab-markup.js draws it): load or paste
 * a dataset JSON, optionally paste profile B overrides, run it against the open
 * chat's EventBase retrieval, read the summary and per-question table, and export
 * the report JSON. No setting is written, nothing is injected, and no extraction
 * LLM call is made; the query embeddings the configured provider may bill are
 * stated in the dialog and in the report's warnings.
 * ============================================================================
 */

import { extension_settings } from '../../sillytavern/settings.js';
import { openPanelPopup } from '../../sillytavern/popup.js';
import { download } from '../../sillytavern/extension-runtime.js';
import { log } from '../../sillytavern/log.js';
import { pickFiles, pickedFileTooLarge } from '../../shared/pick-files.js';
import { emptyState } from '../../shared/gui-dna/gui-dna-core.js';
import { reportFileName, validateDataset, validateOverrides } from './recall-lab-core.js';
import { runRecallLab } from './recall-lab-runner.js';
import { RECALL_LAB_IDS, collectionOptions, errorMarkup, recallLabMarkup, reportMarkup } from './recall-lab-markup.js';

/** Ceiling for a dataset file read whole into the dataset box. */
export const RECALL_LAB_MAX_FILE_BYTES = 2 * 1024 * 1024;

/** A tiny dataset to try the dialog before writing one for the open chat. */
const EXAMPLE_DATASET = {
    version: 1,
    name: 'Example — the harbor key',
    description: 'A two-question example; replace the event IDs with ones from your chat.',
    k: 5,
    scenario: {
        events: [
            { event_id: 'example_key', event_type: 'item_acquired', summary: 'Ana finds a brass key in the harbor.' },
            { event_id: 'example_promise', event_type: 'promise_or_oath', summary: 'Ana promises the harbor master to return the key.' },
        ],
    },
    questions: [
        { id: 'q-example-key', query: 'Where did Ana find the brass key?', expectedEventIds: ['example_key'], type: 'fact' },
        { id: 'q-example-promise', query: 'What did Ana promise the harbor master?', expectedEventIds: ['example_promise'], forbiddenEventIds: ['example_key'], type: 'thread' },
    ],
};

/** The open dialog's root, so a second open while it shows draws no second dialog. */
let openRoot = null;

const part = (root, name) => root.querySelector(`[data-recall-part="${name}"]`);
const action = (root, name) => root.querySelector(`[data-recall-action="${name}"]`);

function setStatus(root, text) {
    const slot = part(root, 'status');
    if (slot) slot.textContent = text;
}

function setResult(root, markup) {
    const slot = part(root, 'result');
    if (slot) slot.innerHTML = markup;
}

function setExportEnabled(root, isEnabled) {
    const button = action(root, 'export');
    if (button) button.disabled = !isEnabled;
}

function setRunEnabled(root, isEnabled) {
    const button = action(root, 'run');
    if (button) button.disabled = !isEnabled;
}

function readOverrides(raw) {
    if (!String(raw ?? '').trim()) return { ok: true, overrides: null, errors: [] };
    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch (error) {
        return { ok: false, overrides: null, errors: [`Invalid JSON: ${error.message}`] };
    }
    return validateOverrides(parsed);
}

const reportEmpty = () => emptyState({ icon: 'fa-table-list', text: 'Run a dataset to see per-question results.' });

/** The adapter the dialog lists collections with and runs on: the one given, else the real EventBase adapter. */
async function dialogAdapter(adapter) {
    if (adapter) return adapter;
    const { createEventBaseAdapter } = await import('./recall-lab-eventbase.js');
    return createEventBaseAdapter();
}

/** Fill the profile B collection choices; a listing that fails leaves "Same as profile A" alone. */
async function fillCollections(root, adapter, settings) {
    const slot = root.querySelector(`#${RECALL_LAB_IDS.collectionB}`);
    if (!slot || typeof adapter?.listCollections !== 'function') return;
    try {
        const collections = adapter.listCollections(settings) ?? [];
        const preflight = typeof adapter.preflight === 'function' ? await adapter.preflight(settings) : null;
        slot.innerHTML = collectionOptions(collections, preflight?.collection?.registryKey ?? null).join('');
    } catch (error) {
        log.warn('VectFox Recall Lab: the EventBase collections could not be listed:', error);
    }
}

/**
 * Open Recall Lab. Resolves when the dialog closes; a run still in flight is
 * cancelled when the dialog closes. Optional `adapter` replaces the EventBase
 * adapter, for a caller or a test supplying its own retrieval seam.
 *
 * @param {{adapter?: object|null}} [options]
 * @returns {Promise<void>}
 */
export async function openRecallLab({ adapter = null } = {}) {
    if (openRoot) return;
    const template = document.createElement('template');
    template.innerHTML = recallLabMarkup();
    const root = template.content.firstElementChild;
    openRoot = root;
    const controller = new AbortController();
    let lastReport = null;
    let isRunning = false;
    const labAdapter = dialogAdapter(adapter);

    const closeRunIfOpen = () => {
        if (isRunning) controller.abort();
    };

    const loadFile = async () => {
        const [file] = await pickFiles({ accept: '.json' });
        if (!file) return;
        const tooLarge = pickedFileTooLarge(file, RECALL_LAB_MAX_FILE_BYTES);
        if (tooLarge) {
            setResult(root, errorMarkup({ title: 'The dataset file is too large.', issues: [tooLarge] }));
            setStatus(root, 'File not loaded.');
            return;
        }
        try {
            const text = await file.text();
            root.querySelector(`#${RECALL_LAB_IDS.dataset}`).value = text;
            lastReport = null;
            setExportEnabled(root, false);
            setResult(root, reportEmpty());
            setStatus(root, `Loaded ${file.name}.`);
        } catch (error) {
            log.warn('VectFox Recall Lab: the dataset file could not be read:', error);
            setResult(root, errorMarkup({ title: 'The dataset file could not be read.', issues: [String(error?.message || error)] }));
            setStatus(root, 'File not loaded.');
        }
    };

    const loadExample = () => {
        root.querySelector(`#${RECALL_LAB_IDS.dataset}`).value = JSON.stringify(EXAMPLE_DATASET, null, 2);
        root.querySelector(`#${RECALL_LAB_IDS.overrides}`).value = '';
        lastReport = null;
        setExportEnabled(root, false);
        setResult(root, reportEmpty());
        setStatus(root, 'Example dataset loaded.');
    };

    const run = async () => {
        if (isRunning) return;
        const datasetText = root.querySelector(`#${RECALL_LAB_IDS.dataset}`).value;
        const checkedDataset = validateDataset(datasetText);
        if (!checkedDataset.ok) {
            setResult(root, errorMarkup({ title: 'The dataset is not valid.', issues: checkedDataset.errors }));
            setStatus(root, 'Fix the dataset first.');
            return;
        }
        const overrides = readOverrides(root.querySelector(`#${RECALL_LAB_IDS.overrides}`).value);
        if (!overrides.ok) {
            setResult(root, errorMarkup({ title: 'Profile B overrides are not valid.', issues: overrides.errors }));
            setStatus(root, 'Fix the overrides first.');
            return;
        }
        isRunning = true;
        setRunEnabled(root, false);
        setExportEnabled(root, false);
        setResult(root, reportEmpty());
        setStatus(root, `Starting ${checkedDataset.dataset.questions.length} question(s)…`);
        try {
            const report = await runRecallLab({
                dataset: checkedDataset.dataset,
                settings: extension_settings.vecttauri || {},
                overridesB: overrides.overrides,
                collectionB: root.querySelector(`#${RECALL_LAB_IDS.collectionB}`)?.value || null,
                adapter: await labAdapter,
                signal: controller.signal,
                onProgress: ({ phase, done, total, questionId, profile, collectionName }) => {
                    if (phase === 'listing') setStatus(root, `Reading collection ${collectionName}…`);
                    else if (phase === 'start') setStatus(root, `Running ${Math.min(done + 1, total)}/${total} (${profile}: ${questionId})…`);
                    else setStatus(root, `Ran ${done}/${total} (${profile})…`);
                },
            });
            lastReport = report;
            setResult(root, reportMarkup(report));
            setExportEnabled(root, true);
            setStatus(root, `Ran ${report.dataset.questionCount} question(s), K=${report.k}.`);
            log.lifecycle(`VectFox Recall Lab: ran ${report.dataset.questionCount} question(s), K=${report.k}${report.profiles.B ? ' (A/B)' : ''}`);
        } catch (error) {
            if (error?.name === 'AbortError') {
                setStatus(root, 'Run cancelled.');
                return;
            }
            log.warn('VectFox Recall Lab: the run failed:', error);
            setResult(root, errorMarkup({ title: error?.message || 'Recall Lab run failed.', issues: Array.isArray(error?.issues) ? error.issues : [] }));
            setStatus(root, 'Run failed.');
        } finally {
            isRunning = false;
            setRunEnabled(root, true);
        }
    };

    const exportReport = () => {
        if (!lastReport) {
            setStatus(root, 'Run a dataset before exporting.');
            return;
        }
        download(JSON.stringify(lastReport, null, 2), reportFileName(lastReport.dataset.name, new Date()), 'application/json');
        setStatus(root, 'Report exported.');
        log.lifecycle(`VectFox Recall Lab: exported report "${lastReport.dataset.name ?? '(unnamed)'}"`);
    };

    root.addEventListener('click', (event) => {
        const button = event.target.closest('[data-recall-action]');
        if (!button || button.disabled) return;
        switch (button.dataset.recallAction) {
            case 'load-file': void loadFile(); break;
            case 'load-example': loadExample(); break;
            case 'run': void run(); break;
            case 'export': exportReport(); break;
            default: break;
        }
    });

    void labAdapter.then(ready => fillCollections(root, ready, extension_settings.vecttauri || {}))
        .catch(error => log.warn('VectFox Recall Lab: the EventBase adapter could not be loaded:', error));
    try {
        await openPanelPopup(root);
    } finally {
        closeRunIfOpen();
        if (openRoot === root) openRoot = null;
    }
}
