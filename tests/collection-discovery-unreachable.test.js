/**
 * Task 14 (item 0.5 / M8) — discovery must never prune a Standard collection on a transient 5xx.
 *
 * The old chain: StandardBackend.getSavedHashes swallowed a 500 as `[]` ("likely collection
 * doesn't exist") → probeCollection read `[]` as {exists:false, unreachable:false} → fallback
 * discovery unregistered the entry → cleanupOrphanedMeta purged its metadata and chat locks.
 * A later healthy probe could not bring the locks back.
 *
 * The contract pinned here, through the REAL backend and the REAL loader (only the HTTP
 * transport and the SillyTavern host are fake):
 *   - 5xx / network on the hashes route ⇒ unreachable: the entry, its metadata and its locks
 *     are all kept (probe reports unreachable, discovery keeps the registry entry).
 *   - 404 on the hashes route ⇒ absent: pruning behaves exactly as before.
 *   - a partial outage (one collection 500, the others healthy) prunes nothing it could not
 *     verify and treats the healthy collections normally.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: { collections: {} } },
    getContext: vi.fn(() => ({ characterId: '0', name1: 'TestPersona', chatId: 'chat-1' })),
}));
vi.mock('../../../../../script.js', () => ({
    characters: [],
    getRequestHeaders: vi.fn(() => ({})),
    saveSettingsDebounced: vi.fn(),
    getCurrentChatId: vi.fn(() => 'chat-1'),
}));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), enabled: () => false },
}));
// SillyTavern modules the feature barrels reach; nothing this test runs uses them.
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../../../../textgen-settings.js', () => ({}));
vi.mock('../../../../utils.js', () => ({
    getStringHash: vi.fn(text => [...String(text)].reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) % 1000000007, 7)),
}));

import { extension_settings } from '../../../../extensions.js';
import { StandardBackend } from '../src/features/vector-backend/standard.js';
import { discoverExistingCollections, getCollectionRegistry, loadAllCollections } from '../src/features/collections/collection-loader.js';
import { cleanupOrphanedMeta } from '../src/features/collections/collection-metadata.js';
import { resetPluginAvailableCache } from '../src/shared/similharity-plugin.js';

const SETTINGS = { vector_backend: 'standard', embedding_provider: 'transformers' };
const KEY_500 = 'standard:transformers:vf_chat_testpersona_outage_1700000000000';
const KEY_404 = 'standard:transformers:vf_chat_testpersona_deleted_1700000000001';
const KEY_OK = 'standard:transformers:vf_chat_testpersona_healthy_1700000000002';

function jsonResponse(status, body) {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** Per-collectionId route for the native hashes endpoint; unlisted collections answer 500. */
let nativeHashesRoute = () => jsonResponse(500, { error: 'boom' });

function installFetch() {
    globalThis.fetch = vi.fn(async (url, opts) => {
        const u = String(url);
        // No plugin in this install: discovery must take the fallback path.
        if (u.includes('/health') || u.includes('/version')) throw new Error('plugin not installed');
        if (u.includes('/api/vector/list')) {
            const body = JSON.parse(opts?.body || '{}');
            return nativeHashesRoute(body.collectionId);
        }
        throw new Error(`unexpected fetch in test: ${u}`);
    });
}

function seedRegistry(...keys) {
    extension_settings.vecttauri.vecttauri_collection_registry = [...keys];
    extension_settings.vecttauri.collections = Object.fromEntries(keys.map(key => [key, {
        name: key, lockedToChatIds: ['chat-1'], lockedToCharacterIds: ['2'],
    }]));
    extension_settings.vecttauri.chat_lock_index = { 'chat-1': [...keys] };
}

/** The Database Browser refresh chain: discover + list, then orphan cleanup over what was listed. */
async function refreshAndClean() {
    const all = await loadAllCollections(SETTINGS, true);
    const cleanupResult = cleanupOrphanedMeta(all.map(c => c.registryKey || c.id));
    return { all, cleanupResult };
}

beforeEach(() => {
    vi.clearAllMocks();
    resetPluginAvailableCache();
    extension_settings.vecttauri = { collections: {}, vecttauri_collection_registry: [], chat_lock_index: {} };
    nativeHashesRoute = () => jsonResponse(500, { error: 'boom' });
    installFetch();
});

