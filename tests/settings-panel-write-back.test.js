/**
 * Every settings panel handler runs Object.assign(extension_settings.vecttauri, settings).
 * That line must never undo what other code stored since the page loaded.
 *
 * These tests run VectFox's real start-up in src/index.js and hand the object it gives
 * the panel to that same line. They also check that start-up deletes the settings only
 * ChunkBase read, and every per-chunk metadata key, before the defaults go in; the
 * connection defaults it fills in: a new install's LLM consumers and embedding start on a
 * SillyTavern profile, none chosen, and an existing install keeps the provider it saved
 * (connection plan §1, §3); that start-up schedules the one-time notice on manual
 * OpenRouter and vLLM with the store itself, unshown on an install that never saw it (row N1);
 * that it hands the LLM calls the public API's marker for VectFox's own requests, its switch off on a new install
 * (U1); that Search memory on each reply starts on, for a new install and one that saved none (§3.6 of
 * InternalProject/Vectfox/plans/slash-commands.md); that it hands LoreBase's notification of a changed book the public API's announcement (W4 of
 * InternalProject/Vectfox/plans/executed/public-api-writes.md); that it hands the panel's PublicAPI page the public API's
 * answers to other extensions' writes, with Suppress all warnings off on a new install (W7); that it hands story
 * order the public API's message sources (H4); and that it registers VectFox's slash commands once (C1 of
 * InternalProject/Vectfox/plans/slash-commands.md).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const { panel, boot } = vi.hoisted(() => ({
    panel: { settings: null, noticeSettings: null, callbacks: null },
    // Faults the boot harness can switch on per loadPage: the flags live here, outside the mocked
    // modules, so vi.resetModules() cannot lose them between setting one and running start-up.
    boot: { mountSettingsPanelThrows: false, saveSettingsRejects: false },
}));

vi.mock('../src/features/vecttauri/index.js', () => ({ rewindStoryState: vi.fn() }));
vi.mock('../src/sillytavern/popup.js', () => ({ noticePopup: vi.fn() }));
vi.mock('../src/sillytavern/settings.js', () => ({
    extension_settings: {},
    saveSettingsDebounced: vi.fn(),
    saveSettings: vi.fn(async () => {
        if (boot.saveSettingsRejects) throw new Error('settings save exploded');
    }),
}));
vi.mock('../src/sillytavern/itemized-prompts.js', () => ({ itemizedPrompts: [] }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('../src/sillytavern/chat.js', () => ({
    getContext: vi.fn(() => ({})),
    getCurrentChatId: vi.fn(() => null),
    chat_metadata: {},
}));
vi.mock('../src/sillytavern/events.js', () => ({
    eventSource: { on: vi.fn() },
    event_types: { MESSAGE_DELETED: 'message_deleted' },
}));
vi.mock('../src/sillytavern/prompt-injection.js', () => ({
    extension_prompt_roles: { SYSTEM: 0 },
    extension_prompt_types: { IN_CHAT: 1 },
}));
vi.mock('../src/sillytavern/extension-runtime.js', () => ({
    debounce: callback => callback,
    debounce_timeout: { relaxed: 1 },
}));
vi.mock('../src/sillytavern/user.js', () => ({ accountPersonaNames: () => ['Wren'], getCurrentUserHandle: () => 'wren' }));
vi.mock('../src/features/collections/index.js', () => ({
    accountHandlesOf: () => new Set(['wren']),
    isCollectionOfAccount: () => true,
    followChatRenameOfCollections: vi.fn(),
    migrateOldEnabledKeys: () => ({ migrated: 0 }),
    cleanupCorruptedCollections: vi.fn(),
    registerCollection: vi.fn(),
    setDeletedOrImportedCollectionCleanup: vi.fn(),
    setEventBaseWindowsForExport: vi.fn(),
}));
vi.mock('../src/features/eventbase/index.js', () => ({
    LINK_PARALLEL_CALLS_DEFAULT: 3,
    clearCachesForDeletedOrImportedCollection: vi.fn(),
    followCollectionInUse: vi.fn(),
    refreshWorldInfoEntryDepthCache: vi.fn(),
    planSceneBudget: vi.fn(() => null),
    runEventBaseReplyStep: vi.fn(),
    withSceneBudget: vi.fn(settings => settings),
    noteUserMessageSent: vi.fn(), noteMessagesDeleted: vi.fn(), noteChatCreated: vi.fn(), resetNewChatStart: vi.fn(),
    noticeBranchWithoutCollection: vi.fn(),
    runAutoSync: vi.fn(),
    setEventBaseListeners: vi.fn(),
    setMemoryCutWarning: vi.fn(),
    showNoCollectionInUse: vi.fn(),
    windowsReadForExport: vi.fn(),
}));
vi.mock('../src/features/vector-backend/index.js', () => ({
    // The real slots (src/features/vector-backend/builtin-credentials.js), so a fixture carrying a
    // legacy key proves the boot path remembered it into the slot the built-in transport reads.
    KEY_SLOTS: Object.freeze({
        openrouter: 'api_key_openrouter', custom: 'api_key_custom', vllm: 'api_key_vllm',
        electronhub: 'api_key_electronhub', qdrant: 'api_key_qdrant', jev: 'vecttauri_jev_key',
    }),
    rememberBuiltinKey: vi.fn(async () => {}),
    clearCollectionMetadataCache: vi.fn(),
    noticeQdrantFailure: vi.fn(),
    setInsertedCollectionRegistrar: vi.fn(),
    setPurgedCollectionListener: vi.fn(),
}));
vi.mock('../src/features/llm-provider/index.js', () => ({
    configureSpending: vi.fn(), setLlmCallFinishedListener: vi.fn(),
    setOwnRequestMarker: vi.fn(),
}));
vi.mock('../src/shared/api-keys.js', () => ({
    // No fixture below carries a legacy embedding key field, so the real capture returns [] for this store.
    captureLegacyEmbeddingKeyCopies: vi.fn(() => []),
    migrateLegacyApiKeys: vi.fn(),
}));
vi.mock('../src/app/network-startup.js', () => ({
    runNetworkStartup: vi.fn(),
}));
vi.mock('../src/features/settings-panel/index.js', () => ({
    mountSettingsPanel: vi.fn((_containerId, settings, callbacks) => {
        panel.settings = settings; panel.callbacks = callbacks;
        if (boot.mountSettingsPanelThrows) throw new Error('settings panel exploded');
    }),
    mountWandMenu: vi.fn(),
    refreshAutoSyncCheckbox: vi.fn(),
    scheduleManualConnectionNotice: (settings) => { panel.noticeSettings = settings; },
}));
vi.mock('../src/features/reply-lore/index.js', () => ({
    initializeReplyLore: vi.fn(),
}));
vi.mock('../src/features/slash-commands/index.js', () => ({
    registerSlashCommands: vi.fn(),
}));
vi.mock('../src/features/public-api/index.js', () => ({
    announceCollectionInUseChanged: vi.fn(),
    announceEntityLoreChanged: vi.fn(),
    announceEventBaseEventsRemoved: vi.fn(),
    announceEventBaseRunEnded: vi.fn(),
    announceLlmCallFinished: vi.fn(),
    announceLoreBookChanged: vi.fn(),
    announcePublicApiReady: vi.fn(async () => {}),
    announcePurgedCollection: vi.fn(),
    areWriteQuestionsSuppressed: vi.fn(),
    askMessageSources: vi.fn(),
    askWriteGroupQuestion: vi.fn(),
    denyWriteGroup: vi.fn(),
    listWriteAnswers: vi.fn(),
    markOwnRequestWhenSwitchedOn: vi.fn(),
    onWriteAnswersChange: vi.fn(),
    publishPublicApi: vi.fn(),
}));
vi.mock('../src/shared/chat-messages.js', async importOriginal => ({ ...(await importOriginal()), setMessageSource: vi.fn() }));
vi.mock('../src/features/database-browser/index.js', () => ({
    initializeDatabaseBrowser: vi.fn(),
}));
vi.mock('../src/features/lorebase/index.js', () => ({
    KEY_CALLS_AT_ONCE_DEFAULT: 6,
    LORE_BUDGET_DEFAULT: 4000,
    PICK_LIMIT_DEFAULT: 6,
    initializeLoreBase: vi.fn(),
    onLoreBookChange: vi.fn(),
    prepareLoreBesideRetrieval: vi.fn(async () => {}),
}));
vi.mock('../src/features/entity-lore/index.js', () => ({
    ENTITY_LORE_SETTING: { enabled: 'entity_lore_enabled', writeAtEvents: 'entity_lore_write_at_events', catchUpEveryEvents: 'entity_lore_catch_up_every_events', maxTokens: 'entity_lore_max_tokens' },
    CATCH_UP_EVERY_EVENTS: { default: 30 },
    WRITE_AT_EVENTS: { default: 10 },
    ENTITY_LORE_MAX_TOKENS: { default: 14000, min: 2000, max: 32000 },
    onEntityLoreChange: vi.fn(),
    onEntityNameSplit: vi.fn(),
    onEntityNamesMerged: vi.fn(),
    onEventBaseRunEnded: vi.fn(),
}));
vi.mock('../src/features/living-lore/index.js', () => ({
    CHECK_EVERY_EVENTS: { default: 10 },
    checkLivingEvidenceSoon: vi.fn(),
    checkLivingLoreAfterEventBase: vi.fn(),
    initializeLivingLoreScan: vi.fn(),
}));
vi.mock('../src/features/keyword-search/index.js', () => ({
    CJK_TOKENIZER_MODES: { intl: 'intl', jieba: 'jieba', jieba_tw: 'jieba_tw' },
    setCjkTokenizerMode: vi.fn(),
    ensureJiebaTokenizerLoaded: vi.fn(async () => true),
    ensureJiebaTwLoaded: vi.fn(async () => true),
}));

const LIVE_COLLECTION = 'qdrant:vf_eventbase_qdrant_persona_story_chat-uuid';
const NEW_COLLECTION = 'qdrant:vf_eventbase_qdrant_persona_other-story_other-uuid';
const ORPHAN_COLLECTION = 'qdrant:vf_lorebook_qdrant_persona_story_1';
const THIS_CHAT = 'Story - this chat';
const EARLIER_CHAT = 'Story - earlier chat';

/** Loads the page: the store as it came from settings.json, then VectFox's real start-up.
 * `faults` switches on a boot fault the mocked subsystem honours (see `boot` above); unset flags stay off. */
