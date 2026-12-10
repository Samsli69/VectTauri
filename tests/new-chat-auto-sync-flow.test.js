/**
 * Auto-sync new chats from start to use, with the real modules (docs/superpowers/specs/2026-12-10-auto-sync-new-chats-design.md):
 * startNewChatAutoSync makes the chat's first collection, locks it in use, turns auto-sync on and reads from message 0;
 * the route every reader and writer asks (collectionInUse) then gives it, with auto-sync on; and discovery and the
 * orphan cleanup keep it while no backend lists it. Only SillyTavern's host modules, the vector API and the workflow's
 * window size are stubbed.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ chatId: 'Harbor Keeper - 2026-12-10', integrity: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa' }));

vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: { collections: {} } },
    getContext: vi.fn(() => ({ name1: 'Wren', name2: 'Harbor Keeper', characterId: '0', chatId: host.chatId, chat: [] })),
}));
vi.mock('../../../../../script.js', () => ({
    characters: [],
    chat_metadata: { get integrity() { return host.integrity; } },
    getCurrentChatId: vi.fn(() => host.chatId),
    getRequestHeaders: vi.fn(() => ({})),
    saveSettingsDebounced: vi.fn(),
    saveMetadata: vi.fn(),
    substituteParams: text => text,
    getCharacterCardFields: vi.fn(() => ({})),
    eventSource: { on: vi.fn(), emit: vi.fn() },
    event_types: {},
}));
vi.mock('../src/features/vector-backend/vector-api.js', () => ({ getSavedHashes: vi.fn(async () => []), queryCollection: vi.fn(), purgeVectorIndex: vi.fn() }));
vi.mock('../src/features/eventbase/eventbase-workflow.js', () => ({ getAutoSyncWindowSize: () => 2 }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), domain: vi.fn(), enabled: () => false },
}));
vi.mock('../../../../utils.js', () => ({
    debounce: fn => fn, download: vi.fn(), getCharaFilename: vi.fn(() => 'Harbor Keeper'), getSanitizedFilename: name => name,
    getStringHash: text => [...String(text)].reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) % 1000003, 7),
    uuidv4: () => 'cccccccc-3333-4333-8333-cccccccccccc', equalsIgnoreCaseAndAccents: (a, b) => String(a).toLowerCase() === String(b).toLowerCase(),
}));
vi.mock('../../../../constants.js', () => ({ debounce_timeout: { quick: 100, short: 200, standard: 300, relaxed: 1000, extended: 5000 } }));
vi.mock('../../../../popup.js', () => ({ POPUP_RESULT: {}, POPUP_TYPE: {}, Popup: class {}, getTopmostModalLayer: vi.fn() }));
vi.mock('../../../../slash-commands/SlashCommandReturnHelper.js', () => ({ slashCommandReturnHelper: {} }));
vi.mock('../../../../openai.js', () => ({ oai_settings: {}, promptManager: null }));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {}, deleteSecret: vi.fn(), readSecretState: vi.fn(), secret_state: {}, writeSecret: vi.fn() }));
vi.mock('../../../../textgen-settings.js', () => ({ textgen_types: {}, textgenerationwebui_settings: {} }));
vi.mock('../../../../tokenizers.js', () => ({ countTokensOpenAIAsync: vi.fn(), getTokenCountAsync: vi.fn() }));
vi.mock('../../../../itemized-prompts.js', () => ({ itemizedPrompts: [] }));
vi.mock('../../../../user.js', () => ({ getCurrentUserHandle: () => 'default-user' }));

const { extension_settings } = await import('../../../../extensions.js');
const { startNewChatAutoSync } = await import('../src/features/eventbase/new-chat-auto-sync.js');
const { collectionInUse } = await import('../src/features/eventbase/eventbase-chat-collections.js');
const { readEventBaseProgress } = await import('../src/features/eventbase/eventbase-store.js');
const { discoverExistingCollections, getCollectionRegistry } = await import('../src/features/collections/collection-loader.js');
const { cleanupOrphanedMeta } = await import('../src/features/collections/collection-metadata.js');
const { resetPluginAvailableCache } = await import('../src/shared/similharity-plugin.js');

const SETTINGS = { vector_backend: 'qdrant', eventbase_auto_sync_new_chats: true };

beforeEach(() => {
    extension_settings.vecttauri = { collections: {}, vecttauri_collection_registry: [] };
    globalThis.toastr = { info: vi.fn(), warning: vi.fn() };
    host.integrity = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
});

describe('a new chat, from its collection made to its use', () => {
    it('makes the chat\'s first collection, which the route then gives in use with auto-sync on, reading from message 0', () => {
        const registryKey = startNewChatAutoSync(SETTINGS);

        expect(registryKey).toMatch(/^qdrant:vf_eventbase_qdrant_.*aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa$/);
        expect(getCollectionRegistry()).toContain(registryKey);
        const inUse = collectionInUse(SETTINGS);
        expect(inUse.collection).toMatchObject({ registryKey, isAutoSyncOn: true });
        expect(readEventBaseProgress(registryKey).autoSyncStartMarker).toBe(0);
        expect(globalThis.toastr.info).toHaveBeenCalledWith('Auto-sync is on for this chat.', 'VectFox');
    });

    it('makes one too for a chat whose file name stands in for its UUID', () => {
        host.integrity = undefined;

        const registryKey = startNewChatAutoSync(SETTINGS);

        expect(registryKey).not.toBeNull();
        expect(collectionInUse(SETTINGS).collection).toMatchObject({ registryKey, isAutoSyncOn: true });
    });

    it('keeps it, in use with auto-sync on, through discovery and the orphan cleanup before its first insert', async () => {
        const registryKey = startNewChatAutoSync(SETTINGS);
        // A full scan through the plugin: Qdrant scanned, another chat's collection listed, the new one not yet.
        resetPluginAvailableCache();
        global.fetch = vi.fn(async url => {
            if (String(url).includes('/health')) return { ok: true, json: async () => ({ status: 'ok', version: 'test' }) };
            if (String(url).includes('/collections')) {
                return { ok: true, json: async () => ({ success: true, qdrantScanned: true, collections: [
                    { id: 'vf_chat_other_1760000000000', backend: 'qdrant', source: 'qdrant', chunkCount: 3, model: '' },
                ] }) };
            }
            throw new Error(`unexpected fetch in test: ${url}`);
        });

        await discoverExistingCollections(SETTINGS);
        cleanupOrphanedMeta(['qdrant:vf_chat_other_1760000000000']);

        expect(getCollectionRegistry()).toContain(registryKey);
        expect(collectionInUse(SETTINGS).collection).toMatchObject({ registryKey, isAutoSyncOn: true });
        delete global.fetch;
    });
});
