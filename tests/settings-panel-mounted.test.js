/**
 * @vitest-environment jsdom
 *
 * The settings panel mounted for real (src/features/settings-panel/settings-panel.js), its host modules and its other
 * cards stubbed: turning auto-sync on, then opening another chat while the catch-up runs, puts the collection in use in
 * the chat it was turned on in, and during a fork touches neither chat; the timeout and token boxes show the value saved once left; and a Story State update
 * keeps what the user typed in the note box meanwhile, in that chat or in another one opened since; and Save refuses a
 * note over its limit instead of cutting it; and a slow auto-sync or StoryArc status refresh answered after another chat
 * opened leaves the chat now open's view alone; and unchecking auto-sync while another chat opens turns it off in the
 * chat it was clicked in without touching the chat now open or Summarizer Injection; and Auto-link new events redraws
 * the StoryArc links line when the page is shown; and Rebuild from whole chat asks first with its call count; and Clear
 * note with no chat open says so instead of claiming a cleared note; and Events at once shows the saved value, is
 * clamped to 1–8 and saves a change.
 */
/* global document, HTMLElement -- this file runs under the jsdom environment */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import $ from 'jquery';

globalThis.$ = $;
globalThis.jQuery = $;
const h = vi.hoisted(() => ({ chat: 'Chat A', mainChat: null, lengths: { 'Chat A': 80, 'Chat B': 6 }, uuid: { 'Chat A': '11111111-1111-4111-8111-111111111111', 'Chat B': '22222222-2222-4222-8222-222222222222' }, release: null, store: { vecttauri: {} }, listeners: {}, notes: {}, finishUpdate: null, autoSyncStatusGate: null, storyCoverageGate: null }));
const stub = names => Object.fromEntries(names.map(n => [n, () => undefined]));
vi.mock('../../../../../script.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../../../../openai.js', () => ({ oai_settings: {} }));
vi.mock('../../../../textgen-settings.js', () => ({ textgen_types: {}, textgenerationwebui_settings: {} }));
vi.mock('../../../../utils.js', () => ({ getStringHash: () => 1 }));
vi.mock('../../../../extensions.js', () => ({ extension_settings: h.store, getContext: () => ({}) }));
vi.mock('../../../../tokenizers.js', () => ({ getTokenCountAsync: async () => 1 }));
vi.mock('../../../../world-info.js', () => new Proxy({}, { has: () => true, get: (_, k) => k === 'then' ? undefined : {} }));
vi.mock('../../../../user.js', () => ({ getCurrentUserHandle: () => 'sam' }));
vi.mock('../../../../constants.js', () => ({ MAX_INJECTION_DEPTH: 1000 }));
vi.mock('../../../../itemized-prompts.js', () => ({ itemizedPrompts: [] }));
vi.mock('../../../../popup.js', () => ({ Popup: class {}, POPUP_TYPE: {}, POPUP_RESULT: {} }));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {}, secret_state: {} }));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: h.store, saveSettingsDebounced: vi.fn(), saveSettings: vi.fn() }));
vi.mock('../src/sillytavern/log.js', () => ({ log: new Proxy({}, { get: (_, k) => k === 'then' ? undefined : () => {} }) }));
vi.mock('../src/sillytavern/chat.js', () => ({ getCurrentChatId: () => h.chat, getContext: () => ({ chatMetadata: { integrity: h.uuid[h.chat], ...(h.mainChat ? { main_chat: h.mainChat } : {}) }, chat: [] }), chat_metadata: { get integrity() { return h.uuid[h.chat]; } }, substituteParams: s => s }));
vi.mock('../src/sillytavern/events.js', () => ({ eventSource: { on: (name, handler) => { (h.listeners[name] ??= []).push(handler); }, removeListener: vi.fn(), makeLast: vi.fn() }, event_types: { CHAT_CHANGED: 'chat_changed', GENERATION_ENDED: 'generation_ended', GENERATION_STOPPED: 'generation_stopped' } }));
vi.mock('../src/sillytavern/generation.js', () => ({ get is_send_press() { return false; }, stopGeneration: vi.fn() }));
vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../src/sillytavern/popup.js', () => ({ choicePopup: vi.fn(async () => 'catch-up'), noticePopup: vi.fn(), confirmPopup: vi.fn(), openPanelPopup: vi.fn() }));
vi.mock('../src/shared/chat-messages.js', () => ({ storyMessages: () => Array.from({ length: h.lengths[h.chat] }, (_, i) => ({ mes: 'm' + i, name: 'x', is_user: i % 2 === 0 })), chatMessages: () => [] }));
vi.mock('../src/features/vector-backend/index.js', () => stub(['clearCollectionMetadataCache', 'clearEmbeddingCache', 'resetBackendHealth']));
vi.mock('../src/features/diagnostics/index.js', () => ({ getHealthPillHtml: () => '', refreshHealthPill: vi.fn(async () => {}) }));
vi.mock('../src/features/lorebase/index.js', () => ({ carryRepliesOf: () => 1, keyCallsAtOnceOf: () => 1 }));
vi.mock('../src/features/keyword-search/index.js', () => ({ CJK_TOKENIZER_MODES: {}, LANGUAGE_MODES: [], ...stub(['setCjkTokenizerMode', 'ensureJiebaTokenizerLoaded', 'ensureJiebaTwLoaded', 'getCjkTokenizerMode']) }));
vi.mock('../src/features/settings-panel/rp-options.js', () => ({ bindRpOptions() {}, rpOptionsMarkup: () => '' }));
vi.mock('../src/features/settings-panel/memory-profiles.js', () => stub(['editMemoryProfiles']));
vi.mock('../src/features/settings-panel/panel-shell.js', () => stub(['wireSettingsPanel']));
vi.mock('../src/features/settings-panel/action-page.js', () => stub(['wireActionPage']));
vi.mock('../src/features/settings-panel/connection-rows.js', () => stub(['wireConnectionRows']));
vi.mock('../src/features/settings-panel/api-key-boxes.js', () => ({ OPENROUTER_KEY_BOX: {}, QDRANT_KEY_BOX: {}, VLLM_KEY_BOX: {}, ...stub(['clearKeyBox', 'wireKeyBox']) }));
vi.mock('../src/features/settings-panel/autosync-collection-in-use.js', () => stub(['bindCollectionInUse']));
vi.mock('../src/features/settings-panel/publicapi-writes-card.js', () => stub(['bindPublicApiWritesCard', 'refreshPublicApiWritesCard']));
vi.mock('../src/features/settings-panel/entity-lore-card.js', () => stub(['bindEntityLoreCard', 'refreshEntityLoreCard']));
vi.mock('../src/features/settings-panel/living-lore-card.js', () => stub(['bindLivingLoreCard', 'refreshLivingLoreCard']));
vi.mock('../src/features/settings-panel/lorebase-accuracy-setting.js', () => stub(['bindLoreBaseAccuracy']));
vi.mock('../src/features/settings-panel/lorebase-books-card.js', () => stub(['bindLoreBaseBooksCard', 'refreshLoreBaseBooks', 'paintLoreBaseSwitch']));
vi.mock('../src/features/settings-panel/try-it-preset-card.js', () => stub(['bindTryItPreset']));
vi.mock('../src/features/settings-panel/lorebase-model-card.js', () => stub(['bindLoreBaseModelCard', 'refreshLoreBaseModelCard']));
vi.mock('../src/features/settings-panel/lorebase-tester-card.js', () => stub(['bindLoreBaseTester', 'refreshLoreBaseTester']));
vi.mock('../src/features/settings-panel/lorebase-bench-card.js', () => stub(['bindLoreBaseBench']));
vi.mock('../src/features/settings-panel/worldinfo-page-markup.js', () => ({ worldInfoPageMarkup: () => '<input id="VectFox_lorebase_timeout_ms" type="number" min="5000" max="300000">' }));
vi.mock('../src/features/settings-panel/chathistory-page-markup.js', () => ({ chatHistoryPageMarkup: () => '<input type=checkbox id=VectFox_autosync_enabled><textarea id=VectFox_story_state_text></textarea><button id=VectFox_story_state_update></button><button id=VectFox_story_state_save></button><button id=VectFox_story_state_rebuild></button><button id=VectFox_story_state_clear></button>' }));
vi.mock('../src/features/settings-panel/core-page-markup.js', () => ({ corePageMarkup: ({ minMs = 3000, maxMs = 120000 } = {}) => `<input id=VectFox_retrieval_timeout_ms type=number min=${minMs} max=${maxMs}><input type=checkbox id=VectFox_qdrant_multitenancy>` }));
vi.mock('../src/features/settings-panel/api-key-markup.js', () => ({ clearKeyButton: () => '', keyInput: () => '' }));
vi.mock('../src/shared/api-keys.js', () => new Proxy({}, { has: () => true, get: (_, k) => k === 'then' ? undefined : () => undefined }));
vi.mock('../src/shared/similharity-plugin.js', () => ({ checkPluginAvailable: async () => true, similharityStanding: () => ({}), getPluginProbe: () => ({}) }));

