/**
 * H0 Memory Integration & Regression Tests
 * Covers: P0-1 (Last Retrieval), P0-2 / P1-2 (Core Facts), P0-3 (Story State &
 * memory-cut-warning), H0.2 (targeted listChunks / StoryArc session cache), and
 * P2-2 (balanced JSON extraction fallback & uniform piece sampling).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
    extensionSettings: { vecttauri: {} },
    extensionPrompts: {},
    meta: {},
    chatUUID: 'uuid-h0',
    chatId: 'chat-h0',
    chat: [],
    listeners: {},
    popupEl: null,
    listChunks: vi.fn(),
    getChunk: vi.fn(),
    insertVectorItems: vi.fn(),
    deleteVectorItems: vi.fn(),
    queryCollection: vi.fn(),
    getQueryVector: vi.fn(async (_b, text) => [text.length, 0.5]),
    getSavedHashes: vi.fn(async () => []),
    getBackend: vi.fn(),
    getBackendForCollection: vi.fn(),
    postChatCompletion: vi.fn(),
    onFullIngestionRun: vi.fn(async () => ({ status: 'updated' })),
    onExtractionRun: vi.fn(async () => ({ status: 'updated' })),
    extractEvents: vi.fn(async () => []),
    log: {
        warn: vi.fn(),
        error: vi.fn(),
        lifecycle: vi.fn(),
        verbose: vi.fn(),
        trace: vi.fn(),
        domain: vi.fn(),
        enabled: () => false,
        domainEnabled: () => false,
    },
}));

vi.mock('../../../../extensions.js', () => ({
    extension_settings: state.extensionSettings,
    getContext: () => ({ chat: state.chat, name1: 'User', name2: 'Char' }),
}));
vi.mock('../../../../../script.js', () => ({
    extension_prompt_roles: { SYSTEM: 0, USER: 1, ASSISTANT: 2 }, extension_prompt_types: { IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2 },
    setExtensionPrompt: vi.fn((tag, value, position, depth, scan) => {
        state.extensionPrompts[tag] = { value, position, depth, scan };
    }),
    get extension_prompts() { return state.extensionPrompts; },
    saveSettingsDebounced: vi.fn(),
    getRequestHeaders: () => ({}),
    getCurrentChatId: () => state.chatId,
    substituteParams: (s) => s,
    characters: [],
    chat_metadata: { integrity: state.chatUUID },
    saveMetadata: vi.fn(),
}));
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../../../../textgen-settings.js', () => ({}));
vi.mock('../../../../utils.js', () => ({}));
vi.mock('../../../../popup.js', () => ({
    POPUP_RESULT: { AFFIRMATIVE: 1 },
    POPUP_TYPE: { TEXT: 1, CONFIRM: 2 },
    Popup: class { show = vi.fn(async () => 1); },
    getTopmostModalLayer: () => null,
}));
vi.mock('../../../../world-info.js', () => ({ getWorldInfoSettings: () => ({}), getSortedEntries: async () => [] }));

vi.mock('../src/sillytavern/log.js', () => ({ log: state.log }));
vi.mock('../src/sillytavern/events.js', () => ({
    eventSource: { on: vi.fn((ev, fn) => { (state.listeners[ev] ??= []).push(fn); }) },
    event_types: { GENERATE_AFTER_DATA: 'generate_after_data' },
}));
vi.mock('../src/sillytavern/connection-settings.js', () => ({
    oai_settings: { openai_max_context: 8192, openai_max_tokens: 512 },
    max_context: 8192,
    amount_gen: 512,
}));
vi.mock('../src/sillytavern/tokenizers.js', () => ({
    promptManager: { tokenUsage: 8000 },
    countTokensOpenAIAsync: vi.fn(async m => m.content.length),
    getTokenCountAsync: vi.fn(async t => t.length),
}));
vi.mock('../src/sillytavern/vecttauri-popup.js', () => ({
    openVectTauriPopup: vi.fn(async (el) => { state.popupEl = el; }),
}));
vi.mock('../src/sillytavern/identifiers.js', () => ({
    getStringHash: (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1000003, 7),
}));
vi.mock('../src/shared/collection-ids.js', () => ({
    COLLECTION_PREFIXES: {
        VECTFOX_EVENTBASE: 'vf_eventbase_',
        VECTFOX_ARCHIVE_EVENT: 'vf_archiveevent_',
        VECTFOX_LOREBASE: 'vf_lorebook_',
    },
    getChatUUID: () => state.chatUUID,
    buildRegistryKey: (id, settings) => `${settings?.vector_backend || 'qdrant'}:${id}`,
    getRegistryBackend: (b) => b || 'qdrant',
    parseRegistryKey: (key) => {
        const idx = String(key).indexOf(':');
        return idx === -1 ? { backend: null, collectionId: key } : { backend: key.slice(0, idx), collectionId: key.slice(idx + 1) };
    },
    resolveBackendForCollection: (key) => {
        const idx = String(key).indexOf(':');
        return idx === -1 ? { backend: null, collectionId: key } : { backend: key.slice(0, idx), collectionId: key.slice(idx + 1) };
    },
    parseCollectionId: () => ({ chatUUID: state.chatUUID, type: 'eventbase' }),
    sanitizeHandleId: (s) => String(s || 'user').toLowerCase(),
}));
vi.mock('../src/features/collections/collection-metadata.js', () => ({
    getCollectionMeta: (key) => ({ ...(state.meta[key] || {}) }),
    setCollectionMeta: (key, data) => { state.meta[key] = { ...(state.meta[key] || {}), ...data }; },
    isCollectionEnabled: () => true,
    isCollectionActiveHere: () => true,
    deleteCollectionMeta: vi.fn(),
    ensureCollectionMeta: vi.fn(),
    setCollectionAutoSync: vi.fn(),
    setCollectionLock: vi.fn(),
}));
vi.mock('../src/features/vector-backend/index.js', async () => {
    return {
        MULTITENANCY_COLLECTION: 'vecttauri_main',
        clearCollectionMetadataCache: vi.fn(),
        DynamicRateLimiter: class { execute(fn) { return fn(); } },
        getBackend: (...a) => state.getBackend(...a),
        getBackendForCollection: (...a) => state.getBackendForCollection(...a),
        listChunks: (...a) => state.listChunks(...a),
        getChunk: (...a) => state.getChunk(...a),
        insertVectorItems: (...a) => state.insertVectorItems(...a),
        deleteVectorItems: (...a) => state.deleteVectorItems(...a),
        queryCollection: (...a) => state.queryCollection(...a),
        getQueryVector: (...a) => state.getQueryVector(...a),
        getSavedHashes: (...a) => state.getSavedHashes(...a),
        updateChunkMetadata: vi.fn(),
        textWithoutKeywordSuffix: (t) => String(t ?? ''),
        describeEmbeddingFailure: (e) => e?.message || '',
        qdrantTarget: (id) => ({ collectionId: id, filters: {} }),
    };
});
vi.mock('../src/shared/progress-tracker.js', () => ({
    progressTracker: {
        show: vi.fn(),
        updateProgress: vi.fn(),
        updateEmbeddingProgress: vi.fn(),
        updateChunks: vi.fn(),
        complete: vi.fn(),
        hide: vi.fn(),
        isCancelled: false,
    },
}));
vi.mock('../src/shared/similharity-plugin.js', () => ({
    checkPluginAvailable: vi.fn(async () => true),
    isPluginDetected: () => true,
    resetPluginAvailableCache: vi.fn(),
}));
vi.mock('../src/features/llm-provider/index.js', async () => ({
    LLM_CALL_FEATURES: (await vi.importActual('../src/features/llm-provider/llm-call-report.js')).LLM_CALL_FEATURES,
    postChatCompletion: (...a) => state.postChatCompletion(...a),
    resolveModelParameterStyle: () => ({ sendTemperature: true, reasoningEffort: 'none' }),
    resolveInheritedConnection: (x) => x,
    resolveConnectionProfileId: () => '',
    resolveLlmConnection: () => ({ ok: true, provider: 'openrouter', model: 'm' }),
    shownVllmUrl: () => '',
    describeConnectionProblem: () => '',
    sendConnectionTest: vi.fn(),
    scanOutsideStrings: (await vi.importActual('../src/features/llm-provider/llm-provider-call.js')).scanOutsideStrings,
    withoutThinking: (await vi.importActual('../src/features/llm-provider/llm-provider-call.js')).withoutThinking,
    LlmCallError: class LlmCallError extends Error {},
}));
vi.mock('../src/features/eventbase/eventbase-extractor.js', () => ({
    extractEvents: (...a) => state.extractEvents(...a),
    testEventBaseConnection: vi.fn(),
    extractionCallQueue: () => ({ run: call => call() }),
}));
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', () => ({
    collectionInUse: () => ({
        collection: { collectionId: 'vf_eventbase_c1', registryKey: 'qdrant:vf_eventbase_c1', backend: 'qdrant', isPaused: false },
        reason: null,
        collections: [{ collectionId: 'vf_eventbase_c1', registryKey: 'qdrant:vf_eventbase_c1' }],
        lockedElsewhere: [],
    }),
    noCollectionInUseText: () => null,
    resolveEventBaseRunTarget: () => ({ collectionId: 'vf_eventbase_c1' }),
    sharedCollectionsLockedHere: () => ({ otherChats: [], archives: [] }),
    useChatCollection: vi.fn(),
    showNoCollectionInUse: vi.fn(),
}));
vi.mock('../src/features/eventbase/summarizer-injection.js', () => ({
    applyGhosting: vi.fn(() => ({ takenOutCount: 0, charsRemoved: 0 })),
    isGhostingOn: () => false,
    loadMessagesReadForGhosting: vi.fn(async () => {}),
    messagesReadForGhosting: vi.fn(() => null),
    runSummarizerInjection: vi.fn(async () => ({ injected: 0 })),
}));
vi.mock('../src/features/eventbase/eventbase-chat-sync.js', () => ({
    runAutoSyncBeforeReply: vi.fn(async () => true),
    purgeDeletedTailEventsBeforeReply: vi.fn(async () => undefined),
}));

const { CORE_FACTS_PROMPT_TAG, STORY_STATE_PROMPT_TAG, EVENTBASE_PROMPT_TAG, SUMMARIZER_PROMPT_TAG } = await import('../src/shared/constants.js');
const { clearRetrievalTraces, getLastRetrievalTrace, getReplyRetrievalTrace } = await import('../src/shared/retrieval-trace.js');
const { getCachedCoreFacts, invalidateCoreFactsCache, pinSignature, setCachedCoreFacts } = await import('../src/shared/core-facts-cache.js');
const { getPinnedHashes, isEventPinned, setEventsPinned } = await import('../src/features/collections/index.js');
const { fetchCoreFacts } = await import('../src/features/vecttauri/eventbase-core-facts.js');
const { openRetrievalInspector, renderTraceRows } = await import('../src/features/vecttauri/retrieval-inspector.js');
const vecttauriBarrel = await import('../src/features/vecttauri/index.js');
const { retrieveEvents: retrieveEventsInRun } = await import('../src/features/eventbase/eventbase-retrieval.js');
const { startTimedRun } = await import('../src/shared/timed-run.js');
/** A search in a run of its own with no time limit, as /vf-search runs one. */
const retrieveEvents = params => retrieveEventsInRun({ run: startTimedRun({ name: 'EventBase search', timeLimitMs: null }), ...params });
const { callLlmForJson } = await import('../src/features/eventbase/agentic-retrieval.js');
const { insertEvents, eventPointHash } = await import('../src/features/eventbase/eventbase-store.js');
const { writeEventFields, deleteEventPoints } = await import('../src/features/eventbase/eventbase-event-edits.js');
const { clearInterceptorPrompts, runEventBaseReplyStep } = await import('../src/features/eventbase/eventbase-reply.js');
const { runEventBaseIngestion } = await import('../src/features/eventbase/eventbase-workflow.js');
const { listStoryEvents } = await import('../src/features/eventbase/story-arc-retrieval.js');
const { invalidateStoryEventsCache } = await import('../src/features/eventbase/story-arc-events-cache.js');
const { setMemoryCutWarning } = await import('../src/features/eventbase/memory-cut-warning.js');

