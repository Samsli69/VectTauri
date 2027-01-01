/**
 * ============================================================================
 * CORE VECTOR API CLIENT
 * ============================================================================
 * Abstraction layer for vector operations.
 * Routes to different backends: ST's Vectra API (Standard) or Qdrant.
 *
 * Functions:
 * - getSavedHashes() - GET existing hashes from a collection
 * - insertVectorItems() - POST embeddings to backend
 * - queryCollection() - POST query to find similar vectors
 * - queryMultipleCollections() - POST query across multiple collections
 * - getQueryVectors() - several query texts embedded in one request, for searchCollectionsTogether
 * - searchCollectionsTogether() - one fused search over several collections of one shared Qdrant collection, in one request
 * - deleteVectorItems() - DELETE specific hashes
 * - purgeVectorIndex() - DELETE entire collection
 * - purgeAllVectorIndexes() - DELETE all collections
 *
 * @author Base: Cohee#1207 | VectFox: Backend abstraction
 * ============================================================================
 */

import { getRequestHeaders } from '../../sillytavern/requests.js';
// No key is read here: every embedding key is resolved on SillyTavern's server,
// from its own key lists for the manual providers and, on a llama.cpp, KoboldCPP
// or Custom profile, by Similharity from the key ID the backend's request names.
import { getBackend, getBackendForCollection, invalidateBackendHealth, recordQuery, recordInsert, recordDelete, recordError } from './backend-registry.js';
import { resolveBackendForCollection } from '../../shared/collection-ids.js';
import { getModelFromSettings, resolveEmbeddingProfile, resolveProviderApiUrl } from '../embedding/index.js';
import { qdrantTarget } from './qdrant-target.js';
import { isNonRetryableFailure } from '../../shared/non-retryable-error.js';
import { readErrorBody } from '../../shared/server-error-text.js';
import { createInsertAttemptBudget, insertAttemptBudgetExhaustedError, insertAttemptBudgetOf } from '../../shared/insert-attempt-budget.js';
import {
    getOverfetchAmount,
    applyBM25Scoring,
    stemToken,
    extractQueryKeywords,
    RETRIEVAL_KEYWORD_LEVELS,
    isCJKToken,
} from '../keyword-search/index.js';
import { hybridSearch } from './hybrid-search.js';
import { embeddingFromCacheOr, embeddingsFromCacheOr } from './embedding-cache.js';
import { invalidateCoreFactsCache } from '../../shared/core-facts-cache.js';
import { log } from '../../sillytavern/log.js';

/**
 * Lazy + best-effort corpus-IDF stats bookkeeping for the chunk-write paths.
 *
 * Insert / delete only count their writes: the cached stats keep being
 * served stale until the dirty threshold trips a background rebuild (see
 * corpus-stats.js). Purge still clears the entry outright. Any failure here
 * must NOT break the write — worst case is stale IDF until the next page
 * reload. Dynamic import keeps the corpus-stats module load deferred to
 * when it's actually needed.
 */
async function _noteCorpusStatsWrites(collectionId, count) {
    if (!collectionId || !count) return;
    try {
        const mod = await import('./corpus-stats.js');
        mod.noteCorpusStatsWrites(collectionId, count);
    } catch (err) {
        log.warn(`[CorpusStats] Failed to note writes for ${collectionId}:`, err);
    }
}

async function _clearCorpusStats(collectionId, reason) {
    if (!collectionId) return;
    try {
        const mod = await import('./corpus-stats.js');
        mod.clearCorpusStatsCache(collectionId);
        log.verbose(`[CorpusStats] Invalidated cache for ${collectionId} (${reason})`);
    } catch (err) {
        log.warn(`[CorpusStats] Cache invalidation failed for ${collectionId}:`, err);
    }
}
import { retry, retryAfterMsOf } from '../../shared/retry.js';
import { CallQueue } from '../../shared/call-queue.js';
import { extension_settings } from '../../sillytavern/settings.js';
import { waitUnlessAborted } from '../../shared/abortable-wait.js';
import {
    RETRY_MAX_ATTEMPTS,
    RETRY_INITIAL_DELAY_MS,
    RETRY_MAX_DELAY_MS,
    RETRY_BACKOFF_MULTIPLIER
} from '../../shared/constants.js';

/**
 * VEC-33: Wrapper for backend operations that invalidates health cache on error
 * @param {Function} operation - Async function that performs the backend operation
 * @param {object} settings - Settings object (used to determine backend name)
 * @returns {Promise<any>} Result of the operation
 * @throws {Error} Re-throws the original error after invalidating cache
 */
async function withHealthInvalidation(operation, settings) {
    try {
        return await operation();
    } catch (error) {
        // Invalidate health cache for the backend that failed
        const backendName = settings?.vector_backend || 'standard';
        invalidateBackendHealth(backendName, error);
        throw error;
    }
}

/** @type {Map<string, CallQueue>} */
const embeddingQueueByConnection = new Map();

/**
 * The queue an embedding connection's inserts wait their turn in, each request one call of the embedding API rate limit
 * of Core → Embedding (rate_limit_calls per rate_limit_interval seconds, 0: no limit), which holds on each connection
 * apart: the embedding provider, and its SillyTavern connection profile when it has one.
 * @param {object} settings - VectFox settings
 * @returns {CallQueue}
 */
function embeddingCallQueueOf(settings) {
    const key = [settings.embedding_provider, settings.embedding_connection_profile_id].filter(Boolean).join(' profile ');
    let queue = embeddingQueueByConnection.get(key);
    if (!queue) {
        queue = new CallQueue({
            limitsOf: () => ({
                callsPerWindow: extension_settings.vecttauri?.rate_limit_calls || 0,
                windowSeconds: extension_settings.vecttauri?.rate_limit_interval || 60,
            }),
            onWindowFull: (waitMs, waitingCount) => log.verbose(`VectFox: the embedding rate limit is reached on ${key}: `
                + `${waitingCount} request(s) wait, the first for ${Math.ceil(waitMs / 1000)} s`),
        });
        embeddingQueueByConnection.set(key, queue);
    }
    return queue;
}

/**
 * Helper to batch array into chunks
 * @template T
 * @param {T[]} array
 * @param {number} size
 * @returns {T[][]}
 */
function chunkArray(array, size) {
    const chunks = [];
    for (let i = 0; i < array.length; i += size) {
        chunks.push(array.slice(i, i + size));
    }
    return chunks;
}

/** A provider's rate limit, by its status or its words: Similharity carries an embedding provider's 429 inside a 500. */
const RATE_LIMIT_SIGNAL = /\b429\b|rate.?limit|too many requests/i;

/**
 * @param {unknown} error
 * @returns {boolean} whether the error says a provider refused the request for its rate limit
 */
const isRateLimited = error => RATE_LIMIT_SIGNAL.test(String(error?.message ?? error ?? ''));

