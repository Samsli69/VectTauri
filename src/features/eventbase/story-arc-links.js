/**
 * ============================================================================
 * STORY ARC LINKS
 * ============================================================================
 * Writes the links between story events. A pass from the StoryArc tab sorts the
 * names no check has sorted yet (story-arc-name-check.js), then links a
 * chat's stored events, and each new event gets its links after it joins; after
 * a stretch of the chat is read again, its new events are linked in the open and
 * the events whose links went into it are decided again. New events' new names are
 * sorted after them, in a collection that has had a check. One decision needs only
 * stored vectors and text, not other links, so decisions run in parallel. Each is
 * stored as it finishes, so a stopped pass keeps its work.
 * Each pass is a job (story-arc-jobs.js), in a run with no time limit (src/shared/timed-run.js), which its Stop,
 * an invalid model or a run of failures ends. Every decision waits its turn on the
 * link model's connection with the run's signal and hands that signal to its request,
 * so none starts once the run has ended, a retry included, one in flight is cancelled
 * rather than running to its timeout, and a batch answer already back is stored as it
 * finishes. Automatic linking waits out a SillyTavern generation and another run's progress panel, and each pass
 * and links write drives the panel through its own run handle, so a run that took it since keeps its Stop and verdict.
 * A collection's links can also be saved to a file, put back, deleted, or moved off the events
 * Compact collection removes, with no LLM call.
 * Every pass, read again and links write takes the collection's link turn, so no pass can write over an import's
 * links and a read again never decides beside a pass.
 * Every link write goes through writeStoredFields, in its turn with the text
 * edits of the collection's events (eventbase-write-turns.js), so an edit that
 * writes an event's whole point again never puts back links read before it.
 *
 * Pure logic lives in story-arc-links-core.js.
 * ============================================================================
 */

import { fetchPortableChunks } from '../collections/index.js';
import { CallQueue, StoppedWaitingError } from '../../shared/call-queue.js';
import { counted } from '../../shared/counted.js';
import { exportFileHeader } from '../../shared/export-file-header.js';
import { resolveStoryArcMaxTokens } from '../../shared/retrieval-budget.js';
import { startTimedRun } from '../../shared/timed-run.js';
import { eventSimilarityOf, searchEventCollection } from './eventbase-search.js';
import { isInvalidModelConfigError, notifyInvalidModel } from '../../shared/model-config-notifier.js';
import { isAuthFailure, isBudgetFailure } from '../../shared/non-retryable-error.js';
import { LLM_CALL_FEATURES, modelCallQueueOf, readOpenRouterModelPrice } from '../llm-provider/index.js';
import { progressTracker } from '../../shared/progress-tracker.js';
import { log } from '../../sillytavern/log.js';
import { buildRegistryKey } from '../../shared/collection-ids.js';
import { is_send_press } from '../../sillytavern/generation.js';
import { eventSource, event_types } from '../../sillytavern/events.js';
import { listChunks } from '../vector-backend/index.js';
import { callLlmForJson, resolveStoryLinkLlmConfig } from './agentic-retrieval.js';
import { collectionInUse, noCollectionInUseText } from './eventbase-chat-collections.js';
import { writeStoredFields } from './eventbase-write-turns.js';
import { clearAutoLinkRetry, getAutoLinkRetry, setAutoLinkRetry } from './eventbase-store.js';
import { isStoryArcActive } from './story-arc-core.js';
import { askLinkModel, startRunWithin, tryTwice } from './story-arc-jobs.js';
import {
    LINK_BATCH_SIZE,
    LINK_NEAREST_COUNT,
    LINK_PARALLEL_CALLS_MAX,
    STORY_LINK_PROMPT,
    buildStoryLinkBatchMessage,
    buildStoryLinkMessage,
    buildStoryLinksFile,
    denseVectorOf,
    embeddingIndexForVectors,
    earlierEventsOf,
    estimateStoryLinkPass,
    inTimelineOrder,
    isDecided,
    linkParallelCallsOf,
    measureStoryLinkCoverage,
    mergeLinkCandidates,
    nearestByVector,
    planStoryLinkDeletes,
    planStoryLinkWrites,
    readStoryLinkBatch,
    readStoryLinks,
    readStoryLinksFile,
    shouldLinkNewEvents,
    storyLinkShadowOf,
    vectorMatchesEmbeddingIndex,
} from './story-arc-links-core.js';
import { checkNamesBeforeLinks, checkNewNames, planNameCheck } from './story-arc-name-check.js';
import { describeNameCheck } from './story-arc-name-check-core.js';
import { listStoryEvents } from './story-arc-retrieval.js';
import { invalidateStoryEventsCache } from './story-arc-events-cache.js';
import { toast } from '../../shared/toast.js';

/** More new events than this wait for the StoryArc button, so a large import never spends without showing its cost. */
const NEW_EVENT_LINK_LIMIT = 50;
/** A thinking model's slowest calls took over 200 seconds on one pass, and a failed call gets one more try. */
const LINK_TIMEOUT_MS = 180000;
/** This many failures in a row mean the model or connection is down, so a pass stops rather than failing every event. */
const MAX_CONSECUTIVE_FAILURES = 10;
/** Older events left undecided (their calls failed) that a run's link step decides too, earliest first: a few calls at most. */
const UNDECIDED_CATCH_UP_LIMIT = 5;

/** How many events a link pass, an automatic link step or a read again decides at once: Events at once, 3 by default. */
function parallelCallsOf(settings) {
    return linkParallelCallsOf(settings?.story_arc_link_parallel_calls);
}
/** Links put back from a file or deleted at once: database writes with no LLM call, as many as a pass's most. */
const LINK_WRITES_AT_ONCE = LINK_PARALLEL_CALLS_MAX;
/** Hits a new event's candidates come from. Older events far outnumber newer ones, so few hits are lost as later events. */
const NEW_EVENT_POOL_SIZE = 40;
/** Most hits that search asks for, when many later events may stand before the earlier ones. */
const NEW_EVENT_POOL_LIMIT = 1000;
/** The last link work of each collection, while it goes on: a pass and a new-event step never decide the same event at once. */
const _linkTurns = new Map();
/** Collections whose first pass the StoryArc page already started automatically in this page load. */
const _autoLinkAttempted = new Set();
/** How long an automatic link step waits after a failed or stopped attempt before trying again: doubling, up to the max. */
const AUTO_LINK_RETRY_BASE_MS = 60 * 1000;
const AUTO_LINK_RETRY_MAX_MS = 30 * 60 * 1000;

/** The collection's registry key, where its pointer (the automatic link retry wait among its parts) is kept. */
const _registryKeyOf = (collectionId, settings) => buildRegistryKey(collectionId, settings);

/**
 * Run one piece of link work for a collection after the work already queued for it. A failed turn does not stop the
 * next one; each caller gets its own rejection.
 * @template T
 * @param {string} collectionId
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
function _inLinkTurn(collectionId, work) {
    const previous = _linkTurns.get(collectionId) ?? Promise.resolve();
    const turn = previous.catch(() => {}).then(work);
    _linkTurns.set(collectionId, turn);
    return turn.finally(() => {
        if (_linkTurns.get(collectionId) === turn) _linkTurns.delete(collectionId);
    });
}

/**
 * How long an automatic link step for this collection still waits before its next try: 0 when it may run now.
 * @param {string} collectionId
 * @param {object} settings
 * @returns {number}
 */
function _autoLinkRetryWaitMs(collectionId, settings) {
    const retry = getAutoLinkRetry(_registryKeyOf(collectionId, settings));
    return retry ? Math.max(0, retry.retryAt - Date.now()) : 0;
}