setMemoryCutWarning();

const ev = (id, extra = {}) => ({
    event_id: id,
    eventbase: true,
    event_type: 'fact',
    importance: 6,
    should_persist: false,
    text: `[fact] summary_${id}`,
    source_window_end: 10,
    characters: ['Nora'],
    locations: [],
    items: [],
    concepts: [],
    keywords: ['nora'],
    open_threads: [],
    ...extra,
});

beforeEach(() => {
    vi.clearAllMocks();
    clearRetrievalTraces();
    invalidateCoreFactsCache();
    invalidateStoryEventsCache();
    state.meta = {};
    state.extensionSettings.vecttauri = {};
    for (const k of Object.keys(state.extensionPrompts)) delete state.extensionPrompts[k];
    state.chatUUID = 'uuid-h0';
    state.chatId = 'chat-h0';
    state.chat = [{ is_user: true, mes: 'Tell me about Nora' }];
    state.popupEl = null;
    globalThis.toastr = { error: vi.fn(), warning: vi.fn(), info: vi.fn(), success: vi.fn() };
    state.getBackend.mockResolvedValue({ listChunks: state.listChunks, getChunk: state.getChunk });
    state.getBackendForCollection.mockResolvedValue({ listChunks: state.listChunks, getChunk: state.getChunk });
});

