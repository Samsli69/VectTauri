/**
 * ============================================================================
 * STORY ARC JOBS
 * ============================================================================
 * What StoryArc's jobs outside a reply share: a link pass, a name check and an import, a
 * deletion or a move of links. Each works through many items, such as events, several at
 * once, in a run with no time limit (src/shared/timed-run.js) that Stop ends. A call on
 * the link model waits its turn on the model's connection, and work that fails is tried
 * once more. A reply's own calls are steps of the reply's run instead (agentic-retrieval.js).
 * ============================================================================
 */

import { CallQueue, StoppedWaitingError } from '../../shared/call-queue.js';
import { isInvalidModelConfigError, notifyInvalidModel } from '../../shared/model-config-notifier.js';
import { isAuthFailure, isBudgetFailure, isNonRetryableFailure } from '../../shared/non-retryable-error.js';
import { progressTracker } from '../../shared/progress-tracker.js';
import { resolveStoryArcMaxTokens } from '../../shared/retrieval-budget.js';
import { startTimedRun } from '../../shared/timed-run.js';
import { log } from '../../sillytavern/log.js';
import { LLM_CALL_FEATURES, modelCallQueueOf } from '../llm-provider/index.js';
import { callLlmForJson } from './agentic-retrieval.js';

/** A thinking model's slowest calls took over 200 seconds on one link pass, and a failed call gets one more try. */
const CALL_TIMEOUT_MS = 180000;
const ATTEMPTS = 2;
/** This many failures in a row mean the model, the connection or the database is down, so a job stops rather than failing every item. */
const MAX_CONSECUTIVE_FAILURES = 10;

/**
 * Start a job that is part of a larger one, as a run with no time limit: the larger one's end ends it too, also when
 * that came first.
 *
 * @param {AbortSignal} signal - The larger job's
 * @param {string} name - This part, in the user's words
 * @returns {import('../../shared/timed-run.js').TimedRun}
 */
export function startRunWithin(signal, name) {
    const run = startTimedRun({ name, timeLimitMs: null });
    if (signal.aborted) run.end();
    else signal.addEventListener('abort', run.end, { once: true });
    return run;
}

/**
 * Ask the link model for a JSON answer, in the call's turn on the model's connection. The run's signal ends the wait for
 * the turn, and refuses the call once the run has ended (StoppedWaitingError); a call that started runs on, so its
 * answer is kept.
 *
 * @param {object} params
 * @param {string} params.systemPrompt
 * @param {string} params.userMessage
 * @param {string} params.contextLabel - The job, for an error and the log
 * @param {object} params.llmConnection - From resolveStoryLinkLlmConfig
 * @param {object} params.settings
 * @param {AbortSignal} params.signal - The job's run's
 * @returns {Promise<any>} the parsed answer
 */
export function askLinkModel({ systemPrompt, userMessage, contextLabel, llmConnection, settings, signal }) {
    return modelCallQueueOf(llmConnection).run(() => callLlmForJson({
        systemPrompt,
        userMessage,
        llmConnection,
        timeoutMs: CALL_TIMEOUT_MS,
        maxTokens: resolveStoryArcMaxTokens(settings),
        contextLabel,
        feature: LLM_CALL_FEATURES.storyArc,
        signal,
    }), { signal });
}

/**
 * Whether a failure means every call would meet the same refusal: a wrong model, a refused key or authorization, or an
 * exhausted budget. A request the provider refused (400/404/422) does not: one item's refusal says nothing of the others.
 * @param {unknown} error
 * @returns {boolean}
 */
export function stopsJobRun(error) {
    return isInvalidModelConfigError(error) || isAuthFailure(error) || isBudgetFailure(error);
}

/**
 * Run `work`, trying once more after a failure, unless the failure is one no retry can change (isNonRetryableFailure:
 * wrong model or configuration, refused key or authorization, exhausted budget, 400/404/422, or an abort while the
 * run's signal is aborted), or the call never started as its run had ended (StoppedWaitingError), which sent nothing. A
 * run, when given, is rechecked before the second attempt: work the queue holds carries no signal of its own, so
 * without the recheck a stopped job would try again after abandon. The first attempt is never refused this way, so an
 * answer already paid for is still used.
 *
 * @template T
 * @param {() => Promise<T>} work
 * @param {string} description - What failed, for the log
 * @param {import('../../shared/timed-run.js').TimedRun} [run]
 * @returns {Promise<T>} what `work` returned
 * @throws the last error
 */
