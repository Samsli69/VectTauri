/**
 * The diagnostics, the endpoint probes and the Qdrant key hint describe the Similharity transport this fork builds
 * into the WebView (src/features/vector-backend/builtin-similharity.js), not a server plugin anyone installs:
 *
 * - the transport check passes when /health answers, and no state tells the user to install a plugin;
 * - every route the endpoint check probes is one `isBuiltinRoute` serves, so the check cannot fail on its own probe;
 * - the update instructions and the Qdrant key hint name this fork and its store, with nothing to delete;
 * - the backend-responsiveness test runs on the built-in transport, and its skip reason names /health, not a plugin.
 */

import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({
    /** The /health body the built-in transport answers with, or null for no answer. */
    health: null,
    /** What the fake Standard backend returns from embedQuery. */
    embedding: null,
    /** Every /api/plugins/similharity/ URL the checks request, /health left out. */
    requested: [],
}));

// The host modules the built-in transport and the string hash reach.
vi.mock('../../../../../script.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../../../../extensions.js', () => ({ extension_settings: { vecttauri: {} } }));
vi.mock('../../../../utils.js', () => ({ getStringHash: () => 1 }));

vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../src/sillytavern/secrets.js', () => ({ secret_state: {} }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { warn: vi.fn(), error: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn() },
}));
vi.mock('../src/sillytavern/identifiers.js', () => ({ getStringHash: () => 1 }));
vi.mock('../src/features/embedding/index.js', () => ({
    embeddingProfileKind: () => null,
    embeddingSetupProblem: () => '',
    isValidProvider: () => true,
    getProviderConfig: () => ({ name: 'Transformers' }),
    getModelFromSettings: () => '',
    getSecretKey: () => null,
    requiresApiKey: () => false,
    requiresUrl: () => false,
    resolveEmbeddingProfile: () => null,
    resolveProviderApiUrl: () => '',
    embeddingProviderLabel: () => 'Transformers',
    slowEmbeddingWarnMs: () => 1000,
}));
vi.mock('../src/features/vector-backend/index.js', () => ({
    clearCollectionMetadataCache: vi.fn(),
    getBackend: async () => ({ embedQuery: async () => host.embedding }),
    insertVectorItems: async () => {},
    getSavedHashes: async () => [],
    deleteVectorItems: async () => {},
}));
vi.mock('../src/features/diagnostics/production-tests.js', () => ({ snapshotDiagnosticCollections: vi.fn(async () => new Set()), sweepLeftoverTestCollections: vi.fn(async () => ({})), cleanupTestCollection: async () => {} }));

const { checkServerPlugin, checkPluginEndpoints } = await import('../src/features/diagnostics/infrastructure-checks.js');
const { checkBackendResponsiveness } = await import('../src/features/diagnostics/visualizer-tests.js');
const { isBuiltinRoute } = await import('../src/features/vector-backend/builtin-similharity.js');
const { resetPluginAvailableCache, PLUGIN_UPDATE_INSTRUCTIONS } = await import('../src/shared/similharity-plugin.js');
const { corePageMarkup } = await import('../src/features/settings-panel/core-page-markup.js');

const MANIFEST = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const FLOOR = MANIFEST.similharity_minimum_version;
const BUILTIN_HEALTH = { status: 'ok', plugin: 'similharity-builtin', version: FLOOR, backends: ['vectra', 'qdrant'] };

beforeEach(() => {
    vi.clearAllMocks();
    resetPluginAvailableCache();
    host.health = BUILTIN_HEALTH;
    host.embedding = [0.1, 0.2, 0.3];
    host.requested = [];
    vi.stubGlobal('fetch', vi.fn(async (url) => {
        const path = String(url);
        if (path.includes('manifest.json')) return { ok: true, status: 200, json: async () => MANIFEST };
        if (path === '/api/plugins/similharity/health') {
            return host.health
                ? { ok: true, status: 200, json: async () => host.health }
                : { ok: false, status: 404, json: async () => ({}) };
        }
        if (path.startsWith('/api/plugins/similharity/')) host.requested.push(path);
        return { ok: true, status: 200, json: async () => ({ success: true }) };
    }));
});

describe('the transport check', () => {
    it('passes when the built-in transport answers /health, naming it and its version', async () => {
        const row = await checkServerPlugin();
        expect(row).toMatchObject({ name: 'Built-in Transport', status: 'pass' });
        expect(row.message).toBe(`Built-in transport v${FLOOR} - Backends: vectra, qdrant`);
    });

    it('warns when the transport does not answer, and never says to install a plugin', async () => {
        host.health = null;
        const row = await checkServerPlugin();
        expect(row.status).toBe('warning');
        expect(row.message).toMatch(/^The built-in Similharity transport did not answer \/health \(HTTP 404\)/);
        expect(row.message).not.toMatch(/install|restart|reinstall|delete|plugin is optional/i);
    });
});

describe('the endpoint probes', () => {
    it('probe only routes the built-in transport serves', async () => {
        await checkPluginEndpoints();
        expect(host.requested.length).toBeGreaterThanOrEqual(4);
        for (const path of host.requested) {
            expect(isBuiltinRoute(path), path).toBe(true);
        }
        // The old list probed this, which the built-in transport has never served.
        expect(host.requested).not.toContain('/api/plugins/similharity/backend/health/vectra');
    });
});

describe('the hints that used to describe a server plugin', () => {
    it('send the user to VectTauri for a transport update, with nothing to install or delete', () => {
        expect(PLUGIN_UPDATE_INSTRUCTIONS).toContain('built into VectTauri');
        expect(PLUGIN_UPDATE_INSTRUCTIONS).toContain('update VectTauri');
        expect(PLUGIN_UPDATE_INSTRUCTIONS).not.toMatch(/install|restart|reinstall|delete|plugins\/similharity/i);
    });

    it('keep the Qdrant key in TauriTavern\'s store, read by the built-in transport in the page', () => {
        const markup = corePageMarkup({ languageModes: [], retrievalTimeout: 15000 });
        expect(markup).toContain('TauriTavern');
        expect(markup).toContain('extension store');
        expect(markup).not.toContain('SillyTavern&#39;s secret store');
        expect(markup).not.toContain('where Similharity reads it on the server');
    });
});

describe('the backend-responsiveness test', () => {
    it('runs when the built-in transport embeds the text', async () => {
        const row = await checkBackendResponsiveness({ vector_backend: 'standard', embedding_provider: 'transformers' });
        expect(row.status).not.toBe('skipped');
        expect(row.message).toContain('Embedding');
    });

    it('skips with the transport\'s own reason, not advice to install a plugin', async () => {
        host.embedding = null;
        const row = await checkBackendResponsiveness({ vector_backend: 'standard', embedding_provider: 'transformers' });
        expect(row.status).toBe('skipped');
        expect(row.message).toMatch(/built-in Similharity transport did not answer \/health/);
        expect(row.message).not.toMatch(/install|restart|reinstall|delete/i);
    });
});
