/**
 * @vitest-environment jsdom
 *
 * Diagnostics' dialog on GUI-DNA (src/features/diagnostics/diagnostics-dialog.js): one dialog of three pages, Checks,
 * Backend health and Query Tester, each opened from its own Action-page button. Checks has one Run and a Production
 * tests switch; it lists the results by category, filters them, and catches what the console said meanwhile. Copy
 * report prints the EventBase similarity threshold as stored, under its page's name, so a threshold of 0 reads 0.
 * Backend health probes while it shows and stops when it hides. Query Tester shows what EventBase's retrieval would
 * inject, or why it has nothing. Every check name, message and error is text, never markup, and key material a check
 * message quotes is redacted in the results and the copied report.
 */
/* global document -- this file runs under the jsdom environment */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import $ from 'jquery';

const host = vi.hoisted(() => ({
    root: { vecttauri: {} },
    dialogs: [],
    runner: null,
    query: null,
    metrics: null,
    embeddingProfile: null,
}));

vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: host.root }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: vi.fn(), error: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn() } }));
vi.mock('../src/sillytavern/popup.js', () => ({
    openPanelPopup: vi.fn(root => {
        document.body.append(root);
        return new Promise((resolve) => { host.dialogs.push({ root, resolve }); });
    }),
}));
vi.mock('../src/features/llm-provider/index.js', async () => import('../src/features/llm-provider/llm-call-report.js'));
vi.mock('../src/features/embedding/index.js', () => ({
    getModelField: provider => (['openrouter', 'ollama'].includes(provider) ? `${provider}_model` : null),
    getProviderConfig: provider => ({ ollama: { requiresModel: true }, llamacpp: { requiresModel: false }, custom: { requiresModel: true } })[provider] ?? null,
    getModelFromSettings: settings => host.embeddingProfile?.model ?? settings[`${settings.embedding_provider}_model`] ?? '',
    resolveEmbeddingProfile: () => host.embeddingProfile,
    resolveProviderApiUrl: () => 'http://localhost:11434',
}));
vi.mock('../src/features/vector-backend/index.js', async () => {
    const usage = await vi.importActual('../src/features/vector-backend/embedding-usage.js');
    return {
        clearCollectionMetadataCache: vi.fn(),
        getBackendMetrics: () => host.metrics,
        probeBackendHealth: vi.fn(async () => {}),
        embeddingDiagnosticsSnapshot: usage.embeddingDiagnosticsSnapshot,
        resetEmbeddingDiagnostics: usage.resetEmbeddingDiagnostics,
    };
});
vi.mock('../src/features/diagnostics/diagnostics-runner.js', () => ({
    runDiagnostics: vi.fn(async () => {
        console.error('a check broke <b>loudly</b>');
        return host.runner;
    }),
}));
vi.mock('../src/features/eventbase/index.js', () => ({
    extractionCoverage: vi.fn(),
    recoverFailedWindows: vi.fn(),
}));
vi.mock('../src/features/diagnostics/query-tester.js', () => ({ runQueryTest: vi.fn(async () => host.query) }));

const { openDiagnostics } = await import('../src/features/diagnostics/diagnostics-dialog.js');
const { diagnosticsReportText, dialogResults, storedUrl, storedValue } = await import('../src/features/diagnostics/diagnostics-dialog-core.js');
const { runDiagnostics } = await import('../src/features/diagnostics/diagnostics-runner.js');
const { probeBackendHealth } = await import('../src/features/vector-backend/index.js');
const { recordEmbeddingProviderCall, resetEmbeddingDiagnostics } = await import('../src/features/vector-backend/embedding-usage.js');
const { clearEmbeddingCache } = await import('../src/features/vector-backend/embedding-cache.js');

const $id = id => document.getElementById(id);
const part = name => document.querySelector(`[data-diag-part="${name}"]`);
const click = action => document.querySelector(`[data-diag-action="${action}"]`).click();
const shownPage = () => [...document.querySelectorAll('[data-diag-page]')].filter(page => page.style.display !== 'none').map(page => page.dataset.diagPage);
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

const RUNNER_RESULTS = {
    version: { extension: '3.6.101', plugin: '3.3.5' },
    timestamp: '2026-11-10T12:00:00.000Z',
    categories: {
        infrastructure: [{ name: 'Qdrant', status: 'pass', message: 'Connected' }, { name: 'Plugin <img src=x>', status: 'warning', message: 'Old <script>' }],
        configuration: [{ name: 'Threshold', status: 'pass', message: 'Set' }],
        visualizer: [],
        production: [{ name: 'Embedding', status: 'pass', message: 'Ran' }],
    },
};

async function closeDialog() {
    for (const dialog of host.dialogs.splice(0)) {
        dialog.root.remove();
        dialog.resolve();
    }
    await settle();
}

beforeEach(async () => {
    await closeDialog();
    vi.stubGlobal('$', $);
    vi.clearAllMocks();
    clearEmbeddingCache();
    resetEmbeddingDiagnostics();
    host.root.vecttauri = { vector_backend: 'qdrant', qdrant_use_cloud: false, qdrant_host: 'qdrant', qdrant_port: 6333, embedding_provider: 'openrouter', openrouter_model: 'baai/bge-m3', query: 2, eventbase_score_threshold: 0 };
    host.runner = structuredClone(RUNNER_RESULTS);
    host.embeddingProfile = null;
    host.metrics = {
        uptimeFormatted: '2h 3m',
        totalQueries: 40, totalInserts: 12, totalErrors: 1,
        activeBackends: ['qdrant'],
        backends: [{ name: 'qdrant', healthy: true, queries: 30, inserts: 10, deletes: 2, errors: 1, avgLatency: 120, minLatency: 40, maxLatency: 900, healthChecksPassed: 5, healthChecksFailed: 0, lastHealthCheck: Date.now(), lastError: { timestamp: Date.now(), message: '<i>timeout</i>' } }],
    };
    document.body.innerHTML = '';
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => {}) } });
});