async function loadPage(storedSettings, faults = {}) {
    vi.resetModules();
    panel.settings = null;
    panel.noticeSettings = null;
    panel.callbacks = null;
    boot.mountSettingsPanelThrows = faults.mountSettingsPanelThrows ?? false;
    boot.saveSettingsRejects = faults.saveSettingsRejects ?? false;

    let runStartUp = null;
    vi.stubGlobal('window', {});
    vi.stubGlobal('jQuery', (callback) => { runStartUp = callback; });

    const { extension_settings } = await import('../src/sillytavern/settings.js');
    extension_settings.vecttauri = storedSettings;

    await import('../src/index.js');
    await runStartUp();

    const metadata = await import('../src/features/collections/collection-metadata.js');
    const changeAnySetting = () => Object.assign(extension_settings.vecttauri, panel.settings);
    return { extension_settings, metadata, changeAnySetting };
}

describe('settings panel write-back', () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
    });

    it('keeps a lock set after the page loaded when a setting changes', async () => {
        const { metadata, changeAnySetting } = await loadPage({
            collections: { [LIVE_COLLECTION]: { lockedToChatIds: [EARLIER_CHAT] } },
        });

        metadata.setCollectionLock(LIVE_COLLECTION, THIS_CHAT);
        expect(metadata.isCollectionLockedToChat(LIVE_COLLECTION, THIS_CHAT)).toBe(true);

        changeAnySetting();

        expect(metadata.isCollectionLockedToChat(LIVE_COLLECTION, THIS_CHAT)).toBe(true);
        expect(metadata.isCollectionLockedToChat(LIVE_COLLECTION, EARLIER_CHAT)).toBe(true);
    });

    it('keeps metadata created and removed after the page loaded when a setting changes', async () => {
        const { extension_settings, metadata, changeAnySetting } = await loadPage({
            collections: { [LIVE_COLLECTION]: {}, [ORPHAN_COLLECTION]: {} },
        });

        metadata.ensureCollectionMeta(NEW_COLLECTION);
        metadata.cleanupOrphanedMeta([LIVE_COLLECTION, NEW_COLLECTION]);

        changeAnySetting();

        const collections = extension_settings.vecttauri.collections;
        expect(collections[NEW_COLLECTION]).toBeDefined();
        expect(collections[ORPHAN_COLLECTION]).toBeUndefined();
    });

    it('keeps a lock set after a setting changed, then a second change', async () => {
        const { metadata, changeAnySetting } = await loadPage({
            collections: { [LIVE_COLLECTION]: {} },
        });

        changeAnySetting();
        metadata.setCollectionLock(LIVE_COLLECTION, THIS_CHAT);
        changeAnySetting();

        expect(metadata.isCollectionLockedToChat(LIVE_COLLECTION, THIS_CHAT)).toBe(true);
    });

    it('keeps a lock when the store held no collections at page load', async () => {
        const { metadata, changeAnySetting } = await loadPage({});

        metadata.setCollectionLock(LIVE_COLLECTION, THIS_CHAT);
        changeAnySetting();

        expect(metadata.isCollectionLockedToChat(LIVE_COLLECTION, THIS_CHAT)).toBe(true);
    });

    it('keeps a value other code wrote straight to the store when a setting changes', async () => {
        const { extension_settings, changeAnySetting } = await loadPage({ eventbase_window_size: 2 });

        extension_settings.vecttauri.eventbase_window_size = 6;
        changeAnySetting();

        expect(extension_settings.vecttauri.eventbase_window_size).toBe(6);
    });

    it('keeps a collection registry that discovery replaced when a setting changes', async () => {
        const { extension_settings, changeAnySetting } = await loadPage({ vecttauri_collection_registry: [LIVE_COLLECTION] });

        extension_settings.vecttauri.vecttauri_collection_registry = [LIVE_COLLECTION, NEW_COLLECTION];
        changeAnySetting();

        expect(extension_settings.vecttauri.vecttauri_collection_registry).toContain(NEW_COLLECTION);
    });

    it('gives a stored value priority over its default, and a missing one the default', async () => {
        await loadPage({ query: 4 });

        expect(panel.settings.query).toBe(4);
        expect(panel.settings.depth).toBe(2);
        expect(panel.settings.story_arc_link_parallel_calls).toBe(3);
    });

    it('lets a migration read a saved key before the defaults go in', async () => {
        const { extension_settings } = await loadPage({ source: 'cohere' });

        expect(extension_settings.vecttauri.embedding_provider).toBe('cohere');
        expect(extension_settings.vecttauri.source).toBeUndefined();
    });

    it('protects Story State immediately on a deletion even with the master switch off', async () => {
        await loadPage({ enabled: false });
        const { eventSource } = await import('../src/sillytavern/events.js');
        const { rewindStoryState } = await import('../src/features/vecttauri/index.js');
        for (const [type, handle] of eventSource.on.mock.calls) {
            if (type === 'message_deleted') handle();
        }
        expect(rewindStoryState).toHaveBeenCalledWith(panel.settings);
    });

    it('enables continuity once, preserves mixed choices and respects a later opt-out', async () => {
        await loadPage({ eventbase_memory_tiers: false, eventbase_consolidate_memories: false,
            eventbase_thread_recall: true, eventbase_date_recall: false });
        expect(panel.settings).toMatchObject({
            eventbase_memory_tiers: true, eventbase_consolidate_memories: true,
            eventbase_context_profile: true, eventbase_scene_budget: true,
            eventbase_thread_recall: true, eventbase_date_recall: false,
            eventbase_state_hints: true, eventbase_character_evolution: true,
            eventbase_auto_backup: false, eventbase_branch_isolation: false,
            eventbase_sensory_memory: false, eventbase_simple_profile_id: '',
        });
        await loadPage({ ...panel.settings, eventbase_memory_tiers: false, eventbase_consolidate_memories: false });
        expect(panel.settings.eventbase_memory_tiers).toBe(false);
        expect(panel.settings.eventbase_consolidate_memories).toBe(false);
    });

    it('forces native rerank off at start-up on an inherited install that saved it on, once', async () => {
        const appliedBefore = [
            'summarizer-injection-count-15', 'ghosting-keep-recent-1', 'injection-position-in-chat', 'injection-depth-2',
            'eventbase-extraction-prompt-built-in',
        ];
        const { extension_settings } = await loadPage({
            eventbase_native_rerank: true, query: 4, forced_setting_values_applied: [...appliedBefore],
        });

        expect(panel.settings.eventbase_native_rerank).toBe(false);
        expect(extension_settings.vecttauri.eventbase_native_rerank).toBe(false);
        expect(panel.settings.query).toBe(4);
        expect(extension_settings.vecttauri.forced_setting_values_applied)
            .toEqual([...appliedBefore, 'eventbase-native-rerank-off']);

        // Recorded now: a manual re-enable in the panel survives the next start-up untouched.
        await loadPage({
            eventbase_native_rerank: true, query: 4,
            forced_setting_values_applied: [...appliedBefore, 'eventbase-native-rerank-off'],
        });
        expect(panel.settings.eventbase_native_rerank).toBe(true);
    });

    it('deletes the settings only ChunkBase read, and each per-chunk metadata key, keeping the rest', async () => {
        const { extension_settings } = await loadPage({
            top_k: 25, score_threshold: 0.25, reformat_provider: 'openrouter', custom_stopwords: 'the, a',
            vectfox_chunk_meta_1042: { keywords: ['gate'] }, query: 4,
        });

        for (const key of ['top_k', 'score_threshold', 'reformat_provider', 'custom_stopwords', 'vectfox_chunk_meta_1042']) {
            expect(extension_settings.vecttauri, key).not.toHaveProperty(key);
        }
        expect(extension_settings.vecttauri.query).toBe(4);
    });
});

