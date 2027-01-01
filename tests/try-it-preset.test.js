/**
 * @vitest-environment jsdom
 *
 * The Core page's Try-it preset (src/features/settings-panel/try-it-preset-core.js and
 * try-it-preset-card.js), with the popup, the chat, the collection and EventBase mocked.
 *
 * Guards that:
 *   - the whitelist holds memory switches only: never the vector backend, a provider,
 *     a connection profile or a key, and every switch has a preview label,
 *   - the preview lists each switch that moves and the chat's auto-sync, and nothing is
 *     written when it is cancelled,
 *   - applying saves the switches, turns the open chat's auto-sync on from now on when it
 *     has a collection, and leaves it alone when the chat has none or changed meanwhile,
 *   - undo restores the switches exactly, including a key the settings did not hold, and
 *     turns the auto-sync back off,
 *   - a chat whose switches are already on still gets its auto-sync turned on, and nothing
 *     is offered when there is nothing left to do,
 *   - Qdrant and the remaining Entity-Lore blocker are named in the preview,
 *   - a missing Jev profile, embedding model or StoryArc link model is named and leaves the
 *     switches that need it off, without turning on a feature that would stay idle,
 *   - a changed auto-sync window moves the chat collection's marker on to its first unread message,
 *     on apply and undo, only while that collection's auto-sync is on, as the AutoSync page's
 *     window slider does; it never moves the marker back over messages Keep up from here skipped.
 *   - Summarizer Injection and Ghosting already on are turned off when the chat's auto-sync
 *     cannot be on, the preview and the status say so, and undo restores them.
 *   - LoreBase's selection is reported in the preview when no selected entry is ready or some are left out
 *     (NO_READY_SELECTION), and not checked when LoreBase stays off.
 *
 * Names are made up and match no story.
 */
/* global document -- this file runs under the jsdom environment */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({
    settings: {}, chatId: 'Harbor Tales - 2026-01-01', status: null, blocker: null, isYes: true,
    replyModel: '', embeddingProblem: '', linkConfig: { ok: true }, storyArcProblem: '',
    inUse: null, loreReadiness: null,
}));

vi.mock('../src/sillytavern/chat.js', () => ({ getCurrentChatId: () => host.chatId }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: vi.fn(), error: vi.fn(), lifecycle: vi.fn() } }));
vi.mock('../src/sillytavern/popup.js', () => ({ confirmPopup: vi.fn(async () => host.isYes) }));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: { vecttauri: {} }, saveSettingsDebounced: vi.fn() }));
vi.mock('../src/shared/toast.js', () => ({ toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));
vi.mock('../src/features/eventbase/index.js', () => ({
    getChatAutoSyncStatus: vi.fn(async () => host.status),
    stampAutoSyncMarker: vi.fn(async () => 0),
    moveAutoSyncMarkerForward: vi.fn(async () => undefined),
    clearAutoSyncMarker: vi.fn(),
    collectionInUse: vi.fn(() => host.inUse ?? { collection: host.status?.registryKey ? { registryKey: host.status.registryKey, isAutoSyncOn: host.status.isAutoSyncOn === true } : null }),
    resolveStoryLinkLlmConfig: vi.fn(() => host.linkConfig),
    describeLlmSetupProblem: vi.fn(() => host.storyArcProblem || 'StoryArc link model is not ready.'),
}));
vi.mock('../src/features/collections/index.js', () => ({ setCollectionAutoSync: vi.fn() }));
vi.mock('../src/features/embedding/index.js', () => ({ embeddingSetupProblem: vi.fn(() => host.embeddingProblem) }));
vi.mock('../src/features/entity-lore/index.js', () => ({ entityLoreBlocker: vi.fn(() => host.blocker) }));
vi.mock('../src/features/lorebase/index.js', async () => {
    const replyCore = await vi.importActual('../src/features/lorebase/lorebase-reply-core.js');
    return {
        replyModelProblem: vi.fn(() => host.replyModel),
        loreBaseReplyReadiness: vi.fn(async () => host.loreReadiness),
        NO_READY_SELECTION: replyCore.NO_READY_SELECTION,
        unreadyEntriesMessage: replyCore.unreadyEntriesMessage,
    };
});

const FORBIDDEN_KEYS = [
    'vector_backend', 'embedding_provider', 'embedding_openrouter_api_key', 'lorebase_connection_profile_id',
    'story_arc_link_model', 'enabled',
];

const baseSettings = () => ({
    vector_backend: 'qdrant',
    should_search_eventbase_on_reply: false,
    summarizer_injection_enabled: false,
    eventbase_ghost_enabled: false,
    eventbase_autosync_window_turns: 4,
    eventbase_auto_sync_new_chats: false,
    story_arc_mode_enabled: false,
    lorebase_enabled: false,
    entity_lore_enabled: false,
    entity_lore_write_persona: false,
    entity_lore_write_at_events: 10,
    embedding_provider: 'openrouter',
    embedding_openrouter_api_key: 'secret',
    lorebase_connection_profile_id: 'profile-1',
    story_arc_link_model: 'openai/gpt-6-luna',
    enabled: true,
});

let card;
let core;
let popup;
let settingsModule;
let eventbase;
let collections;
let toast;
let markup;
let embedding;
let lorebase;

const flush = () => new Promise(resolve => { setTimeout(resolve, 0); });
const element = id => document.getElementById(id);
const click = async id => {
    element(id).click();
    await flush();
    await flush();
};
const linesOfLastPopup = () => popup.confirmPopup.mock.calls.at(-1)[0];

beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    host.settings = baseSettings();
    host.chatId = 'Harbor Tales - 2026-01-01';
    host.status = {
        state: 'partial', registryKey: 'qdrant:vf_eventbase_harbor', collectionName: 'Harbor',
        isAutoSyncOn: false, chatMessageCount: 10, readMessageCount: 8,
    };
    host.blocker = null;
    host.isYes = true;
    host.replyModel = '';
    host.embeddingProblem = '';
    host.linkConfig = { ok: true };
    host.storyArcProblem = '';
    host.inUse = null;
    host.loreReadiness = { problem: null, books: 1, decidedCount: 2, readyCount: 2, unreadyCount: 0, unreadyBooks: [] };
    settingsModule = await import('../src/sillytavern/settings.js');
    settingsModule.extension_settings.vecttauri = host.settings;
    core = await import('../src/features/settings-panel/try-it-preset-core.js');
    markup = await import('../src/features/settings-panel/core-page-markup.js');
    card = await import('../src/features/settings-panel/try-it-preset-card.js');
    popup = await import('../src/sillytavern/popup.js');
    eventbase = await import('../src/features/eventbase/index.js');
    collections = await import('../src/features/collections/index.js');
    toast = await import('../src/shared/toast.js');
    embedding = await import('../src/features/embedding/index.js');
    lorebase = await import('../src/features/lorebase/index.js');
    document.body.innerHTML = markup.tryItPresetMarkup();
});