vi.mock('../src/features/collections/collection-loader.js', () => ({ getCollectionRegistry: () => h.registry ?? [h.keyA, h.keyB], collectionNameOf: k => k, getCollectionListing: () => h.listed.map(registryKey => ({ registryKey, isOwn: true })), registerCollection() {} }));
vi.mock('../src/features/eventbase/content-vectorizer.js', async (o) => {
    const actual = await o();
    return { ...actual, catchUpBeforeAutoSync: (...args) => h.catchUpBeforeAutoSync ? h.catchUpBeforeAutoSync(...args) : actual.catchUpBeforeAutoSync(...args) };
});
h.keyA = `qdrant:vf_eventbase_qdrant_sam_ana_${h.uuid['Chat A']}`;
h.keyB = `qdrant:vf_eventbase_qdrant_sam_bob_${h.uuid['Chat B']}`;
// The note's own limit and cut are the real ones: Save must not lose text to them.
vi.mock('../src/features/vecttauri/index.js', async () => {
    const { resolveStoryStateConfig, truncateAtLine, estimateRebuildCalls } = await vi.importActual('../src/features/vecttauri/story-state.js');
    return {
    resolveStoryStateConfig,
    estimateRebuildCalls,
    setStoryStateText: (uuid, text, maxChars) => (h.notes[uuid] = truncateAtLine(text, maxChars)),
    getStoryStateText: uuid => h.notes[uuid] ?? '', getStoryStateRecord: () => ({}), runStoryStateInjection: vi.fn(),
    updateStoryState: ({ uuid }) => new Promise(resolve => {
        h.finishUpdate = () => { h.notes[uuid] = `new note of ${uuid}`; resolve({ status: 'updated', message: 'Updated.' }); };
    }),
    rebuildStoryState: vi.fn(async ({ uuid }) => {
        h.notes[uuid] = `rebuilt note of ${uuid}`;
        return { status: 'updated', message: 'Rebuilt.' };
    }),
    clearStoryState: vi.fn(uuid => { if (uuid) h.notes[uuid] = ''; }),
    };
});

