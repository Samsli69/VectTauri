/**
 * LoreBase on each reply (plan §5.5 to §5.9 of InternalProject/Vectfox/plans/
 * executed/lorebook-semantic-overhaul-passage-index.md), while it acts: its switch on, and Vector Storage's World Info search
 * off, which a reply first settles with the user when both are on (lorebase-switch.js, lorebase-vector-storage.js).
 * VectFox's generation interceptor asks it for a reply's lore beside its retrieval, after SillyTavern's slash commands
 * and never on a dry run, so a send that is only commands runs no pick (#29). The books taking part are those
 * SillyTavern loads that the user locked to the chat or character (D11), and a lock follows its chat or character
 * through a rename; the pick reads the entries selected in them that are ready, with their keys (D17,
 * lorebase-keys.js) and their vectors from the embedding model set now (§4.4 of InternalProject/Vectfox/plans/
 * executed/lorebook-multi-vector.md, lorebase-vectors.js), and a reply that leaves out selected entries not ready says so, once
 * per chat and again when their number changes. On a Jev choice Jev rates them, above 100 only a search's 100 best (§5,
 * lorebase-jev-core.js); on High Accuracy Luna picks (D18). The picks go whole within the lore budget, but on Accurate and
 * Fast [Jev], where Jev then rates the parts of the best entries, and the parts it rates high enough go within it
 * (lorebase-jev-parts-core.js).
 * Once the retrieval is done too the picks are held for the World Info scan that follows (lorebase-delivery.js). A turn
 * whose search or pick fails goes on without that lore, with a toast (D14). Each reply's outcome goes to the tester
 * (lorebase-tester.js), with what that scan reads.
 * A pick, a reply's or a try's, runs in a timed run of its own (src/shared/timed-run.js), every request it sends a step
 * whose failure ends the run, under the Retrieval timeout and one call's timeout (the LoreBase timeout, 30 s by
 * default) more (§3.4 and D6 of InternalProject/Vectfox/plans/executed/reply-search-steps-and-cancel.md): the run's end
 * cancels its requests, and the toast names the step. Each model call of the pick, Jev's rating, its rating of the
 * parts or the LoreBase model's pick, has that timeout as its step's own limit, so a call past it is told as slow, with
 * what to raise.
 */
import { eventSource, event_types } from '../../sillytavern/events.js';
import { getCurrentChatId } from '../../sillytavern/chat.js';
import { log } from '../../sillytavern/log.js';
import { worldInfoBudget } from '../../sillytavern/world-info.js';
import { counted } from '../../shared/counted.js';
import { lastGenerationPastCommands } from '../../shared/last-generation.js';
import { generationPastCommands } from '../../shared/last-generation-core.js';
import { notifyInvalidModel, notifySetupIncomplete } from '../../shared/model-config-notifier.js';
import { renamedChatIds } from '../../shared/renamed-chat.js';
import { livingTextReader, withLivingText } from '../../shared/living-lore.js';
import { resolveRetrievalTimeoutMs } from '../../shared/retrieval-budget.js';
import { sentPartsLabel } from '../../shared/sent-parts-label.js';
import { ON_STEP_FAILURE, STEP_KINDS, describeRunEnd, describeRunSteps, settleWithinRun, startTimedRun } from '../../shared/timed-run.js';
import { llmConnectionLabel, modelCallQueueOf } from '../llm-provider/index.js';
import { throwIfBenchStopped } from './lorebase-bench-core.js';
import { loadDecidedEntries, renameLoreBookCharacter, renameLoreBookChat } from './lorebase-books.js';
import { chatBookNames, lockTarget, selectionInUseHere } from './lorebase-chat-books.js';
import { askOnLoreBase } from './lorebase-connection.js';
import { askJev } from './lorebase-jev.js';
import { keepPick, pickReuseKey, reusablePick, reusedLore } from './lorebase-pick-reuse.js';
import { INPUT_FILTER_REFUSAL, JEV_PICK_CUT, loreForReplyByJev } from './lorebase-jev-core.js';
import { SECOND_LOOK_PICKS, carryRepliesOf, secondLookBooks, withExtraPicks, withSecondLook } from './lorebase-extras-core.js';
import { answeredMessageIndex, carriedHere, recordSendsHere } from './lorebase-carry.js';
import { pinnedHere } from './lorebase-pins.js';
import { JEV_PART_CUT } from './lorebase-jev-parts-core.js';
import { pickLimitOf, tableOfContents } from './lorebase-pick-core.js';
import { preparedLoreBytes } from './lorebase-delivery-core.js';
import { holdLoreForNextScan, initializeLoreBaseDelivery } from './lorebase-delivery.js';
import { readBookKeys, storedDescriptionsOf } from './lorebase-keys.js';
import { showLeftOutLoreToast } from './lorebase-left-out-toast.js';
import {
    ACCURATE_AND_FAST, NO_READY_SELECTION, callFailureDetail, couldNotPickMessage, inputFilterRefusalMessage, isJevAccuracy, isReplyGeneration,
    loreBaseAccuracyOf, loreBudgetOf, loreForReply, pickCacheShare, pickedEntryOf, resolveLoreBaseTimeoutMs, unreadyEntriesNotice, wholeEntryTokens,
} from './lorebase-reply-core.js';
import { sceneText } from './lorebase-scene-core.js';
import { sceneMessagesFromChat } from './lorebase-scene.js';
import { selectedUidsOf } from './lorebase-selections-core.js';
import { replyModel } from './lorebase-setup.js';
import { isLoreBaseActive, loreBaseInactiveReason } from './lorebase-switch.js';
import { endReplyReport, initializeLoreBaseTester, keepReplyScan, recordReplyReport } from './lorebase-tester.js';
import { followVectorSizeMismatches } from './lorebase-vector-size.js';
import { settleVectorStorageConflict } from './lorebase-vector-storage.js';
import { booksWithUnreadVectors, followEditedBooks, followRemovedEntries, readBookVectors, searchReplyPool } from './lorebase-vectors.js';
import { isEntryReady } from './lorebase-readiness.js';
import { capLoreTokens } from '../../shared/scene-budget-core.js';
import { collectionInUse, readEntityMerges } from '../eventbase/index.js';

