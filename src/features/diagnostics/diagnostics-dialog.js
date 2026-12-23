import { localizePanel } from '../../shared/rp-locale.js';
/**
 * ============================================================================
 * VectFox DIAGNOSTICS DIALOG
 * ============================================================================
 * Diagnostics' dialog (diagnostics-dialog-markup.js draws it): Checks, Backend health and Query Tester, each opened
 * from its own button on the panel's Action page. Checks runs the diagnostics, Production tests only when switched on,
 * catching what the console says meanwhile, and copies a report; Backend health probes the backend every 5 seconds
 * while it shows; Query Tester dry-runs EventBase's retrieval. Its handlers are delegated on its root.
 *
 * @author Kritblade
 * ============================================================================
 */

import { bindReview } from './rp-review.js';
import { bindEditor } from './rp-editor.js';
import { contextReport } from '../../shared/context-report.js';
import { extension_settings } from '../../sillytavern/settings.js';
import { openPanelPopup } from '../../sillytavern/popup.js';
import { log } from '../../sillytavern/log.js';
import { redactKeyMaterial } from '../../shared/server-error-text.js';
import { bindGeneBehaviours, scrollPageToTop, setShown } from '../../shared/gui-dna/gene-behaviours.js';
import { getModelField, getModelFromSettings, getProviderConfig, resolveEmbeddingProfile, resolveProviderApiUrl } from '../embedding/index.js';
import { llmUsageSnapshot, recentLlmCalls, usageByModel, resetLlmUsage } from '../llm-provider/index.js';
import { embeddingDiagnosticsSnapshot, resetEmbeddingDiagnostics } from '../vector-backend/index.js';
import { backendHealthView, probeCurrentBackend } from './backend-health.js';
import { runQueryTest } from './query-tester.js';
import { dialogResults, diagnosticsReportText, queryOutcome, storedUrl, storedValue } from './diagnostics-dialog-core.js';
import {
    DIAGNOSTICS_IDS,
    DIAGNOSTICS_PAGES,
    checkResultsMarkup,
    diagnosticsMarkup,
    diagnosticsPageId,
    diagnosticsTabId,
    healthMarkup,
    healthPillsMarkup,
    usageMarkup,
    embeddingUsageMarkup,
    coverageMarkup,
    contextMarkup,
    queryResultsMarkup, quotesMarkup,
    versionPillsMarkup,
} from './diagnostics-dialog-markup.js';
import { toast } from '../../shared/toast.js';

const HEALTH_REFRESH_MS = 5000;

/** The open dialog: its root, the page shown, the last run's results and filter, and the health refresh's timer. */
let dialog = null;

const partOf = name => dialog?.root.querySelector(`[data-diag-part="${name}"]`) ?? null;
const actionButtons = name => [...(dialog?.root.querySelectorAll(`[data-diag-action="${name}"]`) ?? [])];

function setText(name, text) {
    const element = partOf(name);
    if (element) element.textContent = text;
}

/**
 * Open Diagnostics on a page; while it is open, show that page.
 *
 * @param {'checks'|'health'|'context'|'query'} [pageName]
 * @returns {Promise<void>} Resolves when the dialog closes
 */
export async function openDiagnostics(pageName = 'checks') {
    const page = DIAGNOSTICS_PAGES.some(each => each.name === pageName) ? pageName : 'checks';
    if (dialog) {
        showPage(page);
        return;
    }
    const template = document.createElement('template');
    template.innerHTML = diagnosticsMarkup(page);
    const root = template.content.firstElementChild;
    dialog = { root, page: null, results: null, filter: 'all', healthTimer: null, historyPage: 0, silentPage: 0, isQuerying: false };
    if (extension_settings.vecttauri?.ui_language === 'fr') localizePanel(root, 'fr');
    bindGeneBehaviours(root);
    bindDialog(root);
    const stopReview = bindReview(root, extension_settings.vecttauri);
    bindEditor(root, extension_settings.vecttauri);
    showPage(page);
    if (runGoing) showRunGoing();
    try {
        await openPanelPopup(root);
    } finally {
        stopReview();
        stopHealthRefresh();
        dialog = null;
    }
}