vi.mock('../src/features/eventbase/eventbase-fork.js', () => ({
    findEventBaseForkSource: vi.fn(async () => ({ source: { chatMessageCount: 80, sharedPrefixLength: 40, collectionId: 'parent' }, problem: null })),
    forkEventBaseFromSource: vi.fn(async () => ({ eventCount: 3 })),
}));
// The real EventBase answer unless a test holds one open, to answer it after another chat opened.
vi.mock('../src/features/eventbase/index.js', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        getChatAutoSyncStatus: (...args) => h.autoSyncStatusGate ? h.autoSyncStatusGate(actual.getChatAutoSyncStatus, args) : actual.getChatAutoSyncStatus(...args),
        readStoryLinkCoverage: (...args) => h.storyCoverageGate ? h.storyCoverageGate(actual.readStoryLinkCoverage, args) : actual.readStoryLinkCoverage(...args),
    };
});

const { findEventBaseForkSource, forkEventBaseFromSource } = await import('../src/features/eventbase/eventbase-fork.js');
const { choicePopup, confirmPopup } = await import('../src/sillytavern/popup.js');
const { mountSettingsPanel, refreshAutoSyncCheckbox } = await import('../src/features/settings-panel/settings-panel.js');
const { runStoryStateInjection, rebuildStoryState, clearStoryState } = await import('../src/features/vecttauri/index.js');
const meta = await import('../src/features/collections/collection-metadata.js');
const { readEventBaseProgress, stampAutoSyncMarker } = await import('../src/features/eventbase/eventbase-store.js');
const settle = () => new Promise(resolve => { setTimeout(resolve, 20); });

beforeEach(async () => {
    globalThis.toastr = { info: vi.fn(), warning: vi.fn(), error: vi.fn(), success: vi.fn() };
    h.chat = 'Chat A';
    h.mainChat = null;
    h.release = null;
    h.catchUpBeforeAutoSync = null;
    h.finishUpdate = null;
    h.autoSyncStatusGate = null;
    h.storyCoverageGate = null;
    h.listed = [h.keyA, h.keyB];
    h.registry = null;
    h.listeners = {};
    h.notes = { [h.uuid['Chat A']]: 'note A', [h.uuid['Chat B']]: 'note B' };
    h.store.vecttauri = { enabled: true, vector_backend: 'qdrant', collections: {} };
    document.body.innerHTML = '<div id="c"></div>';
    mountSettingsPanel('c', h.store.vecttauri, {});
    await settle();
});
afterEach(() => vi.clearAllMocks());

const openChat = async (name) => {
    h.chat = name;
    for (const handler of h.listeners.chat_changed ?? []) handler();
    await settle();
};