const LOREBASE = 'LoreBase';
// A try's report type: the pick for the next reply, with no reply sent.
const TRY_TYPE = 'try';
/** The run a pick goes in, as its message names it (describeRunEnd in src/shared/timed-run.js). */
const PICK_RUN_NAME = "LoreBase's pick";
// What a run's message advises for each model call of the pick (StepOptions.advice in src/shared/timed-run.js).
const JEV_CALL_ADVICE = Object.freeze({
    whenSlow: 'Raise Retrieval timeout (Advanced view) on the Core page.',
    whenFailed: 'Test connection in the Jev group of the LoreBase model card on the WorldInfo page tests it.',
});
const LOREBASE_MODEL_CALL_ADVICE = Object.freeze({
    whenSlow: 'Pick a faster model on the LoreBase model card of the WorldInfo page, or raise Retrieval timeout (Advanced view) on the Core page.',
    whenFailed: 'Test connection on the LoreBase model card of the WorldInfo page tests it.',
});
// Why the open chat gives LoreBase nothing to pick from.
const OTHER_CHAT_OPENED = 'Another chat was opened while the lorebooks were read.';
const NO_USER_MESSAGE = 'The chat holds no user message for a reply to answer.';

// What the last reply said of the selected entries it left out for not being ready (unreadyEntriesNotice).
let lastUnreadyNotice = null;

/**
 * Move a renamed chat's locks to the name its file was saved under, which is the chat's id from then on (renamedChatIds).
 * @param {{oldFileName?: string, newFileName?: string}} renamed - CHAT_RENAMED's data
 */
async function followChatRename(renamed) {
    let chatIds;
    try {
        chatIds = await renamedChatIds(renamed);
    } catch (error) {
        log.warn('LoreBase: could not learn the name a renamed chat was saved under, so its book locks stay on the old name:', error);
        return;
    }
    renameLoreBookChat(chatIds.oldChatId, chatIds.newChatId);
}

/**
 * Follow generations, so a reply first settles Vector Storage's World Info search with the user, and renamed
 * characters and chats, so a book locked to one stays locked to it; arm every World Info scan; let the tester follow
 * each reply; keep the keys and vectors of edited books current; and, after a writing run met vectors of another size
 * than the embedding model makes, ask to write them again. Called once at start-up, after followGenerations
 * (src/shared/last-generation.js), which keeps whether a quiet generation is quiet-to-loud for the pick.
 */
export function initializeLoreBase() {
    initializeLoreBaseDelivery();
    initializeLoreBaseTester();
    followEditedBooks();
    followRemovedEntries();
    followVectorSizeMismatches();
    eventSource.on(event_types.GENERATION_AFTER_COMMANDS, async (type, options, isDryRun) => {
        // A dry run reaches no interceptor, so it must not stand in for the generation that does.
        if (isDryRun) return;
        // SillyTavern waits for this listener, and runs the interceptors after it, Vector Storage's among them.
        if (isReplyGeneration(type, generationPastCommands(type, options))) await settleVectorStorageConflict();
    });
    eventSource.on(event_types.CHARACTER_RENAMED, renameLoreBookCharacter);
    eventSource.on(event_types.CHAT_RENAMED, followChatRename);
}

/**
 * A pick's time limit (D6 of reply-search-steps-and-cancel.md): the Retrieval timeout, and one call's time limit (the
 * LoreBase timeout, Jev's rating of the parts included) more.
 * @param {object} settings - VectFox settings
 * @returns {number}
 */
function pickTimeLimitMs(settings) {
    return resolveRetrievalTimeoutMs(settings) + resolveLoreBaseTimeoutMs(settings);
}

/** A read of the books taking part, before the pick: a step of the pick's run whose failure ends it. */
const bookReadStep = label => ({ kind: STEP_KINDS.databaseListing, label, detail: 'Qdrant', onFailure: ON_STEP_FAILURE.endRun });

/**
 * A call's own time limit passing, said as LoreBase's toast says it (callFailureDetail) in place of the browser's
 * words; any other failure as it is, so a model the provider refuses still reaches the sticky popup.
 * @param {unknown} error
 * @param {number|null} [timeoutMs] - The call's time limit, when the error does not carry it
 * @returns {never}
 */
function throwCallFailure(error, timeoutMs = null) {
    throw error?.name === 'TimeoutError' ? new Error(callFailureDetail(error, timeoutMs), { cause: error }) : error;
}

/**
 * A model call of the pick, one of Jev's ratings or the LoreBase model's pick, as a step of its run whose failure ends
 * it, with the LoreBase timeout as its own limit, which the call's request takes through the step's signal alone (a
 * call past it is told as slow, with the step's advice).
 * @template T
 * @param {import('../../shared/timed-run.js').TimedRun} run
 * @param {{label: string, detail: string, advice: {whenSlow: string, whenFailed: string}}} step
 * @param {(signal: AbortSignal) => Promise<T>} call - Hands the signal to its request
 * @param {number|null} [timeoutMs] - The call's time limit, named in the toast when it passes
 * @returns {Promise<T>}
 */
function callStep(run, { label, detail, advice }, call, timeoutMs = null) {
    return run.step({ kind: STEP_KINDS.modelCall, label, detail, advice, onFailure: ON_STEP_FAILURE.endRun },
        signal => call(signal).catch(error => throwCallFailure(error, timeoutMs)));
}

// Second look's call gets what is left of the pick's time, less a second to send what the first pick chose, and is left
// out when that is too short for an answer.
const SECOND_LOOK_MARGIN_MS = 1000;
const SECOND_LOOK_SHORTEST_MS = 3000;
// What Second look's call gives when it fails: its run goes on, so the first pick still goes in.
const SECOND_LOOK_FAILED = Symbol('second look failed');

/**
 * Second look's call as a step of the pick's run that, unlike callStep's, lets the run go on when it fails: the call
 * then throws for loreForReply to read as a failed pick, which withSecondLook leaves out.
 * @param {import('../../shared/timed-run.js').TimedRun} run
 * @param {{label: string, detail: string, advice: object}} step
 * @param {(signal: AbortSignal) => Promise<unknown>} call
 * @param {number|null} [timeoutMs] - The call's time limit, named when it passes
 * @returns {Promise<unknown>}
 */
