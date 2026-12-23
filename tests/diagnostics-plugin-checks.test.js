/**
 * Diagnostics' view of the built-in Similharity transport (src/features/diagnostics/infrastructure-checks.js and
 * diagnostics-runner.js): one fresh /health probe per run, through the shared probe (src/shared/similharity-plugin.js),
 * which the version pill, the "Built-in Transport" check and the transport-endpoints check all read; and the check
 * warning below similharity_minimum_version in manifest.json, the floor's one place. There is no server plugin to
 * install in this fork, so no message may say there is one.
 */

import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../src/sillytavern/secrets.js', () => ({ secret_state: {} }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { warn: vi.fn(), error: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn() },
}));
vi.mock('../src/features/embedding/index.js', () => ({
    embeddingProfileKind: vi.fn(() => null),
    isValidProvider: vi.fn(),
    getProviderConfig: vi.fn(),
    getModelField: vi.fn(),
    getModelFromSettings: vi.fn(),
    getSecretKey: vi.fn(),
    requiresApiKey: vi.fn(),
    requiresUrl: vi.fn(),
    resolveEmbeddingProfile: vi.fn(() => null),
    resolveProviderApiUrl: vi.fn(),
}));

const { checkPluginEndpoints, checkServerPlugin } = await import('../src/features/diagnostics/infrastructure-checks.js');
const { resetPluginAvailableCache } = await import('../src/shared/similharity-plugin.js');

const MANIFEST = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const FLOOR = MANIFEST.similharity_minimum_version;

const plugin = vi.hoisted(() => ({ health: null }));
const healthRequests = () => fetch.mock.calls.filter(([url]) => url === '/api/plugins/similharity/health').length;

beforeEach(() => {
    vi.clearAllMocks();
    resetPluginAvailableCache();
    plugin.health = { status: 'ok', plugin: 'similharity-builtin', version: FLOOR, backends: ['vectra', 'qdrant'] };
    vi.stubGlobal('fetch', vi.fn(async (url) => {
        if (String(url).includes('manifest.json')) return { ok: true, status: 200, json: async () => MANIFEST };
        if (url === '/api/plugins/similharity/health') {
            return plugin.health ? { ok: true, status: 200, json: async () => plugin.health } : { ok: false, status: 404, json: async () => ({}) };
        }
        return { ok: true, status: 200, json: async () => ({}) };
    }));
});

describe('the "Built-in Transport" check', () => {
    it('passes when the built-in transport answers /health, naming its version and backends', async () => {
        await expect(checkServerPlugin()).resolves.toMatchObject({ name: 'Built-in Transport', status: 'pass', message: `Built-in transport v${FLOOR} - Backends: vectra, qdrant` });
    });

    it('passes a transport that lists no backends with its version alone', async () => {
        plugin.health = { status: 'ok', plugin: 'similharity-builtin', version: FLOOR };
        await expect(checkServerPlugin()).resolves.toMatchObject({ status: 'pass', message: `Built-in transport v${FLOOR}` });
    });

    it('warns on a transport older than the floor, naming both versions and how to update', async () => {
        plugin.health = { ...plugin.health, version: '3.3.5' };
        const row = await checkServerPlugin();
        expect(row.status).toBe('warning');
        expect(row.message).toMatch(new RegExp(`^The Similharity transport is v3\\.3\\.5, older than v${FLOOR.replaceAll('.', '\\.')}, the oldest VectFox works with\\. `));
    });

    it('warns on a transport that reports no version, one that reports itself unhealthy, and one that does not answer', async () => {
        plugin.health = { status: 'ok', plugin: 'similharity-builtin' };
        await expect(checkServerPlugin()).resolves.toMatchObject({ status: 'warning', message: expect.stringMatching(/^The Similharity transport reports no version/) });
        resetPluginAvailableCache();
        plugin.health = { status: 'degraded', plugin: 'similharity-builtin', version: FLOOR };
        await expect(checkServerPlugin()).resolves.toMatchObject({ status: 'warning', message: expect.stringMatching(/^The built-in Similharity transport reports status "degraded"/) });
        resetPluginAvailableCache();
        plugin.health = null;
        await expect(checkServerPlugin()).resolves.toMatchObject({ status: 'warning', message: expect.stringMatching(/^The built-in Similharity transport did not answer \/health \(HTTP 404\)/) });
    });

    it('never tells the user to install a server plugin', async () => {
        for (const health of [plugin.health, { ...plugin.health, version: '3.3.5' }, { status: 'ok' }, { status: 'degraded', version: FLOOR }, null]) {
            resetPluginAvailableCache();
            plugin.health = health;
            const row = await checkServerPlugin();
            expect(row.message).not.toMatch(/install|restart|reinstall|delete/i);
        }
    });
});