describe('another chat opened during the auto-sync catch-up', () => {
    it("puts the collection in use in the chat auto-sync was turned on in, with that chat's length", async () => {
        meta.setCollectionLock(h.keyA, 'Chat A');
        meta.setCollectionLock(h.keyB, 'Chat B');
        h.catchUpBeforeAutoSync = () => new Promise(r => { h.release = r; });
        $('#VectFox_autosync_enabled').prop('checked', true).trigger('input');
        await vi.waitFor(() => expect(h.release).toBeTruthy());
        h.chat = 'Chat B';
        h.release({ floor: 11 });
        await vi.waitFor(() => expect(readEventBaseProgress(h.keyA).autoSyncStartMarker).toBeDefined());
        expect(meta.isCollectionLockedToChat(h.keyA, 'Chat B')).toBe(false);
        expect(meta.isCollectionLockedToChat(h.keyB, 'Chat B')).toBe(true);
        expect(meta.isCollectionLockedToChat(h.keyA, 'Chat A')).toBe(true);
        expect(meta.isCollectionAutoSyncEnabled(h.keyA)).toBe(true);
        expect(readEventBaseProgress(h.keyA).autoSyncStartMarker).toBe(80);
    });

    it('reads nothing and turns nothing on when another chat was opened while the question was shown', async () => {
        meta.setCollectionLock(h.keyA, 'Chat A');
        meta.setCollectionLock(h.keyB, 'Chat B');
        // The question answers null when the chat changed under it (content-vectorizer.test.js holds that guard).
        h.catchUpBeforeAutoSync = async () => { h.chat = 'Chat B'; return null; };
        $('#VectFox_autosync_enabled').prop('checked', true).trigger('input');
        await vi.waitFor(() => expect(globalThis.toastr.info).toHaveBeenCalledWith(expect.stringContaining('Another chat was opened'), expect.anything()));
        await settle();
        expect(h.release).toBeNull(); // the catch-up, which reads the open chat with the model, never started
        expect(meta.isCollectionAutoSyncEnabled(h.keyA)).toBe(false);
        expect(meta.isCollectionAutoSyncEnabled(h.keyB)).toBe(false);
    });
});

describe('another chat opened during a fork', () => {
    const FOUND = { source: { chatId: 'Chat A', collectionId: 'parent', registryKey: 'qdrant:parent', name: 'Parent', isParentChats: true, isLockedHere: false, hasOwnCollections: false, eventCount: 80, matchedEventCount: 40, olderUnreadCount: 0, newerUnreadCount: 0 }, problem: null };
    const openChatB = () => { h.chat = 'Chat B'; };
    const turnOn = () => $('#VectFox_autosync_enabled').prop('checked', true).trigger('input');
    const expectChatsUntouched = () => {
        expect(meta.isCollectionAutoSyncEnabled(h.keyB)).toBe(false);
        expect(meta.isCollectionLockedToChat(h.keyB, 'Chat A')).toBe(false);
        expect(meta.isCollectionLockedToChat(h.keyA, 'Chat B')).toBe(false);
        expect(readEventBaseProgress(h.keyB)?.autoSyncStartMarker).toBeUndefined();
        expect($('#VectFox_autosync_enabled').prop('checked')).toBe(false);
        expect(globalThis.toastr.error).not.toHaveBeenCalled();
    };
    beforeEach(() => {
        h.listed = [h.keyB]; // Chat A, the branch, has no collection of its own yet
        meta.setCollectionLock(h.keyB, 'Chat B');
    });

    it('asks nothing and copies nothing when it was opened while the parent was looked up', async () => {
        findEventBaseForkSource.mockImplementationOnce(async () => { openChatB(); return FOUND; });
        turnOn();
        await vi.waitFor(() => expect(globalThis.toastr.info).toHaveBeenCalledWith(expect.stringContaining('Another chat was opened'), expect.anything()));
        expect(choicePopup).not.toHaveBeenCalled();
        expect(forkEventBaseFromSource).not.toHaveBeenCalled();
        expectChatsUntouched();
    });

    it("shows no fork problem of the chat it left in the one opened since", async () => {
        findEventBaseForkSource.mockImplementationOnce(async () => { openChatB(); return { source: null, problem: 'None is in use in its parent chat.' }; });
        turnOn();
        await vi.waitFor(() => expect(globalThis.toastr.info).toHaveBeenCalledWith(expect.stringContaining('Another chat was opened'), expect.anything()));
        expectChatsUntouched();
    });

    it('copies nothing when it was opened while the choice was shown', async () => {
        choicePopup.mockImplementationOnce(async () => { openChatB(); return 'copy'; });
        turnOn();
        await vi.waitFor(() => expect(globalThis.toastr.info).toHaveBeenCalledWith(expect.stringContaining('Another chat was opened'), expect.anything()));
        expect(forkEventBaseFromSource).not.toHaveBeenCalled();
        expectChatsUntouched();
    });

    it('turns auto-sync on in neither chat when it was opened during the copy, and says the copy is there', async () => {
        choicePopup.mockResolvedValueOnce('copy');
        forkEventBaseFromSource.mockImplementationOnce(async () => { openChatB(); return { eventCount: 3 }; });
        turnOn();
        await vi.waitFor(() => expect(globalThis.toastr.info).toHaveBeenCalledWith(expect.stringContaining('The events were copied into Chat A'), expect.anything()));
        expectChatsUntouched();
    });
});

