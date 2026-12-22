/**
 * @vitest-environment jsdom
 *
 * "Where were we?" (src/features/recap/recap-dialog.js): the latest events, the open threads and the Story State note
 * of the open chat, read from the collection in use, filtered to what a reply could recall, and shown as text.
 */
/* global document -- this file runs under the jsdom environment */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ settings: {}, chatIds: ['chat-a'], inUse: null, events: [], note: '' }));

vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: { get vecttauri() { return host.settings; } } }));
vi.mock('../src/sillytavern/popup.js', () => ({ noticePopup: vi.fn(async () => {}) }));
// The barrel also exports the receipt, whose own tests are memory-receipt.test.js.
vi.mock('../src/features/recap/memory-receipt.js', () => ({ initializeMemoryReceipt: vi.fn() }));
vi.mock('../src/shared/chat-messages.js', () => ({ storyMessages: () => ['messages'] }));
vi.mock('../src/shared/collection-ids.js', () => ({
    getChatUUID: () => (host.chatIds.length > 1 ? host.chatIds.shift() : host.chatIds[0]),
}));
vi.mock('../src/features/vecttauri/index.js', () => ({ currentStoryStateText: vi.fn(() => host.note) }));
vi.mock('../src/features/eventbase/index.js', async () => ({
    ThreadIndex: (await vi.importActual('../src/features/eventbase/eventbase-threads-core.js')).ThreadIndex,
    collectionInUse: vi.fn(() => ({ collection: host.inUse })),
    listStoryEvents: vi.fn(async () => host.events),
    branchCheck: vi.fn(() => () => true),
    currentMemory: vi.fn(() => event => event.summary !== 'from elsewhere'),
}));

const { noticePopup } = await import('../src/sillytavern/popup.js');
const { listStoryEvents, currentMemory } = await import('../src/features/eventbase/index.js');
const { openRecap } = await import('../src/features/recap/index.js');

const event = (n, extra = {}) => ({ event_id: `e${n}`, source_window_end: n, summary: `s${n}`, ...extra });

async function shown() {
    await openRecap();
    const body = noticePopup.mock.calls.at(-1)[1].body;
    return { body, text: body.textContent, headings: [...body.querySelectorAll('h4')].map(h => h.textContent) };
}

beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '';
    host.settings = { story_state_enabled: true };
    host.chatIds = ['chat-a'];
    host.inUse = { collectionId: 'col', registryKey: 'qdrant:col' };
    host.events = [event(1, { summary: 'Tav bought armour', open_threads: ['Prepare the expedition'] })];
    host.note = 'At the gate of Baldur.';
});

describe('Where were we?', () => {
    it('shows Latest events, Open threads and Current situation', async () => {
        const { text, headings } = await shown();
        expect(headings).toEqual(['Latest events', 'Open threads', 'Current situation']);
        expect(text).toContain('msg 1');
        expect(text).toContain('Tav bought armour');
        expect(text).toContain('Prepare the expedition');
        expect(text).toContain('At the gate of Baldur.');
    });

    it.each([
        ['Story State is off', () => { host.settings.story_state_enabled = false; }],
        ['strict isolation is on', () => { host.settings.eventbase_branch_isolation = true; }],
        ['the note is blank', () => { host.note = '  '; }],
    ])('leaves out Current situation when %s', async (_, arrange) => {
        arrange();
        expect((await shown()).headings).not.toContain('Current situation');
    });

    it('filters as recall does under strict isolation', async () => {
        host.settings.eventbase_branch_isolation = true;
        host.events = [event(1), event(2, { summary: 'from elsewhere' })];
        const { text } = await shown();
        expect(text).toContain('s1');
        expect(text).not.toContain('from elsewhere');
        expect(currentMemory).toHaveBeenCalledWith(['messages'], ['qdrant:col', 'col']);
        // The listing carries no frame; the filter needs the collection's own.
        expect(listStoryEvents).toHaveBeenCalledWith('col', host.settings);
    });

    it('says there is no collection', async () => {
        host.inUse = null;
        expect((await shown()).text).toBe('Where were we?Select an EventBase collection for this chat.');
        expect(listStoryEvents).not.toHaveBeenCalled();
    });

    it('says the memory could not be read', async () => {
        host.events = null;
        expect((await shown()).text).toBe('Where were we?The memory could not be read.');
    });

    it('says nothing is remembered yet', async () => {
        host.events = [];
        host.note = '';
        expect((await shown()).text).toBe('Where were we?No memories yet in this chat.');
    });

    it('shows nothing after a chat change', async () => {
        host.chatIds = ['chat-a', 'chat-b'];
        await openRecap();
        expect(noticePopup).not.toHaveBeenCalled();
    });

    it('shows stored text as text', async () => {
        host.events = [event(1, { summary: '<img src=x onerror=alert(1)>' })];
        const { body, text } = await shown();
        expect(body.querySelector('img')).toBeNull();
        expect(text).toContain('<img src=x onerror=alert(1)>');
    });

    it('speaks French when the interface does', async () => {
        host.settings.ui_language = 'fr';
        const { headings } = await shown();
        expect(headings).toEqual(['Derniers événements', 'Fils en suspens', 'Situation actuelle']);
    });
});