function showPage(name) {
    const { root } = dialog;
    for (const page of DIAGNOSTICS_PAGES) {
        const isShown = page.name === name;
        setShown(root.querySelector(`#${diagnosticsPageId(page.name)}`), isShown);
        const tab = root.querySelector(`#${diagnosticsTabId(page.name)}`);
        tab.classList.toggle('is-active', isShown);
        if (isShown) tab.setAttribute('aria-current', 'page');
        else tab.removeAttribute('aria-current');
    }
    if (dialog.page !== name) scrollPageToTop(root.querySelector(`#${diagnosticsPageId(name)}`));
    dialog.page = name;
    if (name === 'context') renderContext();
    // The probe runs only while its numbers show.
    if (name === 'health') startHealthRefresh();
    else stopHealthRefresh();
}

function renderContext() {
    const profile = Number(dialog.root.querySelector('#vectfox_context_profile').value);
    const reserve = dialog.root.querySelector('#vectfox_context_reserve');
    reserve.disabled = !profile;
    const value = Math.max(0, Math.min(profile, Math.floor(Number(reserve.value) || 0)));
    partOf('context-report').innerHTML = contextMarkup(contextReport(), profile, value);
}

function bindDialog(root) {
    root.querySelector('#vectfox_context_profile').addEventListener('change', renderContext);
    root.querySelector('#vectfox_context_reserve').addEventListener('input', renderContext);
    for (const page of DIAGNOSTICS_PAGES) {
        root.querySelector(`#${diagnosticsTabId(page.name)}`).addEventListener('click', () => showPage(page.name));
    }
    root.addEventListener('click', (event) => {
        const button = event.target.closest('[data-diag-action]');
        if (!button || button.disabled) return;
        switch (button.dataset.diagAction) {
            case 'run': return void runChecks();
            case 'copy': return void copyReport();
            case 'check-coverage': return void checkCoverage(false);
            case 'retry-failed': return void checkCoverage(true);
            case 'silent-prev':
            case 'silent-next':
                dialog.silentPage += button.dataset.diagAction === 'silent-prev' ? -1 : 1;
                return renderCoverage();
            case 'history-prev':
            case 'history-next':
                dialog.historyPage += button.dataset.diagAction === 'history-prev' ? -1 : 1;
                return renderUsage();
            case 'reset-usage':
                dialog.historyPage = 0;
                resetLlmUsage();
                return renderUsage();
            case 'reset-embedding-usage':
                resetEmbeddingDiagnostics();
                return renderEmbeddingUsage();
            case 'refresh-health': return void refreshHealth();
            case 'query': return void runQuery();
            default: return undefined;
        }
    });
    root.addEventListener('change', (event) => {
        if (event.target.id !== DIAGNOSTICS_IDS.filter || !dialog.results) return;
        dialog.filter = event.target.value;
        partOf('results').innerHTML = checkResultsMarkup(dialog.results, dialog.filter);
    });
}

// ── Checks ──────────────────────────────────────────────────────────────────────────────────────────

/** The run of the checks going on, which outlasts the dialog it was started in. @type {{includesProduction: boolean}|null} */
let runGoing = null;

/** One argument of a console call as text: an Error by its message, which JSON leaves out. */
function consoleArgumentText(each) {
    if (each instanceof Error) return String(each);
    if (typeof each !== 'object') return String(each);
    try {
        return JSON.stringify(each);
    } catch {
        // EXPECTED: an object that holds itself has no JSON.
        return String(each);
    }
}

/**
 * Catch what the console says while the checks run, so the results list it.
 * @returns {() => object[]} Gives the console back, with what it said meanwhile
 */
function startConsoleCapture() {
    const said = [];
    let isCapturing = true;
    const capture = (method, type) => {
        const original = console[method];
        const wrapper = (...args) => {
            original.apply(console, args);
            if (isCapturing) {
                // Whatever another code logged may quote a key (a failed request often does): the report is copied and
                // shared, so the captured message and stack carry no key-shaped value.
                said.push({
                    type,
                    message: redactKeyMaterial(args.map(consoleArgumentText).join(' ')),
                    timestamp: new Date().toISOString(),
                    ...(type === 'error' ? { stack: redactKeyMaterial(new Error().stack) } : {}),
                });
            }
        };
        console[method] = wrapper;
        // Another extension may have wrapped it since: its wrapper stays, and this one only passes calls on.
        return () => { if (console[method] === wrapper) console[method] = original; };
    };
    const restores = [capture('error', 'error'), capture('warn', 'warning')];
    return () => {
        isCapturing = false;
        for (const restore of restores) restore();
        return said;
    };
}