// ---------------------------------------------------------------------------
// StandardBackend.getSavedHashes status classification (both branches)
// ---------------------------------------------------------------------------
describe('StandardBackend.getSavedHashes: 5xx is unreachable, 404 is absent', () => {
    it('native branch: a 500 rejects instead of being read as an empty collection', async () => {
        const backend = new StandardBackend();
        nativeHashesRoute = () => jsonResponse(500, { error: 'transient boom' });

        await expect(backend.getSavedHashes('col', SETTINGS)).rejects.toThrow('Failed to get saved hashes: 500');
    });

    it('native branch: a 503 rejects the same way', async () => {
        const backend = new StandardBackend();
        nativeHashesRoute = () => jsonResponse(503, { error: 'unavailable' });

        await expect(backend.getSavedHashes('col', SETTINGS)).rejects.toThrow('Failed to get saved hashes: 503');
    });

    it('native branch: a 404 is an absent collection (empty list)', async () => {
        const backend = new StandardBackend();
        nativeHashesRoute = () => jsonResponse(404, { error: 'no such collection' });

        await expect(backend.getSavedHashes('col', SETTINGS)).resolves.toEqual([]);
    });

    it('native branch: a 200 still returns the hashes, and other statuses still throw', async () => {
        const backend = new StandardBackend();
        nativeHashesRoute = () => jsonResponse(200, [11, 22]);
        await expect(backend.getSavedHashes('col', SETTINGS)).resolves.toEqual([11, 22]);

        nativeHashesRoute = () => jsonResponse(403, { error: 'forbidden' });
        await expect(backend.getSavedHashes('col', SETTINGS)).rejects.toThrow('Failed to get saved hashes: 403');
    });

    it('plugin branch: a 500 rejects instead of being read as an empty collection', async () => {
        const backend = new StandardBackend();
        backend.pluginAvailable = true;
        globalThis.fetch = vi.fn(async () => jsonResponse(500, { error: 'plugin boom' }));

        await expect(backend.getSavedHashes('col', SETTINGS)).rejects.toThrow('Failed to get saved hashes: 500');
    });

    it('plugin branch: a 404 stays an absent collection (empty list)', async () => {
        const backend = new StandardBackend();
        backend.pluginAvailable = true;
        globalThis.fetch = vi.fn(async () => jsonResponse(404, { error: 'no such collection' }));

        await expect(backend.getSavedHashes('col', SETTINGS)).resolves.toEqual([]);
    });

    it('plugin branch: a 200 still returns the item hashes', async () => {
        const backend = new StandardBackend();
        backend.pluginAvailable = true;
        globalThis.fetch = vi.fn(async () => jsonResponse(200, { items: [{ hash: 7 }, { hash: 8 }] }));

        await expect(backend.getSavedHashes('col', SETTINGS)).resolves.toEqual([7, 8]);
    });
});

// ---------------------------------------------------------------------------
// Fallback discovery (real loader, real backend, fake transport)
// ---------------------------------------------------------------------------
describe('discoverViaFallback: a transient 5xx never prunes', () => {
    it('(a) a collection whose probe gets a 500 stays registered, with metadata and locks intact', async () => {
        seedRegistry(KEY_500);
        nativeHashesRoute = () => jsonResponse(500, { error: 'transient boom' });

        const { cleanupResult } = await refreshAndClean();

        expect(getCollectionRegistry()).toContain(KEY_500);
        expect(extension_settings.vecttauri.collections[KEY_500]).toMatchObject({ lockedToChatIds: ['chat-1'] });
        expect(extension_settings.vecttauri.chat_lock_index).toEqual({ 'chat-1': [KEY_500] });
        expect(cleanupResult.removed).toBe(0);
    });

    it('(b) a collection whose probe gets a 404 is pruned exactly as before (registry, metadata, locks)', async () => {
        seedRegistry(KEY_404, KEY_OK);
        nativeHashesRoute = (collectionId) => String(collectionId).includes('deleted')
            ? jsonResponse(404, { error: 'no such collection' })
            : jsonResponse(200, [111, 222]);

        const { all, cleanupResult } = await refreshAndClean();

        expect(getCollectionRegistry()).not.toContain(KEY_404);
        expect(getCollectionRegistry()).toContain(KEY_OK);
        expect(all.map(c => c.registryKey)).toContain(KEY_OK);
        expect(extension_settings.vecttauri.collections[KEY_404]).toBeUndefined();
        expect(extension_settings.vecttauri.chat_lock_index).toEqual({ 'chat-1': [KEY_OK] });
        expect(cleanupResult.orphanedIds).toEqual([KEY_404]);
    });

    it('(c) partial outage: the 500 collection is kept untouched while the healthy one is treated normally', async () => {
        seedRegistry(KEY_500, KEY_OK);
        nativeHashesRoute = (collectionId) => String(collectionId).includes('outage')
            ? jsonResponse(500, { error: 'transient boom' })
            : jsonResponse(200, [111, 222]);

        const { all, cleanupResult } = await refreshAndClean();

        // Kept: registered, metadata and chat lock intact, nothing cleaned up.
        expect(getCollectionRegistry()).toContain(KEY_500);
        expect(extension_settings.vecttauri.collections[KEY_500]).toMatchObject({ lockedToChatIds: ['chat-1'] });
        expect(cleanupResult.removed).toBe(0);
        // Normal: the healthy collection is listed with its real count.
        expect(all.find(c => c.registryKey === KEY_OK)?.chunkCount).toBe(2);
        expect(extension_settings.vecttauri.chat_lock_index['chat-1']).toEqual(expect.arrayContaining([KEY_500, KEY_OK]));
    });

    it('(c2) discovery alone keeps the 500 entry but does not list it as verified', async () => {
        seedRegistry(KEY_500, KEY_OK);
        nativeHashesRoute = (collectionId) => String(collectionId).includes('outage')
            ? jsonResponse(500, { error: 'transient boom' })
            : jsonResponse(200, [111, 222]);

        const discovered = await discoverExistingCollections(SETTINGS);

        expect(getCollectionRegistry()).toContain(KEY_500);
        expect(discovered).toContain(KEY_OK);
        expect(discovered).not.toContain(KEY_500);
    });
});
