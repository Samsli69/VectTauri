/**
 * @vitest-environment jsdom
 *
 * The Database Browser's Size page (src/features/database-browser/size-inspector.js) reads each collection under the
 * source and model it was embedded with, since the Standard backend keeps one index per model, and says how much of a
 * collection longer than its read it covers. The page's real markup and the inspector run; the collections and the
 * listing are stubbed.
 */
/* global document -- this file runs under the jsdom environment */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import $ from 'jquery';

const host = vi.hoisted(() => ({ collections: [], listChunks: null, listing: [] }));

vi.mock('../src/sillytavern/settings.js', () => ({
    extension_settings: { vecttauri: { vector_backend: 'qdrant', embedding_provider: 'ollama', embedding_ollama_model: 'model-set-now' } },
}));
vi.mock('../src/sillytavern/chat.js', () => ({ getContext: () => ({}), getCurrentChatId: () => null, chat_metadata: {} }));
vi.mock('../src/sillytavern/log.js', () => ({ log: new Proxy({}, { get: () => () => {} }) }));
vi.mock('../src/features/collections/index.js', () => ({
    loadAllCollections: async () => host.collections,
    getCollectionListing: () => host.listing,
}));
vi.mock('../src/features/vector-backend/index.js', () => ({
    listChunks: (...args) => host.listChunks(...args),
}));

const { bindSizeInspector } = await import('../src/features/database-browser/size-inspector.js');
const { databaseBrowserMarkup } = await import('../src/features/database-browser/database-browser-markup.js');
const { extension_settings } = await import('../src/sillytavern/settings.js');

async function scan() {
    $('#vectfox_size_scan_btn').trigger('click');
    await vi.waitFor(() => expect($('#vectfox_size_status').text()).toMatch(/Done|failed/));
}

describe('the Size page', () => {
    beforeEach(() => {
        vi.stubGlobal('$', $);
        document.body.innerHTML = databaseBrowserMarkup();
        bindSizeInspector(document.body.firstElementChild);
        delete extension_settings.vecttauri.superadmin;
        host.listing = [];
        host.listChunks = vi.fn(async () => ({ items: [{ hash: 1, metadata: { text: 'an entry' } }], total: 1 }));
    });

    afterEach(() => {
        $(document.body).off();
        $(document.body.firstElementChild).off();
        vi.unstubAllGlobals();
    });

    it('reads each collection on its own backend, source and model, not the embedding model set now', async () => {
        host.collections = [
            { id: 'vf_chat_a', registryKey: 'standard:vf_chat_a', backend: 'standard', source: 'openrouter', model: 'old/model' },
            { id: 'vf_chat_b', registryKey: 'qdrant:vf_chat_b', backend: 'qdrant', source: 'ollama', model: '' },
        ];
        await scan();
        const [first, second] = host.listChunks.mock.calls;
        expect(first[0]).toBe('vf_chat_a');
        expect(first[1].vector_backend).toBe('standard');
        expect(first[2]).toMatchObject({ source: 'openrouter', model: 'old/model' });
        expect(second[1].vector_backend).toBe('qdrant');
        expect(second[2]).toMatchObject({ source: 'ollama', model: '' });
    });

    it('says how many entries a collection longer than the read holds', async () => {
        host.collections = [{ id: 'vf_chat_a', registryKey: 'qdrant:vf_chat_a', backend: 'qdrant', source: 'ollama', model: 'm' }];
        host.listChunks = vi.fn(async () => ({ items: [{ hash: 1, metadata: { text: 'an entry' } }], total: 70000 }));
        await scan();
        expect($('#vectfox_size_summary_list').text()).toContain('1 of its 70000 entries read');
        $('[data-size-action="show"]').trigger('click');
        expect($('#vectfox_size_detail_title').text()).toBe('vf_chat_a: the largest of the first 1 of its 70000 entries');
    });

    it('lists and reads only the collections the current persona owns, hiding another account\'s ID and entries', async () => {
        const OWN_ID = 'vf_eventbase_qdrant_wren_keeper_harbor_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
        const OTHER_ID = 'vf_eventbase_qdrant_orrin_harbor_bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
        host.collections = [
            { id: OWN_ID, registryKey: `qdrant:${OWN_ID}`, backend: 'qdrant', source: 'ollama', model: '' },
            { id: OTHER_ID, registryKey: `qdrant:${OTHER_ID}`, backend: 'qdrant', source: 'ollama', model: '' },
        ];
        host.listing = [
            { registryKey: `qdrant:${OWN_ID}`, collectionId: OWN_ID, backend: 'qdrant', isOwn: true },
            { registryKey: `qdrant:${OTHER_ID}`, collectionId: OTHER_ID, backend: 'qdrant', isOwn: false },
        ];

        await scan();

        expect(host.listChunks).toHaveBeenCalledTimes(1);
        expect(host.listChunks.mock.calls[0][0]).toBe(OWN_ID);
        expect($('#vectfox_size_summary_list').text()).toContain(OWN_ID);
        expect($('#vectfox_size_summary_list').text()).not.toContain(OTHER_ID);
    });

    it('reads nothing when the only collections found belong to another persona', async () => {
        const OTHER_ID = 'vf_eventbase_qdrant_orrin_harbor_bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
        host.collections = [{ id: OTHER_ID, registryKey: `qdrant:${OTHER_ID}`, backend: 'qdrant', source: 'ollama', model: '' }];
        host.listing = [{ registryKey: `qdrant:${OTHER_ID}`, collectionId: OTHER_ID, backend: 'qdrant', isOwn: false }];

        $('#vectfox_size_scan_btn').trigger('click');
        await vi.waitFor(() => expect($('#vectfox_size_status').text()).toContain('Found no collections.'));

        expect(host.listChunks).not.toHaveBeenCalled();
    });

    it('shows every collection when superadmin is on, as the Database Browser does', async () => {
        const OTHER_ID = 'vf_eventbase_qdrant_orrin_harbor_bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
        extension_settings.vecttauri.superadmin = true;
        host.collections = [{ id: OTHER_ID, registryKey: `qdrant:${OTHER_ID}`, backend: 'qdrant', source: 'ollama', model: '' }];
        host.listing = [{ registryKey: `qdrant:${OTHER_ID}`, collectionId: OTHER_ID, backend: 'qdrant', isOwn: false }];

        await scan();

        expect(host.listChunks).toHaveBeenCalledTimes(1);
        expect($('#vectfox_size_summary_list').text()).toContain(OTHER_ID);
    });
});
