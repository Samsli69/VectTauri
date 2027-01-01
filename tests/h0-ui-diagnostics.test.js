/**
 * @vitest-environment jsdom
 *
 * Regression checks for the H0 UI, Diagnostics, Database Browser, and typo fixes:
 * - P1-1: clearKeyBox deletes QDRANT_KEY_BOX via built-in credentials + writeSecret(slot, '') when secret_state hides it.
 * - P1-6: the StoryArc links row counts links that point anywhere in the collection, across the whole collection.
 * - P2-3: diagnostics-dialog uses qdrant_use_cloud / qdrant_url / qdrant_host / qdrant_port; connection-rows handles
 *   Standard + host-managed providers (e.g. transformers) without "Install Similharity"; plugin-era strings and
 *   "Simiharit" typos are absent across src/.
 */
/* global document -- runs under jsdom */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import $ from 'jquery';
import { jsFilesUnder, relativePath } from './code-scan.mjs';
import { LIST_PAGE_SIZE } from '../src/features/database-browser/chunk-visualizer-core.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');

const host = vi.hoisted(() => ({
    extensionSettings: { vecttauri: {} },
    secretState: {},
    canKeepBuiltinKeys: true,
    builtinKeys: new Map(),
    writeSecret: vi.fn(),
    readSecretState: vi.fn(),
    deleteSecret: vi.fn(),
    confirmPopup: vi.fn(),
    dialogs: [],
    browserCollections: [],
    browserEvents: [],
    backend: null,
    isBackendAvailable: true,
    runnerResult: null,
}));