describe('connection defaults at start-up', () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
    });

    it('starts a new install\'s EventBase model, StoryArc and embedding on a SillyTavern profile, none chosen, and Agent Mode on the EventBase model', async () => {
        const { extension_settings } = await loadPage({});
        expect(extension_settings.vecttauri).toMatchObject({
            chat_provider: 'connection_profile', chat_connection_profile_id: '',
            story_arc_link_provider: 'connection_profile', story_arc_link_connection_profile_id: '',
            agent_provider: '', agent_connection_profile_id: '',
            embedding_provider: 'custom', embedding_connection_profile_id: '',
        });
        // Memory-aware extraction is opt-in: a new install extracts as before.
        expect(extension_settings.vecttauri.eventbase_memory_aware_extraction).toBe(false);
        // No consumer reads an Auto-Reformat connection, so a new install has none.
        expect(Object.keys(extension_settings.vecttauri).filter(key => key.startsWith('reformat_'))).toEqual([]);
    });

    it('schedules the notice on manual OpenRouter and vLLM with the store itself, unshown on an install that never saw it', async () => {
        const { extension_settings } = await loadPage({ chat_provider: 'openrouter' });
        expect(panel.noticeSettings).toBe(extension_settings.vecttauri);
        expect(extension_settings.vecttauri.has_shown_manual_connection_retirement_notice).toBe(false);
    });

    it('keeps the providers an existing install saved', async () => {
        const saved = { chat_provider: 'openrouter', story_arc_link_provider: 'vllm', embedding_provider: 'transformers' };
        const { extension_settings } = await loadPage(saved);
        expect(extension_settings.vecttauri).toMatchObject(saved);
    });

    it('starts LoreBase call timeout at 30 seconds on a new install, and keeps a saved timeout', async () => {
        expect((await loadPage({})).extension_settings.vecttauri.lorebase_timeout_ms).toBe(30000);
        expect((await loadPage({ lorebase_timeout_ms: 90000 })).extension_settings.vecttauri.lorebase_timeout_ms).toBe(90000);
    });

    it("starts Entity-Lore's Max tokens at 14,000 on a new install and on one that uses Entity-Lore already, and keeps an install's saved tokens", async () => {
        expect((await loadPage({})).extension_settings.vecttauri.entity_lore_max_tokens).toBe(14000);
        expect((await loadPage({ entity_lore_enabled: true, entity_lore_write_at_events: 5 })).extension_settings.vecttauri.entity_lore_max_tokens).toBe(14000);
        expect((await loadPage({ entity_lore_max_tokens: 24000 })).extension_settings.vecttauri.entity_lore_max_tokens).toBe(24000);
    });

    it('starts Events at once at 3 on a new install, and keeps a saved value', async () => {
        expect((await loadPage({})).extension_settings.vecttauri.story_arc_link_parallel_calls).toBe(3);
        expect((await loadPage({ story_arc_link_parallel_calls: 6 })).extension_settings.vecttauri.story_arc_link_parallel_calls).toBe(6);
    });
});

