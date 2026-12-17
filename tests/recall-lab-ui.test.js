/**
 * @vitest-environment jsdom
 *
 * Recall Lab's dialog (src/features/recall-lab/recall-lab-ui.js), driven as a user would:
 * it opens on the Action page's dataset/overrides boxes, loads an example or a JSON file,
 * validates both boxes before running, runs profile A and optional B through the injected
 * adapter seam, renders the summary and per-question table, and exports the report JSON.
 */
/* global document -- this file runs under the jsdom environment */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({
    dialogs: [],
    download: vi.fn(),
    pickFiles: vi.fn(async () => []),
    logWarn: vi.fn(),
    logLifecycle: vi.fn(),
    extensionSettings: { vecttauri: { vector_backend: 'qdrant' } },
}));

vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: host.extensionSettings }));
vi.mock('../src/sillytavern/popup.js', () => ({
    openPanelPopup: vi.fn(root => {
        document.body.append(root);
        return new Promise(resolve => { host.dialogs.push({ root, resolve }); });
    }),
}));
vi.mock('../src/sillytavern/extension-runtime.js', () => ({ download: host.download }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: host.logWarn, lifecycle: host.logLifecycle, error: vi.fn() } }));
vi.mock('../src/shared/pick-files.js', () => ({
    pickFiles: host.pickFiles,
    pickedFileTooLarge: (file, max) => (typeof file?.size === 'number' && file.size > max ? `File too large: ${file.size} bytes (max ${max} bytes).` : ''),
}));

const { openRecallLab, RECALL_LAB_MAX_FILE_BYTES } = await import('../src/features/recall-lab/recall-lab-ui.js');

const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const click = (root, name) => root.querySelector(`[data-recall-action="${name}"]`).click();
const part = (root, name) => root.querySelector(`[data-recall-part="${name}"]`);
const runButton = root => root.querySelector('[data-recall-action="run"]');
const exportButton = root => root.querySelector('[data-recall-action="export"]');

function oracleAdapter({ regressB = false } = {}) {
    const calls = [];
    return {
        calls,
        preflight: vi.fn(async () => ({ ok: true, chatId: 'chat-1', collectionId: 'col-1', collectionName: 'Chat events' })),
        runQuery: vi.fn(async (question, { profile, settings, k, contextSize }) => {
            calls.push({ id: question.id, profile, settings, k, contextSize });
            if (profile === 'B' && regressB) {
                return { injectedEventIds: [...question.forbiddenEventIds, ...question.expectedEventIds.slice(0, 1)], injectedBytes: 300 };
            }
            return { injectedEventIds: question.expectedEventIds, injectedBytes: 120 };
        }),
    };
}

async function open(adapter) {
    const promise = openRecallLab({ adapter });
    await vi.waitFor(() => expect(host.dialogs.length).toBeGreaterThan(0));
    const dialog = host.dialogs.at(-1);
    return { root: dialog.root, promise, dialog };
}

async function closeDialogs() {
    for (const dialog of host.dialogs.splice(0)) {
        dialog.root.remove();
        dialog.resolve();
    }
    await settle();
}

const fillExample = async root => {
    click(root, 'load-example');
    await settle();
};

const EXAMPLE_OVERRIDES = '{"eventbase_retrieval_top_k": 3}';

beforeEach(async () => {
    await closeDialogs();
    vi.clearAllMocks();
    host.pickFiles.mockResolvedValue([]);
    document.body.innerHTML = '';
});