afterEach(() => {
    delete globalThis.toastr;
});

describe('P0-1: Last Retrieval key alignment, HTML escape & score components', () => {
    it('shows a test search in Last retrieval, and keeps the reply\'s trace apart', async () => {
        state.queryCollection.mockResolvedValue({ hashes: [1], metadata: [ev('e1', { score: 0.85 })] });
        const search = extra => retrieveEvents({
            searchText: 'Tell me about Nora', keywordQuery: 'Nora', chatLength: 100,
            settings: { vector_backend: 'standard' }, liveCollectionIds: ['standard:vf_eventbase_c1'],
            skipLiveQuery: false, ...extra,
        });

        await search({});
        const ofReply = getLastRetrievalTrace('uuid-h0');
        await search({ isPreview: true });

        expect(ofReply).not.toBeNull();
        expect(getLastRetrievalTrace('uuid-h0')).not.toBe(ofReply);
        expect(getReplyRetrievalTrace('uuid-h0')).toBe(ofReply);
    });

    it('records and reads trace using the same chat key (getChatUUID || getCurrentChatId) and includes recency/anchor/formula', async () => {
        state.chatUUID = '';
        state.chatId = 'fallback-chat-id';
        const items = [
            ev('e1', { score: 0.85, keywords: ['nora'] }),
        ];
        state.queryCollection.mockResolvedValue({
            hashes: [1],
            metadata: items,
        });

        await retrieveEvents({
            searchText: 'Tell me about Nora',
            keywordQuery: 'Nora',
            chatLength: 100,
            settings: { vector_backend: 'standard', eventbase_retrieval_top_k: 4, eventbase_anchor_boost: 0.2 },
            liveCollectionIds: ['standard:vf_eventbase_c1'],
            additionalCandidates: [ev('e2', { _rerankApplied: true, score: 0.72, keywords: ['nora'] })],
            skipLiveQuery: false,
        });

        const trace = getLastRetrievalTrace('fallback-chat-id');
        expect(trace).not.toBeNull();
        const byKey = Object.fromEntries(trace.candidates.map(c => [c.key, c]));
        expect(byKey.e1.components).toMatchObject({
            cosine: 0.85,
            importance: 6,
            persist: 0,
            anchor: 0.2,
        });
        expect(typeof byKey.e1.components.recency).toBe('number');
        expect(byKey.e2.components).toEqual({ formula: 0.72, anchor: 0.2 });

        const rowsHtml = renderTraceRows(trace);
        expect(rowsHtml).toContain('rec ');
        expect(rowsHtml).toContain('anc 0.200');
        expect(rowsHtml).toContain('formula 0.720 + anchor 0.200');

        // openRetrievalInspector reads via the same key (fallback-chat-id when chatUUID is empty)
        // Requires DOM for openRetrievalInspector when document is available
        if (typeof document !== 'undefined') {
            await openRetrievalInspector();
            expect(state.popupEl.innerHTML).toContain('summary_e1');
        }
    });

    it('shows a one-on-one\'s pair bonus among the score\'s parts, on both paths', async () => {
        state.chatUUID = '';
        state.chatId = 'pair-chat';
        state.queryCollection.mockResolvedValue({ hashes: [1], metadata: [ev('e1', { score: 0.85, characters: ['Ray', 'Nora'] })] });
        await retrieveEvents({
            searchText: 'by the fire', keywordQuery: '', chatLength: 100,
            settings: { vector_backend: 'standard', eventbase_retrieval_top_k: 4, _sceneBudget: { pair: { names: ['Ray', 'Nora'], spellings: [['Ray'], ['Nora']] } } },
            liveCollectionIds: ['standard:vf_eventbase_c1'],
            additionalCandidates: [ev('e2', { _rerankApplied: true, score: 0.72, characters: ['Ray', 'Nora'], event_type: 'betrayal' }), ev('e3', { _rerankApplied: true, score: 0.5 })],
            skipLiveQuery: false,
        });
        const byKey = Object.fromEntries(getLastRetrievalTrace('pair-chat').candidates.map(c => [c.key, c]));
        expect(byKey.e1.components.pair).toBe(0.1);
        expect(byKey.e2.components).toEqual({ formula: 0.72, anchor: 0, pair: 0.2 });
        expect(byKey.e3.components).toEqual({ formula: 0.5, anchor: 0 });
        const rowsHtml = renderTraceRows(getLastRetrievalTrace('pair-chat'));
        expect(rowsHtml).toContain('formula 0.720 + pair 0.200');
        expect(rowsHtml).toContain('pair 0.100');
    });
});

