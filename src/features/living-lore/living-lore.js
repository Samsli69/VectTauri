/**
 * The living lorebook (Doc/features/living-lore.md): the entries of the lorebooks the open chat loads follow its story.
 * After an EventBase run, each entry enough new events name is read by LoreBase's model with those events, one call an
 * entry, five entries at most; Check now reads every entry with a new event, once the user says yes. What the events
 * change becomes an update, applied at once, or proposed on the WorldInfo page with Ask before each update on. An update is kept with
 * the chat (src/shared/living-lore.js) and stands in for the entry's text in its scans (living-lore-scan.js); no
 * lorebook is ever written.
 *
 * Entity-Lore's own lorebook is left to it, as it catches its entries up itself, and an entry about the persona is
 * never followed. A run has no progress panel, as Entity-Lore's, started by the same EventBase run, may be on it: the
 * card shows how far it is, and its Stop. A run ends as another chat opens. Each answer is saved only while its chat is
 * open and holds the messages it rests on, and the entry is still the one the model read, not locked, edited or updated
 * since. Each answer of the user's names the row it was given on, and goes to nothing else.
 */
import { getCurrentChatId } from '../../sillytavern/chat.js';
import { eventSource, event_types } from '../../sillytavern/events.js';
import { log } from '../../sillytavern/log.js';
import { confirmPopup } from '../../sillytavern/popup.js';
import { extension_settings } from '../../sillytavern/settings.js';
import { CallQueue } from '../../shared/call-queue.js';
import { storyMessages } from '../../shared/chat-messages.js';
import { counted } from '../../shared/counted.js';
import { isLivingLoreOn, openChatLivingRecord, saveOpenChatLivingRecord } from '../../shared/living-lore.js';
import { LIVING_LORE_SETTING, anchorsOf, livingEntryKey, textHash } from '../../shared/living-lore-core.js';
import { isInvalidModelConfigError, notifyInvalidModel } from '../../shared/model-config-notifier.js';
import { chatPersonaNames } from '../../shared/persona-names.js';
import { startTimedRun } from '../../shared/timed-run.js';
import { toast } from '../../shared/toast.js';
import { entityLoreBookNameOf } from '../entity-lore/index.js';
import {
    collectionInUse, formatStoryLine, holdsName, inTimelineOrder, readChatStoryEvents, sourceMessageHashes,
} from '../eventbase/index.js';
import {
    THINKING_TOKEN_ALLOWANCE, askTextOnLoreBase, chatBookNames, estimatedTokens, loadBookEntries, resolveLoreBaseLlmConfig, withoutDecoratorLines,
} from '../lorebase/index.js';
import {
    LIVING_STATE, applyEdits, checkEveryOf, entriesToCheck, eventNamer, eventPlacer, livingRow, longestTextOf, positionOf, withChecked, withLocked, withProposal,
    withProposalAccepted, withProposalRejected, withUndone, withVersion,
} from './living-lore-core.js';
import { editMessages, readEditsAnswer } from './living-lore-prompts.js';

/** @typedef {import('./living-lore-core.js').LivingRow & {chatId: string}} ShownRow */

const LOG = '[VectTauri living lorebook]';
const LABEL = 'Living lorebook';
const TOAST_TITLE = 'VectTauri living lorebook';
const ENTRIES_PER_AUTOMATIC_RUN = 5;
const ENTRIES_AT_ONCE = 3;
const CALL_TIMEOUT_MS = 180000;
const EVENT_TOKENS_PER_CALL = 30000;
const REQUEST = { maxTokens: 3000 + THINKING_TOKEN_ALLOWANCE, reasoningEffort: 'low' };

const PROBLEM = Object.freeze({
    off: 'Turn the living lorebook on first.',
    noQdrant: 'The living lorebook needs the Qdrant backend.',
    running: 'The living lorebook is checking entries already.',
    otherChat: 'Another chat was opened, so nothing was changed.',
    entryGone: 'Its lorebook no longer has this entry.',
    changed: 'The entry or its update changed since. Look at it again.',
    nothingNew: 'No new event names an entry of this chat\'s lorebooks.',
});

