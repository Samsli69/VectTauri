/**
 * Running EventBase over the open chat: auto-sync, one run at a time (runAutoSync), which src/index.js runs after chat
 * events and the reply step before a reply's prompt is built (runAutoSyncBeforeReply), and the Vectorize Content
 * dialog's runs (runEventBaseOnOpenChat).
 */
import { getCurrentChatId } from '../../sillytavern/chat.js';
import { is_send_press } from '../../sillytavern/generation.js';
import { log } from '../../sillytavern/log.js';
import { storyMessages } from '../../shared/chat-messages.js';
import { getChatUUID } from '../../shared/collection-ids.js';
import { isVectFoxEnabled } from '../../shared/feature-gate.js';
import { isInvalidModelConfigError, notifyInvalidModel } from '../../shared/model-config-notifier.js';
import { isAuthFailure, isBudgetFailure } from '../../shared/non-retryable-error.js';
import { progressTracker } from '../../shared/progress-tracker.js';
import { describeRunEnd, describeRunSteps, settleWithinRun, startTimedRun } from '../../shared/timed-run.js';
import { isBackendAvailable, probeBackendHealth } from '../vector-backend/index.js';
import { branchParentChatId, collectionInUse, showNoCollectionInUse } from './eventbase-chat-collections.js';
import { findEventBaseCollectionsForChat, pauseCollectionAutoSync, removeEventsOfDeletedMessages } from './eventbase-store.js';
import { checkCoverageTarget } from './extraction-coverage.js';
import { startNewChatAutoSync } from './new-chat-auto-sync.js';
import { isNewChatForAutoSync } from './new-chat-auto-sync-core.js';
import {
    EVENT_WINDOWS_UNREAD, SLOW_EXTRACTION_ADVICE, countUnfinishedWindows, getAutoSyncWindowSize, notifyUnfinishedWindows,
    runEventBaseIngestion,
} from './eventbase-workflow.js';
import { toast } from '../../shared/toast.js';

/** Chats already told that auto-sync left windows undone, so a failing provider does not toast on every turn. */
const chatsWarnedOfUnfinishedWindows = new Set();

/**
 * Chats already told that auto-sync stopped before a reply, until a run before a reply finishes in time, so an
 * extraction model always slower than the Retrieval timeout says it once.
 */
const chatsToldOfStopBeforeReply = new Set();

/** What starts the auto-sync a reply runs before its prompt is built (runAutoSyncBeforeReply). */
const BEFORE_REPLY_TRIGGER = 'BEFORE_REPLY';

/** The timed run of auto-sync before a reply, as its messages name it (describeRunEnd). */
const AUTO_SYNC_RUN_NAME = 'Auto-sync';

/** What starts an auto-sync that shows no popup: the user's own message and a reply on its way, so never mid-generation. */
const TRIGGERS_WITHOUT_POPUP = new Set(['MESSAGE_SENT', BEFORE_REPLY_TRIGGER]);

// Capture eligibility at send time. An incoming reply can arrive before the debounce ends.
const RETRY_DELAYS = [5000, 15000, 45000, 120000];
const RETRY_TRIGGER = 'NEW_CHAT_RETRY';
const MODEL_PAUSED = 'Auto-sync paused after a model configuration error. Check EventBase output tokens and provider settings.';
const KEY_PAUSED = 'Auto-sync paused after the provider refused the API key or authorization. Check the EventBase API key or connection profile.';
const BUDGET_PAUSED = 'Auto-sync paused after the model spending limit was reached. Raise the limit, or turn auto-sync back on.';
let pendingStart = null;
let createdId = null;
let startupStatus = null;

/**
 * Whether a failed auto-sync run pauses the collection as a wrong model does: the model, the key or the spending
 * budget must change before a later turn could get through.
 * @param {unknown} error
 * @returns {boolean}
 */
function isPausableFailure(error) {
    return isInvalidModelConfigError(error) || isAuthFailure(error) || isBudgetFailure(error);
}

