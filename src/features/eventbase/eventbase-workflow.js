/**
 * ============================================================================
 * EVENTBASE WORKFLOW
 * ============================================================================
 * Top-level orchestrators for EventBase ingestion and retrieval.
 *
 * Exported:
 *   runEventBaseIngestion({ messages, chatUUID, settings, abortSignal })
 *   runEventBaseRetrieval({ chat, searchText, settings, run })
 *   previewEventBaseRetrieval({ chat, searchText, settings, testMessage, isQuiet })
 * ============================================================================
 */

import { extension_prompts } from '../../sillytavern/prompt-injection.js';
import { getContext, getCurrentChatId, substituteParams } from '../../sillytavern/chat.js';
import { storyMessages } from '../../shared/chat-messages.js';
import { getChatUUID, COLLECTION_PREFIXES, buildRegistryKey, resolveBackendForCollection } from '../../shared/collection-ids.js';
import { placePromptBlock } from '../../shared/prompt-block-placement.js';
import { collectionNameOf, isCollectionEnabled } from '../collections/index.js';
import { getSavedHashes } from '../vector-backend/index.js';
import { cleanText } from '../text-cleaning/index.js';
import { searchArchiveEvents } from './eventbase-retrieval.js';
import { EVENTBASE_PROMPT_TAG, CORE_FACTS_PROMPT_TAG, EXACT_QUOTES_PROMPT_TAG, STORY_STATE_PROMPT_TAG, SUMMARIZER_PROMPT_TAG } from '../../shared/constants.js';
import { EventBaseFatalError, EventBaseExtractionError } from './eventbase-schema.js';
import { extractEvents, extractionCallQueue, extractionConnectionLabel } from './eventbase-extractor.js';
import { eventSimilarityOf, vectorDatabaseOf } from './eventbase-search.js';
import { readStoryLanguage } from './story-language.js';
import { readMemoryNeighbors } from './eventbase-memory-neighbors.js';
import { hashSourceMessage, sourceMessageHashes, distinguishRepeats } from './eventbase-message-hash.js';
import { matchRecoveryWindows } from './recovery-windows.js';
import { FIRST_TURN_START, chatWindowsOf, lastChatWindowOf, windowsInStretch } from './eventbase-window-grid-core.js';
import { insertEvents, countUnreadMessages, isWindowAlreadyExtracted, markWindowExtracted, markWindowUnfinished, getUnfinishedWindowFingerprints, forgetUnfinishedWindowsNotInChat, followUnfinishedWindows, windowFingerprintsOf, clearExtractionCaches, isLastWindowExtracted, getVectorizationTip, setVectorizationTip, ensureVectorizationTip, shouldUseTipFallback, createWindowReplacement, readEventBaseProgress, writeEventBaseProgress, getAutoSyncMarker, moveAutoSyncMarkerBack, autoSyncReadStart, autoSyncTurnWindowsStart, loadEventWindows, hasReadWindows, removeEventsOfDeletedMessages, FAR_BEHIND_WINDOW_COUNT } from './eventbase-store.js';
import { retrieveEventsForTurn } from './agentic-retrieval.js';
import { collectionInUse, noCollectionInUseText, resolveEventBaseRunTarget, sharedCollectionsLockedHere, useChatCollection } from './eventbase-chat-collections.js';
import { formatRetrievedMemories, MEMORY_FRAMING } from './eventbase-memory-block.js';
import { readEntityMerges } from './story-arc-entities.js';
import { accountPersonaNames } from '../../sillytavern/personas.js';
import { keepSearch, reusableSearch, reuseEpoch, searchReuseKey } from '../../shared/eventbase-search-reuse.js';
import { TRACE_STATUS, finalizeRetrievalTrace, getLastRetrievalTrace } from '../../shared/retrieval-trace.js';
import { noteMemoryBlockBudget } from '../../shared/context-report.js';
import { progressTracker } from '../../shared/progress-tracker.js';
import { isExtractionTimeout } from '../../shared/extraction-timeout.js';
import { waitUnlessAborted } from '../../shared/abortable-wait.js';
import { isInvalidModelConfigError, notifyInvalidModel, notifyMemoryNotInjected } from '../../shared/model-config-notifier.js';
import { createInsertAttemptBudgetPool, withInsertAttemptBudget } from '../../shared/insert-attempt-budget.js';
import { isAuthFailure, isBudgetFailure, isNonRetryableFailure } from '../../shared/non-retryable-error.js';
import { resolveEventBaseRetrievalTimeoutMs } from '../../shared/retrieval-budget.js';
import { ON_STEP_FAILURE, RunEndedError, STEP_KINDS, describeRunEnd, describeRunSteps, settleWithinRun, startTimedRun } from '../../shared/timed-run.js';
import { log } from '../../sillytavern/log.js';
import { announceRunEnded } from './eventbase-announcements.js';
import { toast } from '../../shared/toast.js';

/** The run a turn's EventBase search goes in, as its messages name it. */
export const EVENTBASE_SEARCH_RUN_NAME = 'EventBase search';

// The wait before each extra pass over the windows that failed in a run, one entry
// per pass. A window therefore gets three sends in the run where it first fails.
const WINDOW_RESEND_BACKOFF_MS = [5000, 10000];

// A pass that got nothing through, with more failures than one parallel batch, points
// at the provider and not at those windows: repeating it would only repeat the wait.
const MAX_WINDOWS_TO_RESEND_WITHOUT_PROGRESS = 8;

/** A notice that stays until the user closes it. */
const STICKY_TOAST_OPTIONS = { timeOut: 0, extendedTimeOut: 0 };

/**
 * Resolve the auto-sync extraction window size in MESSAGES from the per-user
 * turns setting (1 turn = 2 messages: 1 user + 1 AI reply). Clamped to 1-20 turns.
 * Auto-sync uses this instead of settings.eventbase_window_size so its cadence is
 * independent of the one-off Vectorize Content window. Single source of truth for
 * the conversion — used by the auto-sync caller AND the auto-sync status check.
 * @param {object} settings - VectFox settings
 * @returns {number} window size in messages
 */
export function getAutoSyncWindowSize(settings) {
    const turns = Math.max(1, Math.min(20, settings?.eventbase_autosync_window_turns ?? 1));
    return turns * 2;
}

/**
 * Settle/commit lag boundary: the number of messages eligible for auto-sync
 * extraction. The newest messages are held back until a newer one supersedes
 * them, so re-rolls/swipes on the latest turn never produce throwaway
 * embeddings (only the final, superseded turn is extracted).
 *
 * Returns a *count* (an exclusive upper index) so callers can
 * `messages.slice(0, getCommitBoundary(messages, settings))`.
 *
 * While a reply is the newest message, it can still be swiped, and one whole
 * auto-sync window is held back. Once the user's next message is in, it settles
 * the turn before it, so that message alone is held back.
 * Returns `messages.length` (no lag) when the feature is off. This is the SINGLE
 * source of truth shared by the window-builder, the quick-exit, and the auto-sync
 * status so "fully synced" means "all committed windows done", not "the active
 * turn done". See InternalProject/Vectfox/plans/executed/autosync-settle-lag.md.
 *
 * @param {object[]} messages - filtered chat messages
 * @param {object}   settings - VectFox settings
 * @returns {number} count of messages eligible for extraction
 */
export function getCommitBoundary(messages, settings) {
    const story = Array.isArray(messages) ? messages : [];
    if (settings?.eventbase_autosync_settle_lag === false) return story.length; // feature off → no lag
    const isUserMessageNewest = Boolean(story[story.length - 1]?.is_user);
    const lag = isUserMessageNewest ? 1 : getAutoSyncWindowSize(settings);
    return Math.max(0, story.length - lag);
}

/**
 * A run's window size, overlap and step: the run's overrides when given, else the settings' window.
 *
 * @param {object} settings - VectFox settings
 * @param {number|undefined} [windowSizeOverride]
 * @param {number|undefined} [windowOverlapOverride]
 * @returns {{windowSize: number, windowOverlap: number, step: number}}
 */
function windowParamsOf(settings, windowSizeOverride, windowOverlapOverride) {
    const windowSize = windowSizeOverride != null
        ? Math.max(2, windowSizeOverride)
        : Math.max(2, settings.eventbase_window_size || 6);
    const windowOverlap = windowOverlapOverride != null
        ? Math.max(0, Math.min(windowSize - 1, windowOverlapOverride))
        : Math.max(0, Math.min(windowSize - 1, settings.eventbase_window_overlap ?? 0));
    return { windowSize, windowOverlap, step: windowSize - windowOverlap };
}

/**
 * The fatal code of an insert failure no retry can change: the same codes EventBase's extraction raises, so auto-sync
 * pauses on a refused key or an exhausted budget as it does on a wrong model, and shows the sticky notice.
 * @param {Error} error
 * @returns {'invalid_model_config'|'invalid_api_key'|'spending_limit'}
 */
function _insertFatalCodeOf(error) {
    if (isInvalidModelConfigError(error) || error?.code === 'invalid_model_config') return 'invalid_model_config';
    if (isAuthFailure(error)) return 'invalid_api_key';
    if (isBudgetFailure(error)) return 'spending_limit';
    return 'invalid_model_config';
}

// ---------------------------------------------------------------------------
// Ingestion
// ---------------------------------------------------------------------------

/**
 * How many windows this run left unfinished — they were sent again and still
 * produced no events, so they are not marked extracted. They stay on the chat's
 * unfinished record until a later run gets them through.
 *
 * Lives here because this module owns the counters, and BOTH callers that report
 * a run to the user need the same answer. Neither used to ask: each ended with an
 * unconditional progressTracker.complete(true, …) + toast.success(…), which
 * overwrote the complete(false, …) verdict this workflow had just set. So a run
 * where a window timed out or failed still showed the user a green tick — the
 * same silence issue #14 reported, one layer further out.
 *
 * @param {{windowsTimedOut?: number, windowsFailed?: number}|null|undefined} result
 * @returns {number}
 */
export function countUnfinishedWindows(result) {
    return (result?.windowsTimedOut || 0) + (result?.windowsFailed || 0);
}

/**
 * Tells the player what a finished run left undone, which is theirs to act on. Red
 * only when nothing got through, since the run then achieved nothing and the fault
 * lies with the provider or the settings rather than those windows. A window the
 * provider still rejected after its re-sends adds the rejection's causes, and keeps
 * the notice until it is closed whatever the caller asks: a rejection of the user's
 * settings fails the same way on every later run until they change it.
 *
 * @param {{eventsExtracted: number, windowsProcessed: number, windowsTimedOut?: number, windowsFailed?: number, firstFailureDetail?: string|null, rejectionCauses?: string|null}} result
 * @param {string} [nextStep] - What sends the windows again
 * @param {object} [toastOptions] - Sticky unless told otherwise, since a long run may have been left alone
 */
export function notifyUnfinishedWindows(result, nextStep = 'Resume in Vectorize Content sends them again.', toastOptions = STICKY_TOAST_OPTIONS) {
    const unfinishedCount = countUnfinishedWindows(result);
    const timeoutAdvice = result.windowsTimedOut > 0
        ? ` ${result.windowsTimedOut} timed out: raise "Extraction timeout" (Advanced view) on the ChatHistory page, or check that your model or endpoint is responding.`
        : '';
    const detail = result.firstFailureDetail;
    const firstError = detail ? ` First error: ${/[.!?]$/.test(detail) ? detail : `${detail}.`}` : '';
    const causes = result.rejectionCauses ? ` ${result.rejectionCauses}` : '';
    const message = `EventBase: extracted ${result.eventsExtracted} events from ${result.windowsProcessed} windows, `
        + `but ${unfinishedCount} window(s) kept failing and hold no events.${timeoutAdvice}${firstError}${causes} ${nextStep}`;
    const options = result.rejectionCauses ? STICKY_TOAST_OPTIONS : toastOptions;
    const hasNothingGotThrough = result.windowsProcessed === 0 && unfinishedCount > MAX_WINDOWS_TO_RESEND_WITHOUT_PROGRESS;
    if (hasNothingGotThrough) {
        toast.error(message, 'VectFox', options);
    } else {
        toast.warning(message, 'VectFox', options);
    }
}

/**
 * The code of the error a run stops with when its record was trimmed and its collection's events cannot be read. Its
 * message names the collection for the user; its `problem` says what the listing met, for the console.
 */
export const EVENT_WINDOWS_UNREAD = 'event_windows_unread';

/**
 * Load the windows a collection's events show, which count as read with the record's (§3.3 of
 * InternalProject/Vectfox/plans/executed/eventbase-window-record.md), before a run reads by them or a question counts by
 * them. A record trimmed to them says nothing without them: the windows it left to the events would read as unread, and
 * their events be stored twice. So a load that fails then throws, and the run or the question stops there.
 * @param {string} registryKey - The collection's registry key ("backend:id")
 * @param {object} settings - VectFox settings
 * @throws {Error} EVENT_WINDOWS_UNREAD
 */
export async function loadEventWindowsBeforeRead(registryKey, settings) {
    const eventWindows = await loadEventWindows(registryKey, settings);
    if (eventWindows.isRead || !readEventBaseProgress(registryKey).isTrimmed) return;
    // The user reads the collection by its name; the database's own words go to the console (`problem`).
    throw Object.assign(new Error(`EventBase read nothing: it could not read the events of "${collectionNameOf(registryKey)}", which say which windows it has read. Try again once the database answers.`), { code: EVENT_WINDOWS_UNREAD, problem: eventWindows.problem });
}

/**
 * Say that a collection the chat was read into holds no event any more, so its reading record starts over: the chat
 * counts as unread, which costs calls to read again and leaves its old messages in every prompt. Only the console says
 * it of a record of a few windows, as those may have found no event.
 * @param {string} registryKey - The collection's registry key ("backend:id")
 * @param {{extractedWindows?: string[], isTrimmed?: boolean}} record - Its pointer before it starts over
 */
function tellOfEmptiedCollection(registryKey, record) {
    const windowCount = record.extractedWindows?.length ?? 0;
    log.warn(`[EventBase] ${registryKey} holds no event, but its record holds ${windowCount} window(s)${record.isTrimmed ? ' and left others to its events' : ''}: the record starts over`);
    if (!record.isTrimmed && windowCount < FAR_BEHIND_WINDOW_COUNT) return;
    globalThis.toastr?.warning(
        `"${collectionNameOf(registryKey)}" holds no events any more, though EventBase had read this chat into it: they were deleted, or the database lost them. `
        + 'VectFox now counts the chat as unread, so Ghosting leaves its old messages in every prompt, and each reply costs more. '
        + 'Resume in Vectorize Content reads the chat again, with calls to your EventBase model.',
        'VectFox: the collection is empty',
        { timeOut: 30000, extendedTimeOut: 10000 },
    );
}

/** What to change when auto-sync before a reply ran out of time on its extraction calls, or on another run's. */
export const SLOW_EXTRACTION_ADVICE = 'Pick a faster EventBase model, or raise Retrieval timeout (Advanced view), on the Core page.';

/**
 * A window's extraction call as a step of auto-sync before a reply's run (§3.7 of reply-search-steps-and-cancel.md).
 * A window that fails ends the run, as no resend pass may hold the reply: the auto-sync after the reply reads it.
 */
const EXTRACTION_CALL_STEP = Object.freeze({
    kind: STEP_KINDS.modelCall,
    advice: Object.freeze({
        whenSlow: SLOW_EXTRACTION_ADVICE,
        whenFailed: 'Test connection under EventBase model on the Core page tests it.',
    }),
    onFailure: ON_STEP_FAILURE.endRun,
});

/**
 * A batch's insert with its window record (_finalizeBatch) as a step of that run. It takes no signal and finishes past
 * the run's end, so the points Similharity writes always get their record (D11 of reply-search-steps-and-cancel.md).
 */
const INSERT_STEP = Object.freeze({
    kind: STEP_KINDS.databaseWrite,
    shouldFinishAfterRunEnd: true,
    onFailure: ON_STEP_FAILURE.endRun,
});

/**
 * A stretch of the run's messages as a step names it, counted from 1, as Vectorize Content's start is.
 * @param {number} start - 0-based, in the run's messages
 * @param {number} end - 0-based, inclusive
 * @returns {string}
 */
