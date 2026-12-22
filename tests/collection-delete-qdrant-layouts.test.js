/**
 * Deleting a collection made before "One shared collection" was switched (deleteCollection in src/features/collections/
 * collection-loader.js, purgeVectorIndex in src/features/vector-backend/qdrant.js): its points are where the option put
 * them then, not where it puts new ones now. Deleting it takes them from there too, leaves every other collection, and
 * a purge that is no deletion of the collection stays where the option points.
 *
 * The real loader, vector API, Qdrant backend and built-in Similharity run, over a Qdrant kept in memory.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: { collections: {} } },
    getContext: () => ({ characterId: '0', name1: 'Wren', chatId: 'chat-1' }),
}));
vi.mock('../../../../../script.js', () => ({
    characters: [], getRequestHeaders: () => ({ 'Content-Type': 'application/json' }), saveSettingsDebounced: vi.fn(), getCurrentChatId: () => 'chat-1',
}));
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {}, secret_state: {}, findSecret: async () => null }));
vi.mock('../../../../textgen-settings.js', () => ({}));
vi.mock('../../../../utils.js', () => ({ getStringHash: text => String(text).length }));
vi.mock('../src/sillytavern/user.js', () => ({ getCurrentUserHandle: () => null }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), enabled: () => false },
}));
vi.mock('../src/shared/extension-manifest.js', async original => ({
    ...(await original()), loadExtensionManifest: async () => ({ similharity_minimum_version: '1.0.0' }),
}));

import { extension_settings } from '../../../../extensions.js';
import { deleteCollection, discoverExistingCollections, getCollectionRegistry } from '../src/features/collections/collection-loader.js';
import { purgeVectorIndex, setPurgedCollectionListener } from '../src/features/vector-backend/index.js';
import { resetBackendHealth } from '../src/features/vector-backend/backend-registry.js';
import { builtinFetch } from '../src/features/vector-backend/builtin-similharity.js';
import { checkPluginAvailable, resetPluginAvailableCache } from '../src/shared/similharity-plugin.js';

const SHARED = 'vecttauri_main';
const ID = 'vf_eventbase_qdrant_wren_mira_aaaa';
const OTHER = 'vf_eventbase_qdrant_wren_orrin_bbbb';
const KEY = `qdrant:${ID}`;

/** The Qdrant collections held, each a list of points; `refuses` names the one whose changes fail. */
const qdrant = { collections: {}, refuses: null };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

function answer(url, { method = 'GET', body } = {}) {
    const path = new URL(url).pathname;
    if (path === '/') return json({ version: '1.15.0' });
    if (path === '/collections') return json({ result: { collections: Object.keys(qdrant.collections).map(name => ({ name })) } });
    const [, , name, ...rest] = path.split('/');
    const route = rest.join('/');
    // The built-in's record of changes, which no assertion here reads.
    if (name === 'vecttauri_changes') return json({ result: { points: [], points_count: 0, count: 0, config: { params: { vectors: {} } }, payload_schema: {} } });
    if (qdrant.refuses === name && (method === 'DELETE' || route === 'points/delete')) return json({ status: { error: 'refused' } }, 403);
    const points = qdrant.collections[name];
    if (!route && method === 'DELETE') {
        delete qdrant.collections[name];
        return json({ result: Boolean(points) });
    }
    if (!points) return json({ status: { error: `Not found: Collection \`${name}\` doesn't exist!` } }, 404);
    const tenant = JSON.parse(body ?? '{}').filter?.must?.find(clause => clause.key === 'content_type')?.match.value;
    const matching = tenant ? points.filter(point => point.payload.content_type === tenant) : points;
    switch (route) {
        case 'facet': {
            const tenants = [...new Set(points.map(point => point.payload.content_type))];
            return json({ result: { hits: tenants.map(value => ({ value, count: points.filter(point => point.payload.content_type === value).length })) } });
        }
        case 'points/count': return json({ result: { count: matching.length } });
        case 'points/scroll': return json({ result: { points: matching, next_page_offset: null } });
        case 'points/delete':
            qdrant.collections[name] = points.filter(point => !matching.includes(point));
            return json({ result: {} });
        default: return json({ result: { points_count: points.length, config: { params: { vectors: { size: 3 } } }, payload_schema: {} } });
    }
}

const settingsWith = isShared => ({
    vector_backend: 'qdrant', embedding_provider: 'openrouter', openrouter_model: 'm', qdrant_multitenancy: isShared, qdrant_host: '127.0.0.1', qdrant_port: 9,
});
const pointOf = id => ({ id: 1, payload: { content_type: id, hash: 1, text: 'They met.' } });
const heldIn = name => (qdrant.collections[name] ?? []).map(point => point.payload.content_type);

beforeEach(async () => {
    Object.assign(qdrant, { collections: {}, refuses: null });
    extension_settings.vecttauri = {
        collections: { [KEY]: { lockedToChatIds: ['chat-1'], displayName: 'Mira' } },
        vecttauri_collection_registry: [KEY],
    };
    resetPluginAvailableCache();
    resetBackendHealth();
    vi.stubGlobal('fetch', vi.fn(async (url, init) => (String(url).startsWith('/') ? builtinFetch(String(url), init ?? {}) : answer(String(url), init))));
    await checkPluginAvailable(); // as start-up does
});

