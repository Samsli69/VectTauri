/**
 * The question a search raises when a Qdrant collection was made with another CJK tokenizer than VectFox is set to
 * (src/features/vector-backend/tokenizer-lock.js), met as a reply meets it: Agent Mode's planner sends several searches
 * at once, and EventBase search passes each its own copy of the settings (eventSearchSettings). One question answers
 * them all: Revert switches the setting once and every search goes on; Cancel stops them all and the reply once; and a
 * Revert saves the CJK tokenizer alone, never the rest of a search's copy.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../script.js', () => ({ getRequestHeaders: vi.fn(() => ({})) }));
vi.mock('../../../../extensions.js', () => ({ extension_settings: {} }));
vi.mock('../../../../textgen-settings.js', () => ({ textgen_types: {}, textgenerationwebui_settings: { server_urls: {} } }));
vi.mock('../../../../openai.js', () => ({ oai_settings: {} }));
vi.mock('../../../../secrets.js', () => ({ secret_state: {} }));
vi.mock('../src/shared/similharity-plugin.js', () => ({ checkPluginAvailable: vi.fn(async () => true), resetPluginAvailableCache: vi.fn() }));
vi.mock('../src/features/embedding/providers.js', () => ({ getModelField: vi.fn(() => null), getModelFromSettings: vi.fn(() => 'test-model'), embeddingProfileRequestFields: vi.fn(async () => ({})) }));
vi.mock('../src/shared/constants.js', () => ({
    VECTOR_LIST_LIMIT: 10000,
    RETRIEVAL_TIMEOUT_DEFAULT_MS: 15000,
    RETRIEVAL_TIMEOUT_MIN_MS: 3000,
    RETRIEVAL_TIMEOUT_MAX_MS: 120000,
    AGENTIC_PLANNER_TIMEOUT_DEFAULT_MS: 30000,
    AGENTIC_QUERY_TIMEOUT_DEFAULT_MS: 10000,
    AGENTIC_TIMEOUT_MIN_MS: 1000,
    AGENTIC_TIMEOUT_MAX_MS: 60000,
}));

const host = vi.hoisted(() => ({ answers: [], root: { vecttauri: {} } }));
vi.mock('../src/sillytavern/popup.js', () => ({
    // Each question waits until the test answers it, as the user does.
    choicePopup: vi.fn(() => new Promise(resolve => host.answers.push(resolve))),
    waitForOtherPopupsToClose: vi.fn(async () => {}),
}));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: host.root, saveSettingsDebounced: vi.fn() }));
vi.mock('../src/sillytavern/generation.js', () => ({ stopGeneration: vi.fn() }));
// The real sparse encoder runs on this tokenize. Searches sent together import it at once, and vitest can hand one of
// two simultaneous first imports of a mocked module the real file, so the test mocks only what the encoder imports.
vi.mock('../src/features/keyword-search/index.js', () => ({
    CJK_TOKENIZER_MODES: { intl: 'intl', jieba: 'jieba', jieba_tw: 'jieba_tw' },
    setCjkTokenizerMode: vi.fn(),
    ensureJiebaTokenizerLoaded: vi.fn(async () => true),
    ensureJiebaTwLoaded: vi.fn(async () => true),
    getEffectiveCjkTokenizerMode: vi.fn(() => 'intl'),
    tokenize: vi.fn(text => String(text).toLowerCase().split(/\s+/).filter(Boolean)),
    languageModeLabel: vi.fn(mode => mode),
}));

const { QdrantBackend } = await import('../src/features/vector-backend/qdrant.js');
const { fetchCollectionMetadata, invalidateCollectionMetadata } = await import('../src/features/vector-backend/tokenizer-lock.js');
const { choicePopup } = await import('../src/sillytavern/popup.js');
const { saveSettingsDebounced } = await import('../src/sillytavern/settings.js');
const { stopGeneration } = await import('../src/sillytavern/generation.js');
const { setCjkTokenizerMode, ensureJiebaTwLoaded, getEffectiveCjkTokenizerMode } = await import('../src/features/keyword-search/index.js');

const COLLECTION_ID = 'vf_eventbase_qdrant_heron_harbor_67d28099-167f-4c07-a7cb-1b62e44f43d0';
const REVERT = 'revert';
const CANCEL = null;
const SAVED_SETTINGS = { cjk_tokenizer_mode: 'intl', score_threshold: 0.25, keyword_scoring_method: 'keyword_boost', eventbase_score_threshold: 0 };
// What EventBase search hands each search: a copy with its own threshold and keyword method (eventSearchSettings).
const searchCopy = () => ({ ...host.root.vecttauri, keyword_scoring_method: 'bm25', score_threshold: host.root.vecttauri.eventbase_score_threshold });

const backend = new QdrantBackend();
const search = settings => backend.hybridQueryWithRerank(COLLECTION_ID, 'where is the gate', 5, settings, {}, {}, [0.1, 0.2]);
const rerankRequests = () => fetch.mock.calls.filter(([url]) => String(url).endsWith('/chunks/hybrid-query-rerank')).length;
const insertRequests = () => fetch.mock.calls.filter(([url]) => String(url).endsWith('/chunks/insert'));
const insertBody = () => JSON.parse(insertRequests().at(-1)[1].body);
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

beforeEach(() => {
    vi.clearAllMocks();
    host.answers.length = 0;
    host.root.vecttauri = { ...SAVED_SETTINGS };
    invalidateCollectionMetadata(COLLECTION_ID);
    vi.stubGlobal('fetch', vi.fn(async (url) => {
        if (String(url).endsWith('/chunks/collection-metadata')) return { ok: true, json: async () => ({ payload: { cjk_tokenizer_mode: 'jieba_tw' } }) };
        if (String(url).endsWith('/chunks/hybrid-query-rerank')) return { ok: true, json: async () => ({ results: [{ hash: 7, text: 'The gate stood open.', score: 0.5 }] }) };
        if (String(url).endsWith('/chunks/insert')) return { ok: true, json: async () => ({}) };
        throw new Error(`unexpected request ${url}`);
    }));
});

describe('a reply whose searches meet a collection made with another CJK tokenizer', () => {
    // One Revert once had to be pressed twice: each search had asked its own question.
    it('asks once for searches sent together, and Revert lets every one go on', async () => {
        const searches = [search(searchCopy()), search(searchCopy())];
        await vi.waitFor(() => expect(host.answers.length).toBeGreaterThan(0));
        await settle();
        expect(choicePopup).toHaveBeenCalledTimes(1);

        host.answers.forEach(answer => answer(REVERT));
        const results = await Promise.all(searches);
        expect(results.map(result => result.hashes)).toEqual([[7], [7]]);
        expect(rerankRequests()).toBe(2);
        expect(host.root.vecttauri.cjk_tokenizer_mode).toBe('jieba_tw');
        expect(setCjkTokenizerMode).toHaveBeenCalledTimes(1);
        expect(ensureJiebaTwLoaded).toHaveBeenCalledTimes(1);
    });

    it('does not ask again for a search whose settings were copied before the Revert', async () => {
        const staleCopy = searchCopy();
        const first = search(searchCopy());
        await vi.waitFor(() => expect(host.answers.length).toBe(1));
        host.answers[0](REVERT);
        await first;

        expect((await search(staleCopy)).hashes).toEqual([7]);
        expect(choicePopup).toHaveBeenCalledTimes(1);
    });

    it('stops every search and the reply once on Cancel', async () => {
        const searches = [search(searchCopy()), search(searchCopy())];
        await vi.waitFor(() => expect(host.answers.length).toBeGreaterThan(0));
        await settle();
        host.answers.forEach(answer => answer(CANCEL));

        const results = await Promise.all(searches);
        expect(results).toEqual([{ hashes: [], metadata: [] }, { hashes: [], metadata: [] }]);
        expect(rerankRequests()).toBe(0);
        expect(stopGeneration).toHaveBeenCalledTimes(1);
        expect(host.root.vecttauri.cjk_tokenizer_mode).toBe('intl');
    });

    // A Revert once copied the search's whole copy into the saved settings, so ChunkBase's similarity threshold and
    // keyword method took EventBase's.
    it('saves only the CJK tokenizer on Revert', async () => {
        const first = search(searchCopy());
        await vi.waitFor(() => expect(host.answers.length).toBe(1));
        host.answers[0](REVERT);
        await first;

        expect(host.root.vecttauri).toEqual({ ...SAVED_SETTINGS, cjk_tokenizer_mode: 'jieba_tw' });
        expect(saveSettingsDebounced).toHaveBeenCalled();
    });

    // RED (Lot B T7, hunt42#1/#4): Revert used to ignore ensure...Loaded()'s result, so a
    // failed jieba load let the search go on encoding Intl tokens under a 'jieba_tw' label.
    it('does not let the search go on when Revert cannot load the collection tokenizer', async () => {
        ensureJiebaTwLoaded.mockResolvedValueOnce(false);
        const first = search(searchCopy());
        await vi.waitFor(() => expect(host.answers.length).toBe(1));
        host.answers[0](REVERT);

        expect(await first).toEqual({ hashes: [], metadata: [] });
        expect(rerankRequests()).toBe(0);
    });

    // RED (Lot B T7, hunt42#1): even with no mismatch, a 'jieba_tw' lock is only satisfied
    // once the cutter is actually loaded; an insert/search inside the startup window must
    // not proceed under the jieba_tw label on Intl tokens.
    it('does not proceed under a jieba_tw lock while its cutter cannot be loaded', async () => {
        host.root.vecttauri = { ...SAVED_SETTINGS, cjk_tokenizer_mode: 'jieba_tw' };
        ensureJiebaTwLoaded.mockResolvedValueOnce(false);

        const result = await search(searchCopy());
        expect(result).toEqual({ hashes: [], metadata: [] });
        expect(rerankRequests()).toBe(0);
        expect(choicePopup).not.toHaveBeenCalled();
    });

    // RED (Lot B T7, hunt42#4): fetchCollectionMetadata had no timeout/signal, so a hung
    // plugin endpoint hung every search before the lock. A hanging fetch that only
    // settles on abort must come back bounded (null = no lock read).
    it('bounds a hanging collection-metadata read with a timeout signal', async () => {
        const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
            const controller = new AbortController();
            setTimeout(() => controller.abort(new Error('timed out')), 30);
            return controller.signal;
        });
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.stubGlobal('fetch', vi.fn((url, init) => new Promise((resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal.reason || new Error('aborted')), { once: true });
            void url;
        })));
        try {
            const bounded = Promise.race([
                fetchCollectionMetadata('vf_col_hung'),
                new Promise(resolve => setTimeout(() => resolve('HUNG'), 2000)),
            ]);
            await expect(bounded).resolves.toBeNull();
        } finally {
            timeoutSpy.mockRestore();
            warn.mockRestore();
        }
    });

    // ── Fix round 1 (review Critical): the insert path must not stamp the settings
    // label on tokens cut by another cutter. Ensure-before-insert is fail-closed,
    // and the sentinel mode sent with the insert is the encoder's effective mode.

    const insertSettings = () => ({ ...host.root.vecttauri, cjk_tokenizer_mode: 'jieba_tw' });
    const insertItems = [{ hash: 1, text: 'the gate stood open', index: 0, vector: [0.1, 0.2] }];

    it('stores nothing when the configured jieba_tw cutter cannot be loaded', async () => {
        ensureJiebaTwLoaded.mockResolvedValueOnce(false);

        await expect(backend.insertVectorItems(COLLECTION_ID, insertItems, insertSettings()))
            .rejects.toThrow(/could not be loaded/);
        expect(insertRequests()).toHaveLength(0);
    });

    it('stamps the effective jieba_tw mode once the slow loader has loaded', async () => {
        getEffectiveCjkTokenizerMode.mockReturnValueOnce('jieba_tw');

        await backend.insertVectorItems(COLLECTION_ID, insertItems, insertSettings());

        expect(insertBody().cjkTokenizerMode).toBe('jieba_tw');
        // The internal tokenizerMode never reaches the wire payload.
        expect(Object.keys(insertBody().items[0].sparseVector).sort()).toEqual(['indices', 'values']);
    });

    it('stamps the residual intl fallback, never the jieba_tw label tokenized by Intl', async () => {
        // Ensure passed, but tokenize still fell back (residual cut failure):
        // the sentinel must carry the mode that actually cut the tokens.
        getEffectiveCjkTokenizerMode.mockReturnValueOnce('intl');

        await backend.insertVectorItems(COLLECTION_ID, insertItems, insertSettings());

        expect(insertBody().cjkTokenizerMode).toBe('intl');
    });

    it('keeps tokenizerMode off the sparse query wire shape too', async () => {
        host.root.vecttauri = { ...SAVED_SETTINGS, cjk_tokenizer_mode: 'jieba_tw' };

        await search(searchCopy());

        const rerank = fetch.mock.calls.map(([, init]) => init?.body).filter(Boolean)
            .map(body => { try { return JSON.parse(body); } catch { return null; } })
            .find(body => body?.sparseQueryVector);
        expect(Object.keys(rerank.sparseQueryVector).sort()).toEqual(['indices', 'values']);
    });
});

describe('a search of a tenant of the shared collection', () => {
    const sharedSearch = () => backend.hybridQueryWithRerank(
        COLLECTION_ID, 'where is the gate', 5,
        { ...searchCopy(), qdrant_multitenancy: true }, {}, {}, [0.1, 0.2],
    );
    const metadataReads = () => fetch.mock.calls
        .filter(([url]) => String(url).endsWith('/chunks/collection-metadata'))
        .map(([, init]) => JSON.parse(init.body));

    it('reads the collection lock with that tenant as its filter', async () => {
        invalidateCollectionMetadata('vecttauri_main');
        host.root.vecttauri = { ...SAVED_SETTINGS, cjk_tokenizer_mode: 'jieba_tw' };

        await sharedSearch();

        expect(metadataReads()).toEqual([{
            backend: 'qdrant',
            collectionId: 'vecttauri_main',
            filters: { content_type: COLLECTION_ID },
        }]);
    });

    it('caches the lock per tenant, so two tenants of the shared collection do not share a mode', async () => {
        const OTHER = 'vf_eventbase_qdrant_heron_other_00000000-0000-0000-0000-000000000000';
        invalidateCollectionMetadata('vecttauri_main');
        host.root.vecttauri = { ...SAVED_SETTINGS, cjk_tokenizer_mode: 'jieba_tw' };
        fetch.mockImplementation(async (url) => {
            if (String(url).endsWith('/chunks/collection-metadata')) return { ok: true, json: async () => ({ payload: { cjk_tokenizer_mode: 'jieba_tw' } }) };
            if (String(url).endsWith('/chunks/hybrid-query-rerank')) return { ok: true, json: async () => ({ results: [{ hash: 7, text: 'The gate stood open.', score: 0.5 }] }) };
            throw new Error(`unexpected request ${url}`);
        });

        await sharedSearch();
        await backend.hybridQueryWithRerank(
            OTHER, 'where is the gate', 5,
            { ...searchCopy(), qdrant_multitenancy: true }, {}, {}, [0.1, 0.2],
        );

        expect(metadataReads().map(body => body.filters.content_type)).toEqual([COLLECTION_ID, OTHER]);
        invalidateCollectionMetadata('vecttauri_main');
        await sharedSearch();
        expect(metadataReads().map(body => body.filters.content_type)).toEqual([COLLECTION_ID, OTHER, COLLECTION_ID]);
    });

    it('re-reads the sentinel after a delete empties the tenant and it is vectorized with another tokenizer (VEC-02)', async () => {
        invalidateCollectionMetadata('vecttauri_main');
        let mode = 'jieba_tw';
        fetch.mockImplementation(async (url) => {
            if (String(url).endsWith('/chunks/collection-metadata')) return { ok: true, json: async () => ({ payload: { cjk_tokenizer_mode: mode } }) };
            if (String(url).endsWith('/chunks/delete')) return { ok: true, json: async () => ({ success: true }) };
            if (String(url).endsWith('/chunks/hybrid-query-rerank')) return { ok: true, json: async () => ({ results: [] }) };
            throw new Error(`unexpected request ${url}`);
        });
        host.root.vecttauri = { ...SAVED_SETTINGS, cjk_tokenizer_mode: 'jieba_tw' };

        await sharedSearch();
        expect(metadataReads()).toHaveLength(1);

        // Start over deletes the last event of the tenant (its sentinel goes with it); the new vectorization uses intl.
        await backend.deleteVectorItems(COLLECTION_ID, [7], { ...searchCopy(), qdrant_multitenancy: true });
        mode = 'intl';

        expect(await fetchCollectionMetadata('vecttauri_main', COLLECTION_ID)).toEqual({ cjk_tokenizer_mode: 'intl' });
        expect(metadataReads()).toHaveLength(2);
    });
});