async function secondLookStep(run, { label, detail, advice }, call, timeoutMs = null) {
    const answer = await run.step({
        kind: STEP_KINDS.modelCall, label: `${label} (second look)`, detail, advice, onFailure: ON_STEP_FAILURE.continueRun, fallback: SECOND_LOOK_FAILED,
    }, signal => call(signal).catch(error => throwCallFailure(error, timeoutMs)));
    if (answer === SECOND_LOOK_FAILED) throw new Error('the second look failed');
    return answer;
}

/**
 * The books taking part in this reply (D11): those SillyTavern loads with a selection in use here, locked to this chat
 * or character, each with the entries LoreBase decides in that selection that are ready (isEntryReady: their keys,
 * D17, and their vectors from the embedding model set now, §4.4 of lorebook-multi-vector.md), and its keys and
 * descriptions by uid; and each such book's count of selected entries left out for not being ready. Reading the keys,
 * and listing the vectors of the books this session has not read, are steps of the pick's run.
 * @param {object} settings - VectFox settings
 * @param {import('../../shared/timed-run.js').TimedRun|null} run - The pick's run, whose steps read the keys and the
 *   unread vectors; null reads them directly, for a preview that starts no run (loreBaseReplyReadiness)
 * @returns {Promise<{books: Array<{bookName: string, entries: object[], keysByUid: Record<string, string[]>,
 *   descriptionsByUid: Record<string, string>}>, unreadyBooks: Array<{bookName: string, count: number}>}>}
 * @throws {Error} When the keys or vectors cannot be read, or the run has ended (RunEndedError)
 */
async function booksTakingPart(settings, run) {
    const books = [];
    for (const bookName of chatBookNames()) {
        const selection = selectionInUseHere(bookName);
        if (!selectedUidsOf(selection).length) continue;
        const entries = await loadDecidedEntries(bookName, selection);
        if (entries.length) books.push({ bookName, entries });
    }
    if (!books.length) return { books, unreadyBooks: [] };
    const bookNames = books.map(book => book.bookName);
    // StoryArc's entity merges of the open chat's collection, so a name merged with the persona's reads as theirs too.
    const collection = collectionInUse(settings).collection;
    const textOf = livingTextReader({ merges: collection ? readEntityMerges([collection.registryKey]) : {} });
    const unreadVectorBooks = booksWithUnreadVectors(bookNames, settings);
    const readInRun = (label, work) => (run ? run.step(bookReadStep(label), work) : work(null));
    const [keys] = await Promise.all([
        readInRun("reading the lorebooks' keys", signal => readBookKeys(bookNames, { signal })),
        unreadVectorBooks.length
            ? readInRun("listing the lorebooks' vectors", signal => readBookVectors(unreadVectorBooks, settings, { signal }))
            : null,
    ]);
    const ready = [];
    const unreadyBooks = [];
    for (const book of books) {
        const keysByUid = keys[book.bookName] ?? {};
        const entries = book.entries.filter(entry => isEntryReady(book.bookName, entry, settings));
        const unready = book.entries.length - entries.length;
        if (unready) {
            log.verbose(`LoreBase: ${unready} selected entries of lorebook "${book.bookName}" have no keys or vectors yet, so they send nothing`);
            unreadyBooks.push({ bookName: book.bookName, count: unready });
        }
        // Its text is this chat's from here on, as the scan sends it; what its keys and vectors were made from is above.
        if (entries.length) ready.push({ ...book, entries: withLivingText(book.bookName, entries, textOf), keysByUid, descriptionsByUid: storedDescriptionsOf(book.bookName) });
    }
    return { books: ready, unreadyBooks };
}

/**
 * Where the open chat's LoreBase selection stands, for a preview before a reply (the Try-it preset): the books
 * SillyTavern loads that have a selection in use here (booksTakingPart), how many selected entries LoreBase decides in
 * them, and how many are ready with their keys and their vectors from the embedding model set now, read without
 * starting a run or a panel. What could not be read comes back as `problem`, never thrown.
 *
 * @param {object} settings - VectFox settings
 * @returns {Promise<{problem: string|null, books: number, decidedCount: number, readyCount: number, unreadyCount: number,
 *   unreadyBooks: Array<{bookName: string, count: number}>}>}
 */
export async function loreBaseReplyReadiness(settings) {
    const empty = { problem: null, books: 0, decidedCount: 0, readyCount: 0, unreadyCount: 0, unreadyBooks: [] };
    try {
        const { books, unreadyBooks } = await booksTakingPart(settings, null);
        const readyCount = books.reduce((sum, book) => sum + book.entries.length, 0);
        const unreadyCount = unreadyBooks.reduce((sum, book) => sum + book.count, 0);
        return { ...empty, books: books.length + unreadyBooks.length, decidedCount: readyCount + unreadyCount, readyCount, unreadyCount, unreadyBooks };
    } catch (error) {
        return { ...empty, problem: String(error?.message ?? error) };
    }
}

/** Say once per chat, and again when their number changes, which selected entries this reply leaves out for not being ready. */
function noticeUnreadyEntries(unreadyBooks) {
    const { notice, message } = unreadyEntriesNotice(lastUnreadyNotice, lockTarget().chatId, unreadyBooks);
    lastUnreadyNotice = notice;
    if (message) showLeftOutLoreToast(message);
}

/**
 * Jev's calls in the console: how many entries it rated, how many passed the cut and how many of those the lore budget
 * left out, and on Accurate and Fast [Jev] how many parts of the best ones it then rated and how many passed theirs, at
 * Verbose; each rating, at Trace.
 */