/**
 * Turn auto-sync off for the collection that failed, say why on the new-chat status line and show the sticky notice,
 * as a model-configuration error does.
 * @param {Error} error
 * @param {{chatId: string|null, uuid: string|null, registryKey: string}} where
 */
function pauseForFailure(error, { chatId, uuid, registryKey }) {
    notifyInvalidModel(error.message);
    pauseCollectionAutoSync(registryKey);
    const status = isBudgetFailure(error) ? BUDGET_PAUSED : isAuthFailure(error) ? KEY_PAUSED : MODEL_PAUSED;
    statusFor(chatId, uuid, status, registryKey);
}

export function resetNewChatStart() {
    clearTimeout(pendingStart?.timer);
    pendingStart = null;
    startupStatus = null;
}

export function noteChatCreated(id) {
    createdId = typeof id === 'string' && id ? id.replace(/\.jsonl$/i, '') : null;
}

function statusFor(chatId, uuid, text, registryKey = null) {
    if (getCurrentChatId() !== chatId || getChatUUID() !== uuid) return;
    startupStatus = { chatId, uuid, text, registryKey };
    if (globalThis.document?.dispatchEvent) document.dispatchEvent(new CustomEvent('vectfox:autosync-status'));
}

export function newChatStartStatus(registryKey = null) {
    if (!startupStatus || startupStatus.registryKey !== registryKey) return null;
    return startupStatus.chatId === getCurrentChatId() && startupStatus.uuid === getChatUUID() ? startupStatus.text : null;
}

export function noteUserMessageSent(settings) {
    const chatId = getCurrentChatId();
    const uuid = getChatUUID();
    const createdHere = createdId !== null && createdId === String(chatId).replace(/\.jsonl$/i, '');
    createdId = null;
    if (startupStatus?.registryKey && startupStatus.uuid === uuid && startupStatus.chatId === chatId
        && findEventBaseCollectionsForChat(uuid).some(item => item.registryKey === startupStatus.registryKey)) return;
    if (!chatId || !uuid || (settings && (!isVectFoxEnabled(settings) || !settings.eventbase_auto_sync_new_chats))) {
        resetNewChatStart();
        return;
    }
    if (pendingStart?.chatId === chatId && pendingStart.uuid === uuid) {
        pendingStart.sent = true;
        return;
    }
    resetNewChatStart();
    if (findEventBaseCollectionsForChat(uuid).length || branchParentChatId() !== null) return;
    pendingStart = { chatId, uuid, createdHere, messageCount: storyMessages().length, sent: true, attempts: 0 };
}

/**
 * The chat as it was when its end was deleted, still owing a purge, by collection registry key, and the single purge
 * loop running over such snapshots. The snapshot matters: once the user resends, the new messages sit where the
 * deleted ones were, so a purge judged on the regrown chat sees a moved story and removes nothing
 * (findEventsOfDeletedMessages). Its messages are copied, so an edit to the host chat while the purge waits cannot
 * rewrite the snapshot's hashes. A second deletion for the same collection replaces the pending snapshot; another
 * collection's snapshot waits its turn instead of being lost.
 * @type {Map<string, {registryKey: string, messages: object[], settings: object, chatUUID: string|null, priorAutoSync: Promise<void>|null}>}
 */
const pendingDeletedTailSnapshots = new Map();
let deletedTailPurgeRunning = null;

/**
 * The auto-sync run going on, which any auto-sync asked for meanwhile joins, so two runs never read the chat at once:
 * its end, and its timed run when it runs before a reply. `awaitsDeletedPurges` is true while the run is waiting for
 * the deletion purge loop before its first read; a snapshot purge never waits for a run in that state, so the two
 * cannot wait on each other.
 * @type {{ending: Promise<void>, run: import('../../shared/timed-run.js').TimedRun|null, awaitsDeletedPurges: boolean}|null}
 */
let autoSyncRunGoingOn = null;
let recoveringCollection = null;

/** A message as the snapshot keeps it: what its hash reads (name, words, a source-given hash), and nothing mutable. */
function snapshotMessageOf(message) {
    return {
        name: message?.name ?? '',
        mes: String(message?.mes ?? ''),
        is_user: message?.is_user === true,
        is_system: message?.is_system === true,
        ...(message?.hash != null ? { hash: message.hash } : {}),
    };
}

