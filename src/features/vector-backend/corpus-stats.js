/**
 * ============================================================================
 * CORPUS STATISTICS (full-corpus BM25 IDF source)
 * ============================================================================
 * Lazy, session-cached fetcher that pulls every chunk of a collection via the
 * /chunks/list plugin endpoint, tokenizes each one, and builds:
 *   - totalDocs        (N, used in IDF formula)
 *   - documentFrequencies  (term -> df, used in IDF formula)
 *   - avgDocLength     (used in BM25 length normalization)
 *
 * Gated by settings.bm25_use_corpus_idf. When ON, A1/A2 client-side BM25
 * paths plug these stats into BM25Scorer instead of computing IDF over the
 * local ANN candidate set. See Doc/technical/hybrid-backend-comparison.md, "Collection-wide word rarity".
 *
 * Lifecycle:
 *   - Built lazily on the first getCorpusStats(collectionId) call after page
 *     load OR after the entry is invalidated.
 *   - The build does its tokenize stage in slices and yields to the event loop
 *     between them, so the page stays responsive while the statistics are built.
 *   - Cached in module-level Map for the rest of the session.
 *   - Auto-invalidated by vector-api.js's insert / delete / purge paths
 *     and by collection-export.js's import path. Manual clear is also
 *     available via clearCorpusStatsCache(collectionId|undefined).
 *
 * Invalidation policy is LAZY-rebuild: the entry is just removed; the next
 * getCorpusStats() call sees a cache miss and rebuilds. This pays the rebuild
 * cost during the user's next query, not during the write — auto-sync /
 * vectorization stay snappy and the cost is amortized over future reads.
 * ============================================================================
 */
import { getRequestHeaders } from '../../sillytavern/requests.js';
import { tokenize, getEffectiveCjkTokenizerMode } from '../keyword-search/index.js';
import { getModelFromSettings } from '../embedding/index.js';
import { log } from '../../sillytavern/log.js';
import { checkPluginAvailable } from '../../shared/similharity-plugin.js';
import { readErrorBody } from '../../shared/server-error-text.js';
import { qdrantTarget } from './qdrant-target.js';

const _cache = new Map(); // cacheKey -> { totalDocs, documentFrequencies, avgDocLength, builtAt, tokenizerMode }
const _inflight = new Map(); // cacheKey -> Promise (dedupe concurrent fetches)
const _generations = new Map(); // collectionId -> number (per-collection invalidation counter)

/**
 * Cache key for one collection's stats (Lot B T7, hunt42#5/hunt43#1): the
 * collection alone was wrong — a tokenizer-mode switch kept serving df built
 * with the previous mode's tokens (terms absent from the map score IDF 0).
 * The key therefore carries BOTH mode spellings that can diverge: the mode
 * on the caller's settings copy and the effective mode of the global cutter
 * that tokenize() actually uses (a selected-but-unloaded jieba cuts as intl).
 * Switching back hits the first mode's entry again instead of rebuilding.
 * Generations stay per-collection, so clearing a collection invalidates
 * every mode's build at once (see clearCorpusStatsCache).
 */
function _corpusCacheKey(collectionId, settings) {
    const settingsMode = settings?.cjk_tokenizer_mode || null;
    const effectiveMode = getEffectiveCjkTokenizerMode();
    const modePart = [settingsMode, effectiveMode].filter(Boolean).join('+') || 'intl';
    return {
        key: `${collectionId}\u0000${modePart}`,
        tokenizerMode: effectiveMode || settingsMode || 'intl',
    };
}
let _globalGeneration = 0;

function _getGeneration(collectionId) {
    return {
        global: _globalGeneration,
        collection: _generations.get(collectionId) || 0,
    };
}

function _isSameGeneration(collectionId, captured) {
    return (
        _globalGeneration === captured.global &&
        (_generations.get(collectionId) || 0) === captured.collection
    );
}

const FETCH_LIMIT = 10000;

// The tokenize stage walks up to FETCH_LIMIT chunks. Tokenizing them all in one
// synchronous loop freezes the page for the whole build (CJK segmenters make
// that seconds on a large collection), so the work is sliced: a slice ends
// after TOKENIZE_BATCH_SIZE chunks or TOKENIZE_SLICE_MS of wall time, whichever
// comes first, and then the pass awaits a turn of the event loop. The batch cap
// bounds the amount of work between yields; the time cap keeps a slice short
// when the chunks are long (a single chunk can exceed the time cap).
const TOKENIZE_BATCH_SIZE = 250;
const TOKENIZE_SLICE_MS = 40;

/**
 * Hand the event loop one turn so the page can paint and handle clicks, then
 * resume the pass. A MessageChannel task is a macrotask without the timer
 * clamps (nested setTimeout is clamped to 4 ms, and a hidden tab's timers to
 * one per second), so a long build stays usable in a background window too.
 * The zero-delay timer covers environments without MessageChannel.
 *
 * @returns {Promise<void>}
 */