function messagesNamed(start, end) {
    return start === end ? `message ${start + 1}` : `messages ${start + 1} to ${end + 1}`;
}

/**
 * Run EventBase over a chat: cut its messages into windows, send each window not extracted yet to
 * the LLM, and store the events it finds.
 *
 * The chat's first message, its greeting, is a window of its own, and the turn windows are counted from the
 * message after it: window k holds messages 1 + k * step to k * step + size, where step is size - overlap
 * (chatWindowsOf). A run from a later message keeps that numbering and starts at the window that holds the
 * message, so an event's window is the same in every run, and a window read again replaces its events.
 *
 * The size is windowSizeOverride: Vectorize Content passes the collection's (getCollectionWindowSize in
 * eventbase-store.js), and auto-sync its own, with its overlap (windowOverlapOverride, from
 * settings.eventbase_autosync_window_turns); with none, settings.eventbase_window_size. The overlap is
 * otherwise settings.eventbase_window_overlap. A window is not read again once every message in it has
 * been read, in a window of any size (isWindowAlreadyExtracted), unless the run reads a stretch again
 * (isReadingAgain): then every window from the one holding startFromMessage to the one holding
 * endAtMessage is read, and one whose new read finds no event loses its earlier events too
 * (InternalProject/Vectfox/plans/executed/eventbase-read-range-again.md).
 *
 * @param {object} params
 * @param {object[]} params.messages - The chat's messages from its first: message numbers count in this list
 * @param {number} [params.startFromMessage] - The message the run starts at, from 1; 1 reads the whole chat
 * @param {number|null} [params.endAtMessage] - The message the run ends at, from 1, in the window that holds it; null
 *   reads to the chat's end
 * @param {object|null} [params.recovery] - Confirmed failed windows of the open collection
 * @param {boolean} [params.isReadingAgain] - Read the windows of the stretch though the record holds them, each
 *   replacing its earlier events; their StoryArc links are left to the caller, as the result names them
 * @param {number} [params.gridStart] - With isReadingAgain, the first window's first message, from 0 (gridStartOf)
 * @param {boolean} [params.shouldCompleteProgress] - false leaves the progress panel open for the caller's next step
 *   when the run ends, as a stop or a failure still ends it
 * @param {string} [params.progressTitle] - The progress panel's title
 * @param {string} [params.chatUUID] - Override chat UUID
 * @param {object} params.settings - VectFox settings
 * @param {AbortSignal|null} [params.abortSignal] - The user's Stop: no window, insert or retry starts once it fires,
 *   and an insert on its way finishes with its window record (D11 of reply-search-steps-and-cancel.md)
 * @param {import('../../shared/timed-run.js').TimedRun|null} [params.run] - Auto-sync before a reply's run (§3.7 of
 *   reply-search-steps-and-cancel.md), whose signal stops the run as Stop does: each window's extraction call is a step
 *   on it, cancelled when the run ends, a failed one ending the run with no resend pass, and each batch's insert a step
 *   that finishes past the run's end
 * @param {{ strategy?: string, batchSize?: number, totalChunks?: number }|null} [params.progressPlan]
 * @param {{chatId?: string|null, chatUUID?: string|null, collectionId?: string|null, registryKey?: string|null}|null} [params.target] -
 *   The chat and collection the caller snapshotted (Read again's plan, Sync chat's status): the run refuses before
 *   reading if another chat opened or another collection is in use by the time it starts
 * @returns {Promise<{ eventsExtracted: number, windowsProcessed: number, windowsSkipped: number, windowsTimedOut?: number, windowsFailed?: number, firstFailureDetail?: string|null, rejectionCauses?: string|null, insertedEventIds?: string[], eventIdsWithMovedLinks?: string[] }>}
 *          rejectionCauses: a rejection's causes when a window the provider rejected still failed after its re-sends;
 *          insertedEventIds: event_id of each event the run stored; eventIdsWithMovedLinks: event_id of each event that
 *          held a StoryArc link to an event the run replaced
 */