vi.mock('../src/sillytavern/settings.js', () => ({
    extension_settings: host.extensionSettings,
    saveSettingsDebounced: vi.fn(),
}));
vi.mock('../src/sillytavern/secrets.js', () => ({
    SECRET_KEYS: { OPENROUTER: 'api_key_openrouter', CUSTOM: 'api_key_custom', VLLM: 'api_key_vllm' },
    secret_state: host.secretState,
    writeSecret: host.writeSecret,
    readSecretState: host.readSecretState,
    deleteSecret: host.deleteSecret,
}));
vi.mock('../src/sillytavern/popup.js', () => ({
    confirmPopup: host.confirmPopup,
    openPanelPopup: vi.fn((root) => {
        document.body.append(root);
        return new Promise((resolve) => { host.dialogs.push({ root, resolve }); });
    }),
}));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { warn: vi.fn(), error: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn() },
}));
vi.mock('../src/sillytavern/chat.js', () => ({
    getCurrentChatId: () => 'chat-h0',
    getContext: () => ({ name1: 'Rook' }),
    chat_metadata: {},
}));
vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../src/sillytavern/connection-profiles.js', () => ({
    isConnectionManagerAvailable: () => false,
    listConnectionProfileChoices: () => [],
    onConnectionProfilesChanged: () => () => {},
}));
vi.mock('../src/shared/similharity-plugin.js', () => ({
    checkPluginAvailable: async () => true,
}));
vi.mock('../src/shared/pick-files.js', () => ({ pickFiles: vi.fn() }));
vi.mock('../src/features/vector-backend/index.js', () => ({
    clearCollectionMetadataCache: vi.fn(),
    KEY_SLOTS: { jev: 'vecttauri_jev_key' },
    canKeepBuiltinKeys: () => host.canKeepBuiltinKeys,
    hasBuiltinKey: vi.fn(async (slot) => host.builtinKeys.has(slot)),
    rememberBuiltinKey: vi.fn(async (slot, value) => { host.builtinKeys.set(slot, value); }),
    forgetBuiltinKey: vi.fn(async (slot) => { host.builtinKeys.delete(slot); }),
    getBackend: vi.fn(async () => host.backend),
    isBackendAvailable: vi.fn(async () => host.isBackendAvailable),
    getBackendMetrics: () => ({ uptimeFormatted: '0s', totalQueries: 0, totalInserts: 0, totalErrors: 0, activeBackends: [], backends: [] }),
    probeBackendHealth: vi.fn(async () => {}),
    qdrantTarget: (collectionId) => ({ collectionId, filters: {} }),
    queryMultipleCollections: vi.fn(),
    listChunks: vi.fn(async (_collectionId, _settings, options = {}) => {
        const offset = options.offset ?? 0;
        const limit = options.limit ?? host.browserEvents.length;
        return { items: host.browserEvents.slice(offset, offset + limit), total: host.browserEvents.length, offset, limit };
    }),
}));
vi.mock('../src/features/embedding/index.js', async () => {
    const core = await vi.importActual('../src/features/embedding/embedding-profile-core.js');
    return {
        embeddingProfileKind: core.embeddingProfileKind,
        resolveEmbeddingProfile: () => null,
        getModelField: (provider) => (['openrouter', 'ollama'].includes(provider) ? `${provider}_model` : null),
        getModelFromSettings: (settings) => settings[`${settings.embedding_provider}_model`] ?? '',
        getProviderConfig: () => null,
        resolveProviderApiUrl: () => '',
        searchPieces: (text) => [text],
    };
});
vi.mock('../src/features/collections/index.js', () => ({
    loadAllCollections: async () => host.browserCollections.map((c) => ({ ...c })),
    clearCollectionRegistry: vi.fn(),
    deleteCollection: vi.fn(),
    sanitizeHandleId: (name) => String(name ?? '').toLowerCase(),
    getCollectionListing: () => [],
    cleanupOrphanedMeta: () => ({ removed: 0 }),
    setCollectionEnabled: vi.fn(),
    getCollectionLockCount: () => 0,
    getCollectionCharacterLockCount: () => 0,
    exportCollection: vi.fn(),
    exportFileKind: vi.fn(),
    importCollection: vi.fn(),
    describeImportOverCollection: vi.fn(),
    downloadExport: vi.fn(),
    readImportFile: vi.fn(),
    readImportTarget: vi.fn(),
    storyArcListsLine: vi.fn(),
    validateImportData: vi.fn(),
    getExportInfo: vi.fn(),
    MAX_IMPORT_FILE_BYTES: 400 * 1024 * 1024,
    embedDataInPNG: vi.fn(),
    extractDataFromPNG: vi.fn(),
    downloadPNG: vi.fn(),
    readPNGFile: vi.fn(),
    convertToPNG: vi.fn(),
}));
vi.mock('../src/features/eventbase/index.js', async () => {
    const core = await import('../src/features/eventbase/story-arc-links-core.js');
    return {
        STORY_LINKS_FILE_TYPE: 'vectfox-story-links',
        describeStoryLinkCoverage: core.describeStoryLinkCoverage,
        readCollectionLinkCoverage: vi.fn(),
        buildCollectionLinksFile: vi.fn(),
        compactCollection: vi.fn(),
        deleteStoryLinks: vi.fn(),
        describeCompaction: vi.fn(),
        describeStoryLinksImport: vi.fn(),
        planCollectionCompaction: vi.fn(),
        planStoryLinksDelete: vi.fn(),
        planStoryLinksImport: vi.fn(),
        writeImportedStoryLinks: vi.fn(),
        testAgentModeConnection: vi.fn(async () => ({ content: 'OK', cutReason: null })),
        testEventBaseConnection: vi.fn(async () => ({ content: 'OK', cutReason: null })),
        testStoryArcConnection: vi.fn(async () => ({ content: 'OK', cutReason: null })),
    };
});
vi.mock('../src/features/lorebase/index.js', async () => {
    const { FAST_AND_CHEAP, isJevAccuracy, loreBaseAccuracyOf } = await vi.importActual('../src/features/lorebase/lorebase-reply-core.js');
    return {
        KEYS: 'keys',
        VECTORS: 'vectors',
        LOREBASE_KEYS_FILE_TYPE: 'vectfox-lorebase-keys',
        LOREBASE_LOREBOOK_FILE_TYPE: 'vectfox-lorebase-lorebook',
        LOREBASE_VECTORS_FILE_TYPE: 'vectfox-lorebase-vectors',
        currentEmbeddingModel: () => ({}),
        deleteStoredRow: vi.fn(),
        describeDelete: vi.fn(),
        describeExport: vi.fn(),
        describeImport: vi.fn(),
        describeImported: vi.fn(),
        describeLorebookExport: vi.fn(),
        describeLorebookImport: vi.fn(),
        describeLorebookImported: vi.fn(),
        exportLoreBook: vi.fn(),
        planLoreBookImport: vi.fn(),
        writeLoreBookImport: vi.fn(),
        describeRemovedLoreBook: vi.fn(),
        editLoreBookEntry: vi.fn(),
        exportStored: vi.fn(),
        loreBaseImportRow: vi.fn(),
        loreBaseStorageRows: async () => [],
        modelWords: vi.fn(),
        nothingToImportText: vi.fn(),
        openLoreBaseSelection: vi.fn(),
        planImport: vi.fn(),
        removeLoreBookAfterConfirm: vi.fn(),
        tenantChunkSource: vi.fn(),
        writeImport: vi.fn(),
        FAST_AND_CHEAP,
        isJevAccuracy,
        loreBaseAccuracyOf,
        testLoreBaseConnection: vi.fn(async () => ({ content: 'OK', cutReason: null })),
        testJevConnection: vi.fn(async () => ({ content: 'OK', cutReason: null })),
        JEV_PROFILE_SETTING: 'lorebase_jev_connection_profile_id',
        resolveJevConnection: () => ({ ok: true, fields: {} }),
    };
});
vi.mock('../src/features/llm-provider/index.js', () => ({
    describeChatConnectionProfile: () => ({ problem: '', name: '', api: '', model: '', storesKey: false }),
    resolveInheritedConnection: ({ provider }) => ({ provider }),
}));
vi.mock('../src/features/database-browser/chunk-visualizer.js', () => ({ openChunkVisualizer: vi.fn() }));
vi.mock('../src/features/database-browser/size-inspector.js', () => ({ bindSizeInspector: vi.fn() }));
vi.mock('../src/features/database-browser/collection-dialogs.js', () => ({
    editCollectionSettings: vi.fn(),
    renameCollection: vi.fn(),
    switchCollectionModel: vi.fn(),
}));
vi.mock('../src/features/diagnostics/diagnostics-runner.js', () => ({
    runDiagnostics: vi.fn(async () => host.runnerResult),
}));
vi.mock('../src/features/diagnostics/query-tester.js', () => ({ runQueryTest: vi.fn(async () => ({})) }));