/**
 * Starts the purge loop unless one is already going: it drains every pending snapshot as the latest for its
 * collection, waiting first for an auto-sync run that had already started reading when the messages were deleted, so
 * a run cannot store the deleted end's events after the purge looked. A snapshot that is replaced while the loop waits
 * is skipped in favour of the newer one.
 * @returns {Promise<void>}
 */
function startDeletedTailPurge() {
    if (deletedTailPurgeRunning) return deletedTailPurgeRunning;
    const running = (async () => {
        try {
            while (pendingDeletedTailSnapshots.size) {
                const next = pendingDeletedTailSnapshots.entries().next().value;
                if (!next) break;
                const [registryKey, snapshot] = next;
                if (snapshot.priorAutoSync) {
                    try {
                        await snapshot.priorAutoSync;
                    } catch (_earlierRunFailed) {
                        // Its own caller logged the run's failure; the snapshot still owes its purge.
                    }
                    // The collection was deleted again while the earlier run ended: only the latest snapshot purges.
                    if (pendingDeletedTailSnapshots.get(registryKey) !== snapshot) continue;
                }
                pendingDeletedTailSnapshots.delete(registryKey);
                try {
                    await removeEventsOfDeletedMessages(snapshot.registryKey, snapshot.messages, snapshot.settings, { chatUUID: snapshot.chatUUID });
                } catch (error) {
                    log.warn('[AutoSync] Could not remove the events of messages deleted at the end of the chat, so they stay:', error);
                }
            }
        } finally {
            if (deletedTailPurgeRunning === running) deletedTailPurgeRunning = null;
        }
    })();
    deletedTailPurgeRunning = running;
    return running;
}

/** Wait until every deletion purge noted so far has finished, without joining a run that waits for us (no such cycle). */
async function waitForDeletedTailPurges() {
    while (deletedTailPurgeRunning) {
        try {
            await deletedTailPurgeRunning;
        } catch (error) {
            log.warn('[AutoSync] The deletion purge ended before it could be waited for:', error);
            break;
        }
    }
}

/**
 * A message was deleted: take the chat as it now stands and purge the events of the deleted end against that
 * snapshot, one purge at a time, the latest snapshot winning while one runs. Cleanup only (a backend read and
 * delete, no model call), so it runs whether or not auto-sync reads new messages for this collection; no
 * collection in use, nothing to purge. A middle deletion reaches the same purge and is refused there, as before.
 * @param {object} settings - VectFox settings
 * @returns {Promise<void>|null} The purge loop going on, for whoever must wait for it before searching
 */
export function noteMessagesDeleted(settings) {
    if (!isVectFoxEnabled(settings)) return deletedTailPurgeRunning;
    let active;
    try {
        active = collectionInUse(settings).collection;
    } catch (error) {
        log.warn('[AutoSync] Could not tell which collection a deletion purges, so its events stay:', error);
        return deletedTailPurgeRunning;
    }
    if (!active) return deletedTailPurgeRunning;
    pendingDeletedTailSnapshots.set(active.registryKey, {
        registryKey: active.registryKey,
        messages: storyMessages().map(snapshotMessageOf),
        settings,
        chatUUID: getChatUUID() ?? null,
        // A run already past its wait before reading may still write events; wait for it before purging. A run created
        // after this deletion (or still waiting for a purge) waits for us instead, so it is never awaited here.
        priorAutoSync: autoSyncRunGoingOn && !autoSyncRunGoingOn.awaitsDeletedPurges ? autoSyncRunGoingOn.ending : null,
    });
    return startDeletedTailPurge();
}