export async function runEventBaseIngestion({ messages, chatUUID, settings, abortSignal: userStop = null, run = null, progressPlan = null, collectionIdOverride = null, parallelWindows = 3, isAutoSync = false, suppressAutoSyncPopup = false, skipTipFallback = false, windowSizeOverride = undefined, windowOverlapOverride = undefined, startFromMessage = 1, endAtMessage = null, isReadingAgain = false, gridStart = 0, recovery = null, shouldCompleteProgress = true, progressTitle = 'EventBase Extraction', target = null, progressSink = null }) {
    // What stops the run: the end of auto-sync before a reply's run, or else the user's Stop. A run no caller
    // gave a signal to (auto-sync after a reply) owns one, which the progress panel's Stop fires (registered
    // where the panel is shown below; progressTracker.complete clears the handler at every end of the run).
    const ownStop = !run && !userStop ? new AbortController() : null;
    const abortSignal = run?.signal ?? userStop ?? ownStop?.signal ?? null;
    // What an insert attempt carries: in a timed run, nothing, so an attempt on its way finishes past the
    // run's end with its window record (D11); under the user's Stop (or the panel's), the stop signal, so
    // Stop cancels the attempt in flight instead of waiting out its own timeout.
    const insertSignal = run ? null : abortSignal;
    const uuid = chatUUID || getChatUUID();

    // The collection the run writes. Precedence:
    //   1. Explicit override (archive uploads and New collection pass a fixed ID; auto-sync passes the
    //      collection in use it already resolved for its gate).
    //   2. The chat's collection in use, from the one route every reader and writer asks (collectionInUse).
    //   3. A freshly-built ID, ONLY for a chat's first read, when it has no collection of its own on this
    //      backend. A chat with collections but none in use gets none: nothing is written until the user
    //      chooses one (§2.2 of vectfox-multi-collection-per-chat.md).
    //
    // Step 2 is load-bearing for group chats. buildEventBaseCollectionId derives the ID's char segment from
    // the LIVE context.name2, which in a group chat is whoever is speaking on this trigger. Recomputing it per
    // call would manufacture and lock a NEW per-character EventBase collection for the same chat every time a
    // different character speaks, scattering events across siblings that nothing reading the collection in
    // use ever sees. The route takes only the chat's own collections, so another chat's collection locked in
    // for retrieval never captures this chat's events. Trusting the registry instead of recomputing the ID is
    // the rule in Doc/technical/collection_helper.md: the registry is the source of truth for which collection holds a
    // chat's data.
    const collectionId = collectionIdOverride || resolveEventBaseRunTarget(settings, uuid)?.collectionId;
    if (!collectionId) {
        const why = noCollectionInUseText(collectionInUse(settings, { chatUUID: uuid }), 'EventBase writes nothing here');
        throw new Error(`EventBase: ${why ?? 'No chat is open.'}`);
    }
    // The collection's record holds its locks and its pointer (how far it has read the chat), under this key.
    const registryKey = buildRegistryKey(collectionId, settings);

    // Put it in use in the chat at start, so the lock index is filled even if the run is stopped: locked to the chat,
    // scoped to chats, the chat's other own collections unlocked there (useChatCollection). Archive collections are
    // excluded: the user locks them by hand. Metadata goes under the registry-key form ("backend:id"), as the import
    // path, the loader and cleanupOrphanedMeta key it.
    const _startChatId = getCurrentChatId();
    if (recovery && (registryKey !== recovery.registryKey || recovery.chatUUID !== uuid || recovery.chatId !== _startChatId)) {
        throw new Error('Recovery target changed. Refresh coverage.');
    }
    if (target && ((target.chatUUID != null && target.chatUUID !== uuid)
        || (target.chatId != null && target.chatId !== _startChatId)
        || (target.collectionId != null && target.collectionId !== collectionId)
        || (target.registryKey != null && target.registryKey !== registryKey))) {
        throw new Error('The chat or its collection changed, so nothing was read. Open it again and retry.');
    }
    if (!recovery && _startChatId && !collectionId.startsWith(COLLECTION_PREFIXES.VECTFOX_ARCHIVE_EVENT)) {
        useChatCollection(registryKey, { chatId: _startChatId });
    }

    if (!isCollectionEnabled(registryKey)) {
        log.verbose(`[EventBase] Collection paused (key="${registryKey}") — skipping ingestion`);
        return { eventsExtracted: 0, windowsProcessed: 0, windowsSkipped: 0 };
    }

    const { windowSize, windowOverlap, step } = windowParamsOf(settings, windowSizeOverride, windowOverlapOverride);
    const minImportanceStore = settings.eventbase_min_importance_store || 1;

    const CONCURRENCY = Math.min(8, Math.max(1, parallelWindows));
    // The EventBase model's connection, which each extraction call's step names in a run before a reply.
    const extractionConnection = run ? extractionConnectionLabel(settings) : '';
    // Where each extraction call waits its turn on that connection, under the model call rate limit.
    const extractionCalls = extractionCallQueue(settings);

    // Coordinator mode: pipelined (default) vs serial (opt-in via the "Wait for
    // each batch" switch on the ChatHistory page).
    //
    // - DEFAULT: pipelined — batch N's insert overlaps batch N+1's extract,
    //   ~35% faster wall time.
    // - SERIAL opt-in: each batch finishes embedding before the next batch
    //   starts extracting — a diagnostic fallback if a pipelined run loses
    //   events. Only an explicit `true` enables it.
    const disablePipeline = settings?.eventbase_disable_pipeline === true;
    // Memory-aware extraction: each window is shown the stored events it may repeat or change. A read-again replaces
    // the stretch's own events, so it reads with none.
    const isMemoryAware = settings?.eventbase_memory_aware_extraction === true && !isReadingAgain;

    if (!messages?.length) return { eventsExtracted: 0, windowsProcessed: 0, windowsSkipped: 0 };

    messages = distinguishRepeats(messages);
    followUnfinishedWindows(registryKey, messages.map(sourceMessageHashes));
    // Every window of a run writes in the language read once from the story's latest messages.
    const storyLanguage = readStoryLanguage(messages, settings);
    log.verbose(`[EventBase] Story language: ${storyLanguage.isCjkStory ? 'CJK' : 'not CJK'}; the "${storyLanguage.promptMode}" extraction prompt (CJK tokenizer mode "${settings.cjk_tokenizer_mode || 'intl'}")`);

    const markerAtRunStart = isAutoSync ? getAutoSyncMarker(registryKey) : undefined;
    await loadEventWindowsBeforeRead(registryKey, settings);

    // If the window record says windows were extracted, or left them to the events, but Qdrant has no data
    // (e.g. collection was deleted externally), reset the record so we start fresh.
    // A collection whose windows have given no event yet is empty too, and its record is right: hasNoEventsYet, set
    // when a run finds it empty and taken away once it stores events, keeps those windows from being paid for again.
    // The same goes for a collection the user emptied (every event deleted, or Start over): emptiedByUser keeps the
    // record the user's delete deliberately left (keepWindowsOfRemovedEvents), and its windows stay paid for once.
    const record = readEventBaseProgress(registryKey);
    if (!recovery && !record.hasNoEventsYet && !record.emptiedByUser) {
        try {
            const existingHashes = collectionId ? await getSavedHashes(collectionId, settings) : [];
            const hasReadWindows = (record.extractedWindows?.length ?? 0) > 0 || record.isTrimmed;
            if (!existingHashes?.length && hasReadWindows) {
                tellOfEmptiedCollection(registryKey, record);
                // Clear both window + tip caches. Dropping only the window cache left
                // the tip-based fast-forward reading a stale tip (e.g. 2382 from a
                // deleted collection) and skipping every window — the "0 events,
                // N skipped" re-vectorize bug. ensureVectorizationTip only re-probes
                // the backend on a cache MISS, so the tip has to be evicted here too.
                clearExtractionCaches(registryKey);
            }
            if (!existingHashes?.length) writeEventBaseProgress(registryKey, { hasNoEventsYet: true });
        } catch (err) {
            log.warn('[EventBase] Empty-collection check failed — keeping extraction caches:', err);
        }
    }

    // Auto-sync turned off while the backend answered above has cleared its marker (clearAutoSyncMarker). Without one,
    // the run would read every older message auto-sync skips.
    if (markerAtRunStart !== undefined && getAutoSyncMarker(registryKey) === undefined) {
        log.verbose('[EventBase] Auto-sync was turned off as this run began, so it reads nothing');
        return { eventsExtracted: 0, windowsProcessed: 0, windowsSkipped: 0 };
    }

    // Messages deleted at the end of the chat first lose their events, so the chat's end is not recalled, and the tip
    // and the marker move back to the first message of the earliest window removed, so the kept messages of a window
    // cut in two are read again.
    if (isAutoSync) await removeEventsOfDeletedMessages(registryKey, messages, settings, { chatUUID });

    // Auto-sync's marker moves back before the quick-exit below can end the run, when the chat got shorter than it, as
    // after messages are deleted or a summarizer replaces some with a summary, and when the last reply read before it
    // was swiped since. So auto-sync reads the new messages, and that reply.
    if (isAutoSync) moveAutoSyncMarkerBack(registryKey, messages, { windowSize, step, hashFn: sourceMessageHashes });
    // Auto-sync's turn windows start at the turn its start marker falls in and every step after it, whatever window
    // size stamped the marker; a stretch read again on the grid it was read on (gridStart), and every other run's at
    // the message after the greeting.
    const turnWindowsStart = isAutoSync ? autoSyncTurnWindowsStart(registryKey, step) : (isReadingAgain && gridStart ? gridStart : FIRST_TURN_START);
    // The backlog "Keep up from here" skipped: auto-sync reads no window before the floor, so none is left to read once
    // the last window sits before it.
    const autoSyncFloor = isAutoSync ? autoSyncFloorOf(readEventBaseProgress(registryKey), step, turnWindowsStart) : 0;
    // Auto-sync's quick exit reads only the last committed window. A failed window whose messages no longer form a window
    // of the chat (a message was edited, or left the chat) can never match one again, so its fingerprint would keep the
    // collection on "1 window failed" and the status partial for good: forget those before the quick exit can pass.
    if (isAutoSync && getUnfinishedWindowFingerprints(registryKey, windowSize).size > 0) {
        const chatFingerprints = new Set(chatWindowsOf({ messageCount: messages.length, windowSize, step, turnWindowsStart })
            .flatMap(({ start, end }) => windowFingerprintsOf(messages.slice(start, end + 1).map(sourceMessageHashes))));
        forgetUnfinishedWindowsNotInChat(registryKey, windowSize, chatFingerprints);
        log.verbose(`[EventBase] ${getUnfinishedWindowFingerprints(registryKey, windowSize).size} unfinished window(s) on record after forgetting those whose messages changed`);
    }

    // A window holds a full windowSize of messages: the messages after the last full window wait until they fill one,
    // so a partial tail is not read, and its events stored, again on every auto-sync fire.
    // Settle/commit lag: on auto-sync, hold back the messages no newer one has
    // settled — only extract messages up to the commit boundary. Manual Vectorize
    // Content / backfill (isAutoSync=false) covers the whole chat. The boundary is
    // the SINGLE source of truth for "what is eligible", reused by the auto-sync status
    // (see getChatAutoSyncStatus) so "fully synced" tracks committed windows, not
    // the active turn. See InternalProject/Vectfox/plans/executed/autosync-settle-lag.md.
    const commitBoundary = isAutoSync ? getCommitBoundary(messages, settings) : messages.length;
    const committedMessages = commitBoundary < messages.length ? messages.slice(0, commitBoundary) : messages;

    // Quick-exit: auto-sync fires on every turn, so it checks only the last complete window, without building the
    // others, and ends when that one is read. A window behind it still unread (one that failed, or holds a message
    // edited since) waits for the run the next committed turn starts, or for a manual run when it lies before
    // auto-sync's start marker.
    if (isAutoSync && isLastWindowExtracted(committedMessages, windowSize, step, registryKey, sourceMessageHashes, turnWindowsStart, autoSyncFloor)) {
        log.verbose(`[EventBase] Quick-exit: last committed window already extracted, nothing new`);
        return { eventsExtracted: 0, windowsProcessed: 0, windowsSkipped: 0 };
    }

    const unfinishedFingerprints = recovery
        ? new Set(record.unfinishedWindows ?? [])
        : getUnfinishedWindowFingerprints(registryKey, windowSize);
    let shouldSendUnfinishedWindows = !isAutoSync && unfinishedFingerprints.size > 0;
    // A previous grid (auto-sync or a different size) may not align with the current one.
    // Recheck the approved spans against both the live pointer and the current messages.
    const spans = recovery
        ? matchRecoveryWindows(messages.map(sourceMessageHashes), unfinishedFingerprints, slice => isWindowAlreadyExtracted(slice, registryKey))
        : chatWindowsOf({ messageCount: messages.length, windowSize, step, turnWindowsStart, boundary: commitBoundary });
    if (recovery && JSON.stringify(spans) !== JSON.stringify(recovery.windows)) {
        throw new Error('Failed windows changed. Refresh coverage.');
    }
    let windows = spans.map(({ start, end }) => ({ start, end, msgs: messages.slice(start, end + 1) }));
    // The messages after the last full window wait for the next one; the run's verdict names them.
    const lastWindowEnd = windows.length > 0 ? windows[windows.length - 1].end : -1;
    const messagesWaitingForWindow = recovery ? 0 : Math.max(0, commitBoundary - Math.max(turnWindowsStart, lastWindowEnd + 1));

    if (!recovery && shouldSendUnfinishedWindows) {
        const chatFingerprints = new Set(windows.flatMap(win => windowFingerprintsOf(win.msgs.map(sourceMessageHashes))));
        forgetUnfinishedWindowsNotInChat(registryKey, windowSize, chatFingerprints);
        // Re-read what the forget kept: when only stale fingerprints were on the record, the run can take its early
        // exit below instead of opening the progress panel for windows already read.
        const remaining = getUnfinishedWindowFingerprints(registryKey, windowSize);
        unfinishedFingerprints.clear();
        for (const fingerprint of remaining) unfinishedFingerprints.add(fingerprint);
        shouldSendUnfinishedWindows = remaining.size > 0;
        log.verbose(`[EventBase] ${getUnfinishedWindowFingerprints(registryKey, windowSize).size} unfinished window(s) on record for this collection`);
    }

    // A run from a later message starts at the window that holds it, and a run to an earlier message ends at the
    // window that holds that one. Its windows keep the chat's numbering. The record check above reads the whole chat,
    // so the unfinished windows outside the stretch stay on record.
    windows = windowsInStretch(windows, { startFromMessage, endAtMessage });

    // A manual run (Resume, Catch up, a stretch) checks every window of its stretch, as a window can be unread behind
    // windows read: one that failed in a run before the unfinished record noted failed windows, or one holding a
    // message edited since. With each window read and none on that record, the run ends before its progress panel opens.
    if (!isAutoSync && !isReadingAgain && !shouldSendUnfinishedWindows && windows.length > 0
        && windows.every(win => isWindowAlreadyExtracted(win.msgs.map(sourceMessageHashes), registryKey))) {
        log.verbose(`[EventBase] Every window of the run already extracted, nothing new`);
        return { eventsExtracted: 0, windowsProcessed: 0, windowsSkipped: 0 };
    }

    // AutoSync start-marker gate. Auto-sync reads the turns from its marker on:
    // its turn windows were built to start at the turn the marker falls in and
    // every step after it (turnWindowsStart), and this keeps the ones from that
    // turn on, the greeting's too when auto-sync was turned on with nothing after
    // it. The window record skips a window only once every message in it was read
    // (isWindowAlreadyExtracted), so without the marker a window of auto-sync's
    // size holding messages read before it was turned on, at another size,
    // would read them again.
    //
    // Marker is stamped by settings-panel.js when auto-sync is enabled. See
    // stampAutoSyncMarker in eventbase-store.js for the placement logic.
    // Only applies to auto-sync runs; manual Vectorize Content / backfill
    // intentionally ignores the marker so the user can refill historical gaps.
    //
    // ⚠️ Regression coverage: TEST 014 (fingerprint cache, same window size) +
    // TEST 015 (this marker filter, window-size-change protection) in
    // tests/Eventbase-test.spec.js, with tests/eventbase-autosync-marker.test.js
    // for the windows built from the marker, cover the two-layer auto-sync
    // safety story. Doc/technical/auto-sync.md, "Where auto-sync starts", explains the
    // contract. Any change here — guard, operator (>= vs >), or filter shape
    // — must be reviewed against those tests and the doc. The boundary `>=`
    // is load-bearing: a window starts exactly AT the turn auto-sync reads from,
    // so `>` would skip it (extraction gap).
    if (isAutoSync) {
        const readStart = autoSyncReadStart(registryKey);
        const before = windows.length;
        windows = windows.filter(w => w.start >= readStart);
        if (before !== windows.length) {
            log.verbose(`[EventBase] AutoSync marker filter: ${before} → ${windows.length} windows (marker=${getAutoSyncMarker(registryKey)}, reading from message ${readStart})`);
        }
    }

    // Each window keeps its place in this list, so a re-send pass still logs the right number.
    windows.forEach((win, index) => { win.index = index; });

    log.lifecycle(`[EventBase] Ingestion: ${messages.length} messages → ${windows.length} windows from message ${startFromMessage} (size=${windowSize}, overlap=${windowOverlap})`);

    const showProgressModal = !isAutoSync || settings.autosync_show_progress_modal === true;
    // The run's progress panel handle: the one show() returns, so a run that took the panel since keeps its Stop and
    // verdict (progress-tracker.js owner token). A run that shows no panel keeps driving the tracker as before, which
    // a protected owner ignores. progressSink lets a caller around this run (content-vectorizer's stop and verdict, a
    // read again's link steps) drive the same run through the same handle.
    let panel = progressTracker;
    if (showProgressModal) {
        panel = progressTracker.show(progressTitle, windows.length, 'Windows', { unitLabel: 'Messages', foundLabel: 'Events' }) ?? progressTracker;
    }
    if (progressSink) {
        progressSink.panel = panel;
        progressSink.onPanel?.(panel);
    }
    // The panel's Stop for a run that owns its signal (above): pressing it aborts the run's extraction calls,
    // inserts and waits. A caller that brought its own signal already wired the panel to it.
    if (ownStop) panel.setCancelHandler?.(() => ownStop.abort());

    const totalLegacyChunks = Number(progressPlan?.totalChunks) || 0;
    const legacyStrategy = progressPlan?.strategy || 'per_message';
    const legacyBatchSize = Math.max(1, Number(progressPlan?.batchSize) || 1);
    if (totalLegacyChunks > 0) {
        // Keep the CHUNKS card on legacy math (total + remaining), like standard vectorization.
        panel.updateEmbeddingProgress(0, totalLegacyChunks);
    }

    let eventsExtracted = 0;
    const insertedEventIds = [];
    let windowsProcessed = 0;
    let windowsSkipped = 0;
    let windowsTimedOut = 0;
    let windowsFailed = 0;
    let memoryKnown = 0;
    let memoryLinked = 0;
    let firstFailureDetail = null;
    let rejectionCauses = null;

    // Smart fast-forward: windows are processed in order, so already-extracted ones
    // cluster at the front. Linear-scan past them with cheap Set.has() lookups instead
    // of spinning up Promise.allSettled batches that do the same check 3-at-a-time.
    // The per-window check in _runOneExtractBatch stays as a safety net for edit-in-middle
    // cases (where an old message's hash changes and breaks the contiguity assumption).
    // A run reading a stretch again reads every window of it.
    let fastForwardSkipped = 0;
    while (!isReadingAgain && fastForwardSkipped < windows.length) {
        const win = windows[fastForwardSkipped];
        const isDone = isWindowAlreadyExtracted(win.msgs.map(sourceMessageHashes), registryKey);
        if (!isDone) break;
        fastForwardSkipped++;
    }
    // Tip-based fallback: when the window record holds nothing for a collection that
    // exists, probe Qdrant for the highest source_window_end stored and use that as a
    // fast-forward boundary. Handles the case where the local record was lost (a page
    // reload after re-importing an exported Qdrant collection without its pointer).
    //
    // The decision rule lives in shouldUseTipFallback() in eventbase-store.js — do
    // not inline the condition here.
    const useTipFallback = shouldUseTipFallback({
        skipTipFallback: skipTipFallback || isReadingAgain,
        hasCollection: !!collectionId,
        hasWindowRecord: hasReadWindows(registryKey) || getUnfinishedWindowFingerprints(registryKey, windowSize).size > 0,
    });
    if (!useTipFallback && skipTipFallback) {
        log.verbose('[EventBase] shouldUseTipFallback=false — caller explicitly opted out (skipTipFallback=true)');
    }
    if (useTipFallback) {
        try {
            const tip = await ensureVectorizationTip(registryKey, settings);
            if (typeof tip === 'number' && tip > messages.length) {
                // Read on a longer chat (messages deleted, or a summary replacing some): which windows it covers here
                // is unknown, so each window is checked against the window record instead of recorded as read.
                log.verbose(`[EventBase] Tip-based fast-forward skipped: the tip (${tip}) is past the chat's ${messages.length} messages`);
            } else if (typeof tip === 'number' && tip > 0) {
                let i = 0;
                while (i < windows.length && windows[i].end < tip) {
                    const win = windows[i];
                    const hashes = win.msgs.map(hashSourceMessage);
                    markWindowExtracted(hashes, registryKey);
                    i++;
                }
                if (i > 0) {
                    fastForwardSkipped = i;
                    log.verbose(`[EventBase] Tip-based fast-forward: skipped ${i} window(s) already in collection (tip=${tip}), starting at window ${i}`);
                }
            }
        } catch (e) {
            log.warn('[EventBase] Tip-based fast-forward probe failed, will re-extract from start:', e?.message || e);
        }
    }

    if (fastForwardSkipped > 0) {
        windowsSkipped = fastForwardSkipped;
        log.verbose(`[EventBase] Fast-forward: skipped ${fastForwardSkipped} already-extracted window(s), starting at window ${fastForwardSkipped}`);
    }

    // A window this run extracts again replaces the events it holds from earlier extractions.
    const windowReplacement = createWindowReplacement({ collectionId, settings, tipAtRunStart: getVectorizationTip(registryKey) });
    /**
     * The run ended, finished, stopped or failed: the StoryArc links off the events it removed move to the events
     * that replaced them, and EventBase's listener hears what the run stored. Returns the IDs of the events whose links
     * moved.
     */
    const endRun = async () => {
        const eventIdsWithMovedLinks = await windowReplacement.moveLinksOffReplacedEvents();
        announceRunEnded({ collectionId, eventsAdded: insertedEventIds.length, windowsProcessed });
        if (isAutoSync && settings.story_state_enabled === true && windowsProcessed > 0) {
            void import('../vecttauri/index.js')
                .then(module => module.onExtractionRun({ uuid, messages, boundary: commitBoundary, windowsProcessed, settings }))
                .catch(error => log.warn('VectTauri Story State update failed:', error));
        }
        return eventIdsWithMovedLinks;
    };
    /** A run that fails ends as one stopped does (endRun); returns the error to throw. */
    const endRunBeforeFailing = async (error) => {
        await endRun();
        return error;
    };

    // Auto-sync popup: shown once per ingestion call, and only when windows are left
    // to extract. Passing the quick-exit does not guarantee that — the start-marker
    // filter or the fast-forward can still remove every window. suppressAutoSyncPopup
    // is set by synchronizeChat when the user's message or a reply on its way started
    // it (mid-generation) — extraction still runs, only the toast is hidden.
    const windowsToExtract = windows.length - fastForwardSkipped;
    const popupAllowed = isAutoSync && windowsToExtract > 0 && !suppressAutoSyncPopup && settings.eventbase_autosync_popup !== false;
    log.verbose(`[EventBase Popup] auto-sync gate: isAutoSync=${isAutoSync}, windowsToExtract=${windowsToExtract}, suppressAutoSyncPopup=${suppressAutoSyncPopup}, eventbase_autosync_popup=${settings.eventbase_autosync_popup} → fire=${popupAllowed}`);
    if (popupAllowed) toast.info('Auto-Sync: extracting events...', 'VectFox', { timeOut: 3000 });

    // What auto-sync extracts, and whether its popup showed. popupShown=false with
    // windowsToExtract > 0 means the popup was suppressed (e.g. MESSAGE_SENT).
    if (isAutoSync) log.verbose(`[VectFox AutoSync] running — messages=${messages.length}, windowsToExtract=${windowsToExtract}, popupShown=${popupAllowed}`);

    // -----------------------------------------------------------------------
    // Pipelined extract/insert loop (see InternalProject/Vectfox/plans/executed/eventbase-extract-insert-pipeline.md).
    //
    // Today's serial barrier was: dispatch 8 extracts → await all → await insert
    // → next 8. The slow tail of the extract phase + the insert phase were
    // additive, leaving the LLM lane idle while Qdrant wrote.
    //
    // The coordinator below runs ONE extract and ONE insert concurrently, with
    // a single-slot queue between them. Steady-state cycle becomes
    // max(extract_phase, insert_phase) instead of extract+insert. Per the
    // user's reference run (10.8s extract, 5.8s insert), ~35% wall-time win.
    //
    // Three helpers, three responsibilities:
    //   _runOneExtractBatch  — the existing per-window extract logic, moved
    //                          intact into a function so the coordinator can
    //                          call it as a black box.
    //   _insertWithRetry     — wraps insertEvents with up to 3 attempts +
    //                          exponential-ish backoff. Per user spec: insert
    //                          failures after 3 retries are fatal — surface
    //                          Qdrant's error to the user and bubble.
    //   _finalizeBatch       — the existing insert + mark + tip + progress
    //                          logic, moved intact. Calls _insertWithRetry.
    //                          State-mutation order preserved (insert →
    //                          markWindowExtracted → setVectorizationTip →
    //                          progress) so "no corrupted state" invariant
    //                          holds even if the user clicks Stop mid-pipeline.
    //
    // The coordinator drives 4 state variables: nextBatchFirstIdx (cursor),
    // pendingExtract (Promise|null), pendingInsert (Promise|null),
    // queuedResult (ExtractResult|null). The single-slot queue means at most
    // ONE batch is extracted-but-not-inserted at any time — deeper queue
    // would not help (slow stage gates throughput) and only adds memory +
    // complicates abort.
    //
    // When all windows are through, the coordinator runs up to
    // WINDOW_RESEND_BACKOFF_MS.length more passes over the windows that failed.
    // -----------------------------------------------------------------------

    // A timed run holds up the story reply, so it must never spend time on retries.
    // In a background/manual run a split replaces the two full-window re-sends.
    const splitLimit = run ? 0 : Math.min(10, Math.floor(Number(settings.eventbase_timeout_split_limit) || 0));
    const splitAttempts = new WeakSet();
    let splitsUsed = 0;
    function reserveSplit(win) {
        if (splitAttempts.has(win)) return false;
        splitAttempts.add(win); // A spent budget must not fall through to full-window retries.
        if (splitsUsed >= splitLimit) return false;
        splitsUsed++;
        return true;
    }

    let extractionSettings;
    function settingsForExtraction() {
        // Only a token-planned run with actual work needs the extraction catalogue.
        extractionSettings ??= import('./extraction-model-info.js')
            .then(({ extractionModelInfo }) => extractionModelInfo(settings))
            .then(info => ({ ...settings, _extractionContext: info.context }));
        return extractionSettings;
    }

    /**
     * The stored events a window is shown (memory-aware extraction), read from the run's collection on its own backend.
     * A part that could not be read is told in one warning, and the window is shown the rest. Inside a timed run the
     * read is a step of it, which then fails, so the run's steps show it, and lets the run go on with what was read.
     * Only the run's end or the user's Stop goes on up, which the window's call would meet too.
     *
     * @param {{start: number, end: number, msgs: object[]}} win
     * @returns {Promise<object[]>}
     */
    async function readWindowNeighbors(win) {
        const where = messagesNamed(win.start, win.end);
        const read = async signal => {
            const { neighbors, problems } = await readMemoryNeighbors({
                collectionId, settings, backend: resolveBackendForCollection(registryKey).backend, messages: win.msgs, windowStart: win.start, step, signal,
            });
            if (problems.length) {
                log.warn(`[EventBase] Memory-aware extraction: ${where} is shown only the stored events that could be read (${problems.join('; ')})`);
                stepOptions.fallback = neighbors;
                if (run) throw new Error(problems.join('; '));
            }
            return neighbors;
        };
        const stepOptions = {
            kind: STEP_KINDS.databaseSearch,
            onFailure: ON_STEP_FAILURE.continueRun,
            label: `reading stored events near ${where}`,
            detail: vectorDatabaseOf(registryKey, settings),
            fallback: [],
        };
        try {
            return (run ? await run.step(stepOptions, read) : await read(abortSignal)) ?? [];
        } catch (error) {
            if (abortSignal?.aborted || error instanceof RunEndedError) throw error;
            log.warn(`[EventBase] Memory-aware extraction: no stored events read for ${where}: ${error?.message || error}`);
            return [];
        }
    }

    /**
     * Per-batch extractor — moved verbatim from the original loop. Runs N
     * windows in parallel via Promise.allSettled, builds the {events, hashes,
     * ends} packet the finalizer needs. Throws EventBaseFatalError only when
     * the underlying LLM call surfaces one (auth/config errors).
     *
     * @param {object[]} windowsSlice
     * @returns {Promise<object>} ExtractResult
     */
    async function _runOneExtractBatch(windowsSlice) {
        const batchStartedAt = performance.now();
        const batchFirstIdx = windowsSlice[0].index;
        const batchLastIdx = windowsSlice[windowsSlice.length - 1].index;
        log.verbose(`[EventBase concurrency] Dispatching batch: windows ${batchFirstIdx}-${batchLastIdx} (size=${windowsSlice.length}, CONCURRENCY=${CONCURRENCY}) at t=${batchStartedAt.toFixed(1)}ms`);

        const batchResults = await Promise.allSettled(
            windowsSlice.map(async (win) => {
                const wIdx = win.index;
                const winStartedAt = performance.now();
                log.verbose(`[EventBase concurrency] Window ${wIdx}: dispatched at +${(winStartedAt - batchStartedAt).toFixed(1)}ms`);

                if (abortSignal?.aborted) return { skipped: true };

                // The hashes the window is recorded under, and every hash a record may hold its messages under
                const sourceHashes = win.msgs.map(hashSourceMessage);
                const messageHashes = win.msgs.map(sourceMessageHashes);

                // Skip if already extracted, unless the run reads the stretch again
                const alreadyDone = !isReadingAgain && isWindowAlreadyExtracted(messageHashes, registryKey);
                if (alreadyDone) {
                    // Per-window skip log removed — the "Ingestion complete: skipped=N"
                    // summary at the end already conveys this. For a 720-message chat
                    // with windowSize=2, this used to spam ~360 lines per AI reply.
                    return { skipped: true };
                }

                // LLM extraction
                let rawEvents;
                // What the window's replies skipped as already known and linked as updates (memory-aware extraction).
                const memoryCounts = { known: 0, linked: 0 };
                // Each call of a split window is shown the same stored events: one called known twice counts once.
                const knownEventIds = new Set();
                const extractStart = performance.now();
                // When this window's read starts, before its call waits its turn. A window read again with no event
                // found replaces only the events written before this; the events it stores carry it (read_started_at).
                const readStartedAt = Date.now();
                try {
                    // The call waits its turn on the EventBase model's connection,
                    // urgent in auto-sync before a reply, which the reply waits on.
                    // The wait ends with the run or the user's Stop, outside the
                    // call's step, so the call's own limits start with the call.
                    const modelSettings = settings.eventbase_input_tokens && !settings.eventbase_context_tokens
                        ? await settingsForExtraction() : settings;
                    const memory = isMemoryAware ? { neighbors: await readWindowNeighbors(win), onOutcome: outcome => {
                        for (const neighbor of outcome.known) knownEventIds.add(neighbor.event_id);
                        memoryCounts.known = knownEventIds.size;
                    } } : null;
                    const extract = (signal, options) => extractEvents({
                        messages: win.msgs,
                        windowStart: win.start,
                        windowEnd: win.end,
                        settings: modelSettings,
                        windowIndex: wIdx,
                        storyLanguage,
                        signal,
                        ...(memory ? { memory } : {}),
                        ...options,
                    });
                    const queue = call => extractionCalls.run(call, { signal: abortSignal, isUrgent: Boolean(run) });
                    if (splitLimit > 0 && !resendPassesDone && win.msgs.length > 1) {
                        // Each half must take a separate slot. Holding a slot here would
                        // deadlock connections limited to one concurrent request.
                        rawEvents = await extract(abortSignal, { queuePart: queue, reserveSplit: () => reserveSplit(win) });
                    } else {
                        rawEvents = await queue(() => run
                            ? run.step({ ...EXTRACTION_CALL_STEP, label: `the extraction call for ${messagesNamed(win.start, win.end)}`, detail: extractionConnection }, extract)
                            : extract(abortSignal));
                    }
                    const extractMs = performance.now() - extractStart;
                    log.verbose(`[EventBase concurrency] Window ${wIdx}: LLM extract done in ${extractMs.toFixed(0)}ms (finished at +${(performance.now() - batchStartedAt).toFixed(1)}ms from batch start)`);
                } catch (err) {
                    // A window the run's end or the user's Stop cut off: expected, silent. The run's signal cancels
                    // the call itself, and so does the user's Stop, which the call now carries outside a run. A step
                    // whose own failure ended the run is told with the run's end (runAutoSyncBeforeReply).
                    if (abortSignal?.aborted) {
                        log.verbose(`[EventBase] Window ${wIdx}: ${run ? 'cut off as auto-sync before the reply ended' : 'request aborted by user'}`);
                        return { skipped: true };
                    }
                    if (err instanceof EventBaseFatalError) throw err; // propagate
                    // A per-call timeout (AbortSignal.timeout) rejects with a
                    // TimeoutError — NOT a user cancel. Silently skipping it is the
                    // #2 bug: every window times out → "0 vectors, no error". Detect
                    // it (same test as agentic-retrieval.js), log it, and mark the
                    // window timedOut so the end of the run reports it.
                    if (isExtractionTimeout(err, abortSignal)) {
                        log.warn(`[EventBase] Window ${wIdx}: extraction TIMED OUT (unfinished). Raise "Extraction timeout" (Advanced view) on the ChatHistory page, or check your model/endpoint is responding.`);
                        return { skipped: false, events: [], timedOut: true };
                    }
                    // `failed: true` keeps an errored window out of the processed
                    // tally. Counting it as processed is what let a run where EVERY
                    // window failed still finish green with "extracted 0 event(s)
                    // from N window(s)" — indistinguishable from a chat that
                    // genuinely held no events (issue #14).
                    if (err instanceof EventBaseExtractionError) {
                        log.warn(`[EventBase] Window ${wIdx}: extraction error (unfinished) — ${err.message}`);
                        return { skipped: false, events: [], failed: true, failureDetail: err.message, rejectionCauses: err.rejectionCauses ?? null, refusedUntil: Number.isFinite(err.refusedForMs) ? Date.now() + err.refusedForMs : null };
                    }
                    log.warn(`[EventBase] Window ${wIdx}: unexpected error (unfinished) — ${err.message}`);
                    return { skipped: false, events: [], failed: true, failureDetail: err.message };
                }

                // Attach chat_uuid to each event, and when the call that read its window started: the windows of a
                // batch start in the order of their messages, whatever order their replies come back in.
                const annotated = rawEvents.map(e => ({ ...e, chat_uuid: uuid, read_started_at: readStartedAt }));

                // Filter by minimum importance
                const toStore = annotated.filter(e => e.importance >= minImportanceStore);
                if (toStore.length < annotated.length) {
                    log.verbose(`[EventBase] Window ${wIdx}: dropped ${annotated.length - toStore.length} event(s) below minImportance=${minImportanceStore}`);
                }

                // Linked counts what is stored: not the events the cap or Min importance to store dropped.
                memoryCounts.linked = toStore.filter(e => e.updates).length;
                return { skipped: false, events: toStore, sourceHashes, messageHashes, windowStart: win.start, windowEnd: win.end, readStartedAt, memoryCounts };
            }),
        );

        const extractPhaseEndedAt = performance.now();
        log.verbose(`[EventBase concurrency] Batch extract phase complete: ${(extractPhaseEndedAt - batchStartedAt).toFixed(0)}ms wall (${windowsSlice.length} window(s))`);

        // Reduce per-window results into the {events, hashes, ends} packet the
        // finalizer needs to write. Same coalescing as the original loop.
        const allEvents = [];
        const hashesToMark = [];
        const endsExtracted = [];
        const windowsReadEmpty = [];
        // Every hash of each window's messages, so a window read again replaces the events stored under either kind.
        const readHashesBySpan = new Map();
        for (const r of batchResults) {
            if (r.status !== 'fulfilled' || r.value?.skipped) continue;
            const { events: winEvents, sourceHashes: winHashes, messageHashes: winMessageHashes, windowStart, windowEnd, readStartedAt } = r.value;
            if (!winHashes) continue; // extraction failed — do not mark
            readHashesBySpan.set(`${windowStart}-${windowEnd}`, winMessageHashes.flat());
            if (winEvents?.length > 0) {
                allEvents.push(...winEvents);
            } else if (isReadingAgain) {
                windowsReadEmpty.push({ source_window_start: windowStart, source_window_end: windowEnd, source_message_hashes: winHashes, created_at: readStartedAt });
            }
            hashesToMark.push(winHashes);
            if (typeof windowEnd === 'number') endsExtracted.push(windowEnd);
        }

        return {
            windowsSlice,
            batchFirstIdx,
            batchLastIdx,
            batchResults,
            allEvents,
            hashesToMark,
            endsExtracted,
            windowsReadEmpty,
            readHashesBySpan,
            batchStartedAt,
            extractPhaseEndedAt,
        };
    }

    /**
     * Wraps insertEvents with up to 3 attempts, 5 then 10 seconds apart, for
     * transient Qdrant hiccups rather than sustained outages. On exhaustion,
     * throws an EventBaseFatalError tagged "insert_failed_max_retries" so the UI
     * can show the underlying Qdrant message. A failure no retry can change
     * (isNonRetryableFailure: a wrong model or configuration, a refused key or
     * authorization, an exhausted budget, or a 400/404/422 the provider refused)
     * stops the run at once as an EventBaseFatalError whose code pauses auto-sync
     * as "invalid_model_config" does (auth reaches "invalid_api_key", budget
     * "spending_limit"). In a timed run an attempt takes no abort signal: once
     * sent it finishes past the run's end, as Similharity writes it anyway and the
     * window record is written only once it answers (D11 of
     * reply-search-steps-and-cancel.md). Under the user's Stop it carries that
     * signal, so Stop cancels the attempt in flight and its windows stay unread for
     * the next run. Either way, once the run has stopped no attempt starts, and the
     * wait before one ends at once.
     *
     * Each insert batch has one small real-request budget (INSERT_ATTEMPT_BUDGET),
     * shared with the vector API through the settings it is handed
     * (withInsertAttemptBudget): EventBase's retry rounds, the API's retries and the
     * hedge all take from it, so a failing provider costs a bounded number of
     * requests instead of stacking 3 × 4 × 4. The pool holds one budget per insert
     * batch, so a run that sends several batches does not spend another batch's
     * allowance. Rounds end once any batch's budget is spent, and the last real
     * failure is the one reported.
     */
    async function _insertWithRetry(events, batchFirstIdx) {
        const budgets = createInsertAttemptBudgetPool();
        const insertSettings = withInsertAttemptBudget(settings, budgets);
        let lastErr;
        let attemptsMade = 0;
        for (let attempt = 1; attempt <= 3; attempt++) {
            if (abortSignal?.aborted) {
                const err = new Error('Aborted before insert attempt');
                err.name = 'AbortError';
                throw err;
            }
            // The previous attempt spent the batch's budget, hedges included: no further request is sent.
            if (attempt > 1 && budgets.isExhausted) break;
            attemptsMade = attempt;
            try {
                await insertEvents(events, insertSettings, insertSignal, collectionId);
                writeEventBaseProgress(registryKey, { hasNoEventsYet: undefined, emptiedByUser: undefined });
                if (attempt > 1) log.verbose(`[EventBase] Insert recovered on attempt ${attempt}/3`);
                return; // success
            } catch (err) {
                if (err?.name === 'AbortError' || abortSignal?.aborted) throw err;
                // Hedge-fatal bypass: the hedge race ran past its first slot and every fresh-connection
                // attempt failed or hung, so another round would meet the same stalled upstream. Throw
                // up to the coordinator so the user can press Continue later when conditions improve.
                // A rate limit, or attempts that all failed fast, arrive as the provider's own error
                // and take the waits below.
                // See InternalProject/Vectfox/plans/executed/embedding-resilience-hedge-and-diagnostics.md §6.5.
                if (err?.isHedgeFatal === true) throw err;
                if (isNonRetryableFailure(err, abortSignal)) throw new EventBaseFatalError(err.message, _insertFatalCodeOf(err));
                lastErr = err;
                log.warn(`[EventBase] Insert batch starting at window ${batchFirstIdx} attempt ${attempt}/3 failed: ${err?.message || err}`);
                // The batch's shared attempt budget may be spent (hedges included): the next round would send nothing.
                if (budgets.isExhausted) break;
                if (attempt < 3) {
                    // 5s then 10s: the common failure here is Qdrant under transient
                    // load returning truncated JSON (Similharity throws "Unexpected
                    // end of JSON input"), and the server needs seconds to settle
                    // before a retry can succeed.
                    const backoffMs = attempt === 1 ? 5000 : 10000;
                    // The progress line says this is a retry, not a hang. Without it,
                    // retry attempts look identical to a stall and users press Stop
                    // unnecessarily (which gives up the retry that probably would
                    // have worked).
                    panel.updateProgress(
                        resendPassesDone > 0 ? windows.length : nextBatchFirstIdx,
                        `Insert retry ${attempt}/3 — waiting ${backoffMs/1000}s...`,
                    );
                    await waitUnlessAborted(backoffMs, abortSignal);
                }
            }
        }
        const budgetSpent = budgets.isExhausted;
        throw new EventBaseFatalError(
            budgetSpent
                ? `EventBase: insert failed after ${attemptsMade} attempt(s), an insert batch's ${budgets.limit}-request budget spent — ${lastErr?.message || lastErr}`
                : `EventBase: insert failed after 3 retries — ${lastErr?.message || lastErr}`,
            'insert_failed_max_retries',
        );
    }

    /**
     * Puts a failed window on the collection's unfinished record and, the first time it
     * fails, queues it for this run's next pass. A window already on the record when
     * the run began gets one send per run, so one that always fails (a refused
     * prompt, say) does not cost three calls on every later run.
     *
     * @param {object}  win
     * @param {boolean} wasTimedOut
     * @param {object}  tally
     * @param {number|null} [refusedUntil] - When the circuit breaker that kept the window from being sent lets calls
     *   through; null for a window that was sent
     */
    function _recordUnfinishedWindow(win, wasTimedOut, tally, refusedUntil = null) {
        markWindowUnfinished(win.msgs.map(hashSourceMessage), registryKey, windowOverlap > 0);
        if (splitAttempts.has(win)) return;
        if (!recovery && !windowFingerprintsOf(win.msgs.map(sourceMessageHashes)).some(fingerprint => unfinishedFingerprints.has(fingerprint))) {
            tally.windowsToResend.push({ win, wasTimedOut, refusedUntil });
        }
    }

    /**
     * Per-batch finalizer — calls _insertWithRetry, then marks windows
     * extracted + bumps tip + updates progress, IN THAT ORDER. The order is
     * the "no corrupted state" invariant: we never mark a window as covered
     * before its events are durable in Qdrant.
     *
     * Returns a tally the coordinator merges into the run totals. Fatal
     * insert errors bubble (Promise.race in the coordinator surfaces them).
     */
    async function _finalizeBatch(extractResult) {
        const { windowsSlice, batchFirstIdx, batchResults, allEvents, hashesToMark, endsExtracted, windowsReadEmpty, readHashesBySpan, batchStartedAt, extractPhaseEndedAt } = extractResult;

        let isStored = false;
        if (!abortSignal?.aborted && allEvents.length > 0) {
            await _insertWithRetry(allEvents, batchFirstIdx);
            insertedEventIds.push(...allEvents.map(event => event.event_id));
            isStored = true;
        }
        // Mark windows only after insert succeeded (or there was nothing to
        // insert — in which case we still mark zero-event windows so we don't
        // re-extract them next run). A batch whose events were stored finishes
        // even when Stop came during the insert, so its windows keep one version.
        if (isStored || (allEvents.length === 0 && !abortSignal?.aborted)) {
            for (const winHashes of hashesToMark) {
                markWindowExtracted(winHashes, registryKey);
            }
            for (const end of endsExtracted) {
                setVectorizationTip(registryKey, end + 1);
            }
            if (allEvents.length > 0 || windowsReadEmpty.length > 0) await windowReplacement.replaceEarlierEvents(allEvents, windowsReadEmpty, readHashesBySpan);
        }

        const batchEndedAt = performance.now();
        const insertPhaseMs = batchEndedAt - extractPhaseEndedAt;
        const extractPhaseMs = extractPhaseEndedAt - batchStartedAt;
        log.verbose(`[EventBase concurrency] Batch DONE: total=${(batchEndedAt - batchStartedAt).toFixed(0)}ms (extract=${extractPhaseMs.toFixed(0)}ms parallel, insert=${insertPhaseMs.toFixed(0)}ms — 1 batched POST with ${allEvents.length} event(s))`);

        // Tally results, watch for fatal LLM errors (extract-side fatals
        // arrive as rejected promises in batchResults). The loop runs to the end of
        // the batch even after a fatal, so every failed window reaches the record
        // before the coordinator stops the run.
        const tally = { eventsAdded: 0, windowsProcessed: 0, windowsSkipped: 0, windowsTimedOut: 0, windowsFailed: 0, memoryKnown: 0, memoryLinked: 0, failureDetail: null, rejectionCauses: null, fatalError: null, windowsToResend: [] };
        for (const [position, result] of batchResults.entries()) {
            const win = windowsSlice[position];
            if (result.status === 'rejected') {
                const err = result.reason;
                _recordUnfinishedWindow(win, false, tally);
                if (err instanceof EventBaseFatalError) {
                    tally.fatalError ??= err; // coordinator handles the fatal
                    continue;
                }
                log.warn('[EventBase] Batch window error:', err?.message || err);
                tally.windowsFailed++;
                tally.failureDetail ??= err?.message || String(err);
            } else {
                if (result.value?.skipped) {
                    tally.windowsSkipped++;
                } else if (result.value?.timedOut) {
                    // Counted separately — NOT as "processed" (it produced no events
                    // and wasn't marked extracted).
                    _recordUnfinishedWindow(win, true, tally);
                    tally.windowsTimedOut++;
                } else if (result.value?.failed) {
                    // Same reasoning as timedOut: no events, not marked extracted,
                    // so it must not inflate the processed count that the final
                    // success message reports.
                    _recordUnfinishedWindow(win, false, tally, result.value.refusedUntil ?? null);
                    tally.windowsFailed++;
                    tally.failureDetail ??= result.value.failureDetail || null;
                    tally.rejectionCauses ??= result.value.rejectionCauses ?? null;
                } else {
                    tally.windowsProcessed++;
                    tally.eventsAdded += (result.value?.events?.length || 0);
                    tally.memoryKnown += result.value?.memoryCounts?.known || 0;
                    tally.memoryLinked += result.value?.memoryCounts?.linked || 0;
                }
            }
        }

        return tally;
    }

    /**
     * Update progress display for one finalized batch. Called by the
     * coordinator after each insert resolves — matches the user's "show
     * stored, not extracted" preference (decision #2 in the design chat).
     * The `batchLastIdx + 1` value is the next window to process; passing it
     * to updateProgress keeps the progress bar advancing at the rhythm of
     * inserts, not extracts. A re-send pass works behind that point, so the
     * bar stays at the end.
     */
    function _updateProgressAfterFinalize(extractResult) {
        const advancedWindowIdx = resendPassesDone > 0 ? windows.length : extractResult.batchLastIdx + 1;
        if (totalLegacyChunks > 0) {
            // Counted from the chat's first message, as the planned chunks are: up to the last window finished.
            const coveredMessages = (windows[Math.min(advancedWindowIdx, windows.length) - 1]?.end ?? -1) + 1;
            const processedLegacyChunks = _estimateProcessedLegacyChunks({
                coveredMessages,
                totalMessages: messages.length,
                totalChunks: totalLegacyChunks,
                strategy: legacyStrategy,
                batchSize: legacyBatchSize,
            });
            panel.updateEmbeddingProgress(processedLegacyChunks, totalLegacyChunks);
        }

        panel.updateChunks(eventsExtracted);
        panel.updateProgress(
            advancedWindowIdx,
            `${eventsExtracted} event(s) found, processing windows...`,
        );
    }

    // -----------------------------------------------------------------------
    // Coordinator — single-slot pipelined loop.
    // -----------------------------------------------------------------------
    let dispatchWindows = windows; // the windows of the current pass
    let windowsToResend = [];      // failed in the current pass: { win, wasTimedOut, refusedUntil }
    let resendPassesDone = 0;
    // The passes that count toward the limit: all but those that follow a pass the circuit breaker cut short.
    let resendPassesCounted = 0;
    let windowsProcessedBeforePass = 0;
    let nextBatchFirstIdx = fastForwardSkipped;
    let pendingExtract = null;  // Promise<ExtractResult> | null
    let pendingInsert  = null;  // Promise<Tally> | null
    // A batch whose insert finished but whose run step could not return its tally (the run ended first).
    let pendingInsertTally = null;
    let queuedResult   = null;  // ExtractResult waiting for insert slot | null
    // Race-wrapper promises tagged with kind so Promise.race can tell which
    // side finished. They wrap pendingExtract / pendingInsert respectively;
    // a winner.kind === 'extract' result discharges pendingExtract, and
    // 'insert' discharges pendingInsert.
    let extractKey = null;
    let insertKey  = null;
    const foldTally = tally => {
        if (!tally) return;
        eventsExtracted  += tally.eventsAdded;
        windowsProcessed += tally.windowsProcessed;
        windowsSkipped   += tally.windowsSkipped;
        windowsTimedOut  += tally.windowsTimedOut;
        windowsFailed    += tally.windowsFailed;
        memoryKnown      += tally.memoryKnown;
        memoryLinked     += tally.memoryLinked;
        firstFailureDetail ??= tally.failureDetail;
        rejectionCauses ??= tally.rejectionCauses;
        windowsToResend.push(...tally.windowsToResend);
    };

    // What the progress panel says of a run its signal stopped.
    const stoppedText = run ? 'Auto-sync stopped before the reply' : 'Stopped by user';

    while (true) {
        if (abortSignal?.aborted) {
            // Per design: drain in-flight insert so what landed in Qdrant is
            // accompanied by its mark+tip writes; in a timed run it takes no
            // abort signal, so it finishes (D11), and under the user's Stop its
            // signal cancels it at once. Discard any in-flight extract (its
            // events were never inserted): the run's end and Stop alike cancel
            // its call. Discard queuedResult (same reason). On the next run,
            // those windows re-extract from a clean state.
            if (pendingInsert) {
                try { await pendingInsert; } catch (_) { /* swallow — we're stopping */ }
            }
            if (pendingInsertTally) { foldTally(pendingInsertTally); pendingInsertTally = null; }
            if (pendingExtract) {
                try { await pendingExtract; } catch (_) { /* swallow */ }
            }
            panel.complete(false, stoppedText);
            // The windows already replaced keep a walk through them, and the listener hears what the run stored.
            const eventIdsWithMovedLinks = await endRun();
            return { eventsExtracted, windowsProcessed, windowsSkipped, windowsTimedOut, windowsFailed, memoryKnown, memoryLinked, insertedEventIds, eventIdsWithMovedLinks };
        }

        // Decide what can start this iteration. Order is load-bearing:
        // start the insert FIRST so queuedResult clears, then start the
        // extract against the updated state. Doing extract first would let
        // queuedResult block the new extract in the same tick that the
        // insert was about to consume it — which was the bug the first
        // pipeline iteration shipped with: extract N+1 always waited a
        // full extra cycle for the in-flight insert to finish, instead of
        // running alongside it. Net effect: serial barrier reappeared and
        // wall time matched pre-pipeline.
        if (!pendingInsert && queuedResult !== null) {
            const toInsert = queuedResult;
            queuedResult = null;
            // In a run before a reply, a batch with events to store is a step of it, named by its messages.
            const firstWindow = toInsert.windowsSlice[0];
            const lastWindow = toInsert.windowsSlice[toInsert.windowsSlice.length - 1];
            const insertWork = async () => {
                const tally = await _finalizeBatch(toInsert);
                pendingInsertTally = tally;
                return tally;
            };
            pendingInsert = run && toInsert.allEvents.length > 0
                ? run.step({
                    ...INSERT_STEP,
                    label: `storing the events of ${messagesNamed(firstWindow.start, lastWindow.end)}`,
                    detail: vectorDatabaseOf(registryKey, settings),
                }, insertWork)
                : insertWork();
            insertKey = pendingInsert.then(
                t => ({ kind: 'insert', tally: t, extractResult: toInsert }),
                e => ({ kind: 'insert', error: e, extractResult: toInsert }),
            );
        }

        // Single-slot invariant — three gates on starting a new extract:
        //   (a) !pendingExtract        — no extract currently running
        //   (b) queuedResult === null  — no PRIOR extract result waiting to be
        //                                 inserted. Without this gate, when
        //                                 insert is much slower than extract,
        //                                 each new extract silently overwrites
        //                                 the previously-queued extract result
        //                                 in the race resolver (queuedResult =
        //                                 winner.result), and those events are
        //                                 lost. Symptoms: ~50% recall vs serial
        //                                 mode, no errors logged, pipeline
        //                                 dispatches batches unboundedly while
        //                                 inserts stack up.
        //   (c) !insertBarrier         — pipelined opt-out (serial mode)
        //                                 additionally blocks on in-flight
        //                                 insert, as a diagnostic fallback.
        // The first if (insert-start) above will consume queuedResult if it can.
        // So if queuedResult is still non-null here, it means insert IS in
        // flight — we MUST NOT start a new extract because there's nowhere to
        // put its result. Correct single-slot behavior: at most one extract
        // + one insert in flight + one queued result.
        const insertBarrier = disablePipeline && pendingInsert !== null;
        if (!pendingExtract && queuedResult === null && !insertBarrier && nextBatchFirstIdx < dispatchWindows.length) {
            const slice = dispatchWindows.slice(nextBatchFirstIdx, nextBatchFirstIdx + CONCURRENCY);
            nextBatchFirstIdx += slice.length;
            pendingExtract = _runOneExtractBatch(slice);
            extractKey = pendingExtract.then(
                r => ({ kind: 'extract', result: r }),
                e => ({ kind: 'extract', error: e }),
            );
        }

        // End of a pass: nothing pending, nothing queued, no more windows in it.
        if (!pendingExtract && !pendingInsert) {
            // Windows the circuit breaker refused were never sent, so they say nothing of the provider now: the next pass
            // waits until it lets calls through. Auto-sync before a reply has no time for that wait.
            const refusedUntil = run ? [] : windowsToResend.map(each => each.refusedUntil).filter(Number.isFinite);
            const hasProgressed = windowsProcessed > windowsProcessedBeforePass;
            // Each uncounted pass follows one that read a window, so the passes still end.
            const isCounted = !(refusedUntil.length && hasProgressed);
            const hasPassLeft = !isCounted || resendPassesCounted < WINDOW_RESEND_BACKOFF_MS.length;
            const isPassWithoutProgress = !hasProgressed
                && windowsToResend.length - refusedUntil.length > MAX_WINDOWS_TO_RESEND_WITHOUT_PROGRESS;
            if (windowsToResend.length === 0 || !hasPassLeft || isPassWithoutProgress) break;

            const backoffMs = Math.max(WINDOW_RESEND_BACKOFF_MS[resendPassesCounted] ?? WINDOW_RESEND_BACKOFF_MS.at(-1), ...refusedUntil.map(until => until - Date.now()));
            if (isCounted) resendPassesCounted += 1;
            const passText = isCounted ? `, pass ${resendPassesCounted}/${WINDOW_RESEND_BACKOFF_MS.length}` : '';
            log.warn(`[EventBase] Sending ${windowsToResend.length} failed window(s) again in ${Math.ceil(backoffMs / 1000)}s${passText}`);
            panel.updateProgress(windows.length, refusedUntil.length
                ? `The provider refused several calls: waiting ${Math.ceil(backoffMs / 1000)} s, then sending ${windowsToResend.length} window(s) again...`
                : `Sending ${windowsToResend.length} failed window(s) again${passText}...`);
            await waitUnlessAborted(backoffMs, abortSignal);
            if (abortSignal?.aborted) continue; // the top of the loop ends the run

            // These windows are in flight again: a tally counts them if they fail again.
            for (const { wasTimedOut } of windowsToResend) {
                if (wasTimedOut) windowsTimedOut--;
                else windowsFailed--;
            }
            firstFailureDetail = null;
            rejectionCauses = null;
            windowsProcessedBeforePass = windowsProcessed;
            dispatchWindows = windowsToResend.map(({ win }) => win);
            windowsToResend = [];
            nextBatchFirstIdx = 0;
            resendPassesDone += 1;
            continue;
        }

        // Race whichever is in flight.
        const inFlight = [];
        if (pendingExtract) inFlight.push(extractKey);
        if (pendingInsert)  inFlight.push(insertKey);

        const winner = await Promise.race(inFlight);

        if (winner.kind === 'extract') {
            pendingExtract = null;
            extractKey = null;
            if (winner.error) {
                // Extract-side fatal (auth/config). Drain any in-flight insert
                // — that data is already on the wire, we must not tear it
                // down. Then surface the fatal.
                if (pendingInsert) {
                    try { await pendingInsert; } catch (_) { /* secondary */ }
                }
                panel.complete(false, `EventBase fatal error: ${winner.error.message}`);
                throw await endRunBeforeFailing(winner.error);
            }
            queuedResult = winner.result;
        } else {
            // insert-side resolution
            pendingInsert = null;
            insertKey = null;
            if (winner.error) {
                // _insertWithRetry threw an EventBaseFatalError (a configuration
                // error at once, anything else after its retries), a hedge-fatal
                // error, or an AbortError; or its step ended with the run before
                // a reply, which told its own end. Drain in-flight extract before
                // surfacing.
                if (pendingExtract) {
                    try { await pendingExtract; } catch (_) { /* swallow */ }
                }
                if (winner.error?.name === 'AbortError' || abortSignal?.aborted) {
                    if (pendingInsertTally) { foldTally(pendingInsertTally); pendingInsertTally = null; }
                    panel.complete(false, stoppedText);
                    const eventIdsWithMovedLinks = await endRun();
                    return { eventsExtracted, windowsProcessed, windowsSkipped, windowsTimedOut, windowsFailed, memoryKnown, memoryLinked, insertedEventIds, eventIdsWithMovedLinks };
                }
                // Surface the Qdrant error to the user. EventBaseFatalError
                // is caught at the UI layer and turned into a popup.
                const errMsg = winner.error?.message || String(winner.error);
                panel.complete(false, `Stopped — ${errMsg}`);
                throw await endRunBeforeFailing(winner.error);
            }
            // Insert succeeded — fold tally and update progress.
            const tally = winner.tally;
            if (tally.fatalError) {
                // Extract-side fatal that came through batchResults rather
                // than as a rejected promise. Same handling as above.
                if (pendingExtract) {
                    try { await pendingExtract; } catch (_) { /* swallow */ }
                }
                panel.complete(false, `EventBase fatal error: ${tally.fatalError.message}`);
                throw await endRunBeforeFailing(tally.fatalError);
            }
            foldTally(tally);
            pendingInsertTally = null;
            _updateProgressAfterFinalize(winner.extractResult);
        }
    }

    // End-of-run silent-loss check. The per-batch hash uniqueness assertion in
    // eventbase-store.js insertEvents() catches intra-batch collisions; this
    // catches CROSS-batch collisions or any other loss mechanism in the layers
    // beneath us (Similharity plugin silently dropping items, payload validation
    // rejecting fields, Qdrant accepting but not persisting, etc.). Such a loss
    // shows no error anywhere — the plugin logs "Inserted N" and Qdrant returns
    // 200 — so what landed is counted at the end of every run.
    //
    // Cost: one extra HTTP round-trip per ingestion run (not per batch). For a
    // 25-minute backfill, +0.5s is irrelevant. Skipped on the Standard backend
    // since this path only exists for Qdrant collections; the Standard backend
    // has its own atomicity story.
    if (collectionId && eventsExtracted > 0 && settings?.vector_backend === 'qdrant') {
        try {
            const storedHashes = await getSavedHashes(collectionId, settings);
            const storedCount = Array.isArray(storedHashes) ? storedHashes.length : 0;
            // The tip-based marker can include events from earlier runs, so we
            // compare only DELTA: did storedCount grow by AT LEAST eventsExtracted
            // since this run started? We don't have a pre-run snapshot, so the
            // weaker check we can do is "stored >= eventsExtracted from this run
            // plus whatever was there before." If storedCount is LESS than the
            // events we believe we inserted this run alone, something dropped.
            if (storedCount < eventsExtracted) {
                log.warn(
                    `[EventBase] SILENT LOSS DETECTED: this run inserted ${eventsExtracted} events, ` +
                    `but the collection holds only ${storedCount} total points. At least ` +
                    `${eventsExtracted - storedCount} events were dropped between the workflow ` +
                    `and Qdrant. Investigate the Similharity plugin log for the time range ` +
                    `of this run.`,
                );
                panel.complete(false,
                    `Silent loss detected: ${eventsExtracted - storedCount} event(s) inserted but not stored. Check console.`,
                );
                throw Object.assign(
                    new Error(`EventBase: silent insert loss — sent ${eventsExtracted} events, only ${storedCount} stored in collection.`),
                    { code: 'insert_verification_failed', name: 'EventBaseFatalError' },
                );
            }
            log.verbose(`[EventBase] Verification: ${eventsExtracted} inserted this run, ${storedCount} total stored.`);
        } catch (verifyErr) {
            // Only re-throw our own verification failure. Network errors on the
            // verification round-trip itself shouldn't kill an otherwise-successful
            // run — they're advisory only.
            if (verifyErr?.code === 'insert_verification_failed') throw await endRunBeforeFailing(verifyErr);
            log.warn('[EventBase] Verification probe failed (advisory, not fatal):', verifyErr?.message || verifyErr);
        }
    }

    // A window still timed out after its re-sends is a real failure. Reflect it in
    // the progress modal rather than a misleading green "success" — especially when
    // timeouts swallowed the whole run (0 events). A caller with a next step gives the verdict itself.
    if (!shouldCompleteProgress) {
        log.verbose('[EventBase] The progress panel stays open for the next step of the run');
    } else if (windowsTimedOut > 0) {
        panel.complete(false,
            `EventBase: ${windowsTimedOut} window(s) timed out — ${eventsExtracted} event(s) extracted. Raise "Extraction timeout" (Advanced view) on the ChatHistory page, or check that your model or endpoint is responding.`);
    } else if (windowsFailed > 0) {
        // A window that errored stored nothing and was never marked extracted, so
        // reporting the run green told the user "this chat has no events" when the
        // truth was "every request failed" (issue #14). Name the first reason —
        // these failures are near-always the same cause repeated.
        panel.complete(false,
            `EventBase: ${windowsFailed} window(s) failed — ${eventsExtracted} event(s) extracted.`
            + (firstFailureDetail ? ` First error: ${firstFailureDetail}` : ' See the console for details.'));
    } else {
        const waitingNote = messagesWaitingForWindow > 0
            ? `; ${messagesWaitingForWindow === 1 ? '1 message waits' : `${messagesWaitingForWindow} messages wait`} for the next window`
            : '';
        const memoryNote = memoryKnown > 0 || memoryLinked > 0
            ? `; ${memoryKnown} skipped as already known, ${memoryLinked} linked as updates`
            : '';
        panel.complete(true, `EventBase: extracted ${eventsExtracted} event(s) from ${windowsProcessed} window(s)${memoryNote}${waitingNote}`);
    }

    log.lifecycle(`[EventBase] Ingestion complete: extracted=${eventsExtracted}, processed=${windowsProcessed}, skipped=${windowsSkipped}, timedOut=${windowsTimedOut}, failed=${windowsFailed}`
        + (isMemoryAware ? `, known=${memoryKnown}, linked=${memoryLinked}` : ''));

    // StoryArc links that went to events this run replaced now point at the events that replaced them, and the listener
    // hears what the run stored.
    const eventIdsWithMovedLinks = await endRun();

    // After a successful full manual/backfill ingestion of the chat, initialize Story State if none exists yet.
    const isFullManualSuccess = !isAutoSync
        && !collectionIdOverride
        && !abortSignal?.aborted
        && startFromMessage <= 1
        && endAtMessage == null
        && !isReadingAgain
        && windowsTimedOut === 0
        && windowsFailed === 0;
    if (isFullManualSuccess && settings.story_state_enabled === true) {
        void import('../vecttauri/index.js')
            .then(module => module.onFullIngestionRun({ uuid, messages, settings }))
            .catch(error => log.warn('VectTauri Story State full-ingestion rebuild failed:', error));
    }

    // New events get their StoryArc links in the background, so this run ends now. A run reading a stretch again
    // leaves them to its caller, which links them in the open (D3 of eventbase-read-range-again.md).
    if (!isReadingAgain && settings?.story_arc_mode_enabled && insertedEventIds.length > 0 && !abortSignal?.aborted) {
        const { linkNewStoryEvents } = await import('./story-arc-links.js');
        // Fire-and-forget, but never unobserved: a rejected link step is logged, not left as an unhandled rejection.
        try {
            void Promise.resolve(linkNewStoryEvents({ collectionId, newEventIds: insertedEventIds, settings })).catch(error => {
                log.warn('[EventBase] The StoryArc link step of the new events failed:', error);
            });
        } catch (error) {
            log.warn('[EventBase] The StoryArc link step of the new events could not start:', error);
        }
    }

    // Notify the UI so the AutoSync page's status can turn to Up to date.
    // Cheap signal; listeners just re-evaluate state, they don't read this payload.
    if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
        document.dispatchEvent(new CustomEvent('vectfox:eventbase-synced', {
            detail: { collectionId, eventsExtracted, windowsProcessed }
        }));
    }

    return { eventsExtracted, windowsProcessed, windowsSkipped, windowsTimedOut, windowsFailed, memoryKnown, memoryLinked, firstFailureDetail, rejectionCauses, insertedEventIds, eventIdsWithMovedLinks };
}