const { clearKeyBox, QDRANT_KEY_BOX } = await import('../src/features/settings-panel/api-key-boxes.js');
const { forgetBuiltinKey, hasBuiltinKey, isBackendAvailable } = await import('../src/features/vector-backend/index.js');
const { initializeDatabaseBrowser, openDatabaseBrowser } = await import('../src/features/database-browser/database-browser.js');
const { openDiagnostics } = await import('../src/features/diagnostics/diagnostics-dialog.js');
const { versionPillsMarkup } = await import('../src/features/diagnostics/diagnostics-dialog-markup.js');
const { diagnosticsReportText } = await import('../src/features/diagnostics/diagnostics-dialog-core.js');
const { corePageMarkup } = await import('../src/features/settings-panel/core-page-markup.js');
const { agentModePageMarkup } = await import('../src/features/settings-panel/agentmode-page-markup.js');
const { storyArcPageMarkup } = await import('../src/features/eventbase/story-arc-page-markup.js');
const { worldInfoPageMarkup } = await import('../src/features/settings-panel/worldinfo-page-markup.js');
const { wireConnectionRows } = await import('../src/features/settings-panel/connection-rows.js');

const toastr = { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function closeDialogs() {
    for (const dialog of host.dialogs.splice(0)) {
        dialog.root.remove();
        dialog.resolve();
    }
    await settle();
}

beforeEach(async () => {
    await closeDialogs();
    vi.clearAllMocks();
    vi.stubGlobal('$', $);
    vi.stubGlobal('toastr', toastr);
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => {}) } });
    $(document).off();
    document.body.innerHTML = '';
    for (const key of Object.keys(host.secretState)) delete host.secretState[key];
    host.canKeepBuiltinKeys = true;
    host.builtinKeys = new Map();
    host.writeSecret.mockResolvedValue('saved-id');
    host.confirmPopup.mockResolvedValue(true);
    host.isBackendAvailable = true;
    host.backend = { embedQuery: vi.fn(async () => null), healthCheck: vi.fn(async () => true) };
    host.runnerResult = {
        version: { extension: '4.0.0', plugin: '3.4.13' },
        timestamp: '2026-12-04T12:00:00.000Z',
        categories: {
            infrastructure: [{ name: 'Built-in Transport', status: 'pass', message: 'Connected' }],
            configuration: [],
            visualizer: [],
            production: [],
        },
    };
});