describe('the transport-endpoints check', () => {
    it('skips with the reason when the transport does not answer, and tests no endpoint', async () => {
        plugin.health = null;
        await expect(checkPluginEndpoints()).resolves.toMatchObject({ status: 'skipped', message: 'Built-in transport not answering (HTTP 404) - endpoints not tested' });
        expect(fetch.mock.calls.map(([url]) => url).filter(url => url.startsWith('/api/plugins/similharity/') && !url.endsWith('/health'))).toEqual([]);
    });

    it('shares one /health request with the "Built-in Transport" check', async () => {
        await checkServerPlugin();
        await checkPluginEndpoints();
        expect(healthRequests()).toBe(1);
    });
});

describe('the runner', () => {
    it('probes /health once per run, freshly each run, and shows the version it reported', async () => {
        vi.resetModules();
        vi.doMock('../src/features/diagnostics/infrastructure-checks.js', async importOriginal => {
            const real = await importOriginal();
            const quiet = name => vi.fn(async () => ({ name, status: 'pass', message: '' }));
            return Object.fromEntries(Object.keys(real).map(name => [name, ['checkServerPlugin', 'checkPluginEndpoints'].includes(name) ? real[name] : quiet(name)]));
        });
        vi.doMock('../src/features/diagnostics/configuration-checks.js', () => Object.fromEntries([
            'checkQueryDepth', 'checkCollectionRegistryStatus', 'checkPromptContextConfig', 'checkPNGExportCapability', 'checkVectorStorageChatSearch',
        ].map(name => [name, vi.fn(async () => ({ name, status: 'pass', message: '' }))])));
        vi.doMock('../src/features/diagnostics/production-tests.js', () => ({ isDiagnosticCollection: () => false, sweepLeftoverTestCollections: vi.fn(async () => ({})), snapshotDiagnosticCollections: vi.fn(async () => new Set()) }));
        vi.doMock('../src/features/diagnostics/visualizer-tests.js', () => ({ runVisualizerTests: vi.fn(async () => []) }));
        vi.doMock('../src/features/collections/index.js', () => ({ cleanupTestCollections: vi.fn(() => 0) }));

        const { runDiagnostics } = await import('../src/features/diagnostics/diagnostics-runner.js');
        const first = await runDiagnostics({ vector_backend: 'standard', embedding_provider: 'transformers' }, false);
        expect(healthRequests()).toBe(1);
        expect(first.version).toEqual({ extension: MANIFEST.version, plugin: FLOOR });
        expect(first.categories.infrastructure.find(row => row.name === 'Built-in Transport')).toMatchObject({ status: 'pass' });

        plugin.health = { ...plugin.health, version: '3.3.5' };
        const second = await runDiagnostics({ vector_backend: 'standard', embedding_provider: 'transformers' }, false);
        expect(healthRequests()).toBe(2);
        expect(second.version.plugin).toBe('3.3.5');
        expect(second.categories.infrastructure.find(row => row.name === 'Built-in Transport')).toMatchObject({ status: 'warning' });
    });
});