/**
 * callWithHedge — fire a duplicate request after a threshold to dodge connection-level
 * routing stalls on multi-upstream embedding providers (OpenRouter, SiliconFlow behind
 * the vllm slot, etc.). Race-first-wins via Promise — whoever finishes first settles.
 *
 * Why it works: routing affinity at OpenRouter and similar gateways is per-HTTP-connection.
 * Once your traffic lands on a stuck upstream, the SAME request stays stuck until ST's
 * 120s timeout fires. A NEW connection at t=15s gets a fresh routing decision and often
 * lands on a healthy upstream: an attempt that hung for 120s has succeeded in 1.1s when
 * the identical payload was resent.
 *
 * Safety: every attempt sends the same items, so whichever wins, the same points are stored.
 * An attempt that did not win is not harmless, though: writing after the caller has moved
 * on, it can bring back a point the caller has since deleted, or undo an edit (GitHub issue
 * #25). So each attempt gets a signal that aborts once the race settles: an attempt still
 * waiting to be sent, as Standard sends a collection's inserts one at a time, is never sent,
 * and one in flight is cancelled in the browser. A server already embedding one may still
 * write it, so Similharity orders a collection's writes: a delete, edit or purge that
 * arrives after an insert takes the points it removes out of that insert.
 *
 * Two triggers, one ordered sequence of hedges:
 *   - the fixed schedule (t = i × thresholdMs) covers an attempt that hangs rather than
 *     returning;
 *   - an attempt that FAILS brings the next hedge forward immediately, because the
 *     schedule measures slowness and a failure is not slowness. Without this a fast
 *     failure just idles until its slot (a 0.7s insert failure would wait 14.3s for
 *     t=15s).
 * Attempts still cap at maxHedges + 1 either way.
 *
 * A failure that a fresh connection cannot change ends the race at once, as itself:
 *   - a non-retryable failure (isNonRetryableFailure: a wrong model/configuration, a refused key or
 *     authorization, an exhausted budget, or a 400/404/422 the provider refused) fails the same way
 *     on every attempt; its code reaches the caller, which pauses auto-sync and shows the sticky
 *     toast where it is a configuration error;
 *   - a rate limit (isRateLimited) refuses an attempt fired at once the same way, and more
 *     attempts only prolong it; the caller's retry (RETRY_CONFIG) waits before the next.
 *
 * A caller may give `ctx.budget` (insert-attempt-budget.js): every attempt fired — the primary and
 * each hedge — is a real request and finds the budget spent once the batch's small allowance is
 * used, so a failing provider costs a bounded number of requests instead of workflow × API ×
 * hedge. Without a budget the race keeps its own `maxHedges + 1` ceiling.
 *
 * When every attempt has failed: if they all failed within the first hedge slot
 * (thresholdMs), the race saw no stall, so it throws the last attempt's error for the
 * caller's retries, which wait between attempts. Otherwise it throws hedge-fatal, an error
 * with `name === 'HedgeFatalError'` and `isHedgeFatal === true` — immediately once the last
 * one fails, or at the hard cutoff at (maxHedges + 1) × thresholdMs if attempts are still
 * in flight. RETRY_CONFIG's shouldRetry and the EventBase coordinator's insert retry skip
 * hedge-fatal, as a race that ran past a slot already spent its waiting; the user resumes
 * with Continue. See InternalProject/Vectfox/plans/executed/embedding-resilience-hedge-and-diagnostics.md §6.
 *
 * @param {(raceSignal: AbortSignal) => Promise<*>} fn - Async function to call (each invocation must be safe to
 *   repeat), given a signal that aborts once the race settles
 * @param {number} thresholdMs - Time between attempts (e.g., 15000)
 * @param {number} maxHedges - Number of hedges to fire after primary (e.g., 3)
 * @param {object} ctx - { debugOn, batchIdx, totalBatches, provider, budget, signal } for logging, the batch's shared
 *   attempt budget when the caller keeps one, and the caller's abort signal (an AbortError counts as the caller's
 *   abort only while that signal is aborted)
 * @returns {Promise<*>} - Result of the first attempt to succeed
 */
export async function callWithHedge(fn, thresholdMs, maxHedges, ctx) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const timers = [];
        const errors = [];
        const { debugOn, batchIdx, totalBatches, provider, budget, signal: callerSignal = null } = ctx || {};
        // Every attempt's signal: aborted when the race settles, before the caller hears the outcome.
        const raceEnd = new AbortController();

        const settle = (kind, val) => {
            if (settled) return;
            settled = true;
            for (const t of timers) clearTimeout(t);
            raceEnd.abort();
            kind === 'ok' ? resolve(val) : reject(val);
        };

        const label = (i) => (i === 0 ? 'primary' : `hedge ${i}/${maxHedges}`);

        // Why the winning hedge was needed, for its always-on WON line. Each failed
        // attempt's reason is otherwise logged only with verbose logging on, which
        // left a bare "500 (Internal Server Error)" as the only clue in the console.
        // With no failure, the winner fired on the clock because the attempt before
        // it was still running.
        const describeHedgeCause = (winnerIdx) => (errors.length > 0
            ? errors.map(({ attemptIdx, error, elapsed }) =>
                `${label(attemptIdx)} FAILED after ${elapsed}s — ${error?.name || 'Error'}: ${error?.message || error}`).join('; ')
            : `previous attempt still running at t=${(winnerIdx * thresholdMs) / 1000}s`);

        // Hedges fire in order, from either the fixed schedule below or early when an
        // attempt fails. Both routes go through startHedge, and each slot checks
        // `hedgesFired`, so a slot can never fire twice and the total attempt count
        // stays at maxHedges + 1.
        let hedgesFired = 0;
        let attemptsInFlight = 0;
        let attemptsStarted = 0;
        const hedgeTimers = new Map();
        const raceStart = performance.now();
        // A budget is spent by the attempt's own request (the caller's fn takes its unit); the race only asks whether
        // one more may be fired.
        const mayAttempt = () => !budget || budget.canTake();

        const buildHedgeFatal = () => {
            const lastError = errors.length ? errors[errors.length - 1].error : null;
            const tail = lastError
                ? `last error: ${lastError?.name || 'Error'}: ${lastError?.message || lastError}`
                : `${attemptsInFlight} attempts still in-flight at cutoff, none returned`;
            const elapsed = ((performance.now() - raceStart) / 1000).toFixed(1);
            const fatalErr = new Error(
                `Hedge fatal: ${attemptsStarted} attempts via ${provider} failed in ${elapsed}s — ${tail}`,
            );
            fatalErr.name = 'HedgeFatalError';
            fatalErr.isHedgeFatal = true;
            return fatalErr;
        };

        const startHedge = (i, isEarly) => {
            if (settled || i > maxHedges || !mayAttempt()) return;
            hedgesFired = i;
            const scheduled = hedgeTimers.get(i);
            if (scheduled) {
                clearTimeout(scheduled);
                hedgeTimers.delete(i);
            }
            if (debugOn) {
                log.warn(isEarly
                    ? `VectFox: hedge ${i}/${maxHedges} firing early — batch ${batchIdx}/${totalBatches} via ${provider} (previous attempt FAILED; not waiting for t=${(i * thresholdMs) / 1000}s)`
                    : `VectFox: hedge ${i}/${maxHedges} firing at t=${(i * thresholdMs) / 1000}s — batch ${batchIdx}/${totalBatches} via ${provider} (previous attempt still running)`);
            }
            fire(i);
        };

        const fire = (attemptIdx) => {
            if (!mayAttempt()) return false;
            const start = performance.now();
            attemptsInFlight++;
            attemptsStarted++;
            fn(raceEnd.signal).then(
                (r) => {
                    attemptsInFlight--;
                    if (settled) return; // someone else already won
                    if (attemptIdx > 0) {
                        // A hedge (not the primary) won — recovered-from anomaly.
                        const elapsed = ((performance.now() - start) / 1000).toFixed(1);
                        log.warn(`VectFox: hedge — ${label(attemptIdx)} WON for batch ${batchIdx}/${totalBatches} via ${provider} after ${elapsed}s (${describeHedgeCause(attemptIdx)})`);
                    } else {
                        const elapsed = ((performance.now() - start) / 1000).toFixed(1);
                        log.verbose(`VectFox: hedge — primary WON for batch ${batchIdx}/${totalBatches} via ${provider} after ${elapsed}s`);
                    }
                    settle('ok', r);
                },
                (e) => {
                    attemptsInFlight--;
                    const elapsed = ((performance.now() - start) / 1000).toFixed(1);
                    errors.push({ attemptIdx, error: e, elapsed });
                    if (debugOn && !settled) {
                        log.warn(
                            `VectFox: hedge — ${label(attemptIdx)} FAILED after ${elapsed}s for batch ${batchIdx}/${totalBatches} — ${e?.name || 'Error'}: ${e?.message || e}`,
                        );
                    }
                    // Abort short-circuit: user pressed Stop, every future hedge would
                    // also bail with AbortError before even making the HTTP request,
                    // spamming the console for up to (maxHedges + 1) × thresholdMs (60s
                    // with defaults). Settle the whole race as failed immediately so
                    // the scheduled hedge timers' `!settled` check turns them into no-ops.
                    // Only the caller's own abort counts: an AbortError while that signal
                    // is live came from elsewhere (a host-side abort, a timed-out attempt)
                    // and, like any other failure, leaves later hedges a chance.
                    if (e?.name === 'AbortError' && callerSignal?.aborted) {
                        settle('err', e);
                        return;
                    }
                    // A configuration error would fail every hedge the same way, and a rate limit
                    // would refuse every hedge fired now (see above).
                    if (isNonRetryableFailure(e, callerSignal) || isRateLimited(e)) {
                        settle('err', e);
                        return;
                    }
                    // Don't settle on other individual failures — later hedges may still
                    // succeed. But don't idle either: the schedule below measures "this
                    // attempt is slow", and a failure is not slowness. Waiting for the
                    // next slot would leave an insert that failed at 0.7s idle until
                    // t=15s, so a failure starts the next hedge at once.
                    if (settled) return;
                    if (hedgesFired < maxHedges && mayAttempt()) {
                        startHedge(hedgesFired + 1, true);
                        return;
                    }
                    // Last attempt, and nothing left in flight: every attempt has failed,
                    // so the hard cutoff below can only add dead time before saying so.
                    // Failures that all came within the first slot saw no stall: the last
                    // one goes to the caller's retries, which wait between attempts.
                    if (attemptsInFlight === 0) {
                        const isWithinFirstSlot = performance.now() - raceStart < thresholdMs;
                        settle('err', isWithinFirstSlot ? e : buildHedgeFatal());
                    }
                },
            );
            return true;
        };

        // Primary at t=0
        if (!fire(0)) {
            settle('err', budget ? insertAttemptBudgetExhaustedError(budget) : new Error('No attempt could be fired'));
            return;
        }

        // Schedule hedges at t=thresholdMs, 2×thresholdMs, ..., maxHedges×thresholdMs
        for (let i = 1; i <= maxHedges; i++) {
            const scheduled = setTimeout(() => {
                // A failure may already have brought this slot forward; the clock must
                // not fire it a second time.
                if (settled || hedgesFired >= i || !mayAttempt()) return;
                startHedge(i, false);
            }, i * thresholdMs);
            hedgeTimers.set(i, scheduled);
            timers.push(scheduled);
        }

        // Hard fatal cutoff at t=(maxHedges + 1) × thresholdMs.
        // Catches both "all attempts failed" and "all attempts still in flight, none returned"
        // — either way, after 4 attempts to a routing-variant provider, more retries won't help.
        timers.push(setTimeout(() => {
            if (settled) return;
            settle('err', buildHedgeFatal());
        }, (maxHedges + 1) * thresholdMs));
    });
}

