/**
 * A Standard collection whose vectors SillyTavern's own vector store keeps (Ollama, Transformers): the built-in store
 * holds its chunks without their vectors, so putting it back after a failed import needs the embedding server.
 * An overwrite import therefore proves the server embeds before it purges the collection, and Delete removes a
 * Transformers collection, whose source has no model to name.
 *
 * Runs the real import, delete, Standard backend and built-in store. Only the host's /api/vector endpoints are faked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const COLLECTION_ID = 'vf_eventbase_standard_heron_tamsin_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';

vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: {} },
    getContext: () => ({ name1: 'Heron', name2: 'Tamsin', chat: [] }),
}));
vi.mock('../../../../../script.js', () => ({
    characters: [], saveSettingsDebounced: vi.fn(), getRequestHeaders: () => ({}), getCurrentChatId: () => 'chat.jsonl',
}));
vi.mock('../../../../utils.js', () => ({
    getStringHash: text => [...text].reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) % 1000000007, 7),
}));
vi.mock('../../../../openai.js', () => ({ oai_settings: {} }));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {}, secret_state: {}, findSecret: async () => null }));
vi.mock('../../../../textgen-settings.js', () => ({ textgen_types: { OLLAMA: 'ollama', VLLM: 'vllm' }, textgenerationwebui_settings: { server_urls: {} } }));
vi.mock('../src/sillytavern/user.js', () => ({ getCurrentUserHandle: () => 'default-user' }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), domain: vi.fn(), warn: vi.fn(), error: vi.fn(), enabled: () => false },
}));
const panel = vi.hoisted(() => ({ stop: null }));
vi.mock('../src/shared/progress-tracker.js', () => ({
    progressTracker: new Proxy({}, { get: (_, name) => (name === 'setCancelHandler' ? (handler) => { panel.stop = handler; } : () => {}) }),
}));

import { extension_settings } from '../../../../extensions.js';
import { builtinFetch } from '../src/features/vector-backend/builtin-similharity.js';
import { insertVectorItems } from '../src/features/vector-backend/index.js';
import { exportCollection, importCollection } from '../src/features/collections/collection-export.js';
import { deleteCollection, loadAllCollections, setDeletedOrImportedCollectionCleanup } from '../src/features/collections/collection-loader.js';

const PLUGIN = '/api/plugins/similharity';
const STANDARD = { vector_backend: 'standard', use_alt_endpoint: true, alt_endpoint_url: 'http://embedding.local' };
const OLLAMA = { ...STANDARD, embedding_provider: 'ollama', embedding_ollama_model: 'nomic' };
const TRANSFORMERS = { ...STANDARD, embedding_provider: 'transformers' };

/** The host's vector requests, whether its embedding server answers, and what runs as it is asked to embed. */
const native = { requests: [], isEmbeddingDown: false, onInsert: null };
const answer = (body, status = 200) => ({ ok: status < 300, status, statusText: '', json: async () => body, text: async () => JSON.stringify(body) });

const chunks = words => words.map((word, i) => ({ hash: i + 1 + word.length * 100, text: `${word} ${i}`, index: i, metadata: {} }));
async function storedTexts() {
    const response = await builtinFetch(`${PLUGIN}/chunks/list`, { method: 'POST', body: JSON.stringify({ collectionId: COLLECTION_ID, limit: 0 }) });
    return (await response.json()).items.map(item => item.text).sort();
}
const purgedNatively = () => native.requests.filter(({ url }) => url.endsWith('/purge')).map(({ body }) => body.collectionId);

beforeEach(async () => {
    native.isEmbeddingDown = false;
    native.onInsert = null;
    extension_settings.vecttauri = { collections: {}, vecttauri_collection_registry: [] };
    setDeletedOrImportedCollectionCleanup(() => {});
    vi.stubGlobal('fetch', async (url, request = {}) => {
        if (String(url).startsWith(PLUGIN)) return builtinFetch(String(url), request);
        if (!String(url).startsWith('/api/vector/')) throw new Error(`Unexpected request: ${url}`);
        native.requests.push({ url: String(url), body: JSON.parse(request.body) });
        if (String(url).endsWith('/insert')) native.onInsert?.();
        if (native.isEmbeddingDown && String(url).endsWith('/insert')) return answer({ error: 'ECONNREFUSED ollama' }, 500);
        return answer({});
    });
    await builtinFetch(`${PLUGIN}/chunks/purge`, { method: 'POST', body: JSON.stringify({ collectionId: COLLECTION_ID }) });
    native.requests = [];
});

describe('an overwrite import of a collection whose vectors the host keeps', () => {
    async function fileOver(settings) {
        await insertVectorItems(COLLECTION_ID, chunks(['imported', 'imported']), settings);
        const file = JSON.parse(JSON.stringify(await exportCollection(COLLECTION_ID, settings, { backend: 'standard', source: 'ollama', model: 'nomic' })));
        await builtinFetch(`${PLUGIN}/chunks/purge`, { method: 'POST', body: JSON.stringify({ collectionId: COLLECTION_ID }) });
        await insertVectorItems(COLLECTION_ID, chunks(['original', 'original', 'original']), settings);
        native.requests = [];
        return file;
    }

    it('purges nothing while the embedding server is down, and says why', async () => {
        const file = await fileOver(OLLAMA);
        native.isEmbeddingDown = true;

        await expect(importCollection(file, OLLAMA, { overwrite: true }))
            .rejects.toThrow(/^Import aborted before purging .*ECONNREFUSED ollama.*left untouched/);

        expect(await storedTexts()).toEqual(['original 0', 'original 1', 'original 2']);
        expect(purgedNatively()).not.toContain(COLLECTION_ID);
    }, 20_000);

    it('purges nothing when the user stops it before the purge', async () => {
        const file = await fileOver(OLLAMA);
        native.onInsert = () => panel.stop();

        await expect(importCollection(file, OLLAMA, { overwrite: true })).rejects.toThrow(/stopped by user/);

        expect(await storedTexts()).toEqual(['original 0', 'original 1', 'original 2']);
        expect(purgedNatively()).not.toContain(COLLECTION_ID);
    });

    it('replaces the collection once the server embeds, and leaves no trial collection behind', async () => {
        const file = await fileOver(OLLAMA);

        await importCollection(file, OLLAMA, { overwrite: true });

        expect(await storedTexts()).toEqual(['imported 0', 'imported 1']);
        const response = await builtinFetch(`${PLUGIN}/collections`, { method: 'GET' });
        expect((await response.json()).collections.map(collection => collection.id)).toEqual([COLLECTION_ID]);
    });
});

describe('Delete on a Transformers collection', () => {
    it('removes its chunks, so the next scan does not find it again', async () => {
        await insertVectorItems(COLLECTION_ID, chunks(['original', 'original']), TRANSFORMERS);
        const found = (await loadAllCollections(TRANSFORMERS, true)).find(collection => collection.id === COLLECTION_ID);

        await deleteCollection(COLLECTION_ID, { ...TRANSFORMERS, vector_backend: found.backend, _discoveredSources: found.sources }, found.registryKey);

        expect(await storedTexts()).toEqual([]);
        expect((await loadAllCollections(TRANSFORMERS, true)).map(collection => collection.id)).not.toContain(COLLECTION_ID);
    });
});