afterEach(() => {
    vi.useRealTimers();
});

describe('the Diagnostics dialog', () => {
    it('opens on the page asked, switches pages from its top bar, and a second open shows that page', async () => {
        void openDiagnostics('query');
        expect(shownPage()).toEqual(['query']);
        $id('vectfox_diag_tab_checks').click();
        expect(shownPage()).toEqual(['checks']);
        expect($id('vectfox_diag_tab_checks').getAttribute('aria-current')).toBe('page');
        void openDiagnostics('health');
        expect(shownPage()).toEqual(['health']);
        expect(document.querySelectorAll('#vectfox_diagnostics')).toHaveLength(1);
    });

    it('runs the checks with Production tests only when switched on, and lists them by category with the console\'s errors', async () => {
        void openDiagnostics('checks');
        click('run');
        await vi.waitFor(() => expect(part('results').textContent).toContain('Results'));
        expect(runDiagnostics).toHaveBeenCalledWith(host.root.vecttauri, false);
        const results = part('results').textContent;
        expect(results).toContain('Infrastructure');
        expect(results).toContain('Configuration');
        expect(results).not.toContain('Production tests');
        expect(results).toContain('Console');
        expect(results).toContain('a check broke <b>loudly</b>');
        expect(part('results').querySelector('img, script, b')).toBeNull();
        expect(part('versions').textContent).toContain('VectFox 3.6.101');
        expect(part('versions').textContent).toContain('Similharity 3.3.5');

        $id('vectfox_diag_production').checked = true;
        click('run');
        await vi.waitFor(() => expect(runDiagnostics).toHaveBeenCalledTimes(2));
        expect(runDiagnostics).toHaveBeenLastCalledWith(host.root.vecttauri, true);
        await vi.waitFor(() => expect(part('results').textContent).toContain('Production tests'));
    });

    it('goes on with one run when the dialog is closed and opened again, shows its results there, and gives the console back', async () => {
        const ours = console.error;
        const spy = vi.fn();
        console.error = spy;
        try {
            let finish;
            runDiagnostics.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(host.runner); }));
            void openDiagnostics('checks');
            click('run');
            await vi.waitFor(() => expect(finish).toBeTruthy());
            await closeDialog();
            void openDiagnostics('checks');
            const run = document.querySelector('[data-diag-action="run"]');
            expect(run.disabled).toBe(true);
            expect(part('run-state').textContent).toContain('Running checks');
            run.disabled = false;
            click('run');
            await settle();
            expect(runDiagnostics).toHaveBeenCalledTimes(1);
            console.error('heard');
            finish();
            await vi.waitFor(() => expect(part('results').textContent).toContain('Results'));
            expect(document.querySelector('[data-diag-action="run"]').disabled).toBe(false);
            expect(console.error).toBe(spy);
            expect(spy).toHaveBeenCalledWith('heard');
        } finally {
            console.error = ours;
        }
    });

    it('lists an Error by its message, and passes on what cannot be written as JSON', async () => {
        const ours = console.error;
        const spy = vi.fn();
        console.error = spy;
        try {
            const circular = {};
            circular.self = circular;
            runDiagnostics.mockImplementationOnce(async () => {
                console.error('failed:', new Error('Qdrant refused'));
                console.error('odd', circular);
                return host.runner;
            });
            void openDiagnostics('checks');
            click('run');
            await vi.waitFor(() => expect(part('results').textContent).toContain('Results'));
            expect(part('results').textContent).toContain('failed: Error: Qdrant refused');
            expect(spy).toHaveBeenCalledWith('odd', circular);
        } finally {
            console.error = ours;
        }
    });

    it('redacts key material the console said, in the results and in the copied report', async () => {
        const ours = console.error;
        const spy = vi.fn();
        console.error = spy;
        try {
            runDiagnostics.mockImplementationOnce(async () => {
                console.error('request failed with Bearer sk-live-abcdef1234567890');
                return host.runner;
            });
            void openDiagnostics('checks');
            click('run');
            await vi.waitFor(() => expect(part('results').textContent).toContain('Results'));
            const results = part('results').textContent;
            expect(results).toContain('request failed with [key removed]');
            expect(results).not.toContain('sk-live-abcdef1234567890');
            // The console still got the call as it was made.
            expect(spy).toHaveBeenCalledWith('request failed with Bearer sk-live-abcdef1234567890');

            click('copy');
            await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled());
            const report = navigator.clipboard.writeText.mock.calls[0][0];
            expect(report).toContain('request failed with [key removed]');
            expect(report).not.toContain('sk-live-abcdef1234567890');
        } finally {
            console.error = ours;
        }
    });

    it('redacts key material a check message quotes, in the results and in the copied report', async () => {
        host.runner.categories.infrastructure[0].message = 'Qdrant error: refused Bearer sk-live-abcdef1234567890';
        void openDiagnostics('checks');
        click('run');
        await vi.waitFor(() => expect(part('results').textContent).toContain('Results'));
        expect(part('results').textContent).toContain('Qdrant error: refused [key removed]');
        expect(part('results').textContent).not.toContain('sk-live-abcdef1234567890');

        click('copy');
        await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled());
        const report = navigator.clipboard.writeText.mock.calls[0][0];
        expect(report).toContain('Qdrant error: refused [key removed]');
        expect(report).not.toContain('sk-live-abcdef1234567890');
    });

    it('filters the results by status', async () => {
        void openDiagnostics('checks');
        click('run');
        await vi.waitFor(() => expect($id('vectfox_diag_filter')).not.toBeNull());
        const filter = $id('vectfox_diag_filter');
        filter.value = 'warning';
        filter.dispatchEvent(new Event('change', { bubbles: true }));
        const results = part('results').textContent;
        expect(results).toContain('Old <script>');
        expect(results).not.toContain('Connected');
    });

    it('copies a report that prints the EventBase threshold as stored, under its page\'s name', async () => {
        void openDiagnostics('checks');
        click('run');
        await vi.waitFor(() => expect(document.querySelector('[data-diag-action="copy"]').disabled).toBe(false));
        click('copy');
        await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled());
        const report = navigator.clipboard.writeText.mock.calls[0][0];
        expect(report).toMatch(/EventBase similarity threshold:\s+0\n/);
        expect(report).toMatch(/Model:\s+baai\/bge-m3/);
        expect(report).not.toContain('Score Threshold');
        expect(part('run-state').textContent).toBe('Report copied.');
    });

    it('names the embedding profile in the report, or why it cannot be used, and the URL the profile names', async () => {
        host.root.vecttauri = { ...host.root.vecttauri, embedding_provider: 'ollama', embedding_connection_profile_id: 'p-harbor', ollama_model: 'manual-embed' };
        host.embeddingProfile = { profileName: 'Harbor Ollama', url: 'http://harbor:11434', model: 'harbor-embed', problem: '' };
        void openDiagnostics('checks');
        click('run');
        await vi.waitFor(() => expect(document.querySelector('[data-diag-action="copy"]').disabled).toBe(false));
        click('copy');
        await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1));
        const report = navigator.clipboard.writeText.mock.calls[0][0];
        expect(report).toMatch(/Embedding profile:\s+Harbor Ollama\n/);
        expect(report).toMatch(/Model:\s+harbor-embed\n/);
        expect(report).toMatch(/Provider URL:\s+http:\/\/harbor:11434\n/);

        host.embeddingProfile = { ...host.embeddingProfile, url: '', problem: 'Embedding: profile "Harbor Ollama" names no server URL. Set one in that profile in SillyTavern.' };
        click('copy');
        await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(2));
        const broken = navigator.clipboard.writeText.mock.calls[1][0];
        expect(broken).toMatch(/Embedding profile:\s+Embedding: profile "Harbor Ollama" names no server URL\. Set one in that profile in SillyTavern\.\n/);
        expect(broken).toMatch(/Provider URL:\s+not set\n/);
    });

    it('names a llama.cpp or Custom profile and its URL, and its model or the server\'s choice of one', async () => {
        host.root.vecttauri = { ...host.root.vecttauri, embedding_provider: 'llamacpp', embedding_connection_profile_id: 'p-lantern' };
        host.embeddingProfile = { profileName: 'Lantern llama', url: 'http://lantern:8080', model: '', storesKey: true, problem: '' };
        void openDiagnostics('checks');
        click('run');
        await vi.waitFor(() => expect(document.querySelector('[data-diag-action="copy"]').disabled).toBe(false));
        click('copy');
        await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1));
        const llama = navigator.clipboard.writeText.mock.calls[0][0];
        expect(llama).toMatch(/Embedding profile:\s+Lantern llama\n/);
        expect(llama).toMatch(/Model:\s+chosen by the provider\n/);
        expect(llama).toMatch(/Provider URL:\s+http:\/\/lantern:8080\n/);

        host.root.vecttauri = { ...host.root.vecttauri, embedding_provider: 'custom' };
        host.embeddingProfile = { profileName: 'Lantern Custom', url: 'https://embed.example.test/v1', model: 'lantern-embed', storesKey: false, problem: '' };
        click('copy');
        await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(2));
        const custom = navigator.clipboard.writeText.mock.calls[1][0];
        expect(custom).toMatch(/Embedding profile:\s+Lantern Custom\n/);
        expect(custom).toMatch(/Model:\s+lantern-embed\n/);
        expect(custom).toMatch(/Provider URL:\s+https:\/\/embed\.example\.test\/v1\n/);
    });

    it('loads coverage on demand and refreshes the same dialog after retry', async () => {
        const { extractionCoverage, recoverFailedWindows } = await import('../src/features/eventbase/index.js');
        const coverage = { read: 2, total: 4, name: '<img src=x>', windows: [{ start: 2, end: 3 }] };
        extractionCoverage.mockResolvedValueOnce(coverage).mockResolvedValueOnce({ ...coverage, read: 4, windows: [] });
        recoverFailedWindows.mockResolvedValueOnce('read');
        void openDiagnostics('health');
        expect(extractionCoverage).not.toHaveBeenCalled();
        click('check-coverage');
        await vi.waitFor(() => expect(part('coverage').textContent).toContain('2 / 4 (50%)'));
        expect(part('coverage').textContent).toContain('3–4');
        expect(part('coverage').querySelector('img')).toBeNull();
        click('retry-failed');
        await vi.waitFor(() => expect(part('coverage').textContent).toContain('4 / 4 (100%)'));
        expect(recoverFailedWindows).toHaveBeenCalledWith(coverage);
        expect(part('coverage').querySelector('button')).toBeNull();
    });

    it('lists the messages read that gave no memory, ten a page, as plain text', async () => {
        const { extractionCoverage } = await import('../src/features/eventbase/index.js');
        const silent = Array.from({ length: 12 }, (_, i) => ({ start: i * 4, end: i * 4 + (i ? 3 : 0), wordCount: 40 + i, opening: `Ana: <img src=x> part ${i}` }));
        const shown = async (value) => {
            extractionCoverage.mockResolvedValueOnce({ read: 48, total: 48, name: 'Chat', windows: [], silent: value });
            click('check-coverage');
            await vi.waitFor(() => expect(part('coverage').textContent).toContain('48 / 48'));
            return part('coverage').textContent;
        };
        void openDiagnostics('health');
        const first = await shown(silent);
        expect(first).toContain('Read, no memory kept');
        expect(first).toContain('45 messages in 12 places');
        expect(first).toContain('Message 1 · 40 words');
        expect(first).toContain('Messages 5–8 · 41 words');
        expect(first).toContain('<img src=x> part 1');
        expect(part('coverage').querySelector('img')).toBeNull();
        expect(first).not.toContain('part 11');
        click('silent-next');
        expect(part('coverage').textContent).toContain('part 11');
        click('silent-prev');
        expect(part('coverage').textContent).toContain('part 0');

        expect(await shown([])).toContain('Every message read gave a memory');
        expect(await shown(null)).toContain('Could not list the stored events');
    });

    it('shows separate provider/model rows and recent outcomes as plain text', async () => {
        const { reportLlmCallFinished, resetLlmUsage } = await import('../src/features/llm-provider/llm-call-report.js');
        resetLlmUsage();
        for (let i = 0; i < 12; i++) {
            reportLlmCallFinished({ feature: 'eventbase', provider: 'openrouter', model: '<b>test</b>', outcome: i ? 'timed-out' : 'cancelled', durationMs: 1200 });
        }
        void openDiagnostics('health');
        expect(part('usage').textContent).toContain('openrouter · <b>test</b>');
        expect(part('usage').querySelector('b')).toBeNull();
        expect(part('usage').textContent).toContain('Timeouts / cut replies: 11 / 0');
        expect(part('usage').textContent).toContain('1200 ms · timed-out');
        click('history-next');
        expect(part('usage').textContent).toContain('1200 ms · cancelled');
        click('reset-usage');
    });

    it('shows usage coverage and resets local counters without probing the backend again', async () => {
        const { reportLlmCallFinished } = await import('../src/features/llm-provider/llm-call-report.js');
        reportLlmCallFinished({ feature: 'eventbase', outcome: 'ok', usage: { prompt_tokens: 50, completion_tokens: 10 }, costUsd: 0.000123 });
        reportLlmCallFinished({ feature: 'agent', outcome: 'failed', usage: null });
        void openDiagnostics('health');
        await vi.waitFor(() => expect(part('usage').textContent).toContain('EventBase'));
        const text = part('usage').textContent;
        expect(text).toContain('Agent Mode');
        expect(text).toContain('No token data: 1');
        expect(text).toContain('$0.000123 (1/2)');
        expect(text).toContain('Total tokens: 60 (1/2)');
        const probes = probeBackendHealth.mock.calls.length;
        click('reset-usage');
        expect(part('usage').textContent).toContain('No model calls');
        expect(probeBackendHealth.mock.calls).toHaveLength(probes);
    });

    it('renders every embedding call and cache counter from a snapshot, with sources as plain text', async () => {
        const { embeddingUsageMarkup } = await import('../src/features/diagnostics/diagnostics-dialog-markup.js');
        const snapshot = {
            provider: {
                calls: 3, texts: 5, failures: 1, averageMs: 12, lastMs: 4,
                promptTokens: 42, totalTokens: 50, tokenReports: 2, tokensUnknown: 1,
                sources: [{ source: 'openrouter', calls: 3, texts: 5, failures: 1 }],
            },
            cache: { size: 2, max: 256, inFlight: 1, requested: 7, hits: 3, shared: 1, misses: 2, bypassed: 1, evictions: 4 },
        };
        document.body.innerHTML = `<div data-diag-part="embedding-snapshot">${embeddingUsageMarkup(snapshot)}</div>`;
        const text = part('embedding-snapshot').textContent;
        for (const expected of [
            'Embedding calls & cache',
            'Requests: 3', 'Texts sent: 5', 'Failures: 1', 'Average duration: 12 ms', 'Last duration: 4 ms',
            'Prompt tokens: 42', 'Total tokens: 50',
            'Calls with token report: 2 / 3', 'Calls without token report: 1',
            '3 calls · 5 texts · 1 failed',
            'Texts requested: 7', 'Hits: 3', 'Shared in-flight: 1', 'Misses (new flights): 2',
            'Bypassed (no digest): 1', 'Evictions: 4', 'Entries: 2 / 256', 'In flight: 1',
            'Embedding calls, reported tokens and cache counters since load or reset.',
            'Host-side embeddings excluded; tokens only from provider usage; no tariff or USD.',
        ]) {
            expect(text).toContain(expected);
        }
        expect(part('embedding-snapshot').querySelector('[data-diag-action="reset-embedding-usage"]').disabled).toBe(false);
    });

    it('shows live embedding counters in Backend health, refreshes them with the health timer, and resets them without probing', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        recordEmbeddingProviderCall({
            source: 'openrouter', texts: 2, durationMs: 10, ok: true, usage: { prompt_tokens: 12, total_tokens: 12 },
        });
        recordEmbeddingProviderCall({ source: 'openrouter', texts: 1, durationMs: 30, ok: false });
        recordEmbeddingProviderCall({
            source: '<b>evil</b>', texts: 1, durationMs: 5, ok: true, usage: { prompt_tokens: 3 },
        });
        void openDiagnostics('health');
        await vi.waitFor(() => expect(part('embedding-usage').textContent).toContain('Embedding calls & cache'));
        const card = part('embedding-usage');
        expect(card.textContent).toContain('Requests: 3');
        expect(card.textContent).toContain('Texts sent: 4');
        expect(card.textContent).toContain('Failures: 1');
        expect(card.textContent).toContain('Average duration: 15 ms');
        expect(card.textContent).toContain('Last duration: 5 ms');
        expect(card.textContent).toContain('Prompt tokens: 15');
        expect(card.textContent).toContain('Total tokens: 15');
        expect(card.textContent).toContain('Calls with token report: 2 / 3');
        expect(card.textContent).toContain('Calls without token report: 1');
        expect(card.textContent).toContain('2 calls · 3 texts · 1 failed');
        expect(card.textContent).toContain('b_evil_b');
        expect(card.textContent).toContain('Host-side embeddings excluded; tokens only from provider usage; no tariff or USD.');
        expect(card.querySelector('b')).toBeNull();

        const probes = probeBackendHealth.mock.calls.length;
        click('reset-embedding-usage');
        expect(card.textContent).toContain('No embedding requests or cache lookups yet.');
        expect(probeBackendHealth.mock.calls).toHaveLength(probes);

        // The health timer redraws the card with new counters while Backend health stays open.
        recordEmbeddingProviderCall({ source: 'ollama', texts: 1, durationMs: 7, ok: true, promptEvalCount: 4 });
        vi.advanceTimersByTime(5000);
        expect(card.textContent).toContain('Requests: 1');
        expect(card.textContent).toContain('Prompt tokens: 4');
        expect(card.textContent).toContain('Total tokens: 4');
        expect(card.textContent).toContain('Calls with token report: 1 / 1');
        expect(card.textContent).toContain('Calls without token report: 0');
    });

    it('probes the backend every 5 seconds while Backend health shows, and stops when it hides', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        void openDiagnostics('health');
        await vi.waitFor(() => expect(part('health').textContent).toContain('Backend: qdrant'));
        const health = part('health').textContent;
        expect(health).toContain('Queries: 30');
        expect(health).toContain('Slowest: 900 ms');
        expect(health).toContain('<i>timeout</i>');
        expect(part('health').querySelector('i:not(.fa-solid)')).toBeNull();
        expect(part('health-level').textContent).toBe('Backend errors');
        expect(part('uptime').textContent).toBe('Up 2h 3m');

        const probes = probeBackendHealth.mock.calls.length;
        vi.advanceTimersByTime(5000);
        expect(probeBackendHealth.mock.calls.length).toBe(probes + 1);
        $id('vectfox_diag_tab_checks').click();
        vi.advanceTimersByTime(15000);
        expect(probeBackendHealth.mock.calls.length).toBe(probes + 1);
    });

    it('shows what EventBase\'s retrieval would inject for a message, or why it has nothing', async () => {
        host.query = {
            eventBase: { injectionText: 'The harbor master keeps the ledger.', eventCount: 2, storyArc: { ruleName: 'last_time' } },
            eventBaseThreshold: 0,
        };
        void openDiagnostics('query');
        click('query');
        expect(part('query-state').textContent).toBe('Type a message first.');

        $id('vectfox_diag_query_message').value = 'Who keeps the ledger?';
        click('query');
        await vi.waitFor(() => expect(part('query-results').textContent).toContain('2 events'));
        const results = part('query-results');
        expect(results.textContent).toContain('StoryArc rule last_time');
        expect(results.querySelectorAll('textarea')).toHaveLength(1);
        expect(results.querySelector('textarea').value).toBe('The harbor master keeps the ledger.');
        expect(results.querySelector('textarea').readOnly).toBe(true);
        expect(results.textContent).not.toContain('Lorebook');

        host.query = {
            eventBase: { lockedCollectionsCount: 1 }, eventBaseThreshold: 0,
            quotes: { text: '- msg 4, Mara: “<b>The silver key.</b>”', compared: { text: 'silvery key', least: 0.8, needed: 0.95, outcome: 'far', ranked: [{ text: 'silver <i>key</i>', score: 0.912, isInPrompt: false }, { text: 'key ring', score: 0.5, isInPrompt: true }] } },
        };
        click('query');
        await vi.waitFor(() => expect(part('query-results').textContent).toContain('Exact quotes'));
        expect(part('query-results').textContent).toContain('Nothing found');
        expect(part('query-results').querySelector('textarea').value).toContain('<b>The silver key.</b>');
        expect(part('query-results').textContent).toContain('“silvery key” compared by meaning, 0.95 needed');
        expect(part('query-results').textContent).toContain('Your 0.80 is raised to 0.95 here, as other wordings score close too.');
        expect(part('query-results').textContent).toContain('No wording is close enough, so the thing alone was looked for.');
        expect(part('query-results').textContent).toContain('0.91');
        expect(part('query-results').textContent).toContain('key ring (already in the prompt)');
        expect(part('query-results').querySelector('b, i:not(.fa-solid)')).toBeNull();

        host.query = { eventBase: { lockedCollectionsCount: 1, archiveCollectionsCount: 1 }, eventBaseThreshold: 0.4 };
        click('query');
        await vi.waitFor(() => expect(part('query-results').textContent).toContain('Nothing found'));
        expect(part('query-results').textContent)
            .toContain('Searched 2 collection(s) and no event matched. Try a more specific message, or lower the Similarity threshold (Advanced view) on the ChatHistory page.');
        expect(part('query-results').querySelector('textarea')).toBeNull();
    });
});

