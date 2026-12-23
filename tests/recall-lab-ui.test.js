/**
 * @vitest-environment jsdom
 *
 * Recall Lab's dialog (src/features/recall-lab/recall-lab-ui.js), driven as a user would:
 * it opens on the Action page's dataset/overrides boxes, loads an example or a JSON file,
 * validates both boxes before running, runs profile A and optional B through the injected
 * adapter seam, renders the summary and per-question table, and exports the report JSON.
 */
/* global document, DOMParser -- this file runs under the jsdom environment */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({
    dialogs: [],
    download: vi.fn(),
    pickFiles: vi.fn(async () => []),
    logWarn: vi.fn(),
    logLifecycle: vi.fn(),
    extensionSettings: { vecttauri: { vector_backend: 'qdrant' } },
}));

// The real EventBase adapter, which the dialog loads when it is given none.
const defaultAdapter = vi.hoisted(() => ({ make: null }));
vi.mock('../src/features/recall-lab/recall-lab-eventbase.js', () => ({ createEventBaseAdapter: () => defaultAdapter.make() }));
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
const { reportMarkup } = await import('../src/features/recall-lab/recall-lab-markup.js');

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

    describe('two extractions', () => {
        const copyA = { registryKey: 'qdrant:vf_eventbase_a', collectionId: 'vf_eventbase_a', name: 'Copy 1' };
        const copyB = { registryKey: 'qdrant:vf_eventbase_b', collectionId: 'vf_eventbase_b', name: 'Copy 2' };
        const twoCopies = () => ({
            ...oracleAdapter(),
            preflight: vi.fn(async () => ({ ok: true, chatId: 'chat-1', collectionId: copyA.collectionId, collectionName: copyA.name, collection: copyA })),
            listCollections: vi.fn(() => [copyA, copyB]),
        });
        const collectionSelect = root => root.querySelector('#vectfox_recall_lab_collection_b');

        it('lists EventBase collections for profile B, A first as Same as profile A', async () => {
            const { root, promise } = await open(twoCopies());
            await vi.waitFor(() => expect(collectionSelect(root).options).toHaveLength(3));
            expect([...collectionSelect(root).options].map(option => [option.value, option.textContent])).toEqual([
                ['', 'Same as profile A'],
                ['qdrant:vf_eventbase_a', 'Copy 1 (profile A)'],
                ['qdrant:vf_eventbase_b', 'Copy 2'],
            ]);
            expect(collectionSelect(root).value).toBe('');
            expect(root.textContent).toContain('Profile B collection');
            await closeDialogs();
            await promise;
        });

        it('lists collections with the EventBase adapter when the dialog is given none', async () => {
            defaultAdapter.make = () => twoCopies();
            const { root, promise } = await open(undefined);
            await vi.waitFor(() => expect(collectionSelect(root).options).toHaveLength(3));
            expect(collectionSelect(root).options[1].textContent).toBe('Copy 1 (profile A)');
            await closeDialogs();
            await promise;
        });

        it('keeps only Same as profile A, and says why, when the adapter cannot load or list', async () => {
            defaultAdapter.make = () => { throw new Error('no host'); };
            const first = await open(undefined);
            await vi.waitFor(() => expect(host.logWarn).toHaveBeenCalledWith(expect.stringContaining('adapter could not be loaded'), expect.any(Error)));
            expect(collectionSelect(first.root).options).toHaveLength(1);
            await closeDialogs();
            await first.promise;

            const broken = { ...oracleAdapter(), listCollections: () => { throw new Error('registry gone'); } };
            const second = await open(broken);
            await vi.waitFor(() => expect(host.logWarn).toHaveBeenCalledWith(expect.stringContaining('collections could not be listed'), expect.any(Error)));
            expect(collectionSelect(second.root).options).toHaveLength(1);
            await closeDialogs();
            await second.promise;
        });

        it('leaves only Same as profile A when the adapter lists nothing', async () => {
            const { root, promise } = await open(oracleAdapter());
            await settle();
            expect([...collectionSelect(root).options].map(option => option.textContent)).toEqual(['Same as profile A']);
            await closeDialogs();
            await promise;
        });

        it('passes the chosen collection to the run', async () => {
            const adapter = twoCopies();
            adapter.collectionFor = vi.fn(key => (key === copyB.registryKey ? copyB : null));
            adapter.readCollectionEvents = vi.fn(async () => [
                { event_id: 'example_key', event_type: 'item_acquired', summary: 'Ana finds a brass key', source_message_hashes: [] },
                { event_id: 'example_promise', event_type: 'promise_or_oath', summary: 'Ana promises the harbor master', source_message_hashes: [] },
            ]);
            adapter.readChatMessageHashes = vi.fn(() => []);
            const { root, promise } = await open(adapter);
            await vi.waitFor(() => expect(collectionSelect(root).options).toHaveLength(3));
            await fillExample(root);
            collectionSelect(root).value = copyB.registryKey;
            click(root, 'run');
            await vi.waitFor(() => expect(part(root, 'status').textContent).toMatch(/^Ran /));
            expect(adapter.collectionFor).toHaveBeenCalledWith(copyB.registryKey, expect.any(Object));
            expect(adapter.runQuery.mock.calls.find(([, options]) => options.profile === 'B')[1].collection).toBe(copyB);
            expect(part(root, 'result').textContent).toContain('Profile B · collection Copy 2');
            await closeDialogs();
            await promise;
        });

        it('shows which collection it is reading while it lists them', async () => {
            const adapter = twoCopies();
            adapter.collectionFor = vi.fn(key => (key === copyB.registryKey ? copyB : null));
            adapter.readCollectionEvents = vi.fn(() => new Promise(() => {}));
            adapter.readChatMessageHashes = vi.fn(() => []);
            const { root, promise } = await open(adapter);
            await vi.waitFor(() => expect(collectionSelect(root).options).toHaveLength(3));
            await fillExample(root);
            collectionSelect(root).value = copyB.registryKey;
            click(root, 'run');
            await vi.waitFor(() => expect(part(root, 'status').textContent).toBe('Reading collection Copy 1…'));
            await closeDialogs();
            await promise;
        });

        it('shows the matcher line, the miss reasons and near misses in fingerprint mode', () => {
            const aggregate = { questions: 1, recallAtK: 0.5, recallAll: 0.5, mrr: 1, ndcgAtK: 0.6, completeRecallAtK: 0, contaminationCount: 0, contaminationRate: 0, falseSupersessionCount: 0, falseSupersessionRate: 0, avgInjectedCount: 1, avgInjectedBytes: 10, failedQuestions: 0 };
            const matching = { mode: 'fingerprint', summaryThreshold: 0.5, sameType: true };
            const row = (misses, extra = {}) => ({ recallAtK: 0.5, mrr: 1, ndcgAtK: 0.6, contaminationCount: 0, falseSupersessionCount: 0, injectedCount: 1, injectedBytes: 10, injectedEventIds: ['B1'], missedExpectedIds: ['A3'], misses, ...extra });
            const report = {
                dataset: { name: 'Breastplate', questionCount: 1 }, k: 10, generatedAt: 'now', collectionName: 'Copy 1',
                datasetHash: 'a'.repeat(64),
                environment: { extensionVersion: '2.0.0', backend: 'qdrant', embedding: { provider: 'custom', model: 'embed-test' } },
                warnings: ["Only 95.0% of collection Copy 2's events have their messages in this chat."],
                profiles: {
                    A: { name: 'current settings', overrides: null, settingsHash: 'b'.repeat(64), collectionName: 'Copy 1', eventCount: 3, matching, aggregate: { ...aggregate, exactRecallAtK: 0.25, foundByOtherEvent: 1, notStored: 0, storedNotFound: 1, nearMisses: 0 } },
                    B: { name: 'collection Copy 2', overrides: null, settingsHash: 'c'.repeat(64), collectionName: 'Copy 2', eventCount: 2, matching, aggregate: { ...aggregate, exactRecallAtK: 0, foundByOtherEvent: 0, notStored: 1, storedNotFound: 0, nearMisses: 1 } },
                },
                comparison: { deltas: { recallAtK: 0, recallAll: 0, mrr: 0, ndcgAtK: 0, contaminationCount: 0, falseSupersessionCount: 0, avgInjectedBytes: 0 }, summary: { better: 0, worse: 0, same: 1 }, rows: [] },
                sameChat: { checked: 20, found: 19, share: 0.95 },
                perQuery: [{
                    id: 'q1', query: 'Does Tav own a breastplate?',
                    A: row([{ fact: ['A3'], reason: 'stored-not-found', closest: { eventId: 'A3', summary: 'Tav sells the breastplate', overlap: 1, failed: null }, isNearMiss: false }]),
                    B: row([{ fact: ['A3'], reason: 'not-stored', labelSummary: 'Tav sells the breastplate', closest: { eventId: 'B3r', summary: 'Tav parts with his armour', overlap: 0.4, failed: 'summary' }, isNearMiss: true }]),
                }],
            };
            const text = new DOMParser().parseFromString(reportMarkup(report), 'text/html').body.textContent;
            expect(text).toContain('Matcher: 50.0%, exact IDs: 25.0% (1 found by an unlabelled event)');
            expect(text).toContain('Not stored: 1 (1 near misses to check) · Stored, not found: 0');
            expect(text).toContain('Copy 2 · 2 events');
            expect(text).toContain('Extension');
            expect(text).toContain('2.0.0');
            expect(text).toContain('Backend');
            expect(text).toContain('qdrant');
            expect(text).toContain('Embedding');
            expect(text).toContain('custom · embed-test');
            expect(text).toContain('Dataset hash');
            expect(text).toContain('Settings hash');
            expect(text).toContain('Full settings in the exported JSON; API keys redacted.');
            expect(text).toContain('Missed A3: stored, not found');
            expect(text).toContain('Missed A3 ("Tav sells the breastplate"): not stored in this collection · closest: "Tav parts with his armour" (summary, overlap 40.0%) · check');
            expect(text).toContain("Only 95.0% of collection Copy 2's events have their messages in this chat.");
            expect(text).not.toContain('Missed: A3');
        });

        it('shows each miss cause, on exact rows and fingerprint misses, and the per-profile cause summary', () => {
            const baseAggregate = { questions: 1, recallAtK: 0.5, recallAll: 0.5, mrr: 1, ndcgAtK: 0.6, completeRecallAtK: 0, contaminationCount: 0, contaminationRate: 0, falseSupersessionCount: 0, falseSupersessionRate: 0, avgInjectedCount: 1, avgInjectedBytes: 10, failedQuestions: 0 };
            const matching = { mode: 'fingerprint', summaryThreshold: 0.5, sameType: true };
            const row = (extra = {}) => ({
                recallAtK: 0.5, mrr: 1, ndcgAtK: 0.6, contaminationCount: 0, falseSupersessionCount: 0,
                injectedCount: 1, injectedBytes: 10, injectedEventIds: ['B1'], missedExpectedIds: ['A3', 'A4'], ...extra,
            });
            const report = {
                dataset: { name: 'Causes', questionCount: 1 }, k: 10, generatedAt: 'now', collectionName: 'Copy 1',
                environment: { extensionVersion: '2.0.0', backend: 'qdrant', embedding: { provider: 'custom', model: 'embed-test' } },
                warnings: [],
                profiles: {
                    A: {
                        name: 'current settings', overrides: null, collectionName: 'Copy 1', eventCount: 3, matching,
                        aggregate: { ...baseAggregate, exactRecallAtK: 0, foundByOtherEvent: 0, notStored: 0, storedNotFound: 2, nearMisses: 0, missReasons: { below_top_k: 1, deduped: 1 } },
                    },
                    B: {
                        name: 'collection Copy 2', overrides: null, collectionName: 'Copy 2', eventCount: 2, matching,
                        aggregate: { ...baseAggregate, exactRecallAtK: null, foundByOtherEvent: null, notStored: 0, storedNotFound: 2, nearMisses: 0, missReasons: { below_top_k: 1, not_retrieved: 1 } },
                    },
                },
                comparison: { deltas: { recallAtK: 0, recallAll: 0, mrr: 0, ndcgAtK: 0, contaminationCount: 0, falseSupersessionCount: 0, avgInjectedBytes: 0 }, summary: { better: 0, worse: 0, same: 1 }, rows: [] },
                perQuery: [{
                    id: 'q1', query: 'Does Tav own a breastplate?',
                    A: row({
                        misses: [
                            { fact: ['A3'], reason: 'stored-not-found', cause: 'below_top_k', causeNote: 'Ranked below the top-K seats.', closest: { eventId: 'A3', summary: 'Tav sells the breastplate', overlap: 1, failed: null }, isNearMiss: false },
                            { fact: ['A4'], reason: 'stored-not-found', cause: 'deduped', causeNote: 'Dropped as a duplicate.', closest: { eventId: 'A4', summary: 'Tav keeps the breastplate', overlap: 1, failed: null }, isNearMiss: false },
                        ],
                    }),
                    B: row({
                        misses: [
                            { fact: ['A3'], reason: 'stored-not-found', cause: 'below_top_k', closest: { eventId: 'A3', summary: 'Tav sells the breastplate', overlap: 1, failed: null }, isNearMiss: false },
                            { fact: ['A4'], reason: 'stored-not-found', cause: 'not_retrieved', closest: { eventId: 'A4', summary: 'Tav keeps the breastplate', overlap: 1, failed: null }, isNearMiss: false },
                        ],
                    }),
                }],
            };
            const text = new DOMParser().parseFromString(reportMarkup(report), 'text/html').body.textContent;
            expect(text).toContain('Why memories were missed');
            expect(text).toContain('deduped 1 · below top-k 1 · unknown 0');
            expect(text).toContain('below top-k 1 · not retrieved 1 · unknown 0');
            expect(text).toContain('Missed A3: stored, not found (below top-k)');
            expect(text).toContain('Missed A4: stored, not found (not retrieved)');
        });

        it('shows each missed ID with its cause in exact mode', () => {
            const aggregate = { questions: 1, recallAtK: 0, recallAll: 0, mrr: 0, ndcgAtK: 0, completeRecallAtK: 0, contaminationCount: 0, contaminationRate: 0, falseSupersessionCount: 0, falseSupersessionRate: 0, avgInjectedCount: 1, avgInjectedBytes: 10, failedQuestions: 0, missReasons: { deduped: 1, not_retrieved: 1 } };
            const report = {
                dataset: { name: 'Exact causes', questionCount: 1 }, k: 10, generatedAt: 'now', collectionName: 'Chat events',
                environment: {}, warnings: [],
                profiles: { A: { name: 'current settings', overrides: null, collectionName: 'Chat events', matching: { mode: 'exact' }, aggregate }, B: null },
                comparison: null,
                perQuery: [{
                    id: 'q1', query: 'Where is the key?',
                    A: {
                        recallAtK: 0, mrr: 0, ndcgAtK: 0, contaminationCount: 0, falseSupersessionCount: 0, injectedCount: 1, injectedBytes: 10,
                        injectedEventIds: ['other'], missedExpectedIds: ['A3', 'A4'],
                        missCauses: { A3: { cause: 'deduped', note: 'Dropped as a duplicate.' }, A4: { cause: 'not_retrieved', note: 'Not among the candidates.' } },
                    },
                }],
            };
            const text = new DOMParser().parseFromString(reportMarkup(report), 'text/html').body.textContent;
            expect(text).toContain('Missed A3 (deduped) · A4 (not retrieved)');
            expect(text).toContain('deduped 1 · not retrieved 1 · unknown 0');
        });
    });
});