// ---------------------------------------------------------------------------
// Retrieval
// ---------------------------------------------------------------------------

/**
 * The collections a reply's EventBase search reads (§2.2 of vectfox-multi-collection-per-chat.md): the chat's
 * collection in use, unless it is paused, beside the collections of other chats and chat files locked here, and the
 * archives locked here, each on the backend it was made on. With none in use the chat's own events are read nowhere;
 * the reply step says so in red.
 * @param {object} settings - VectFox settings
 * @param {{chatUUID?: string|null, inUse?: object|null}} [chat] - The chat's UUID, the open chat's when left out, and
 *   its collection in use as the reply step resolved it (collectionInUse), resolved here when left out
 * @returns {{uuid: string, ownCollection: object|null, otherChatsCollections: object[], lockedLiveCollections: object[],
 *   archiveCollections: object[]}}
 */
function searchedCollectionsOf(settings, { chatUUID = null, inUse = null, onlyCollection = null } = {}) {
    const uuid = chatUUID || getChatUUID();
    // Recall Lab reads one collection per profile, alone: no other chat's collection, no archive.
    if (onlyCollection) {
        return { uuid, ownCollection: onlyCollection, otherChatsCollections: [], lockedLiveCollections: [onlyCollection], archiveCollections: [] };
    }
    const ownInUse = (inUse ?? collectionInUse(settings, { chatUUID: uuid })).collection;
    const ownCollection = ownInUse && !ownInUse.isPaused ? ownInUse : null;
    if (settings.eventbase_branch_isolation) {
        return { uuid, ownCollection, otherChatsCollections: [], lockedLiveCollections: ownCollection ? [ownCollection] : [], archiveCollections: [] };
    }
    const shared = sharedCollectionsLockedHere({ chatUUID: uuid, chatId: getCurrentChatId() });
    const otherChatsCollections = shared.otherChats.filter(collection => !collection.isPaused);
    return {
        uuid,
        ownCollection,
        otherChatsCollections,
        lockedLiveCollections: [...(ownCollection ? [ownCollection] : []), ...otherChatsCollections],
        archiveCollections: shared.archives.filter(collection => !collection.isPaused),
    };
}

