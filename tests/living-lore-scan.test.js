/**
 * The living lorebook's text on its way to the AI (src/features/living-lore/living-lore-scan.js and
 * src/shared/living-lore.js), with LoreBase's real delivery after it: an entry the story changed goes in with this
 * chat's text, by its keys or as LoreBase's pick, in the scan's copy alone; another chat, a branch cut before the
 * change, and the feature or VectTauri switched off all send what the lorebook says.
 *
 * Names are made up and match no story.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { oneSelectionRecord } from './lorebase-book-record.js';

const host = vi.hoisted(() => ({ listeners: {}, ready: [], chat: [], metadata: {}, settings: { vecttauri: {} }, books: {}, forced: [], merges: {} }));
vi.mock('../src/sillytavern/chat.js', () => ({
    getContext: () => ({ name1: 'Wren', chat: host.chat, chatMetadata: host.metadata }), getCurrentChatId: () => 'chat-harbor', saveChatMetadataField: vi.fn(),
}));
// SillyTavern waits for each listener before the next; one made last runs after the others.
vi.mock('../src/sillytavern/events.js', () => ({
    eventSource: {
        on: (event, listener) => { (host.listeners[event] ??= []).push(listener); },
        once: (_event, listener) => host.ready.push(listener),
        makeFirst: (event, listener) => { host.listeners[event] = [listener, ...(host.listeners[event] ?? []).filter(each => each !== listener)]; },
        makeLast: (event, listener) => { host.listeners[event] = [...(host.listeners[event] ?? []).filter(each => each !== listener), listener]; },
        emit: async (event, forced) => { if (event === 'worldinfo_force_activate') host.forced.push(...forced); },
    },
    event_types: { APP_READY: 'app_ready', WORLDINFO_ENTRIES_LOADED: 'worldinfo_entries_loaded', WORLDINFO_FORCE_ACTIVATE: 'worldinfo_force_activate', WORLDINFO_SCAN_DONE: 'worldinfo_scan_done' },
}));
vi.mock('../src/sillytavern/identifiers.js', () => ({ getCharaFilename: () => 'keeper' }));
vi.mock('../src/sillytavern/world-info.js', () => ({
    METADATA_KEY: 'world_info', getWorldInfoSettings: () => ({ world_info: { charLore: [] } }), characterLorebooks: () => [], selected_world_info: [],
    world_names: ['Added'], loadWorldInfo: async bookName => host.books[bookName] ?? null,
    loreListReadLast: () => 'globalLore', scanLoopLimit: () => Infinity, worldInfoBudget: () => ({ tokens: 10000, setBy: 'context_percent' }),
}));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: host.settings, saveSettingsDebounced: vi.fn() }));
vi.mock('../src/sillytavern/vector-storage.js', () => ({ isVectorStorageWorldInfoOn: () => false }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), domain: vi.fn(), enabled: () => false } }));
vi.mock('../src/features/eventbase/index.js', () => ({
    collectionInUse: () => ({ collection: { collectionId: 'harbor', registryKey: 'qdrant:harbor' } }),
    readEntityMerges: () => host.merges,
}));

const { LIVING_LORE_KEY, livingEntryKey, readLivingRecord } = await import('../src/shared/living-lore-core.js');
const { withVersion } = await import('../src/features/living-lore/living-lore-core.js');
const { holdLoreForNextScan, initializeLoreBaseDelivery } = await import('../src/features/lorebase/lorebase-delivery.js');
const { initializeLivingLoreScan } = await import('../src/features/living-lore/living-lore-scan.js');
initializeLoreBaseDelivery();
initializeLivingLoreScan();
for (const listener of host.ready) listener();

const ALIVE = 'King Aldric rules the harbor.';
const DEAD = 'King Aldric is dead.';
const messages = count => Array.from({ length: count }, (_, index) => ({ mes: `line ${index}`, send_date: `day ${index}` }));
const recordOf = (bookName, uid) => withVersion(readLivingRecord(undefined), livingEntryKey(bookName, uid), ALIVE,
    { text: DEAD, anchor: 'day 5', readTo: { at: 1, key: 1 }, changes: [] });
const scan = async () => {
    const cached = { uid: 3, comment: 'King', key: ['king'], content: ALIVE };
    const loaded = {
        globalLore: [{ world: 'Harbor', ...cached }, { world: 'Harbor', uid: 4, key: ['bell'], content: 'A bell.' }], characterLore: [], chatLore: [],
        personaLore: [{ world: 'Harbor', uid: 5, comment: 'Wren', key: ['Wren'], content: ALIVE }],
    };
    for (const listener of host.listeners.worldinfo_entries_loaded ?? []) await listener(loaded);
    return loaded;
};

beforeEach(() => {
    host.forced = [];
    host.merges = {};
    host.chat = messages(10);
    host.metadata = { [LIVING_LORE_KEY]: recordOf('Harbor', 3) };
    host.settings.vecttauri = { living_lore_enabled: true, lorebase_enabled: true, vector_backend: 'qdrant' };
    host.books = {};
});

describe("the living lorebook's text in a scan", () => {
    it('stands in for an entry SillyTavern sends by its keys, and leaves every other entry as it was', async () => {
        const { globalLore } = await scan();
        expect(globalLore.map(entry => [entry.content, entry.key])).toEqual([[DEAD, ['king']], ['A bell.', ['bell']]]);
    });

    it("goes in LoreBase's block when LoreBase picks the entry", async () => {
        host.settings.vecttauri.lorebase_books = { Harbor: oneSelectionRecord({ selectedUids: ['3'], lockedToChatIds: ['chat-harbor'] }) };
        holdLoreForNextScan({ sentPicks: [{ bookName: 'Harbor', uid: 3, title: 'King', hasFrame: false }] });
        const loaded = await scan();
        const pick = loaded.globalLore.find(entry => entry.uid === 3);
        expect(pick.content).toContain(DEAD);
        expect(pick.content).not.toContain(ALIVE);
    });

    it('stands in for an entry of a book LoreBase adds to the chat, whose stored copy stays as it was', async () => {
        host.books.Added = { entries: { 0: { uid: 0, comment: 'King', key: ['king'], content: ALIVE } } };
        host.metadata = { vectfox_chat_lorebooks: ['Added'], [LIVING_LORE_KEY]: recordOf('Added', 0) };
        const { chatLore } = await scan();
        expect(chatLore.map(entry => entry.content)).toEqual([DEAD]);
        expect(host.books.Added.entries[0].content).toBe(ALIVE);
    });

    it("sends the persona's update only while the persona is followed", async () => {
        host.metadata = { [LIVING_LORE_KEY]: recordOf('Harbor', 5) };
        host.settings.vecttauri.living_lore_follow_persona = true;
        expect((await scan()).personaLore[0].content).toBe(DEAD);
        host.settings.vecttauri.living_lore_follow_persona = false;
        expect((await scan()).personaLore[0].content).toBe(ALIVE);
    });

    it("treats an entry named only by a name merged with the persona's as the persona's, sending its update only while followed", async () => {
        host.merges = { Wren: ['King'] };
        host.metadata = { [LIVING_LORE_KEY]: recordOf('Harbor', 3) };
        host.settings.vecttauri.living_lore_follow_persona = false;
        expect((await scan()).globalLore[0].content).toBe(ALIVE);
        host.settings.vecttauri.living_lore_follow_persona = true;
        expect((await scan()).globalLore[0].content).toBe(DEAD);
    });

    it.each([
        ['another chat', () => { host.metadata = {}; }],
        ['a branch cut before the change', () => { host.chat = messages(4); }],
        ['the living lorebook off', () => { host.settings.vecttauri.living_lore_enabled = false; }],
        ['VectTauri off', () => { host.settings.vecttauri.enabled = false; }],
        ['a record that cannot be read', () => { host.metadata = { [LIVING_LORE_KEY]: 'broken' }; }],
    ])("is the lorebook's own in %s", async (_, change) => {
        change();
        expect((await scan()).globalLore[0].content).toBe(ALIVE);
    });
});