/**
 * Remember an automatic link step that stopped or failed without deciding any event, so the next read does not pay
 * for the same failure again: the next automatic try waits longer after each failure in a row. The wait and the
 * failures in a row are kept in the collection's pointer, so a reloaded page waits out the same delay.
 * @param {string} collectionId
 * @param {object} settings
 * @returns {number} the wait in milliseconds
 */
function _rememberAutoLinkRetry(collectionId, settings) {
    const registryKey = _registryKeyOf(collectionId, settings);
    const failures = (getAutoLinkRetry(registryKey)?.failures ?? 0) + 1;
    const waitMs = Math.min(AUTO_LINK_RETRY_MAX_MS, AUTO_LINK_RETRY_BASE_MS * 2 ** (failures - 1));
    setAutoLinkRetry(registryKey, { failures, retryAt: Date.now() + waitMs });
    return waitMs;
}

/** Forget the automatic retry wait of a collection: a clean automatic step, a manual pass or explicit link writes. */
function _clearAutoLinkRetry(collectionId, settings) {
    clearAutoLinkRetry(_registryKeyOf(collectionId, settings));
}

/**
 * Remember how an automatic link step ended: one that stopped (the player's Stop, an invalid model or a run of
 * failures) or failed without deciding any event waits before its next automatic try; a clean step or one that made
 * progress forgets the wait.
 * @param {string} collectionId
 * @param {{decidedCount: number, failedCount: number, isStopped: boolean}} outcome
 * @param {object} settings
 */
function _recordAutoLinkOutcome(collectionId, { decidedCount, failedCount, isStopped }, settings) {
    if (isStopped || (failedCount > 0 && decidedCount === 0)) {
        _rememberAutoLinkRetry(collectionId, settings);
    } else if (failedCount === 0 || decidedCount > 0) {
        _clearAutoLinkRetry(collectionId, settings);
    }
}

/** Automatic link steps asked for while SillyTavern was generating, run once the generation ends: collectionId -> {newEventIds, settings}. */
const _deferredAutoLink = new Map();
let _deferredAutoLinkListening = false;

/** Run the automatic link steps that waited out a generation, in each collection's link turn like any other. */
function _runDeferredAutoLinks() {
    // A host that emits the event before clearing its generating flag gets the steps at the next generation end or read.
    if (is_send_press || !_deferredAutoLink.size) return;
    // A collection still waiting out a failed pass keeps its step for a later try, not dropped here.
    const ready = [..._deferredAutoLink.entries()].filter(([collectionId, { settings }]) => _autoLinkRetryWaitMs(collectionId, settings) === 0);
    if (!ready.length) return;
    for (const [collectionId] of ready) _forgetDeferredAutoLink(collectionId);
    for (const [collectionId, { newEventIds, settings }] of ready) {
        void linkNewStoryEvents({ collectionId, newEventIds, settings }).catch(error => {
            log.warn(`[VectFox-StoryArc] The deferred automatic link step of ${collectionId} failed:`, error);
        });
    }
}

/** Listen for the end of a generation while automatic link steps wait out one. */
function _listenForGenerationEnd() {
    if (_deferredAutoLinkListening) return;
    _deferredAutoLinkListening = true;
    eventSource.on(event_types.GENERATION_ENDED, _runDeferredAutoLinks);
    eventSource.on(event_types.GENERATION_STOPPED, _runDeferredAutoLinks);
}

function _stopListeningForGenerationEnd() {
    if (!_deferredAutoLinkListening) return;
    _deferredAutoLinkListening = false;
    eventSource.removeListener(event_types.GENERATION_ENDED, _runDeferredAutoLinks);
    eventSource.removeListener(event_types.GENERATION_STOPPED, _runDeferredAutoLinks);
}

/** Keep an automatic link step for after the generation it met, merging it with one already waiting for the collection. */
function _deferAutoLinkStep(collectionId, newEventIds, settings) {
    const pending = _deferredAutoLink.get(collectionId);
    if (pending) {
        pending.newEventIds = [...new Set([...pending.newEventIds, ...newEventIds])];
        pending.settings = settings;
    } else {
        _deferredAutoLink.set(collectionId, { newEventIds: [...newEventIds], settings });
    }
    _listenForGenerationEnd();
    log.verbose(`[VectFox-StoryArc] ${collectionId}: automatic linking waits for the generation to end`);
}

/** Forget a deferred automatic step of a collection, as when a read or page pass is about to run it. */
function _forgetDeferredAutoLink(collectionId) {
    if (!_deferredAutoLink.delete(collectionId) || _deferredAutoLink.size) return;
    _stopListeningForGenerationEnd();
}

/** Tell an open StoryArc page that a collection's links changed, so its line redraws. */
function _notifyLinksUpdated() {
    if (typeof globalThis.document?.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        globalThis.document.dispatchEvent(new CustomEvent('vectfox:story-links-updated'));
    }
}

/**
 * One LLM decision, without storing it (askLinkModel). Events with nothing earlier need no call. The pass's run's signal
 * ends the wait for the turn, refuses the call once the run has ended (StoppedWaitingError), and is handed to the
 * request, so a call in flight when the run ends is cancelled.
 */
async function _decideLinks(event, candidates, llmConnection, settings, signal) {
    if (!candidates.length) return { links: [], droppedCount: 0 };
    const reply = await askLinkModel({
        systemPrompt: STORY_LINK_PROMPT,
        userMessage: buildStoryLinkMessage(event, candidates),
        contextLabel: 'StoryArc links',
        llmConnection,
        settings,
        signal,
    });
    return readStoryLinks(reply, candidates);
}

/**
 * One LLM request decides the links of a batch of events, without storing them, in its turn on the link model's
 * connection. The run's signal ends the wait for the turn and cancels a request in flight, as for _decideLinks.
 */
async function _decideLinkBatch(decisions, llmConnection, settings, signal) {
    const oneEvent = decisions.length === 1;
    const reply = await modelCallQueueOf(llmConnection).run(() => callLlmForJson({
        systemPrompt: STORY_LINK_PROMPT,
        userMessage: oneEvent
            ? buildStoryLinkMessage(decisions[0].event, decisions[0].candidates)
            : buildStoryLinkBatchMessage(decisions),
        llmConnection,
        timeoutMs: LINK_TIMEOUT_MS,
        maxTokens: resolveStoryArcMaxTokens(settings),
        contextLabel: 'StoryArc links',
        feature: LLM_CALL_FEATURES.storyArc,
        signal,
    }), { signal });
    return oneEvent ? [readStoryLinks(reply, decisions[0].candidates)] : readStoryLinkBatch(reply, decisions);
}

/**
 * Store one event's links, `story_links` alone, on its own point, through writeStoredFields: in its turn with the
 * collection's text edits, which write an event's whole point again. Each attempt takes its own turn, so an edit never
 * waits through a retry.
 *
 * @param {string} collectionId
 * @param {{_hash: number}} event
 * @param {object[]|null} links - null leaves the event undecided
 * @param {object} settings
 * @returns {Promise<unknown>}
 */
function _storeEventLinks(collectionId, event, links, settings) {
    return writeStoredFields(collectionId, event._hash, { story_links: links }, settings);
}

/**
 * Whether a link failure ends the pass at once: every event's call would meet the same refusal, so there is nothing to
 * try on the other events. A wrong model, a refused key or authorization and an exhausted budget qualify; a request
 * the provider refused (400/404/422) does not, as one event's refusal says nothing of the others.
 * @param {Error} error
 * @returns {boolean}
 */