/**
 * Before a reply searches: finish a deletion purge still going on (judged on its deletion-time snapshot), then
 * purge against the open chat once, for a deletion no snapshot caught (deleted while VectFox was off, say). The
 * purge itself exits at once while the chat is no longer shorter than what EventBase read, so settled replies pay
 * only the snapshot check. The wait is bounded by the Retrieval timeout when one is given: a purge still running then
 * finishes in the background and the reply goes on without waiting for it. Never rejects.
 * @param {object} settings - VectFox settings
 * @param {ReturnType<typeof collectionInUse>} inUse - The chat's collection in use, as the reply step resolved it
 * @param {number|null} [timeLimitMs] - The reply's Retrieval timeout; null/0 waits for the purge with no limit
 * @returns {Promise<void>}
 */
export async function purgeDeletedTailEventsBeforeReply(settings, inUse, timeLimitMs = null) {
    const work = (async () => {
        try {
            for (;;) {
                await waitForDeletedTailPurges();
                const active = inUse?.collection;
                if (!active) return;
                await removeEventsOfDeletedMessages(active.registryKey, storyMessages(), settings, { chatUUID: getChatUUID() ?? null });
                if (!deletedTailPurgeRunning) return;
            }
        } catch (error) {
            log.warn('[AutoSync] Could not remove the events of messages deleted at the end of the chat before the reply, so the reply goes on:', error);
        }
    })();
    if (!Number.isFinite(timeLimitMs) || timeLimitMs <= 0) {
        await work;
        return;
    }
    let timer;
    const limit = new Promise(resolve => {
        timer = setTimeout(() => resolve('limit'), timeLimitMs);
    });
    try {
        const outcome = await Promise.race([work.then(() => 'finished'), limit]);
        if (outcome === 'limit') {
            log.warn(`[AutoSync] The purge of events of deleted messages still runs after the Reply timeout (${Math.round(timeLimitMs)} ms); the reply goes on and it finishes in the background.`);
        }
    } finally {
        clearTimeout(timer);
    }
}

function eligible(request, settings) {
    return pendingStart === request && getCurrentChatId() === request.chatId && getChatUUID() === request.uuid
        && isVectFoxEnabled(settings) && isNewChatForAutoSync({
            settings, isUserSend: true, createdHere: request.createdHere, messageCount: request.messageCount,
            ownCollectionCount: findEventBaseCollectionsForChat(request.uuid).length,
            isBranch: branchParentChatId() !== null,
        });
}

function retryStart(request, settings, backendName, available) {
    clearTimeout(request.timer);
    const delay = RETRY_DELAYS[request.attempts++];
    if (!available && request.attempts === 1) {
        toast.warning(`The vector backend "${backendName}" is not reachable. Auto-sync will retry.`, 'VectFox — Auto-sync new chats');
    }
    statusFor(request.chatId, request.uuid, delay
        ? `Waiting for ${backendName}. Retrying in ${delay / 1000} seconds.`
        : `Waiting for ${backendName}. Your next message will retry.`);
    if (!delay) return;
    request.timer = setTimeout(async () => {
        await waitForAutoSyncGoingOn();
        if (pendingStart !== request) return;
        try {
            if (!eligible(request, settings)) return resetNewChatStart();
            await runAutoSync(settings, RETRY_TRIGGER);
        } catch (error) {
            log.warn('[AutoSync] Could not resume the new chat:', error);
        }
    }, delay);
}

/**
 * Auto-sync: runs EventBase over the open chat's new windows when the chat's collection in use (collectionInUse) has
 * auto-sync on. With none in use it writes nothing, and while one of the chat's collections has auto-sync on, it says
 * so in red for each message (D18 of vectfox-multi-collection-per-chat.md). A model the provider no longer knows turns
 * auto-sync off for the collection in use, with one notice, so it stops failing on every message.
 *
 * @param {object} settings - VectFox settings
 * @param {string|null} [triggerEvent] - The SillyTavern event that scheduled this sync
 * @param {import('../../shared/timed-run.js').TimedRun|null} [run] - Auto-sync before a reply's run, which tells its
 *   own end (runAutoSyncBeforeReply)
 * @returns {Promise<void>}
 */