// Retry configuration for transient failures: the options of retry() (src/shared/retry.js)
const RETRY_CONFIG = {
    maxAttempts: RETRY_MAX_ATTEMPTS,
    delay: RETRY_INITIAL_DELAY_MS,
    maxDelay: RETRY_MAX_DELAY_MS,
    backoffFactor: RETRY_BACKOFF_MULTIPLIER,
    // A provider's Retry-After (when its error carries one) lengthens the wait past the
    // backoff above, capped at 60s by retryAfterMsOf (src/shared/retry.js).
    retryAfterMsOf,
    shouldRetry: (error, signal = null) => {
        // Hedge-fatal errors carry an isHedgeFatal flag: the hedge race ran past its first
        // slot and every fresh-connection attempt failed or hung, so another round would
        // meet the same stalled upstream. Throw straight up to the coordinator so the user
        // can press Continue later. A rate limit, or attempts that all failed fast, come as
        // the provider's own error instead, which the keywords below retry after a wait. See
        // InternalProject/Vectfox/plans/executed/embedding-resilience-hedge-and-diagnostics.md §6.5.
        if (error?.isHedgeFatal === true) return false;
        // A failure a retry cannot change — wrong model/configuration, refused key, exhausted budget, or a 400/404/422
        // the provider refused — fails the same way on every attempt, whatever words its message holds.
        if (isNonRetryableFailure(error, signal)) return false;
        // Catch AbortSignal.timeout()'s DOMException ("TimeoutError" / message
        // "signal timed out") before the keyword fallback: "timed out" does not
        // contain "timeout", so the keyword list alone would not retry a request
        // that hit its timeout.
        if (error?.name === 'TimeoutError') return true;
        if (isRateLimited(error)) return true;
        const message = error?.message?.toLowerCase() || '';
        const isRetryable =
            message.includes('network') ||
            message.includes('timeout') ||
            message.includes('timed out') ||
            message.includes('failed to fetch') ||
            message.includes('fetch') ||
            message.includes('suspended') ||
            message.includes('502') ||
            message.includes('503') ||
            message.includes('504');
        return isRetryable;
    }
};

/**
 * Gets the saved hashes for a collection
 * @param {string} collectionId Collection ID
 * @param {object} settings VectFox settings object
 * @param {boolean} includeMetadata If true, returns {hashes: [], metadata: []} instead of just hashes
 * @returns {Promise<number[]|{hashes: number[], metadata: object[]}>} Saved hashes or full data
 */
export async function getSavedHashes(collectionId, settings, includeMetadata = false) {
    const backend = await getBackend(settings);
    const hashes = await backend.getSavedHashes(collectionId, settings);

    if (!includeMetadata) {
        return hashes;
    }

    // Use unified chunks API to get full metadata (works with all backends)
    try {
        const backendName = settings.vector_backend || 'standard';
        const target = backendName === 'qdrant' ? qdrantTarget(collectionId, settings) : { collectionId, filters: {} };
        const response = await fetch('/api/plugins/similharity/chunks/list', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                backend: backendName === 'standard' ? 'vectra' : backendName,
                collectionId: target.collectionId,
                filters: target.filters,
                source: settings.embedding_provider || 'transformers',
                model: getModelFromSettings(settings),
                limit: 10000
            })
        });

        if (response.ok) {
            const data = await response.json();
            if (data.success && data.items) {
                return {
                    hashes: hashes,
                    metadata: data.items.map(item => item.metadata || item)
                };
            }
        } else {
            log.warn(`VectFox: The chunks API could not list ${collectionId} (${response.status}), returning hashes only: ${await readErrorBody(response)}`);
        }
    } catch (error) {
        log.warn('VectFox: Failed to get full metadata from chunks API, returning hashes only', error);
    }

    // Fallback: return hashes as array (old format)
    return hashes;
}

/**
 * Inserts vector items into a collection
 * Handles batching and rate limiting.
 * @param {string} collectionId - The collection to insert into
 * @param {{ hash: number, text: string }[]} items - The items to insert
 * @param {object} settings VectFox settings object
 * @param {Function} onProgress - Optional callback (embedded, total) => void for progress updates
 * @returns {Promise<void>}
 */