function _stopsLinkRun(error) {
    return isInvalidModelConfigError(error) || isAuthFailure(error) || isBudgetFailure(error);
}

/**
 * Log the R6 shadow signals for one event whose link call is about to go out (storyLinkShadowOf documents the
 * signals, their thresholds and the line's format). Verbose only, and never enforced: the call is always sent.
 * @param {object} event
 * @param {object[]} candidates
 */
function _logR6Shadow(event, candidates) {
    const verboseOn = typeof log.enabled === 'function' ? log.enabled('verbose') : true;
    if (!verboseOn || typeof log.verbose !== 'function') return;
    const signals = storyLinkShadowOf(event, candidates);
    const similarity = signals.maxCandidateSimilarity === null ? 'none' : signals.maxCandidateSimilarity.toFixed(3);
    log.verbose(
        `[VectFox-StoryArc] R6 shadow — message ${event.source_window_start}: candidates=${candidates.length} `
        + `maxSimilarity=${similarity} sharedNames=${signals.sharedNameCount} recentContinuity=${signals.recentContinuity} `
        + `wouldSkip=${signals.wouldSkip} (logged only; the call is not skipped)`,
    );
}

/**
 * Decide and store events' links in parallel, each event stored as it finishes. Events go to the model in batches of
 * at most LINK_BATCH_SIZE, one request per batch. A batch that fails falls back to each event's own decision and its
 * retry, so one bad event or request never loses the rest of the batch. A failed event stays undecided. An invalid
 * model, which it reports, or a run of failures ends the run. Once the run has ended, no event or batch starts, and an
 * event whose decision the end kept from starting stays undecided, counted neither finished nor failed, as it sent
 * nothing.
 *
 * @param {object} params
 * @param {object[]} params.events - The events to link
 * @param {number} params.parallelCalls - Batches decided at once
 * @param {(event: object) => Promise<object[]>|object[]} params.findCandidates - What an event chooses links from; may throw
 * @param {string} params.collectionId
 * @param {object} params.llmConnection
 * @param {object} params.settings
 * @param {import('../../shared/timed-run.js').TimedRun} params.run - The pass's run, with no time limit: its signal ends
 *   each decision's wait for its turn and cancels its request in flight
 * @param {(event: object, err: Error) => void} params.onEventFailed
 * @param {(tally: object) => void} [params.onEventFinished]
 * @returns {Promise<{finishedCount: number, linkedCount: number, failedCount: number, droppedLinkCount: number, stopReason: string}>}
 *   workThroughItems' answer, with the events linked and the links left out as invalid
 */
async function _linkEvents({ events, parallelCalls, findCandidates, collectionId, llmConnection, settings, run, onEventFailed, onEventFinished = () => {} }) {
    const tally = { finishedCount: 0, linkedCount: 0, failedCount: 0, droppedLinkCount: 0, stopReason: '' };
    let consecutiveFailures = 0;
    const batches = [];
    for (let start = 0; start < events.length; start += LINK_BATCH_SIZE) batches.push(events.slice(start, start + LINK_BATCH_SIZE));
    const stopWith = (reason) => {
        tally.stopReason = reason;
        run.end();
    };

    const finishEvent = (event, decision, err) => {
        // A decision the run's end kept from starting sent nothing: the event stays undecided and is not counted.
        if (err instanceof StoppedWaitingError) return;
        if (err) {
            tally.failedCount++;
            consecutiveFailures++;
            onEventFailed(event, err);
            if (_stopsLinkRun(err)) {
                // A batch's events all fail with the same invalid model, refused key or exhausted budget: the player
                // is told once and the pass stops.
                if (run.isCurrent()) notifyInvalidModel(err.message);
                stopWith(err.message);
            } else if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
                stopWith(`${MAX_CONSECUTIVE_FAILURES} events failed in a row. Last error: ${err?.message || err}`);
            }
        } else {
            tally.linkedCount += decision.links.length > 0 ? 1 : 0;
            tally.droppedLinkCount += decision.droppedCount;
            consecutiveFailures = 0;
        }
        tally.finishedCount++;
        onEventFinished(tally);
    };

    const storeDecision = (event, decision, label) =>
        tryTwice(() => _storeEventLinks(collectionId, event, decision.links, settings), `${label}: storing its links`, run);

    const decideOne = (event, candidates, label) =>
        tryTwice(() => _decideLinks(event, candidates, llmConnection, settings, run.signal), `${label}: its link decision`, run);

    const runBatch = async (batch) => {
        const decisions = [];
        for (const event of batch) {
            if (!run.isCurrent()) return;
            const label = `The event at message ${event.source_window_start}`;
            try {
                const candidates = await findCandidates(event);
                // The run may have ended while the candidates were sought (a parallel batch's invalid model ends
                // it): nothing is stored from a late answer, empty or not.
                if (!run.isCurrent()) return;
                if (candidates.length) {
                    decisions.push({ event, candidates, label });
                } else {
                    // Nothing earlier: no call, as for one event before batching.
                    const decision = { links: [], droppedCount: 0 };
                    await storeDecision(event, decision, label);
                    finishEvent(event, decision);
                }
            } catch (err) {
                finishEvent(event, null, err);
            }
        }
        if (!decisions.length || !run.isCurrent()) return;

        // R6 shadow: the deterministic signals of each event, logged before its call goes out and never enforced.
        for (const { event, candidates } of decisions) _logR6Shadow(event, candidates);
        const batchLabel = `The events at messages ${decisions.map(item => item.event.source_window_start).join(', ')}`;
        let results;
        try {
            results = await tryTwice(() => _decideLinkBatch(decisions, llmConnection, settings, run.signal), `${batchLabel}: their link decisions`, run);
        } catch (err) {
            // The run ended before the batch's request started: it sent nothing, and its events stay undecided.
            if (err instanceof StoppedWaitingError) return;
            if (_stopsLinkRun(err)) {
                // No retry can fix an invalid model, refused key or exhausted budget, so every event in the batch is
                // reported and the pass stops.
                for (const { event } of decisions) finishEvent(event, null, err);
                return;
            }
            // The batch failed after its retry. Each event takes the single-event decision and retry it had before
            // batching, so the rest of the batch is not lost with it.
            for (const { event, candidates, label } of decisions) {
                if (!run.isCurrent()) return;
                try {
                    const decision = await decideOne(event, candidates, label);
                    await storeDecision(event, decision, label);
                    finishEvent(event, decision);
                } catch (oneErr) {
                    finishEvent(event, null, oneErr);
                }
            }
            return;
        }

        // The batch answered. An event its answer left without a usable decision takes the single-event path, which
        // keeps its own retry; an event's malformed entry never loses the others.
        for (let i = 0; i < decisions.length; i++) {
            const { event, candidates, label } = decisions[i];
            try {
                let decision = results[i];
                if (!decision) {
                    // Once the run has ended, this event's own decision is refused (StoppedWaitingError), but the
                    // entries the batch's paid answer holds for the events after it are still stored.
                    if (!run.isCurrent()) continue;
                    decision = await decideOne(event, candidates, label);
                }
                await storeDecision(event, decision, label);
                finishEvent(event, decision);
            } catch (err) {
                finishEvent(event, null, err);
            }
        }
    };

    const batchesAtOnce = new CallQueue({ callsAtOnce: parallelCalls });
    await Promise.all(batches.map(batch => batchesAtOnce.run(() => runBatch(batch))));
    if (tally.finishedCount - tally.failedCount > 0) {
        invalidateStoryEventsCache(collectionId);
        _notifyLinksUpdated();
    }
    return tally;
}