/** How many of the scene's last messages the presence hints read for who is present now. */
const PRESENCE_MESSAGE_COUNT = 4;

/** An event's key in the retrieval trace: its event_id, else its vector hash, as a trimmed string. */
function _traceEventKey(event) {
    if (event?.event_id != null) return String(event.event_id).trim();
    if (event?._hash != null) return String(event._hash).trim();
    return '';
}

/** The distinct trace keys of a list of events, in order. */
function _traceEventKeys(events) {
    const keys = [];
    const seen = new Set();
    for (const event of events ?? []) {
        const key = _traceEventKey(event);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        keys.push(key);
    }
    return keys;
}

/**
 * A preview's answer: what it found laid over nothing found, with how many collections it searched.
 * @param {{lockedLiveCollections: object[], archiveCollections: object[]}} searched - From searchedCollectionsOf
 * @param {object} found - The answer's fields the search filled
 * @returns {{injectionText: string|null, eventCount: number, events: object[], failureMessage: string,
 *   resolvedEventIds?: string[], lockedCollectionsCount: number, archiveCollectionsCount: number}}
 */
function previewAnswer({ lockedLiveCollections, archiveCollections }, found) {
    return {
        injectionText: null,
        eventCount: 0,
        events: [],
        failureMessage: '',
        lockedCollectionsCount: lockedLiveCollections.length,
        archiveCollectionsCount: archiveCollections.length,
        ...found,
    };
}