export async function insertVectorItems(collectionId, items, settings, onProgress = null, abortSignal = null) {
    const backend = await getBackend(settings);

    try {
        // The backend embeds every item server-side.
        // Local GPU sources (transformers, ollama, llamacpp, koboldcpp) always send 1 item per request.
        // The server embeds one request's items one after another, so N items cost N×T
        // inside a single request and a long batch runs past the 120s request timeout.
        // One item per request also stops an item that fails to embed (e.g. Transformers
        // running out of WASM memory on an over-long chunk) from failing the items
        // batched with it. The embedding API rate limit does not apply to them: it guards
        // a provider's request quota, and a local server has none.
        // API-based sources, a Custom profile's server included, send up to insert_batch_size
        // items per request; how the server embeds a batch per provider is in Doc/technical/dev_helper.md, "How Similharity embeds 1 insert".
        const localGpuSources = new Set(['transformers', 'ollama', 'llamacpp', 'koboldcpp']);
        const isLocalGpuSource = localGpuSources.has(settings.embedding_provider);
        const configuredBatchSize = settings.insert_batch_size || 50;
        const { rate_limit_calls: rateLimitCalls = 0, rate_limit_interval: rateLimitSeconds = 60 } = extension_settings.vecttauri ?? {};
        const hasRateLimit = !isLocalGpuSource && rateLimitCalls > 0;

        // A smaller insert_batch_size is the rescue on a bad provider day: a smaller request comes
        // back sooner, and a text that fails takes fewer others with it. Doc/technical/dev_helper.md,
        // "Embedding calls that don't get stuck", has the trade-offs.
        const BATCH_SIZE = isLocalGpuSource ? 1 : configuredBatchSize;
        const batches = chunkArray(items, BATCH_SIZE);
        // EventBase's insert retry hands its batch's budget down here, so its retries, this API's retries and every
        // hedge share one small allowance; any other caller gets one budget per batch chunk below.
        const sharedBudget = insertAttemptBudgetOf(settings);

        log.verbose(`VectFox: Processing ${items.length} items in ${batches.length} batch(es) of up to ${BATCH_SIZE}${hasRateLimit ? ` with rate limit (Max ${rateLimitCalls} calls / ${rateLimitSeconds}s)` : ''}`);

        if (abortSignal?.aborted) throw Object.assign(new Error('Vectorization stopped by user'), { name: 'AbortError' });

        // Hedge gating — `vector_hedge_after_ms` (default 15000; 0 = off).
        // Skipped for local providers where opening a new HTTP connection wouldn't
        // change routing (Ollama / transformers / llama.cpp / KoboldCpp all land on
        // the same single endpoint regardless of connection identity).
        // See InternalProject/Vectfox/plans/executed/embedding-resilience-hedge-and-diagnostics.md §6.
        const rawHedgeAfterMs = Number(settings?.vector_hedge_after_ms) || 0;
        const HEDGE_MAX_COUNT = 3;
        const hedgeEnabled = (
            rawHedgeAfterMs > 0
            && !isLocalGpuSource
        );
        const hedgeAfterMs = hedgeEnabled ? rawHedgeAfterMs : 0;

        if (hedgeEnabled) {
            log.verbose(`VectFox: hedge enabled — threshold ${hedgeAfterMs}ms, max ${HEDGE_MAX_COUNT} hedges, total budget ${((HEDGE_MAX_COUNT + 1) * hedgeAfterMs) / 1000}s per insert call`);
        }

        // One batch's retries and logs: each batch gets its own attempt counter and timing, and
        // each line carries `batch X/Y`.
        const makeProcessBatch = (batch, batchIdx, batchItemCount) => async () => {
            // EventBase's runner hands a pool (one budget per insert batch, kept across its retry rounds); a single
            // budget is also honoured, and any other caller gets one budget per batch chunk.
            const budget = sharedBudget?.budgetFor ? sharedBudget.budgetFor(batchIdx) : sharedBudget ?? createInsertAttemptBudget();
            let attemptCount = 0;
            let lastFailure = null;
            await retry(async () => {
                attemptCount++;
                const attemptStart = performance.now();
                const debugOn = log.enabled('verbose');
                if (abortSignal?.aborted) throw Object.assign(new Error('Vectorization stopped by user'), { name: 'AbortError' });
                // The budget is spent: nothing more is sent, and the last real failure is the one the caller sees.
                if (!budget.canTake()) throw lastFailure ?? insertAttemptBudgetExhaustedError(budget);
                log.verbose(
                    `VectFox: insert batch ${batchIdx}/${batches.length} attempt ${attemptCount}/${RETRY_CONFIG.maxAttempts} — POST ${batchItemCount} item(s) via ${settings.embedding_provider}${hedgeEnabled ? ' [hedge armed]' : ''}`,
                );
                try {
                    // Every real request — primary, hedge or retry round — takes one unit before it is sent.
                    const insertCall = signal => {
                        if (!budget.take()) return Promise.reject(lastFailure ?? insertAttemptBudgetExhaustedError(budget));
                        let request;
                        try {
                            request = backend.insertVectorItems(collectionId, batch, settings, signal);
                        } catch (error) {
                            lastFailure = error;
                            throw error;
                        }
                        return Promise.resolve(request).catch(error => {
                            lastFailure = error;
                            throw error;
                        });
                    };
                    if (hedgeEnabled) {
                        // Each attempt stops on the user's Stop or on the end of its race, whichever comes first.
                        const hedgedInsertCall = raceSignal => insertCall(abortSignal ? AbortSignal.any([abortSignal, raceSignal]) : raceSignal);
                        await callWithHedge(hedgedInsertCall, hedgeAfterMs, HEDGE_MAX_COUNT, {
                            debugOn,
                            batchIdx,
                            totalBatches: batches.length,
                            provider: settings.embedding_provider,
                            budget,
                            signal: abortSignal,
                        });
                    } else {
                        await insertCall(abortSignal);
                    }
                    if (attemptCount > 1) {
                        const elapsed = ((performance.now() - attemptStart) / 1000).toFixed(1);
                        log.verbose(
                            `VectFox: insert batch ${batchIdx}/${batches.length} attempt ${attemptCount} succeeded after ${elapsed}s`,
                        );
                    }
                } catch (err) {
                    // Per-attempt failure log with elapsed time + provider + batch size.
                    // Without elapsed, "TimeoutError: signal timed out" tells you
                    // nothing — was it a fast connection refusal or a 120s upstream
                    // stall? Knowing the duration distinguishes "vLLM is down" (fails
                    // in <1s) from "OpenRouter routing storm" (fails at exactly
                    // ST's ~120s HTTP timeout). The provider/items context narrows
                    // where in the call chain it died: ST request → embedding
                    // provider call → Qdrant upsert.
                    if (debugOn) {
                        const elapsed = ((performance.now() - attemptStart) / 1000).toFixed(1);
                        log.warn(
                            `VectFox: insert batch ${batchIdx}/${batches.length} attempt ${attemptCount}/${RETRY_CONFIG.maxAttempts} FAILED after ${elapsed}s — ${err?.name || 'Error'}: ${err?.message || err} (provider=${settings.embedding_provider}, items=${batchItemCount})`,
                        );
                    }
                    throw err;
                }
            }, {
                ...RETRY_CONFIG,
                // A new round only starts while the batch's budget allows a real request.
                shouldRetry: error => budget.canTake() && RETRY_CONFIG.shouldRetry(error, abortSignal),
                signal: abortSignal,
            });
        };

        // Every POST waits its turn on the embedding connection, one call of its rate limit, and a wait for its turn
        // ends when the run is stopped. A local provider's requests wait for nothing.
        const embeddingCalls = isLocalGpuSource ? null : embeddingCallQueueOf(settings);
        const sendRequest = processBatch => (embeddingCalls
            ? embeddingCalls.run(processBatch, { signal: abortSignal })
            : processBatch());

        // One POST at a time.
        for (let i = 0; i < batches.length; i++) {
            await sendRequest(makeProcessBatch(batches[i], i + 1, batches[i].length));
            if (onProgress) {
                const embeddedCount = (i + 1) * BATCH_SIZE;
                const actualEmbedded = Math.min(embeddedCount, items.length);
                onProgress(actualEmbedded, items.length);
            }
        }

        // VEC-18: Record successful insert operation
        recordInsert(settings?.vector_backend || 'standard', items.length);
        // Corpus-IDF: count the writes — cached stats serve stale until the
        // dirty threshold trips a background rebuild. Fire-and-forget.
        _noteCorpusStatsWrites(collectionId, items.length);
        invalidateCoreFactsCache(collectionId);
    } catch (error) {
        // VEC-18: Record error
        recordError(settings?.vector_backend || 'standard', error);
        throw error;
    }
}