describe('the report and the results', () => {
    it('keep Production tests only when they ran, and print a missing setting as not set', () => {
        const results = dialogResults(structuredClone(RUNNER_RESULTS), { includesProduction: false, consoleLogs: [] });
        expect(Object.keys(results.categories)).toEqual(['infrastructure', 'configuration']);
        expect(results.overall).toBe('warnings');
        expect(storedValue(undefined)).toBe('not set');
        expect(storedValue(0)).toBe('0');
        // A provider can take its key in the URL, so the report prints a URL without its password or query values.
        expect(storedUrl('http://10.0.0.5:6333')).toBe('http://10.0.0.5:6333');
        expect(storedUrl('https://wren:harbor@qdrant.example:6333/v1')).toBe('https://[key removed]@qdrant.example:6333/v1');
        expect(storedUrl('https://embed.example/v1?key=lantern42&model=bge')).toBe('https://embed.example/v1?key=[removed]&model=[removed]');
        expect(storedUrl('')).toBe('not set');

        const report = diagnosticsReportText({ results, filter: 'warning', settingLines: [['Query depth', '2']], generatedAt: 'now' });
        expect(report).toContain('Filter: WARNINGS ONLY (1 of 3 checks)');
        expect(report).toContain('INFRASTRUCTURE  (1 of 2)');
        expect(report).not.toContain('CONFIGURATION');
    });

    it('redacts key material in console entries before storing them and in the report, keeping the rest of the account', () => {
        const results = dialogResults(structuredClone(RUNNER_RESULTS), {
            includesProduction: false,
            consoleLogs: [
                {
                    type: 'error',
                    message: 'Provider refused the key sk-live-abcdef123456 (401)',
                    stack: 'Error: at https://wren:sk-live-abcdef123456@embed.example.test/v1',
                },
                { type: 'warning', message: 'retrying the request in 5 s' },
            ],
        });
        expect(results.consoleErrors[0].message).toBe('Provider refused the key [key removed] (401)');
        expect(results.consoleErrors[0].stack).toContain('https://wren:[key removed]@embed.example.test/v1');
        expect(results.consoleErrors[0].stack).not.toContain('sk-live-abcdef123456');
        expect(results.categories.console.map(check => check.message)).toEqual([
            'Provider refused the key [key removed] (401)',
            'retrying the request in 5 s',
        ]);

        const report = diagnosticsReportText({ results, filter: 'all', settingLines: [['Query depth', '2']], generatedAt: 'now' });
        expect(report).not.toContain('sk-live-abcdef123456');
        expect(report).toContain('Provider refused the key [key removed] (401)');
        expect(report).toContain('retrying the request in 5 s');
        expect(report).toContain('CONSOLE ERRORS CAUGHT');
    });

    it('redacts key material in check messages before storing results and again in the report', () => {
        const raw = structuredClone(RUNNER_RESULTS);
        raw.categories.infrastructure[0].message = 'Qdrant error: key sk-live-abcdef1234567890 refused';
        const results = dialogResults(raw, { includesProduction: false, consoleLogs: [] });
        expect(results.categories.infrastructure[0].message).toBe('Qdrant error: key [key removed] refused');

        // A report given results built elsewhere still redacts their check messages on its own.
        const handedIn = structuredClone(results);
        handedIn.categories.infrastructure[0].message = 'Qdrant error: key sk-live-abcdef1234567890 refused';
        handedIn.checks[0].message = 'Qdrant error: key sk-live-abcdef1234567890 refused';
        const report = diagnosticsReportText({ results: handedIn, filter: 'all', settingLines: [['Query depth', '2']], generatedAt: 'now' });
        expect(report).toContain('Qdrant error: key [key removed] refused');
        expect(report).not.toContain('sk-live-abcdef1234567890');
    });
});

