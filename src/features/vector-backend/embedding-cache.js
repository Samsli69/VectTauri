/**
 * ============================================================================
 * EXACT EMBEDDING CACHE
 * ============================================================================
 * An embedding is a paid request — a remote provider measured 2 895–16 003 ms
 * for one query in this repo — and the same text is embedded again and again:
 * a swipe, a regenerate, a retry, and Agent Mode's fan-out of several searches
 * over one text each bought their own vector.
 *
 * This module keeps the vector a text already got, keyed by everything that
 * decides it: the provider, the model, the vector's dimension, and a SHA-256 of
 * the trimmed text. The key never holds the text or a secret, so a bound size
 * and a log line cannot leak either. The key is exact: a near-match is a miss,
 * never another text's vector, because the only way in is the digest of the
 * very text that comes out.
 *
 * Two callers that ask for one text at the same moment share the one provider
 * call in flight (single-flight), and a batch asks once for the unique texts it
 * has no vector for. Each caller's AbortSignal is isolated: cancelling caller A
 * rejects only A and aborts the underlying request only when every active
 * subscriber has cancelled. The cache is a small LRU: EMBEDDING_CACHE_MAX_ENTRIES
 * entries, the least recently used evicted first.
 *
 * Session counters for Diagnostics, reset by clearEmbeddingCache() and
 * resetEmbeddingCacheCounters(), count texts, not calls: `requested` texts
 * entering the cache, `hits` served from it, `shared` texts that joined an
 * in-flight request (another caller's or an earlier duplicate in the same
 * batch), `misses` texts that started a new flight, `bypassed` texts embedded
 * with no digest (no SubtleCrypto), and `evictions` cache entries dropped at the
 * LRU bound. A text with no digest is the only bypass these counters see: a
 * caller that skips the cache (`skipCache`) never enters this module.
 * ============================================================================
 */

import { log } from '../../sillytavern/log.js';

/** How many vectors the cache keeps. A few hundred queries is plenty between page loads. */
export const EMBEDDING_CACHE_MAX_ENTRIES = 256;

/** Key -> vector, in least-recently-used order: the first key is the next to evict. */
const vectors = new Map();

/** `${provider}\0${model}\0${endpoint}` -> the model's vector dimension, which its keys carry. */
const dimensions = new Map();

/** Provider, model, endpoint and text digest -> in-flight single-flight entry. */
const inFlight = new Map();

/** Session counters for Diagnostics; no text, key or secret ever enters them. */
const counters = { requested: 0, hits: 0, shared: 0, misses: 0, bypassed: 0, evictions: 0 };

const TEXT_ENCODER = new TextEncoder();

const modelKey = (provider, model, endpoint) => `${provider}\u0000${model}\u0000${endpoint}`;

const flightKey = (provider, model, endpoint, textHash) => `${provider}\u0000${model}\u0000${endpoint}\u0000${textHash}`;

function createAbortError(message = 'Embedding request aborted') {
    return Object.assign(new Error(message), { name: 'AbortError' });
}

/**
 * The cache key of one text under one provider and model. Exported for tests and callers that reason about identity;
 * callers otherwise go through embeddingFromCacheOr / embeddingsFromCacheOr.
 *
 * @param {string} provider
 * @param {string} model
 * @param {number} dimension
 * @param {string} textHash
 * @param {string} [endpoint='']
 * @returns {string}
 */
export function embeddingCacheKey(provider, model, dimension, textHash, endpoint = '') {
    return `${provider}\u0000${model}\u0000${endpoint}\u0000${dimension}\u0000${textHash}`;
}

/**
 * SHA-256 of a text's trimmed form, as hex, or '' where the WebView has no SubtleCrypto (no secure context): the
 * cache is bypassed there rather than keyed by a weaker digest that could collide.
 *
 * @param {string} text
 * @returns {Promise<string>}
 */