/**
 * Run the EventBase retrieval pipeline and inject the result into the prompt.
 *
 * @param {object} params
 * @param {object[]} params.chat       - Full ST chat array
 * @param {string}   params.searchText - Query text (from buildSearchQuery)
 * @param {object}   params.settings   - VectFox settings
 * @param {string}  [params.chatUUID]  - Override chat UUID
 * @param {object}  [params.inUse]     - The chat's collection in use (collectionInUse), as the reply step resolved it
 * @param {object}  [params.onlyCollection] - One collection to search alone, no other locked collection nor archive
 *   (Recall Lab's profiles); its shape is collectionInUse's collection
 *   for the whole reply; resolved here without it
 * @param {import('../../shared/timed-run.js').TimedRun} params.run - The search's run: the reply step's, under its
 *   time limit (runWithinTimeLimit), or a preview's (previewEventBaseRetrieval). Every request of the search, each
 *   embedding, database read and model call, is a step of it, so none starts once it has ended. Then the reply has
 *   gone without this search, so it publishes nothing, no block and no toast of what it found; the reply step says
 *   why, and a preview answers with why
 * @param {number} [params.contextSize] - Reply context in tokens for the optional budget
 * @param {boolean} [params.dryRun] - A preview: it injects nothing and answers what it would inject
 * @param {string|null} [params.testMessage] - A preview's text, searched with and read for keywords in place of the
 *   chat's
 * @param {boolean} [params.isQuiet] - A preview for a caller that answers with what it found (searchEventBaseAsReply):
 *   none of a reply's popups show, and a failed search is left to its answer; a setup that cannot run still says so
 * @returns {Promise<void|{injectionText: string|null, eventCount: number, events: object[], failureMessage: string,
 *   lockedCollectionsCount: number, archiveCollectionsCount: number, storyArc?: object|null, retrievalTrace?: object}>} A preview's answer while
 *   its run goes on: the block, null when there is none; the events it holds, in the order the search ranked them; why
 *   a search failed, '' when none did; and how many collections it searched. Nothing once the run has ended, as its
 *   caller then says why: the reply step's runWithinTimeLimit, or previewEventBaseRetrieval
 */