/**
 * Deletes vector items from a collection
 * @param {string} collectionId - The collection to delete from
 * @param {number[]} hashes - The hashes of the items to delete
 * @param {object} settings VectFox settings object
 * @returns {Promise<void>}
 */
export async function deleteVectorItems(collectionId, hashes, settings) {
    const backend = await getBackend(settings);
    try {
        // VEC-33: Wrap with health invalidation
        const result = await withHealthInvalidation(
            () => backend.deleteVectorItems(collectionId, hashes, settings),
            settings
        );
        // VEC-18: Record successful delete operation
        recordDelete(settings?.vector_backend || 'standard', hashes.length);
        // Corpus-IDF: count the writes (see insert above). Fire-and-forget.
        _noteCorpusStatsWrites(collectionId, hashes?.length || 0);
        invalidateCoreFactsCache(collectionId);
        return result;
    } catch (error) {
        // VEC-18: Record error
        recordError(settings?.vector_backend || 'standard', error);
        throw error;
    }
}

/**
 * The endpoint an embedding goes to, as the settings name it: the provider's own URL when it has one, else the
 * connection profile's id, which names the server. Two servers never share a cached vector, so a Custom endpoint and
 * another one with the same model name keep their own.
 * @param {object} settings - VectFox settings
 * @returns {string} The endpoint's identity, '' when the settings do not name one
 */
export function embeddingEndpointIdentity(settings) {
    const provider = String(settings?.embedding_provider || '');
    if (provider === 'openrouter') return 'openrouter';

    const profileId = String(settings?.embedding_connection_profile_id || '').trim();
    let profile = null;
    try {
        profile = resolveEmbeddingProfile?.(settings) ?? null;
    } catch {
        profile = null;
    }
    if (profile) {
        const profileUrl = String(profile.url || '').trim();
        const profileModel = String(profile.model || '').trim();
        return [profileId, profileUrl, profileModel].filter(Boolean).join('\u0000');
    }

    if (provider === 'ollama' || provider === 'vllm') {
        try {
            const resolved = resolveProviderApiUrl?.(settings, provider);
            if (resolved) return String(resolved).trim();
        } catch {
            // Fall through when SillyTavern textgen settings are unavailable in isolated tests.
        }
        const overrideFlag = provider === 'ollama' ? 'embedding_ollama_url_override' : 'embedding_vllm_url_override';
        const urlField = provider === 'ollama' ? 'embedding_ollama_url' : 'embedding_vllm_url';
        if (settings?.[overrideFlag]) {
            return String(settings?.[urlField] || '').trim();
        }
        return '';
    }

    if (provider === 'electronhub') {
        return String(settings?.embedding_electronhub_url || '').trim() || 'https://api.electronhub.ai/v1';
    }
    if (provider === 'custom') {
        return String(settings?.embedding_custom_url || '').trim();
    }
    return profileId;
}

/**
 * What decides an embedding's vector, for the cache's key: the provider, the model and the endpoint. null when the
 * model cannot be told — the profile behind it cannot be read — and the caller then embeds without the cache, since a
 * key that could name another model's vector is worse than a second request.
 * @param {object} settings - VectFox settings
 * @returns {{provider: string, model: string, endpoint: string}|null}
 */
function embeddingIdentity(settings) {
    const provider = String(settings?.embedding_provider || '');
    let model = '';
    try {
        model = String(getModelFromSettings(settings) || '');
    } catch {
        return null;
    }
    return { provider, model, endpoint: embeddingEndpointIdentity(settings) };
}

/**
 * Embeds a query text ONCE, so every route and fallback of the query reuses the
 * vector. Each fallback used to re-send the text and re-embed it server-side, so a
 * provider outage cost up to four embedding calls per query before it gave up —
 * retries by accident, stacked on one another.
 *
 * Retries once on failure, after QUERY_EMBEDDING_RETRY_PAUSE_MS — or after the provider's
 * Retry-After when the failure carries one and asks for longer (capped at 60s by
 * retryAfterMsOf, src/shared/retry.js): a provider 500 or
 * 429 ("The engine is currently overloaded") tends to clear within a second, and an
 * immediate retry usually meets the same failure. A second failure throws, because
 * every route needs the vector and no fallback could succeed without it. A failure
 * a retry cannot change is not retried (isNonRetryableFailure: a wrong model or
 * configuration, a refused key or authorization, an exhausted budget, a 400/404/422):
 * it fails the same way every time, and a model-configuration error must reach the
 * sticky model-config popup. Nor is a request its signal cancelled.
 *
 * @param {object} backend - VectorBackend instance (see embedQuery)
 * @param {string} searchText - Text to embed
 * @param {object} settings - VectFox settings
 * @param {{signal?: AbortSignal|null}} [request] - signal: cancels the request, and the retry with it
 * @returns {Promise<number[]|null>} The vector, or null when the backend can only
 *   embed per request (Standard without the Similharity plugin)
 */
export async function getQueryVector(backend, searchText, settings, { signal = null } = {}) {
    const identity = embeddingIdentity(settings);
    // The cache shares one request between concurrent callers and hands it a signal that fires only once every one of
    // them has cancelled; the caller's own signal ends the retry's pause.
    const embed = (requestSignal = signal) => embedWithOneRetry(
        () => backend.embedQuery(searchText, settings, { signal: requestSignal }),
        requestSignal,
    );
    if (!identity) return embed();
    return embeddingFromCacheOr(searchText, identity, embed, { signal });
}

/** How long a failed query embedding waits before its one retry. */
export const QUERY_EMBEDDING_RETRY_PAUSE_MS = 1000;

/**
 * A query embedding, tried again once after QUERY_EMBEDDING_RETRY_PAUSE_MS (or the failure's Retry-After,
 * when it asks for longer) when it fails for a reason a retry may clear. A non-retryable failure
 * (isNonRetryableFailure: wrong configuration, refused key or authorization, budget, 400/404/422) is thrown
 * at once, as is one the request's signal cancelled; the pause before a retry ends with that signal.
 * @template T
 * @param {() => Promise<T>} embed
 * @param {AbortSignal|null} [signal] - The request's signal
 * @returns {Promise<T>}
 */
async function embedWithOneRetry(embed, signal = null) {
    try {
        return await embed();
    } catch (error) {
        if (isNonRetryableFailure(error, signal) || signal?.aborted) throw error;
        const pauseMs = Math.max(QUERY_EMBEDDING_RETRY_PAUSE_MS, retryAfterMsOf(error) ?? 0);
        log.warn(`VectFox: query embedding failed, retrying once in ${pauseMs} ms — ${error?.message || error}`);
        await waitUnlessAborted(pauseMs, signal);
        signal?.throwIfAborted();
        return await embed();
    }
}

/**
 * Several query texts embedded on the active backend, tried again once as getQueryVector is (embedWithOneRetry): in one
 * request where the backend hands their vectors back (Qdrant's batch route, Standard's client-side sources). Used by
 * searchCollectionsTogether, LoreBase's pick, Quote similar wording and the semantic report.
 * @param {string[]} searchTexts - Each within the embedding provider's piece size
 * @param {object} settings - VectFox settings
 * @param {{signal?: AbortSignal|null}} [request] - signal: cancels the request, and the retry with it
 * @returns {Promise<number[][]>} One vector for each text, in their order
 * @throws {Error} When the embedding fails twice, when the active backend embeds the query texts server-side and
 *   returns no vector (`code: 'embedding_queries_unavailable'`), or a wrong embedding setup at once, with
 *   `code: 'invalid_model_config'`
 */