export async function hashEmbeddingText(text) {
    const normalized = String(text ?? '').trim();
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return '';
    const digest = await subtle.digest('SHA-256', TEXT_ENCODER.encode(normalized));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** A cached vector, moved to the most-recently-used end of the LRU. */
function take(key) {
    const vector = vectors.get(key);
    if (vector === undefined) return undefined;
    vectors.delete(key);
    vectors.set(key, vector);
    return vector;
}

/** Store a vector under its exact key, evicting the least recently used entries over the bound. */
function keep(provider, model, endpoint, textHash, vector) {
    const dimension = vector.length;
    dimensions.set(modelKey(provider, model, endpoint), dimension);
    const key = embeddingCacheKey(provider, model, dimension, textHash, endpoint);
    vectors.delete(key);
    vectors.set(key, vector);
    while (vectors.size > EMBEDDING_CACHE_MAX_ENTRIES) {
        const oldest = vectors.keys().next().value;
        vectors.delete(oldest);
        counters.evictions += 1;
    }
}

/**
 * The cache's size, bound and session counters, for Diagnostics and tests. Counters are per text: every text entering
 * the cache ends in one of `hits`, `shared`, `misses` or `bypassed`, so those four add up to `requested`.
 * @returns {{size: number, max: number, inFlight: number, requested: number, hits: number, shared: number,
 *   misses: number, bypassed: number, evictions: number}}
 */
export function embeddingCacheStats() {
    return {
        size: vectors.size,
        max: EMBEDDING_CACHE_MAX_ENTRIES,
        inFlight: inFlight.size,
        requested: counters.requested,
        hits: counters.hits,
        shared: counters.shared,
        misses: counters.misses,
        bypassed: counters.bypassed,
        evictions: counters.evictions,
    };
}

/**
 * Zero the cache's session counters without touching cached vectors, known dimensions or flights in progress.
 */
export function resetEmbeddingCacheCounters() {
    counters.requested = 0;
    counters.hits = 0;
    counters.shared = 0;
    counters.misses = 0;
    counters.bypassed = 0;
    counters.evictions = 0;
}

/**
 * Forget every cached vector, every known dimension, and every in-flight entry. A provider change or an index rebuilt
 * with another model calls this; the requests already sent still settle for their callers. The session counters are
 * reset with the vectors, so "since load or reset" starts again here.
 */
export function clearEmbeddingCache() {
    const before = embeddingCacheStats();
    vectors.clear();
    dimensions.clear();
    inFlight.clear();
    resetEmbeddingCacheCounters();
    log.verbose(`[EmbeddingCache] cleared ${before.size} vector(s) and ${before.inFlight} in-flight request(s)`);
}

function subscribeToFlight(flightEntry, subscriberList, signal) {
    let resolveSub;
    let rejectSub;
    const promise = new Promise((res, rej) => {
        resolveSub = res;
        rejectSub = rej;
    });
    const subscriber = {
        resolve: resolveSub,
        reject: rejectSub,
        settled: false,
    };
    flightEntry.subscribers.add(subscriber);
    subscriberList.push({ flightEntry, subscriber });
    if (signal?.aborted) {
        flightEntry.subscribers.delete(subscriber);
        subscriber.settled = true;
        rejectSub(createAbortError());
    }
    return promise;
}

function settleFlight(flightEntry, kind, value) {
    if (flightEntry.settled) return;
    flightEntry.settled = true;
    for (const sub of flightEntry.subscribers) {
        if (sub.settled) continue;
        sub.settled = true;
        if (kind === 'ok') sub.resolve(value);
        else sub.reject(value);
    }
    flightEntry.subscribers.clear();
}

// A batch fails as a whole on a per-item input error when one text is over the provider's token limit: retrying each
// text alone lets the others through and fails only the bad one. Only a real HTTP 400 about the input qualifies — a
// 5xx, a timeout or a quota error that happens to say "token", "context", "length" or "input" does not, and neither
// does a 400 about the setup (a missing key, model or URL). The built-in transport wraps a provider 400 in its own 502
// ("... embedding: 400 Bad Request (the server says the input is too long)"), so a 400 stated in the message counts.
const INPUT_TOO_LONG = /context[ _-]?length|too many tokens|too long|maximum (?:context|input|prompt) (?:length|tokens)|token limit|input.{0,24}(?:length|size|tokens)|invalid input|bad input|exceeds? (?:the )?(?:context|token|maximum|length)|reduce (?:the )?(?:input|length|text|tokens)|payload too large/i;

// The 400 a failure states with its HTTP context ("HTTP 400", "400 Bad Request", "status 400", "failed: 400 -"); a
// bare number in prose is not read (same reading as src/shared/non-retryable-error.js).
const BAD_REQUEST_STATED = [
    /\bHTTP(?:\/\d(?:\.\d)?)?\s+["']?400\b/i,
    /\b(?:status(?:\s+code)?|statusCode|code)\b["']?\s*[:=]?\s*["']?400\b/i,
    /\bfailed with\s+(?:status\s+|HTTP\s+)?["']?400\b/i,
    /\b400\s+Bad Request\b/i,
    /:\s*400\s+-\s/,
];

function isBatchItemError(error) {
    if (!error) return false;
    const message = String(error.message || '');
    const statesBadRequest = Number(error.status) === 400 || BAD_REQUEST_STATED.some(pattern => pattern.test(message));
    return statesBadRequest && INPUT_TOO_LONG.test(message);
}

/**
 * Embed each text once, through the cache and single-flight.
 *
 * A text with a cached vector is served without a request. A text with a request in flight — from this call or a
 * concurrent one — waits for that request instead of starting a second. Every remaining unique text goes to
 * `embedMissing` in one call, in the order the texts first appear, and its vectors are cached.
 *
 * @param {string[]} texts - Texts to embed, duplicates included
 * @param {{provider: string, model: string, endpoint?: string}} identity - What decides the vectors
 * @param {(missingTexts: string[], signal?: AbortSignal) => Promise<Array<number[]|null>>} embedMissing - Embeds the
 *   texts it is given, in their order; a null vector (a backend that embeds server-side) is returned but never cached
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<Array<number[]|null>>} One vector for each input text, in its order
 */
export async function embeddingsFromCacheOr(texts, { provider, model, endpoint = '' }, embedMissing, { signal = null } = {}) {
    if (signal?.aborted) throw createAbortError();

    const hashes = await Promise.all(texts.map(hashEmbeddingText));
    if (signal?.aborted) throw createAbortError();

    // No digest, no exact key: embed everything now rather than key by something that could collide.
    if (hashes.some(hash => !hash)) {
        counters.requested += texts.length;
        counters.bypassed += texts.length;
        return embedMissing(texts, signal || undefined);
    }

    const knownDimension = dimensions.get(modelKey(provider, model, endpoint));
    const missing = new Map(); // textHash -> text
    const flights = new Map(); // textHash -> flightEntry
    const batchController = new AbortController();
    const mySubscriptions = [];
    const ownSubscribersPerFlight = new Map(); // flightEntry -> count created by this call

    const waiting = texts.map((text, index) => {
        const textHash = hashes[index];
        counters.requested += 1;
        if (knownDimension !== undefined) {
            const hit = take(embeddingCacheKey(provider, model, knownDimension, textHash, endpoint));
            if (hit !== undefined) {
                counters.hits += 1;
                return Promise.resolve(hit);
            }
        }

        const key = flightKey(provider, model, endpoint, textHash);
        let flightEntry = inFlight.get(key);
        // A flight whose request was cancelled has only its rejection left to give: this caller starts its own.
        if (!flightEntry || flightEntry.controller.signal.aborted) {
            flightEntry = {
                controller: batchController,
                subscribers: new Set(),
                settled: false,
            };
            flights.set(textHash, flightEntry);
            missing.set(textHash, text);
            inFlight.set(key, flightEntry);
            counters.misses += 1;
        } else {
            counters.shared += 1;
        }

        ownSubscribersPerFlight.set(flightEntry, (ownSubscribersPerFlight.get(flightEntry) || 0) + 1);
        return subscribeToFlight(flightEntry, mySubscriptions, signal);
    });

    let onAbort = null;
    if (signal && mySubscriptions.length > 0) {
        onAbort = () => {
            const abortErr = createAbortError();
            const controllersToCheck = new Set();
            for (const { flightEntry, subscriber } of mySubscriptions) {
                if (subscriber.settled) continue;
                subscriber.settled = true;
                flightEntry.subscribers.delete(subscriber);
                subscriber.reject(abortErr);
                controllersToCheck.add(flightEntry.controller);
            }
            for (const controller of controllersToCheck) {
                // Cancel the underlying network request only if NO active subscriber remains on any flight sharing it.
                const hasActiveSubscriber = [...inFlight.values()].some(
                    entry => entry.controller === controller && entry.subscribers.size > 0,
                ) || [...flights.values()].some(
                    entry => entry.controller === controller && entry.subscribers.size > 0,
                );
                if (!hasActiveSubscriber && !controller.signal.aborted) {
                    controller.abort();
                }
            }
        };
        signal.addEventListener('abort', onAbort, { once: true });
    }

    if (flights.size > 0) {
        const missingTexts = [...missing.values()];
        const flightEntries = [...flights.entries()];
        (async () => {
            try {
                const vectors = await embedMissing(missingTexts, batchController.signal);
                if (!Array.isArray(vectors) || vectors.length !== missingTexts.length) {
                    throw new Error(`the embedding backend returned ${Array.isArray(vectors) ? vectors.length : 'no'} vector(s) for ${missingTexts.length} text(s)`);
                }
                let index = 0;
                for (const [textHash, flightEntry] of flightEntries) {
                    const vector = vectors[index++];
                    if (vector instanceof Error) {
                        settleFlight(flightEntry, 'err', vector);
                        continue;
                    }
                    if (Array.isArray(vector) && vector.length > 0) {
                        keep(provider, model, endpoint, textHash, vector);
                    }
                    settleFlight(flightEntry, 'ok', vector);
                }
            } catch (error) {
                const hasExternalSubscriber = flightEntries.some(
                    ([, entry]) => entry.subscribers.size > (ownSubscribersPerFlight.get(entry) || 0),
                );
                const canIsolate = missingTexts.length > 1
                    && !batchController.signal.aborted
                    && error?.name !== 'AbortError'
                    && error?.code !== 'invalid_model_config'
                    && (hasExternalSubscriber || isBatchItemError(error));

                if (canIsolate) {
                    await Promise.all(flightEntries.map(async ([textHash, flightEntry], idx) => {
                        if (flightEntry.subscribers.size === 0) {
                            settleFlight(flightEntry, 'err', error);
                            return;
                        }
                        try {
                            const single = await embedMissing([missingTexts[idx]], batchController.signal);
                            if (!Array.isArray(single) || single.length !== 1) {
                                throw new Error(`the embedding backend returned ${Array.isArray(single) ? single.length : 'no'} vector(s) for 1 text(s)`);
                            }
                            const vector = single[0];
                            if (vector instanceof Error) {
                                settleFlight(flightEntry, 'err', vector);
                                return;
                            }
                            if (Array.isArray(vector) && vector.length > 0) {
                                keep(provider, model, endpoint, textHash, vector);
                            }
                            settleFlight(flightEntry, 'ok', vector);
                        } catch (itemError) {
                            settleFlight(flightEntry, 'err', itemError);
                        }
                    }));
                } else {
                    for (const [, flightEntry] of flightEntries) {
                        settleFlight(flightEntry, 'err', error);
                    }
                }
            } finally {
                for (const [textHash, flightEntry] of flightEntries) {
                    const key = flightKey(provider, model, endpoint, textHash);
                    if (inFlight.get(key) === flightEntry) {
                        inFlight.delete(key);
                    }
                }
            }
        })();
    }

    try {
        return await Promise.all(waiting);
    } finally {
        if (signal && onAbort) {
            signal.removeEventListener('abort', onAbort);
        }
    }
}

/**
 * One text's embedding, served from the cache or from `embed`, with concurrent calls for it sharing one request.
 *
 * @param {string} text
 * @param {{provider: string, model: string, endpoint?: string}} identity - What decides the vector
 * @param {(signal?: AbortSignal) => Promise<number[]|null>} embed
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<number[]|null>}
 */
export async function embeddingFromCacheOr(text, identity, embed, options = {}) {
    const [vector] = await embeddingsFromCacheOr(
        [String(text ?? '')],
        identity,
        async (_missing, batchSignal) => [await embed(batchSignal)],
        options,
    );
    return vector;
}