function reportJevRatings({ jevRatings, partsRating = null, picks, pickSeconds }, isNamingBooks) {
    const aboveCut = jevRatings.filter(rating => rating.yes > JEV_PICK_CUT).length;
    // On Accurate and Fast [Jev] the lore budget fills with parts, which the next line counts.
    const leftOut = partsRating ? 0 : aboveCut - picks.length;
    const ratingSeconds = pickSeconds - (partsRating?.seconds ?? 0);
    log.verbose(`LoreBase: Jev rated ${jevRatings.length} entries in ${ratingSeconds.toFixed(1)} s, ${aboveCut} above ${JEV_PICK_CUT}`
        + (leftOut > 0 ? `; the lore budget left out ${leftOut} of them` : ''));
    if (partsRating) {
        const chances = partsRating.entries.flatMap(entry => entry.chances);
        log.verbose(`LoreBase: Jev then rated ${counted(chances.length, 'part')} of the best ${counted(partsRating.entries.length, 'entry', 'entries')} `
            + `in ${partsRating.seconds.toFixed(1)} s, ${chances.filter(chance => chance >= JEV_PART_CUT).length} at ${JEV_PART_CUT} or more`);
    }
    if (!log.enabled('trace')) return;
    const bookOf = bookName => (isNamingBooks ? ` in "${bookName}"` : '');
    const lines = jevRatings.map(({ bookName, title, yes, searchRank }) => `  ${yes.toFixed(2)} "${title}"${bookOf(bookName)}`
        + (Number.isFinite(searchRank) ? `, search rank ${searchRank}` : ''));
    log.trace(`LoreBase: Jev's ratings, best first:\n${lines.join('\n')}`);
    if (!partsRating) return;
    const partLines = partsRating.entries.map(({ bookName, title, chances }) => `  "${title}"${bookOf(bookName)}: `
        + chances.map((chance, index) => `${chance.toFixed(2)} for part ${index + 1}`).join(', '));
    log.trace(`LoreBase: Jev's ratings of the parts, by entry, best rated first:\n${partLines.join('\n')}`);
}

// A failed call on a setup that cannot run, for the sticky popup: a model the provider does not know, or an embedding
// setup that cannot run.
const isConfigurationFailure = failure => failure.error?.kind === 'model_config' || failure.error?.code === 'invalid_model_config';

/**
 * What a failed pick says, worded for its turn, a reply's or Try a pick's: Google's input filter's refusal names the
 * profile that answers instead, as trying again sends the same messages; any other failure says what failed.
 * @param {{detail: string, error?: unknown}} failure - The pick's, as its lore holds it (pickFailureOf)
 * @param {{isReply: boolean, pinCount?: number}} turn - pinCount: entries pinned in the chat, which a reply still sends
 * @returns {string}
 */
function failedPickMessage(failure, { isReply, pinCount = 0 }) {
    return failure.error?.kind === INPUT_FILTER_REFUSAL
        ? inputFilterRefusalMessage(failure.error.filterReason, { isReply, pinCount })
        : couldNotPickMessage(failure.detail, { isReply, pinCount });
}

/**
 * A pick's run that ended, or its job that threw (inPickRun's failure), as a pick's lore holds its failure.
 * @param {{message: string, error: unknown}} failure
 * @returns {{detail: string, error?: unknown}}
 */
const pickFailureOf = failure => ({ detail: failure.message, ...(failure.error ? { error: failure.error } : {}) });

/**
 * The turn's outcome in the console: how many were picked, and how many of those go in part, at Lifecycle; the search,
 * Jev's calls and the picks by title, at Verbose; every entry and part Jev rated, at Trace. A failed pick on a setup that
 * cannot run gets the sticky popup; any other a reply's toast for the lore it left out, while a try's is its answer,
 * which its card shows (tryLoreBasePick).
 * @param {import('./lorebase-reply-core.js').ReplyLore} lore
 * @param {object[]} books - The books taking part
 * @param {{seconds: number, isReply: boolean}} turn - How long the pick took, and whether a reply waits on it
 */
function reportReplyLore(lore, books, { seconds, isReply }) {
    const inPartCount = lore.sentPicks.filter(pick => pick.sentParts).length;
    log.lifecycle(`LoreBase: picked ${lore.picks.length} of ${lore.contentCount} selected entries${inPartCount ? `, ${inPartCount} of them in part,` : ''} `
        + `in ${seconds.toFixed(1)} s` + (lore.isReused ? ", the last reply's pick reused" : ''));
    if (Number.isFinite(lore.search?.poolCount) && Number.isFinite(lore.search.seconds)) {
        log.verbose(`LoreBase: the search kept ${lore.search.poolCount} of ${lore.contentCount} entries for Jev in ${lore.search.seconds.toFixed(1)} s`);
    }
    if (lore.jevRatings?.length && Number.isFinite(lore.pickSeconds)) reportJevRatings(lore, books.length > 1);
    if (lore.picks.length) {
        const picks = lore.picks.map(pick => `"${pick.title}"${Number.isFinite(pick.yes) ? ` ${pick.yes.toFixed(2)}` : ''}`
            + (pick.sentParts ? ` (${sentPartsLabel(pick.sentParts)})` : ''));
        log.verbose(`LoreBase: picks, most needed first: ${picks.join(', ')}`);
    }
    // The pick's prompt is mostly the table of contents, which the provider's prompt cache holds while the selection
    // stands: the share says whether the cache is doing its job.
    const cache = pickCacheShare(lore.pickTokens);
    if (cache) log.verbose(`LoreBase: the pick's prompt was ${cache.prompt} tokens, ${cache.cached} of them cached (${cache.share}%)`);
    if (lore.unreadItemCount) log.warn(`LoreBase: the pick named ${lore.unreadItemCount} item(s) not in its table of contents, which were skipped`);
    if (lore.sentPicks.length) {
        const tokens = lore.sentPicks.reduce((total, pick) => total + (pick.sentParts?.tokens ?? wholeEntryTokens(pickedEntryOf(books, pick))), 0);
        const leftOut = lore.picks.length - lore.sentPicks.length - lore.oversizedPicks.length;
        log.verbose(`LoreBase: sends ${counted(lore.sentPicks.length, 'pick')}${inPartCount ? `, ${inPartCount} of them in part` : ' whole'}, about ${tokens} tokens`
            + (leftOut ? `; the lore budget leaves out ${leftOut} more` : ''));
    }
    if (lore.oversizedPicks.length) {
        log.verbose(`LoreBase: passed over ${counted(lore.oversizedPicks.length, 'pick')} as big as SillyTavern's whole World Info budget: `
            + lore.oversizedPicks.map(pick => `"${pick.title}"`).join(', '));
    }
    if (!lore.failure) return;
    log.warn('LoreBase: the pick failed:', lore.failure.error ?? lore.failure.detail);
    if (isConfigurationFailure(lore.failure)) notifyInvalidModel(lore.failure.error.message);
    else if (isReply) showLeftOutLoreToast(failedPickMessage(lore.failure, { isReply, pinCount: lore.sentPicks.length }));
}