/**
 * The link model's price per token, read only on manual OpenRouter (readOpenRouterModelPrice). Null otherwise; the
 * caller then shows tokens only.
 *
 * @param {object} settings
 * @returns {Promise<{input: number, output: number}|null>}
 */
export async function readLinkModelPrice(settings) {
    if ((settings.story_arc_link_provider || 'openrouter') !== 'openrouter') return null;
    return readOpenRouterModelPrice(settings.story_arc_link_model);
}

/**
 * A collection's stored events with their stored vectors, in timeline order, for decisions made from those vectors.
 * fetchPortableChunks takes no signal, so this read cannot be cancelled; a caller whose run ended during it
 * rechecks the run before using what it read.
 */
async function _readEventsWithVectors(collectionId, settings) {
    const chunks = await fetchPortableChunks(collectionId, settings);
    return inTimelineOrder(chunks
        .filter(chunk => chunk.metadata?.eventbase === true)
        .map(chunk => ({
            ...chunk.metadata,
            text: chunk.text,
            _hash: Number(chunk.hash),
            vector: Array.isArray(chunk.vector) ? Float32Array.from(chunk.vector) : null,
        })));
}

/**
 * What an event chooses links from: the earlier events nearest it by stored vector, and the latest before it.
 *
 * @param {object} event - With its stored vector
 * @param {object[]} orderedEvents - The collection's events, in timeline order
 * @returns {object[]}
 * @throws When the event's vector could not be read, as it would choose from recent events alone and count as decided
 */
function _candidatesFromStoredVectors(event, orderedEvents) {
    if (!event.vector) throw new Error('Its stored vector could not be read.');
    const earlierEvents = earlierEventsOf(event, orderedEvents);
    return mergeLinkCandidates(nearestByVector(event.vector, earlierEvents, LINK_NEAREST_COUNT), earlierEvents);
}

/**
 * The chat's collection in use and its stored events, or what stands in the way. StoryArc reads the collection in
 * use alone, from the one route every reader asks (collectionInUse): with none in use it has no events and no links,
 * and `noneInUse` holds the route's answer, for a caller to say why in its own words (D18 of
 * vectfox-multi-collection-per-chat.md).
 *
 * @param {object} settings
 * @returns {Promise<{problem: string, noneInUse?: object}|{collectionId: string, registryKey: string, name: string, events: object[]}>}
 */
export async function readChatStoryEvents(settings) {
    if (settings.vector_backend !== 'qdrant') return { problem: 'StoryArc links need the Qdrant backend.' };
    const inUse = collectionInUse(settings);
    const { collection } = inUse;
    if (!collection) {
        const why = noCollectionInUseText(inUse, 'StoryArc has no events or links here');
        return why ? { problem: why, noneInUse: inUse } : { problem: 'This chat has no EventBase collection yet.' };
    }
    const events = await listStoryEvents(collection.collectionId, settings);
    if (!events) return { problem: 'Could not read this chat\'s events. See the console.' };
    if (!events.length) return { problem: 'This chat has no stored events yet.' };
    return { collectionId: collection.collectionId, registryKey: collection.registryKey, name: collection.name, events };
}

/**
 * What a link pass on the current chat would do and cost, the name check before it included, for the StoryArc tab to
 * show first.
 *
 * @param {object} settings
 * @param {number} [parallelCalls] - Events decided at once, from the tab's Events at once
 * @returns {Promise<{problem: string, noneInUse?: object}|{collectionId: string, collectionName: string, coverage: object, allEstimate: object, undecidedEstimate: object, nameCheck: object|null, model: string}>}
 *   noneInUse: the chat has collections and none in use (collectionInUse), so the pass would send nothing; nameCheck:
 *   planNameCheck's answer
 */
export async function describeStoryLinkPass(settings, parallelCalls = parallelCallsOf(settings)) {
    const { problem, noneInUse, collectionId, registryKey, name, events } = await readChatStoryEvents(settings);
    if (problem) return noneInUse ? { problem, noneInUse } : { problem };
    const llmConnection = resolveStoryLinkLlmConfig(settings);
    if (!llmConnection.ok) return { problem: llmConnection.problem ?? `Set the link model and its provider's key or URL first (${llmConnection.reason}).` };
    const coverage = measureStoryLinkCoverage(events);
    const price = await readLinkModelPrice(settings);
    return {
        collectionId,
        collectionName: name,
        coverage,
        allEstimate: estimateStoryLinkPass(coverage.totalCount, price, parallelCalls),
        undecidedEstimate: estimateStoryLinkPass(coverage.totalCount - coverage.decidedCount, price, parallelCalls),
        // The model the calls really run on: a connection profile supplies its own, so the manual box (hidden on a
        // profile, and still holding the default) must not name the pass.
        nameCheck: planNameCheck({ collectionKey: registryKey, storedEvents: events, pricePerToken: price, settings, parallelCalls }),
        model: llmConnection.model,
    };
}

/**
 * How far the current chat's link pass has got, for the StoryArc tab's status line.
 *
 * @param {object} settings
 * @returns {Promise<{problem: string}|object>} the coverage, with the collection's name, or what stands in the way
 */
export async function readStoryLinkCoverage(settings) {
    const { problem, name, events } = await readChatStoryEvents(settings);
    return problem ? { problem } : { ...measureStoryLinkCoverage(events), collectionName: name };
}

/**
 * Link a collection's stored events, from the StoryArc tab or an automatic first pass, once the names no check has
 * sorted yet are sorted. A name left without an answer holds up no link (checkNamesBeforeLinks). Shows progress and a
 * Stop button. Its work waits for any link work already queued on the collection.
 *
 * @param {object} params
 * @param {string} params.collectionId - The collection whose cost was shown
 * @param {object} params.settings
 * @param {boolean} params.shouldRelinkDecided - true redoes every event; false only those no pass has decided
 * @param {number} [params.parallelCalls] - Events decided at once, from the tab's Events at once
 * @param {() => void} [params.onNamesSorted] - Called once names were asked about, before any event is linked
 * @returns {Promise<{decidedCount: number, failedCount: number, isStopped: boolean}>}
 */
export function runStoryLinkPass(params) {
    // The player's own pass clears any automatic retry wait and any step waiting for a generation to end.
    _clearAutoLinkRetry(params.collectionId, params.settings);
    _forgetDeferredAutoLink(params.collectionId);
    return _inLinkTurn(params.collectionId, () => _runStoryLinkPass(params));
}