describe('the mark on VectFox\'s own requests at start-up', () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
    });

    it('hands the LLM calls the public API\'s marker, which marks only while the PublicAPI page\'s switch is on', async () => {
        await loadPage({});
        const { setOwnRequestMarker } = await import('../src/features/llm-provider/index.js');
        const { markOwnRequestWhenSwitchedOn } = await import('../src/features/public-api/index.js');
        expect(setOwnRequestMarker).toHaveBeenCalledWith(markOwnRequestWhenSwitchedOn);
    });

    it('starts the switch off on a new install, and keeps an install\'s saved switch', async () => {
        expect((await loadPage({})).extension_settings.vecttauri.own_request_mark_enabled).toBe(false);
        expect((await loadPage({ own_request_mark_enabled: true })).extension_settings.vecttauri.own_request_mark_enabled).toBe(true);
    });

    it('starts Search memory on each reply on for an install that saved none, and keeps an install\'s saved switch', async () => {
        expect((await loadPage({})).extension_settings.vecttauri.should_search_eventbase_on_reply).toBe(true);
        expect((await loadPage({ should_search_eventbase_on_reply: false })).extension_settings.vecttauri.should_search_eventbase_on_reply).toBe(false);
    });

    it("starts the blocks' Role on System on a new install and on one that chose its Position already, and keeps an install's saved role", async () => {
        expect((await loadPage({})).extension_settings.vecttauri.injection_role).toBe(0);
        expect((await loadPage({ position: 1, depth: 4 })).extension_settings.vecttauri.injection_role).toBe(0);
        expect((await loadPage({ injection_role: 1 })).extension_settings.vecttauri.injection_role).toBe(1);
    });
});