export async function runEventBaseRetrieval({ chat, searchText, settings, chatUUID, dryRun = false, testMessage = null, isQuiet = false, inUse = null, onlyCollection = null, run, contextSize, onSelected }) {
    const searched = searchedCollectionsOf(settings, { chatUUID, inUse, onlyCollection });
    const { uuid, ownCollection, otherChatsCollections, lockedLiveCollections, archiveCollections } = searched;
    const queryEventbase = lockedLiveCollections.length > 0;

    log.lifecycle(`[EventBase] Live retrieval: uuid=${uuid}, lockedLiveCollections=${lockedLiveCollections.length}`);
    log.verbose(`[EventBase] Live retrieval collections: ${lockedLiveCollections.map(c => c.collectionId).join(', ') || 'none'}`);

    const previewOf = found => previewAnswer(searched, found);

    if (!queryEventbase && archiveCollections.length === 0) {
        log.verbose('[EventBase] No live collection and no archive collections — skipping Phase A');
        if (dryRun) return previewOf({});
        placePromptBlock(EVENTBASE_PROMPT_TAG, '', settings);
        return;
    }

    log.verbose(`[EventBase] Phase A: live=${queryEventbase}, archiveCollections=${archiveCollections.length}, searchText length=${searchText?.length}`);

    const isStartPopupShown = Boolean(settings.retrieval_popup_on_start) && !isQuiet;
    log.verbose(`[EventBase Popup] on-start gate: retrieval_popup_on_start=${settings.retrieval_popup_on_start}, dryRun=${dryRun}, isQuiet=${isQuiet} → fire=${isStartPopupShown}`);
    if (isStartPopupShown) {
        toast.info('Retrieving context from EventBase...', 'VectFox Retrieval');
    }

    // The user's most recent message as Text Cleaning leaves it: the focused search text, its keywords, and the
    // player's words Agent Mode's planner and StoryArc's model calls read. A preview's text stands in for it as typed.
    const lastUserMessage = [...(chat || [])]
        .reverse()
        .find(m => !m.is_system && m.is_user);
    const keywordQuery = testMessage || cleanText(String(lastUserMessage?.mes ?? '')).trim() || null;
    const effectiveSearchText = testMessage || searchText;

    if (keywordQuery) {
        log.verbose(`[EventBase] Keyword query (user last message, ${keywordQuery.length} chars)`);
        log.trace(`[EventBase] Keyword query: "${keywordQuery.slice(0, 120)}"`);
    }

    // --- Query archive event collections in parallel ---
    const topK = (settings.eventbase_retrieval_top_k || 8) * 2;
    // A reply whose search reads what the last reply's read, such as a swipe or a regenerate, reuses that search
    // (eventbase-search-reuse.js). The key holds the chat the reply step received, which on a swipe leaves out the
    // reply it redoes; a write while the search runs keeps it from being kept. A preview reads a kept search on its
    // exact key too — the same chat, search text and keywords, collections and settings — but never keeps one, so
    // what a preview finds never stands in for a reply's search.
    const sourceChat = storyMessages();
    const chatLength = sourceChat.length;
    const reuseKey = settings.eventbase_reuse_search_on_swipe !== false
        ? searchReuseKey({
            chatUUID: uuid,
            chat,
            searchText: effectiveSearchText,
            keywordQuery,
            collections: [
                ...lockedLiveCollections.map(c => [c.registryKey === ownCollection?.registryKey ? 'own' : 'other', c.registryKey]),
                ...archiveCollections.map(c => ['archive', c.registryKey]),
            ],
            settings,
        })
        : null;
    const epochAtStart = reuseEpoch();
    const reusedSearch = reuseKey ? reusableSearch(reuseKey) : null;
    let turnSearch = reusedSearch;
    if (reusedSearch) log.lifecycle('[EventBase] Reusing the last reply\'s memory search: nothing it read has changed');
    else try {
        const additionalCandidates = await searchArchiveEvents(archiveCollections, effectiveSearchText, topK, settings, run);

        if (additionalCandidates.length > 0) {
            log.verbose(`[EventBase] Queried ${archiveCollections.length} archive event collection(s) → ${additionalCandidates.length} event(s)`);
        }

        // Another chat's collection locked here: its source_window_end values belong to a different conversation and
        // cannot be compared to the current chat length, so the context-dedup step is skipped.
        const isCrossChat = otherChatsCollections.length > 0;

        // retrieveEventsForTurn decides the turn's path: StoryArc mode, Agent Mode, or the plain search.
        turnSearch = await retrieveEventsForTurn({
            searchText: effectiveSearchText,
            keywordQuery,
            // The story's length, in the message numbers the events' windows hold, for recency and "already in context".
            chatLength,
            sourceChat,
            settings,
            // Canonical routing (Doc/technical/collection_helper.md): the registry-key form
            // ("backend:id") searches each locked collection on the backend it was
            // created with, so a Standard and a Qdrant EventBase can be locked together.
            liveCollectionIds: lockedLiveCollections.map(c => c.registryKey),
            // The chat's own events need both search texts, so a failed search of them ends the run.
            ownCollectionKey: ownCollection?.registryKey ?? null,
            // StoryArc reads the collection in use alone, its events and their links (D18).
            storyArcCollectionKey: ownCollection?.registryKey ?? null,
            additionalCandidates,
            skipLiveQuery: !queryEventbase,
            skipContextDedup: isCrossChat,
            isPreview: dryRun,
            run,
        });
    } catch (error) {
        // An error while the run goes on is a fault of the search itself, for the reply step or the preview's caller.
        if (run.isCurrent()) throw error;
        // The run ended, past its time limit or by a step's failure, and its caller says why: the reply step's
        // runWithinTimeLimit, or previewEventBaseRetrieval, which answered when it ended.
        const failure = run.endReason().error;
        if (!(error instanceof RunEndedError) && error !== failure) log.warn('[EventBase] The search failed after its run ended:', error);
        log.lifecycle(`[EventBase] The search's run ended (${run.endReason().kind}), so nothing is injected or shown`);
        return;
    }
    const { events, coreFacts, debug, storyArcShape, storyArcEntityNames } = turnSearch;
    // The search recorded a provisional retrieval trace and put its token in debug (Agent
    // Mode and StoryArc spread their pre-search's debug, so it survives both). It is
    // finalized once the block this turn actually injects is known, and only while that
    // trace is still the chat's current one; the trace module checks the token.
    const traceToken = typeof debug?.traceToken === 'string' && debug.traceToken ? debug.traceToken : null;
    const traceChatKey = typeof debug?.traceChatKey === 'string' ? debug.traceChatKey : null;
    const traceEncoder = traceToken ? new TextEncoder() : null;
    /**
     * Overlay the events, complete block bytes and dropped events of this turn on the
     * search's trace. A chat that changed since the search leaves the trace alone.
     * The final budget figures are also told to the context report and logged when the
     * block kept fewer events/lines than the search handed over, or when a protected
     * minimum pushed it over its target.
     * @param {object[]} selectedEvents - Events in the final block, as the formatter returned them
     * @param {string} blockText - The complete block: framing, RAG context, XML tags and events
     * @param {{sharedBudgetFinalized?: boolean, storyArc?: boolean, budget?: object|null}} [options]
     */
    const finalizeTrace = (selectedEvents, blockText, { sharedBudgetFinalized = false, storyArc = false, budget = null } = {}) => {
        const selected = Array.isArray(selectedEvents) ? selectedEvents : [];
        const selectedSet = new Set(selected);
        const allEvents = Array.isArray(events) ? events : [];
        const droppedEvents = allEvents.filter(event => !selectedSet.has(event));
        const budgetInfo = budget && typeof budget === 'object' ? budget : null;
        noteMemoryBlockBudget('eventBase', {
            requested: allEvents.length,
            dropped: droppedEvents.length,
            ...(budgetInfo?.protectedOverBytes > 0 ? { protectedOver: true } : {}),
        });
        if (budgetInfo && (droppedEvents.length > 0 || budgetInfo.protectedOverBytes > 0)) {
            const label = storyArc ? 'StoryArc' : 'EventBase';
            const unit = storyArc ? 'line' : 'event';
            const target = Number.isFinite(budgetInfo.maxBytes)
                ? `${budgetInfo.bytes} B of ${budgetInfo.maxBytes} B target`
                : `${budgetInfo.bytes} B`;
            const over = budgetInfo.overBytes > 0
                ? `, ${budgetInfo.overBytes} B over target${budgetInfo.protectedOverBytes > 0 ? ' (protected minimum kept whole)' : ''}`
                : '';
            const dropped = budgetInfo.droppedBytes > 0
                ? `${droppedEvents.length} (${budgetInfo.droppedBytes} B)`
                : String(droppedEvents.length);
            log.domain?.('injection', 'trace', `[${label}] Memory budget kept ${selected.length}/${allEvents.length} ${unit}(s), ${target}${over}; dropped ${dropped}`);
        }
        // A test search that reused the last reply's search carries that reply's token: the trace stays the reply's.
        if ((dryRun && reusedSearch) || !traceToken || traceChatKey === null) return;
        const currentChatKey = String(getChatUUID() || getCurrentChatId() || '');
        if (currentChatKey !== traceChatKey) return;
        // A StoryArc block whose budget kept fewer lines is trimmed by the budget; one
        // that keeps every line only replaced the pre-search events (see the trace note).
        const storyArcTrimmed = storyArc && Boolean(budgetInfo) && droppedEvents.length > 0;
        finalizeRetrievalTrace(currentChatKey, traceToken, {
            injectedEventIds: _traceEventKeys(selected),
            injectedCount: selected.length,
            injectedBytes: traceEncoder.encode(typeof blockText === 'string' ? blockText : '').length,
            sharedBudgetFinalized,
            droppedEventKeys: _traceEventKeys(droppedEvents),
            droppedCount: droppedEvents.length,
            ...(storyArc
                ? { droppedStatus: storyArcTrimmed ? TRACE_STATUS.TRIMMED_BY_BUDGET : TRACE_STATUS.REPLACED_BY_STORY_ARC }
                : {}),
        });
    };
    /**
     * The finalized trace this preview's own search left for the chat, when it has one: not a reply's reused search,
     * recorded for this chat, and still the current trace. Absent when the inspector was off, the search was reused,
     * the search failed before recording a trace, or the chat changed.
     */
    const dryRunTrace = () => {
        if (!dryRun || reusedSearch || !traceToken || traceChatKey === null) return null;
        const currentChatKey = String(getChatUUID() || getCurrentChatId() || '');
        if (currentChatKey !== traceChatKey) return null;
        const trace = getLastRetrievalTrace(traceChatKey);
        if (!trace || trace.finalized !== true) return null;
        const token = trace.token;
        return typeof token === 'string' && token !== traceToken ? null : trace;
    };
    /** A dry-run answer, with its retrieval trace when the search left one (a reply's answer carries none). */
    const dryRunAnswer = found => {
        const trace = dryRunTrace();
        return previewOf(trace ? { ...found, retrievalTrace: trace } : found);
    };

    log.trace('[EventBase] Retrieval debug:', debug);
    // A search that failed on its setup, such as a deleted embedding profile, fails every turn until the user fixes it,
    // so it is said even past the run's end.
    if (debug?.setupFailureMessage) notifyInvalidModel(debug.setupFailureMessage);

    // Nothing below awaits, so this one check keeps a search that settled after its run ended from publishing: no
    // block, and no toast of what it found, for a reply that went without it, or a preview that answered when its run
    // ended.
    if (!run.isCurrent()) {
        log.lifecycle(`[EventBase] The search settled after its run ended with ${events?.length ?? 0} event(s): the reply went without them, so nothing is injected or shown`);
        return;
    }
    const hasFailedSearch = Boolean(debug?.setupFailureMessage) || debug?.failedSearchCount > 0;
    const failureMessage = hasFailedSearch ? (debug?.setupFailureMessage || debug?.searchFailureMessage || 'a memory search failed') : '';
    if (!isQuiet && !debug?.setupFailureMessage && debug?.failedSearchCount > 0) notifyMemoryNotInjected(debug.searchFailureMessage, Boolean(events?.length));
    if (reuseKey && !dryRun && !reusedSearch && !hasFailedSearch) keepSearch(reuseKey, turnSearch, epochAtStart);

    if (!events?.length) {
        log.lifecycle('[EventBase] No events to inject');
        const isResultPopupShown = Boolean(settings.retrieval_popup_on_result) && !isQuiet;
        log.verbose(`[EventBase Popup] no-events branch gate: retrieval_popup_on_result=${settings.retrieval_popup_on_result}, isQuiet=${isQuiet} → fire=${isResultPopupShown}`);
        if (isResultPopupShown) {
            const rawCount = debug?.rawCount ?? 0;
            // After a failed search, whose toast above says no memory was injected, "no events matched" would read as a
            // search that worked.
            if (rawCount > 0) toast.info(`EventBase: ${rawCount} event(s) already in context`, 'VectFox Retrieval');
            else if (!hasFailedSearch) toast.info('EventBase: no events matched', 'VectFox Retrieval');
        }
        finalizeTrace([], '');
        if (dryRun) return dryRunAnswer({ failureMessage });
        placePromptBlock(EVENTBASE_PROMPT_TAG, '', settings);
        return;
    }

    const merges = ownCollection ? readEntityMerges([ownCollection.registryKey]) : {};
    let scene;
    if (settings.eventbase_presence_hints !== false && ownCollection) {
        // Walk only the end of long chats. A speaker may never say their own name.
        const recent = [];
        for (let i = (chat?.length ?? 0) - 1; i >= 0 && recent.length < PRESENCE_MESSAGE_COUNT; i--) {
            if (!chat[i].is_system) recent.unshift(chat[i]);
        }
        scene = {
            speakerNames: recent.filter(message => !message.is_user).map(message => message.name),
            recentTexts: [
                ...recent.map(message => cleanText(substituteParams(String(message.mes ?? '')))),
                ...(testMessage ? [testMessage] : []),
            ],
            personaNames: accountPersonaNames(),
            merges,
        };
    }
    const memoryInput = {
        events, storyArcShape, storyArcEntityNames, ownCollection, settings, scene, sourceChat, coreFacts, merges,
        topSimilarity: settings._sceneBudget ? Math.max(...events.map(eventSimilarityOf)) : null,
        contextSize: contextSize ?? (settings.eventbase_adaptive_budget === true ? getContext()?.maxContext : undefined),
    };
    const injectionResult = formatRetrievedMemories(memoryInput);
    let injectionText = injectionResult.text;
    const injectedCount = injectionResult.includedCount;
    if (!injectionText) {
        log.verbose('[EventBase] Injection text empty after formatting');
        finalizeTrace(Array.isArray(injectionResult.selectedEvents) ? injectionResult.selectedEvents : [], '', { storyArc: Boolean(storyArcShape) });
        if (dryRun) return dryRunAnswer({ failureMessage });
        placePromptBlock(EVENTBASE_PROMPT_TAG, '', settings);
        return;
    }

    // A preview injects nothing, and its tester shows what it found.
    const isInjectedToastShown = Boolean(settings.retrieval_popup_on_result) && !dryRun;
    log.verbose(`[EventBase Popup] success gate: retrieval_popup_on_result=${settings.retrieval_popup_on_result}, dryRun=${dryRun}, injectedCount=${injectedCount} → fire=${isInjectedToastShown}`);
    const finalizeBudget = settings.eventbase_shared_budget === true && !dryRun;
    if (isInjectedToastShown && !finalizeBudget) {
        toast.success(`EventBase: ${injectedCount} event(s) injected`, 'VectFox Retrieval');
    }

    // Past-story framing goes first, above the wrapper; the RAG page's context prompt goes before the
    // events, and its XML tag wraps them. Reaching here means the block is non-empty, so the framing
    // never stands alone. finalize() rebuilds from this prefix, so it is framed and byte-counted there too.
    const globalContext = settings.rag_context ? substituteParams(settings.rag_context) : '';
    const xmlTag = settings.rag_xml_tag || '';
    const prefix = MEMORY_FRAMING + '\n\n' + (xmlTag ? `<${xmlTag}>\n` : '') + (globalContext ? globalContext + '\n\n' : '');
    const suffix = xmlTag ? `\n</${xmlTag}>` : '';
    injectionText = prefix + injectionText + suffix;

    // Dry-run: return text without touching the extension prompt slot
    if (dryRun) {
        finalizeTrace(injectionResult.selectedEvents, injectionText, { storyArc: Boolean(storyArcShape), budget: injectionResult.budget });
        return dryRunAnswer({ injectionText, eventCount: injectedCount, events: injectionResult.selectedEvents, resolvedEventIds: injectionResult.resolvedEventIds ?? [], failureMessage, storyArc: debug?.storyArc ?? null });
    }

    // A new block replaces an older EventBase injection in the same slot.
    placePromptBlock(EVENTBASE_PROMPT_TAG, injectionText, settings);
    if (!finalizeBudget) finalizeTrace(injectionResult.selectedEvents, injectionText, { storyArc: Boolean(storyArcShape), budget: injectionResult.budget });

    if (finalizeBudget) {
        const slot = extension_prompts[EVENTBASE_PROMPT_TAG];
        return { finalize(prepared, loreBytes = 0) {
            // A newer reply or a chat switch may have taken over while lore was being prepared.
            if (!slot || extension_prompts[EVENTBASE_PROMPT_TAG] !== slot || slot.value !== injectionText || getChatUUID() !== uuid) return;
            const encoder = new TextEncoder();
            const other = [CORE_FACTS_PROMPT_TAG, STORY_STATE_PROMPT_TAG, SUMMARIZER_PROMPT_TAG, EXACT_QUOTES_PROMPT_TAG];
            const usedBytes = loreBytes + encoder.encode(prefix + suffix).length +
                other.reduce((sum, tag) => sum + encoder.encode(extension_prompts[tag]?.value || '').length, 0);
            const result = formatRetrievedMemories({ ...memoryInput, shared: { ...prepared, usedBytes } });
            const finalText = result.text ? prefix + result.text + suffix : '';
            if (finalText !== injectionText) placePromptBlock(EVENTBASE_PROMPT_TAG, finalText, settings);
            finalizeTrace(result.selectedEvents, finalText, { sharedBudgetFinalized: true, storyArc: Boolean(storyArcShape), budget: result.budget });
            onSelected?.(result.selectedEvents);
            if (isInjectedToastShown) toast.success(`EventBase: ${result.includedCount} event(s) injected`, 'VectFox Retrieval');
            log.domain('injection', 'trace', `[EventBase] Shared budget: ${usedBytes} bytes reserved, ${result.includedCount}/${events.length} retrieved events included`);
        } };
    }

    onSelected?.(injectionResult.selectedEvents);
    if (log.domainEnabled('injection')) {
        log.domain('injection', 'trace', `[EventBase] Injected ${injectedCount} event(s) (requested ${events.length}), text length: ${injectionText.length}`);
        log.domain('injection', 'trace', `[EventBase] Placed tag="${EVENTBASE_PROMPT_TAG}" position=${settings.position} depth=${settings.depth} role=${settings.injection_role ?? 0}`);
        // Verify the slot is actually populated
        const slotContent = extension_prompts[EVENTBASE_PROMPT_TAG];
        log.domain('injection', 'trace', `[EventBase] Slot verification — key exists: ${EVENTBASE_PROMPT_TAG in extension_prompts}, value type: ${typeof slotContent?.value}, length: ${slotContent?.value?.length ?? slotContent?.length ?? '?'}`);
        log.domain('injection', 'trace', '[EventBase] extension_prompts keys:', Object.keys(extension_prompts));
        log.domain('injection', 'trace', '[EventBase] Injection preview:', injectionText.slice(0, 300));
    }

}