/** runStoryLinkPass' work, in the collection's link turn. */
async function _runStoryLinkPass({ collectionId, settings, shouldRelinkDecided, parallelCalls = parallelCallsOf(settings), onNamesSorted = () => {} }) {
    const llmConnection = resolveStoryLinkLlmConfig(settings);
    if (!llmConnection.ok) throw new Error(llmConnection.problem ?? `StoryArc link model is not ready: ${llmConnection.reason}`);

    const run = startTimedRun({ name: 'StoryArc link pass', timeLimitMs: null });
    // The panel handle ties its updates, Stop and verdict to this run: another run that takes the panel since keeps
    // its own, and this pass never overwrites it.
    let panel = progressTracker.show('Linking story events', 0, 'Events', { unitLabel: 'Events' }) ?? progressTracker;
    panel.setCancelHandler(run.end);
    panel.updateProgress(0, 'Reading stored events and their vectors...');
    try {
        const events = await _readEventsWithVectors(collectionId, settings);
        const toLink = shouldRelinkDecided ? events : events.filter(event => !Array.isArray(event.story_links));
        // fetchPortableChunks takes no signal, so a Stop during that long read is only seen here: the data just
        // read is not used for any call or store once the run has ended.
        if (!run.isCurrent()) {
            log.lifecycle(`[VectFox-StoryArc] Link pass on ${collectionId}: 0 of ${toLink.length} events decided, 0 with links, 0 failed`);
            panel.complete(false, `Stopped by you: 0 of ${toLink.length} events decided, 0 with links, 0 failed. Press the button again to link the rest.`);
            return { decidedCount: 0, failedCount: 0, isStopped: true };
        }
        // Another run took the panel while the events were read: this pass ends quietly rather than take the panel,
        // its Stop or its verdict from the run the player is watching.
        if (typeof panel.isCurrent === 'function' && !panel.isCurrent()) {
            run.end();
            log.lifecycle(`[VectFox-StoryArc] Link pass on ${collectionId}: 0 of ${toLink.length} events decided, stopped as another run took the progress panel`);
            return { decidedCount: 0, failedCount: 0, isStopped: true };
        }

        const nameTally = await checkNamesBeforeLinks({ collectionId, storedEvents: events, llmConnection, settings, parallelCalls, run });
        if (nameTally) onNamesSorted();
        panel = progressTracker.show('Linking story events', toLink.length, 'Events', { unitLabel: 'Events' }) ?? progressTracker;
        panel.setCancelHandler(run.end);
        // A new count clears the panel, and why names were not sorted stays worth reading.
        nameTally?.problems.forEach(problem => panel.addError(problem));
        const { finishedCount, linkedCount, failedCount, droppedLinkCount, stopReason } = await _linkEvents({
            events: toLink,
            parallelCalls,
            findCandidates: event => _candidatesFromStoredVectors(event, events),
            collectionId,
            llmConnection,
            settings,
            run,
            onEventFailed: (event, err) => panel.addError(`Message ${event.source_window_start}: ${err?.message || err}`),
            onEventFinished: (tally) => {
                // The panel works out its speed and what is left from this count. Status goes last, since this call replaces it.
                panel.updateEmbeddingProgress(tally.finishedCount, toLink.length);
                panel.updateProgress(tally.finishedCount, `${tally.linkedCount} events linked, ${tally.failedCount} failed`);
            },
        });

        const decidedCount = finishedCount - failedCount;
        // An invalid model or a run of failures ends the run with its reason; Stop ends it with none.
        const isStopped = !run.isCurrent();
        const linkOutcome = `${decidedCount} of ${toLink.length} events decided, ${linkedCount} with links, ${failedCount} failed`
            + (droppedLinkCount ? `, ${droppedLinkCount} invalid links dropped` : '');
        const outcome = nameTally ? `${describeNameCheck(nameTally)}. ${linkOutcome}` : linkOutcome;
        const stop = nameTally?.isModelInvalid ? nameTally.stopReason : stopReason;
        const isWorkLeft = failedCount > 0 || (nameTally !== null && nameTally.sortedCount < nameTally.nameCount);
        log.lifecycle(`[VectFox-StoryArc] Link pass on ${collectionId}: ${outcome}${stop ? `. Stopped: ${stop}` : ''}`);
        if (stop) {
            panel.complete(false, `Stopped: ${stop} (${outcome})`);
        } else if (isStopped) {
            panel.complete(false, `Stopped by you: ${outcome}. Press the button again to link the rest.`);
        } else if (isWorkLeft) {
            panel.complete(false, `${outcome}. Press the button again to retry those.`);
        } else {
            panel.complete(true, outcome);
        }
        return { decidedCount, failedCount, isStopped };
    } catch (err) {
        panel.addError(err?.message || String(err));
        panel.complete(false, 'Link pass failed');
        throw err;
    } finally {
        panel.clearCancelHandler();
    }
}

/**
 * Give an ingestion run's new events their links. With Auto-link new events on (the default), new events get linked
 * even in a collection that has had no link pass yet, and a collection with more than NEW_EVENT_LINK_LIMIT undecided
 * events gets a full pass in the open, its cost shown and its Stop button. With auto-link off, only a collection that
 * has had a pass (shouldLinkNewEvents) links new events in the background; any other waits for Regenerate links, which
 * shows the cost first. With auto-link off it decides too the earliest older events left undecided,
 * UNDECIDED_CATCH_UP_LIMIT at most, so an event whose calls failed is tried again at the next run. Then it sorts the
 * new events' new names in a collection that has had a name check (checkNewNames); any other waits for Regenerate links,
 * which shows the cost first. Never throws, since ingestion has already succeeded, and a failed event stays undecided,
 * and a failed name unsorted, for the next run or the StoryArc button.
 *
 * The new events' vectors are read in one request and reused as each event's query vector (the text still feeds the
 * sparse/BM25 leg), so the step does not embed their text a second time; a missing, unreadable or other-model vector
 * falls back to the text search the step always used. R6's deterministic signals are logged for each event before its
 * call and never skip it (storyLinkShadowOf).
 *
 * @param {object} params
 * @param {string} params.collectionId
 * @param {string[]} params.newEventIds - `event_id` of each event this run stored
 * @param {object} params.settings
 * @returns {Promise<void>}
 */
export function linkNewStoryEvents(params) {
    // One link step at a time in a collection: the next lists its events once this one has stored its decisions, so an
    // event is never decided twice at once. Never rejects: callers fire it off without awaiting it, so the failure its
    // work catches, and anything thrown before that try (a malformed call, the turn queue), are logged here.
    try {
        return _inLinkTurn(params?.collectionId, () => _linkNewStoryEvents(params)).catch(error => {
            log.warn('[VectFox-StoryArc] Linking new events failed:', error);
        });
    } catch (error) {
        log.warn('[VectFox-StoryArc] Linking new events could not start:', error);
        return Promise.resolve();
    }
}

/**
 * The new events' stored vectors, read in one list request: the vectors just written for them, so each candidate
 * search reuses its event's vector instead of embedding the text again. A missing, unreadable or other-model vector is
 * left out, and the caller falls back to the text search for that event.
 *
 * @param {string} collectionId
 * @param {object[]} newEvents - The events this ingestion run stored
 * @param {object} settings - VectFox settings
 * @param {AbortSignal|null} [signal] - The link run's signal
 * @returns {Promise<Map<string, number[]>>} event_id → dense vector
 */
async function _readNewEventVectors(collectionId, newEvents, settings, signal = null) {
    const hashes = newEvents.map(event => event._hash).filter(hash => hash !== undefined && hash !== null);
    if (!hashes.length) return new Map();
    try {
        const listing = await listChunks(collectionId, settings, { hashes, includeVectors: true, limit: hashes.length, signal });
        const items = Array.isArray(listing?.items) ? listing.items : [];
        const itemByHash = new Map(items.map(item => [String(item?.hash ?? item?.metadata?.hash), item]));
        const index = embeddingIndexForVectors(settings);
        const vectors = new Map();
        for (const event of newEvents) {
            const item = itemByHash.get(String(event._hash));
            if (!item || !vectorMatchesEmbeddingIndex(item, index)) continue;
            const vector = denseVectorOf(item.vector);
            if (!Array.isArray(vector) || vector.length === 0 || !vector.every(Number.isFinite)) continue;
            vectors.set(event.event_id, vector);
        }
        return vectors;
    } catch (error) {
        log.warn(`[VectFox-StoryArc] Could not read the new events' stored vectors for ${collectionId}; their link candidates are searched from their text instead:`, error);
        return new Map();
    }
}

/** The similarity a candidate search's hit reports (eventSimilarityOf), or null when it reports none. */
function _hitSimilarityOf(hit) {
    if (!hit || typeof hit !== 'object') return null;
    if (typeof hit.vectorScore !== 'number' && typeof hit.score !== 'number') return null;
    const similarity = eventSimilarityOf(hit);
    return Number.isFinite(similarity) ? similarity : null;
}