afterEach(async () => {
    await closeDialogs();
});

describe('P1-1: clearKeyBox on QDRANT_KEY_BOX', () => {
    it('deletes the built-in Qdrant Cloud key, clears the slot with writeSecret, and updates the box via changedEvent', async () => {
        host.builtinKeys.set('api_key_qdrant', 'qd-secret-key');
        document.body.innerHTML = '<input type="password" id="VectFox_qdrant_api_key" placeholder="Key saved">';
        $(document).on(QDRANT_KEY_BOX.changedEvent, () => {
            $('#VectFox_qdrant_api_key').attr('placeholder', 'Your Qdrant Cloud API key');
        });

        const outcome = await clearKeyBox(QDRANT_KEY_BOX);

        expect(outcome).toBe('deleted');
        expect(host.confirmPopup).toHaveBeenCalledTimes(1);
        expect(forgetBuiltinKey).toHaveBeenCalledWith('api_key_qdrant');
        expect(host.writeSecret).toHaveBeenCalledWith('api_key_qdrant', '');
        expect(host.readSecretState).not.toHaveBeenCalled();
        expect(await hasBuiltinKey('api_key_qdrant')).toBe(false);
        expect($('#VectFox_qdrant_api_key').attr('placeholder')).toBe('Your Qdrant Cloud API key');
    });

    it('reports notDeleted when writeSecret refuses to clear the Qdrant slot', async () => {
        host.builtinKeys.set('api_key_qdrant', 'qd-secret-key');
        host.writeSecret.mockResolvedValue(null);

        const outcome = await clearKeyBox(QDRANT_KEY_BOX);

        expect(outcome).toBe('notDeleted');
        expect(toastr.error).toHaveBeenCalled();
    });
});

describe('P1-6: the StoryArc links row with links that point far away', () => {
    it('counts every event of the collection, links to distant events included', async () => {
        const collection = {
            id: 'vf_eventbase_qdrant_rook_h0',
            registryKey: 'qdrant:vf_eventbase_qdrant_rook_h0',
            name: 'H0 Story',
            type: 'chat',
            backend: 'qdrant',
            chunkCount: LIST_PAGE_SIZE * 2,
            enabled: true,
            scope: 'chat',
        };
        host.browserCollections = [collection];
        host.browserEvents = Array.from({ length: LIST_PAGE_SIZE * 2 }, (_, index) => ({
            hash: index + 1,
            text: `event ${index}`,
            metadata: {
                eventbase: true,
                event_id: `event-${index}`,
                source_window_start: index,
                // Every page-1 event links exclusively to event-99 on page 2.
                story_links: index < LIST_PAGE_SIZE ? [{ event_id: `event-${LIST_PAGE_SIZE * 2 - 1}`, type: 'foreshadow' }] : [],
            },
        }));

        initializeDatabaseBrowser({ vector_backend: 'qdrant', story_arc_mode_enabled: true, superadmin: true });
        void openDatabaseBrowser();

        await vi.waitFor(() => {
            const row = document.querySelector(`[data-story-links-row="${collection.registryKey}"]`);
            expect(row?.textContent).toContain('100 of 100 events decided, 50 with links');
        });
    });
});

describe('P2-3: diagnostics-dialog Qdrant keys', () => {
    it('prints qdrant_use_cloud and qdrant_url for cloud mode, and qdrant_host:qdrant_port for local mode', async () => {
        host.extensionSettings.vecttauri = {
            vector_backend: 'qdrant',
            qdrant_use_cloud: true,
            qdrant_url: 'https://cluster.cloud.qdrant.io:6333',
            qdrant_host: '127.0.0.1',
            qdrant_port: 6333,
            embedding_provider: 'openrouter',
            openrouter_model: 'baai/bge-m3',
            query: 2,
            eventbase_score_threshold: 0.3,
        };
        void openDiagnostics('checks');
        document.querySelector('[data-diag-action="run"]').click();
        await vi.waitFor(() => expect(document.querySelector('[data-diag-action="copy"]').disabled).toBe(false));
        document.querySelector('[data-diag-action="copy"]').click();
        await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1));

        const cloudReport = navigator.clipboard.writeText.mock.calls[0][0];
        expect(cloudReport).toMatch(/Backend:\s+qdrant \(cloud\)/);
        expect(cloudReport).toMatch(/Qdrant URL:\s+https:\/\/cluster\.cloud\.qdrant\.io:6333/);

        host.extensionSettings.vecttauri = {
            ...host.extensionSettings.vecttauri,
            qdrant_use_cloud: false,
            qdrant_host: '10.0.0.8',
            qdrant_port: 6334,
        };
        document.querySelector('[data-diag-action="copy"]').click();
        await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(2));

        const localReport = navigator.clipboard.writeText.mock.calls[1][0];
        expect(localReport).toMatch(/Backend:\s+qdrant \(local\)/);
        expect(localReport).toMatch(/Qdrant URL:\s+10\.0\.0\.8:6334/);
    });
});