it('simulates context windows without changing the generation settings', async () => {
    const { startContextReport, recordMemoryBlocks, finishContextReport, clearContextReport } = await import('../src/shared/context-report.js');
    const before = JSON.stringify(host.root);
    recordMemoryBlocks(startContextReport([]), {}, 60000, 3000);
    finishContextReport(2, [{ mesId: 1, oaiTotalTokens: 50000 }]);
    void openDiagnostics('context');
    expect(shownPage()).toEqual(['context']);
    const profile = document.getElementById('vectfox_context_profile');
    const reserve = document.getElementById('vectfox_context_reserve');
    expect(reserve.disabled).toBe(true);
    expect(part('context-report').textContent).toContain('10,000');
    for (const [label, tokens] of [['256k', 262144], ['512k', 524288], ['1M', 1048576]]) {
        profile.value = String(tokens);
        profile.dispatchEvent(new Event('change', { bubbles: true }));
        expect(profile.selectedOptions[0].textContent).toContain(label);
        expect(part('context-report').textContent).toContain((tokens - 4096 - 50000).toLocaleString('en-US'));
    }
    profile.value = '65536';
    profile.dispatchEvent(new Event('change', { bubbles: true }));
    expect(part('context-report').textContent).toContain('11,440');
    reserve.value = '20000';
    reserve.dispatchEvent(new Event('input', { bubbles: true }));
    expect(part('context-report').textContent).toContain('Over limit');
    expect(JSON.stringify(host.root)).toBe(before);
    clearContextReport();
});