/** linkNewStoryEvents' work, in its turn. It never throws. */
async function _linkNewStoryEvents(params) {
    try {
        const { collectionId, newEventIds: incomingIds, settings } = params ?? {};
        if (!isStoryArcActive(settings) || !Array.isArray(incomingIds) || !incomingIds.length) return;
        const autoLink = settings.story_arc_auto_link !== false;
        const parallelCalls = parallelCallsOf(settings);
        if (autoLink) {
            // A full pass that failed or was stopped waits before the next read pays for it again.
            const waitMs = _autoLinkRetryWaitMs(collectionId, settings);
            if (waitMs > 0) {
                log.verbose(`[VectFox-StoryArc] ${collectionId} waits ${Math.ceil(waitMs / 1000)}s after a failed or stopped automatic link step before trying again`);
                return;
            }
        }
        if (is_send_press) {
            // Auto-sync before a reply and the read after a message run inside a SillyTavern generation: automatic
            // linking waits for it, so no link call or full pass competes with the reply's own calls.
            _deferAutoLinkStep(collectionId, incomingIds, settings);
            return;
        }
        // A step deferred out of an earlier generation joins this one, so the events it waited with are linked too.
        const deferred = _deferredAutoLink.get(collectionId);
        const newEventIds = deferred ? [...new Set([...deferred.newEventIds, ...incomingIds])] : incomingIds;
        if (deferred) _forgetDeferredAutoLink(collectionId);
        // Without auto-link, a large batch waits for Regenerate links, which shows its cost first.
        if (!autoLink && newEventIds.length > NEW_EVENT_LINK_LIMIT) {
            toast.info(`${newEventIds.length} new events have no StoryArc links yet. Use the StoryArc tab to link them, where the cost is shown first.`, 'VectFox StoryArc');
            return;
        }
        const llmConnection = resolveStoryLinkLlmConfig(settings);
        if (!llmConnection.ok) {
            log.warn(`[VectFox-StoryArc] New events were not linked: ${llmConnection.problem ?? llmConnection.reason}`);
            return;
        }
        const events = await listStoryEvents(collectionId, settings);
        if (!events) return;
        const newIds = new Set(newEventIds);
        const newEvents = inTimelineOrder(events.filter(event => newIds.has(event.event_id)));
        const olderEvents = events.filter(event => !newIds.has(event.event_id));
        const undecided = inTimelineOrder(events.filter(event => !isDecided(event)));
        if (autoLink && undecided.length > NEW_EVENT_LINK_LIMIT) {
            // A first pass on a collection with no links, or a large backlog left by failed calls, runs in the open:
            // its cost is shown and the progress panel's Stop ends it. A new chat no longer waits for the button.
            await _autoLinkPass({ collectionId, settings, llmConnection, undecidedCount: undecided.length, parallelCalls });
            return;
        }
        // No Stop button: only an invalid model or a run of failures ends it, and the same signal then cancels a
        // candidates search or link call still in flight in a parallel batch.
        const run = startTimedRun({ name: 'StoryArc links of new events', timeLimitMs: null });
        if (!autoLink && !shouldLinkNewEvents(olderEvents)) {
            log.verbose(`[VectFox-StoryArc] ${collectionId} has had no link pass, so its ${newEvents.length} new events wait for Regenerate links`);
            await checkNewNames({ collectionId, newEvents, storedEvents: events, llmConnection, settings, run });
            return;
        }
        const eventsToLink = autoLink
            ? undecided
            : inTimelineOrder([...inTimelineOrder(olderEvents.filter(event => !isDecided(event))).slice(0, UNDECIDED_CATCH_UP_LIMIT), ...newEvents]);
        if (!eventsToLink.length) {
            if (autoLink) _clearAutoLinkRetry(collectionId, settings);
            await checkNewNames({ collectionId, newEvents, storedEvents: events, llmConnection, settings, run });
            return;
        }
        const ordered = inTimelineOrder(events);
        const eventByHash = new Map(events.map(event => [event._hash, event]));
        // The vectors were just stored with these events, so one list request spares each search an embedding.
        const vectorsByEventId = await _readNewEventVectors(collectionId, newEvents, settings, run.signal);
        const { finishedCount, failedCount, stopReason } = await _linkEvents({
            events: eventsToLink,
            parallelCalls,
            run,
            findCandidates: async (event) => {
                const earlierEvents = earlierEventsOf(event, ordered);
                // Link candidates are not retrieval, so no similarity threshold cuts them.
                // The search ranks the whole collection, and an event left undecided for long has many later ones.
                const poolSize = Math.min(NEW_EVENT_POOL_LIMIT, Math.max(NEW_EVENT_POOL_SIZE, ordered.length - earlierEvents.length + LINK_NEAREST_COUNT));
                // A new event searches with the vector just stored for it; its text still rides along for the sparse
                // (BM25) leg. An older event, or one whose vector was missing, unreadable or another model's, searches
                // from its text exactly as before.
                const queryVector = newIds.has(event.event_id) ? vectorsByEventId.get(event.event_id) ?? null : null;
                const found = earlierEvents.length
                    ? await searchEventCollection(collectionId, event.text, poolSize, settings, { queryVector, threshold: 0, signal: run.signal })
                    : { hashes: [], metadata: [] };
                const hashes = found.hashes ?? [];
                const nearest = hashes
                    .map(hash => eventByHash.get(Number(hash)))
                    .filter(hit => hit && hit.source_window_start < event.source_window_start)
                    .slice(0, LINK_NEAREST_COUNT);
                // The search's reported similarity rides along for the R6 shadow (storyLinkShadowOf); it is no part of
                // the prompt, the candidates or their order.
                const similarityByHash = new Map();
                hashes.forEach((hash, i) => {
                    const similarity = _hitSimilarityOf(found.metadata?.[i]);
                    if (similarity !== null) similarityByHash.set(Number(hash), similarity);
                });
                return mergeLinkCandidates(nearest, earlierEvents).map(candidate => {
                    const similarity = similarityByHash.get(Number(candidate._hash));
                    return similarity === undefined ? candidate : { ...candidate, _similarity: similarity };
                });
            },
            collectionId,
            llmConnection,
            settings,
            onEventFailed: (event, err) => log.warn(`[VectFox-StoryArc] The event at message ${event.source_window_start} was not linked:`, err),
        });
        if (autoLink) {
            _recordAutoLinkOutcome(collectionId, {
                decidedCount: finishedCount - failedCount,
                failedCount,
                isStopped: stopReason !== '',
            }, settings);
        }
        if (failedCount) {
            log.warn(`[VectFox-StoryArc] ${failedCount} of ${eventsToLink.length} events were not linked${stopReason ? `, and linking stopped: ${stopReason}` : ''}. The next run tries them again, or the StoryArc tab's button.`);
        }
        await checkNewNames({ collectionId, newEvents, storedEvents: events, llmConnection, settings, run });
    } catch (err) {
        log.warn('[VectFox-StoryArc] Linking new events, or sorting their names, failed:', err);
    }
}

/**
 * A collection's full link pass from the background link step: its cost is shown in a toast and the progress panel's
 * Stop ends it. Runs inside the collection's link turn.
 *
 * @param {{collectionId: string, settings: object, llmConnection: object, undecidedCount: number, parallelCalls?: number}} params
 * @returns {Promise<void>}
 */