async function synchronizeChat(settings, triggerEvent = null, run = null) {
    log.lifecycle(`[AutoSync] synchronizeChat: invoked (trigger=${triggerEvent || 'unknown'})`);

    if (!isVectFoxEnabled(settings)) {
        log.verbose('[AutoSync] BAIL: VectFox master switch OFF');
        return;
    }

    const chatId = getCurrentChatId();
    if (!chatId) {
        log.verbose('[AutoSync] BAIL: no chatId');
        return;
    }

    const uuid = getChatUUID();
    if (!uuid) {
        log.verbose('[AutoSync] BAIL: no chatUUID');
        return;
    }

    // Only the collection in use counts, with the auto-sync switch the AutoSync page shows for it: a flag left on
    // another of the chat's collections, from another persona or backend, never writes.
    const request = pendingStart;
    let inUse = collectionInUse(settings, { chatUUID: uuid, chatId });
    if (request && (request.sent || triggerEvent === RETRY_TRIGGER)) {
        request.sent = false;
        clearTimeout(request.timer);
        if (inUse.collection || !eligible(request, settings)) {
            const older = !inUse.collection && request.uuid === uuid && request.chatId === chatId
                && !isNewChatForAutoSync({ settings, ...request, isUserSend: true, isBranch: false, ownCollectionCount: 0 });
            resetNewChatStart();
            if (older && settings.eventbase_auto_sync_new_chats) {
                statusFor(chatId, uuid, 'Existing chat. Use Vectorize Content for its first read.');
            }
        } else {
            const backend = settings.vector_backend || 'standard';
            let available = false;
            try {
                available = await (request.attempts ? probeBackendHealth : isBackendAvailable)(backend, settings);
            } catch (error) {
                log.warn('[AutoSync] Backend check failed:', error);
            }
            // Never make a collection in a different chat or undo a choice made during the probe.
            if (!eligible(request, settings) || collectionInUse(settings, { chatUUID: uuid, chatId }).collection) {
                if (pendingStart === request) resetNewChatStart();
                return;
            }
            if (!available || backend !== (settings.vector_backend || 'standard') || (run && !run.isCurrent())) {
                retryStart(request, settings, settings.vector_backend || 'standard', available);
                return;
            }
            resetNewChatStart();
            if (!startNewChatAutoSync(settings)) {
                statusFor(chatId, uuid, 'Could not create the collection. Check the AutoSync notification.');
                return;
            }
            inUse = collectionInUse(settings, { chatUUID: uuid, chatId });
        }
    }
    const chatCollections = [...inUse.collections, ...inUse.lockedElsewhere];
    log.verbose(`[AutoSync] uuid=${uuid}, in use: ${inUse.collection?.registryKey ?? inUse.reason}, `
        + `autoSyncFlags=[${chatCollections.map(({ registryKey, isAutoSyncOn }) => `${registryKey}=${isAutoSyncOn}`).join(', ')}]`);
    const activeCollection = inUse.collection;
    if (!activeCollection) {
        if (chatCollections.some(collection => collection.isAutoSyncOn)) showNoCollectionInUse(inUse, 'auto-sync wrote nothing for this message');
        log.verbose(`[AutoSync] BAIL: no collection in use (${inUse.reason})`);
        return;
    }
    // Recovery owns these same pending fingerprints. Do not spend twice on them.
    if (recoveringCollection && recoveringCollection === activeCollection.registryKey) return;
    if (!activeCollection.isAutoSyncOn) {
        log.verbose(`[AutoSync] BAIL: auto-sync is off for ${activeCollection.registryKey}`);
        return;
    }

    // Story order: a summary a message source answers for reads as the messages it stands for, so the chat's message
    // numbers and its windows stay where they were when a summarizer replaces messages.
    const messages = storyMessages();
    log.verbose(`[AutoSync] calling runEventBaseIngestion: messages=${messages.length}`);
    let result;
    try {
        result = await runEventBaseIngestion({
            messages,
            chatUUID: uuid,
            settings,
            isAutoSync: true,
            // The collection in use, resolved above. Left to itself, ingestion builds the ID from the live character
            // name, which in a group chat is whoever speaks this turn, so each speaker would get a collection of their
            // own that nothing reading the collection in use ever sees (Doc/technical/collection_helper.md, collectionInUse).
            collectionIdOverride: activeCollection.collectionId,
            // No popup when the user's own message or a reply on its way started the sync: it shows after the reply.
            suppressAutoSyncPopup: TRIGGERS_WITHOUT_POPUP.has(triggerEvent),
            // Auto-sync reads its own windows (turns × 2) with no overlap, not the dialog's window size.
            windowSizeOverride: getAutoSyncWindowSize(settings),
            windowOverlapOverride: 0,
            run,
        });
    } catch (error) {
        // The collection's events, which its record left windows to, could not be read: the next turn tries again.
        if (error?.code === EVENT_WINDOWS_UNREAD) {
            log.warn(`[AutoSync] ${error.message} The listing met: ${error.problem}`);
            return;
        }
        // Thrown on, the error would reach no one who can act, and auto-sync would fail again on every message.
        // A wrong model, a refused key or an exhausted budget pauses the collection, as it would meet the same answer
        // on every later turn.
        if (isPausableFailure(error)) {
            pauseForFailure(error, { chatId, uuid, registryKey: activeCollection.registryKey });
            return;
        }
        // The endpoint could not be reached: the LLM call circuit breaker bounds the calls later turns make, and the
        // next message tries again. Rethrowing here reached no handler (src/index.js runs auto-sync fire-and-forget).
        if (error?.code === 'connection_failed' || error?.kind === 'connection') {
            log.warn(`[AutoSync] The EventBase connection failed, so this run stopped; the next message tries again: ${error?.message || error}`);
            return;
        }
        throw error;
    }
    log.lifecycle(`[AutoSync] runEventBaseIngestion result: ${result.eventsExtracted} events from ${result.windowsProcessed} windows, ${result.windowsSkipped ?? 0} skipped`);
    log.trace('[AutoSync] runEventBaseIngestion result:', result);

    // A run before a reply that ended has told why itself. A wrong model, a refused key or an exhausted budget, which
    // ended it, still turns auto-sync off for the collection, with its sticky popup.
    if (run && !run.isCurrent()) {
        const failure = run.endReason()?.error;
        if (isPausableFailure(failure)) pauseForFailure(failure, { chatId, uuid, registryKey: activeCollection.registryKey });
        return;
    }

    if (countUnfinishedWindows(result) === 0) {
        chatsWarnedOfUnfinishedWindows.delete(uuid);
    } else if (!chatsWarnedOfUnfinishedWindows.has(uuid)) {
        chatsWarnedOfUnfinishedWindows.add(uuid);
        notifyUnfinishedWindows(result, 'Auto-sync sends them again with the next turn.', { timeOut: 15000 });
    }

}