describe("the PublicAPI page's writes card at start-up", () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
    });

    it("hands the settings panel the public API's answers to other extensions' writes and its reader of Suppress all warnings", async () => {
        await loadPage({});
        const publicApi = await import('../src/features/public-api/index.js');
        expect(panel.callbacks.publicApiWrites).toEqual({
            listWriteAnswers: publicApi.listWriteAnswers,
            denyWriteGroup: publicApi.denyWriteGroup,
            askWriteGroupQuestion: publicApi.askWriteGroupQuestion,
            onWriteAnswersChange: publicApi.onWriteAnswersChange,
            areWriteQuestionsSuppressed: publicApi.areWriteQuestionsSuppressed,
        });
    });

    it('starts Suppress all warnings off on a new install, and keeps an install\'s saved switch', async () => {
        expect((await loadPage({})).extension_settings.vecttauri.public_api_write_questions_suppressed).toBe(false);
        expect((await loadPage({ public_api_write_questions_suppressed: true })).extension_settings.vecttauri.public_api_write_questions_suppressed).toBe(true);
    });
});

describe("LoreBase's changed books at start-up", () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
    });

    it("hands LoreBase's notification of a changed book the public API's announcement, which sends it on as vectfox_lorebase_book_changed", async () => {
        await loadPage({});
        const { onLoreBookChange } = await import('../src/features/lorebase/index.js');
        const { announceLoreBookChanged } = await import('../src/features/public-api/index.js');
        expect(onLoreBookChange).toHaveBeenCalledWith(announceLoreBookChanged);
    });
});