/** The run under way: {run, chatId, done, total}; null while none is. */
let active = null;
let isRunAgain = false;
/** The last run's outcome: {chatId, text}. */
let lastRun = null;
const listeners = new Set();

/**
 * Hear of each change of the open chat's living lorebook: a run's progress and end, and an answer of the user's.
 * @param {() => void} listener
 * @returns {() => void} Stops it
 */
export function onLivingLoreChange(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function tellChanged() {
    for (const listener of listeners) {
        try {
            listener();
        } catch (error) {
            log.warn(`${LOG} A listener failed:`, error);
        }
    }
}

/** Why the living lorebook cannot run now, or null. */
export function livingLoreProblem(settings = extension_settings.vecttauri) {
    if (!isLivingLoreOn(settings)) return PROBLEM.off;
    if (settings.vector_backend !== 'qdrant') return PROBLEM.noQdrant;
    const connection = resolveLoreBaseLlmConfig(settings);
    return connection.ok ? null : connection.problem ?? "Set LoreBase's model on the Main tab first.";
}

/** How far the run under way is, and what the last one in the open chat came to. */
export function livingLoreStatus() {
    const isLastHere = lastRun?.chatId === getCurrentChatId();
    return { isRunning: Boolean(active), done: active?.done ?? 0, total: active?.total ?? 0, text: isLastHere ? lastRun.text : '' };
}

/** End the run under way: the calls waiting never start, and an answer that comes is dropped. */
export function stopLivingLore() {
    isRunAgain = false;
    active?.run.end();
}

/** The entries of the chat's lorebooks that can be sent, but Entity-Lore's own. */
async function followedEntries(entityLoreBook) {
    const entries = [];
    for (const bookName of chatBookNames().filter(name => name !== entityLoreBook)) {
        try {
            for (const entry of await loadBookEntries(bookName)) if (entry.disable !== true) entries.push({ bookName, entry });
        } catch (error) {
            log.warn(`${LOG} Lorebook "${bookName}" could not be read, so its entries are not followed now:`, error);
        }
    }
    return entries;
}

const checkEveryNow = () => checkEveryOf(extension_settings.vecttauri[LIVING_LORE_SETTING.checkEvery]);

/**
 * Where each entry of the open chat's lorebooks stands. An event of a message the chat no longer holds counts for none.
 * @param {{isAsked?: boolean}} [options] - isAsked: any new event makes an entry due, for Check now
 * @returns {Promise<{problem: string}|{problem: null, chatId: string, rows: ShownRow[], anchors: Map<string, number>}>}
 */
export async function readLivingLore({ isAsked = false } = {}) {
    const chatId = getCurrentChatId();
    const story = await readChatStoryEvents(extension_settings.vecttauri);
    if (story.problem) return { problem: story.problem };
    const entries = await followedEntries(entityLoreBookNameOf(story.registryKey));
    if (getCurrentChatId() !== chatId) return { problem: PROBLEM.otherChat };
    const messages = storyMessages();
    const placeOf = eventPlacer(messages, sourceMessageHashes);
    const events = story.events.map(event => ({ ...event, place: placeOf(event) })).filter(event => event.place !== null);
    const anchors = anchorsOf(messages);
    const read = { record: openChatLivingRecord(), anchors, checkEvery: checkEveryNow(), isAsked, personaNames: chatPersonaNames(), eventsNaming: eventNamer(events, holdsName) };
    return { problem: null, chatId, anchors, rows: entries.map(({ bookName, entry }) => ({ ...livingRow({ bookName, entry, ...read }), chatId })) };
}

// ---------------------------------------------------------------------------- A run

/**
 * An EventBase run ended: check the entries it made due, at most five. One that ends during a run has one more follow it.
 * @param {{collectionId: string, eventsAdded: number}} run
 */
export function checkLivingLoreAfterEventBase({ collectionId, eventsAdded }) {
    const settings = extension_settings.vecttauri;
    if (!(eventsAdded > 0) || livingLoreProblem(settings)) return;
    if (collectionInUse(settings).collection?.collectionId !== collectionId) return;
    if (active) {
        isRunAgain = true;
        return;
    }
    void runOnDue(ENTRIES_PER_AUTOMATIC_RUN);
}

/**
 * Check every entry a new event names, once the user says yes to the calls it makes.
 * @returns {Promise<{problem: string|null}>} Why nothing ran, or null
 */
export async function checkLivingLoreNow() {
    const problemNow = () => (active ? PROBLEM.running : livingLoreProblem());
    const problem = problemNow();
    if (problem) return { problem };
    const chat = await readLivingLore({ isAsked: true });
    if (chat.problem) return { problem: chat.problem };
    const count = entriesToCheck(chat.rows, Infinity).length;
    if (!count) return { problem: PROBLEM.nothingNew };
    const question = [{ text: `Check ${counted(count, 'entry', 'entries')} against the new events? LoreBase's model gets one request for each.` }];
    if (!await confirmPopup(question, { okButton: 'Check', isCostly: true })) return { problem: null };
    if (getCurrentChatId() !== chat.chatId) return { problem: PROBLEM.otherChat };
    const lateProblem = problemNow();
    if (lateProblem) return { problem: lateProblem };
    await runOnDue(Infinity, { isAsked: true });
    return { problem: null };
}

/** One run on the entries due, then one more when an EventBase run ended during it. Never throws. */
async function runOnDue(limit, options) {
    const run = startTimedRun({ name: LABEL, timeLimitMs: null });
    const chatId = getCurrentChatId();
    active = { run, chatId, done: 0, total: 0 };
    eventSource.on(event_types.CHAT_CHANGED, run.end);
    try {
        let chat = await readLivingLore(options);
        if (await acceptWaiting(chat)) chat = await readLivingLore(options);
        if (chat.problem) log.verbose(`${LOG} Nothing checked: ${chat.problem}`);
        else await checkEntries({ job: active, placeNames: [...chat.anchors.keys()] }, entriesToCheck(chat.rows, limit));
    } catch (error) {
        log.error(`${LOG} The run failed:`, error);
    } finally {
        eventSource.removeListener(event_types.CHAT_CHANGED, run.end);
        active = null;
    }
    tellChanged();
    if (!isRunAgain) return;
    isRunAgain = false;
    if (getCurrentChatId() === chatId && !livingLoreProblem()) await runOnDue(ENTRIES_PER_AUTOMATIC_RUN);
}

const RESULT = Object.freeze({ proposed: 'proposed', updated: 'updated', unchanged: 'unchanged', failed: 'failed', dropped: 'dropped' });

/** @param {{job: object, placeNames: string[]}} reading - placeNames: the anchor of each message, by its place */
async function checkEntries({ job, placeNames }, rows) {
    if (!rows.length) return;
    job.total = rows.length;
    tellChanged();
    const ask = askTextOnLoreBase(resolveLoreBaseLlmConfig(extension_settings.vecttauri), { timeoutMs: CALL_TIMEOUT_MS, contextLabel: LABEL, signal: job.run.signal });
    const queue = new CallQueue({ callsAtOnce: ENTRIES_AT_ONCE });
    const results = await Promise.all(rows.map(row => queue.run(async () => {
        const result = await checkEntry(job, row, { ask, placeNames });
        job.done += 1;
        tellChanged();
        return result;
    }, { signal: job.run.signal }).catch(() => RESULT.dropped)));
    reportRun(job, rows, results);
}

/** What the run came to, for the card, and a toast for what the user has to see: updates to review, or made. */
function reportRun(job, rows, results) {
    const titlesOf = result => rows.filter((_, index) => results[index] === result).map(row => row.title);
    const [proposed, updated, unchanged, failed] = [RESULT.proposed, RESULT.updated, RESULT.unchanged, RESULT.failed].map(titlesOf);
    const parts = [
        proposed.length && `${proposed.length} to review`, updated.length && `${updated.length} updated`,
        unchanged.length && `${unchanged.length} unchanged`, failed.length && `${failed.length} failed, see the console`,
    ].filter(Boolean);
    const checked = proposed.length + updated.length + unchanged.length + failed.length;
    lastRun = { chatId: job.chatId, text: `Last check: ${counted(checked, 'entry', 'entries')}${parts.length ? `. ${parts.join(', ')}` : ''}.` };
    log.lifecycle(`${LOG} ${lastRun.text}`);
    if (getCurrentChatId() !== job.chatId) return;
    if (proposed.length) toast.info(`Updates to review on the WorldInfo page: ${proposed.join(', ')}.`, TOAST_TITLE);
    if (updated.length) toast.info(`Updated for this chat: ${updated.join(', ')}.`, TOAST_TITLE);
}

/**
 * The first of an entry's new events one call can read, at least one, with their lines: those from before the messages its
 * text was read against first, then the others, each in the story's order.
 */
function eventsForCall({ newEvents, reach }) {
    let tokens = 0;
    const read = newEvents.filter((event, index) => {
        tokens += tokens > EVENT_TOKENS_PER_CALL ? 0 : estimatedTokens(formatStoryLine(event));
        return !index || tokens <= EVENT_TOKENS_PER_CALL;
    });
    const isEarlier = event => event.place < reach;
    const earlier = inTimelineOrder(read.filter(isEarlier));
    const later = inTimelineOrder(read.filter(event => !isEarlier(event)));
    // The prompt numbers the lines itself; the chat position a story line opens with would read as another number.
    const eventLines = [...earlier, ...later].map(event => formatStoryLine(event).replace(/^- #[^:]*:\s*/, ''));
    return { read, eventLines, earlierCount: earlier.length };
}

/**
 * One entry read against its new events, and what came of it saved. A call that failed leaves it due; an answer that
 * cannot be used has it wait for as many new events again, as the same question would get the same answer.
 * @returns {Promise<string>} A RESULT
 */
async function checkEntry(job, row, { ask, placeNames }) {
    const { read, eventLines, earlierCount } = eventsForCall(row);
    // Its own events, and what the text they change rests on: with either gone, the update is not this chat's.
    const anchor = placeNames[Math.max(row.reach, ...read.map(event => event.place))];
    if (!isLivingLoreOn()) job.run.end();
    if (job.run.signal.aborted || !holdsAnchor(anchor)) return RESULT.dropped;
    const body = withoutDecoratorLines(row.text);
    const opening = row.text.slice(0, row.text.length - body.length);
    const messages = editMessages({ title: row.title, body, eventLines, earlierCount, maxCharacters: longestTextOf(row.original.length) });
    let raw;
    try {
        raw = await ask(messages, REQUEST);
    } catch (error) {
        if (job.run.signal.aborted) return RESULT.dropped;
        log.warn(`${LOG} ${row.title}: the request failed, so the entry stays due:`, error);
        if (isInvalidModelConfigError(error)) {
            if (!job.isModelRefused) notifyInvalidModel(error.message);
            job.isModelRefused = true;
            job.run.end();
        }
        return RESULT.failed;
    }
    const edited = readEdits(raw, body, { eventLines, originalLength: row.original.length });
    const readTo = positionOf(read.at(-1));
    const change = changeFor(edited, { row, opening, anchor, readTo });
    if (!await saveAnswer(job, row, { anchor, change })) return RESULT.dropped;
    if (edited.problem) {
        log.warn(`${LOG} ${row.title}: the answer was not used, as ${edited.problem}`);
        return RESULT.failed;
    }
    if (!edited.changes.length) return RESULT.unchanged;
    return asksFirst() ? RESULT.proposed : RESULT.updated;
}

const asksFirst = () => extension_settings.vecttauri[LIVING_LORE_SETTING.asksFirst] === true;

const holdsAnchor = anchor => anchorsOf(storyMessages()).has(anchor);

function readEdits(raw, body, shown) {
    const edits = readEditsAnswer(raw);
    return edits ? applyEdits(body, edits, shown) : { problem: 'it could not be read' };
}

/** What an answer does to the record. */
function changeFor(edited, { row, opening, anchor, readTo }) {
    const { key, original } = row;
    if (edited.problem) {
        const retryAtCount = row.newEventCount + checkEveryNow();
        return record => withChecked(record, key, original, { retryAtCount });
    }
    if (!edited.changes.length) return record => withChecked(record, key, original, { readTo, anchor });
    const version = { text: opening + edited.text, anchor, readTo, changes: edited.changes, basedOn: textHash(row.text) };
    return record => (asksFirst() ? withProposal : withVersion)(record, key, original, version);
}

/** Save an answer, unless its run ended or the entry is no longer the one the model read. */
async function saveAnswer(job, row, { anchor, change }) {
    const entry = await entryNow(row.bookName, row.uid);
    if (job.run.signal.aborted || getCurrentChatId() !== job.chatId || !isLivingLoreOn() || !holdsAnchor(anchor)) return false;
    if (!entry || String(entry.content ?? '') !== row.original) return false;
    const record = openChatLivingRecord();
    const now = standingOf(row.bookName, entry, record);
    if (now.text !== row.text || now.state === LIVING_STATE.locked || now.proposal) return false;
    await saveOpenChatLivingRecord(change(record));
    return true;
}

// ---------------------------------------------------------------------------- The user's answers

async function entryNow(bookName, uid) {
    try {
        return (await loadBookEntries(bookName)).find(entry => String(entry.uid) === String(uid)) ?? null;
    } catch (error) {
        log.warn(`${LOG} Lorebook "${bookName}" could not be read:`, error);
        return null;
    }
}

/** An entry's text, update and lock in the open chat, its events left aside. */
const standingOf = (bookName, entry, record) => livingRow({
    bookName, entry, record, anchors: anchorsOf(storyMessages()), checkEvery: 1, personaNames: [], eventsNaming: () => [],
});

/**
 * Change one entry's record, in the chat its row was read in, while it still stands as that row shows it.
 * @param {ShownRow} row
 * @param {(record: object, key: string, original: string, anchors: Map<string, number>) => object|null} change - null refuses
 * @returns {Promise<{problem: string|null}>}
 */
async function answerFor({ bookName, uid, chatId, shown }, change) {
    const entry = await entryNow(bookName, uid);
    if (getCurrentChatId() !== chatId) return { problem: PROBLEM.otherChat };
    if (!entry) return { problem: PROBLEM.entryGone };
    const before = openChatLivingRecord();
    if (standingOf(bookName, entry, before).shown !== shown) return { problem: PROBLEM.changed };
    const record = change(before, livingEntryKey(bookName, uid), String(entry.content ?? ''), anchorsOf(storyMessages()));
    if (!record) return { problem: PROBLEM.changed };
    await saveOpenChatLivingRecord(record);
    tellChanged();
    return { problem: null };
}

/**
 * Put in the updates left waiting from when the user was asked first, now that they are not: an entry with one waiting is
 * checked no further.
 * @param {{problem: string}|{problem: null, rows: ShownRow[], anchors: Map<string, number>}} chat - As readLivingLore just gave it
 * @returns {Promise<boolean>} Whether any went in
 */
async function acceptWaiting(chat) {
    if (chat.problem || asksFirst()) return false;
    const before = openChatLivingRecord();
    const record = chat.rows.filter(row => row.state === LIVING_STATE.toReview)
        .reduce((now, row) => withProposalAccepted(now, row.key, row.original, chat.anchors) ?? now, before);
    if (record === before) return false;
    await saveOpenChatLivingRecord(record);
    return true;
}

/** Put the open chat's waiting updates in, once Ask before each update is turned off. */
export async function applyWaitingUpdates() {
    if (await acceptWaiting(await readLivingLore())) tellChanged();
}

/** Send the proposed update from now on, in this chat. */
export const acceptLivingUpdate = row => answerFor(row, withProposalAccepted);
/** Drop the proposed update; the events it was made from are not read again. */
export const rejectLivingUpdate = row => answerFor(row, withProposalRejected);
/** Take the update this chat sends back, for the text before it. */
export const undoLivingUpdate = row => answerFor(row, withUndone);
/** Keep an entry as it is in this chat, or follow it again. */
export const lockLivingEntry = (row, isLocked) => answerFor(row, (record, key, original) => withLocked(record, key, original, isLocked));