function _yieldToEventLoop() {
    if (typeof MessageChannel === 'function') {
        return new Promise(resolve => {
            const channel = new MessageChannel();
            channel.port1.onmessage = () => {
                channel.port1.close();
                resolve();
            };
            channel.port2.postMessage(null);
        });
    }
    return new Promise(resolve => setTimeout(resolve, 0));
}

/**
 * Resolve the plugin's `backend` field from the user's vector_backend setting.
 * Matches what vector-api.js sends for chunks/list.
 */
function _pluginBackendName(settings) {
    const b = String(settings?.vector_backend || 'standard').toLowerCase();
    return b === 'standard' ? 'vectra' : b;
}

/**
 * Fetch full-corpus stats for a collection. Cached for the session.
 * Returns null on failure so callers can fall back to local-IDF behavior.
 *
 * @param {string} collectionId
 * @param {object} settings - VectFox settings (uses .source, .model, .vector_backend)
 * @returns {Promise<{totalDocs: number, documentFrequencies: Map<string, number>, avgDocLength: number} | null>}
 */
export async function getCorpusStats(collectionId, settings) {
    if (!collectionId) return null;

    const { key: cacheKey, tokenizerMode } = _corpusCacheKey(collectionId, settings);
    const cached = _cache.get(cacheKey);
    if (cached) return cached;

    const inflight = _inflight.get(cacheKey);
    if (inflight) return inflight;

    const generation = _getGeneration(collectionId);
    const promise = _buildStats(collectionId, settings, generation, tokenizerMode)
        .then(stats => {
            if (stats && _isSameGeneration(collectionId, generation)) {
                _cache.set(cacheKey, stats);
            }
            return stats;
        })
        .catch(err => {
            log.warn(`[CorpusStats] Build failed for ${collectionId}:`, err?.message || err);
            return null;
        })
        .finally(() => {
            if (_inflight.get(cacheKey) === promise) {
                _inflight.delete(cacheKey);
            }
        });
    _inflight.set(cacheKey, promise);
    return promise;
}