/** Show in the open dialog that the checks run: no second run starts, and no report is copied meanwhile. */
function showRunGoing() {
    for (const button of [...actionButtons('run'), ...actionButtons('copy')]) button.disabled = true;
    setText('run-state', runGoing.includesProduction ? 'Running checks and Production tests…' : 'Running checks…');
}

async function runChecks() {
    if (runGoing) return;
    const includesProduction = dialog.root.querySelector(`#${DIAGNOSTICS_IDS.production}`).checked;
    runGoing = { includesProduction };
    showRunGoing();
    let runnerResults = null;
    let consoleLogs = [];
    const stopConsoleCapture = startConsoleCapture();
    try {
        // The runner and its checks load on the first run, so they stay out of startup.
        const { runDiagnostics } = await import('./diagnostics-runner.js');
        runnerResults = await runDiagnostics(extension_settings.vecttauri, includesProduction);
    } catch (error) {
        log.error('VectFox Diagnostics: the run failed:', error);
        toast.error(`Diagnostics failed: ${error.message}`, 'VectFox');
    } finally {
        consoleLogs = stopConsoleCapture();
        runGoing = null;
    }
    // The dialog open now, which may have been opened since the run started.
    if (!dialog) return;
    for (const button of actionButtons('run')) button.disabled = false;
    if (!runnerResults) {
        setText('run-state', 'The run failed; the console has more.');
        for (const button of actionButtons('copy')) button.disabled = !dialog.results;
        return;
    }
    dialog.results = dialogResults(runnerResults, { includesProduction, consoleLogs });
    dialog.filter = 'all';
    partOf('results').innerHTML = checkResultsMarkup(dialog.results, dialog.filter);
    partOf('versions').innerHTML = versionPillsMarkup(dialog.results.version);
    for (const button of actionButtons('copy')) button.disabled = false;
    setText('run-state', '');
    log.lifecycle(`VectFox Diagnostics: ${dialog.results.checks.length} checks, ${dialog.results.overall}`);
}

/** The settings the report prints, each under its page's name, stored values as they are. */
function reportSettingLines(settings) {
    const provider = settings.embedding_provider;
    const onProfile = resolveEmbeddingProfile(settings);
    const lines = [
        ['Backend', `${storedValue(settings.vector_backend)}${settings.vector_backend === 'qdrant' ? ` (${settings.qdrant_use_cloud ? 'cloud' : 'local'})` : ''}`],
        ['Embedding provider', storedValue(provider)],
    ];
    if (onProfile) lines.push(['Embedding profile', onProfile.problem || storedValue(onProfile.profileName)]);
    // A profile names its model, or leaves it to the server where the type needs none, as llama.cpp and KoboldCPP do.
    const model = onProfile ? onProfile.model : getModelFromSettings(settings);
    const isModelTheProvidersChoice = onProfile ? !model && !getProviderConfig(provider)?.requiresModel : !getModelField(provider);
    lines.push(['Model', isModelTheProvidersChoice ? 'chosen by the provider' : storedValue(model)]);
    if (onProfile || provider === 'ollama' || provider === 'vllm') {
        lines.push(['Provider URL', storedUrl(onProfile ? onProfile.url : resolveProviderApiUrl(settings, provider))]);
    }
    if (settings.vector_backend === 'qdrant') {
        const qdrantTarget = settings.qdrant_use_cloud
            ? settings.qdrant_url
            : `${settings.qdrant_host || '127.0.0.1'}:${settings.qdrant_port || 6333}`;
        lines.push(['Qdrant URL', storedUrl(qdrantTarget)]);
    }
    lines.push(
        ['Query depth', storedValue(settings.query)],
        ['EventBase similarity threshold', storedValue(settings.eventbase_score_threshold)],
    );
    return lines;
}