async function _autoLinkPass({ collectionId, settings, llmConnection, undecidedCount, parallelCalls = parallelCallsOf(settings) }) {
    if (progressTracker.hasActiveRun?.()) {
        // Another run holds the panel and its Stop: automatic linking leaves them alone and tries at the next read.
        log.verbose(`[VectFox-StoryArc] ${collectionId}: automatic linking waits while another run holds the progress panel`);
        return;
    }
    const price = await readLinkModelPrice(settings);
    const estimate = estimateStoryLinkPass(undecidedCount, price, parallelCalls);
    const cost = estimate.costUsd === null ? 'price unknown' : `about $${estimate.costUsd.toFixed(2)}`;
    toast.info(
        `StoryArc is linking ${counted(undecidedCount, 'event')} automatically on ${llmConnection.model || 'the link model'} (${cost}). Stop in the progress panel to cancel.`,
        'VectFox StoryArc',
        { timeOut: 12000 },
    );
    try {
        const result = await _runStoryLinkPass({ collectionId, settings, shouldRelinkDecided: false, parallelCalls });
        _recordAutoLinkOutcome(collectionId, result, settings);
        return result;
    } catch (err) {
        // A pass that failed before its run began still waits before the next automatic try.
        _rememberAutoLinkRetry(collectionId, settings);
        throw err;
    }
}

/**
 * Start the first link pass when the StoryArc page shows a collection with no event decided, if Auto-link new events
 * is on. Runs at most once per collection per page load and never while a link step is already under way; the pass
 * shows its cost and a Stop button, and a failed pass leaves the button for the player.
 *
 * @param {object} settings
 * @param {{parallelCalls?: number}} [options] - parallelCalls: events decided at once, from the page's Events at once;
 *   the saved Events at once setting by default
 * @returns {Promise<{started: boolean, decidedCount?: number, failedCount?: number, isStopped?: boolean}>}
 */
export async function autoLinkFirstPass(settings, { parallelCalls = parallelCallsOf(settings) } = {}) {
    if (!isStoryArcActive(settings) || settings.story_arc_auto_link === false || is_send_press) return { started: false };
    const { problem, collectionId, events } = await readChatStoryEvents(settings);
    if (problem || !collectionId) return { started: false };
    const coverage = measureStoryLinkCoverage(events);
    if (coverage.totalCount === 0 || coverage.decidedCount > 0) return { started: false };
    if (_autoLinkAttempted.has(collectionId) || _linkTurns.has(collectionId) || _autoLinkRetryWaitMs(collectionId, settings) > 0) return { started: false };
    if (progressTracker.hasActiveRun?.()) return { started: false };
    const llmConnection = resolveStoryLinkLlmConfig(settings);
    if (!llmConnection.ok) return { started: false };
    _autoLinkAttempted.add(collectionId);
    _forgetDeferredAutoLink(collectionId);
    const price = await readLinkModelPrice(settings);
    const estimate = estimateStoryLinkPass(coverage.totalCount, price, parallelCalls);
    const cost = estimate.costUsd === null ? 'price unknown' : `about $${estimate.costUsd.toFixed(2)}`;
    toast.info(
        `StoryArc is linking ${counted(coverage.totalCount, 'event')} automatically on ${llmConnection.model || 'the link model'} (${cost}). Stop in the progress panel to cancel.`,
        'VectFox StoryArc',
        { timeOut: 12000 },
    );
    const result = await runStoryLinkPass({ collectionId, settings, shouldRelinkDecided: false, parallelCalls });
    _recordAutoLinkOutcome(collectionId, result, settings);
    return { started: true, ...result };
}

/**
 * After a stretch of the chat is read again (eventbase-read-range-again.md): link every new event it stored, with no
 * limit, then decide again each event that held a link to an event the run replaced, the new events among its
 * candidates (its D3), and last sort the new events' new names (checkNewNames). Each of the two link steps has the
 * progress panel to itself, under the title the caller gives it, with its own count, and the caller gives the verdict.
 * Decisions run in parallel, each stored as it finishes, so a stop keeps the work done, and an event that failed or was
 * not reached stays undecided for the StoryArc tab's button. All three are one run with no time limit, which the
 * reading's Stop ends as well as an invalid model or a run of failures: no decision starts after it, and the step it
 * ended leaves the next ones undone.
 *
 * @param {object} params
 * @param {string} params.collectionId
 * @param {string[]} params.newEventIds - event_id of each event the run stored
 * @param {string[]} params.eventIdsWithMovedLinks - event_id of each event that held a link to a replaced event
 * @param {object} params.settings
 * @param {AbortSignal} params.signal - The reading's Stop
 * @param {{newEvents: string, movedLinks: string}} params.stepTitles - The progress panel's title for each step
 * @param {{panel?: object|null, onPanel?: Function}|null} [params.progressSink] - The reading's progress panel handle, so
 *   its link steps and the verdict that follows drive the panel through the same run handle
 * @returns {Promise<{newEvents: object, movedLinks: object}>} each step's tally: total, finishedCount, linkedCount,
 *   failedCount, droppedLinkCount and stopReason
 * @throws When the link model is not ready, or the collection's events cannot be read
 */
export function linkEventsReadAgain(params) {
    // One link work at a time in a collection: the events are read after any pass already queued, and the auto first
    // pass cannot start while a read again holds the turn.
    return _inLinkTurn(params.collectionId, () => _linkEventsReadAgain(params));
}

/** linkEventsReadAgain' work, in the collection's link turn. */
async function _linkEventsReadAgain({ collectionId, newEventIds, eventIdsWithMovedLinks, settings, signal, stepTitles, progressSink = null }) {
    const llmConnection = resolveStoryLinkLlmConfig(settings);
    if (!llmConnection.ok) throw new Error(llmConnection.problem ?? `StoryArc link model is not ready: ${llmConnection.reason}`);
    const events = await _readEventsWithVectors(collectionId, settings);
    const newIds = new Set(newEventIds);
    const movedIds = new Set(eventIdsWithMovedLinks);
    const steps = [
        { key: 'newEvents', toLink: events.filter(event => newIds.has(event.event_id)) },
        { key: 'movedLinks', toLink: events.filter(event => movedIds.has(event.event_id) && !newIds.has(event.event_id)) },
    ];
    const run = startRunWithin(signal, 'StoryArc links after reading again');
    const tallies = {};
    for (const { key, toLink } of steps) {
        if (!run.isCurrent()) {
            tallies[key] = { total: toLink.length, finishedCount: 0, linkedCount: 0, failedCount: 0, droppedLinkCount: 0, stopReason: '' };
            continue;
        }
        const panel = progressTracker.show(stepTitles[key], toLink.length, 'Events', { unitLabel: 'Events' }) ?? progressTracker;
        if (progressSink) {
            progressSink.panel = panel;
            progressSink.onPanel?.(panel);
        }
        const tally = await _linkEvents({
            events: toLink,
            parallelCalls: parallelCallsOf(settings),
            findCandidates: event => _candidatesFromStoredVectors(event, events),
            collectionId,
            llmConnection,
            settings,
            run,
            onEventFailed: (event, err) => panel.addError(`Message ${event.source_window_start}: ${err?.message || err}`),
            onEventFinished: (stepTally) => {
                panel.updateEmbeddingProgress(stepTally.finishedCount, toLink.length);
                panel.updateProgress(stepTally.finishedCount, `${stepTally.linkedCount} events linked, ${stepTally.failedCount} failed`);
            },
        });
        tallies[key] = { total: toLink.length, ...tally };
        log.lifecycle(`[VectFox-StoryArc] ${stepTitles[key]} on ${collectionId}: ${tally.finishedCount - tally.failedCount} of ${toLink.length} decided, ${tally.failedCount} failed${tally.stopReason ? `. Stopped: ${tally.stopReason}` : ''}`);
    }
    await checkNewNames({ collectionId, newEvents: steps[0].toLink, storedEvents: events, llmConnection, settings, run });
    return tallies;
}