async function _buildStats(collectionId, settings, generation, tokenizerMode) {
    // Plugin gate — /chunks/list is a plugin-only endpoint. On standard-backend
    // setups without the plugin (setup 1 of "The e2e tests in 3 setups", Doc/technical/dev_helper.md), calling it
    // produces a 404 that lights up the DevTools network panel red even though
    // the corpus-IDF feature legitimately falls back to local-IDF BM25.
    //
    // Checking pluginAvailable upfront lets us skip the request entirely on
    // no-plugin machines and return null cleanly — the caller's
    // `if (!corpusStats)` path is the same fallback it would have taken on
    // 404 anyway, minus the noise.
    //
    // Uses the session-cached probe, so a corpus-stats build does not re-hit /health.
    try {
        if (!(await checkPluginAvailable())) {
            // Returning null is the documented "no corpus-IDF available" signal.
            // No throw → no "[CorpusStats] Build failed" WARN (that message was
            // misleading on no-plugin setups, where there's no failure — just a
            // user-chosen configuration that doesn't support corpus-IDF).
            return null;
        }
    } catch (err) {
        // If the plugin-availability check itself fails (shouldn't happen),
        // fall through to the fetch path — preserves prior behavior so we
        // don't accidentally lose corpus-IDF on a probe glitch.
        log.warn(`[CorpusStats] Plugin-availability check failed for ${collectionId}, attempting /chunks/list anyway: ${err?.message || err}`);
    }

    // Per-stage timing so a slow build tells us WHICH stage is the choke point:
    //   1. HTTP fetch  → server-side work + network (large collections = lots of bytes)
    //   2. JSON parse  → usually negligible, can spike on huge arrays
    //   3. Tokenize    → main-thread CPU; CJK tokenizers (Jieba/Intl.Segmenter)
    //                    can be the dominant cost on chat content
    //   4. df-map build → cheap (O(unique-tokens))
    //
    // Timing line at lifecycle level — corpus-stats build happens at most once
    // per session per collection, so the noise is minimal and the timing data
    // is critical for diagnosing slow first-queries.
    const _now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const _ms = (start) => Math.round(_now() - start);
    const tStart = _now();

    // Stage 1 — HTTP fetch
    const tFetch = _now();
    const target = _pluginBackendName(settings) === 'qdrant' ? qdrantTarget(collectionId, settings) : { collectionId, filters: {} };
    const response = await fetch('/api/plugins/similharity/chunks/list', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({
            backend: _pluginBackendName(settings),
            collectionId: target.collectionId,
            filters: target.filters,
            source: settings?.embedding_provider || 'transformers',
            model: getModelFromSettings(settings),
            limit: FETCH_LIMIT,
            includeVectors: false,
        }),
    });
    if (!response.ok) {
        throw new Error(`chunks/list ${response.status}: ${await readErrorBody(response)}`);
    }
    const tFetchMs = _ms(tFetch);

    // Stage 2 — JSON parse
    const tParse = _now();
    const data = await response.json();
    const items = Array.isArray(data?.items) ? data.items : [];
    const tParseMs = _ms(tParse);

    // Stage 3 — Tokenize every chunk + accumulate df. This is CPU-bound JS on
    // the main thread; for CJK collections with Jieba/Intl.Segmenter it often
    // dominates total build time. It is sliced (see TOKENIZE_BATCH_SIZE above)
    // so the page keeps responding while the statistics are built. The numbers
    // are identical to a single uninterrupted pass: same loop, same order, same
    // accumulation — only the moments it pauses change.
    const tTokenize = _now();
    const documentFrequencies = new Map();
    let totalLength = 0;
    let totalTokens = 0;
    let skipped = 0;
    let slices = 0;
    let tokenizeWorkMs = 0;
    let sliceStart = tTokenize;
    let sliceChunks = 0;
    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const text = item?.text || item?.metadata?.text || '';
        if (text) {
            // Raw (non-deduped) tokens: avgDocLength must be over raw lengths
            // so it stays commensurate with the client BM25 indexer's document
            // lengths, which now keep real term frequency (dedupe:false there
            // too). Document frequencies stay deduped — one count per term per
            // chunk — via the Set below.
            const tokens = tokenize(text, { dedupe: false });
            totalLength += tokens.length;
            totalTokens += tokens.length;
            for (const term of new Set(tokens)) {
                documentFrequencies.set(term, (documentFrequencies.get(term) || 0) + 1);
            }
            sliceChunks++;
        } else {
            skipped++;
        }

        // Yield between slices, but not after the final chunk.
        if (i + 1 < items.length &&
            (sliceChunks >= TOKENIZE_BATCH_SIZE || _now() - sliceStart >= TOKENIZE_SLICE_MS)) {
            tokenizeWorkMs += _now() - sliceStart;
            await _yieldToEventLoop();
            if (generation && !_isSameGeneration(collectionId, generation)) {
                log.trace(`[CorpusStats] Build aborted after yield for "${collectionId}" (cache invalidated)`);
                return null;
            }
            slices++;
            sliceStart = _now();
            sliceChunks = 0;
        }
    }
    if (generation && !_isSameGeneration(collectionId, generation)) {
        log.trace(`[CorpusStats] Build discarded for "${collectionId}" (cache invalidated)`);
        return null;
    }
    tokenizeWorkMs += _now() - sliceStart;
    // Wall time includes the yields (the build is deliberately paced); the work
    // portion is what the old single-pass timing measured.
    const tTokenizeMs = _ms(tTokenize);

    const stats = {
        totalDocs: items.length,
        documentFrequencies,
        avgDocLength: items.length > 0 ? totalLength / items.length : 0,
        builtAt: Date.now(),
        // The effective tokenizer mode these tokens were cut with, for the
        // effective-IDF-mode log lines in vector-api/hybrid-search (hunt43#2).
        tokenizerMode,
    };

    const totalMs = _ms(tStart);
    log.lifecycle(
        `[CorpusStats] Built for ${collectionId} in ${totalMs}ms ` +
        `(fetch=${tFetchMs}ms, parse=${tParseMs}ms, tokenize+df=${Math.round(tokenizeWorkMs)}ms work ` +
        `in ${tTokenizeMs}ms wall across ${slices} slice(s)) ` +
        `→ N=${stats.totalDocs}${skipped ? ` (${skipped} empty skipped)` : ''}, ` +
        `uniqueTerms=${documentFrequencies.size}, totalTokens=${totalTokens}, ` +
        `avgLen=${stats.avgDocLength.toFixed(1)}`
    );
    return stats;
}

/**
 * Clear the cache. Pass a collectionId to clear just one collection, or omit
 * to clear everything. Call after re-indexing or major collection edits.
 *
 * Logs at Verbose what it removed and the cache size, on every call: the
 * insert, delete and purge paths call it too.
 */
export function clearCorpusStatsCache(collectionId) {
    const sizeBefore = _cache.size;
    let hadEntry = false;
    if (collectionId) {
        _generations.set(collectionId, (_generations.get(collectionId) || 0) + 1);
        // Every mode's entry for this collection goes (keys are collection+mode).
        const prefix = `${collectionId}\u0000`;
        for (const key of [..._cache.keys()]) {
            if (key.startsWith(prefix)) { _cache.delete(key); hadEntry = true; }
        }
        for (const key of [..._inflight.keys()]) {
            if (key.startsWith(prefix)) _inflight.delete(key);
        }
    } else {
        _globalGeneration += 1;
        _generations.clear();
        _cache.clear();
        _inflight.clear();
    }
    if (collectionId) {
        log.verbose(`[CorpusStats] Manual clear: ${hadEntry ? 'removed' : 'no entry for'} "${collectionId}" (cache size: ${sizeBefore} → ${_cache.size})`);
    } else {
        log.verbose(`[CorpusStats] Manual clear: removed all ${sizeBefore} cached collection(s)`);
    }
}