async function copyReport() {
    const { results, filter } = dialog;
    if (!results) return;
    const report = diagnosticsReportText({
        results,
        filter,
        settingLines: reportSettingLines(extension_settings.vecttauri),
        generatedAt: new Date(results.timestamp).toLocaleString(),
    });
    try {
        await navigator.clipboard.writeText(report);
        setText('run-state', filter === 'all' ? 'Report copied.' : 'Report copied, with the checks this filter shows.');
    } catch (error) {
        log.warn('VectFox Diagnostics: the clipboard refused the report:', error);
        setText('run-state', `The clipboard refused the report: ${error.message}`);
    }
}

// ── Backend health ──────────────────────────────────────────────────────────────────────────────────

function renderUsage() {
    partOf('usage').innerHTML = usageMarkup(llmUsageSnapshot(), usageByModel(), recentLlmCalls(), dialog.historyPage);
}

function renderEmbeddingUsage() {
    partOf('embedding-usage').innerHTML = embeddingUsageMarkup(embeddingDiagnosticsSnapshot());
}

function renderCoverage() {
    partOf('coverage').innerHTML = coverageMarkup(dialog.coverage, dialog.silentPage);
}

async function checkCoverage(retry) {
    const current = dialog;
    if (current.checking || (retry && !current.coverage)) return;
    current.checking = true;
    const refresh = actionButtons('check-coverage')[0];
    refresh.disabled = true;
    const previous = current.coverage;
    current.coverage = null;
    partOf('coverage').replaceChildren();
    setText('coverage-state', retry ? 'Checking failed windows…' : 'Checking coverage…');
    try {
        const { extractionCoverage, recoverFailedWindows } = await import('../eventbase/index.js');
        if (dialog !== current) return;
        const outcome = retry ? await recoverFailedWindows(previous) : '';
        if (dialog !== current) return;
        const coverage = await extractionCoverage(extension_settings.vecttauri);
        if (dialog !== current) return;
        current.coverage = coverage;
        current.silentPage = 0;
        renderCoverage();
        setText('coverage-state', outcome ? `Recovery · ${outcome}` : '');
    } catch (error) {
        if (dialog === current) setText('coverage-state', error.message);
    } finally {
        refresh.disabled = false;
        current.checking = false;
    }
}

async function refreshHealth() {
    renderUsage();
    renderEmbeddingUsage();
    try {
        await probeCurrentBackend();
    } catch (error) {
        log.warn('VectFox Diagnostics: the health probe failed:', error);
    }
    if (dialog?.page !== 'health') return;
    const view = backendHealthView();
    partOf('health').innerHTML = healthMarkup(view);
    const [level, uptime] = healthPillsMarkup(view);
    partOf('health-level').innerHTML = level;
    partOf('uptime').innerHTML = uptime;
}

function startHealthRefresh() {
    if (dialog.healthTimer) return;
    void refreshHealth();
    dialog.healthTimer = setInterval(() => void refreshHealth(), HEALTH_REFRESH_MS);
}

function stopHealthRefresh() {
    if (!dialog?.healthTimer) return;
    clearInterval(dialog.healthTimer);
    dialog.healthTimer = null;
}

// ── Query Tester ────────────────────────────────────────────────────────────────────────────────────

async function runQuery() {
    if (dialog.isQuerying) return;
    const message = dialog.root.querySelector(`#${DIAGNOSTICS_IDS.queryMessage}`).value.trim();
    if (!message) {
        setText('query-state', 'Type a message first.');
        return;
    }
    dialog.isQuerying = true;
    for (const button of actionButtons('query')) button.disabled = true;
    setText('query-state', 'Running the retrieval…');
    try {
        const run = await runQueryTest(message);
        if (!dialog) return;
        partOf('query-results').innerHTML = queryResultsMarkup(queryOutcome(run.eventBase, run), run.eventBase) + quotesMarkup(run.quotes);
        for (const output of partOf('query-results').querySelectorAll('textarea')) output.readOnly = true;
        setText('query-state', '');
    } catch (error) {
        log.error('VectFox Query Tester: retrieval failed:', error);
        toast.error(`Retrieval failed: ${error.message}`, 'VectFox');
        setText('query-state', 'The retrieval failed; the console has more.');
    } finally {
        if (dialog) {
            dialog.isQuerying = false;
            for (const button of actionButtons('query')) button.disabled = false;
        }
    }
}