describe('P0-2 / P1-2 / H0.2: Core Facts targeted fetch, bounded reply, auto-pin & dedup', () => {
    it('fetchCoreFacts passes { hashes, limit } instead of 50000 and falls back to getChunk when backend ignores hashes', async () => {
        const key = 'qdrant:vf_eventbase_c1';
        setEventsPinned(key, [101, 102], true);
        // Simulate a backend that ignores hashes and returns an unpinned item with hasMore: true
        state.listChunks.mockResolvedValueOnce({
            items: [{ hash: 999, text: 'other', metadata: { eventbase: true } }],
            hasMore: true,
        });
        state.getChunk.mockImplementation(async (_col, h) => ({
            hash: h,
            text: `[fact] pinned_${h}`,
            metadata: ev(`id_${h}`),
        }));

        const out = await fetchCoreFacts([{ collectionId: 'vf_eventbase_c1', registryKey: key }], {});
        expect(state.listChunks).toHaveBeenCalledWith('vf_eventbase_c1', {}, { hashes: [101, 102], limit: 2, signal: null });
        expect(state.getChunk).toHaveBeenCalledTimes(2);
        expect(out.events.map(e => e._hash)).toEqual([101, 102]);
    });

    it('runEventBaseReplyStep reads Core Facts in a timed run, cancels a listing past the Retrieval timeout and injects nothing', async () => {
        const key = 'qdrant:vf_eventbase_c1';
        setEventsPinned(key, [1], true);
        let listingSignal = null;
        state.listChunks.mockImplementation((_id, _settings, options) => new Promise((_resolve, reject) => {
            listingSignal = options.signal;
            options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
        }));

        await runEventBaseReplyStep(
            [{ mes: 'hi', is_user: true }],
            { enabled: true, query: 1, position: 1, depth: 2, eventbase_core_facts_max: 4, should_search_eventbase_on_reply: false, retrieval_timeout_ms: 30 },
            'normal',
        );

        expect(listingSignal).toBeInstanceOf(AbortSignal);
        expect(listingSignal.aborted).toBe(true);
        expect(state.extensionPrompts[CORE_FACTS_PROMPT_TAG]?.value).toBe('');
    });

    it('logs pinned events left out by the Core Facts share and keeps the pins that fit', async () => {
        const { formatCoreFactsBlock } = await import('../src/features/eventbase/eventbase-injection.js');
        const key = 'qdrant:vf_eventbase_c1';
        setEventsPinned(key, [1, 2], true);
        const first = ev('pin1');
        const second = ev('pin2', { source_window_end: 11 });
        state.listChunks.mockResolvedValue({
            items: [
                { hash: 1, text: first.text, metadata: first },
                { hash: 2, text: second.text, metadata: second },
            ],
        });
        const base = {
            enabled: true, query: 1, position: 1, depth: 2, eventbase_core_facts_max: 4,
            should_search_eventbase_on_reply: false, eventbase_branch_isolation: false, eventbase_presence_hints: false,
        };
        const chat = [{ mes: 'hi', is_user: true }];
        const one = formatCoreFactsBlock([first], base);
        const cap = new TextEncoder().encode(one.text).length;

        await runEventBaseReplyStep(chat, { ...base, _sceneBudget: { caps: { pins: cap } } }, 'normal');
        const partial = state.extensionPrompts[CORE_FACTS_PROMPT_TAG]?.value;
        expect(partial).toMatch(/^Core facts — always true/u);
        expect(partial.match(/summary_pin\d/g)).toHaveLength(1);
        expect(new TextEncoder().encode(partial).length).toBeLessThanOrEqual(cap);
        const partialLogs = state.log.domain.mock.calls.map(call => String(call[2])).join('\n');
        expect(partialLogs).toMatch(/\[Core Facts\] The scene's share \(\d+ bytes\) left out 1 of 2 pinned event\(s\); kept 1 \(/u);

        state.log.domain.mockClear();
        await runEventBaseReplyStep(chat, { ...base, _sceneBudget: { caps: { pins: 10 } } }, 'normal');
        expect(state.extensionPrompts[CORE_FACTS_PROMPT_TAG]?.value).toBe('');
        const droppedLogs = state.log.domain.mock.calls.map(call => String(call[2])).join('\n');
        expect(droppedLogs).toContain('[Core Facts] The scene\'s share (10 bytes) left out 2 of 2 pinned event(s); kept 0');
    });

    it('auto-pins high-importance persistent events on insertEvents and invalidates Core Facts + StoryArc caches on mutations', async () => {
        const colId = 'vf_eventbase_c1';
        const regKey = `qdrant:${colId}`;
        const important = ev('evt-important', { importance: 9, should_persist: true });
        const regular = ev('evt-regular', { importance: 5, should_persist: false });

        setCachedCoreFacts(regKey, pinSignature([]), [regular]);
        state.listChunks.mockResolvedValue({ items: [{ hash: 1, text: 'a', metadata: { eventbase: true } }] });
        await listStoryEvents(colId, { vector_backend: 'qdrant' });

        await insertEvents([important, regular], { vector_backend: 'qdrant' }, null, colId);

        const expectedHash = eventPointHash('evt-important');
        expect(isEventPinned(regKey, expectedHash)).toBe(true);
        expect(getPinnedHashes(regKey)).toEqual([expectedHash]);
        expect(getCachedCoreFacts(regKey, pinSignature([]))).toBeNull();

        // StoryArc cache was invalidated by insertEvents so next listStoryEvents re-fetches
        await listStoryEvents(colId, { vector_backend: 'qdrant' });
        expect(state.listChunks).toHaveBeenCalledTimes(2);

        // Editing or deleting also invalidates both caches
        setCachedCoreFacts(regKey, pinSignature([expectedHash]), [important]);
        state.getChunk.mockResolvedValueOnce({ hash: expectedHash, text: important.text, metadata: important });
        await writeEventFields(colId, 'evt-important', { importance: 10 }, { vector_backend: 'qdrant' });
        expect(getCachedCoreFacts(regKey, pinSignature([expectedHash]))).toBeNull();
        await listStoryEvents(colId, { vector_backend: 'qdrant' });
        expect(state.listChunks).toHaveBeenCalledTimes(3);

        setCachedCoreFacts(regKey, pinSignature([expectedHash]), [important]);
        await deleteEventPoints(colId, [{ hash: expectedHash, metadata: important }], { vector_backend: 'qdrant' });
        expect(getCachedCoreFacts(regKey, pinSignature([expectedHash]))).toBeNull();
        // The delete drops links from the StoryArc listing already cached (same source), adding no read of its own.
        await listStoryEvents(colId, { vector_backend: 'qdrant' });
        expect(state.listChunks).toHaveBeenCalledTimes(4);
    });

    it('retrieveEvents deduplicates against Core Facts when eventbase_core_facts_max > 0', async () => {
        const regKey = 'standard:vf_eventbase_c1';
        setEventsPinned(regKey, [1], true);
        state.listChunks.mockResolvedValue({
            items: [{ hash: 1, text: '[fact] pinned', metadata: ev('e1') }],
        });
        state.queryCollection.mockResolvedValue({
            hashes: [1, 2],
            metadata: [ev('e1', { score: 0.95 }), ev('e2', { score: 0.80 })],
        });

        const { events, coreFacts } = await retrieveEvents({
            searchText: 'Nora',
            keywordQuery: 'Nora',
            chatLength: 50,
            settings: { vector_backend: 'standard', eventbase_retrieval_top_k: 4, eventbase_core_facts_max: 4 },
            liveCollectionIds: [regKey],
            ownCollectionKey: regKey,
            additionalCandidates: [],
            skipLiveQuery: false,
        });

        expect(events.map(e => e.event_id)).toEqual(['e2']);
        // The pinned events it left out go with the result, for StoryArc's block and Agent Mode's seats to leave out too.
        expect(coreFacts.map(e => e.event_id)).toEqual(['e1']);
    });

    // Core Facts sends the pins of the collection in use alone, so another chat's pin left out here would be lost.
    it('leaves a pin of another chat\'s collection among the results', async () => {
        const regKey = 'standard:vf_eventbase_c1';
        setEventsPinned(regKey, [1], true);
        state.listChunks.mockResolvedValue({ items: [{ hash: 1, text: '[fact] pinned', metadata: ev('e1') }] });
        state.queryCollection.mockResolvedValue({ hashes: [1], metadata: [ev('e1', { score: 0.95 })] });
        const { events, coreFacts } = await retrieveEvents({
            searchText: 'Nora', keywordQuery: 'Nora', chatLength: 50,
            settings: { vector_backend: 'standard', eventbase_retrieval_top_k: 4, eventbase_core_facts_max: 4 },
            liveCollectionIds: [regKey], ownCollectionKey: 'standard:vf_eventbase_own', additionalCandidates: [], skipLiveQuery: false,
        });
        expect(events.map(e => e.event_id)).toEqual(['e1']);
        expect(coreFacts).toEqual([]);
    });

    it('keeps a pinned event its split scene budget leaves out of Core Facts among the results', async () => {
        const regKey = 'standard:vf_eventbase_c1';
        setEventsPinned(regKey, [1], true);
        state.listChunks.mockResolvedValue({
            items: [{ hash: 1, text: '[fact] pinned', metadata: ev('e1') }],
        });
        state.queryCollection.mockResolvedValue({
            hashes: [1, 2],
            metadata: [ev('e1', { score: 0.95 }), ev('e2', { score: 0.80 })],
        });

        const { events, coreFacts } = await retrieveEvents({
            searchText: 'Nora',
            keywordQuery: 'Nora',
            chatLength: 50,
            settings: {
                vector_backend: 'standard', eventbase_retrieval_top_k: 4, eventbase_core_facts_max: 4,
                _sceneBudget: { caps: { eventBase: 3000, recap: 3000, pins: 10, state: 3000, lore: 3000 } },
            },
            liveCollectionIds: [regKey],
            ownCollectionKey: regKey,
            additionalCandidates: [],
            skipLiveQuery: false,
        });

        expect(events.map(e => e.event_id).sort()).toEqual(['e1', 'e2']);
        expect(coreFacts).toEqual([]);
    });
});

describe('P0-3: Story State exports, interceptor clear, cut warning & full ingestion hook', () => {
    it('exports Story State helpers and onFullIngestionRun from vecttauri barrel', () => {
        expect(typeof vecttauriBarrel.onFullIngestionRun).toBe('function');
        expect(typeof vecttauriBarrel.getStoryStateRecord).toBe('function');
        expect(typeof vecttauriBarrel.getStoryStateText).toBe('function');
        expect(typeof vecttauriBarrel.setStoryStateText).toBe('function');
        expect(typeof vecttauriBarrel.undoStoryState).toBe('function');
    });

    it('clearInterceptorPrompts clears Story State and Core Facts slots too', () => {
        state.extensionPrompts[STORY_STATE_PROMPT_TAG] = { value: 'stale' };
        state.extensionPrompts[CORE_FACTS_PROMPT_TAG] = { value: 'stale' };
        state.extensionPrompts[EVENTBASE_PROMPT_TAG] = { value: 'stale' };
        state.extensionPrompts[SUMMARIZER_PROMPT_TAG] = { value: 'stale' };

        clearInterceptorPrompts({ position: 1, depth: 2 });

        expect(state.extensionPrompts[STORY_STATE_PROMPT_TAG].value).toBe('');
        expect(state.extensionPrompts[CORE_FACTS_PROMPT_TAG].value).toBe('');
        expect(state.extensionPrompts[EVENTBASE_PROMPT_TAG].value).toBe('');
        expect(state.extensionPrompts[SUMMARIZER_PROMPT_TAG].value).toBe('');
    });

    it('memory-cut-warning warns when Core Facts or Story State block is left out of prompt', async () => {
        state.extensionPrompts[CORE_FACTS_PROMPT_TAG] = { value: '<CoreFacts>Fact 1</CoreFacts>' };
        state.extensionPrompts[STORY_STATE_PROMPT_TAG] = { value: '<VectTauriStoryState>State 1</VectTauriStoryState>' };

        const listeners = state.listeners.generate_after_data || [];
        expect(listeners.length).toBeGreaterThan(0);
        for (const fn of listeners) fn({ prompt: [{ role: 'user', content: 'hi' }] }, false);
        await new Promise(r => setTimeout(r, 0));

        expect(globalThis.toastr.warning).toHaveBeenCalled();
        expect(state.log.warn.mock.calls.at(-1)[0]).toContain('Core Facts');
        expect(state.log.warn.mock.calls.at(-1)[0]).toContain('Story State');
    });

    it('runEventBaseIngestion calls onFullIngestionRun after a successful full manual ingestion', async () => {
        const spy = vi.spyOn(vecttauriBarrel, 'onFullIngestionRun').mockResolvedValue({ status: 'updated' });
        state.extractEvents.mockResolvedValue([ev('evt-manual')]);
        const messages = [{ mes: 'm1', is_user: true }, { mes: 'm2', is_user: false }];

        await runEventBaseIngestion({
            messages,
            chatUUID: 'uuid-h0',
            settings: { vector_backend: 'standard', story_state_enabled: true, eventbase_window_size: 2 },
            isAutoSync: false,
            skipTipFallback: true,
        });
        await new Promise(r => setTimeout(r, 0));

        expect(spy).toHaveBeenCalledWith(expect.objectContaining({
            uuid: 'uuid-h0',
            messages,
        }));
        spy.mockRestore();
    });
});

describe('H0.2: StoryArc session cache', () => {
    it('listStoryEvents caches per collectionId until invalidated', async () => {
        state.listChunks.mockResolvedValue({ items: [{ hash: 1, text: 'ev1', metadata: { eventbase: true } }] });

        const first = await listStoryEvents('qdrant:vf_eventbase_c1', {});
        const second = await listStoryEvents('qdrant:vf_eventbase_c1', {});
        expect(state.listChunks).toHaveBeenCalledTimes(1);
        expect(second).toBe(first);

        invalidateStoryEventsCache('vf_eventbase_c1');
        await listStoryEvents('qdrant:vf_eventbase_c1', {});
        expect(state.listChunks).toHaveBeenCalledTimes(2);
    });
});

describe('P2-2: callLlmForJson balanced JSON extraction fallback', () => {
    it('extracts balanced JSON object or array surrounded by prose and ignores braces inside strings', async () => {
        state.postChatCompletion.mockResolvedValueOnce({
            content: 'Sure! Here is the plan:\n{"queries": ["find {key} now"], "rationale": "ok"}\nGood luck!',
            usage: { total_tokens: 10 },
        });
        const obj = await callLlmForJson({
            systemPrompt: 'sys',
            userMessage: 'usr',
            llmConnection: { provider: 'openrouter', model: 'm' },
            timeoutMs: 5000,
            maxTokens: 500,
            feature: 'agent',
        });
        expect(obj).toEqual({ queries: ['find {key} now'], rationale: 'ok' });

        state.postChatCompletion.mockResolvedValueOnce({
            content: '[Note] Output:\n[{"event_id": "e1"}]',
            usage: { total_tokens: 5 },
        });
        const arr = await callLlmForJson({
            systemPrompt: 'sys',
            userMessage: 'usr',
            llmConnection: { provider: 'openrouter', model: 'm' },
            timeoutMs: 5000,
            maxTokens: 500,
            feature: 'storyarc',
        });
        expect(arr).toEqual([{ event_id: 'e1' }]);
    });
});