/**
 * Auto-sync, one run at a time: the run going on, or else a new one. src/index.js runs it after chat events. A run
 * before a reply whose time is up only finishes the insert it has on its way, so it is not joined: a new run starts
 * once it ends, and reads what it left (§3.7 of reply-search-steps-and-cancel.md).
 *
 * @param {object} settings - VectFox settings
 * @param {string|null} [triggerEvent] - The SillyTavern event that scheduled this sync
 * @param {{run?: import('../../shared/timed-run.js').TimedRun|null}} [options] - run: auto-sync before a reply's timed
 *   run (runAutoSyncBeforeReply)
 * @returns {Promise<void>}
 */
export function runAutoSync(settings, triggerEvent = null, { run = null } = {}) {
    const goingOn = autoSyncRunGoingOn;
    if (goingOn && (!goingOn.run || goingOn.run.isCurrent())) {
        const queued = pendingStart;
        if (queued?.sent) {
            const resume = () => {
                if (pendingStart === queued && queued.sent) return runAutoSync(settings, triggerEvent);
            };
            return goingOn.ending.then(resume, resume);
        }
        return goingOn.ending;
    }
    const record = { ending: null, run, awaitsDeletedPurges: true };
    const ending = (async () => {
        if (goingOn) {
            try {
                await goingOn.ending;
            } catch (_lateFailure) {
                // EXPECTED: the run before a reply that is ending failed after its run ended, and settleWithinRun has
                // logged that late failure.
            }
        }
        // A deletion purge noted before this run started finishes before the run reads the chat; no snapshot waits for
        // this run while it is in this wait, so a second deletion noted meanwhile cannot deadlock the two.
        await waitForDeletedTailPurges();
        record.awaitsDeletedPurges = false;
        await synchronizeChat(settings, triggerEvent, run);
    })().finally(() => {
        if (autoSyncRunGoingOn?.ending === ending) autoSyncRunGoingOn = null;
    });
    record.ending = ending;
    autoSyncRunGoingOn = record;
    return ending;
}