describe("Entity-Lore's changes at start-up", () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
    });

    it("hands Entity-Lore's notification of a changed chat the public API's announcement, which sends it on as vectfox_entitylore_changed", async () => {
        await loadPage({});
        const { onEntityLoreChange } = await import('../src/features/entity-lore/index.js');
        const { announceEntityLoreChanged } = await import('../src/features/public-api/index.js');
        expect(onEntityLoreChange).toHaveBeenCalledWith(announceEntityLoreChanged);
    });
});

describe('the events deleted or corrected, at start-up', () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
    });

    it('are told to the living lorebook, the deleted ones even when the public API fails', async () => {
        await loadPage({});
        const { setEventBaseListeners } = await import('../src/features/eventbase/index.js');
        const { checkLivingEvidenceSoon } = await import('../src/features/living-lore/index.js');
        const { announceEventBaseEventsRemoved } = await import('../src/features/public-api/index.js');
        const { onEventsRemoved, onEventCorrected } = vi.mocked(setEventBaseListeners).mock.calls.at(-1)[0];
        vi.mocked(checkLivingEvidenceSoon).mockClear();
        vi.mocked(announceEventBaseEventsRemoved).mockImplementationOnce(() => { throw new Error('no listener'); });
        expect(() => onEventsRemoved('harbor', ['evt-gate'])).toThrow('no listener');
        onEventCorrected('harbor');
        expect(vi.mocked(checkLivingEvidenceSoon).mock.calls).toEqual([['harbor'], ['harbor']]);
    });
});

