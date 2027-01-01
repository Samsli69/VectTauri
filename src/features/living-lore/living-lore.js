/**
 * The living lorebook (Doc/features/living-lore.md): the entries of the lorebooks the open chat loads follow its story.
 * After an EventBase run, each entry enough new events name is read by LoreBase's model with those events, one call an
 * entry, five entries at most; with a Jev profile, Jev says first whether the events call for an edit, and then whether
 * each change is proven (living-lore-jev-core.js); Check now reads every entry with a new event, once the user says yes. What the events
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
import { getContext, getCurrentChatId } from '../../sillytavern/chat.js';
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
    collectionInUse, formatStoryLine, holdsName, inTimelineOrder, readChatStoryEvents, readEntityMerges, sourceMessageHashes,
} from '../eventbase/index.js';
import {
    INPUT_FILTER_REFUSAL, JEV_PROFILE_SETTING, THINKING_TOKEN_ALLOWANCE, askJevInTurn, askTextOnLoreBase, chatBookNames, estimatedTokens, loadBookEntries,
    resolveJevConnection, resolveLoreBaseLlmConfig, withoutDecoratorLines,
} from '../lorebase/index.js';
import {
    LIVING_STATE, applyEdits, audienceNote, checkEveryOf, entriesToCheck, eventNamer, eventPlacer, evidenceOf, isDecisive, livingRow, longestTextOf, positionOf,
    withChecked, withEvidenceJudged, withLocked, withProposal, withProposalAccepted, withProposalRejected, withUndone, withVersion, withoutLost,
} from './living-lore-core.js';
import { changeQuestions, isWorthAnEdit, provenEdits, ratingsText, worthQuestions } from './living-lore-jev-core.js';
import { editMessages, readEditsAnswer } from './living-lore-prompts.js';

/** @typedef {import('./living-lore-core.js').LivingRow & {chatId: string}} ShownRow */

const LOG = '[VectTauri living lorebook]';
const LABEL = 'Living lorebook';
const TOAST_TITLE = 'VectTauri living lorebook';
const ENTRIES_PER_AUTOMATIC_RUN = 5;
const ENTRIES_AT_ONCE = 3;
const CALL_TIMEOUT_MS = 180000;
const EVENT_TOKENS_PER_CALL = 30000;
// The token estimate counts almost nothing in some scripts, and Jev takes 400,000 characters at most, the entry included.
const EVENT_CHARACTERS_PER_CALL = 150000;
// Several events can go at once, and the listing is read again only once they are gone.
const EVIDENCE_DELAY_MS = 300;
// Past this many failed requests to Jev a run ends, rather than wait on each entry of a long list in turn.
const JEV_FAILURES_PER_RUN = 3;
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

/** Jev on the profile chosen for it, as resolveJevConnection gives it; null with none chosen. */
const jevConnection = settings => (String(settings[JEV_PROFILE_SETTING] ?? '').trim() ? resolveJevConnection(settings) : null);

/** Whether Jev checks the updates, for the card. */
export function livingLoreDecider(settings = extension_settings.vecttauri) {
    const jev = jevConnection(settings);
    if (!jev) return 'Choose a Jev profile on the Main tab, and Jev checks each update before it goes in.';
    return jev.ok ? `Jev checks each update, on the profile "${jev.profileName}".` : `Jev doesn't check the updates: ${jev.problem}`;
}

