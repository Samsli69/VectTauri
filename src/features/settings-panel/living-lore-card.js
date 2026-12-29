/**
 * The WorldInfo page's Living lorebook card, on its own tab: its switch, off by default, with what keeps it from running
 * once on; whether Jev checks the updates; Ask before each update; Check every; Check now, which Stop replaces during a run; the status line; and
 * the entries of the open chat's lorebooks (living-lore-ui.js), searched by title. The entries are read only while the
 * card is shown: as its tab or the page opens, as the chat changes, and as a run ends or an answer of
 * the user's is saved (onLivingLoreChange).
 */
import { getCurrentChatId } from '../../sillytavern/chat.js';
import { log } from '../../sillytavern/log.js';
import { extension_settings, saveSettingsDebounced } from '../../sillytavern/settings.js';
import { emptyState, notice } from '../../shared/gui-dna/gui-dna-core.js';
import { setShown } from '../../shared/gui-dna/gene-behaviours.js';
import { LIVING_LORE_SETTING } from '../../shared/living-lore-core.js';
import { toast } from '../../shared/toast.js';
import {
    LIVING_ACTION, acceptLivingUpdate, applyWaitingUpdates, checkEveryOf, checkLivingLoreNow, livingLoreDecider, livingLoreListMarkup, livingLoreProblem, livingLoreStatus,
    lockLivingEntry, onLivingLoreChange, readLivingLore, rejectLivingUpdate, stopLivingLore, undoLivingUpdate,
} from '../living-lore/index.js';
import { bindLivingLoreTrial } from './living-lore-trial-card.js';
import { bindNumberSetting } from './number-setting.js';
import { LIVING_LORE_ELEMENT_ID as ID, WORLDINFO_TAB, WORLDINFO_TABS_ID } from './worldinfo-page-markup.js';

const LOG = '[VectTauri living lorebook]';
const TOAST_TITLE = 'VectTauri living lorebook';
// How long Check every waits after its last change before the entries are read again, as dragging its slider changes it often.
const COUNT_READ_DELAY_MS = 600;

const card = { settings: null, chat: null, reading: null, word: '', pageIndex: 0, openKey: null, message: '', countTimer: null };
const elementOf = id => document.getElementById(id);
const isCardShown = () => Boolean(elementOf(ID.card)?.getClientRects().length);

function paintStanding() {
    const isOn = card.settings[LIVING_LORE_SETTING.enabled] === true;
    const problem = isOn ? livingLoreProblem() : null;
    elementOf(ID.enabled).checked = isOn;
    elementOf(ID.asksFirst).checked = card.settings[LIVING_LORE_SETTING.asksFirst] === true;
    elementOf(ID.followPersona).checked = card.settings[LIVING_LORE_SETTING.followPersona] === true;
    elementOf(ID.notice).innerHTML = problem ? notice({ status: 'warning', text: problem }) : '';
    elementOf(ID.decider).textContent = livingLoreDecider(card.settings);
    const { isRunning, done, total, text } = livingLoreStatus();
    const progress = total ? `Checking entries: ${done} of ${total}.` : 'Reading the events.';
    elementOf(ID.status).textContent = isRunning ? progress : card.message || text;
    setShown(elementOf(ID.checkNow), !isRunning);
    setShown(elementOf(ID.stop), isRunning);
}

function paintEntries() {
    const { chat } = card;
    if (!chat || chat.problem) {
        elementOf(ID.list).innerHTML = chat ? emptyState({ icon: 'fa-book', text: chat.problem }) : '';
        elementOf(ID.pager).innerHTML = '';
        return;
    }
    const { list, pagerMarkup, pageIndex } = livingLoreListMarkup({ rows: chat.rows, word: card.word, pageIndex: card.pageIndex, openKey: card.openKey });
    card.pageIndex = pageIndex;
    elementOf(ID.list).innerHTML = list;
    elementOf(ID.pager).innerHTML = pagerMarkup;
}

/** Read the open chat's entries, then draw them, unless a later reading started meanwhile. */
async function readEntries() {
    const reading = {};
    card.reading = reading;
    let chat;
    try {
        chat = await readLivingLore();
    } catch (error) {
        log.warn(`${LOG} The card could not read this chat's entries:`, error);
        chat = { problem: "Could not read this chat's entries. See the console." };
    }
    if (card.reading !== reading) return;
    if (chat.chatId !== card.chat?.chatId) Object.assign(card, { pageIndex: 0, openKey: null });
    card.chat = chat;
    paintEntries();
}

function drawAgain() {
    if (!card.settings || !elementOf(ID.card)) return;
    paintStanding();
    if (isCardShown()) void readEntries();
}