describe('P2-3: connection-rows Embedding Test connection on Standard + transformers', () => {
    function mountPanel(settings) {
        document.body.innerHTML = `<div id="VectFox_settings">${corePageMarkup({
            languageModes: [{ value: 'intl', label: 'Default' }],
            retrievalTimeout: { minMs: 5000, maxMs: 120000, defaultMs: 30000 },
        })}${agentModePageMarkup()}${storyArcPageMarkup()}${worldInfoPageMarkup()}</div>`;
        host.extensionSettings.vecttauri = settings;
        wireConnectionRows(settings, { onEmbeddingProviderChange: vi.fn() });
    }

    it('checks Standard backend availability and reports host-managed TauriTavern embedding when embedQuery returns null', async () => {
        mountPanel({
            vector_backend: 'standard',
            embedding_provider: 'transformers',
            chat_provider: 'openrouter',
            story_arc_link_provider: 'openrouter',
            lorebase_provider: 'openrouter',
        });
        document.getElementById('VectFox_embedding_test_connection').click();
        await settle();

        expect(isBackendAvailable).toHaveBeenCalledWith('standard', expect.objectContaining({ embedding_provider: 'transformers' }));
        expect(host.backend.healthCheck).toHaveBeenCalled();
        expect(toastr.success).toHaveBeenCalledWith(
            expect.stringMatching(/TauriTavern/),
            'Embedding: the connection works',
            expect.any(Object),
        );
        expect(toastr.error).not.toHaveBeenCalled();
    });

    it('reports an error without asking to install Similharity when Standard health check fails', async () => {
        host.backend = { embedQuery: vi.fn(async () => null), healthCheck: vi.fn(async () => false) };
        mountPanel({
            vector_backend: 'standard',
            embedding_provider: 'transformers',
            chat_provider: 'openrouter',
            story_arc_link_provider: 'openrouter',
            lorebase_provider: 'openrouter',
        });
        document.getElementById('VectFox_embedding_test_connection').click();
        await settle();

        expect(toastr.error).toHaveBeenCalled();
        expect(toastr.error.mock.calls[0][0]).not.toMatch(/Install Similharity/i);
    });
});

describe('P2-3: absence of Simiharit typos and plugin-install strings', () => {
    it('has zero occurrences of "Simiharit" or "Install Similharity" in src/', () => {
        const hits = [];
        for (const file of jsFilesUnder(SRC)) {
            const rel = relativePath(ROOT, file);
            if (rel.startsWith('src/vendor/')) continue;
            const text = readFileSync(file, 'utf8');
            if (/Simiharit\b/.test(text)) hits.push(`${rel}: Simiharit`);
            if (/Install Similharity/.test(text)) hits.push(`${rel}: Install Similharity`);
        }
        expect(hits).toEqual([]);
    });

    it('does not render "Not installed" in diagnostics pills or report text when transport is unavailable', () => {
        const pills = versionPillsMarkup({ extension: '4.0.0', plugin: 'Built-in transport unavailable' });
        expect(pills).not.toContain('Not installed');
        expect(pills).toContain('Similharity unavailable');

        const report = diagnosticsReportText({
            results: { version: { extension: '4.0.0', plugin: '' }, checks: [], categories: {} },
            filter: 'all',
            settingLines: [['Backend', 'standard']],
            generatedAt: 'now',
        });
        expect(report).not.toContain('Not installed');
        expect(report).toContain('Similharity transport: Unavailable');
    });
});