describe('deleting a collection made before "One shared collection" was switched', () => {
    it.each([
        ['off, its points in the shared collection', false, () => ({ [SHARED]: [pointOf(ID), pointOf(OTHER)], [OTHER]: [pointOf(OTHER)] })],
        ['on, its points in a collection of its own', true, () => ({ [ID]: [pointOf(ID)], [OTHER]: [pointOf(OTHER)], [SHARED]: [pointOf(OTHER)] })],
        ['off, its points in both', false, () => ({ [ID]: [pointOf(ID)], [OTHER]: [pointOf(OTHER)], [SHARED]: [pointOf(ID), pointOf(OTHER)] })],
    ])('with the option now %s, takes its points and nothing else, and the next scan does not bring it back', async (_, isShared, held) => {
        qdrant.collections = held();
        await discoverExistingCollections(settingsWith(isShared));

        await expect(deleteCollection(ID, settingsWith(isShared), KEY)).resolves.toMatchObject({ success: true });
        expect(qdrant.collections[ID]).toBeUndefined();
        expect(heldIn(SHARED)).toEqual([OTHER]);
        expect(heldIn(OTHER)).toEqual([OTHER]);

        await discoverExistingCollections(settingsWith(isShared));
        expect(getCollectionRegistry()).not.toContain(KEY);
        expect(getCollectionRegistry()).toContain(`qdrant:${OTHER}`);
    });

    it.each([[false, SHARED], [true, ID]])('with the option %s, keeps it with its locks when the place it is in refuses', async (isShared, place) => {
        qdrant.collections = { [place]: [pointOf(ID)] };
        qdrant.refuses = place;
        await expect(deleteCollection(ID, settingsWith(isShared), KEY)).resolves.toMatchObject({ success: false, vectorsDeleted: false });
        expect(getCollectionRegistry()).toContain(KEY);
        expect(extension_settings.vecttauri.collections[KEY]).toMatchObject({ lockedToChatIds: ['chat-1'], displayName: 'Mira' });
    });

    it.each([false, true])('with the option %s, deletes one Qdrant holds nowhere', async (isShared) => {
        await expect(deleteCollection(ID, settingsWith(isShared), KEY)).resolves.toMatchObject({ success: true });
        expect(getCollectionRegistry()).not.toContain(KEY);
    });

    it('deletes nothing and keeps it while the transport\'s version is not known, rather than say it is gone', async () => {
        resetPluginAvailableCache(); // as Diagnostics does while it asks again
        qdrant.collections = { [SHARED]: [pointOf(ID)] };
        await expect(deleteCollection(ID, settingsWith(false), KEY)).resolves.toMatchObject({ success: false });
        expect(heldIn(SHARED)).toEqual([ID]);
        expect(getCollectionRegistry()).toContain(KEY);
    });

    // Under the option, these name a tenant; as a Qdrant collection, each is one that holds other collections' points.
    it.each([
        [SHARED, SHARED],
        ['vf_lorebase_wren', 'vf_lorebase_wren'],
        [`novel:${OTHER}`, OTHER], // from a file made by hand: Similharity reads what follows the colon as the name
    ])('never takes %s for a Qdrant collection of its own', async (id, spared) => {
        qdrant.collections = { [SHARED]: [pointOf(OTHER)], [spared]: [pointOf(OTHER)] };
        await deleteCollection(id, settingsWith(true), `qdrant:${id}`);
        expect(heldIn(spared)).toEqual([OTHER]);
        expect(heldIn(SHARED)).toEqual([OTHER]);
    });

    it.each([[false, SHARED, ID], [true, ID, SHARED]])('with the option %s, empties the place in use last, so a refusal of the other one leaves it whole', async (isShared, other, inUse) => {
        const listener = vi.fn();
        setPurgedCollectionListener(listener);
        qdrant.collections = { [ID]: [pointOf(ID)], [SHARED]: [pointOf(ID)] };
        qdrant.refuses = other;
        await expect(deleteCollection(ID, settingsWith(isShared), KEY)).resolves.toMatchObject({ success: false });
        expect(heldIn(inUse)).toEqual([ID]);
        expect(listener).not.toHaveBeenCalled();

        qdrant.refuses = null;
        await expect(deleteCollection(ID, settingsWith(isShared), KEY)).resolves.toMatchObject({ success: true });
        expect([...heldIn(ID), ...heldIn(SHARED)]).toEqual([]);
        expect(listener).toHaveBeenCalledExactlyOnceWith(ID);
        setPurgedCollectionListener(null);
    });

    // Start over, an import's overwrite and a fork's clean-up empty the collection they write, and restore or refill it.
    it.each([false, true])('leaves the other place alone on a purge that is no deletion, the option %s', async (isShared) => {
        qdrant.collections = { [ID]: [pointOf(ID)], [SHARED]: [pointOf(ID)] };
        await expect(purgeVectorIndex(ID, settingsWith(isShared))).resolves.toBe(true);
        expect(heldIn(ID)).toEqual(isShared ? [ID] : []);
        expect(heldIn(SHARED)).toEqual(isShared ? [] : [ID]);
    });
});