describe('Recall Lab dialog', () => {
    it('opens with the dataset and override boxes, Run, Export disabled until a run, and the cost notes', async () => {
        const { root, promise } = await open(oracleAdapter());
        expect(root.id).toBe('vectfox_recall_lab');
        expect(document.getElementById('vectfox_recall_lab')).toBe(root);
        expect(root.querySelector('#vectfox_recall_lab_dataset')).not.toBeNull();
        expect(root.querySelector('#vectfox_recall_lab_overrides')).not.toBeNull();
        expect(runButton(root).disabled).toBe(false);
        expect(exportButton(root).disabled).toBe(true);
        expect(part(root, 'status').textContent).toBe('Ready.');
        expect(root.textContent).toContain('Query embeddings may be sent to your provider. No extraction calls.');
        expect(root.textContent).toContain('Agent Mode and Story Arc are off; the EventBase block only.');
        expect(part(root, 'result').textContent).toContain('Run a dataset to see per-question results.');
        await closeDialogs();
        await promise;
    });

    it('loads the example dataset and runs it, showing the summary, per-question rows and enabling Export', async () => {
        const adapter = oracleAdapter();
        const { root, promise } = await open(adapter);
        await fillExample(root);
        const dataset = JSON.parse(root.querySelector('#vectfox_recall_lab_dataset').value);
        expect(dataset.questions).toHaveLength(2);
        expect(part(root, 'status').textContent).toBe('Example dataset loaded.');
        click(root, 'run');
        await vi.waitFor(() => expect(part(root, 'result').textContent).toContain('Per-question results'));
        expect(adapter.runQuery).toHaveBeenCalledTimes(2);
        expect(adapter.runQuery.mock.calls[0][1]).toMatchObject({ profile: 'A', k: 5, contextSize: null });
        expect(adapter.runQuery.mock.calls[0][1].settings.agentic_retrieval_enabled).toBe(false);
        expect(adapter.runQuery.mock.calls[0][1].settings.story_arc_mode_enabled).toBe(false);
        expect(part(root, 'result').textContent).toContain('Recall@K');
        expect(part(root, 'result').textContent).toContain('100.0%');
        expect(part(root, 'result').textContent).toContain('Profile A · current settings');
        expect(part(root, 'result').textContent).not.toContain('Profile B · overrides');
        expect(root.querySelectorAll('tbody tr')).toHaveLength(2);
        expect(part(root, 'result').textContent).toContain('Where did Ana find the brass key?');
        expect(part(root, 'result').textContent).toContain('q-example-promise');
        expect(exportButton(root).disabled).toBe(false);
        expect(part(root, 'status').textContent).toBe('Ran 2 question(s), K=5.');
        expect(host.logLifecycle).toHaveBeenCalledWith(expect.stringContaining('Recall Lab'));
        await closeDialogs();
        await promise;
    });

    it('runs profile B with overrides and shows A/B deltas, then exports the report JSON', async () => {
        const adapter = oracleAdapter({ regressB: true });
        const { root, promise } = await open(adapter);
        await fillExample(root);
        root.querySelector('#vectfox_recall_lab_overrides').value = EXAMPLE_OVERRIDES;
        click(root, 'run');
        await vi.waitFor(() => expect(part(root, 'result').textContent).toContain('Profile B · overrides'));
        expect(adapter.runQuery).toHaveBeenCalledTimes(4);
        const bCall = adapter.runQuery.mock.calls.find(([, options]) => options.profile === 'B');
        expect(bCall[1].settings.eventbase_retrieval_top_k).toBe(3);
        const resultText = part(root, 'result').textContent;
        expect(resultText).toContain('Comparison · B − A (K=5)');
        expect(resultText).toContain('Better / worse / same');
        expect(resultText).toContain('Δ R@K');
        expect(resultText).toContain('B R@K');
        expect(root.querySelectorAll('tbody tr')).toHaveLength(2);

        click(root, 'export');
        expect(host.download).toHaveBeenCalledTimes(1);
        const [json, fileName, mime] = host.download.mock.calls[0];
        expect(mime).toBe('application/json');
        expect(fileName).toMatch(/^vectfox-recall-lab-example-the-harbor-key-\d{8}T\d{6}Z\.json$/);
        const report = JSON.parse(json);
        expect(report.tool).toBe('vectfox-recall-lab');
        expect(report.dataset.questionCount).toBe(2);
        expect(report.profiles.B.overrides).toEqual({ eventbase_retrieval_top_k: 3 });
        expect(report.comparison.summary.worse).toBeGreaterThan(0);
        expect(report.perQuery).toHaveLength(2);
        expect(report.perQuery[0].A.expectedEventIds).toEqual(['example_key']);
        expect(part(root, 'status').textContent).toBe('Report exported.');
        await closeDialogs();
        await promise;
    });

    it('refuses an invalid dataset or invalid overrides without calling the adapter', async () => {
        const adapter = oracleAdapter();
        const { root, promise } = await open(adapter);
        root.querySelector('#vectfox_recall_lab_dataset').value = '{"version": 1, "questions": []}';
        click(root, 'run');
        await vi.waitFor(() => expect(part(root, 'result').textContent).toContain('The dataset is not valid.'));
        expect(part(root, 'result').textContent).toContain('questions: at least 1 question.');
        expect(part(root, 'status').textContent).toBe('Fix the dataset first.');
        expect(adapter.runQuery).not.toHaveBeenCalled();

        await fillExample(root);
        root.querySelector('#vectfox_recall_lab_overrides').value = '{not json';
        click(root, 'run');
        await vi.waitFor(() => expect(part(root, 'result').textContent).toContain('Profile B overrides are not valid.'));
        expect(part(root, 'result').textContent).toContain('Invalid JSON');
        expect(part(root, 'status').textContent).toBe('Fix the overrides first.');
        expect(adapter.runQuery).not.toHaveBeenCalled();
        await closeDialogs();
        await promise;
    });

    it('loads a JSON dataset file, refuses an oversized one, and reports a read failure', async () => {
        const { root, promise } = await open(oracleAdapter());
        const file = { name: 'my-set.json', size: 100, text: async () => JSON.stringify({ version: 1, name: 'File set', questions: [{ id: 'q1', query: 'Where?', expectedEventIds: ['e1'] }] }) };
        host.pickFiles.mockResolvedValueOnce([file]);
        click(root, 'load-file');
        await vi.waitFor(() => expect(part(root, 'status').textContent).toBe('Loaded my-set.json.'));
        expect(JSON.parse(root.querySelector('#vectfox_recall_lab_dataset').value).name).toBe('File set');

        host.pickFiles.mockResolvedValueOnce([{ name: 'huge.json', size: RECALL_LAB_MAX_FILE_BYTES + 1, text: async () => '{}' }]);
        click(root, 'load-file');
        await vi.waitFor(() => expect(part(root, 'result').textContent).toContain('The dataset file is too large.'));
        expect(part(root, 'status').textContent).toBe('File not loaded.');
        expect(JSON.parse(root.querySelector('#vectfox_recall_lab_dataset').value).name).toBe('File set');

        host.pickFiles.mockResolvedValueOnce([{ name: 'broken.json', size: 10, text: async () => { throw new Error('disk gone'); } }]);
        click(root, 'load-file');
        await vi.waitFor(() => expect(part(root, 'result').textContent).toContain('The dataset file could not be read.'));
        expect(host.logWarn).toHaveBeenCalledWith(expect.stringContaining('Recall Lab'), expect.any(Error));
        await closeDialogs();
        await promise;
    });

    it('shows a failed run and re-enables Run, and cancels a run when the dialog closes', async () => {
        const failing = { preflight: async () => ({ ok: false, error: 'Open a chat before running Recall Lab.' }), runQuery: vi.fn() };
        const first = await open(failing);
        await fillExample(first.root);
        click(first.root, 'run');
        await vi.waitFor(() => expect(part(first.root, 'result').textContent).toContain('Open a chat before running Recall Lab.'));
        expect(part(first.root, 'status').textContent).toBe('Run failed.');
        expect(runButton(first.root).disabled).toBe(false);
        expect(exportButton(first.root).disabled).toBe(true);
        await closeDialogs();
        await first.promise;

        let release;
        const slow = {
            preflight: async () => ({ ok: true }),
            runQuery: vi.fn(() => new Promise(resolve => { release = () => resolve({ injectedEventIds: [], injectedBytes: 0 }); })),
        };
        const second = await open(slow);
        await fillExample(second.root);
        click(second.root, 'run');
        await vi.waitFor(() => expect(slow.runQuery).toHaveBeenCalledTimes(1));
        await closeDialogs();
        await second.promise;
        await vi.waitFor(() => expect(part(second.root, 'status').textContent).toBe('Run cancelled.'));
        expect(slow.runQuery).toHaveBeenCalledTimes(1);
        release?.();
    });
});