export async function tryTwice(work, description, run = null) {
    let lastError;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
        if (attempt > 1 && run && !run.isCurrent()) throw new StoppedWaitingError(run.signal);
        try {
            return await work();
        } catch (err) {
            lastError = err;
            if (isNonRetryableFailure(err, run?.signal) || err instanceof StoppedWaitingError) break;
            log.warn(`[VectFox-StoryArc] ${description} failed on attempt ${attempt} of ${ATTEMPTS}:`, err);
        }
    }
    throw lastError;
}

/**
 * Do a job's work on each item, `itemsAtOnce` at a time, until every item is done or the run ends. A failure every call
 * would meet (stopsJobRun: an invalid model, a refused key or an exhausted budget), which reports an invalid model or
 * the refused key's message once, or a run of failures ends the run. Once the run has ended, no item starts, and one whose call the
 * end kept from starting counts neither finished nor failed, as it sent nothing.
 *
 * @template T
 * @param {object} job
 * @param {T[]} job.items
 * @param {string} job.itemsName - What the items are, in the user's words: "events"
 * @param {number} job.itemsAtOnce
 * @param {import('../../shared/timed-run.js').TimedRun} job.run
 * @param {(item: T) => Promise<unknown>} job.work
 * @param {(item: T, err: Error) => void} job.onItemFailed
 * @param {(tally: {finishedCount: number, failedCount: number, stopReason: string}) => void} [job.onItemFinished] -
 *   After each item, done or failed
 * @returns {Promise<{finishedCount: number, failedCount: number, stopReason: string, isModelInvalid: boolean}>}
 *   stopReason is '' unless a failure every call would meet (isModelInvalid) or a run of failures ended the run
 */
export async function workThroughItems({ items, itemsName, itemsAtOnce, run, work, onItemFailed, onItemFinished = () => {} }) {
    const tally = { finishedCount: 0, failedCount: 0, stopReason: '', isModelInvalid: false };
    let consecutiveFailures = 0;
    const stopWith = (reason) => {
        tally.stopReason = reason;
        run.end();
    };
    const workInTurn = async (item) => {
        if (!run.isCurrent()) return;
        try {
            await work(item);
            consecutiveFailures = 0;
        } catch (err) {
            if (err instanceof StoppedWaitingError) return;
            tally.failedCount++;
            consecutiveFailures++;
            onItemFailed(item, err);
            if (stopsJobRun(err)) {
                // The player is told once, even with several items in flight, and nothing starts after the run ends.
                tally.isModelInvalid = true;
                if (run.isCurrent()) notifyInvalidModel(err.message);
                stopWith(err.message);
            } else if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
                stopWith(`${MAX_CONSECUTIVE_FAILURES} ${itemsName} failed in a row. Last error: ${err?.message || err}`);
            }
        }
        tally.finishedCount++;
        onItemFinished(tally);
    };
    const itemsInTurn = new CallQueue({ callsAtOnce: itemsAtOnce });
    await Promise.all(items.map(item => itemsInTurn.run(() => workInTurn(item))));
    return tally;
}

/**
 * End a job's progress panel with how it went: green only when it did all of its work.
 *
 * @param {object} end
 * @param {string} end.outcome - What it did
 * @param {string} end.stopReason - Why it ended its run, '' when it did not
 * @param {boolean} end.isStopped - Its run has ended: with no stopReason, by Stop
 * @param {boolean} end.isWorkLeft - Some of its work failed
 * @param {string} end.hintWhenStopped - What to do about the work it did not reach
 * @param {string} end.hintWhenFailed - What to do about the work that failed
 */
export function showJobEnd({ outcome, stopReason, isStopped, isWorkLeft, hintWhenStopped, hintWhenFailed }) {
    if (stopReason) progressTracker.complete(false, `Stopped: ${stopReason} (${outcome})`);
    else if (isStopped) progressTracker.complete(false, `Stopped by you: ${outcome}. ${hintWhenStopped}`);
    else if (isWorkLeft) progressTracker.complete(false, `${outcome}. ${hintWhenFailed}`);
    else progressTracker.complete(true, outcome);
}