export async function getQueryVectors(searchTexts, settings, { signal = null } = {}) {
    const backend = await getBackend(settings);
    const identity = embeddingIdentity(settings);
    // The cache hands its own flight's signal, which it cancels only once no caller waits: a caller's own cancel must
    // not stop a request another caller shares.
    const embedTexts = async (texts, requestSignal = signal) => {
        const vectors = await embedWithOneRetry(
            () => (typeof backend.embedQueries === 'function' ? backend.embedQueries(texts, settings, { signal: requestSignal }) : null),
            requestSignal,
        );
        if (!Array.isArray(vectors) || vectors.length !== texts.length) {
            throw Object.assign(
                new Error(`The active vector backend returned no vector for ${texts.length} query text(s) via '${settings?.embedding_provider || 'transformers'}': these texts can only be compared when the backend embeds them itself`),
                { code: 'embedding_queries_unavailable' },
            );
        }
        return vectors;
    };
    return identity ? embeddingsFromCacheOr(searchTexts, identity, embedTexts, { signal }) : embedTexts(searchTexts);
}

/**
 * Whether a query takes the hybrid path, and on which side: Qdrant's own when the backend offers it and Prefer native
 * is on, else VectFox's client-side hybrid when Keyword scoring is Hybrid.
 *
 * @param {object|null} backend
 * @param {object} settings - VectFox settings
 * @returns {'native'|'client-side'|null} null when the query takes no hybrid path
 */
function hybridSideOf(backend, settings) {
    if (backend?.supportsHybridSearch?.() === true && settings.hybrid_native_prefer !== false) return 'native';
    return settings.keyword_scoring_method === 'hybrid' ? 'client-side' : null;
}

/**
 * One fused search over several collections of one shared Qdrant collection, in one request, as LoreBase searches
 * every book taking part in a reply with each of its texts (§4.5 of InternalProject/Vectfox/plans/executed/
 * lorebook-multi-vector.md), the text's vector from getQueryVectors (QdrantBackend.hybridQueryCollections).
 * @param {string[]} collectionIds - The collections, each a tenant of the shared collection the settings name
 * @param {string} searchText
 * @param {number} topK - How many points the search returns
 * @param {object} settings - VectFox settings, with "One shared collection" on, as a request's copy sets it
 * @param {number[]} queryVector - The text's embedding
 * @param {{signal?: AbortSignal|null}} [request] - signal: cancels the request
 * @returns {Promise<Array<{hash: number, score: number, metadata: object}>>} The text's points, best first
 * @throws {Error} When the search fails
 */
export async function searchCollectionsTogether(collectionIds, searchText, topK, settings, queryVector, { signal = null } = {}) {
    const backend = await getBackendForCollection('qdrant', settings);
    const queryStart = Date.now();
    try {
        const points = await backend.hybridQueryCollections(collectionIds, searchText, topK, settings, queryVector, { signal });
        recordQuery('qdrant', Date.now() - queryStart);
        return points;
    } catch (error) {
        recordError('qdrant', error);
        throw error;
    }
}

/**
 * Queries a single collection for similar vectors
 * Applies keyword boost system: overfetch → boost → trim
 * Embeds the query once (getQueryVector) unless the caller passes the vector.
 * @param {string} collectionId - The collection to query
 * @param {string} searchText - The text to query
 * @param {number} topK - The number of results to return
 * @param {object} settings VectFox settings object
 * @param {number[]|null} [queryVector] - The query's embedding when the caller already has
 *   it (e.g. one vector shared by several collections); otherwise embedded here
 * @param {{signal?: AbortSignal|null, threshold?: number}} [request] - signal: cancels every request of the query, its
 *   embedding's included: its timed run's step signal (src/shared/timed-run.js); threshold: the similarity floor to
 *   apply inside the backend's query (EventBase's own; never read from the settings)
 * @returns {Promise<{ hashes: number[], metadata: object[]}>} - Hashes and metadata of the results
 */
export async function queryCollection(collectionId, searchText, topK, settings, queryVector = null, { signal = null, threshold = 0 } = {}) {
    // Canonical routing (Doc/technical/collection_helper.md): resolveBackendForCollection accepts either form
    //   (registry-key "backend:id" or bare ID) and returns the backend label
    //   plus the BARE collectionId for downstream calls. Falls back to
    //   getBackend(settings) only when BOTH resolution paths fail, which
    //   should never happen for a well-formed VectFox collection ID.
    const resolved = resolveBackendForCollection(collectionId);
    const bareCollectionId = resolved.collectionId;
    const backend = resolved.backend
        ? await getBackendForCollection(resolved.backend, settings)
        : await getBackend(settings);

    // Backend name for metrics — resolved backend wins, fall back to settings.
    const actualBackendName = resolved.backend || settings?.vector_backend || 'standard';

    // Embed the query ONCE (getQueryVector). Every path below — native hybrid, its
    // client-side fallback, and the plain vector query — reuses this vector instead
    // of re-embedding the text.
    if (!queryVector) {
        try {
            queryVector = await getQueryVector(backend, searchText, settings, { signal });
        } catch (error) {
            recordError(actualBackendName, error);
            throw error;
        }
    }

    // Three-case routing:
    //   A3 — server-side hybrid (Qdrant with prefer_native ON): Qdrant's dense and sparse
    //         (BM25) queries, fused by RRF on the Qdrant server; each chunk's sparse vector is
    //         built at insert from its text and keywords (QdrantBackend.hybridQuery)
    //   A2 — client-side hybrid over ANN candidates (standard backend, method = 'hybrid')
    //   A1 — BM25 re-rank of ANN top-K (standard backend default, method = 'bm25')
    const hybridSide = hybridSideOf(backend, settings);

    if (hybridSide) {
        log.verbose(`[VectFox] Hybrid search (${hybridSide}), dispatching to hybrid search module`);
        const queryStart = Date.now();
        try {
            // The resolved backend travels with the call: a legacy ID without a backend tag (a plain name behind a
            // "qdrant:" registry key) would otherwise fall back to the active backend inside hybridSearch.
            const result = await hybridSearch(bareCollectionId, searchText, topK, settings, { queryVector, signal, backend, threshold, backendName: actualBackendName });
            const queryLatency = Date.now() - queryStart;
            recordQuery(actualBackendName, queryLatency);
            if (log.enabled('verbose')) {
                const fusionMethod = (settings.hybrid_fusion_method || 'rrf').toUpperCase();
                log.verbose(`[VectFox] Hybrid search (${fusionMethod}) response: ${result.hashes?.length ?? 0} result(s) in ${queryLatency}ms`);
                if (log.enabled('trace')) {
                    const scores = (result.metadata || []).map(m => (m.score ?? 0).toFixed(4));
                    log.trace(`[VectFox] Hybrid search (${fusionMethod}) response scores=[${scores.join(', ')}]`);
                }
            }
            return result;
        } catch (error) {
            recordError(actualBackendName, error);
            throw error;
        }
    }

    // Standard vector search flow (A1/A2).
    // Overfetch so the BM25 re-rank can lift a chunk from below the top K
    const overfetchAmount = getOverfetchAmount(topK);
    // VEC-18: Track query latency for health dashboard
    const queryStart = Date.now();
    let rawResults;
    try {
        rawResults = await backend.queryCollection(bareCollectionId, searchText, overfetchAmount, settings, queryVector, { signal, threshold });
        const queryLatency = Date.now() - queryStart;
        recordQuery(actualBackendName, queryLatency);
        log.verbose(`[EventBase] Embedding search response: ${rawResults.hashes?.length ?? 0} result(s) in ${queryLatency}ms`);
        if (log.enabled('trace')) {
            const scores = (rawResults.metadata || []).map(m => (m.score ?? 0).toFixed(4));
            log.trace(`[EventBase] Embedding search response scores=[${scores.join(', ')}]`);
        }
    } catch (error) {
        // VEC-18: Record query error
        recordError(actualBackendName, error);
        throw error;
    }

    // Convert to format expected by keyword boost
    const resultsForBoost = rawResults.metadata.map((meta, idx) => ({
        hash: rawResults.hashes[idx],
        score: meta.score || 0,
        metadata: meta,
        text: meta.text || ''
    }));

    let finalResults = await scoreResults(resultsForBoost, searchText, topK, settings, bareCollectionId, actualBackendName);

    if (log.enabled('verbose')) {
        const idfMode = settings.bm25_use_corpus_idf ? 'corpus-IDF' : 'local-IDF';
        finalResults.forEach((r, i) => {
            log.verbose(`[VectFox] #${i + 1} final=${r.score?.toFixed(4)} vector=${r.vectorScore?.toFixed(4) ?? 'n/a'} bm25=${r.bm25Score?.toFixed(4) ?? 'n/a'} (A1 BM25 re-rank, requested ${idfMode}; effective mode logged by scoreResults)`);
        });
    }

    // Convert back to expected format
    return scoredCollectionResult(finalResults, { scoresSynthetic: rawResults.scoresSynthetic === true });
}