describe('unchecking auto-sync when another chat opens meanwhile', () => {
    const statusOf = (key, name, count) => ({
        state: 'fully-vectorized', registryKey: key, collectionId: `vf_eventbase_chat_${name.toLowerCase()}`, collectionName: name,
        collections: [], isAutoSyncOn: true, chatMessageCount: count, commitBoundary: count - 2, unfinishedWindowCount: 0, readMessageCount: count,
    });

    it("turns it off in the chat it was clicked in, leaving the chat now open and Summarizer Injection alone", async () => {
        meta.setCollectionLock(h.keyA, 'Chat A');
        meta.setCollectionLock(h.keyB, 'Chat B');
        meta.setCollectionAutoSync(h.keyA, true);
        meta.setCollectionAutoSync(h.keyB, true);
        h.store.vecttauri.summarizer_injection_enabled = true;
        await stampAutoSyncMarker(h.keyA, h.store.vecttauri, { floor: 'chatLength' });
        expect(readEventBaseProgress(h.keyA).autoSyncStartMarker).toBe(80);

        h.autoSyncStatusGate = () => Promise.resolve(statusOf(h.keyA, 'Ana', 80));
        await refreshAutoSyncCheckbox(h.store.vecttauri);
        expect($('#VectFox_autosync_enabled').prop('checked')).toBe(true);

        // The uncheck's own status answer arrives after Chat B opened, as a chat left mid-probe answers.
        let calls = 0;
        let releaseStatus;
        h.autoSyncStatusGate = () => {
            if (calls++ === 0) return new Promise(resolve => { releaseStatus = resolve; });
            return Promise.resolve(statusOf(h.keyB, 'Bob', 6));
        };
        $('#VectFox_autosync_enabled').prop('checked', false).trigger('input');
        await vi.waitFor(() => expect(releaseStatus).toBeTruthy());
        h.chat = 'Chat B';
        releaseStatus({ state: 'no-chat' });
        await vi.waitFor(() => expect(meta.isCollectionAutoSyncEnabled(h.keyA)).toBe(false));
        await settle();

        expect(meta.isCollectionAutoSyncEnabled(h.keyB)).toBe(true);
        expect(readEventBaseProgress(h.keyA).autoSyncStartMarker).toBeUndefined();
        expect(h.store.vecttauri.summarizer_injection_enabled).toBe(true);
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
        expect(globalThis.toastr.info).toHaveBeenCalledWith(expect.stringContaining('Auto-sync was turned off in Chat A'), 'Auto-sync');
        expect($('#VectFox_autosync_enabled').prop('checked')).toBe(true);
    });

    it('still turns Summarizer Injection off when the chat stays open', async () => {
        meta.setCollectionLock(h.keyA, 'Chat A');
        meta.setCollectionAutoSync(h.keyA, true);
        h.store.vecttauri.summarizer_injection_enabled = true;
        h.autoSyncStatusGate = () => Promise.resolve(statusOf(h.keyA, 'Ana', 80));
        $('#VectFox_autosync_enabled').prop('checked', true);

        $('#VectFox_autosync_enabled').prop('checked', false).trigger('input');
        await vi.waitFor(() => expect(meta.isCollectionAutoSyncEnabled(h.keyA)).toBe(false));
        await settle();

        expect(h.store.vecttauri.summarizer_injection_enabled).toBe(false);
        expect(globalThis.toastr.info).not.toHaveBeenCalled();
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });
});

describe('the timeout and token boxes', () => {
    it.each([
        ['VectFox_retrieval_timeout_ms', 'retrieval_timeout_ms'],
        ['VectFox_lorebase_timeout_ms', 'lorebase_timeout_ms'],
        ['VectFox_agentic_timeout', 'agentic_retrieval_timeout_ms'],
        ['VectFox_agentic_query_timeout', 'agentic_retrieval_query_timeout_ms'],
        ['VectFox_agentic_max_tokens', 'agentic_retrieval_max_tokens'],
    ])('%s shows the value saved once left, and an emptied box keeps the last one', (id, key) => {
        const box = $(`#${id}`);
        const type = value => box.val(value).trigger('input').trigger('change');
        type('1');
        const lowest = h.store.vecttauri[key];
        expect(lowest).toBeGreaterThan(1);
        expect(box.val()).toBe(String(lowest));
        type('99999999');
        const highest = h.store.vecttauri[key];
        expect(box.val()).toBe(String(highest));
        type('');
        expect(h.store.vecttauri[key]).toBe(highest);
        expect(box.val()).toBe(String(highest));
    });

    it('shows LoreBase call timeout at its 30 s default until one is saved', () => {
        expect($('#VectFox_lorebase_timeout_ms').val()).toBe('30000');
        const box = $('#VectFox_lorebase_timeout_ms');
        box.val('45000').trigger('input').trigger('change');
        expect(h.store.vecttauri.lorebase_timeout_ms).toBe(45000);
        expect(box.val()).toBe('45000');
    });
});

