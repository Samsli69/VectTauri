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
 * has no vector for. The cache is a small LRU: EMBEDDING_CACHE_MAX_ENTRIES
 * entries, the least recently used evicted first.
 * ============================================================================
 */

import { log } from '../../sillytavern/log.js';

/** How many vectors the cache keeps. A few hundred queries is plenty between page loads. */
export const EMBEDDING_CACHE_MAX_ENTRIES = 256;

/** Key -> vector, in least-recently-used order: the first key is the next to evict. */
const vectors = new Map();

/** `${provider}\0${model}` -> the model's vector dimension, which its keys carry. */
const dimensions = new Map();

/** Provider, model and text digest -> the promise of the one request in flight for it. */
const inFlight = new Map();

const TEXT_ENCODER = new TextEncoder();

const modelKey = (provider, model, endpoint) => `${provider}\u0000${model}\u0000${endpoint}`;

const flightKey = (provider, model, endpoint, textHash) => `${provider}\u0000${model}\u0000${endpoint}\u0000${textHash}`;

/**
 * The cache key of one text under one provider and model. Exported for tests and callers that reason about identity;
 * callers otherwise go through embeddingFromCacheOr / embeddingsFromCacheOr.
 *
 * @param {string} provider
 * @param {string} model
 * @param {number} dimension
 * @param {string} textHash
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
    }
}

/**
 * The cache's size and bound, for the settings panel's clear and for tests.
 * @returns {{size: number, max: number, inFlight: number}}
 */
export function embeddingCacheStats() {
    return { size: vectors.size, max: EMBEDDING_CACHE_MAX_ENTRIES, inFlight: inFlight.size };
}

/**
 * Forget every cached vector, every known dimension, and every in-flight entry. A provider change or an index rebuilt
 * with another model calls this; the requests already sent still settle for their callers.
 */
export function clearEmbeddingCache() {
    const before = embeddingCacheStats();
    vectors.clear();
    dimensions.clear();
    inFlight.clear();
    log.verbose(`[EmbeddingCache] cleared ${before.size} vector(s) and ${before.inFlight} in-flight request(s)`);
}

/** One cache-miss slot of a call: the text to embed, and the promise its callers wait on. */
function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

/**
 * Embed each text once, through the cache and single-flight.
 *
 * A text with a cached vector is served without a request. A text with a request in flight — from this call or a
 * concurrent one — waits for that request instead of starting a second. Every remaining unique text goes to
 * `embedMissing` in one call, in the order the texts first appear, and its vectors are cached.
 *
 * @param {string[]} texts - Texts to embed, duplicates included
 * @param {{provider: string, model: string}} identity - What decides the vectors
 * @param {(missingTexts: string[]) => Promise<Array<number[]|null>>} embedMissing - Embeds the texts it is given, in
 *   their order; a null vector (a backend that embeds server-side) is returned but never cached
 * @returns {Promise<Array<number[]|null>>} One vector for each input text, in its order
 */
export async function embeddingsFromCacheOr(texts, { provider, model, endpoint = '' }, embedMissing) {
    const hashes = await Promise.all(texts.map(hashEmbeddingText));
    // No digest, no exact key: embed everything now rather than key by something that could collide.
    if (hashes.some(hash => !hash)) return embedMissing(texts);

    const knownDimension = dimensions.get(modelKey(provider, model, endpoint));
    const missing = new Map(); // textHash -> text
    const flights = new Map(); // textHash -> deferred
    const waiting = texts.map((text, index) => {
        const textHash = hashes[index];
        if (knownDimension !== undefined) {
            const hit = take(embeddingCacheKey(provider, model, knownDimension, textHash, endpoint));
            if (hit !== undefined) return Promise.resolve(hit);
        }

        const shared = inFlight.get(flightKey(provider, model, endpoint, textHash));
        if (shared) return shared;

        let flight = flights.get(textHash);
        if (!flight) {
            flight = deferred();
            flights.set(textHash, flight);
            missing.set(textHash, text);
            inFlight.set(flightKey(provider, model, endpoint, textHash), flight.promise);
        }
        return flight.promise;
    });

    if (flights.size > 0) {
        const missingTexts = [...missing.values()];
        try {
            const vectors = await embedMissing(missingTexts);
            if (!Array.isArray(vectors) || vectors.length !== missingTexts.length) {
                throw new Error(`the embedding backend returned ${Array.isArray(vectors) ? vectors.length : 'no'} vector(s) for ${missingTexts.length} text(s)`);
            }
            let index = 0;
            for (const [textHash, flight] of flights) {
                const vector = vectors[index++];
                if (Array.isArray(vector) && vector.length > 0) keep(provider, model, endpoint, textHash, vector);
                flight.resolve(vector);
            }
        } catch (error) {
            for (const flight of flights.values()) flight.reject(error);
        } finally {
            for (const textHash of flights.keys()) inFlight.delete(flightKey(provider, model, endpoint, textHash));
        }
    }

    return Promise.all(waiting);
}

/**
 * One text's embedding, served from the cache or from `embed`, with concurrent calls for it sharing one request.
 *
 * @param {string} text
 * @param {{provider: string, model: string}} identity - What decides the vector
 * @param {() => Promise<number[]|null>} embed
 * @returns {Promise<number[]|null>}
 */
export async function embeddingFromCacheOr(text, identity, embed) {
    const [vector] = await embeddingsFromCacheOr([String(text ?? '')], identity, async () => [await embed()]);
    return vector;
}