/**
 * A scored collection in the query API's shape, hashes and metadata kept in step (queryCollection and
 * queryMultipleCollections).
 * @param {object[]} results - From scoreResults
 * @param {{scoresSynthetic?: boolean}} [flags] - scoresSynthetic: the vector results' scores were rank-derived
 *   (Standard's built-in transport), so the caller must not read them as cosines; kept on the result when true
 * @returns {{hashes: number[], metadata: object[]}}
 */
function scoredCollectionResult(results, { scoresSynthetic = false } = {}) {
    return {
        hashes: results.map(r => r.hash),
        metadata: results.map(r => ({
            ...r.metadata,
            score: r.score,
            originalScore: r.originalScore || r.vectorScore,
            bm25Score: r.bm25Score,
            normalizedBM25: r.normalizedBM25,
            vectorScore: r.vectorScore,
        })),
        ...(scoresSynthetic ? { scoresSynthetic: true } : {}),
    };
}

async function scoreResults(resultsForBoost, searchText, topK, settings, collectionId = null, backendName = null) {
    // Short-circuit: nothing to re-rank means no need to extract keywords or run BM25.
    if (!resultsForBoost || resultsForBoost.length === 0) {
        return [];
    }

    // A1 — BM25 re-rank over ANN top-K candidates only (no full corpus scan)
    const level = settings?.hybrid_keyword_level || 'balance';
    const maxKeywords = RETRIEVAL_KEYWORD_LEVELS[level]?.maxKeywords ?? 50;
    const rawKeywords = extractQueryKeywords(searchText, maxKeywords, settings?.cjk_tokenizer_mode);
    const queryTokens = rawKeywords.map(token => isCJKToken(token) ? token : stemToken(token));

    // Optional: full-corpus IDF (A/B toggle in Core → Hybrid Search & BM25).
    // Fetches and tokenizes every chunk of the collection on first use, then
    // caches in-memory for the session.
    //
    // Hardening: this is an *enhancement* on top of valid vector results. Any
    // failure — module load error, network blip, plugin 5xx, tokenizer crash —
    // must NOT discard the ANN results. We catch every failure mode, log it
    // clearly, and continue with corpusStats=null (= local-IDF BM25). Without
    // this, a single ./corpus-stats.js import error bubbles up through
    // scoreResults → queryCollection → the per-query catch in retrieveEvents
    // (eventbase-retrieval.js), which discards every match.
    let corpusStats = null;
    if (settings?.bm25_use_corpus_idf === true && collectionId) {
        try {
            const mod = await import('./corpus-stats.js');
            corpusStats = await mod.getCorpusStats(collectionId, settings, { backend: backendName });
            // Null is the normal no-plugin path, so it logs at verbose, not as a warning on every search.
            if (!corpusStats) {
                log.verbose(`[VectFox] Corpus-IDF disabled for ${collectionId}: getCorpusStats returned null (plugin unavailable or /chunks/list failed). Falling back to local-IDF BM25.`);
            }
        } catch (err) {
            log.warn(`[VectFox] Corpus-IDF unavailable for ${collectionId}, falling back to local-IDF BM25. Reason: ${err?.message || err}`);
            corpusStats = null;
        }
    }
    // Effective IDF mode actually used (hunt43#2): corpus only when stats were
    // really built — the setting alone (bm25_use_corpus_idf) can promise
    // corpus-IDF that the no-plugin fallback silently turned into local.
    log.verbose(`[VectFox] Effective BM25 IDF mode for ${collectionId}: ${corpusStats ? 'corpus' : 'local'}${corpusStats?.tokenizerMode ? ` (tokenizer=${corpusStats.tokenizerMode})` : ''}`);

    const bm25Results = applyBM25Scoring(resultsForBoost, searchText, {
        k1: settings.bm25_k1 || 1.5,
        b: settings.bm25_b ?? 0.75, // 0 is a valid b: no length normalization
        alpha: 0.5,
        beta: 0.5,
        queryTokens,
        corpusStats,
    });
    return bm25Results.slice(0, topK);
}

/**
 * One collection's results without those scored below the threshold, hashes and metadata kept in step.
 * @param {{hashes: number[], metadata: object[]}} results
 * @param {number} threshold
 * @returns {{hashes: number[], metadata: object[]}}
 */
function keepScoresAtOrAbove(results, threshold) {
    if (!Array.isArray(results?.metadata)) return results;
    const kept =results.metadata.map((meta, index) => index).filter(index => (results.metadata[index]?.score ?? 0) >= threshold);
    return { ...results, hashes: kept.map(index => results.hashes[index]), metadata: kept.map(index => results.metadata[index]) };
}

/**
 * The collections grouped by the backend that holds each: the one its registry key or ID names, else the active
 * backend (queryCollection's rule). Collections of one backend are resolved and queried together.
 * @param {string[]} collectionIds - Registry keys or bare collection IDs
 * @returns {Array<{ requestedBackend: string|null, backendName: string, entries: Array<{collectionId: string, bareId: string}> }>}
 */
function collectionGroupsByBackend(collectionIds) {
    const groups = new Map();
    for (const collectionId of collectionIds) {
        const resolved = resolveBackendForCollection(collectionId);
        const key = resolved.backend || '\u0000active';
        let group = groups.get(key);
        if (!group) {
            group = { requestedBackend: resolved.backend, backendName: '', entries: [] };
            groups.set(key, group);
        }
        group.entries.push({ collectionId, bareId: resolved.collectionId });
    }
    return [...groups.values()];
}

/** Marks every collection of a backend group failed with `error`, as the backend's own per-collection answers do. */
function failGroup(processedResults, entries, error) {
    for (const { collectionId } of entries) {
        processedResults[collectionId] = { hashes: [], metadata: [], error: error.message };
    }
}

/**
 * Queries multiple collections for a given text. Each collection goes to the backend that holds it (its registry
 * key's, or its ID's, else the active backend): the backend is resolved once per backend group, one embedding of the
 * query serves every collection (through the embedding cache), and the caller's signal cancels every request.
 * @param {string[]} collectionIds - Collection IDs or registry keys to query
 * @param {string} searchText - Text to query
 * @param {number} topK - Number of results to return
 * @param {number} threshold - Score threshold
 * @param {object} settings VectFox settings object
 * @param {{signal?: AbortSignal|null}} [request] - signal: cancels the embedding and every query it starts
 * @returns {Promise<Record<string, { hashes: number[], metadata: object[], error?: string }>>} - Results mapped to
 *     collection IDs. A collection whose query failed has no hashes and an `error` saying why, so a caller can tell
 *     it from one that matched nothing.
 */