describe('the message sources at start-up', () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
    });

    it('hands story order the public API\'s message sources, so a summary another extension answers for reads as its messages', async () => {
        await loadPage({});
        const { setMessageSource } = await import('../src/shared/chat-messages.js');
        const { askMessageSources } = await import('../src/features/public-api/index.js');
        expect(setMessageSource).toHaveBeenCalledWith(askMessageSources);
    });
});

describe('the slash commands at start-up', () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
    });

    it('registers VectFox\'s slash commands once', async () => {
        const { registerSlashCommands } = await import('../src/features/slash-commands/index.js');
        registerSlashCommands.mockClear();
        await loadPage({});
        expect(registerSlashCommands).toHaveBeenCalledTimes(1);
    });
});

describe('start-up fault isolation', () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
    });

    it('still announces ready and runs later steps when mounting the settings panel throws', async () => {
        const { announcePublicApiReady } = await import('../src/features/public-api/index.js');
        announcePublicApiReady.mockClear();
        await loadPage({}, { mountSettingsPanelThrows: true });

        expect(announcePublicApiReady).toHaveBeenCalledTimes(1);
        // The notice step sits after the panel mount in start-up: it ran despite the throw.
        expect(panel.noticeSettings).not.toBeNull();
        const { log } = await import('../src/sillytavern/log.js');
        expect(log.error).toHaveBeenCalledWith(expect.stringContaining('mount-settings-panel'), expect.anything());
    });

    it('survives a migration saveSettings() rejection: the migration is in memory and ready is announced', async () => {
        // `source` triggers the embedding-provider rename, whose save is the rejecting one.
        const { announcePublicApiReady } = await import('../src/features/public-api/index.js');
        announcePublicApiReady.mockClear();
        const { extension_settings } = await loadPage({ source: 'cohere' }, { saveSettingsRejects: true });

        expect(extension_settings.vecttauri.embedding_provider).toBe('cohere');
        expect(panel.settings).not.toBeNull();
        expect(announcePublicApiReady).toHaveBeenCalledTimes(1);
    });

    it('remembers a legacy plaintext Qdrant key into the built-in slot after the key migration', async () => {
        await loadPage({ qdrant_api_key: '  legacy-qdrant-key  ' });

        const { KEY_SLOTS, rememberBuiltinKey } = await import('../src/features/vector-backend/index.js');
        expect(KEY_SLOTS.qdrant).toBe('api_key_qdrant');
        expect(rememberBuiltinKey).toHaveBeenCalledWith(KEY_SLOTS.qdrant, 'legacy-qdrant-key');
    });
});

describe('corrupted stored-settings shapes at start-up', () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
    });

    it('replaces a primitive settings root with an empty object and still boots on the defaults', async () => {
        const { extension_settings } = await loadPage('corrupted-root');

        expect(Array.isArray(extension_settings.vecttauri)).toBe(false);
        expect(typeof extension_settings.vecttauri).toBe('object');
        expect(panel.settings.enabled).toBe(true);
        expect(panel.settings.query).toBe(2);
        const { log } = await import('../src/sillytavern/log.js');
        expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('not a plain object'));
    });

    it('replaces an Array settings root with an empty object instead of losing named properties on save', async () => {
        const { extension_settings } = await loadPage(['stray']);

        expect(Array.isArray(extension_settings.vecttauri)).toBe(false);
        expect(extension_settings.vecttauri).not.toHaveProperty('0');
        expect(panel.settings.query).toBe(2);
    });

    it('resets a non-object collections map to an empty object', async () => {
        const { extension_settings } = await loadPage({ collections: 'corrupted-collections' });

        expect(extension_settings.vecttauri.collections).toEqual({});
        expect(panel.settings.collections).toEqual({});
    });

    it('treats a present-but-unreadable forced-values record as applied: no destructive push replays over the user prompt', async () => {
        const { extension_settings } = await loadPage({
            eventbase_custom_prompt: 'My own extraction prompt',
            summarizer_injection_count: 99,
            forced_setting_values_applied: 'corrupted-record',
        });

        expect(extension_settings.vecttauri.eventbase_custom_prompt).toBe('My own extraction prompt');
        expect(extension_settings.vecttauri.summarizer_injection_count).toBe(99);
        expect(Array.isArray(extension_settings.vecttauri.forced_setting_values_applied)).toBe(true);
        const { log } = await import('../src/sillytavern/log.js');
        expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('forced_setting_values_applied'));
    });
});
