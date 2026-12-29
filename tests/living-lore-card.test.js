/**
 * @vitest-environment jsdom
 *
 * The WorldInfo page's Living lorebook card (src/features/settings-panel/living-lore-card.js) on its real markup and
 * rows (living-lore-ui.js), the living lorebook itself mocked: an update shows what it takes out, what it puts in, why
 * and by which events, with Accept and Reject; an updated entry has Undo; each entry has Lock; and the switches save.
 *
 * Names are made up and match no story.
 */
/* global document, getComputedStyle -- this file runs under the jsdom environment */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ chatId: 'chat-1', settings: {}, chat: null, status: null, problem: null, listener: null, decider: '' }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: vi.fn(), error: vi.fn() } }));
vi.mock('../src/sillytavern/chat.js', () => ({ getCurrentChatId: () => host.chatId }));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: { get vecttauri() { return host.settings; } }, saveSettingsDebounced: vi.fn() }));
vi.mock('../src/shared/toast.js', () => ({ toast: { warning: vi.fn() } }));
vi.mock('../src/features/settings-panel/number-setting.js', () => ({ bindNumberSetting: vi.fn() }));
vi.mock('../src/features/living-lore/index.js', async () => ({
    ...await import('../src/features/living-lore/living-lore-ui.js'),
    ...await import('../src/features/living-lore/living-lore-core.js'),
    readLivingLore: vi.fn(async () => host.chat),
    livingLoreStatus: () => host.status,
    livingLoreProblem: () => host.problem,
    livingLoreDecider: () => host.decider,
    onLivingLoreChange: (listener) => { host.listener = listener; },
    applyWaitingUpdates: vi.fn(async () => {}), acceptLivingUpdate: vi.fn(async () => ({ problem: null })), rejectLivingUpdate: vi.fn(async () => ({ problem: null })),
    undoLivingUpdate: vi.fn(async () => ({ problem: 'It changed.' })), lockLivingEntry: vi.fn(async () => ({ problem: null })),
    checkLivingLoreNow: vi.fn(async () => ({ problem: 'Nothing new.' })), stopLivingLore: vi.fn(),
}));

const living = await import('../src/features/living-lore/index.js');
const { saveSettingsDebounced } = await import('../src/sillytavern/settings.js');
const { toast } = await import('../src/shared/toast.js');
const { LIVING_LORE_ELEMENT_ID: ID, WORLDINFO_TAB, worldInfoPageMarkup } = await import('../src/features/settings-panel/worldinfo-page-markup.js');
const { bindLivingLoreCard, refreshLivingLoreCard } = await import('../src/features/settings-panel/living-lore-card.js');

const row = (extra) => ({
    bookName: 'Harbor', uid: 1, key: 'k', title: 'King Aldric', state: 'followed', skipReason: null, original: 'He rules.', text: 'He rules.',
    newEvents: [], newEventCount: 0, isUpdated: false, canUndo: false, version: null, proposal: null, ...extra,
});
const version = {
    text: 'He is dead.', anchor: 'day 1', readTo: { at: 1, key: 1 },
    changes: [{ before: 'He rules <b>all</b>.', after: 'He is dead.', why: 'He was killed.', events: ['Aldric fell.'] }, { before: '', after: 'Ysolde rules.', why: '', events: ['Ysolde was crowned.'] }],
};
const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const element = id => document.getElementById(id);
const open = async (rows) => {
    host.chat = Array.isArray(rows) ? { problem: null, chatId: 'chat-1', rows } : rows;
    refreshLivingLoreCard();
    await settle();
};
const buttonsOf = () => [...element(ID.list).querySelectorAll('[data-living-action]')].map(button => button.dataset.livingAction);
const press = async (action) => {
    element(ID.card).querySelector(`[data-living-action="${action}"]`).click();
    await settle();
};

beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(host, { chatId: 'chat-1', settings: {}, chat: null, status: { isRunning: false, done: 0, total: 0, text: '' }, problem: null });
    document.body.innerHTML = worldInfoPageMarkup();
    // jsdom lays nothing out, so a shown card says so itself.
    element(ID.card).getClientRects = () => [{}];
    bindLivingLoreCard(host.settings);
});