export async function queryMultipleCollections(collectionIds, searchText, topK, threshold, settings, { signal = null } = {}) {
    const processedResults = {};
    const overfetchAmount = getOverfetchAmount(topK);

    for (const group of collectionGroupsByBackend(collectionIds)) {
        group.backendName = group.requestedBackend || settings?.vector_backend || 'standard';
        let backend;
        try {
            backend = group.requestedBackend
                ? await getBackendForCollection(group.requestedBackend, settings)
                : await getBackend(settings);
        } catch (error) {
            if (signal?.aborted) throw error;
            log.warn(`[VectFox] Could not reach the ${group.backendName} backend for the multi-collection query:`, error.message);
            recordError(group.backendName, error);
            failGroup(processedResults, group.entries, error);
            continue;
        }

        // One embedding of the query for every collection of the call: getQueryVector shares it through the exact
        // embedding cache, whose identity is the provider, model and endpoint, not the backend. null for a
        // host-embedded source on Standard, whose backend embeds the text itself.
        let queryVector = null;
        try {
            queryVector = await getQueryVector(backend, searchText, settings, { signal });
        } catch (error) {
            if (signal?.aborted) throw error;
            log.warn('[VectFox] Embedding the query failed for the multi-collection search:', error.message);
            recordError(group.backendName, error);
            failGroup(processedResults, group.entries, error);
            continue;
        }

        // Three-case routing (mirrors queryCollection), per backend group:
        //   A3/A2 — native or client-side hybrid per collection
        //   A1    — BM25 re-rank after bulk ANN (below)
        const hybridSide = hybridSideOf(backend, settings);

        if (hybridSide) {
            log.verbose(`[VectFox] Hybrid search (${hybridSide}) for multi-collection query on ${group.backendName}`);
            for (const { collectionId } of group.entries) {
                try {
                    const queryStart = Date.now();
                    // A hybrid search asks the backend for every candidate, so the threshold applies here, to each
                    // result's 0-1 score (cosine on the native path).
                    processedResults[collectionId] = keepScoresAtOrAbove(
                        await hybridSearch(collectionId, searchText, topK, settings, { queryVector, signal, backend, backendName: group.backendName }),
                        threshold,
                    );
                    recordQuery(group.backendName, Date.now() - queryStart);
                } catch (error) {
                    if (signal?.aborted) throw error;
                    log.warn(`[VectFox] Hybrid search failed for ${collectionId}:`, error.message);
                    recordError(group.backendName, error);
                    processedResults[collectionId] = { hashes: [], metadata: [], error: error.message };
                }
            }
            continue;
        }

        // Standard vector search flow: the group's bare collection IDs, one shared query vector, the same signal.
        const queryStart = Date.now();
        let rawResults;
        try {
            rawResults = await backend.queryMultipleCollections(
                group.entries.map(entry => entry.bareId), searchText, overfetchAmount, threshold, settings, queryVector, { signal },
            );
            recordQuery(group.backendName, Date.now() - queryStart);
        } catch (error) {
            if (signal?.aborted) throw error;
            // VEC-18: Record query error
            recordError(group.backendName, error);
            throw error;
        }

        // Apply scoring to each collection's results, keyed back to the caller's collection IDs.
        const entriesByResultKey = new Map();
        for (const entry of group.entries) {
            entriesByResultKey.set(entry.bareId, entry);
            entriesByResultKey.set(entry.collectionId, entry);
        }

        for (const [resultKey, collectionResults] of Object.entries(rawResults ?? {})) {
            const entry = entriesByResultKey.get(resultKey);
            const collectionId = entry?.collectionId ?? resultKey;
            // A collection the backend could not query keeps its error.
            if (!collectionResults || !collectionResults.metadata || collectionResults.error) {
                processedResults[collectionId] = collectionResults;
                continue;
            }

            // Convert to format expected by scoring functions
            const resultsForBoost = collectionResults.metadata.map((meta, idx) => ({
                hash: collectionResults.hashes[idx],
                score: meta.score || 0,
                metadata: meta,
                text: meta.text || ''
            }));

            let finalResults = await scoreResults(resultsForBoost, searchText, topK, settings, entry?.bareId ?? resultKey, group.backendName);

            // Convert back to expected format
            processedResults[collectionId] = scoredCollectionResult(finalResults, {
                scoresSynthetic: collectionResults.scoresSynthetic === true,
            });
        }
    }

    return processedResults;
}

// Told the ID of each collection purgeVectorIndex empties; src/index.js sets the public API's at startup.
let purgedCollectionListener = null;

/**
 * Sets the listener told the ID of each collection purgeVectorIndex empties.
 * @param {(collectionId: string) => void} listener
 */
export function setPurgedCollectionListener(listener) {
    purgedCollectionListener = listener;
}

/**
 * Purges the vector index for a collection, and tells the listener once it is empty. A listener that throws is logged
 * and never fails the purge.
 * @param {string} collectionId Collection ID to purge
 * @param {object} settings VectFox settings object
 * @returns {Promise<boolean>} True if deleted, false if not
 */
export async function purgeVectorIndex(collectionId, settings) {
    try {
        const backend = await getBackend(settings);
        await backend.purgeVectorIndex(collectionId, settings);
        log.lifecycle(`VectFox: Purged vector index for collection ${collectionId}`);
        // Stale-stats fix: entire collection is gone — purge still clears.
        _clearCorpusStats(collectionId, 'purge');
        invalidateCoreFactsCache(collectionId);
        try {
            purgedCollectionListener?.(collectionId);
        } catch (listenerError) {
            log.warn(`VectFox: the listener for purged collections failed on ${collectionId}:`, listenerError);
        }
        return true;
    } catch (error) {
        // VEC-33: Invalidate health cache on operation error
        invalidateBackendHealth(settings?.vector_backend || 'standard', error);
        log.error('VectFox: Failed to purge', error);
        return false;
    }
}

/**
 * List chunks in a collection
 * Routes through the active backend so model is resolved via getModelFromSettings,
 * not from a stale collection.model field.
 * @param {string} collectionId - Collection ID
 * @param {object} settings - VectFox settings (must include vector_backend + source)
 * @param {object} options - {offset, limit, includeVectors, signal}: signal cancels the request
 * @returns {Promise<{items: Array<{hash, text, metadata}>, total: number}>}
 */
export async function listChunks(collectionId, settings, options = {}) {
    const backend = await getBackend(settings);
    return await backend.listChunks(collectionId, settings, options);
}

/**
 * One point of a collection as the backend holds it now, for a write that must build on what is stored at that
 * moment rather than on an older read.
 * @param {string} collectionId - Collection ID
 * @param {number|string} hash - The point's hash
 * @param {object} settings - VectFox settings
 * @returns {Promise<{hash: number, text: string, metadata: object}|null>} null when the collection holds no point of
 *   that hash, or the Standard backend could not read it (its getChunk logs why)
 */
export async function getChunk(collectionId, hash, settings) {
    const backend = await getBackend(settings);
    return await backend.getChunk(collectionId, hash, settings);
}

/**
 * What changed in a collection after a change number, through the backend in use: Qdrant reads Similharity's change
 * numbers, which the EventBase feed follows, and a backend that keeps none answers `{ supported: false, reason }`. A
 * failed read drops the backend's health cache, so the next request sets the backend up again.
 * @param {string} collectionId - Collection ID
 * @param {object} settings - VectFox settings
 * @param {{after?: number|null, limit?: number}} [page] - after: the last number read, null for a full read
 * @returns {Promise<object>} As the backend's readChanges answers
 */
export async function readCollectionChanges(collectionId, settings, page = {}) {
    const backend = await getBackend(settings);
    return await withHealthInvalidation(() => backend.readChanges(collectionId, settings, page), settings);
}

/**
 * Update chunk metadata (no re-embedding)
 * @param {string} collectionId - Collection ID
 * @param {number} hash - Chunk hash
 * @param {object} metadata - Metadata to update (keywords, enabled, etc.)
 * @param {object} settings - VectFox settings
 */
export async function updateChunkMetadata(collectionId, hash, metadata, settings) {
    const backend = await getBackend(settings);
    const result = await backend.updateChunkMetadata(collectionId, hash, metadata, settings);
    invalidateCoreFactsCache(collectionId);
    return result;
}