describe('One shared collection', () => {
    const box = () => $('#VectFox_qdrant_multitenancy');
    const ask = async () => {
        box().prop('checked', true).trigger('change');
        await vi.waitFor(() => expect(confirmPopup).toHaveBeenCalled());
    };

    it('asks before turning it on, naming the per-chat collections and that nothing is deleted', async () => {
        confirmPopup.mockResolvedValueOnce(true);
        await ask();
        const [lines, options] = confirmPopup.mock.calls[0];
        const text = lines.map(line => line.text).join(' ');
        expect(text).toContain('Turn on One shared collection?');
        expect(text).toContain('no longer be read');
        expect(text).toContain('Nothing is deleted');
        expect(text).toContain('back off to read the per-chat collections again');
        expect(options).toMatchObject({ okButton: 'Turn it on', cancelButton: 'Cancel' });
        await vi.waitFor(() => expect(h.store.vecttauri.qdrant_multitenancy).toBe(true));
        expect(box().prop('checked')).toBe(true);
    });

    it('keeps the setting and the box off when the question is cancelled', async () => {
        confirmPopup.mockResolvedValueOnce(false);
        await ask();
        await settle();
        expect(h.store.vecttauri.qdrant_multitenancy).toBeUndefined();
        expect(box().prop('checked')).toBe(false);
    });

    it('turns it off at once, without asking', async () => {
        h.store.vecttauri.qdrant_multitenancy = true;
        box().prop('checked', false).trigger('change');
        await settle();
        expect(confirmPopup).not.toHaveBeenCalled();
        expect(h.store.vecttauri.qdrant_multitenancy).toBe(false);
        expect(box().prop('checked')).toBe(false);
    });
});

describe('typing in the note box while Update now runs', () => {
    const type = text => $('#VectFox_story_state_text').val(text).trigger('input');
    const shown = () => $('#VectFox_story_state_text').val();
    const update = async () => {
        $('#VectFox_story_state_update').trigger('click');
        await vi.waitFor(() => expect(h.finishUpdate).toBeTruthy());
    };

    it('shows the new note when nothing was typed since', async () => {
        type('unsaved before the click');
        await update();
        h.finishUpdate();
        await settle();
        expect(shown()).toBe(`new note of ${h.uuid['Chat A']}`);
    });

    it('keeps the typed text and says the note changed', async () => {
        await update();
        type('note A, edited');
        h.finishUpdate();
        await settle();
        expect(shown()).toBe('note A, edited');
        expect(JSON.stringify(globalThis.toastr.info.mock.calls)).toContain('your text is still in the box');
        expect(runStoryStateInjection).toHaveBeenCalled();
    });

    it("leaves another chat's box alone", async () => {
        await update();
        await openChat('Chat B');
        type('note B, edited');
        h.finishUpdate();
        await settle();
        expect(shown()).toBe('note B, edited');
    });
});

describe('Save on the note box', () => {
    const save = async text => {
        $('#VectFox_story_state_text').val(text).trigger('input');
        $('#VectFox_story_state_save').trigger('click');
        await settle();
    };
    const shown = () => $('#VectFox_story_state_text').val();
    const stored = () => h.notes[h.uuid['Chat A']];

    it.each([
        ['whose first line alone is over the limit', 'x'.repeat(301)],
        ['whose last line goes over the limit', `${'x'.repeat(290)}\nMy last line.`],
    ])('refuses a note %s: the stored note and the typed text both stay', async (_, text) => {
        h.store.vecttauri.story_state_max_chars = 300;
        await save(text);
        expect(stored()).toBe('note A');
        expect(shown()).toBe(text);
        expect(globalThis.toastr.success).not.toHaveBeenCalled();
        expect(globalThis.toastr.warning.mock.calls[0][0]).toContain(`${text.length}/300`);
    });

    it('saves a note exactly at the limit, spaces around it not counted', async () => {
        h.store.vecttauri.story_state_max_chars = 300;
        await save(`\n${'x'.repeat(300)}\n`);
        expect(stored()).toBe('x'.repeat(300));
        expect(globalThis.toastr.success).toHaveBeenCalled();
    });

    it('saves a note emptied on purpose', async () => {
        await save('');
        expect(stored()).toBe('');
        expect(globalThis.toastr.success).toHaveBeenCalled();
    });
});

describe('Rebuild from whole chat', () => {
    const clickRebuild = async () => {
        $('#VectFox_story_state_rebuild').trigger('click');
        await settle();
    };

    it('asks first, with the number of model calls the whole chat takes', async () => {
        confirmPopup.mockResolvedValueOnce(true);
        await clickRebuild();
        await vi.waitFor(() => expect(rebuildStoryState).toHaveBeenCalled());

        expect(confirmPopup).toHaveBeenCalledTimes(1);
        const [lines, options] = confirmPopup.mock.calls[0];
        expect(lines.find(line => line.text === 'Model calls, about:')?.name).toBe('3'); // 80 messages, 30 per call
        expect(lines.map(line => line.text).join(' ')).toContain('Rebuild the Story State note from the whole chat?');
        expect(options).toEqual({ okButton: 'Rebuild the note', isCostly: true });
        expect(rebuildStoryState).toHaveBeenCalledWith(expect.objectContaining({ uuid: h.uuid['Chat A'] }));
    });

    it('rebuilds nothing when the question is cancelled', async () => {
        confirmPopup.mockResolvedValueOnce(false);
        await clickRebuild();
        await settle();
        expect(confirmPopup).toHaveBeenCalledTimes(1);
        expect(rebuildStoryState).not.toHaveBeenCalled();
        expect(globalThis.toastr.success).not.toHaveBeenCalled();
    });
});