/**
 * Draw the card for the open chat, as the page or its tab opens and as the chat changes: the rows of the chat before go at
 * once, as their buttons would mean nothing here.
 */
export function refreshLivingLoreCard() {
    card.message = '';
    if (card.settings && card.chat && card.chat.chatId !== getCurrentChatId()) {
        card.chat = null;
        paintEntries();
    }
    drawAgain();
}

const ANSWERS = {
    [LIVING_ACTION.accept]: acceptLivingUpdate,
    [LIVING_ACTION.reject]: rejectLivingUpdate,
    [LIVING_ACTION.undo]: undoLivingUpdate,
    [LIVING_ACTION.lock]: row => lockLivingEntry(row, true),
    [LIVING_ACTION.unlock]: row => lockLivingEntry(row, false),
};

async function runAction({ livingAction: action, book, uid }) {
    if (action === LIVING_ACTION.previousPage || action === LIVING_ACTION.nextPage) {
        card.pageIndex += action === LIVING_ACTION.nextPage ? 1 : -1;
        paintEntries();
        return;
    }
    // The row as it was drawn: an answer goes to what it showed, or nowhere.
    const row = card.chat?.rows?.find(each => each.bookName === book && String(each.uid) === uid);
    if (!row) return;
    if (action === LIVING_ACTION.show) {
        card.openKey = row.key === card.openKey ? null : row.key;
        paintEntries();
    } else if (ANSWERS[action]) {
        const { problem } = await ANSWERS[action](row);
        if (problem) toast.warning(problem, TOAST_TITLE);
        // A saved answer has the entries read again (onLivingLoreChange), but during a run.
        if (problem || livingLoreStatus().isRunning) drawAgain();
    }
}

async function checkNow() {
    card.message = '';
    const { problem } = await checkLivingLoreNow();
    card.message = problem ?? '';
    paintStanding();
}

function bindSwitch(id, key, onChange = () => {}) {
    elementOf(id).addEventListener('change', (event) => {
        card.settings[key] = event.currentTarget.checked;
        Object.assign(extension_settings.vecttauri, card.settings);
        saveSettingsDebounced();
        onChange(card.settings[key]);
        paintStanding();
    });
}

/**
 * Wire the card. Called once, as the panel is mounted.
 * @param {object} settings - VectTauri settings
 */
export function bindLivingLoreCard(settings) {
    Object.assign(card, { settings, chat: null, reading: null, word: '', pageIndex: 0, openKey: null, message: '' });
    bindSwitch(ID.enabled, LIVING_LORE_SETTING.enabled, (isOn) => {
        if (!isOn) stopLivingLore();
    });
    bindSwitch(ID.asksFirst, LIVING_LORE_SETTING.asksFirst, (isOn) => {
        if (!isOn) applyWaitingUpdates().catch(error => log.error(`${LOG} The updates waiting could not be applied:`, error));
    });
    bindSwitch(ID.followPersona, LIVING_LORE_SETTING.followPersona, () => drawAgain());
    bindNumberSetting(settings, { id: ID.checkEvery, key: LIVING_LORE_SETTING.checkEvery, initial: checkEveryOf(settings[LIVING_LORE_SETTING.checkEvery]), isInteger: true });
    elementOf(ID.checkEvery).addEventListener('input', () => {
        clearTimeout(card.countTimer);
        card.countTimer = setTimeout(drawAgain, COUNT_READ_DELAY_MS);
    });
    elementOf(ID.checkNow).addEventListener('click', () => {
        checkNow().catch(error => log.error(`${LOG} Check now failed:`, error));
    });
    elementOf(ID.stop).addEventListener('click', stopLivingLore);
    bindLivingLoreTrial();
    elementOf(ID.search).addEventListener('input', (event) => {
        Object.assign(card, { word: event.currentTarget.value, pageIndex: 0 });
        paintEntries();
    });
    elementOf(ID.card).addEventListener('click', (event) => {
        const control = event.target instanceof Element ? event.target.closest('[data-living-action]') : null;
        if (control && !control.disabled) runAction(control.dataset).catch(error => log.error(`${LOG} A button of the card failed:`, error));
    });
    document.querySelector(`[data-vfx-subtabs="${WORLDINFO_TABS_ID}"]`)?.addEventListener('vfx-subtab-change', (event) => {
        if (event.detail.tab === WORLDINFO_TAB.livingLore) refreshLivingLoreCard();
    });
    onLivingLoreChange(() => {
        // Why the last button did nothing holds until a run goes on.
        if (!livingLoreStatus().isRunning) {
            drawAgain();
            return;
        }
        card.message = '';
        paintStanding();
    });
    paintStanding();
}