/** How far the run under way is, and what the last one in the open chat came to. */
export function livingLoreStatus() {
    // No run yet, and no chat open, both read as undefined: without the null check they compare equal and
    // `lastRun.text` throws while the panel mounts (TauriTavern's Extensions drawer before a chat is open).
    const isLastHere = lastRun !== null && lastRun.chatId === getCurrentChatId();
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

/** StoryArc's entity merges of the open chat's collection, so a name merged with the persona's reads as theirs too. */
function chatMerges() {
    const collection = collectionInUse(extension_settings.vecttauri).collection;
    return collection ? readEntityMerges([collection.registryKey]) : {};
}

const checkEveryNow = () => checkEveryOf(extension_settings.vecttauri[LIVING_LORE_SETTING.checkEvery]);
const followPersonaNow = () => extension_settings.vecttauri[LIVING_LORE_SETTING.followPersona] === true;

/**
 * Where each entry of the open chat's lorebooks stands. An event of a message the chat no longer holds counts for none.
 * @param {{isAsked?: boolean}} [options] - isAsked: any new event makes an entry due, for Check now
 * @returns {Promise<{problem: string}|{problem: null, chatId: string, rows: ShownRow[], anchors: Map<string, number>,
 *   collectionId: string}>}
 */
export async function readLivingLore({ isAsked = false } = {}) {
    const chatId = getCurrentChatId();
    const story = await readChatStoryEvents(extension_settings.vecttauri);
    if (story.problem) return { problem: story.problem };
    const entries = await followedEntries(entityLoreBookNameOf(story.registryKey));
    if (getCurrentChatId() !== chatId) return { problem: PROBLEM.otherChat };
    await judgeEvidence(story);
    if (getCurrentChatId() !== chatId) return { problem: PROBLEM.otherChat };
    const messages = storyMessages();
    const placeOf = eventPlacer(messages, sourceMessageHashes);
    const events = story.events.map(event => ({ ...event, place: placeOf(event) })).filter(event => event.place !== null);
    const anchors = anchorsOf(messages);
    const merges = readEntityMerges([story.registryKey]);
    const read = {
        record: openChatLivingRecord(), anchors, checkEvery: checkEveryNow(), isAsked, merges, followPersona: followPersonaNow(),
        personaNames: chatPersonaNames(merges), eventsNaming: eventNamer(events, holdsName),
    };
    return { problem: null, chatId, anchors, collectionId: story.collectionId, rows: entries.map(({ bookName, entry }) => ({ ...livingRow({ bookName, entry, ...read }), chatId })) };
}

/** Mark the open chat's updates by the events they rest on, as the collection holds them now. The chat read must still be open. */
async function judgeEvidence({ events, collectionId }) {
    const before = openChatLivingRecord();
    const record = withEvidenceJudged(before, events, collectionId);
    if (record === before) return false;
    await saveOpenChatLivingRecord(record);
    return true;
}

/**
 * Stored events of a collection were deleted or corrected: an update of the open chat that rests on one is no longer sent.
 * It asks nothing of the model; the entry is read again at the next run.
 * @param {string} collectionId
 */
export async function checkLivingEvidence(collectionId) {
    const settings = extension_settings.vecttauri;
    if (!isLivingLoreOn(settings) || collectionInUse(settings).collection?.collectionId !== collectionId) return;
    if (!Object.values(openChatLivingRecord().entries).some(entry => entry.versions.length || entry.proposal)) return;
    const chatId = getCurrentChatId();
    const story = await readChatStoryEvents(settings);
    if (!story.problem && getCurrentChatId() === chatId && await judgeEvidence(story)) tellChanged();
}

/** The wait of each collection whose events changed. */
const evidenceTimers = new Map();
/** checkLivingEvidence, once the deletes or corrections going on in the collection are through. */
export function checkLivingEvidenceSoon(collectionId) {
    clearTimeout(evidenceTimers.get(collectionId));
    evidenceTimers.set(collectionId, setTimeout(() => {
        evidenceTimers.delete(collectionId);
        checkLivingEvidence(collectionId).catch(error => log.warn(`${LOG} The updates could not be checked against the stored events:`, error));
    }, EVIDENCE_DELAY_MS));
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
    const requests = jevConnection(extension_settings.vecttauri)?.ok
        ? "Jev gets up to 2 requests for each, and LoreBase's model one for each Jev lets through." : "LoreBase's model gets one request for each.";
    const question = [{ text: `Check ${counted(count, 'entry', 'entries')} against the new events? ${requests}` }];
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
    active = { run, chatId, done: 0, total: 0, jevFailures: 0 };
    eventSource.on(event_types.CHAT_CHANGED, run.end);
    try {
        let chat = await readLivingLore(options);
        if (await acceptWaiting(chat)) chat = await readLivingLore(options);
        if (chat.problem) log.verbose(`${LOG} Nothing checked: ${chat.problem}`);
        else {
            const rows = entriesToCheck(chat.rows, limit);
            await checkEntries({ job: active, placeNames: [...chat.anchors.keys()], collectionId: chat.collectionId }, rows);
            // An event an answer rests on may have gone while the model wrote it.
            if (rows.length) await checkLivingEvidence(chat.collectionId);
        }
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

const RESULT = Object.freeze({ proposed: 'proposed', updated: 'updated', unchanged: 'unchanged', refused: 'refused', failed: 'failed', dropped: 'dropped' });

/**
 * @param {{job: object, placeNames: string[], collectionId: string}} reading - placeNames: the anchor of each message, by
 *   its place; collectionId: the events'
 */
async function checkEntries({ job, placeNames, collectionId }, rows) {
    if (!rows.length) return;
    job.total = rows.length;
    tellChanged();
    const ask = askTextOnLoreBase(resolveLoreBaseLlmConfig(extension_settings.vecttauri), { timeoutMs: CALL_TIMEOUT_MS, contextLabel: LABEL, signal: job.run.signal });
    const jev = jevAsker(job);
    const queue = new CallQueue({ callsAtOnce: ENTRIES_AT_ONCE });
    const results = await Promise.all(rows.map(row => queue.run(async () => {
        const result = await checkEntry(job, row, { ask, jev, placeNames, collectionId });
        job.done += 1;
        tellChanged();
        return result;
    }, { signal: job.run.signal }).catch(() => RESULT.dropped)));
    reportRun(job, rows, results);
}

/**
 * Jev for a run: asked, it answers each question's chance of yes, or null when Google's input filter blocks what it
 * reads, as asking again would too. Null without Jev.
 * @returns {((asked: import('./living-lore-jev-core.js').JevAsked) => Promise<Record<string, number>|null>)|null}
 */
function jevAsker(job) {
    const connection = jevConnection(extension_settings.vecttauri);
    if (!connection?.ok) {
        if (connection) log.warn(`${LOG} The updates go in without Jev: ${connection.problem}`);
        return null;
    }
    const { signal } = job.run;
    return async ({ state, questions }) => {
        try {
            const { yes } = await askJevInTurn(connection, state, questions, { signal });
            signal.throwIfAborted();
            return yes;
        } catch (error) {
            if (signal.aborted) throw error;
            if (error?.kind === INPUT_FILTER_REFUSAL) {
                log.warn(`${LOG} Going on without Jev for this entry:`, error);
                return null;
            }
            job.jevFailures += 1;
            throw error;
        }
    };
}

/** What the run came to, for the card, and a toast for what the user has to see: updates to review, or made. */
function reportRun(job, rows, results) {
    const titlesOf = result => rows.filter((_, index) => results[index] === result).map(row => row.title);
    const [proposed, updated, unchanged, refused, failed] = [RESULT.proposed, RESULT.updated, RESULT.unchanged, RESULT.refused, RESULT.failed].map(titlesOf);
    const parts = [
        proposed.length && `${proposed.length} to review`, updated.length && `${updated.length} updated`,
        unchanged.length && `${unchanged.length} unchanged`, refused.length && `${refused.length} refused by Jev`,
        failed.length && `${failed.length} failed, see the console`,
    ].filter(Boolean);
    const checked = proposed.length + updated.length + unchanged.length + refused.length + failed.length;
    lastRun = { chatId: job.chatId, text: `Last check: ${counted(checked, 'entry', 'entries')}${parts.length ? `. ${parts.join(', ')}` : ''}.${job.jevFailures ? ' Jev could not answer.' : ''}` };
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
    let [tokens, characters] = [0, 0];
    const isFull = () => tokens > EVENT_TOKENS_PER_CALL || characters > EVENT_CHARACTERS_PER_CALL;
    const read = newEvents.filter((event, index) => {
        if (!isFull()) {
            const line = formatStoryLine(event);
            tokens += estimatedTokens(line);
            characters += line.length;
        }
        return !index || !isFull();
    });
    const isEarlier = event => event.place < reach;
    const earlier = inTimelineOrder(read.filter(isEarlier));
    const later = inTimelineOrder(read.filter(event => !isEarlier(event)));
    // The prompt numbers the lines itself; the chat position a story line opens with would read as another number.
    const shownEvents = [...earlier, ...later];
    const eventLines = shownEvents.map(event => formatStoryLine(event).replace(/^- #[^:]*:\s*/, '') + audienceNote(event));
    return { read, shownEvents, eventLines, earlierCount: earlier.length };
}

/**
 * One entry read against its new events, and what came of it saved. A call that failed leaves it due; an answer that
 * cannot be used has it wait for as many new events again, as the same question would get the same answer.
 * @returns {Promise<string>} A RESULT
 */
async function checkEntry(job, row, { ask, jev, placeNames, collectionId }) {
    const { read, shownEvents, eventLines, earlierCount } = eventsForCall(row);
    // Its own events, and what the text they change rests on: with either gone, the update is not this chat's.
    const anchor = placeNames[Math.max(row.reach, ...read.map(event => event.place))];
    if (!isLivingLoreOn()) job.run.end();
    if (job.run.signal.aborted || !holdsAnchor(anchor)) return RESULT.dropped;
    const body = withoutDecoratorLines(row.text);
    const opening = row.text.slice(0, row.text.length - body.length);
    const shown = { title: row.title, body, eventLines, earlierCount, sameNames: row.sameNames, macros: nameMacros() };
    let edited;
    try {
        edited = await editedText({ ask, jev }, row, { shown, isDecisiveRead: read.some(isDecisive) });
    } catch (error) {
        if (job.run.signal.aborted) return RESULT.dropped;
        // A model that spent its whole token budget without answering fails every call the same way. Living lore has no
        // token limit setting of its own to raise, so the configuration popup would point at nothing: count the entry
        // failed and go on with the others, as Entity-Lore does (LIV-R1).
        if (error?.isTokenLimitSpent) {
            log.warn(`${LOG} ${row.title}: the model spent its whole token budget without answering, so the entry stays due:`, error);
            return RESULT.failed;
        }
        log.warn(`${LOG} ${row.title}: the request failed, so the entry stays due:`, error);
        if (isInvalidModelConfigError(error)) {
            if (!job.isModelRefused) notifyInvalidModel(error.message);
            job.isModelRefused = true;
            job.run.end();
        }
        if (job.jevFailures >= JEV_FAILURES_PER_RUN) job.run.end();
        return RESULT.failed;
    }
    const readTo = positionOf(read.at(-1));
    const cited = new Set((edited.edits ?? []).flatMap(edit => edit.events.map(Number)));
    const evidence = evidenceOf(collectionId, shownEvents.filter((_, index) => cited.has(index + 1)));
    const change = changeFor(edited, { row, opening, anchor, readTo, evidence, isPartOfStory: read.length < row.newEvents.length });
    if (!await saveAnswer(job, row, { anchor, change })) return RESULT.dropped;
    if (edited.problem) {
        log.warn(`${LOG} ${row.title}: the answer was not used, as ${edited.problem}`);
        return edited.isRefusedByJev ? RESULT.refused : RESULT.failed;
    }
    if (!edited.changes.length) return RESULT.unchanged;
    return asksFirst() ? RESULT.proposed : RESULT.updated;
}

/** What {{user}} and {{char}} stand for in an entry, as the events only use names. In a group, {{char}} is whoever speaks. */
function nameMacros() {
    const { name1, name2, groupId } = getContext();
    return [['{{user}}', name1], ['{{char}}', groupId ? '' : name2]].filter(([, name]) => name);
}

/**
 * An entry's text as its new events leave it. With Jev, the writing model is asked only when Jev sees something to change,
 * or a decisive event is among them, and only the changes Jev finds proven are taken.
 * @param {{ask: Function, jev: ReturnType<typeof jevAsker>}} models
 * @param {LivingRow} row
 * @param {{shown: object, isDecisiveRead: boolean}} read - shown: what both models are shown (shownLines)
 * @returns {Promise<ReturnType<typeof applyEdits> & {isRefusedByJev?: boolean}>} Throws when a request fails
 */
async function editedText({ ask, jev }, row, { shown, isDecisiveRead }) {
    const { body, eventLines } = shown;
    const limits = { eventLines, originalLength: row.original.length };
    const worth = await jev?.(worthQuestions(shown));
    if (worth) log.lifecycle(`${LOG} ${row.title}: Jev on whether to edit: ${ratingsText(worth)}`);
    if (worth && !isDecisiveRead && !isWorthAnEdit(worth)) return { text: body, changes: [], edits: [] };
    const edited = readEdits(await ask(editMessages({ ...shown, maxCharacters: longestTextOf(row.original.length) }), REQUEST), body, limits);
    if (edited.problem || !edited.changes.length) return edited;
    const proof = await jev?.(changeQuestions(shown, edited));
    if (!proof) return edited;
    const kept = provenEdits(proof, edited);
    log.lifecycle(`${LOG} ${row.title}: Jev takes ${kept.length} of ${counted(edited.edits.length, 'change')}: ${ratingsText(proof)}`);
    if (kept.length === edited.edits.length) return edited;
    return kept.length ? applyEdits(body, kept, limits) : { problem: 'Jev found it unproven', isRefusedByJev: true };
}

const asksFirst = () => extension_settings.vecttauri[LIVING_LORE_SETTING.asksFirst] === true;

const holdsAnchor = anchor => anchorsOf(storyMessages()).has(anchor);

function readEdits(raw, body, shown) {
    const edits = readEditsAnswer(raw);
    return edits ? applyEdits(body, edits, shown) : { problem: 'it could not be read' };
}

/** What an answer does to the record. */
function changeFor(edited, { row, opening, anchor, readTo, evidence, isPartOfStory }) {
    const { key, original } = row;
    // More events change nothing in the first part of a long story, so it would be refused again for good: on to the next.
    if (edited.isRefusedByJev && isPartOfStory) return record => withChecked(record, key, original, { readTo, anchor });
    if (edited.problem) {
        const retryAtCount = row.newEventCount + checkEveryNow();
        const failedAt = positionOf(row.newEvents.at(-1));
        return record => withChecked(record, key, original, { retryAtCount, failedAt });
    }
    if (!edited.changes.length) return record => withChecked(record, key, original, { readTo, anchor });
    const version = { text: opening + edited.text, anchor, readTo, changes: edited.changes, basedOn: textHash(row.text), ...evidence };
    return record => (asksFirst() ? withProposal : withVersion)(record, key, original, version);
}

/** Save an answer, unless its run ended or the entry is no longer the one the model read. */
async function saveAnswer(job, row, { anchor, change }) {
    const entry = await entryNow(row.bookName, row.uid);
    if (job.run.signal.aborted || getCurrentChatId() !== job.chatId || !isLivingLoreOn() || !holdsAnchor(anchor)) return false;
    if (!entry || String(entry.content ?? '') !== row.original) return false;
    const record = openChatLivingRecord();
    const now = standingOf(row.bookName, entry, record);
    if (now.text !== row.text || now.state === LIVING_STATE.locked || now.state === LIVING_STATE.skipped || now.proposal) return false;
    await saveOpenChatLivingRecord(change(withoutLost(record, row.key, row.original, anchorsOf(storyMessages()))));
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

/** An entry's text, update and lock in the open chat, its events left aside, its persona names with StoryArc's merges. */
function standingOf(bookName, entry, record) {
    const merges = chatMerges();
    return livingRow({
        bookName, entry, record, anchors: anchorsOf(storyMessages()), checkEvery: 1, personaNames: chatPersonaNames(merges),
        followPersona: followPersonaNow(), merges, eventsNaming: () => [],
    });
}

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
    const [key, original, anchors] = [livingEntryKey(bookName, uid), String(entry.content ?? ''), anchorsOf(storyMessages())];
    const record = change(withoutLost(before, key, original, anchors), key, original, anchors);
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