describe('Clear note', () => {
    it('says to open a chat instead of claiming a cleared note when none is open', async () => {
        h.chat = null;
        $('#VectFox_story_state_clear').trigger('click');
        await settle();
        expect(clearStoryState).not.toHaveBeenCalled();
        expect(runStoryStateInjection).not.toHaveBeenCalled();
        expect(globalThis.toastr.success).not.toHaveBeenCalled();
        expect(globalThis.toastr.info).toHaveBeenCalledWith('Open a chat to clear its note.', 'VectTauri Story State');
    });

    it('clears the open chat\'s note and confirms it', async () => {
        $('#VectFox_story_state_clear').trigger('click');
        await vi.waitFor(() => expect(globalThis.toastr.success).toHaveBeenCalledWith('Story State note cleared.', 'VectTauri Story State'));
        expect(clearStoryState).toHaveBeenCalledWith(h.uuid['Chat A']);
        expect(h.notes[h.uuid['Chat A']]).toBe('');
        expect(runStoryStateInjection).toHaveBeenCalled();
    });
});

describe('a status refresh answered after another chat opened', () => {
    it('ignores the older auto-sync answer, keeping the switch and status of the chat now open', async () => {
        meta.setCollectionLock(h.keyB, 'Chat B');
        meta.setCollectionAutoSync(h.keyB, true);
        let calls = 0;
        let releaseOlder;
        h.autoSyncStatusGate = () => {
            if (calls++ === 0) return new Promise(resolve => { releaseOlder = resolve; });
            return Promise.resolve({
                state: 'fully-vectorized', registryKey: h.keyB, collectionId: 'vf_eventbase_chat_b', collectionName: 'Bob',
                collections: [], isAutoSyncOn: true, chatMessageCount: 6, commitBoundary: 4, unfinishedWindowCount: 0, readMessageCount: 6,
            });
        };
        const older = refreshAutoSyncCheckbox(h.store.vecttauri);
        await vi.waitFor(() => expect(releaseOlder).toBeTruthy());
        h.chat = 'Chat B';
        await refreshAutoSyncCheckbox(h.store.vecttauri);
        const shown = $('#VectFox_autosync_status').html();
        expect($('#VectFox_autosync_enabled').prop('checked')).toBe(true);
        expect(shown).toContain('Up to date.');
        releaseOlder({ state: 'no-chat' });
        await older;
        expect($('#VectFox_autosync_enabled').prop('checked')).toBe(true);
        expect($('#VectFox_autosync_status').html()).toBe(shown);
    });

    it('ignores the older StoryArc links answer, keeping the line and pill of the chat now open', async () => {
        const rects = HTMLElement.prototype.getClientRects;
        HTMLElement.prototype.getClientRects = () => [{}];
        try {
            let calls = 0;
            let releaseOlder;
            h.storyCoverageGate = () => {
                if (calls++ === 0) return new Promise(resolve => { releaseOlder = resolve; });
                return Promise.resolve({ problem: null, totalCount: 3, decidedCount: 3, linkedCount: 3, collectionName: 'Harbor' });
            };
            h.chat = 'Chat A';
            document.dispatchEvent(new CustomEvent('vectfox:story-links-updated'));
            await vi.waitFor(() => expect(releaseOlder).toBeTruthy());
            h.chat = 'Chat B';
            document.dispatchEvent(new CustomEvent('vectfox:story-links-updated'));
            await vi.waitFor(() => expect($('#VectFox_story_arc_link_status').html()).toContain('Harbor'));
            const shown = $('#VectFox_story_arc_link_status').html();
            const pill = $('#VectFox_story_arc_link_pill').text();
            releaseOlder({ problem: 'Could not read this chat\'s links. See the console.' });
            await settle();
            expect($('#VectFox_story_arc_link_status').html()).toBe(shown);
            expect($('#VectFox_story_arc_link_pill').text()).toBe(pill);
        } finally {
            HTMLElement.prototype.getClientRects = rects;
        }
    });
});

describe('the Auto-link new events switch', () => {
    const coverage = { problem: null, collectionName: 'Harbor', totalCount: 12, decidedCount: 8, linkedCount: 6, isMostlyDecided: false, hasUsableLinks: false };
    const line = () => $('#VectFox_story_arc_link_status').html();
    const toggle = on => $('#VectFox_story_arc_auto_link').prop('checked', on).trigger('change');

    it('redraws the links line with what happens next while the StoryArc page is shown', async () => {
        const rects = HTMLElement.prototype.getClientRects;
        HTMLElement.prototype.getClientRects = () => [{}];
        try {
            h.store.vecttauri.story_arc_auto_link = true;
            h.storyCoverageGate = () => Promise.resolve(coverage);
            document.dispatchEvent(new CustomEvent('vectfox:story-links-updated'));
            await vi.waitFor(() => expect(line()).toContain('The next read catches up the events not decided.'));

            toggle(false);
            await vi.waitFor(() => expect(line()).toContain('Regenerate links catches up the events not decided.'));
            expect(line()).not.toContain('The next read catches up');
            expect(h.store.vecttauri.story_arc_auto_link).toBe(false);

            toggle(true);
            await vi.waitFor(() => expect(line()).toContain('The next read catches up the events not decided.'));
            expect(h.store.vecttauri.story_arc_auto_link).toBe(true);
        } finally {
            HTMLElement.prototype.getClientRects = rects;
        }
    });

    it('reads no coverage while the StoryArc page is hidden', async () => {
        let reads = 0;
        h.storyCoverageGate = () => { reads++; return Promise.resolve(coverage); };
        toggle(false);
        await settle();
        expect(reads).toBe(0);
        expect(h.store.vecttauri.story_arc_auto_link).toBe(false);
    });
});