describe("the last reply's scene budget", () => {
    const report = {
        context: 65536, total: 40000, estimated: false, history: 12000, main: 900, examples: null, character: 700, persona: 80, world: 1200,
        blocks: { eventBase: 2000, recap: 1000, pins: 300, state: 200, lore: 500 }, index: 3, scene: null,
    };
    const scene = {
        profile: 'place', reasons: ['New place: Vell'], factor: 1.25, fixed: null, baseTokens: 9830, totalTokens: 12287,
        caps: { eventBase: 3686, recap: 1843, pins: 1228, state: 1228, lore: 4300 },
    };

    it('lists repeated sentences separately from possible overlap in the last reply', async () => {
        const { contextMarkup } = await import('../src/features/diagnostics/diagnostics-dialog-markup.js');
        const overlaps = [{ rank: 2, kind: 'exact' }, { rank: 4, kind: 'similar' }];
        document.body.innerHTML = contextMarkup({ ...report, overlaps }, 0, 4096);
        expect(document.body.textContent).toMatch(/Event #2.*Repeated sentence/);
        expect(document.body.textContent).toMatch(/Event #4.*Similar wording/);
        expect(contextMarkup(report, 0, 4096)).not.toContain('EventBase and World Info');
    });

    it('shows the profile, reasons, factor, fixed part and each block share beside what it used', async () => {
        const { contextMarkup } = await import('../src/features/diagnostics/diagnostics-dialog-markup.js');
        document.body.innerHTML = contextMarkup({ ...report, scene: { ...scene, reasons: ['Returning: Mira', 'New place: Vell'] } }, 0, 4096);
        const text = document.body.textContent;
        const bar = document.querySelector('progress[aria-label="EventBase / StoryArc"]');
        expect(bar.value).toBe(2000);
        expect(bar.max).toBe(65536);
        expect(document.querySelector('progress[aria-label="Examples"]')).toBeNull();
        expect(text).toContain('Scene memory budget');
        expect(text).toContain('Returning: Mira');
        expect(text).toContain('×1.25');
        expect(text).toContain('Fixed part');
        expect(text).toContain('unknown');
        expect(text).toContain('12,287');
        expect(text).toContain('4,300');
    });

    it('gives the reasons as story text, not words to translate, and the scene budget in place of the fixed targets', async () => {
        const { contextMarkup } = await import('../src/features/diagnostics/diagnostics-dialog-markup.js');
        document.body.innerHTML = contextMarkup({ ...report, scene }, 0, 4096);
        expect(document.querySelector('[data-i18n*="Vell"]')).toBeNull();
        expect(document.body.textContent).not.toContain('Shared memory · 15%');
        expect(document.body.textContent).toContain('Scene memory budget, below');
        document.body.innerHTML = contextMarkup(report, 0, 4096);
        expect(document.body.textContent).toContain('Shared memory · 15%');
    });

    it('shows no budget card for a reply without one', async () => {
        const { contextMarkup } = await import('../src/features/diagnostics/diagnostics-dialog-markup.js');
        document.body.innerHTML = contextMarkup(report, 0, 4096);
        expect(document.body.textContent).not.toContain('Scene memory budget');
    });

    it('escapes the reasons, which carry names from the story', async () => {
        const { contextMarkup } = await import('../src/features/diagnostics/diagnostics-dialog-markup.js');
        document.body.innerHTML = contextMarkup({ ...report, scene: { ...scene, reasons: ['Returning: <img src=x onerror=alert(1)>'] } }, 0, 4096);
        expect(document.querySelector('img')).toBeNull();
    });
});

describe("the last reply's real memory budget", () => {
    const report = {
        context: 65536, total: 40000, estimated: false, history: 12000, main: 900, examples: null, character: 700, persona: 80, world: 1200,
        blocks: { eventBase: 2000, recap: 1000, pins: 300, state: 200, lore: 500 }, index: 3, scene: null,
    };
    const memoryBudget = {
        source: 'scene-split',
        totalBytes: 600,
        caps: { eventBase: 200, recap: 100, pins: 100, state: 100, lore: 100 },
        targets: { eventBase: 200, recap: 100, pins: 100, state: 100, lore: 100 },
        actualBytes: { eventBase: 300, recap: 120, pins: 150, state: 80, lore: 150 },
        actualTotalBytes: 800,
        overCaps: { eventBase: 100, recap: 20, pins: 50, lore: 50 },
        overTargets: { eventBase: 100, recap: 20, pins: 50, lore: 50 },
        overTotalBytes: 200,
        protectedOverTargets: { eventBase: 100 },
        dropped: { eventBase: 1, recap: 2, pins: 1, state: 1 },
    };

    it('shows real bytes per block against caps and the total, with overages, dropped blocks and protected minima', async () => {
        const { contextMarkup } = await import('../src/features/diagnostics/diagnostics-dialog-markup.js');
        document.body.innerHTML = contextMarkup({ ...report, memoryBudget }, 0, 4096);
        const card = [...document.querySelectorAll('.vfx-card')].find(el => el.textContent.includes('Memory budget (bytes)'));
        expect(card).toBeTruthy();
        const text = card.textContent;
        for (const expected of [
            'Actual total: 800 B', 'Budget total: 600 B', 'Over total: 200 B over',
            'Budget source: Scene split by block (scene-split)',
            'EventBase / StoryArc: 300 B / cap 200 B · +100 B over (protected minimum)',
            'Recent memory: 120 B / cap 100 B · +20 B over',
            'Core Facts: 150 B / cap 100 B · +50 B over',
            'Story State: 80 B / cap 100 B',
            'LoreBase picks: 150 B / cap 100 B · +50 B over',
            'EventBase / StoryArc: 1 dropped', 'Recent memory: 2 dropped', 'Core Facts: 1 dropped', 'Story State: 1 dropped',
            'EventBase / StoryArc: +100 B over target',
            'EventBase bytes count framing, RAG context and XML tags',
            'the first event, the StoryArc header and chain head, the newest recap memory and the first LoreBase pick stay whole even over a cap',
        ]) {
            expect(text).toContain(expected);
        }
        // Protected minimum = warning; unprotected caps = danger; the over total is a warning while a protected minimum is kept.
        const lines = [...card.querySelectorAll('.vfx-result-line')];
        const lineOf = needle => lines.find(line => line.textContent.includes(needle));
        expect(lineOf('EventBase / StoryArc: 300 B').className).toContain('is-warning');
        expect(lineOf('Recent memory: 120 B').className).toContain('is-danger');
        expect(lineOf('LoreBase picks: 150 B').className).toContain('is-danger');
        expect(lineOf('EventBase / StoryArc: +100 B over target').className).toContain('is-warning');
        const pill = card.querySelector('.vfx-pill.is-warning');
        expect(pill?.textContent).toContain('200 B over total');
        // Numbers and the source label are values, not translation keys; no HTML from the snapshot reaches the DOM.
        expect(card.querySelector('img, script')).toBeNull();
        expect(card.querySelector('[data-i18n*="scene-split"]')).toBeNull();
    });

    it('renders no card without a memory budget, and escapes a free-form source while formatting large byte figures', async () => {
        const { contextMarkup, memoryBudgetMarkup } = await import('../src/features/diagnostics/diagnostics-dialog-markup.js');
        expect(memoryBudgetMarkup(null)).toBe('');
        expect(memoryBudgetMarkup()).toBe('');
        document.body.innerHTML = contextMarkup({ ...report, memoryBudget: null }, 0, 4096);
        expect(document.body.textContent).not.toContain('Memory budget (bytes)');
        expect(document.body.textContent).not.toContain('Scene memory budget');
        document.body.innerHTML = contextMarkup(report, 0, 4096);
        expect(document.body.textContent).not.toContain('Memory budget (bytes)');

        const hostile = {
            source: '<img src=x onerror=alert(1)>',
            totalBytes: 1000000,
            caps: { eventBase: 500000 },
            targets: { eventBase: 500000 },
            actualBytes: { eventBase: 1234567, recap: 0, pins: 0, state: 0, lore: 0 },
            actualTotalBytes: 1234567,
            overCaps: { eventBase: 734567 },
            overTargets: { eventBase: 734567 },
            overTotalBytes: 234567,
            protectedOverTargets: { eventBase: 734567 },
            dropped: { eventBase: 0 },
        };
        document.body.innerHTML = contextMarkup({ ...report, memoryBudget: hostile }, 0, 4096);
        const text = document.body.textContent;
        expect(document.querySelector('img, script')).toBeNull();
        expect(document.querySelector('[data-i18n*="onerror"]')).toBeNull();
        expect(text).toContain('<img src=x onerror=alert(1)>');
        expect(text).toContain('Actual total: 1,234,567 B');
        expect(text).toContain('Budget total: 1,000,000 B');
        expect(text).toContain('Over total: 234,567 B over');
        expect(text).toContain('EventBase / StoryArc: 1,234,567 B / cap 500,000 B · +734,567 B over (protected minimum)');
        expect(text).toContain('EventBase / StoryArc: 0 dropped');
    });

    it('shows target-only, within-budget and no-budget balances without inventing a total', async () => {
        const { memoryBudgetMarkup } = await import('../src/features/diagnostics/diagnostics-dialog-markup.js');
        const render = memory => {
            document.body.innerHTML = `<div data-test="memory">${memoryBudgetMarkup(memory)}</div>`;
            return document.querySelector('[data-test="memory"]');
        };

        const adaptive = render({
            source: 'adaptive', totalBytes: null, caps: null, targets: { eventBase: 981 },
            actualBytes: { eventBase: 2000, recap: 0, pins: 0, state: 0, lore: 0 }, actualTotalBytes: 2000,
            overCaps: null, overTargets: { eventBase: 1019 }, overTotalBytes: 0,
            protectedOverTargets: {}, dropped: {},
        });
        expect(adaptive.textContent).toContain('Budget total: No total budget');
        expect(adaptive.textContent).toContain('Over total: —');
        expect(adaptive.textContent).toContain('Budget source: Adaptive EventBase target (adaptive)');
        expect(adaptive.textContent).toContain('EventBase / StoryArc: 2,000 B / target 981 B · +1,019 B over');
        expect(adaptive.textContent).toContain('No dropped blocks reported');
        expect(adaptive.textContent).toContain('No protected minimum over target');
        expect(adaptive.querySelector('.vfx-pill.is-danger')?.textContent).toContain('1 block over');

        const within = render({
            source: 'scene', totalBytes: 1000, caps: null, targets: null,
            actualBytes: { eventBase: 200, recap: 100, pins: 50, state: 50, lore: 100 }, actualTotalBytes: 500,
            overCaps: null, overTargets: {}, overTotalBytes: 0, protectedOverTargets: {}, dropped: {},
        });
        expect(within.textContent).toContain('Budget source: Scene budget (scene)');
        expect(within.textContent).toContain('Over total: None');
        expect(within.querySelector('.vfx-pill.is-success')?.textContent).toContain('Within budget');
        expect(within.querySelector('.vfx-result-line.is-danger, .vfx-result-line.is-warning')).toBeNull();

        const none = render({
            source: 'none', totalBytes: null, caps: null, targets: null,
            actualBytes: { eventBase: 200, recap: 0, pins: 0, state: 0, lore: 40 }, actualTotalBytes: 240,
            overCaps: null, overTargets: {}, overTotalBytes: 0, protectedOverTargets: {}, dropped: {},
        });
        expect(none.textContent).toContain('Budget total: No total budget');
        expect(none.textContent).toContain('EventBase / StoryArc: 200 B');
        expect(none.textContent).toContain('LoreBase picks: 40 B');
        expect(none.textContent).not.toContain(' / cap ');
        expect(none.textContent).not.toContain(' / target ');
        expect(none.querySelector('.vfx-pill.is-neutral')?.textContent).toContain('No budget applied');
    });

    it('shows the reply memory budget in Diagnostics → Context when contextReport() carries one', async () => {
        const {
            clearContextReport, contextReport, finishContextReport, noteMemoryBlockBudget, recordMemoryBlocks, recordSceneBudget, startContextReport,
        } = await import('../src/shared/context-report.js');
        const { CORE_FACTS_PROMPT_TAG, EVENTBASE_PROMPT_TAG, STORY_STATE_PROMPT_TAG, SUMMARIZER_PROMPT_TAG } = await import('../src/shared/constants.js');
        try {
            const ticket = startContextReport([{ mesId: 1 }]);
            recordSceneBudget(ticket, {
                contextSize: 4096, fixed: null, baseTokens: 300, factor: 1, profile: 'dialogue',
                reasons: ['One-on-one: Ray and Mira'], totalBytes: 600, allocate: true,
                caps: { eventBase: 200, recap: 100, pins: 100, state: 100, lore: 100 },
            });
            noteMemoryBlockBudget('eventBase', { requested: 4, dropped: 1, protectedOver: true });
            noteMemoryBlockBudget('recap', { requested: 5, dropped: 2 });
            recordMemoryBlocks(ticket, {
                [EVENTBASE_PROMPT_TAG]: { value: 'e'.repeat(300) },
                [SUMMARIZER_PROMPT_TAG]: { value: 'r'.repeat(120) },
                [CORE_FACTS_PROMPT_TAG]: { value: 'p'.repeat(150) },
                [STORY_STATE_PROMPT_TAG]: { value: 's'.repeat(80) },
            }, 4096, 150);
            finishContextReport(2, [{ mesId: 1, oaiTotalTokens: 5000 }]);
            expect(contextReport().memoryBudget).not.toBeNull();

            void openDiagnostics('context');
            await vi.waitFor(() => expect(part('context-report').textContent).toContain('Memory budget (bytes)'));
            const text = part('context-report').textContent;
            expect(text).toContain('Actual total: 800 B');
            expect(text).toContain('Budget total: 600 B');
            expect(text).toContain('Over total: 200 B over');
            expect(text).toContain('EventBase / StoryArc: 300 B / cap 200 B · +100 B over (protected minimum)');
            expect(text).toContain('EventBase / StoryArc: 1 dropped');
            expect(text).toContain('Recent memory: 2 dropped');
        } finally {
            clearContextReport();
        }
    });
});