/**
 * A preview of the EventBase search a reply runs (runEventBaseRetrieval with dryRun), in a run of its own with a reply
 * search's time limit (resolveEventBaseRetrievalTimeoutMs; D7 of reply-search-steps-and-cancel.md), so a stalled
 * request cannot hold a Quick Reply's script. The Query Tester and the searches outside a reply
 * (searchEventBaseAsReply) run it. When the run ends before the search settles, at its limit or by a step's failure,
 * the preview answers then, whatever the search still awaits (settleWithinRun): nothing found, and why
 * (describeRunEnd). The run's end cancels the requests still running; a step that failed on its setup gets the sticky
 * popup, as on a reply, and the console line gives every step's time.
 * @param {object} params - runEventBaseRetrieval's, without dryRun and run, plus `signal`: a caller's AbortSignal that
 *   ends this preview's run (cancelling its requests) and answers with nothing found, for an agent tool whose host
 *   cancelled the call
 * @returns {Promise<{injectionText: string|null, eventCount: number, events: object[], failureMessage: string,
 *   lockedCollectionsCount: number, archiveCollectionsCount: number, storyArc?: object|null, retrievalTrace?: object}>}
 */
export async function previewEventBaseRetrieval(params) {
    const signal = params.signal ?? null;
    const searched = searchedCollectionsOf(params.settings, params);
    if (signal?.aborted) return previewAnswer(searched, {});
    const run = startTimedRun({ name: EVENTBASE_SEARCH_RUN_NAME, timeLimitMs: resolveEventBaseRetrievalTimeoutMs(params.settings) });
    signal?.addEventListener('abort', run.end, { once: true });
    try {
        return await settleWithinRun(run, runEventBaseRetrieval({ ...params, dryRun: true, run }), 'EventBase');
    } catch (error) {
        if (signal?.aborted) {
            log.verbose(`VectFox EventBase: ${EVENTBASE_SEARCH_RUN_NAME} stopped by its caller: ${describeRunSteps(run)}`);
            return previewAnswer(searched, {});
        }
        // A fault of the search itself, while its run went on, is its caller's.
        if (!run.endReason()) throw error;
        const failureMessage = describeRunEnd(run);
        log.warn(`VectFox EventBase: ${failureMessage} The search outside a reply answers with nothing found. Steps: ${describeRunSteps(run)}.`);
        const failure = run.endReason().error;
        if (isInvalidModelConfigError(failure)) notifyInvalidModel(failure.message);
        return previewAnswer(searched, { failureMessage });
    } finally {
        signal?.removeEventListener('abort', run.end);
        run.end();
    }
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

/**
 * Estimate how many legacy chunks are effectively processed based on covered messages.
 * This keeps EventBase progress aligned with the Vectorize Content chunk semantics.
 *
 * @param {object} params
 * @param {number} params.coveredMessages
 * @param {number} params.totalMessages
 * @param {number} params.totalChunks
 * @param {string} params.strategy
 * @param {number} params.batchSize
 * @returns {number}
 */
function _estimateProcessedLegacyChunks({ coveredMessages, totalMessages, totalChunks, strategy, batchSize }) {
    if (totalChunks <= 0 || totalMessages <= 0) return 0;

    const covered = Math.max(0, Math.min(totalMessages, coveredMessages));
    let processed = 0;

    switch (strategy) {
        case 'per_message':
            processed = covered;
            break;
        case 'conversation_turns':
            processed = Math.ceil(covered / 2);
            break;
        case 'message_batch':
            processed = Math.ceil(covered / Math.max(1, batchSize));
            break;
        default: {
            // Fallback to proportional estimate for size-based strategies.
            const ratio = covered / totalMessages;
            processed = Math.round(totalChunks * ratio);
            break;
        }
    }

    return Math.max(0, Math.min(totalChunks, processed));
}

/**
 * The first message auto-sync reads after "Keep up from here": the start marker stamped with autoSyncFromHere, when it
 * sits on auto-sync's grid (autoSyncFirstWindowStart). Messages before it were skipped on purpose: they count as read,
 * and windows before it are not "behind". 0 without such a floor (or with a marker not on the grid).
 * @param {object} progress - The collection's pointer (readEventBaseProgress)
 * @param {number} step - Auto-sync's window step
 * @param {number} firstWindowStart - autoSyncFirstWindowStart(registryKey, step)
 * @returns {number}
 */
function autoSyncFloorOf(progress, step, turnWindowsStart) {
    const marker = progress?.autoSyncStartMarker;
    if (progress?.autoSyncFromHere !== true || typeof marker !== 'number' || marker <= 0) return 0;
    // autoSyncReadStart: an even marker (on a reply) moves back one to its user message; the greeting alone has none.
    const readStart = marker <= FIRST_TURN_START ? 0 : (marker % 2 === 0 ? marker - 1 : marker);
    if (readStart <= 0) return 0;
    return (readStart - turnWindowsStart) % step === 0 ? readStart : 0;
}

/** Each message's primary hash (hashSourceMessage) by its place in the numbered chat, to place unfinished windows. */
function messagePositionsOf(numberedMessages) {
    const positions = new Map();
    numberedMessages.forEach((message, position) => positions.set(String(hashSourceMessage(message)), position));
    return positions;
}

/**
 * Whether a failed window holds any message at or after the auto-sync floor. A hash the numbered chat does not hold
 * gives no place, so the window counts: a stale failure is not hidden by the floor.
 */
function unfinishedAfterFloor(fingerprint, floor, positions) {
    return fingerprint.replace(/^(?:v2|ov):/u, '').split(',').some(hash => {
        const position = positions.get(hash);
        return position === undefined || position >= floor;
    });
}

// A failed overlapping transition can be invisible to the message count even
// when the active auto-sync grid uses smaller windows than the manual read.
// With an auto-sync floor (Keep up from here), failures before it are skipped backlog and do not count.
function unfinishedCountForStatus(key, size, floor = 0, positions = null) {
    const pending = readEventBaseProgress(key)?.unfinishedWindows ?? [];
    if (!floor || !positions) {
        const current = getUnfinishedWindowFingerprints(key, size).size;
        return current + pending.filter(item => item.startsWith('ov:') && item.split(',').length !== size).length;
    }
    const current = new Set(pending
        .filter(item => item.split(',').length === size && unfinishedAfterFloor(item, floor, positions))
        .map(item => item.replace(/^(?:v2|ov):/u, '').split(',').sort().join(','))).size;
    return current + pending.filter(item => item.startsWith('ov:') && item.split(',').length !== size
        && unfinishedAfterFloor(item, floor, positions)).length;
}

/**
 * Returns true if every complete window in the active range has already been
 * extracted into the collection and no window is on its unfinished record. Uses the same
 * hash + window parameters as the main ingestion loop so the result is authoritative.
 *
 * Returns false when there are no messages (nothing extractable yet).
 *
 * @param {object[]} messages  - Filtered chat messages (non-empty)
 * @param {object}   settings  - VectFox settings
 * @param {string}   registryKey - The registry key ("backend:id") of the chat's collection
 * @param {number}   [windowSizeOverride]
 * @param {number}   [windowOverlapOverride]
 * @param {number}   [turnWindowsStart] - The message the first turn window starts at: auto-sync's from its start
 *   marker (autoSyncTurnWindowsStart), as its runs build them
 * @returns {boolean}
 */
export function isChatFullyVectorized(messages, settings, registryKey, windowSizeOverride = undefined, windowOverlapOverride = undefined, turnWindowsStart = undefined) {
    const { windowSize, step } = windowParamsOf(settings, windowSizeOverride, windowOverlapOverride);
    const start = turnWindowsStart ?? FIRST_TURN_START;
    const numbered = distinguishRepeats(messages);
    const progress = readEventBaseProgress(registryKey);
    const floor = autoSyncFloorOf(progress, step, start);
    if (unfinishedCountForStatus(registryKey, windowSize, floor, floor > 0 ? messagePositionsOf(numbered) : null)) return false;
    // Keep up from here skips the windows before its floor, so the last window may sit before it and still count as read.
    const isLastExtracted = floor > 0
        ? isLastWindowExtracted(numbered, windowSize, step, registryKey, sourceMessageHashes, start, floor)
        : isLastWindowExtracted(numbered, windowSize, step, registryKey, sourceMessageHashes, start);
    if (!isLastExtracted) return false;
    // The tip can advance past an edit or a range that was never read. Check the
    // prefix too, including messages before a shifted grid. Ignore the incomplete tail.
    const lastWindow = lastChatWindowOf({ messageCount: messages.length, windowSize, step, turnWindowsStart: start });
    const lastStart = lastWindow?.start ?? 0;
    for (let pos = floor; pos < lastStart; pos += windowSize) {
        const part = numbered.slice(pos, Math.min(pos + windowSize, lastStart));
        if (part.length && !isWindowAlreadyExtracted(part.map(sourceMessageHashes), registryKey)) return false;
    }
    return true;
}

/**
 * Evaluate chat auto-sync state for the current chat. Used by the AutoSync page's
 * switch and status, and by the switch's enable flow.
 *
 * Reads the registry and the collection's pointer, in its record. Its backend calls are 2: the listing of the
 * collection's events, once a page load (loadEventWindows), and the vectorization-tip probe (ensureVectorizationTip),
 * when the tip is not cached yet or is far behind the chat. Passive refreshes while VectFox is off pass
 * `shouldProbeBackend: false`: neither runs, and the status reads the record, the windows this page load listed
 * already, and the cached tip.
 * The collection is the chat's collection in use, through the one route every reader and writer asks (collectionInUse).
 *
 * Returns one of:
 *   { state: 'no-chat' }                                              — no chat is open
 *   { state: 'no-collection' }                                        — chat has no eventbase collection yet
 *   { state: 'none-locked', collections, noneInUseText }              — chat has collections of its own on this backend
 *                                                                       and none in use (collectionInUse), so nothing reads
 *                                                                       or writes its events; noneInUseText says why
 *   { state: 'vectorization-ahead', collectionId, registryKey,
 *     chatMessageCount, commitBoundary, unfinishedWindowCount,
 *     markerValue?, vectorizationTip }                                  — collection exists, but its tip is past the
 *                                                                       chat's end: messages were deleted, a summary
 *                                                                       replaced some, or the events came from a longer
 *                                                                       copy of the chat. Auto-sync goes on with new
 *                                                                       messages; ghosting takes out only messages
 *                                                                       EventBase has read, as on every turn
 *   { state: 'partial',          collectionId, registryKey,
 *     chatMessageCount, commitBoundary, unfinishedWindowCount,
 *     markerValue?, vectorizationTip? }                                — collection exists, last window not extracted or
 *                                                                       windows on the unfinished record; counts let the
 *                                                                       UI show the backfill gap
 *   { state: 'fully-vectorized', collectionId, registryKey,
 *     chatMessageCount, commitBoundary, unfinishedWindowCount: 0,
 *     markerValue?, vectorizationTip? }                                — collection exists, last window already extracted
 *                                                                       and none on the unfinished record
 *
 * Each of the last three also carries the collection's name (collectionName) and whether auto-sync is on for it
 * (isAutoSyncOn), as the AutoSync page shows them, and how many of the chat's messages EventBase has read
 * (readMessageCount), as that page counts them: the tip, else the messages before the first one auto-sync reads
 * (autoSyncReadStart) while no tip is known, null with neither. /vf-status reads the same.
 *
 * @param {object} settings - extension_settings.vecttauri
 * @param {object} [options]
 * @param {boolean} [options.shouldProbeBackend=true] - false: call no backend, neither the events' listing nor the tip's probe
 * @returns {Promise<object>}
 */
export async function getChatAutoSyncStatus(settings, { shouldProbeBackend = true } = {}) {
    const chatId = getCurrentChatId();
    if (!chatId) return { state: 'no-chat' };

    const uuid = getChatUUID();
    if (!uuid) return { state: 'no-chat' };

    const inUse = collectionInUse(settings, { chatUUID: uuid, chatId });
    const match = inUse.collection;
    if (!match) {
        if (!inUse.collections.length) return { state: 'no-collection' };
        const noneInUseText = noCollectionInUseText(inUse, 'EventBase reads and writes nothing here', { isWhereToChooseSaid: false });
        return { state: 'none-locked', collections: inUse.collections, noneInUseText };
    }

    const initialMessages = storyMessages();

    // The auto-sync marker (the collection's message-index threshold): the count the page shows while no tip is known.
    const markerValue = getAutoSyncMarker(match.registryKey);

    // Evaluate auto-sync "fully vectorized" against the AUTO-SYNC window (turns*2,
    // overlap 0), not the one-off Vectorize Content window — otherwise the status
    // would read "partial" forever whenever the two window sizes differ.
    //
    // Settle/commit lag: evaluate against the COMMITTED slice (chat minus the
    // active, still-swipeable last turn), matching what runEventBaseIngestion
    // actually extracts. Without this, the deliberately-unextracted active turn
    // would pin the status on "partial" forever. After a manual full vectorize the
    // committed slice's last window is also extracted, so the status still reads up to date —
    // both modes stay consistent. See InternalProject/Vectfox/plans/executed/autosync-settle-lag.md.
    const autoSyncWindowSize = getAutoSyncWindowSize(settings);
    // The windows the collection's events show count as read; unread, the status reads the record alone. While
    // probing is off nothing is listed, so the windows an earlier listing of this page load kept count, and no others.
    if (shouldProbeBackend) await loadEventWindows(match.registryKey, settings);
    // Cache-first read; one-time probe on cold cache populates from Qdrant, and a
    // far-behind tip gets one check per page load. After first session-warmup, the
    // ingestion loop keeps this up-to-date via setVectorizationTip after each window.
    // See eventbase-store.js for the cache lifecycle docs. Without the probe, a cold
    // cache reports no tip.
    const vectorizationTip = shouldProbeBackend
        ? await ensureVectorizationTip(match.registryKey, settings, { commitBoundary: getCommitBoundary(initialMessages, settings), windowSize: autoSyncWindowSize })
        : getVectorizationTip(match.registryKey);

    // A swipe or an edit can finish during a backend probe. Measure both the
    // status and the counter against the same fresh story, after the last await.
    if (getCurrentChatId() !== chatId || getChatUUID() !== uuid) return { state: 'no-chat' };
    const messages = distinguishRepeats(shouldProbeBackend ? storyMessages() : initialMessages);
    const chatMessageCount = messages.length;
    const commitBoundary = getCommitBoundary(messages, settings);
    const committedMessages = commitBoundary < chatMessageCount ? messages.slice(0, commitBoundary) : messages;
    const turnWindowsStart = autoSyncTurnWindowsStart(match.registryKey, autoSyncWindowSize);
    const floor = autoSyncFloorOf(readEventBaseProgress(match.registryKey), autoSyncWindowSize, turnWindowsStart);
    const fullyVectorized = isChatFullyVectorized(committedMessages, settings, match.registryKey, autoSyncWindowSize, 0, turnWindowsStart);

    // A tip past the chat's end was read on a longer chat: messages were deleted, a summary replaced some, or the
    // events came from a longer copy of this chat. The page says so, as it cannot count what is read here.
    const isTipPastChatEnd = typeof vectorizationTip === 'number' && vectorizationTip > chatMessageCount;
    // After Keep up from here, the messages before the floor were skipped on purpose: they count as read, as the AutoSync
    // page, /vf-status and Sync chat count what is still behind. The held-back latest turn and anything unread from the
    // floor on still do not.
    const isCountingFromFloor = floor > 0 && !isTipPastChatEnd;
    const countedMessages = isCountingFromFloor ? messages.slice(floor) : messages;
    const measuredCount = isCountingFromFloor || hasReadWindows(match.registryKey)
        ? chatMessageCount - countUnreadMessages(countedMessages.map(sourceMessageHashes), match.registryKey)
        : null;
    let state = fullyVectorized ? 'fully-vectorized' : 'partial';
    if (isTipPastChatEnd) state = 'vectorization-ahead';

    return {
        state,
        collectionId: match.collectionId,
        registryKey: match.registryKey,
        collectionName: match.name,
        isAutoSyncOn: match.isAutoSyncOn,
        chatMessageCount,
        commitBoundary,
        unfinishedWindowCount: unfinishedCountForStatus(match.registryKey, autoSyncWindowSize, floor, floor > 0 ? messagePositionsOf(messages) : null),
        markerValue: typeof markerValue === 'number' ? markerValue : undefined,
        vectorizationTip: typeof vectorizationTip === 'number' ? vectorizationTip : undefined,
        readMessageCount: measuredCount ?? (typeof vectorizationTip === 'number' ? vectorizationTip : (typeof markerValue === 'number' ? autoSyncReadStart(match.registryKey) : null)),
    };
}