describe('Waiting for your first message in a new chat', () => {
    let previousLength;
    let previousChatCUuid;
    const status = () => $('#VectFox_autosync_status').html();
    const refreshWithNoCollection = async (chat, length) => {
        h.chat = chat;
        h.lengths[chat] = length;
        h.store.vecttauri.eventbase_auto_sync_new_chats = true;
        h.autoSyncStatusGate = () => Promise.resolve({ state: 'no-collection', collections: [] });
        await refreshAutoSyncCheckbox(h.store.vecttauri);
    };
    beforeEach(() => {
        previousLength = h.lengths['Chat C'];
        previousChatCUuid = h.uuid['Chat C'];
    });
    afterEach(() => {
        if (previousLength === undefined) delete h.lengths['Chat C'];
        else h.lengths['Chat C'] = previousLength;
        if (previousChatCUuid === undefined) delete h.uuid['Chat C'];
        else h.uuid['Chat C'] = previousChatCUuid;
    });

    // Bug UI-ASYNC-WAIT: the line promised the next send would start a collection in a chat of 4 messages (the send
    // makes 5, over NEW_CHAT_MAX_MESSAGES) and in one whose own collection lives on another backend.
    it('waits for the next message of a new chat that Auto-sync new chats can start', async () => {
        await refreshWithNoCollection('Chat C', 3);
        expect(status()).toContain('Waiting for your first message in a new chat.');
        expect(status()).not.toContain('Not vectorized yet.');
    });

    it.each([4, 5, 80])('does not wait in a chat of %i messages, whose next message Auto-sync new chats leaves alone', async (length) => {
        await refreshWithNoCollection('Chat C', length);
        expect(status()).not.toContain('Waiting for your first message in a new chat.');
        expect(status()).toContain('Not vectorized yet. Turning auto-sync on starts it.');
    });

    it('does not wait when the chat already has an EventBase collection on another backend', async () => {
        h.uuid['Chat C'] = '33333333-3333-4333-8333-333333333333';
        h.registry = [h.keyA, h.keyB, `standard:vf_eventbase_standard_sam_ana_${h.uuid['Chat C']}`];
        await refreshWithNoCollection('Chat C', 2);
        expect(status()).not.toContain('Waiting for your first message in a new chat.');
        expect(status()).toContain('Not vectorized yet. Turning auto-sync on starts it.');
    });

    it('does not wait when Auto-sync new chats is off', async () => {
        h.chat = 'Chat C';
        h.lengths['Chat C'] = 2;
        h.store.vecttauri.eventbase_auto_sync_new_chats = false;
        h.autoSyncStatusGate = () => Promise.resolve({ state: 'no-collection', collections: [] });
        await refreshAutoSyncCheckbox(h.store.vecttauri);
        expect(status()).not.toContain('Waiting for your first message in a new chat.');
        expect(status()).toContain('Not vectorized yet. Turning auto-sync on starts it.');
    });

    it('does not wait in a branch, which Auto-sync new chats never treats as new', async () => {
        h.mainChat = 'Harbor Keeper';
        await refreshWithNoCollection('Chat C', 2);
        expect(status()).not.toContain('Waiting for your first message in a new chat.');
        expect(status()).toContain('This chat is a branch of');
        expect(status()).toContain('Harbor Keeper');
    });
});

describe('the Events at once box', () => {
    it('shows the saved value, clamps to 1 to 8 and saves a change; an emptied box keeps the last one', () => {
        const box = $('#VectFox_story_arc_link_parallel_calls');
        expect(box.val()).toBe('3');

        box.val('6').trigger('input').trigger('change');
        expect(h.store.vecttauri.story_arc_link_parallel_calls).toBe(6);

        box.val('99').trigger('input');
        expect(h.store.vecttauri.story_arc_link_parallel_calls).toBe(8);
        box.val('0').trigger('input');
        expect(h.store.vecttauri.story_arc_link_parallel_calls).toBe(1);

        box.val('').trigger('input').trigger('change');
        expect(h.store.vecttauri.story_arc_link_parallel_calls).toBe(1);
        expect(box.val()).toBe('1');
    });
});