describe('the Living lorebook card', () => {
    it('is on its own tab, off, and does not ask first', () => {
        expect(element(ID.card).closest('[data-vfx-subtab-panel]').dataset.vfxSubtabPanel).toBe(WORLDINFO_TAB.livingLore);
        expect([element(ID.enabled).checked, element(ID.asksFirst).checked, element(ID.followPersona).checked]).toEqual([false, false, false]);
    });

    it('says who checks the updates, as it stands each time the tab opens', async () => {
        for (const decider of ['Choose a Jev profile.', 'Jev checks each update.']) {
            host.decider = decider;
            await open([row()]);
            expect(element(ID.decider).textContent).toBe(decider);
        }
    });

    it('shows an update to review: out, in, why and the events, as text', async () => {
        await open([row({ state: 'to_review', proposal: version })]);
        const text = element(ID.list).textContent;
        for (const part of ['King Aldric', 'Harbor', 'He rules <b>all</b>.', 'He is dead.', 'He was killed.', 'Aldric fell.', 'Ysolde rules.']) expect(text).toContain(part);
        expect(element(ID.list).querySelector('b')).toBeNull();
        expect(buttonsOf()).toEqual(['accept', 'reject', 'lock']);
        await press('accept');
        expect(living.acceptLivingUpdate).toHaveBeenCalledWith(host.chat.rows[0]);
        await press('reject');
        expect(living.rejectLivingUpdate).toHaveBeenCalledWith(host.chat.rows[0]);
    });

    it('keeps Show and Undo for the update sent now while a new one waits', async () => {
        await open([row({ state: 'to_review', proposal: version, isUpdated: true, canUndo: true, version, text: 'The text of now.' })]);
        expect(buttonsOf()).toEqual(['accept', 'reject', 'show', 'undo', 'lock']);
        await press('show');
        expect(element(ID.list).textContent).toContain('The text of now.');
    });

    it('takes the rows of the chat before away at once, while the new one is read', async () => {
        await open([row({ state: 'to_review', proposal: version })]);
        host.chatId = 'chat-2';
        living.readLivingLore.mockReturnValueOnce(new Promise(() => {}));
        refreshLivingLoreCard();
        expect(buttonsOf()).toEqual([]);
    });

    it('shows an updated entry with its text here, and why Undo did nothing', async () => {
        await open([row({ isUpdated: true, canUndo: true, version, text: 'He is dead.\nLong live Ysolde.' })]);
        expect(buttonsOf()).toEqual(['show', 'undo', 'lock']);
        expect(element(ID.list).textContent).not.toContain('Long live Ysolde.');
        await press('show');
        expect(element(ID.list).textContent).toContain('Long live Ysolde.');
        await press('undo');
        expect(toast.warning).toHaveBeenCalledWith('It changed.', expect.any(String));
        await open([row({ isUpdated: true, version })]);
        expect(buttonsOf()).toEqual(['show', 'lock']);
    });

    it('reads the entries again after an answer given during a run', async () => {
        await open([row({ state: 'to_review', proposal: version })]);
        host.status = { isRunning: true, done: 1, total: 3, text: '' };
        host.chat = { ...host.chat, rows: [row({})] };
        await press('accept');
        expect(buttonsOf()).toEqual(['lock']);
    });

    it('locks and unlocks, and offers nothing on an entry it does not follow', async () => {
        await open([row({ state: 'locked' }), row({ uid: 2, title: 'Wren', state: 'skipped', skipReason: 'persona' })]);
        expect(buttonsOf()).toEqual(['unlock']);
        expect(element(ID.list).textContent).toContain('About your persona');
        await press('unlock');
        expect(living.lockLivingEntry).toHaveBeenCalledWith(host.chat.rows[0], false);
    });

    it('puts what waits for an answer first, finds an entry by its title, and turns pages', async () => {
        const many = Array.from({ length: 25 }, (_, uid) => row({ uid, title: `Place ${uid}` }));
        await open([...many, row({ uid: 99, title: 'King Aldric', state: 'to_review', proposal: version })]);
        expect(element(ID.list).textContent.indexOf('King Aldric')).toBeLessThan(element(ID.list).textContent.indexOf('Place 0'));
        expect(element(ID.list).textContent).not.toContain('Place 24');
        await press('page-next');
        expect(element(ID.list).textContent).toContain('Place 24');
        element(ID.search).value = 'aldric';
        element(ID.search).dispatchEvent(new Event('input'));
        expect(element(ID.list).textContent).toContain('King Aldric');
        expect(element(ID.list).textContent).not.toContain('Place');
    });

    it('says why the chat has none, and what keeps it from running once on', async () => {
        await open({ problem: 'This chat has no stored events yet.' });
        expect(element(ID.list).textContent).toContain('This chat has no stored events yet.');
        host.problem = 'The living lorebook needs the Qdrant backend.';
        host.settings.living_lore_enabled = true;
        refreshLivingLoreCard();
        expect(element(ID.notice).textContent).toContain('needs the Qdrant backend');
    });

    it('saves its switches', () => {
        host.chat = { problem: null, chatId: 'chat-1', rows: [] };
        for (const [id, key] of [[ID.enabled, 'living_lore_enabled'], [ID.asksFirst, 'living_lore_asks_first'], [ID.followPersona, 'living_lore_follow_persona']]) {
            element(id).checked = true;
            element(id).dispatchEvent(new Event('change'));
            expect(host.settings[key]).toBe(true);
        }
        expect(saveSettingsDebounced).toHaveBeenCalledTimes(3);
        expect(living.stopLivingLore).not.toHaveBeenCalled();
        expect(living.applyWaitingUpdates).not.toHaveBeenCalled();
        element(ID.asksFirst).checked = false;
        element(ID.asksFirst).dispatchEvent(new Event('change'));
        expect(living.applyWaitingUpdates).toHaveBeenCalledTimes(1);
        element(ID.enabled).checked = false;
        element(ID.enabled).dispatchEvent(new Event('change'));
        expect(living.stopLivingLore).toHaveBeenCalled();
    });

    it('says how far a run is, with Stop in place of Check now, and why Check now did nothing', async () => {
        await open([]);
        element(ID.checkNow).click();
        await settle();
        expect(element(ID.status).textContent).toBe('Nothing new.');
        host.status = { isRunning: true, done: 1, total: 3, text: '' };
        host.listener();
        expect(element(ID.status).textContent).toBe('Checking entries: 1 of 3.');
        expect([element(ID.checkNow).style.display, element(ID.stop).style.display]).toEqual(['none', '']);
        element(ID.stop).click();
        expect(living.stopLivingLore).toHaveBeenCalled();
        host.status = { isRunning: false, done: 0, total: 0, text: 'Last check: 3 entries.' };
        host.listener();
        expect(element(ID.status).textContent).toBe('Last check: 3 entries.');
    });

    it("hides the button that does not apply, under the panel's own styles", async () => {
        const style = document.createElement('style');
        style.textContent = readFileSync('src/shared/gui-dna/gui-dna.css', 'utf8');
        document.head.append(style);
        document.body.classList.add('vfx-ui');
        await open([]);
        expect([getComputedStyle(element(ID.stop)).display, getComputedStyle(element(ID.checkNow)).display]).toEqual(['none', 'inline-flex']);
        style.remove();
    });
});