/** The Lore budget of a reply, as the scene memory budget leaves it, in tokens. */
const replyLoreBudget = settings => capLoreTokens(loreBudgetOf(settings.lorebase_lore_budget_tokens), settings._sceneBudget);

/**
 * A reply's lore on the dropdown's choice (loreBaseAccuracyOf): Jev's picks on a Jev choice (D16), above 100 entries
 * among the search's best (§5 of lorebook-multi-vector.md), on Accurate and Fast [Jev] with a second call about their
 * parts; else High Accuracy, Luna's pick of at most the Pick limit (D18); on every choice within the Lore budget, a pick
 * too big for SillyTavern's World Info budget passed over. null, with the setup notice, when the choice's connection
 * cannot run.
 * A reply whose pick reads what the last reply's read, such as a swipe or a regenerate, reuses that pick, unless Reuse
 * picks on swipe is off (lorebase-pick-reuse.js); a try neither reuses one nor is kept, so it always asks.
 * The search's requests and each model call are steps of the pick's run. A model call waits its turn on its connection
 * first (modelCallQueueOf), Jev's on Jev's profile, with every call on that connection: the wait comes before the step,
 * goes ahead of calls no one waits on, and ends with the run.
 * @param {object} settings - VectFox settings
 * @param {{books: object[], scene: string, messages: Array<{name: string, text: string}>}} turn - From openChatTurn
 * @param {import('../../shared/timed-run.js').TimedRun} run - The pick's run
 * @param {boolean} isReply - A reply's pick, which may reuse the last one and be kept; false for a try
 * @returns {Promise<import('./lorebase-reply-core.js').ReplyLore|null>}
 */
async function askForReplyLore(settings, turn, run, isReply) {
    const model = replyModel(settings);
    if (model.problem) {
        notifySetupIncomplete(LOREBASE, model.problem);
        return null;
    }
    const loreBudget = replyLoreBudget(settings);
    if (loreBudget <= 0) {
        log.verbose('LoreBase: the scene memory budget leaves the lore no room, so this reply asks for no pick');
        return null;
    }
    const reuseKey = isReply && settings.lorebase_reuse_pick_on_swipe !== false
        ? pickReuseKey({
            chatId: lockTarget().chatId,
            messages: turn.messages,
            books: turn.books,
            accuracy: loreBaseAccuracyOf(settings.lorebase_accuracy),
            loreBudget,
            pickLimit: pickLimitOf(settings.lorebase_pick_limit),
            models: model.isJev ? llmConnectionLabel({ ...model.jev.connection, model: model.jev.fields.model }) : llmConnectionLabel(model.connection),
            settings,
        })
        : null;
    // The chat's pins go in on every reply, a reused pick's too, so a pick is kept without them; on a reply with Carry
    // over on, what the last replies' picks sent goes in after the pick's own, and this pick's sends are recorded.
    const carryReplies = carryRepliesOf(settings.lorebase_carry_replies);
    const answered = isReply && carryReplies ? answeredMessageIndex() : null;
    const withExtras = lore => {
        // The chat's metadata is another chat's once one is opened: nothing of this reply goes there or comes from it.
        if (getCurrentChatId() !== turn.chatId) return lore;
        // Saved with the chat without holding up the reply: the record is in the chat's metadata as soon as it's made.
        if (answered !== null && !lore.failure && run.isCurrent()) {
            recordSendsHere(answered, lore.sentPicks.map(({ bookName, uid, sentParts }) => ({ bookName, uid, ...(sentParts ? { sentParts } : {}) })))
                .catch(error => log.warn('LoreBase: could not save what this reply sent, for Carry over', error));
        }
        const carried = answered !== null ? carriedHere(answered, carryReplies) : [];
        return withExtraPicks(lore, { pinned: pinnedHere(), carried }, turn.books, loreBudget);
    };
    const kept = reuseKey ? reusablePick(reuseKey) : null;
    if (kept) {
        log.lifecycle("LoreBase: reusing the last reply's pick: nothing it read has changed");
        return withExtras(reusedLore(kept));
    }
    const lore = await pickByModel(settings, turn, run, { model, loreBudget });
    if (reuseKey && run.isCurrent()) keepPick(reuseKey, lore);
    return withExtras(lore);
}

/**
 * A reply's lore from the choice's model: Jev's rating, after the search above 100 entries, or the LoreBase model's pick.
 * @param {object} settings - VectFox settings
 * @param {{books: object[], scene: string, messages: Array<{name: string, text: string}>}} turn - From openChatTurn
 * @param {import('../../shared/timed-run.js').TimedRun} run - The pick's run
 * @param {{model: object, loreBudget: number}} choice - From replyModel, and the lore budget as the scene budget leaves it
 * @returns {Promise<import('./lorebase-reply-core.js').ReplyLore>}
 */