/** Wait until no auto-sync is going on, a failed one logged. */
async function waitForAutoSyncGoingOn() {
    while (autoSyncRunGoingOn) {
        try {
            await autoSyncRunGoingOn.ending;
        } catch (error) {
            log.warn('[AutoSync] The run going on when the reply began failed, so the reply runs its own:', error);
        }
    }
}

/**
 * Tell how auto-sync before a reply ended before its work did: the step that failed, the steps still running at the
 * limit, or the auto-sync it was still waiting for. The console line gives every step's time; the yellow toast shows
 * once a chat until a run before a reply finishes in time. A wrong model, a refused key or an exhausted budget gets
 * its sticky popup instead (synchronizeChat).
 *
 * @param {import('../../shared/timed-run.js').TimedRun} run
 * @param {{uuid: string|null, isWaitingForAnotherRun: boolean}} when - The chat, and whether the run was still waiting
 *   for an auto-sync going on
 */
function tellStopBeforeReply(run, { uuid, isWaitingForAnotherRun }) {
    const end = run.endReason();
    const message = isWaitingForAnotherRun
        ? `${AUTO_SYNC_RUN_NAME} stopped at its ${(run.timeLimitMs / 1000).toFixed(1)} s limit while it waited for the auto-sync already reading the chat, so it read nothing itself. ${SLOW_EXTRACTION_ADVICE}`
        : describeRunEnd(run);
    log.warn(`[AutoSync] ${message} The reply still goes out, with the messages auto-sync did not read in its prompt. Steps: ${describeRunSteps(run)}.`);
    if (isPausableFailure(end?.error) || chatsToldOfStopBeforeReply.has(uuid)) return;
    chatsToldOfStopBeforeReply.add(uuid);
    toast.warning(
        `${message} The reply still goes out, with the messages auto-sync did not read in its prompt; auto-sync reads them after the reply.`,
        'VectFox — auto-sync before the reply',
        { timeOut: 15000, extendedTimeOut: 5000 },
    );
}

/**
 * Auto-sync before a reply's prompt is built, so ghosting can take out the turn the user's message just settled:
 * auto-sync holds the latest turn back until a newer message comes, and the message just sent is that one. It runs in
 * a timed run of its own under the Retrieval timeout (§3.7 of reply-search-steps-and-cancel.md): it waits while an
 * auto-sync is going on, which read the chat without the message just sent, then runs with the run, whose steps are
 * its extraction calls and inserts. The reply waits for it no longer than the limit. When a step fails, or the limit
 * passes, the run stops: its extraction calls are cancelled, an insert on its way finishes with its window record, and
 * nothing else of it starts (tellStopBeforeReply says why). The messages it did not read stay in the prompt, and the
 * auto-sync after the reply reads them.
 *
 * @param {object} settings - VectFox settings
 * @param {number} timeLimitMs - The run's limit, the Retrieval timeout
 * @returns {Promise<void>} Never rejects
 */
export async function runAutoSyncBeforeReply(settings, timeLimitMs) {
    const uuid = getChatUUID();
    const run = startTimedRun({ name: AUTO_SYNC_RUN_NAME, timeLimitMs });
    let isWaitingForAnotherRun = true;
    const working = (async () => {
        await waitForAutoSyncGoingOn();
        isWaitingForAnotherRun = false;
        // A run whose time went in the wait starts nothing.
        if (!run.isCurrent()) return;
        await runAutoSync(settings, BEFORE_REPLY_TRIGGER, { run });
    })();
    try {
        await settleWithinRun(run, working, 'AutoSync');
        chatsToldOfStopBeforeReply.delete(uuid);
    } catch (error) {
        if (run.endReason()) tellStopBeforeReply(run, { uuid, isWaitingForAnotherRun });
        else log.warn('[AutoSync] Auto-sync before the reply failed, so the messages it did not read stay in the prompt:', error);
    } finally {
        run.end();
    }
}