/** A collection's stored events, for its links to be saved, matched against a file or deleted. */
async function _readCollectionEvents(collectionId, settings) {
    const events = await listStoryEvents(collectionId, settings);
    if (!events) throw new Error('Could not read this collection\'s events. See the console.');
    return events;
}

/**
 * A collection's links as a file of their own.
 *
 * @param {{id: string, name: string}} collection
 * @param {object} settings
 * @returns {Promise<object>} the file, whose `events` is empty when no event is decided
 */
export async function buildCollectionLinksFile(collection, settings) {
    const events = await _readCollectionEvents(collection.id, settings);
    return buildStoryLinksFile(events, collection, exportFileHeader());
}

/**
 * What a links file would write to a collection, without writing it.
 *
 * @param {unknown} file - Parsed JSON
 * @param {string} collectionId
 * @param {object} settings
 * @returns {Promise<object>} the plan from planStoryLinkWrites
 */
export async function planStoryLinksImport(file, collectionId, settings) {
    const linksByEventId = readStoryLinksFile(file);
    return planStoryLinkWrites(linksByEventId, await _readCollectionEvents(collectionId, settings));
}

/**
 * What deleting a collection's links would write, without writing it.
 *
 * @param {string} collectionId
 * @param {object} settings
 * @returns {Promise<{event: object, links: null}[]>} one write per decided event, from planStoryLinkDeletes
 */
export async function planStoryLinksDelete(collectionId, settings) {
    return planStoryLinkDeletes(await _readCollectionEvents(collectionId, settings));
}

/** How the progress window and the log name each kind of links write. */
const LINKS_IMPORT_WORDING = Object.freeze({ title: 'Importing StoryArc links', logName: 'Links import', doneWord: 'written', retry: 'Import the file again' });
const LINKS_DELETE_WORDING = Object.freeze({ title: 'Deleting StoryArc links', logName: 'Links delete', doneWord: 'cleared', retry: 'Press Delete links again' });
const LINKS_MOVE_WORDING = Object.freeze({ title: 'Moving StoryArc links', logName: 'Links move', doneWord: 'moved', retry: 'No event was removed. Press Compact collection again' });

/**
 * Store each write's links on its event, a few at a time. Shows progress and a Stop
 * button. Each event stores as it finishes, so a stopped run keeps its work, and
 * running it again finishes it. The writes are a run with no time limit
 * (src/shared/timed-run.js), which Stop or a run of failures ends: no write starts
 * after it.
 *
 * @param {{event: object, links: object[]|null}[]} writes
 * @param {string} collectionId
 * @param {object} settings
 * @param {{title: string, logName: string, doneWord: string, retry: string}} wording
 * @returns {Promise<{writtenCount: number, failedCount: number, isStopped: boolean}>}
 */
async function _storeLinksOnEvents(writes, collectionId, settings, wording) {
    const run = startTimedRun({ name: `StoryArc ${wording.logName.toLowerCase()}`, timeLimitMs: null });
    let stopReason = '';
    let writtenCount = 0;
    let failedCount = 0;
    let consecutiveFailures = 0;
    // The panel handle ties the writes' numbers, Stop and verdict to this run; another run that takes the panel since
    // keeps its own.
    const panel = progressTracker.show(wording.title, writes.length, 'Events', { unitLabel: 'Events' }) ?? progressTracker;
    panel.setCancelHandler(run.end);
    const storeInTurn = async ({ event, links }) => {
        if (!run.isCurrent()) return;
        try {
            await tryTwice(() => _storeEventLinks(collectionId, event, links, settings), `The event at message ${event.source_window_start}: storing its links`, run);
            writtenCount++;
            consecutiveFailures = 0;
        } catch (err) {
            // A second attempt the run's end refused sent nothing: the event stays unwritten for a later run,
            // counted neither written nor failed, as for a decision the end kept from starting.
            if (err instanceof StoppedWaitingError) return;
            failedCount++;
            consecutiveFailures++;
            panel.addError(`Message ${event.source_window_start}: ${err?.message || err}`);
            if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
                stopReason = `${MAX_CONSECUTIVE_FAILURES} events failed in a row. Last error: ${err?.message || err}`;
                run.end();
            }
        }
        panel.updateEmbeddingProgress(writtenCount + failedCount, writes.length);
        panel.updateProgress(writtenCount + failedCount, `${writtenCount} events ${wording.doneWord}, ${failedCount} failed`);
    };
    const writesAtOnce = new CallQueue({ callsAtOnce: LINK_WRITES_AT_ONCE });
    try {
        await Promise.all(writes.map(write => writesAtOnce.run(() => storeInTurn(write))));
        if (writtenCount > 0) {
            invalidateStoryEventsCache(collectionId);
            _notifyLinksUpdated();
        }
        const isStopped = !run.isCurrent();
        const outcome = `${writtenCount} of ${writes.length} events ${wording.doneWord}, ${failedCount} failed`;
        log.lifecycle(`[VectFox-StoryArc] ${wording.logName} on ${collectionId}: ${outcome}${stopReason ? `. Stopped: ${stopReason}` : ''}`);
        if (stopReason) {
            panel.complete(false, `Stopped: ${stopReason} (${outcome})`);
        } else if (isStopped) {
            panel.complete(false, `Stopped by you: ${outcome}. ${wording.retry} to finish.`);
        } else if (failedCount > 0) {
            panel.complete(false, `${outcome}. ${wording.retry} to retry those.`);
        } else {
            panel.complete(true, outcome);
        }
        return { writtenCount, failedCount, isStopped };
    } finally {
        panel.clearCancelHandler();
    }
}

/**
 * Store a links import's links on their events.
 *
 * @param {{event: object, links: object[]}[]} writes - From planStoryLinksImport
 * @param {string} collectionId
 * @param {object} settings
 * @returns {Promise<{writtenCount: number, failedCount: number, isStopped: boolean}>}
 */
export function writeImportedStoryLinks(writes, collectionId, settings) {
    _clearAutoLinkRetry(collectionId, settings);
    return _inLinkTurn(collectionId, () => _storeLinksOnEvents(writes, collectionId, settings, LINKS_IMPORT_WORDING));
}

/**
 * Delete a collection's links, leaving each event undecided. Its events stay as they are.
 *
 * @param {{event: object, links: null}[]} writes - From planStoryLinksDelete
 * @param {string} collectionId
 * @param {object} settings
 * @returns {Promise<{writtenCount: number, failedCount: number, isStopped: boolean}>}
 */
export function deleteStoryLinks(writes, collectionId, settings) {
    _clearAutoLinkRetry(collectionId, settings);
    return _inLinkTurn(collectionId, () => _storeLinksOnEvents(writes, collectionId, settings, LINKS_DELETE_WORDING));
}

/**
 * Point the links that go to events Compact collection removes at the events that stay. It runs before any event
 * goes, so a stopped or failed move removes nothing.
 *
 * @param {{event: object, links: object[]}[]} writes - The plan's linkMoves, from planCompaction
 * @param {string} collectionId
 * @param {object} settings
 * @returns {Promise<{writtenCount: number, failedCount: number, isStopped: boolean}>}
 */
export function moveStoryLinks(writes, collectionId, settings) {
    _clearAutoLinkRetry(collectionId, settings);
    return _inLinkTurn(collectionId, () => _storeLinksOnEvents(writes, collectionId, settings, LINKS_MOVE_WORDING));
}