describe('the Try-it preset', () => {
    it('names only memory switches, never the backend, a profile or a key', () => {
        for (const key of FORBIDDEN_KEYS) expect(Object.keys(core.TRY_IT_PRESET)).not.toContain(key);
        for (const key of Object.keys(core.TRY_IT_PRESET)) {
            expect(core.TRY_IT_PRESET_LABELS[key], `label for ${key}`).toBeTruthy();
        }
    });

    it('previews each change and applies the switches and the chat\'s auto-sync after confirmation', async () => {
        const refresh = vi.fn();
        card.bindTryItPreset(host.settings, { refresh });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        expect(popup.confirmPopup).toHaveBeenCalledTimes(1);
        const lines = linesOfLastPopup();
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Summarizer Injection', name: 'off → on' }));
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Auto-sync this chat', name: 'on' }));
        expect(lines.some(line => line.text?.includes('2 messages are not read yet'))).toBe(true);
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Models, profiles, keys and the vector backend are not changed.' }));

        expect(host.settings).toMatchObject(core.TRY_IT_PRESET);
        expect(settingsModule.saveSettingsDebounced).toHaveBeenCalled();
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(collections.setCollectionAutoSync).toHaveBeenCalledWith('qdrant:vf_eventbase_harbor', true);
        expect(eventbase.stampAutoSyncMarker).toHaveBeenCalledWith('qdrant:vf_eventbase_harbor', host.settings, { floor: 'chatLength' });
        expect(eventbase.stampAutoSyncMarker).toHaveBeenCalledTimes(1);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.undo).style.display).toBe('');
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/preset is applied/i);
        expect(toast.toast.success).toHaveBeenCalled();
        for (const key of FORBIDDEN_KEYS) expect(host.settings[key]).toBe(baseSettings()[key]);
    });

    it('changes nothing when the preview is cancelled', async () => {
        host.isYes = false;
        const refresh = vi.fn();
        card.bindTryItPreset(host.settings, { refresh });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        expect(popup.confirmPopup).toHaveBeenCalledTimes(1);
        expect(host.settings).toEqual(baseSettings());
        expect(settingsModule.saveSettingsDebounced).not.toHaveBeenCalled();
        expect(collections.setCollectionAutoSync).not.toHaveBeenCalled();
        expect(eventbase.stampAutoSyncMarker).not.toHaveBeenCalled();
        expect(refresh).not.toHaveBeenCalled();
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.undo).style.display).toBe('none');
    });

    it('leaves auto-sync and the switches that need it alone when the chat has no collection, and says to vectorize it once', async () => {
        host.status = { state: 'no-collection' };
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        const lines = linesOfLastPopup();
        expect(lines.some(line => line.text?.includes('has no collection yet'))).toBe(true);
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Summarizer Injection is left off.' }));
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Ghosting is left off.' }));
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Auto-sync window (turns) is left at its saved value (4).' }));
        expect(lines.some(line => line.text === 'Auto-sync window (turns) is left off.')).toBe(false);
        expect(collections.setCollectionAutoSync).not.toHaveBeenCalled();
        expect(eventbase.stampAutoSyncMarker).not.toHaveBeenCalled();
        expect(host.settings.should_search_eventbase_on_reply).toBe(true);
        expect(host.settings.story_arc_mode_enabled).toBe(true);
        expect(host.settings.summarizer_injection_enabled).toBe(false);
        expect(host.settings.eventbase_ghost_enabled).toBe(false);
        expect(host.settings.eventbase_autosync_window_turns).toBe(4);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.undo).style.display).toBe('');
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/Left off: Summarizer Injection, Ghosting\./);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/Left at saved value: Auto-sync window \(turns\) \(4\)\./);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).not.toMatch(/Left off: [^.]*Auto-sync window/);
    });

    it('turns the open chat\'s auto-sync on when the switches were already on', async () => {
        host.settings = { ...baseSettings(), ...core.TRY_IT_PRESET };
        settingsModule.extension_settings.vecttauri = host.settings;
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        expect(popup.confirmPopup).toHaveBeenCalledTimes(1);
        expect(collections.setCollectionAutoSync).toHaveBeenCalledWith('qdrant:vf_eventbase_harbor', true);
        expect(eventbase.stampAutoSyncMarker).toHaveBeenCalledTimes(1);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.undo).style.display).toBe('');
    });

    it('does nothing when the switches and the chat\'s auto-sync are already on', async () => {
        host.settings = { ...baseSettings(), ...core.TRY_IT_PRESET };
        host.status = { state: 'fully-vectorized', registryKey: 'qdrant:vf_eventbase_harbor', isAutoSyncOn: true };
        settingsModule.extension_settings.vecttauri = host.settings;
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        expect(popup.confirmPopup).not.toHaveBeenCalled();
        expect(settingsModule.saveSettingsDebounced).not.toHaveBeenCalled();
        expect(collections.setCollectionAutoSync).not.toHaveBeenCalled();
        expect(toast.toast.info).toHaveBeenCalled();
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/already on/i);
    });

    it('undo restores the switches exactly, including a key the settings did not hold, and the auto-sync', async () => {
        delete host.settings.entity_lore_write_at_events;
        const refresh = vi.fn();
        card.bindTryItPreset(host.settings, { refresh });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);
        expect(host.settings.entity_lore_write_at_events).toBe(3);
        expect(collections.setCollectionAutoSync).toHaveBeenCalledWith('qdrant:vf_eventbase_harbor', true);

        await click(core.TRY_IT_PRESET_ELEMENT_ID.undo);

        expect(popup.confirmPopup).toHaveBeenCalledTimes(2);
        expect(Object.prototype.hasOwnProperty.call(host.settings, 'entity_lore_write_at_events')).toBe(false);
        expect(host.settings.summarizer_injection_enabled).toBe(false);
        expect(host.settings.should_search_eventbase_on_reply).toBe(false);
        expect(host.settings.vector_backend).toBe('qdrant');
        expect(host.settings.embedding_openrouter_api_key).toBe('secret');
        expect(collections.setCollectionAutoSync).toHaveBeenLastCalledWith('qdrant:vf_eventbase_harbor', false);
        expect(eventbase.clearAutoSyncMarker).toHaveBeenCalledWith('qdrant:vf_eventbase_harbor');
        expect(eventbase.stampAutoSyncMarker).toHaveBeenCalledTimes(1);
        expect(refresh).toHaveBeenCalledTimes(2);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.undo).style.display).toBe('none');
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/undone/i);
    });

    it('leaves auto-sync and the switches that need it alone when the chat changed while the preview was open', async () => {
        popup.confirmPopup.mockImplementationOnce(async () => {
            host.chatId = 'Another chat';
            return true;
        });
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        expect(host.settings.should_search_eventbase_on_reply).toBe(true);
        expect(host.settings.story_arc_mode_enabled).toBe(true);
        expect(host.settings.summarizer_injection_enabled).toBe(false);
        expect(host.settings.eventbase_ghost_enabled).toBe(false);
        expect(host.settings.eventbase_autosync_window_turns).toBe(4);
        expect(collections.setCollectionAutoSync).not.toHaveBeenCalled();
        expect(eventbase.stampAutoSyncMarker).not.toHaveBeenCalled();
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/chat changed/i);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/Left off: Summarizer Injection, Ghosting\./);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/Left at saved value: Auto-sync window \(turns\) \(4\)\./);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).not.toMatch(/Left off: [^.]*Auto-sync window/);
    });

    it('names Qdrant and the remaining Entity-Lore blocker in the preview', async () => {
        host.settings.vector_backend = 'standard';
        host.blocker = { fix: 'Set LoreBase\'s model on the Main tab first.' };
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);
        let lines = linesOfLastPopup();
        expect(lines.some(line => line.text?.includes('Qdrant is not the vector backend'))).toBe(true);
        expect(lines.some(line => line.text === host.blocker.fix)).toBe(false);

        vi.clearAllMocks();
        vi.resetModules();
        host.settings = { ...baseSettings(), vector_backend: 'qdrant' };
        settingsModule = await import('../src/sillytavern/settings.js');
        settingsModule.extension_settings.vecttauri = host.settings;
        popup = await import('../src/sillytavern/popup.js');
        core = await import('../src/features/settings-panel/try-it-preset-core.js');
        card = await import('../src/features/settings-panel/try-it-preset-card.js');
        document.body.innerHTML = markup.tryItPresetMarkup();
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);
        lines = linesOfLastPopup();
        expect(lines.some(line => line.text === host.blocker.fix)).toBe(true);
    });

    it('names a missing Jev profile and embedding model, and leaves LoreBase and Entity-Lore off', async () => {
        host.replyModel = 'Fast and Cheap [Jev] has no profile for Jev. Choose one in the Jev group of the LoreBase model card on the WorldInfo page.';
        host.embeddingProblem = 'OpenRouter selected but no model configured';
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        const lines = linesOfLastPopup();
        expect(lorebase.replyModelProblem).toHaveBeenCalledWith(host.settings);
        expect(embedding.embeddingSetupProblem).toHaveBeenCalledWith(host.settings);
        expect(lines.some(line => line.text === host.replyModel)).toBe(true);
        expect(lines.some(line => line.text === "VectFox's embedding model writes LoreBase's vectors, and it cannot run yet: OpenRouter selected but no model configured. Set it on the Core page.")).toBe(true);
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Use LoreBase is left off.' }));
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Use Entity-Lore is left off.' }));
        expect(host.settings.lorebase_enabled).toBe(false);
        expect(host.settings.entity_lore_enabled).toBe(false);
        expect(host.settings.story_arc_mode_enabled).toBe(true);
        expect(host.settings.should_search_eventbase_on_reply).toBe(true);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/Left off: Use LoreBase, Use Entity-Lore/);
    });

    it("names StoryArc's missing link model, and leaves StoryArc mode and Entity-Lore off", async () => {
        const problem = "StoryArc: it has no link model. Set Link model on the StoryArc page. Until then each turn uses the normal memory search only.";
        host.linkConfig = { ok: false, reason: 'missing_model' };
        host.storyArcProblem = problem;
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        const lines = linesOfLastPopup();
        expect(eventbase.resolveStoryLinkLlmConfig).toHaveBeenCalledWith(host.settings);
        expect(eventbase.describeLlmSetupProblem).toHaveBeenCalledWith('StoryArc', 'missing_model', undefined, { isOn: false });
        expect(lines.some(line => line.text === problem)).toBe(true);
        expect(lines).toContainEqual(expect.objectContaining({ text: 'StoryArc mode is left off.' }));
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Use Entity-Lore is left off.' }));
        expect(host.settings.story_arc_mode_enabled).toBe(false);
        expect(host.settings.entity_lore_enabled).toBe(false);
        expect(host.settings.lorebase_enabled).toBe(true);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/Left off: StoryArc mode, Use Entity-Lore/);
    });

    // Bug OBS-1: the preview said nothing when LoreBase would send nothing (NO_READY_SELECTION was silent), whether no
    // selection existed or the selected entries had no keys or vectors yet.
    it('warns in the preview when LoreBase has no selected entries with their keys and vectors', async () => {
        host.loreReadiness = { problem: null, books: 0, decidedCount: 0, readyCount: 0, unreadyCount: 0, unreadyBooks: [] };
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        expect(lorebase.loreBaseReplyReadiness).toHaveBeenCalledWith(host.settings);
        const lines = linesOfLastPopup();
        expect(lines.some(line => line.text === 'No lorebook locked to this chat or its character has selected entries with their keys and vectors. Choose entries on the WorldInfo page, then press Generate all to write their keys and vectors.')).toBe(true);
        expect(host.settings.lorebase_enabled).toBe(true);
    });

    it('warns in the preview when selected entries have no keys or vectors yet, naming what each reply leaves out', async () => {
        host.loreReadiness = { problem: null, books: 1, decidedCount: 2, readyCount: 0, unreadyCount: 2, unreadyBooks: [{ bookName: 'Harbor Atlas', count: 2 }] };
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        let lines = linesOfLastPopup();
        expect(lines.some(line => line.text === 'No lorebook locked to this chat or its character has selected entries with their keys and vectors. 2 selected entries of the lorebook "Harbor Atlas" have no keys or vectors yet, so LoreBase leaves them out of every reply. Generate all on VectFox\'s WorldInfo page writes what they lack.')).toBe(true);
        expect(host.settings.lorebase_enabled).toBe(true);

        vi.clearAllMocks();
        vi.resetModules();
        host.settings = baseSettings();
        host.loreReadiness = { problem: null, books: 1, decidedCount: 2, readyCount: 1, unreadyCount: 1, unreadyBooks: [{ bookName: 'Harbor Atlas', count: 1 }] };
        settingsModule = await import('../src/sillytavern/settings.js');
        settingsModule.extension_settings.vecttauri = host.settings;
        popup = await import('../src/sillytavern/popup.js');
        core = await import('../src/features/settings-panel/try-it-preset-core.js');
        card = await import('../src/features/settings-panel/try-it-preset-card.js');
        document.body.innerHTML = markup.tryItPresetMarkup();
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        lines = linesOfLastPopup();
        expect(lines.some(line => line.text === '1 selected entry of the lorebook "Harbor Atlas" has no keys or vectors yet, so LoreBase leaves it out of every reply. Generate all on VectFox\'s WorldInfo page writes what it lacks.')).toBe(true);
        expect(lines.some(line => line.text?.startsWith('No lorebook locked'))).toBe(false);
    });

    it('warns in the preview when the chat\'s LoreBase selection could not be read, and does not check it when LoreBase stays off', async () => {
        host.loreReadiness = { problem: 'Similharity is down', books: 0, decidedCount: 0, readyCount: 0, unreadyCount: 0, unreadyBooks: [] };
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);
        expect(linesOfLastPopup().some(line => line.text === "This chat's LoreBase selection could not be read, so LoreBase may send nothing until its keys and vectors are generated.")).toBe(true);

        vi.clearAllMocks();
        vi.resetModules();
        host.settings = baseSettings();
        host.replyModel = 'Fast and Cheap [Jev] has no profile for Jev. Choose one in the Jev group of the LoreBase model card on the WorldInfo page.';
        host.loreReadiness = { problem: null, books: 0, decidedCount: 0, readyCount: 0, unreadyCount: 0, unreadyBooks: [] };
        settingsModule = await import('../src/sillytavern/settings.js');
        settingsModule.extension_settings.vecttauri = host.settings;
        popup = await import('../src/sillytavern/popup.js');
        lorebase = await import('../src/features/lorebase/index.js');
        core = await import('../src/features/settings-panel/try-it-preset-core.js');
        card = await import('../src/features/settings-panel/try-it-preset-card.js');
        document.body.innerHTML = markup.tryItPresetMarkup();
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        expect(lorebase.loreBaseReplyReadiness).not.toHaveBeenCalled();
        expect(linesOfLastPopup().some(line => line.text?.includes('No lorebook locked'))).toBe(false);
        expect(host.settings.lorebase_enabled).toBe(false);
    });

    it('keeps LoreBase on when its model cannot run, without turning Entity-Lore on', async () => {
        host.settings = { ...baseSettings(), lorebase_enabled: true };
        settingsModule.extension_settings.vecttauri = host.settings;
        host.replyModel = 'Fast and Cheap [Jev] has no profile for Jev. Choose one in the Jev group of the LoreBase model card on the WorldInfo page.';
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        const lines = linesOfLastPopup();
        expect(lines.some(line => line.text === host.replyModel)).toBe(true);
        expect(lines.some(line => line.text === 'Use LoreBase is left off.')).toBe(false);
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Use Entity-Lore is left off.' }));
        expect(host.settings.lorebase_enabled).toBe(true);
        expect(host.settings.entity_lore_enabled).toBe(false);
    });

    it('offers nothing when only the blocked switches would change, and names why', async () => {
        host.settings = { ...baseSettings(), ...core.TRY_IT_PRESET, lorebase_enabled: false, entity_lore_enabled: false };
        settingsModule.extension_settings.vecttauri = host.settings;
        host.status = { state: 'fully-vectorized', registryKey: 'qdrant:vf_eventbase_harbor', isAutoSyncOn: true };
        host.replyModel = 'Fast and Cheap [Jev] has no profile for Jev. Choose one in the Jev group of the LoreBase model card on the WorldInfo page.';
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        expect(popup.confirmPopup).not.toHaveBeenCalled();
        expect(host.settings.lorebase_enabled).toBe(false);
        expect(host.settings.entity_lore_enabled).toBe(false);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toContain('No memory switch can be turned on yet.');
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toContain(host.replyModel);
    });

    it('turns on Summarizer Injection, Ghosting and the one-turn window when auto-sync is already on', async () => {
        host.status = { state: 'fully-vectorized', registryKey: 'qdrant:vf_eventbase_harbor', isAutoSyncOn: true };
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        expect(popup.confirmPopup).toHaveBeenCalledTimes(1);
        expect(collections.setCollectionAutoSync).not.toHaveBeenCalled();
        expect(eventbase.stampAutoSyncMarker).not.toHaveBeenCalled();
        expect(eventbase.moveAutoSyncMarkerForward).toHaveBeenCalledTimes(1);
        expect(eventbase.moveAutoSyncMarkerForward).toHaveBeenCalledWith('qdrant:vf_eventbase_harbor', host.settings);
        expect(host.settings).toMatchObject(core.TRY_IT_PRESET);
        const lines = linesOfLastPopup();
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Summarizer Injection', name: 'off → on' }));
        expect(lines.some(line => line.text === 'Auto-sync this chat')).toBe(false);
    });

    it('moves the chat collection\'s auto-sync marker on when undo restores a different window, as the slider does', async () => {
        host.status = { state: 'fully-vectorized', registryKey: 'qdrant:vf_eventbase_harbor', isAutoSyncOn: true };
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        expect(eventbase.stampAutoSyncMarker).not.toHaveBeenCalled();
        expect(eventbase.moveAutoSyncMarkerForward).toHaveBeenCalledTimes(1);
        expect(eventbase.moveAutoSyncMarkerForward).toHaveBeenLastCalledWith('qdrant:vf_eventbase_harbor', host.settings);

        await click(core.TRY_IT_PRESET_ELEMENT_ID.undo);

        expect(host.settings.eventbase_autosync_window_turns).toBe(4);
        expect(eventbase.moveAutoSyncMarkerForward).toHaveBeenCalledTimes(2);
        expect(eventbase.moveAutoSyncMarkerForward).toHaveBeenLastCalledWith('qdrant:vf_eventbase_harbor', host.settings);
        expect(eventbase.stampAutoSyncMarker).not.toHaveBeenCalled();
        expect(collections.setCollectionAutoSync).not.toHaveBeenCalled();
        expect(eventbase.clearAutoSyncMarker).not.toHaveBeenCalled();
    });

    // Bug UI-TRY-MARKER: a changed window used to re-stamp (stampAutoSyncMarker), placing the marker back at
    // maxEnd + 1 and clearing autoSyncFromHere, even with auto-sync off; messages Keep up from here skipped were read
    // (and paid for) again by the next auto-sync.
    it('leaves the marker alone when undo restores a different window while auto-sync is off', async () => {
        host.status = { state: 'fully-vectorized', registryKey: 'qdrant:vf_eventbase_harbor', isAutoSyncOn: true };
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);
        expect(eventbase.moveAutoSyncMarkerForward).toHaveBeenCalledTimes(1);

        host.status = { state: 'fully-vectorized', registryKey: 'qdrant:vf_eventbase_harbor', isAutoSyncOn: false };
        await click(core.TRY_IT_PRESET_ELEMENT_ID.undo);

        expect(host.settings.eventbase_autosync_window_turns).toBe(4);
        expect(eventbase.moveAutoSyncMarkerForward).toHaveBeenCalledTimes(1);
        expect(eventbase.stampAutoSyncMarker).not.toHaveBeenCalled();
        expect(collections.setCollectionAutoSync).not.toHaveBeenCalled();
    });

    it('does not move the marker when the pending changes leave the auto-sync window as it is', async () => {
        host.settings = { ...baseSettings(), ...core.TRY_IT_PRESET, should_search_eventbase_on_reply: false };
        settingsModule.extension_settings.vecttauri = host.settings;
        host.status = { state: 'fully-vectorized', registryKey: 'qdrant:vf_eventbase_harbor', isAutoSyncOn: true };
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        expect(host.settings.should_search_eventbase_on_reply).toBe(true);
        expect(eventbase.stampAutoSyncMarker).not.toHaveBeenCalled();
        expect(eventbase.moveAutoSyncMarkerForward).not.toHaveBeenCalled();
    });

    it('says when the marker could not be moved on after the window changed', async () => {
        host.status = { state: 'fully-vectorized', registryKey: 'qdrant:vf_eventbase_harbor', isAutoSyncOn: true };
        eventbase.moveAutoSyncMarkerForward.mockRejectedValueOnce(new Error('marker write failed'));
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        expect(host.settings.eventbase_autosync_window_turns).toBe(1);
        expect(host.settings.summarizer_injection_enabled).toBe(true);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/auto-sync marker was not moved on: marker write failed/);
    });

    it('leaves the auto-sync-only switches off when the chat has collections but none in use', async () => {
        host.status = { state: 'none-locked', collections: [{ registryKey: 'qdrant:vf_eventbase_harbor' }] };
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        const lines = linesOfLastPopup();
        expect(lines.some(line => line.text?.includes('none in use'))).toBe(true);
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Summarizer Injection is left off.' }));
        expect(collections.setCollectionAutoSync).not.toHaveBeenCalled();
        expect(eventbase.stampAutoSyncMarker).not.toHaveBeenCalled();
        expect(host.settings.should_search_eventbase_on_reply).toBe(true);
        expect(host.settings.summarizer_injection_enabled).toBe(false);
        expect(host.settings.eventbase_ghost_enabled).toBe(false);
        expect(host.settings.eventbase_autosync_window_turns).toBe(4);
    });

    it('turns a pre-existing Summarizer Injection and Ghosting off when the chat auto-sync cannot be on, says so, and undo restores them', async () => {
        host.settings = { ...baseSettings(), summarizer_injection_enabled: true, eventbase_ghost_enabled: true };
        settingsModule.extension_settings.vecttauri = host.settings;
        host.status = { state: 'none-locked', collections: [{ registryKey: 'qdrant:vf_eventbase_harbor' }] };
        const refresh = vi.fn();
        card.bindTryItPreset(host.settings, { refresh });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        const lines = linesOfLastPopup();
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Summarizer Injection', name: 'on → off' }));
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Ghosting', name: 'on → off' }));
        expect(lines.some(line => line.text === "Summarizer Injection and Ghosting are turned off: they need the chat's auto-sync, which cannot be on here.")).toBe(true);
        expect(collections.setCollectionAutoSync).not.toHaveBeenCalled();
        expect(host.settings.summarizer_injection_enabled).toBe(false);
        expect(host.settings.eventbase_ghost_enabled).toBe(false);
        expect(host.settings.should_search_eventbase_on_reply).toBe(true);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/Turned off: Summarizer Injection, Ghosting\./);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).not.toMatch(/Left off: Summarizer Injection/);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/Left at saved value: Auto-sync window \(turns\) \(4\)\./);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).not.toMatch(/Left off: Auto-sync window/);

        await click(core.TRY_IT_PRESET_ELEMENT_ID.undo);
        expect(host.settings.summarizer_injection_enabled).toBe(true);
        expect(host.settings.eventbase_ghost_enabled).toBe(true);
    });

    it('turns a pre-existing Summarizer Injection and Ghosting off when auto-sync fails to turn on, and says so', async () => {
        host.settings = { ...baseSettings(), summarizer_injection_enabled: true, eventbase_ghost_enabled: true };
        settingsModule.extension_settings.vecttauri = host.settings;
        collections.setCollectionAutoSync.mockImplementationOnce(() => { throw new Error('the collection is locked to another chat'); });
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        expect(host.settings.summarizer_injection_enabled).toBe(false);
        expect(host.settings.eventbase_ghost_enabled).toBe(false);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/Auto-sync was not turned on: the collection is locked to another chat/);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/Turned off: Summarizer Injection, Ghosting\./);
    });

    it('leaves the auto-sync-only switches off when no chat is open or the chat has no status yet', async () => {
        host.chatId = null;
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        let lines = linesOfLastPopup();
        expect(lines.some(line => line.text?.includes('No chat is open'))).toBe(true);
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Summarizer Injection is left off.' }));
        expect(host.settings.should_search_eventbase_on_reply).toBe(true);
        expect(host.settings.summarizer_injection_enabled).toBe(false);
        expect(host.settings.eventbase_ghost_enabled).toBe(false);
        expect(host.settings.eventbase_autosync_window_turns).toBe(4);

        vi.clearAllMocks();
        vi.resetModules();
        host.settings = baseSettings();
        host.chatId = 'Harbor Tales - 2026-01-01';
        host.status = { state: 'no-chat' };
        settingsModule = await import('../src/sillytavern/settings.js');
        settingsModule.extension_settings.vecttauri = host.settings;
        popup = await import('../src/sillytavern/popup.js');
        eventbase = await import('../src/features/eventbase/index.js');
        collections = await import('../src/features/collections/index.js');
        core = await import('../src/features/settings-panel/try-it-preset-core.js');
        card = await import('../src/features/settings-panel/try-it-preset-card.js');
        document.body.innerHTML = markup.tryItPresetMarkup();
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        lines = linesOfLastPopup();
        expect(lines.some(line => line.text?.includes('No chat is open'))).toBe(true);
        expect(host.settings.should_search_eventbase_on_reply).toBe(true);
        expect(host.settings.summarizer_injection_enabled).toBe(false);
        expect(host.settings.eventbase_ghost_enabled).toBe(false);
        expect(host.settings.eventbase_autosync_window_turns).toBe(4);
    });

    it('leaves the auto-sync-only switches off and says so when turning auto-sync on fails', async () => {
        collections.setCollectionAutoSync.mockImplementationOnce(() => { throw new Error('the collection is locked to another chat'); });
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        expect(collections.setCollectionAutoSync).toHaveBeenCalledWith('qdrant:vf_eventbase_harbor', true);
        expect(eventbase.stampAutoSyncMarker).not.toHaveBeenCalled();
        expect(host.settings.should_search_eventbase_on_reply).toBe(true);
        expect(host.settings.summarizer_injection_enabled).toBe(false);
        expect(host.settings.eventbase_ghost_enabled).toBe(false);
        expect(host.settings.eventbase_autosync_window_turns).toBe(4);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/Auto-sync was not turned on: the collection is locked to another chat/);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/Left off: Summarizer Injection, Ghosting\./);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/Left at saved value: Auto-sync window \(turns\) \(4\)\./);
    });

    it('leaves the auto-sync-only switches off when auto-sync is turned on but its marker cannot be stamped', async () => {
        eventbase.stampAutoSyncMarker.mockRejectedValueOnce(new Error('marker write failed'));
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        expect(collections.setCollectionAutoSync).toHaveBeenCalledWith('qdrant:vf_eventbase_harbor', true);
        expect(host.settings.should_search_eventbase_on_reply).toBe(true);
        expect(host.settings.summarizer_injection_enabled).toBe(false);
        expect(host.settings.eventbase_ghost_enabled).toBe(false);
        expect(host.settings.eventbase_autosync_window_turns).toBe(4);
        expect(element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent).toMatch(/Auto-sync was not turned on: marker write failed/);
    });

    // Bug UI-TRY-TEXT: the preview and the status said the auto-sync window was "left off" while the preset keeps it
    // at its saved number of turns (it is never off); only the boolean switches are left off.
    it('keeps the auto-sync window at its saved value and never says it is left off', async () => {
        host.settings = { ...baseSettings(), eventbase_autosync_window_turns: 6 };
        settingsModule.extension_settings.vecttauri = host.settings;
        host.status = { state: 'no-collection' };
        card.bindTryItPreset(host.settings, { refresh: vi.fn() });
        await click(core.TRY_IT_PRESET_ELEMENT_ID.apply);

        const lines = linesOfLastPopup();
        expect(lines).toContainEqual(expect.objectContaining({ text: 'Auto-sync window (turns) is left at its saved value (6).' }));
        expect(lines.some(line => line.text === 'Auto-sync window (turns) is left off.')).toBe(false);
        expect(host.settings.eventbase_autosync_window_turns).toBe(6);
        const status = element(core.TRY_IT_PRESET_ELEMENT_ID.status).textContent;
        expect(status).toMatch(/Left off: Summarizer Injection, Ghosting\./);
        expect(status).toMatch(/Left at saved value: Auto-sync window \(turns\) \(6\)\./);
        expect(status).not.toMatch(/Left off: [^.]*Auto-sync window/);
    });
});