/**
 * Run EventBase over the open chat from startFromMessage to endAtMessage. The workflow puts its verdict on the progress
 * panel, unless the caller has a next step (shouldCompleteProgress); the caller says the rest, as a failure throws to it.
 *
 * @param {object} settings - VectFox settings
 * @param {AbortSignal|null} abortSignal - Stops the run
 * @param {{startFromMessage?: number, endAtMessage?: number|null, isReadingAgain?: boolean, gridStart?: number,
 *   shouldCompleteProgress?: boolean, progressTitle?: string, parallelWindows?: number, progressPlan?: object|null,
 *   skipTipFallback?: boolean, collectionIdOverride?: string|null, windowSizeOverride?: number, recovery?: object|null,
 *   target?: {chatId?: string|null, chatUUID?: string|null, collectionId?: string|null, registryKey?: string|null}|null}} [run] -
 *   collectionIdOverride: New collection's collection, else the chat's run target; windowSizeOverride: the collection's
 *   window size; the rest as runEventBaseIngestion takes them
 * @returns {Promise<object|null>} runEventBaseIngestion's result, or null when the run could not start, having said why
 * @throws When the run fails, or the chat changes while it runs
 */
export async function runEventBaseOnOpenChat(settings, abortSignal = null, {
    startFromMessage = 1,
    endAtMessage = null,
    isReadingAgain = false,
    gridStart = 0,
    shouldCompleteProgress = true,
    progressTitle = undefined,
    parallelWindows = 1,
    progressPlan = null,
    skipTipFallback = false,
    collectionIdOverride = null,
    windowSizeOverride = undefined,
    recovery = null,
    target = null,
    progressSink = null,
} = {}) {
    const chatId = getCurrentChatId();
    if (!chatId) {
        toast.info('No chat selected', 'Vectorization aborted');
        return null;
    }

    const backendName = settings.vector_backend || 'standard';
    // isBackendAvailable keeps answering no once a check failed: ask the backend itself, which may be up again.
    if (!(await isBackendAvailable(backendName, settings)) && !(await probeBackendHealth(backendName, settings))) {
        toast.error(
            `Backend "${backendName}" is not available. Check your settings or start the backend service.`,
            'Vectorization aborted',
        );
        log.error(`VectFox: Backend ${backendName} failed health check before vectorization`);
        return null;
    }

    if (abortSignal?.aborted) return null;
    if (is_send_press) {
        toast.info('Message generation is in progress.', 'Vectorization aborted');
        return null;
    }

    const params = {
        ...(recovery ? { recovery } : {}),
        messages: storyMessages(),
        startFromMessage,
        endAtMessage,
        isReadingAgain,
        ...(gridStart ? { gridStart } : {}),
        shouldCompleteProgress,
        progressTitle,
        chatUUID: getChatUUID(),
        settings,
        abortSignal,
        isAutoSync: false,
        parallelWindows,
        progressPlan,
        skipTipFallback,
        collectionIdOverride,
        windowSizeOverride,
        progressSink,
        ...(target ? { target } : {}),
    };
    let result;
    if (recovery) {
        if (autoSyncRunGoingOn || recoveringCollection) throw new Error('Extraction is running. Refresh coverage when it finishes.');
        checkCoverageTarget(settings, recovery);
        recoveringCollection = recovery.registryKey;
        try {
            result = await runEventBaseIngestion(params);
        } finally {
            recoveringCollection = null;
        }
    } else result = await runEventBaseIngestion(params);

    if (chatId !== getCurrentChatId()) {
        (progressSink?.panel ?? progressTracker).complete(false, 'Chat changed during vectorization');
        throw new Error('Chat changed during vectorization');
    }
    return result;
}