async function pickByModel(settings, { books, scene, messages }, run, { model, loreBudget }) {
    const timeoutMs = resolveLoreBaseTimeoutMs(settings);
    const budgets = { loreBudget, worldInfoBudget: worldInfoBudget().tokens };
    if (model.isJev) {
        const { connection } = model.jev;
        const jevCall = { label: "Jev's rating", detail: llmConnectionLabel({ ...connection, model: model.jev.fields.model }), advice: JEV_CALL_ADVICE };
        const jevPartsCall = { ...jevCall, label: "Jev's rating of the parts" };
        const askJevAs = call => (state, questions) => modelCallQueueOf(connection).run(
            () => callStep(run, call, signal => askJev(model.jev, state, questions, { signal, timeoutMs }), timeoutMs),
            { signal: run.signal, isUrgent: true },
        );
        return loreForReplyByJev({
            scene,
            books,
            ask: askJevAs(jevCall),
            askParts: settings.lorebase_accuracy === ACCURATE_AND_FAST ? askJevAs(jevPartsCall) : null,
            searchPool: contents => searchReplyPool(books, contents, messages, settings, run),
            ...budgets,
            withDescriptions: settings.lorebase_jev_descriptions === true,
            sceneKeys: settings.lorebase_jev_scene_keys === true,
        });
    }
    const pickCall = { label: "the LoreBase model's call", detail: llmConnectionLabel(model.connection), advice: LOREBASE_MODEL_CALL_ADVICE };
    // Its answer is read after the step, so one that cannot be read leaves the run going and is told as before.
    const ask = askOnLoreBase(model.connection, { asStep: call => callStep(run, pickCall, call, timeoutMs), signal: run.signal, isUrgent: true, timeoutMs });
    const lore = await loreForReply({ scene, books, ask, pickLimit: pickLimitOf(settings.lorebase_pick_limit), ...budgets });
    if (settings.lorebase_second_look !== true || lore.failure) return lore;
    // Second look: a crowded scene names more entries than a Pick limit holds, so those the last messages name by
    // their keys and the pick left are asked about once more, in a table of their own.
    const lookedBooks = secondLookBooks(books, lore, messages);
    if (!lookedBooks.length) return lore;
    const timeLeftMs = run.remainingMs() - SECOND_LOOK_MARGIN_MS;
    if (timeLeftMs < SECOND_LOOK_SHORTEST_MS) {
        log.verbose("LoreBase: the first pick left no time for a second look");
        return lore;
    }
    // Ends its wait for a turn and its call before the run's own limit would drop the first pick with it.
    const outOfTime = new AbortController();
    const timer = setTimeout(() => outOfTime.abort(new Error('the second look ran out of time')), timeLeftMs);
    try {
        const askAgain = askOnLoreBase(model.connection, {
            asStep: call => secondLookStep(run, pickCall, signal => call(AbortSignal.any([signal, outOfTime.signal])), timeoutMs),
            signal: AbortSignal.any([run.signal, outOfTime.signal]),
            isUrgent: true,
            timeoutMs,
        });
        const second = await loreForReply({ scene, books: lookedBooks, ask: askAgain, pickLimit: SECOND_LOOK_PICKS, ...budgets });
        return withSecondLook(lore, second, books, loreBudget);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * The open chat's turn for LoreBase: the books taking part, and the scene the next reply answers with its messages,
 * which a Jev choice's search reads, or why it has none; either way the books' counts of selected entries left
 * out for not being ready.
 * @param {object} settings - VectFox settings
 * @param {import('../../shared/timed-run.js').TimedRun} run - The pick's run
 * @returns {Promise<{chatId: string, books: object[], scene: string, messages: Array<{name: string, text: string}>, unreadyBooks: object[]}
 *   |{problem: string, unreadyBooks: object[]}>}
 * @throws {Error} When the keys or vectors cannot be read, or the run has ended (RunEndedError)
 */
async function openChatTurn(settings, run) {
    const chatId = getCurrentChatId();
    const { books, unreadyBooks } = await booksTakingPart(settings, run);
    if (getCurrentChatId() !== chatId) return { problem: OTHER_CHAT_OPENED, unreadyBooks: [] };
    if (!books.length) return { problem: NO_READY_SELECTION, unreadyBooks };
    const messages = sceneMessagesFromChat();
    if (!messages) return { problem: NO_USER_MESSAGE, unreadyBooks };
    return { chatId, books, scene: sceneText(messages), messages, unreadyBooks };
}

/**
 * A turn's lore told: in the console, with the toast for the lore it left out (reportReplyLore), and made into the
 * tester's report.
 * @param {object} settings - VectFox settings
 * @param {import('./lorebase-reply-core.js').ReplyLore} lore
 * @param {{books: object[], chatId: string}} turn - From openChatTurn
 * @param {{type: string, isReply: boolean, seconds: number}} kind - The generation's type, or a try's, which sends no
 *   reply, and how long the pick took
 */
function tellTurnLore(settings, lore, turn, { type, isReply, seconds }) {
    reportReplyLore(lore, turn.books, { seconds, isReply });
    recordReplyReport({ lore, books: turn.books, type, isJev: isJevAccuracy(settings.lorebase_accuracy), seconds, isReply, chatId: turn.chatId ?? null });
}

/**
 * A turn's lore on the dropdown's choice, told (tellTurnLore). null when the choice's connection cannot run, its setup
 * notice shown, and when the pick's run ended during the pick, which its caller tells (tellPickRunEnd).
 * @param {object} settings - VectFox settings
 * @param {{books: object[], scene: string, messages: object[]}} turn - From openChatTurn
 * @param {{type: string, isReply: boolean, run: import('../../shared/timed-run.js').TimedRun}} kind - The generation's
 *   type, or a try's, which sends no reply, and the pick's run
 * @returns {Promise<import('./lorebase-reply-core.js').ReplyLore|null>}
 */
async function pickForTurn(settings, turn, { type, isReply, run, onPrepared }) {
    const startedAt = performance.now();
    const lore = await askForReplyLore(settings, turn, run, isReply);
    if (!lore || !run.isCurrent()) return null;
    const prepared = isReply ? { ...lore, preparedBytes: preparedLoreBytes(turn.books, lore.sentPicks, onPrepared) } : lore;
    tellTurnLore(settings, prepared, turn, { type, isReply, seconds: (performance.now() - startedAt) / 1000 });
    return prepared;
}

/**
 * A pick's job in a run of its own (§3.4 of reply-search-steps-and-cancel.md), under its time limit (pickTimeLimitMs):
 * what the job gave, or why it gave nothing, as its run ended before it settled, at the limit or by a step's failure,
 * or it threw. The run's end cancels its requests, and the wait ends with it (settleWithinRun).
 * @template T
 * @param {object} settings - VectFox settings
 * @param {(run: import('../../shared/timed-run.js').TimedRun) => Promise<T>} job
 * @param {{signal?: AbortSignal|null}} [options] - A signal whose abort ends the run, as the LoreBase bench's Stop does
 * @returns {Promise<{value: T, failure: null}|{value: null, failure: {message: string, error: unknown, steps: string}}>}
 *   failure: the run's message (describeRunEnd), or the job's error's; the error that ended it, null at the limit; and
 *   every step, for the console
 */
async function inPickRun(settings, job, { signal = null } = {}) {
    const run = startTimedRun({ name: PICK_RUN_NAME, timeLimitMs: pickTimeLimitMs(settings) });
    const endOnAbort = () => run.end();
    signal?.addEventListener('abort', endOnAbort, { once: true });
    if (signal?.aborted) run.end();
    try {
        return { value: await settleWithinRun(run, job(run), LOREBASE), failure: null };
    } catch (error) {
        const end = run.endReason();
        const message = end ? describeRunEnd(run) : `${PICK_RUN_NAME} failed: ${String(error?.message || error).replace(/\s+/g, ' ').trim()}`;
        return { value: null, failure: { message, error: end ? end.error : error, steps: describeRunSteps(run) } };
    } finally {
        signal?.removeEventListener('abort', endOnAbort);
        run.end();
    }
}

/** A failed pick's lore for a reply: the chat's pins, which go in on every reply, within the Lore budget. */
function withPinsAlone(settings, failed, turn, onPrepared) {
    const loreBudget = replyLoreBudget(settings);
    if (loreBudget <= 0 || getCurrentChatId() !== turn.chatId) return failed;
    const lore = withExtraPicks(failed, { pinned: pinnedHere() }, turn.books, loreBudget);
    return { ...lore, preparedBytes: preparedLoreBytes(turn.books, lore.sentPicks, onPrepared) };
}

/**
 * Tell a pick whose run ended before it settled, or that threw: in the console with every step; then, once the books
 * taking part were read, as a failed pick (tellTurnLore), with the toast or the sticky popup and the tester's report;
 * before that, a reply's toast alone, as a try answers with the message.
 * @param {object} settings - VectFox settings
 * @param {{message: string, error: unknown, steps: string}} failure - From inPickRun
 * @param {{books?: object[]}|null} turn - From openChatTurn, null when the run ended before it
 * @param {{type: string, isReply: boolean, seconds: number}} kind
 * @returns {import('./lorebase-reply-core.js').ReplyLore|null} The failed pick's lore, which sends a reply's pins alone;
 *   null when the books taking part were not read
 */
function tellPickRunEnd(settings, failure, turn, { type, isReply, seconds, onPrepared }) {
    const line = `LoreBase: ${isReply ? 'preparing the lore for this reply' : 'trying a pick'} failed. ${failure.message} Steps: ${failure.steps}.`;
    const cause = failure.error ? [failure.error] : [];
    if (isReply) log.error(line, ...cause);
    else log.warn(line, ...cause);
    const pickFailure = pickFailureOf(failure);
    if (!turn?.books) {
        if (isReply) showLeftOutLoreToast(failedPickMessage(pickFailure, { isReply }));
        return null;
    }
    const failed = {
        contentCount: tableOfContents(turn.books).length, picks: [], unreadItemCount: 0, pickSeconds: null, sentPicks: [], oversizedPicks: [],
        failure: pickFailure,
    };
    const lore = isReply ? withPinsAlone(settings, failed, turn, onPrepared) : failed;
    tellTurnLore(settings, lore, turn, { type, isReply, seconds });
    return lore;
}

/**
 * This reply's lore, or null when LoreBase has nothing to do: LoreBase not acting (isLoreBaseActive), a generation
 * that is not a reply (D8), no selected entry in the books taking part, or no user message for the reply to answer.
 * Never throws: a failure is logged and shown, and the reply goes on without the lore it could not get, the pick's run
 * ending at its time limit (inPickRun).
 * @param {string} type - The generation's type, as SillyTavern passes the generation interceptor
 * @param {object} settings - VectFox settings
 * @param {(text: string) => void} [onPrepared] - Handed the block as the scan sends it
 * @param {{signal?: AbortSignal|null}} [options] - The user's Stop, which ends the pick with nothing told
 * @returns {Promise<import('./lorebase-reply-core.js').ReplyLore|null>}
 */
export async function prepareLoreForReply(type, settings, onPrepared, { signal = null } = {}) {
    if (!isLoreBaseActive(settings) || !isReplyGeneration(type, lastGenerationPastCommands())) return null;
    const startedAt = performance.now();
    let turn = null;
    const { value: lore, failure } = await inPickRun(settings, async run => {
        turn = await openChatTurn(settings, run);
        noticeUnreadyEntries(turn.unreadyBooks);
        if (turn.problem) {
            if (turn.problem !== NO_READY_SELECTION) log.verbose(`LoreBase: ${turn.problem} Nothing is picked.`);
            return null;
        }
        return pickForTurn(settings, turn, { type, isReply: true, run, onPrepared });
    }, { signal });
    if (signal?.aborted) {
        endReplyReport(lore);
        log.verbose('LoreBase: the user stopped the reply, so its pick ended');
        return null;
    }
    if (!failure) return lore;
    return tellPickRunEnd(settings, failure, turn, { type, isReply: true, seconds: (performance.now() - startedAt) / 1000, onPrepared });
}

/**
 * What a try answers when its pick failed, worded for a try (failedPickMessage): null when it did not fail, or failed
 * on a setup that cannot run, which the sticky popup told (reportReplyLore).
 * @param {{detail: string, error?: unknown}|null|undefined} failure - The try's lore's
 * @returns {string|null}
 */
function triedPickProblem(failure) {
    if (!failure || isConfigurationFailure(failure)) return null;
    return failedPickMessage(failure, { isReply: false });
}

/**
 * Try a pick (plan §5.10): LoreBase's step for the open chat's next reply, on the dropdown's choice and its
 * connections, with no reply sent and nothing held for World Info. Its report goes to the tester, marked as a try.
 * Never throws, and shows no toast of its own: it answers with why it picked nothing, which its card shows, a pick that
 * failed, before it read the books or after, worded for a try.
 * @param {object} settings - VectFox settings
 * @returns {Promise<{problem: string|null}>} Why nothing was picked: nothing to pick from, or what failed; null once the
 *   pick ran, or once the choice's setup notice or the sticky popup of a setup that cannot run showed
 */
export async function tryLoreBasePick(settings) {
    const inactive = loreBaseInactiveReason(settings);
    if (inactive) return { problem: inactive };
    const startedAt = performance.now();
    let turn = null;
    const { value: problem, failure } = await inPickRun(settings, async run => {
        turn = await openChatTurn(settings, run);
        if (turn.problem) return turn.problem;
        const lore = await pickForTurn(settings, turn, { type: TRY_TYPE, isReply: false, run });
        return triedPickProblem(lore?.failure);
    });
    if (!failure) return { problem };
    const lore = tellPickRunEnd(settings, failure, turn, { type: TRY_TYPE, isReply: false, seconds: (performance.now() - startedAt) / 1000 });
    return { problem: lore ? triedPickProblem(lore.failure) : failedPickMessage(pickFailureOf(failure), { isReply: false }) };
}

/**
 * The books taking part for the open chat, read for the LoreBase bench in a run of their own.
 * @param {{settings: object, signal?: AbortSignal|null}} read - VectFox settings, and the bench's Stop
 * @returns {Promise<object[]>} As booksTakingPart gives them
 * @throws {Error} When the keys or vectors cannot be read, and an AbortError once the signal aborts
 */
export async function readBenchBooks({ settings, signal = null }) {
    const { value, failure } = await inPickRun(settings, run => booksTakingPart(settings, run), { signal });
    throwIfBenchStopped(signal);
    if (failure) throw new Error(failure.message, { cause: failure.error ?? undefined });
    return value.books;
}

/**
 * A dry pick for the LoreBase bench: the choice's pick on a given scene, with the books, model and Lore budget a reply's
 * pick reads, but no reply, no tester report, no toast, nothing held for World Info and nothing kept or reused. The scene
 * memory budget is not applied: the Lore budget runs uncapped.
 * @param {{settings: object, messages: Array<{name: string, text: string}>, signal?: AbortSignal|null, books?: object[]|null}} scene
 *   The settings to pick on, the scene's messages (sceneMessagesAt), the bench's Stop, and the books taking part when
 *   already read (readBenchBooks)
 * @returns {Promise<{lore: import('./lorebase-reply-core.js').ReplyLore, books: object[], tokensSent: number, seconds: number}>}
 *   A failed call gives a lore with its failure; seconds counts the pick, the books' read left out
 * @throws {Error} When the choice's connection cannot run or no entry is ready, and an AbortError once the signal aborts
 */
export async function pickForScene({ settings, messages, signal = null, books = null }) {
    throwIfBenchStopped(signal);
    const model = replyModel(settings);
    if (model.problem) throw new Error(model.problem);
    const takingPart = books ?? await readBenchBooks({ settings, signal });
    if (!takingPart.length) throw new Error(NO_READY_SELECTION);
    const loreBudget = loreBudgetOf(settings.lorebase_lore_budget_tokens);
    const turn = { books: takingPart, scene: sceneText(messages), messages };
    const startedAt = performance.now();
    const { value, failure } = await inPickRun(settings, run => pickByModel(settings, turn, run, { model, loreBudget }), { signal });
    throwIfBenchStopped(signal);
    const seconds = (performance.now() - startedAt) / 1000;
    const lore = value ?? {
        contentCount: tableOfContents(takingPart).length, picks: [], unreadItemCount: 0, pickSeconds: null, sentPicks: [],
        failure: { detail: failure.message, ...(failure.error ? { error: failure.error } : {}) },
    };
    const tokensSent = lore.sentPicks.reduce((total, pick) => total + wholeEntryTokens(pickedEntryOf(takingPart, pick)), 0);
    return { lore, books: takingPart, tokensSent, seconds };
}

/**
 * LoreBase's part of VectFox's generation interceptor: this reply's lore is prepared beside the interceptor's
 * retrieval, and held for the World Info scan only once both are done (§6.8). SillyTavern scans a few milliseconds
 * after the interceptor ends, while the retrieval can outlast the pick by seconds, in which a quiet generation would
 * take or drop picks already held. Each run first drops what the last one held, so a generation with no pick sends no
 * selected entry. A failed retrieval is thrown again once the picks are held, as the reply goes on without it. The
 * tester keeps what the scan reads: the interceptor's chat, as the retrieval leaves it, and context size.
 * @param {string} type - The generation's type, as SillyTavern passes the generation interceptor
 * @param {object} settings - VectFox settings
 * @param {() => Promise<unknown>} retrieve - Starts the interceptor's retrieval
 * @param {{chat: Array<{name: string, mes: string}>, maxContext: number}} replyScan - The interceptor's chat and
 *   context size
 * @param {(text: string) => void} [onPrepared] - Handed the block as the scan sends it
 * @param {{signal?: AbortSignal|null, beforeHold?: () => Promise<void>}} [options] - signal: the user's Stop
 *   (src/shared/reply-stop.js); beforeHold: run once both are done and before the picks are held, for work that reads the
 *   text handed to onPrepared; it must not throw
 * @returns {Promise<number>} UTF-8 bytes for the context report and shared budget, zero without picks
 */
export async function prepareLoreBesideRetrieval(type, settings, retrieve, replyScan, onPrepared, { signal = null, beforeHold } = {}) {
    holdLoreForNextScan(null);
    const chatId = getCurrentChatId();
    const lore = prepareLoreForReply(type, settings, onPrepared, { signal });
    let replyLore;
    try {
        await retrieve();
    } finally {
        replyLore = await lore;
        if (!signal?.aborted) await beforeHold?.();
        // A Stop during the retrieval, the pick already made: nothing is held for a later scan, and the pick's
        // report is closed as the reply it was for never came.
        if (signal?.aborted) {
            endReplyReport(replyLore);
            replyLore = null;
        }
        holdLoreForNextScan(replyLore, chatId);
        keepReplyScan(replyLore, { ...replyScan, type });
    }
    return replyLore?.preparedBytes ?? 0;
}
