/**
 * ============================================================================
 * EVENTBASE RETRIEVAL
 * ============================================================================
 * Retrieves and re-ranks EventRecord objects from Qdrant for prompt injection.
 *
 * Pipeline:
 *  1. Dual vector query — user's last message + full context (Promise.all), each without the
 *     events below the similarity threshold (eventbase-search.js); merge by max score. Each
 *     embedding and each collection's search is a step of the search's timed run
 *     (src/shared/timed-run.js), whose signal cancels its requests: a failure in the chat's
 *     own collection ends the run, as the turn needs both texts' events or none
 *  2. Filter by minimum importance
 *  3. Re-rank using weighted formula: cosine + importance + persist + recency
 *  4. Suppress near-duplicate events (same type + high character overlap)
 *  5. Return top-K events with debug metadata, repeats of one event type ceding seats to other types
 * ============================================================================
 */

import { currentMemory, memoryDiscount } from './memory-tiers.js';
import { getQueryVector, getBackendForCollection, getBackend } from '../vector-backend/index.js';
import { embeddingProviderLabel, searchPieces } from '../embedding/index.js';
import { getCurrentChatId } from '../../sillytavern/chat.js';
import { getChatUUID, parseRegistryKey } from '../../shared/collection-ids.js';
import { dedupeAgainstCoreFacts } from '../collections/index.js';
import { sceneRecall } from './eventbase-scene-recall.js';
import { parseEmbedText } from './eventbase-schema.js';
import { readEntityMerges } from './story-arc-entities.js';
import { eventSearchSettings, eventSimilarityOf, keepRerankedEventsAtThreshold, searchEventCollection, databaseSearchStepOf } from './eventbase-search.js';
import { checkPluginAvailable } from '../../shared/similharity-plugin.js';
import { pairBoost } from '../../shared/scene-budget-core.js';
import { eventVarietyStrength, eventsCededToVariety, pickVariedEvents } from './event-variety-core.js';
import { isInvalidModelConfigError } from '../../shared/model-config-notifier.js';
import { ON_STEP_FAILURE, STEP_KINDS } from '../../shared/timed-run.js';
import { log } from '../../sillytavern/log.js';

import { buildRetrievalTrace, isInspectorEnabled, recordRetrievalTrace } from '../../shared/retrieval-trace.js';
import { formatCoreFactsBlock } from '../../shared/eventbase-injection-core.js';

// ---------------------------------------------------------------------------
// Default re-rank weights (tuned for long-form SillyTavern RP)
// ---------------------------------------------------------------------------

const DEFAULT_WEIGHTS = {
    cosine: 0.55,
    importance: 0.20,
    persist: 0.15,
    recency: 0.10,
};

// ---------------------------------------------------------------------------
// Re-rank helpers
// ---------------------------------------------------------------------------

/**
 * The key a name or event type compares by in the duplicate check: trimmed, composed and
 * decomposed spellings and accents folded (Zoë = Zoe, Aria␣ = Aria), case folded
 * (Combat = combat). Comparison only — stored names stay as written.
 * @param {unknown} value
 * @returns {string}
 */
function _comparisonKey(value) {
    return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC').toLowerCase().trim();
}

/**
 * StoryArc merges ({ kept name: [other names] }) as comparison keys: every name of one
 * entity keys as its kept name, so an alias (the Queen) compares as the name it merged into.
 * @param {Record<string, string[]>|null} entityMerges
 * @returns {Map<string, string>}
 */
function _keptKeyByNameKey(entityMerges) {
    const byKey = new Map();
    for (const [kept, others] of Object.entries(entityMerges ?? {})) {
        const keptKey = _comparisonKey(kept);
        if (keptKey) byKey.set(keptKey, keptKey);
        for (const other of Array.isArray(others) ? others : []) {
            const otherKey = _comparisonKey(other);
            if (otherKey) byKey.set(otherKey, keptKey);
        }
    }
    return byKey;
}

/**
 * Compute overlap ratio between two string arrays (Jaccard index) on comparison keys
 * (_comparisonKey, with StoryArc merges resolved to kept names when given). Two empty
 * casts compare equal (1): no cast on either side is no mismatch, never a forced 0 that
 * could never call a repeat a duplicate. One empty cast against a named one is 0.
 * @param {string[]} a
 * @param {string[]} b
 * @param {Record<string, string[]>|null} [entityMerges]
 * @returns {number} 0..1
 */
function _characterOverlap(a, b, entityMerges = null) {
    const keptKeyByNameKey = entityMerges ? _keptKeyByNameKey(entityMerges) : null;
    const keysOf = (list) => new Set((Array.isArray(list) ? list : [])
        .map(value => {
            const key = _comparisonKey(value);
            return keptKeyByNameKey?.get(key) ?? key;
        })
        .filter(Boolean));
    const setA = keysOf(a);
    const setB = keysOf(b);
    if (setA.size === 0 && setB.size === 0) return 1;
    if (setA.size === 0 || setB.size === 0) return 0;
    let intersection = 0;
    for (const v of setA) {
        if (setB.has(v)) intersection++;
    }
    return intersection / (setA.size + setB.size - intersection);
}

/**
 * Recency bonus: exponential decay over the distance from the latest message.
 * Events whose source window ends near the current chat tail score higher.
 * @param {object} event
 * @param {number} chatLength
 * @returns {number} 0..1
 */
function _recencyBonus(event, chatLength) {
    if (!chatLength || chatLength === 0) return 0.5;
    const endIdx = event.source_window_end ?? 0;
    const age = chatLength - endIdx;
    // Half-life scales with chat length: 20% of total messages (floor 40).
    // In a 2000-msg chat the half-life is 400 msgs so old foundational events
    // still contribute; in a short 100-msg chat it stays at a minimum of 40.
    const halfLife = Math.max(40, chatLength * 0.20);
    return Math.pow(0.5, Math.max(0, age) / halfLife);
}

/**
 * Normalize 4 weights so they sum to 1.0.
 * @param {object} w
 * @returns {object}
 */
function _normalizeWeights(w) {
    const sum = w.cosine + w.importance + w.persist + w.recency;
    if (sum <= 0) return { ...DEFAULT_WEIGHTS };
    return {
        cosine: w.cosine / sum,
        importance: w.importance / sum,
        persist: w.persist / sum,
        recency: w.recency / sum,
    };
}

/**
 * Resolve the anchor boost amount from settings (clamped to [0, 0.5]).
 * Shared by the main scoring loop and compare-mode JS scoring.
 */
function _resolveAnchorBoostAmount(settings) {
    return typeof settings.eventbase_anchor_boost === 'number'
        ? Math.max(0, Math.min(0.5, settings.eventbase_anchor_boost))
        : 0.20;
}

/**
 * Compute anchor boost for a single event metadata object — same semantic as the
 * inline check at the bottom of `retrieveEvents`. Kept in a helper so the
 * compare-mode JS pipeline can use it without duplicating the substring logic.
 */
/** A one-on-one's pair bonus among a trace's score parts, where it added any. */
const adjustments = event => ({
            ...(event._pairBoost > 0 ? { pair: event._pairBoost } : {}),
            ...(event._ageDiscount > 0 ? { age: event._ageDiscount } : {}),
        });

function _anchorBoostFor(meta, anchorText, anchorAmount) {
    if (!(anchorAmount > 0) || !anchorText) return 0;
    return (meta.keywords || []).some(k => k.length >= 2 && anchorText.includes(k.toLowerCase()))
        ? anchorAmount : 0;
}

/**
 * Compute the legacy JS final score for an event — same formula as the inline
 * loop at line 211+ of `retrieveEvents`. Used by compare mode for the parallel
 * JS path's scoring. Returns _finalScore on the meta object (not mutated).
 */
function _jsFinalScore(meta, weights, chatLength, anchorText, anchorAmount) {
    const cosineScore = eventSimilarityOf(meta);
    const importanceNorm = (meta.importance ?? 5) / 10;
    const persistBonus = meta.should_persist === true ? 1 : 0;
    const recencyBonus = _recencyBonus(meta, chatLength);
    const anchorBoost = _anchorBoostFor(meta, anchorText, anchorAmount);
    return weights.cosine * cosineScore
         + weights.importance * importanceNorm
         + weights.persist * persistBonus
         + weights.recency * recencyBonus
         + anchorBoost;
}

/**
 * Run a single live (collection, queryText) lookup. Branches between the native
 * rerank path and the plain EventBase search (searchEventCollection). Both drop the
 * events below the similarity threshold. In compare mode, fires the
 * JS path in parallel for observability — its results never escape this helper.
 * Every path, including each fallback, reuses `queryVector` — the query text's
 * embedding, computed once by retrieveEvents — so nothing here re-embeds the text.
 * Every request takes `signal`, its step's in the search's timed run, and once it
 * fires no fallback runs.
 *
 * @returns {Promise<Array<object>>} candidate metadata array (each tagged with _hash)
 */
async function _runOneLiveQuery({
    colId, queryText, queryVector, topK, ebSettings, settings,
    useNativeRerank, rerankParams, compareMode, comparisonLog,
    chatLength, anchorText, anchorBoostAmount, rerankWeights, signal,
}) {
    // Decide if native rerank is feasible for this specific collection. Even
    // when the global flag is on, an archive collection routed through Vectra
    // would fall back to the JS path. Duck-typed on the method presence so we
    // don't depend on a `.type` property the base interface doesn't define.
    if (useNativeRerank) {
        try {
            const parsed = parseRegistryKey(colId);
            const backend = parsed.backend
                ? await getBackendForCollection(parsed.backend, settings)
                : await getBackend(settings);
            if (backend && typeof backend.hybridQueryWithRerank === 'function') {
                const tStart = performance.now();

                // Fire JS comparison in parallel with native rerank so its latency
                // is hidden behind the native query rather than added on top.
                const JS_COMPARE_TIMEOUT_MS = 15_000;
                let jsCompletedAt = null;
                const jsQueryPromise = compareMode
                    ? Promise.race([
                        searchEventCollection(colId, queryText, topK, settings, { queryVector, signal }),
                        new Promise((_, reject) =>
                            setTimeout(() => reject(new Error(`JS compare timed out after ${JS_COMPARE_TIMEOUT_MS}ms`)), JS_COMPARE_TIMEOUT_MS)
                        ),
                    ]).then(res => { jsCompletedAt = performance.now(); return res; })
                    : null;

                // The re-rank's formula score holds no similarity, so a threshold above 0
                // reads each event's from a plain search beside it, as wide as the re-rank's
                // similarity leg. A failed search fails this path into the plain one below.
                const prefetchLimit = topK * 4;
                const threshold = ebSettings.score_threshold;
                const similaritySearch = threshold > 0
                    ? backend.queryCollection(colId, queryText, prefetchLimit, ebSettings, queryVector, { signal }).catch(error => ({ searchError: error }))
                    : null;

                const { hashes, metadata } = await backend.hybridQueryWithRerank(
                    colId, queryText, topK, ebSettings, rerankParams, { prefetchLimit }, queryVector, { signal }
                );
                const nativeMs = (performance.now() - tStart).toFixed(1);
                let nativeResults = (hashes || []).map((h, i) => ({
                    ...(metadata[i] || {}),
                    _hash: h,
                    _rerankApplied: !!metadata[i]?.rerankApplied,
                }));
                if (similaritySearch) {
                    const similarity = await similaritySearch;
                    if (similarity.searchError) throw similarity.searchError;
                    nativeResults = keepRerankedEventsAtThreshold(nativeResults, similarity, threshold);
                }

                if (compareMode) {
                    try {
                        const jsRes = await jsQueryPromise;
                        const jsMs = (jsCompletedAt != null ? jsCompletedAt - tStart : performance.now() - tStart).toFixed(1);
                        const jsCandidates = (jsRes.hashes || []).map((h, i) => {
                            const m = jsRes.metadata?.[i] || {};
                            return { ...m, _hash: h, _jsFinal: _jsFinalScore(m, rerankWeights, chatLength, anchorText, anchorBoostAmount) };
                        });
                        // Filter by min-importance to mirror the server-side filter.
                        const jsFiltered = jsCandidates.filter(m => {
                            const imp = m.importance ?? m.metadata?.importance;
                            return imp == null || imp >= rerankParams.minImportance;
                        });
                        jsFiltered.sort((a, b) => b._jsFinal - a._jsFinal);

                        // Apples-to-apples: the JS final score includes anchor boost
                        // (from _jsFinalScore), and the main pipeline ALSO adds anchor
                        // boost to native results AFTER this helper returns. So for the
                        // comparison to be meaningful, project the same anchor-boosted
                        // score onto the native list here. Re-sort by the boosted score
                        // so the rank-correlation reflects what the user actually sees.
                        const nativeForCompare = nativeResults
                            .map(e => ({ ...e, score: (typeof e.score === 'number' ? e.score : 0) + _anchorBoostFor(e, anchorText, anchorBoostAmount) }))
                            .sort((a, b) => b.score - a.score);

                        _logRerankComparison(colId, queryText, nativeForCompare, jsFiltered, nativeMs, jsMs, settings, comparisonLog);
                    } catch (cmpErr) {
                        log.warn(`[EventBase compare] JS path failed for ${colId}:`, cmpErr.message);
                    }
                }

                return nativeResults;
            }
            // backendType !== qdrant or no method → fall through to the plain path
        } catch (err) {
            if (signal?.aborted) throw err;
            log.warn(`[EventBase] Native rerank failed for ${colId}, so the plain search runs:`, err.message);
        }
    }

    // Plain path: the EventBase search (vector-only or hybrid, depending on settings).
    const { hashes, metadata } = await searchEventCollection(colId, queryText, topK, settings, { queryVector, signal });
    if (!hashes?.length) return [];
    return metadata.map((m, i) => {
        const base = { ...m, _hash: hashes[i] };
        // Native ST Vectra only stores {hash, text, index} — no EventBase metadata.
        // Parse the embed text to recover content fields when they are absent.
        if (base.text && !base.event_type) {
            Object.assign(base, parseEmbedText(base.text));
        }
        return base;
    });
}

/**
 * The message a turn's failed memory searches report: the first failure's, or '' when none failed.
 *
 * @param {unknown[]} failedSearches - The errors the searches threw
 * @returns {string}
 */
export function searchFailureMessageOf(failedSearches) {
    return failedSearches.length ? String(failedSearches[0]?.message || failedSearches[0]) : '';
}

/**
 * The message of a turn's first memory search that failed on its setup, such as a deleted embedding profile, or ''
 * when none did. Such a search fails the same way until the setup is fixed, so regenerating cannot help.
 *
 * @param {unknown[]} failedSearches - The errors the searches threw
 * @returns {string}
 */
export function setupFailureMessageOf(failedSearches) {
    const setupFailure = failedSearches.find(isInvalidModelConfigError);
    return setupFailure ? String(setupFailure.message) : '';
}

/**
 * An event's normalized identity: `String(event_id)`, else `String(_hash)`.
 * An empty or absent id/hash is NO identity (null), never a key shared by
 * every id-less event; non-string/number values are not identities either.
 *
 * @param {object} event
 * @returns {string|null}
 */
function _identityKeyOf(event) {
    for (const value of [event.event_id, event._hash]) {
        if (typeof value !== 'string' && typeof value !== 'number') continue;
        const key = String(value);
        if (key !== '') return key;
    }
    return null;
}

/**
 * Collapse events that are the SAME physical event (same event_id, or _hash
 * fallback) to a single copy, keeping the copy with the best similarity.
 *
 * Several searches can surface the same stored event. Those duplicates must be merged
 * by identity BEFORE the similarity-dedup stage — otherwise its score-override escape
 * hatch (high-score candidates survive dedup) lets identical events straight through,
 * so the "final 10" can be just 2 unique events repeated.
 *
 * Identity is normalized (`_identityKeyOf`): numeric and string forms of the
 * same id/hash are one identity, while an empty/absent id falls through to
 * the hash, then to the existing whole-event fallback — distinct id-less
 * events never collapse onto a shared empty key. The keeper is chosen by
 * `eventSimilarityOf` (vectorScore first), not the fused `.score`, which on
 * blended paths (e.g. A1's combined BM25 score) need not track the cosine.
 *
 * @param {object[]} events
 * @returns {object[]} one entry per identity, best-similarity copy retained
 */
export function dedupeEventsByIdentity(events) {
    const map = new Map();
    for (const event of events) {
        const identity = _identityKeyOf(event);
        const key = identity === null ? `json:${JSON.stringify(event)}` : `id:${identity}`;
        const existing = map.get(key);
        if (!existing || eventSimilarityOf(event) > eventSimilarityOf(existing)) {
            map.set(key, event);
        }
    }
    return [...map.values()];
}

/** The most pieces one search text is cut into unless its setting says otherwise. */
const DEFAULT_MAX_SEARCH_PIECES = 4;

/**
 * The most pieces one search text may be cut into: a whole number of at least 1, and the default for a value that
 * holds no number.
 * @param {unknown} value
 * @returns {number}
 */
function _maxSearchPiecesOf(value) {
    const count = Number.parseInt(value, 10);
    return Number.isFinite(count) ? Math.max(1, count) : DEFAULT_MAX_SEARCH_PIECES;
}

/**
 * A search text's pieces cut to at most maxPieces, evenly distributed from start
 * to end ([0 .. pieces.length - 1]) so middle context is sampled alongside the
 * opening and closing pieces. A cap of 1 keeps the first piece.
 *
 * @param {string[]} pieces - In the text's order, from searchPieces
 * @param {number} maxPieces - From _maxSearchPiecesOf
 * @returns {{pieces: string[], droppedCount: number}} The pieces to search, and how many were dropped
 */
function _capSearchPieces(pieces, maxPieces) {
    const cap = _maxSearchPiecesOf(maxPieces);
    if (pieces.length <= cap) return { pieces: [...pieces], droppedCount: 0 };
    if (cap === 1) return { pieces: [pieces[0]], droppedCount: pieces.length - 1 };
    const lastIdx = pieces.length - 1;
    const sampled = [];
    for (let i = 0; i < cap; i++) {
        sampled.push(pieces[Math.round((i * lastIdx) / (cap - 1))]);
    }
    return {
        pieces: sampled,
        droppedCount: pieces.length - cap,
    };
}

/**
 * A search text's pieces, cut to eventbase_max_search_pieces (evenly spaced from
 * start to end when over the cap). Says in the log how many pieces were dropped.
 * EventBase's live and archive searches and StoryArc's pool searches all go through it.
 *
 * @param {string} text
 * @param {object} settings - VectFox settings
 * @returns {string[]} The pieces to search, in the text's order
 */
export function searchPiecesWithinCap(text, settings) {
    const pieces = searchPieces(text, settings);
    const cap = _maxSearchPiecesOf(settings?.eventbase_max_search_pieces);
    const { pieces: kept, droppedCount } = _capSearchPieces(pieces, cap);
    if (droppedCount > 0) {
        log.lifecycle(`[EventBase] A search text of ${pieces.length} pieces was cut to the cap of ${cap}: kept ${kept.length} evenly spaced pieces, dropped ${droppedCount} piece(s)`);
    }
    return kept;
}

/** A search that found nothing, which a failed archive search step gives. */
const NO_HITS = Object.freeze({ hashes: [], metadata: [] });

/** What an archive search's embedding step gives when it failed, so its piece is searched in no archive. */
const ARCHIVE_EMBEDDING_FAILED = Symbol('archive search piece not embedded');

/**
 * The events each archive event collection holds closest to the search text, searched beside the live collections.
 * Archive events are stored with the same schema as live EventBase events, so they are searched the same way. A text
 * over the embedding provider's piece size is searched in pieces, each embedded once for every archive, as the live
 * search embeds each of its texts once, and each archive keeps an event once, at its best score. Each embedding and
 * each archive's search is a step of the search's run. An archive's events only add to the chat's, so a step that
 * fails is logged and the run continues: an embedding that fails costs its piece, a search its archive's piece.
 *
 * @param {Array<{registryKey: string, collectionId: string}>} archiveCollections
 * @param {string} searchText
 * @param {number} topK - Per archive and piece
 * @param {object} settings - VectFox settings
 * @param {import('../../shared/timed-run.js').TimedRun} run - The search's run
 * @returns {Promise<object[]>} The events, each with its `_hash`, and its archive in `_sortFrame`, so the injector
 *     groups by conversation before the chronological sort (source_window_end compares only within one conversation)
 */
export async function searchArchiveEvents(archiveCollections, searchText, topK, settings, run) {
    if (archiveCollections.length === 0) return [];
    const pieces = searchPiecesWithinCap(searchText, settings);
    const pieceVectors = await Promise.all(pieces.map(piece => run.step({
        kind: STEP_KINDS.embedding,
        label: 'embedding the search text for the archives',
        detail: embeddingProviderLabel(settings),
        onFailure: error => {
            log.error('[EventBase] Embedding the search text for the archives failed, so they are searched without that piece:', error);
            return ON_STEP_FAILURE.continueRun;
        },
        fallback: ARCHIVE_EMBEDDING_FAILED,
    }, signal => getBackend(settings).then(backend => getQueryVector(backend, piece, settings, { signal })))));
    const perArchive = await Promise.all(archiveCollections.map(async ({ registryKey, collectionId }) => {
        // Canonical routing (Doc/technical/collection_helper.md): the registry-key form
        // searches each archive on the backend it was created with.
        const pieceResults = await Promise.all(pieces.map((piece, index) => (pieceVectors[index] === ARCHIVE_EMBEDDING_FAILED
            ? NO_HITS
            : run.step({
                kind: STEP_KINDS.databaseSearch,
                label: 'searching an archive',
                ...databaseSearchStepOf(registryKey, settings),
                onFailure: error => {
                    log.error(`[EventBase] Archive event collection query failed (${collectionId}):`, error);
                    return ON_STEP_FAILURE.continueRun;
                },
                fallback: NO_HITS,
            }, signal => searchEventCollection(registryKey, piece, topK, settings, { queryVector: pieceVectors[index], signal })))));
        return dedupeEventsByIdentity(pieceResults.flatMap(({ hashes, metadata }) => (hashes?.length
            ? metadata.map((meta, i) => ({ ...meta, _hash: hashes[i], _sortFrame: collectionId }))
            : [])));
    }));
    return perArchive.flat();
}

/**
 * A candidate's raw similarity at or above this says it is a distinct event. Most Qdrant
 * RRF scores land in 0.2-0.6, so crossing it means the query and the event are tightly aligned.
 * It is read through eventSimilarityOf (vectorScore first, score only as a fallback), never
 * from a fused blend or a formula score: on A1/A2 the blended `.score` passes 0.75 routinely.
 */
const DUPLICATE_SCORE_OVERRIDE = 0.75;

/**
 * Events this many messages apart or more count as distinct. `eventbase_dedup_window_gap`
 * (Core page → Retrieval, 0-200, default 10) sets it. 0 turns the check off, so every distance is
 * kept, including same-window duplicates extracted from one chunk. 1 suppresses only the
 * same window. 10 suppresses distances 0 to 9. 200 is the most aggressive.
 */
function _duplicateWindowGap(settings) {
    return typeof settings.eventbase_dedup_window_gap === 'number'
        ? Math.max(0, Math.min(200, settings.eventbase_dedup_window_gap))
        : 10;
}

/**
 * The content similarity two events need to stay duplicates once the type, cast and gap checks
 * call them one. `eventbase_dedup_content_similarity` (Core page → Retrieval, 0-1) sets it; 0, the
 * default, turns the check off. The cosine of two event vectors depends on the embedding model, so
 * a value only means something for the model it was measured on.
 */
function _contentSimilarityFloor(settings) {
    const value = Number(settings?.eventbase_dedup_content_similarity);
    return Number.isFinite(value) && value > 0 ? Math.min(1, value) : 0;
}

/**
 * A stored point's dense vector: the array itself, or the unnamed vector of a collection that also
 * holds a sparse one (`{ '': dense, text_sparse }`). Null when neither.
 * @param {unknown} vector
 * @returns {number[]|null}
 */
function _denseVectorOf(vector) {
    if (Array.isArray(vector)) return vector;
    if (vector && typeof vector === 'object' && Array.isArray(vector[''])) return vector[''];
    return null;
}

/**
 * The cosine of two vectors, or null when it cannot be read: a vector missing, lengths that differ
 * (two embedding models), or a zero vector.
 * @param {number[]|null|undefined} a
 * @param {number[]|null|undefined} b
 * @returns {number|null}
 */
function _cosineOf(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return null;
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        normA += a[i] * a[i];
        normB += b[i] * b[i];
    }
    if (!(normA > 0) || !(normB > 0)) return null;
    return dot / Math.sqrt(normA * normB);
}

/** An event's key in the vector map: its collection and hash. */
function _eventVectorKey(frame, hash) {
    return `${frame}\u0000${String(hash)}`;
}

/**
 * The stored vectors of the events the duplicate check compares, read from each event's collection
 * (`_sortFrame`) by payload hash, so a shared multitenant collection finds them too. A collection
 * whose backend cannot list vectors, or whose read fails or runs out of time, adds nothing: its
 * events keep today's duplicate rule.
 *
 * @param {object[]} events
 * @param {object} settings
 * @param {import('../../shared/timed-run.js').TimedRun} run
 * @returns {Promise<Map<string, number[]>>} keyed by _eventVectorKey
 */
async function _eventVectorsFor(events, settings, run) {
    const hashesByFrame = new Map();
    for (const event of events) {
        const frame = event?._sortFrame;
        const hash = event?._hash ?? event?.hash;
        if (!frame || hash === undefined || hash === null || hash === '') continue;
        if (!hashesByFrame.has(frame)) hashesByFrame.set(frame, new Set());
        hashesByFrame.get(frame).add(typeof hash === 'string' && /^\d+$/.test(hash) ? Number(hash) : hash);
    }
    const vectors = new Map();
    await Promise.all([...hashesByFrame].map(([frame, hashSet]) => run.step({
        kind: STEP_KINDS.databaseSearch,
        label: 'reading event vectors for the duplicate check',
        ...databaseSearchStepOf(frame, settings),
        onFailure: error => {
            log.warn(`[EventBase] Reading event vectors for the duplicate check failed (${frame}), so its events keep the type, cast and gap rule:`, error?.message || error);
            return ON_STEP_FAILURE.continueRun;
        },
        fallback: [],
    }, async signal => {
        const parsed = parseRegistryKey(frame);
        const backend = parsed.backend
            ? await getBackendForCollection(parsed.backend, settings)
            : await getBackend(settings);
        if (typeof backend?.listChunks !== 'function') return [];
        const hashes = [...hashSet];
        const response = await backend.listChunks(frame, settings, {
            filter: { must: [{ key: 'hash', match: { any: hashes } }] },
            includeVectors: true,
            limit: hashes.length,
            signal,
        });
        return Array.isArray(response?.items) ? response.items : [];
    }).then(items => {
        for (const item of items || []) {
            const vector = _denseVectorOf(item?.vector);
            const hash = item?.hash ?? item?.metadata?.hash;
            if (vector && hash !== undefined && hash !== null) vectors.set(_eventVectorKey(frame, hash), vector);
        }
    })));
    const wanted = [...hashesByFrame.values()].reduce((total, hashSet) => total + hashSet.size, 0);
    log.verbose(`[EventBase] Duplicate check read ${vectors.size} of ${wanted} event vectors`);
    return vectors;
}

/**
 * The content similarity of two events from a vector map, or null when it cannot be read: either
 * vector missing, or the events from two collections (possibly two embedding models).
 * @param {Map<string, number[]>} vectors
 * @returns {(candidate: object, accepted: object) => number|null}
 */
function _contentSimilarityFrom(vectors) {
    const vectorOf = event => vectors.get(_eventVectorKey(event?._sortFrame, event?._hash ?? event?.hash));
    return (candidate, accepted) => {
        if (!candidate?._sortFrame || candidate._sortFrame !== accepted?._sortFrame) return null;
        return _cosineOf(vectorOf(candidate), vectorOf(accepted));
    };
}

/**
 * Whether a candidate repeats an event already accepted. All of these have to hold:
 *   (a) the same event_type, compared trimmed and case-folded (Combat = combat), and
 *   (b) a character overlap (Jaccard) of 60% or more on comparison keys — trimmed, case-
 *       and accent-folded (Zoë = Zoe), with StoryArc merges resolved to kept names when
 *       `entityMerges` is given and two empty casts counting as equal only when a real type
 *       ties the events (typeless, cast-less hits — planner seats, metadata-less backends —
 *       carry no evidence of a repeat) — which together catch the same cast and scene type
 *       that overlapping ingestion windows produce;
 *   (c) source windows closer than the gap, since the same cast and type far apart are two
 *       scenes. When either event has no source_window_end, the distance cannot be checked,
 *       so this counts as close;
 *   (d) on the JS path, a RAW similarity below DUPLICATE_SCORE_OVERRIDE: eventSimilarityOf
 *       (vectorScore first, `.score` only when no vectorScore is present) — a fused blend
 *       stored in `.score` never lets a duplicate escape. Real duplicates share raw
 *       similarities with their winner, so one that matches the query this well is likely a
 *       distinct event of a similar shape. A formula-scored event is left out, because its
 *       `score` is a weighted sum that routinely passes 0.75, which would let duplicates
 *       fill every seat;
 *   (e) when `eventbase_dedup_content_similarity` is above 0 and `contentSimilarity` reads the
 *       pair, the two events' own vectors at least that similar. In a story where the same cast
 *       shares most scenes, (a)-(c) also catch distinct moments; this keeps them apart. A pair
 *       whose similarity cannot be read (a vector missing, two collections) stays a duplicate,
 *       so the check only ever releases pairs the rules above caught. Callers that pass no
 *       `contentSimilarity` (Agent Mode's planner seats) keep rules (a)-(d) alone.
 *
 * @param {object} candidate
 * @param {object} accepted
 * @param {object} settings
 * @param {Record<string, string[]>|null} [entityMerges] - StoryArc merges, resolving aliases to kept names for the comparison only
 * @param {((candidate: object, accepted: object) => number|null)|null} [contentSimilarity] - The two events' content similarity, null when unknown
 * @returns {boolean}
 */
export function isDuplicateEvent(candidate, accepted, settings, entityMerges = null, contentSimilarity = null) {
    const typeKey = _comparisonKey(candidate.event_type);
    if (typeKey !== _comparisonKey(accepted.event_type)) return false;
    // Two empty casts weigh nothing against a repeat only when a real type ties the events:
    // typeless, cast-less hits carry no evidence of a repeat and are never duplicates here.
    const hasCast = event => (Array.isArray(event.characters) ? event.characters : []).some(name => _comparisonKey(name));
    if (!typeKey && !hasCast(candidate) && !hasCast(accepted)) return false;
    if (_characterOverlap(accepted.characters || [], candidate.characters || [], entityMerges) < 0.6) return false;

    const acceptedEnd = accepted.source_window_end;
    const candidateEnd = candidate.source_window_end;
    const hasTiming = typeof acceptedEnd === 'number' && typeof candidateEnd === 'number';
    if (hasTiming && Math.abs(acceptedEnd - candidateEnd) >= _duplicateWindowGap(settings)) return false;

    if (!candidate._rerankApplied && !accepted._rerankApplied) {
        const similarity = eventSimilarityOf(candidate);
        if (similarity >= DUPLICATE_SCORE_OVERRIDE) {
            log.verbose(`[EventBase] Dedup: "${candidate.event_type}" ESCAPED dedup via score override (sim=${similarity.toFixed(3)} >= ${DUPLICATE_SCORE_OVERRIDE}, windows ${hasTiming ? Math.abs(acceptedEnd - candidateEnd) + ' msgs' : '?'} apart)`);
            return false;
        }
    }

    const contentFloor = contentSimilarity ? _contentSimilarityFloor(settings) : 0;
    if (contentFloor > 0) {
        const similarity = contentSimilarity(candidate, accepted);
        if (typeof similarity === 'number' && similarity < contentFloor) {
            log.verbose(`[EventBase] Dedup: "${candidate.event_type}" kept as distinct: its content similarity ${similarity.toFixed(3)} is below ${contentFloor}`);
            return false;
        }
    }
    return true;
}

/**
 * Drop events whose source window is already visible in recent context: if
 * source_window_end falls within the last deduplication_depth messages, the LLM
 * can see that content directly, so injecting the event adds nothing. Skipped
 * when cross-chat locked, where source_window_end belongs to a different
 * conversation and means nothing against the current chat length.
 *
 * @param {object[]} events
 * @param {object} params
 * @param {number} params.chatLength
 * @param {object} params.settings
 * @param {boolean} [params.skipContextDedup]
 * @returns {object[]}
 */
export function removeEventsVisibleInContext(events, { chatLength, settings, skipContextDedup }) {
    const dedupDepth = settings.deduplication_depth ?? 0;
    if (skipContextDedup || dedupDepth <= 0) return events;
    const visibleThreshold = chatLength - dedupDepth;
    return events.filter(e => {
        // _rerankApplied events were already filtered server-side by the outer
        // range filter in the formula query (when applyContextDedupFilter was
        // true). Don't re-filter them or we'd double-apply.
        if (e._rerankApplied) return true;
        const windowEnd = e.source_window_end ?? -1;
        const inRecentContext = windowEnd >= visibleThreshold;
        if (inRecentContext) {
            log.verbose(`[EventBase] Dedup-depth skip: event "${e.event_type}" source_window_end=${windowEnd} is within last ${dedupDepth} messages (threshold=${visibleThreshold})`);
        }
        return !inRecentContext;
    });
}

/**
 * Compare-mode logger. Reports per (collection, queryText):
 *   - top-K overlap (by event_id, fallback hash)
 *   - symmetric difference with ranks in each list
 *   - Spearman rank correlation on the union
 *   - timing for both paths
 * Verbose mode (eventbase_compare_rerank_verbose) additionally logs per-event
 * score breakdowns for events present in both lists.
 * Comparisons are also appended to the supplied `comparisonLog` array (if any)
 * so they can be returned in the debug object for offline analysis.
 */
function _logRerankComparison(colId, queryText, native, js, nativeMs, jsMs, settings, comparisonLog) {
    const keyOf = e => _identityKeyOf(e);
    const nativeTop = native.slice(0, 20).map(keyOf).filter(Boolean);
    const jsTop = js.slice(0, 20).map(keyOf).filter(Boolean);
    const nativeSet = new Set(nativeTop);
    const jsSet = new Set(jsTop);
    const overlap = nativeTop.filter(k => jsSet.has(k));
    const onlyNative = nativeTop.filter(k => !jsSet.has(k));
    const onlyJs = jsTop.filter(k => !nativeSet.has(k));

    // Spearman ρ on the union (events absent from one side get rank past end).
    const union = [...new Set([...nativeTop, ...jsTop])];
    const nativeRank = new Map(nativeTop.map((k, i) => [k, i + 1]));
    const jsRank = new Map(jsTop.map((k, i) => [k, i + 1]));
    const N = union.length;
    let rho = 0;
    if (N >= 2) {
        let dSumSq = 0;
        for (const k of union) {
            const r1 = nativeRank.get(k) ?? (nativeTop.length + 1);
            const r2 = jsRank.get(k) ?? (jsTop.length + 1);
            dSumSq += (r1 - r2) ** 2;
        }
        rho = 1 - (6 * dSumSq) / (N * (N * N - 1));
    }

    const previewQuery = String(queryText || '').replace(/\s+/g, ' ').slice(0, 80);
    log.domain('rerank', 'trace', `[EventBase compare] col=${colId} q="${previewQuery}" — overlap@${Math.min(nativeTop.length, jsTop.length)}=${overlap.length}, spearmanRho=${rho.toFixed(3)}, native=${nativeMs}ms, js=${jsMs}ms`);
    if (onlyNative.length || onlyJs.length) {
        log.domain('rerank', 'trace', `[EventBase compare]   onlyNative=[${onlyNative.slice(0, 5).join(', ')}${onlyNative.length > 5 ? `, +${onlyNative.length - 5}` : ''}], onlyJs=[${onlyJs.slice(0, 5).join(', ')}${onlyJs.length > 5 ? `, +${onlyJs.length - 5}` : ''}]`);
    }

    if (settings.eventbase_compare_rerank_verbose) {
        const nativeByKey = new Map(native.map(e => [keyOf(e), e]));
        const jsByKey = new Map(js.map(e => [keyOf(e), e]));
        for (const k of overlap.slice(0, 5)) {
            const n = nativeByKey.get(k);
            const j = jsByKey.get(k);
            log.domain('rerank', 'trace', `[EventBase compare verbose]   key=${k} nativeScore=${n?.score?.toFixed(4)} jsFinal=${j?._jsFinal?.toFixed(4)} (imp=${n?.importance}, persist=${n?.should_persist}, swe=${n?.source_window_end})`);
        }
    }

    if (comparisonLog) {
        comparisonLog.push({
            collectionId: colId,
            queryText: previewQuery,
            overlapCount: overlap.length,
            overlapDenominator: Math.min(nativeTop.length, jsTop.length),
            spearmanRho: rho,
            onlyNativeCount: onlyNative.length,
            onlyJsCount: onlyJs.length,
            nativeMs: parseFloat(nativeMs),
            jsMs: parseFloat(jsMs),
        });
    }
}

// ---------------------------------------------------------------------------
// Main retrieval function
// ---------------------------------------------------------------------------

/**
 * Query and re-rank EventBase records for injection.
 *
 * @param {object} params
 * @param {string} params.searchText    - Recent chat messages joined (from buildSearchQuery)
 * @param {string} [params.keywordQuery] - User's last message; used for keyword extraction and
 *                                         a second parallel vector query (dual-query mode).
 *                                         Falls back to searchText when absent or identical.
 * @param {number} params.chatLength    - Current total chat message count (for recency)
 * @param {object} params.settings      - VectFox settings
 * @param {string[]} [params.liveCollectionIds] - EventBase collection IDs to query for live
 *        events. Resolved by the workflow from collections locked to the current chat.
 *        Empty/missing → no live query.
 * @param {object[]} [params.additionalCandidates] - Pre-queried events from archive event
 *        collections (VectFox_archiveevent_*). Already event-shaped; merged before re-ranking.
 * @param {boolean}  [params.skipLiveQuery]    - When true, skip live EventBase collection query.
 *        Used when the live collection is paused or not locked to the current chat.
 * @param {boolean}  [params.skipContextDedup] - When true, skip the dedup-depth step.
 *        Set when locked cross-chat: source_window_end values belong to a different conversation
 *        and cannot be compared to the current chat length.
 * @returns {Promise<{ events: object[], poolEvents: object[], debug: object }>} poolEvents is
 *        everything the live searches found, before any filter or trim
 */
/**
 * Stamp each event with its source conversation frame (collection id) so the
 * injector can group by conversation before sorting chronologically —
 * `source_window_end` is a message index within ONE conversation and must not
 * be compared across collections. Internal field; `_cleanEventForInjection`
 * whitelists output fields, so it never reaches the prompt.
 * @param {unknown} events
 * @param {string} frame
 * @returns {unknown}
 */
function _tagFrame(events, frame) {
    if (!Array.isArray(events)) return events;
    return events.map(e => (e && typeof e === 'object') ? { ...e, _sortFrame: frame } : e);
}

/**
 * The events a turn's search finds: each search text searched in each live collection, merged with the archive
 * search's, then filtered, re-ranked, de-duplicated and trimmed (see the pipeline in this file's header).
 * @param {object} params
 * @param {string} params.searchText - The recent messages (buildSearchQuery)
 * @param {string|null} params.keywordQuery - The user's last message
 * @param {number} params.chatLength
 * @param {object} params.settings - VectFox settings
 * @param {string[]} params.liveCollectionIds - The live collections' registry keys
 * @param {object[]} [params.sourceChat] - Original story order, for verifying recalled candidates against their source window
 * @param {string|null} [params.ownCollectionKey] - The chat's own collection in use among them, whose search needs
 *   both texts; the rest are other chats' collections locked here
 * @param {object[]} [params.additionalCandidates] - The archive search's events
 * @param {boolean} [params.skipLiveQuery]
 * @param {boolean} [params.skipContextDedup]
 * @param {Record<string, string[]>} [params.entityMerges] - StoryArc merges resolving aliases in the duplicate check; read from the live collections when absent
 * @param {import('../../shared/timed-run.js').TimedRun} params.run - The search's run: each embedding and each
 *   collection's search is a step of it
 * @returns {Promise<{events: object[], poolEvents: object[], debug: object}>}
 * @param {boolean} [params.isPreview] - A test search: Last retrieval shows it, and the reply's own trace stays
 */
export async function retrieveEvents({ searchText, keywordQuery, chatLength, sourceChat, settings, liveCollectionIds, ownCollectionKey = null, additionalCandidates, skipLiveQuery, skipContextDedup = false, entityMerges = null, isPreview = false, run }) {
    const topK = (settings.eventbase_retrieval_top_k || 8) * 2; // overfetch for re-rank
    const minImportance = settings.eventbase_retrieval_min_importance || 1;

    // EventBase's own keyword scoring and similarity threshold.
    const ebSettings = eventSearchSettings(settings);

    // Native rerank: push importance filter + dedup-depth filter + weighted-sum
    // scoring into Qdrant via a formula query, in the same /query call as the
    // existing dense+sparse RRF hybrid. Gated on Qdrant backend + native hybrid
    // preference + the "Re-rank in Qdrant" switch (off by default, opt-in). When on, the per-collection call
    // returns events with their formula score already in `score`, and the rest
    // of this pipeline (anchor boost, pairwise dedup, final trim) runs on top.
    // See InternalProject/Vectfox/plans/executed/qdrant-native-eventbase-rerank-formula.md.
    const useNativeRerank = (
        settings.vector_backend === 'qdrant'
        && settings.hybrid_native_prefer !== false
        && settings.eventbase_native_rerank === true
    );
    const compareMode = useNativeRerank && log.domainEnabled('rerank');

    // Detect "no vector scoring" state — Standard backend without the Similharity
    // plugin returns score=0 from the native /api/vector/query path (see
    // StandardBackend.queryCollection in src/features/vector-backend/standard.js).
    // Coerce cosine to 0 so _normalizeWeights redistributes its share onto
    // importance/persist/recency, instead of leaving it as dead weight that
    // silently caps the effective scoring budget.
    // The user's saved cosine value is preserved and takes effect again the
    // moment the plugin is installed or they switch to a backend with real
    // vector scores. The UI mirrors this state by greying out the cosine input.
    const activeBackend = settings.vector_backend || 'standard';
    const cosineInactive = activeBackend === 'standard' && !(await checkPluginAvailable());
    const effectiveCosine = cosineInactive
        ? 0
        : (settings.eventbase_rerank_w_cosine ?? DEFAULT_WEIGHTS.cosine);

    // Build re-rank params once — values are constant across the per-(collection,
    // queryText) calls in this retrieve invocation.
    const rerankWeights = _normalizeWeights({
        cosine: effectiveCosine,
        importance: settings.eventbase_rerank_w_importance ?? DEFAULT_WEIGHTS.importance,
        persist: settings.eventbase_rerank_w_persist ?? DEFAULT_WEIGHTS.persist,
        recency: settings.eventbase_rerank_w_recency ?? DEFAULT_WEIGHTS.recency,
    });
    if (cosineInactive) {
        log.verbose(`[EventBase] Cosine weight coerced to 0 (Standard backend, plugin unavailable). Effective weights:`, rerankWeights);
    }
    const halfLife = !chatLength || chatLength === 0 ? 40 : Math.max(40, chatLength * 0.20);
    const dedupDepthForFilter = settings.deduplication_depth ?? 0;
    // Below 0 the server reads the skip as off, so a depth past the whole chat is 0, which skips every event placed in it.
    const visibleThresholdForFilter = dedupDepthForFilter > 0 ? Math.max(0, chatLength - dedupDepthForFilter) : -1;
    const rerankParams = {
        weights: rerankWeights,
        chatLength: chatLength || 0,
        halfLife,
        minImportance,
        visibleThreshold: visibleThresholdForFilter,
        applyContextDedupFilter: !skipContextDedup,
        // No RRF scale is sent or read (T1 decomposition): the native formula
        // uses the hybrid RRF $score unscaled. Scaling it by 3.0 was measured
        // NOT to make the native ranking equivalent to this JS path at the
        // displayed weights — see builtin-qdrant.js.
    };

    if (log.enabled('verbose')) {
        const method = ebSettings.keyword_scoring_method;
        const nativePrefer = settings.hybrid_native_prefer !== false;
        log.verbose(`[EventBase] Retrieval start — topK overfetch=${topK}, minImportance=${minImportance}, method=${method}, nativePrefer=${nativePrefer}, liveCollections=${liveCollectionIds?.length || 0}, nativeRerank=${useNativeRerank}${compareMode ? ' (compare ON)' : ''}`);
    }

    // 1. Dual vector query against each locked live EventBase collection.
    //    userQuery  → user's last message: high-precision, intent-focused
    //    searchText → full multi-message context: broad narrative coverage
    //    Empty/undefined inputs are dropped (B5: dryRun callers may pass only
    //    one of the two; firing a query with empty text returns plugin 400).
    //    Identical strings are deduped so we never pay double cost.
    //    A text over the embedding provider's piece size is searched in pieces (searchPieces): each piece is one more
    //    query text, and the merge below keeps each event once, at its best score, as it does for the two texts.
    //    Skipped entirely when no live collection is available.
    let rawCandidates = [];
    // The searches of other chats' collections that failed, one per collection and query text: a failure in the chat's
    // own collection, or of an embedding, ends the run instead.
    const failedSearches = [];
    const searchedTexts = [keywordQuery, searchText]
        .filter(q => q && String(q).trim())
        .filter((q, i, arr) => arr.indexOf(q) === i);
    const dualQuery = searchedTexts.length > 1;
    const queryTexts = [...new Set(searchedTexts.flatMap(text => searchPiecesWithinCap(String(text), ebSettings)))];

    // Per-(collection, queryText) live query. When useNativeRerank is on AND the
    // collection resolves to a Qdrant backend, dispatch to hybridQueryWithRerank
    // and tag results with _rerankApplied. Otherwise run the plain EventBase
    // search. In compare mode, the JS path also runs in parallel
    // for observability — its results are logged but not returned.
    const comparisonLog = compareMode ? [] : null;

    if (skipLiveQuery || !liveCollectionIds?.length) {
        log.verbose('[EventBase] Live query skipped (no locked collection or paused)');
    } else {
        // Each query text is embedded ONCE, for every collection and every fallback inside _runOneLiveQuery (see
        // getQueryVector), as a step of the run. The turn's memory needs both texts (D3 of
        // InternalProject/Vectfox/plans/executed/reply-search-steps-and-cancel.md), so an embedding that still fails
        // after its retry ends the run, and the steps behind it never start.
        const embeddingDetail = embeddingProviderLabel(settings);
        const queryVectorByText = new Map(queryTexts.map(text => [text, run.step({
            kind: STEP_KINDS.embedding,
            label: 'embedding the search text',
            detail: embeddingDetail,
            onFailure: ON_STEP_FAILURE.endRun,
        }, signal => getBackend(settings).then(backend => getQueryVector(backend, text, ebSettings, { signal })))]));
        const promises = [];
        for (const colId of liveCollectionIds) {
            const isOwnCollection = colId === ownCollectionKey;
            for (const queryText of queryTexts) {
                promises.push(queryVectorByText.get(queryText)
                    .then(queryVector => run.step({
                        kind: STEP_KINDS.databaseSearch,
                        label: isOwnCollection ? 'searching the chat\'s events' : 'searching another chat\'s events',
                        ...databaseSearchStepOf(colId, settings),
                        // A failed search of the chat's own events ends the run, as the turn needs both texts. Another
                        // chat's collection locked here only adds to them: its failure costs its events, and the
                        // turn says its memory is incomplete.
                        onFailure: error => {
                            if (isOwnCollection) return ON_STEP_FAILURE.endRun;
                            log.error(`[EventBase] Live query failed (${colId}):`, error);
                            failedSearches.push(error);
                            return ON_STEP_FAILURE.continueRun;
                        },
                        fallback: [],
                    }, signal => _runOneLiveQuery({
                        colId,
                        queryText,
                        queryVector,
                        topK,
                        ebSettings,
                        settings,
                        useNativeRerank,
                        rerankParams,
                        compareMode,
                        comparisonLog,
                        chatLength,
                        anchorText: (keywordQuery || '').toLowerCase(),
                        anchorBoostAmount: _resolveAnchorBoostAmount(settings),
                        rerankWeights,
                        signal,
                    })))
                    .then(evts => _tagFrame(evts, colId)));
            }
        }

        const allResults = await Promise.all(promises);

        // Merge by event_id (or hash fallback) — keep the copy with the highest
        // cosine score so the re-ranker sees the best similarity signal per event.
        rawCandidates = dedupeEventsByIdentity(allResults.flat());

        log.verbose(`[EventBase] Live query: ${liveCollectionIds.length} collection(s) × ${queryTexts.length} query/queries → ${rawCandidates.length} unique events`);
    }

    // Merge in caller-supplied candidates: archive events (VectFox_archiveevent_*). They can
    // repeat a live hit, so dedupe the combined set by identity (keeping the highest score).
    let allCandidates;
    if (additionalCandidates?.length) {
        const combinedLen = rawCandidates.length + additionalCandidates.length;
        allCandidates = dedupeEventsByIdentity([...rawCandidates, ...additionalCandidates]);
        log.verbose(`[EventBase] Merged ${additionalCandidates.length} additional candidate(s) with ${rawCandidates.length} live → ${allCandidates.length} unique by identity (from ${combinedLen})`);
    } else {
        allCandidates = rawCandidates;
    }

    if (settings.eventbase_branch_isolation) {
        const frames = ownCollectionKey ? [ownCollectionKey, parseRegistryKey(ownCollectionKey).collectionId] : [];
        allCandidates = allCandidates.filter(currentMemory(sourceChat, frames));
    }

    // 3. Filter by minimum importance — server already filtered _rerankApplied
    // candidates via the outer range filter in the formula query, so they pass
    // through unconditionally. Non-rerank candidates (archive events or fallback
    // path results) still go through the JS filter.
    //
    // Native ST backend (Vectra) cannot store arbitrary metadata, so importance
    // is never persisted for native-inserted events. When importance is absent,
    // default to minImportance (i.e. just-pass) rather than 0 so native users
    // still get results. Plugin/Qdrant data always carries the field.
    const importanceFiltered = allCandidates.filter(m => {
        if (m._rerankApplied) return true;
        const imp = m.importance ?? m.metadata?.importance;
        if (imp == null) return true;   // missing importance → pass (native backend)
        return imp >= minImportance;
    });

    log.verbose(`[EventBase] After importance filter (>=${minImportance}): ${importanceFiltered.length} candidates`);

    // 3. Weights: the coerced set already computed above (rerankWeights) — the
    // same one the native rerank params and compare mode use. Rebuilding them
    // here from settings would drop the Standard-without-plugin cosine
    // coercion, so the JS scoring (and debug.weights below) must read this one.
    const weights = rerankWeights;

    // 4. Re-rank
    // Pre-build anchor keyword lookup from the user's last message so that events
    // whose keywords explicitly match what the user just asked about get a boost.
    // Matching is substring-based (event keyword appears verbatim in anchor text)
    // which handles CJK multi-char terms (e.g. 還債) and Latin names alike.
    const anchorText = (keywordQuery || '').toLowerCase();

    // Anchor boost is computed for ALL candidates (both rerank-applied and not)
    // because anchor matching is intentionally substring-based — a semantic the
    // server-side formula path cannot replicate (multi-token LLM-extracted
    // keywords like "還債的經過" need verbatim substring presence in the user's
    // message, not tokenized any-of). Configurable via `eventbase_anchor_boost`.
    const anchorBoostAmount = _resolveAnchorBoostAmount(settings);
    // A one-on-one scene (scene-budget-core.js) favors the pair's shared memories, on both paths, as the anchor does.
    const pair = settings._sceneBudget?.pair ?? null;

    const scored = importanceFiltered.map(meta => {
        const anchorBoost = _anchorBoostFor(meta, anchorText, anchorBoostAmount);
        const pairBonus = pairBoost(meta, pair);

        if (meta._rerankApplied) {
            // Server-side formula already computed the weighted sum (cosine ×
            // RRF×scale + importance + persist + recency_decay). Just add the
            // client-side anchor boost on top — same additive shape as the JS
            // path's final line.
            const formulaScore = typeof meta.score === 'number' ? meta.score : 0;
            const finalScore = formulaScore + anchorBoost + pairBonus;
            return { ...meta, _finalScore: finalScore, _anchorBoost: anchorBoost, _pairBoost: pairBonus, _formulaScore: formulaScore };
        }

        // JS scoring (Standard backend, archive events, the plain path). The cosine
        // weight reads the raw similarity, never a fusion score (eventSimilarityOf).
        const cosineScore = eventSimilarityOf(meta);
        const importanceNorm = (meta.importance ?? 5) / 10;
        const persistBonus = meta.should_persist === true ? 1 : 0;
        const recencyBonus = _recencyBonus(meta, chatLength);

        const finalScore =
            weights.cosine * cosineScore +
            weights.importance * importanceNorm +
            weights.persist * persistBonus +
            weights.recency * recencyBonus +
            anchorBoost +
            pairBonus;

        return { ...meta, _finalScore: finalScore, _anchorBoost: anchorBoost, _pairBoost: pairBonus, _recency: recencyBonus };
    });

    if (ownCollectionKey && settings.eventbase_memory_tiers && Array.isArray(sourceChat)) {
        const verified = currentMemory(sourceChat, [ownCollectionKey, parseRegistryKey(ownCollectionKey).collectionId]);
        for (const event of scored) {
            if (!verified(event)) continue;
            const similarity = event._rerankApplied && !Number.isFinite(event.vectorScore) ? 1 : eventSimilarityOf(event);
            event._ageDiscount = memoryDiscount(event, sourceChat.length, similarity);
            event._finalScore -= event._ageDiscount;
        }
    }
    scored.sort((a, b) => b._finalScore - a._finalScore);

    // 5. Duplicate suppression (isDuplicateEvent). StoryArc merges resolve aliases for the
    // comparison only (the Queen counts as Aria); stored names stay as written.
    const mergesForDedup = entityMerges ?? (liveCollectionIds?.length ? readEntityMerges(liveCollectionIds) : null);
    // With eventbase_dedup_content_similarity above 0, a pair the rules call one event stays one only
    // when the events' own vectors are that similar (isDuplicateEvent (e)).
    const contentSimilarity = _contentSimilarityFloor(settings) > 0 && scored.length > 1
        ? _contentSimilarityFrom(await _eventVectorsFor(scored, settings, run))
        : null;
    const dedupedEvents = [];
    for (const candidate of scored) {
        const repeated = dedupedEvents.find(accepted => isDuplicateEvent(candidate, accepted, settings, mergesForDedup, contentSimilarity));
        if (!repeated) {
            dedupedEvents.push(candidate);
        } else if (log.enabled('verbose')) {
            const hasTiming = typeof repeated.source_window_end === 'number' && typeof candidate.source_window_end === 'number';
            log.verbose(`[EventBase] Dedup: "${candidate.event_type}" suppressed (sim=${eventSimilarityOf(candidate).toFixed(3)}${candidate._rerankApplied ? ' [formula]' : ''}, ${hasTiming ? `windows ${Math.abs(repeated.source_window_end - candidate.source_window_end)} msgs apart` : 'no timing info'})`);
        }
    }

    // 6. Dedup depth — skip events whose source window is already visible in recent context.
    const contextDedupedEvents = removeEventsVisibleInContext(dedupedEvents, { chatLength, settings, skipContextDedup });

    if (contextDedupedEvents.length < dedupedEvents.length) {
        log.verbose(`[EventBase] Dedup depth (${settings.deduplication_depth}) removed ${dedupedEvents.length - contextDedupedEvents.length} event(s) already visible in context`);
    }

    // 7. Deduplicate against pinned Core Facts when enabled, then trim to top-K.
    let dedupedAgainstCore = contextDedupedEvents;
    let coreFactsRead = [];
    if (!settings.eventbase_branch_isolation && settings?.eventbase_core_facts_max > 0 && liveCollectionIds?.length) {
        const { fetchCoreFacts } = await import('../vecttauri/index.js');
        // The Core Facts block sends the pins of the collection in use alone (eventbase-reply.js).
        const coreCollections = liveCollectionIds.filter(id => id === ownCollectionKey).map(registryKey => ({
            registryKey,
            collectionId: parseRegistryKey(registryKey).collectionId || registryKey,
        }));
        // A step of the search's run: its end cancels the read. Mostly a cache hit, as the reply's Core Facts read the
        // same pins; a failure only skips the dedup.
        const readCoreFacts = signal => fetchCoreFacts(coreCollections, settings, { signal });
        const { events: coreFacts } = run
            ? await run.step({
                kind: STEP_KINDS.databaseListing,
                label: 'reading the pinned events (Core Facts)',
                onFailure: ON_STEP_FAILURE.continueRun,
                fallback: { events: [] },
            }, readCoreFacts)
            : await readCoreFacts(null);
        // A split scene budget can leave pins out of Core Facts, from the end; those stay among the results.
        const pinsShare = settings._sceneBudget?.caps?.pins;
        coreFactsRead = Number.isFinite(pinsShare)
            ? coreFacts.slice(0, formatCoreFactsBlock(coreFacts, settings, pinsShare).includedCount)
            : coreFacts;
        if (coreFactsRead.length > 0) {
            dedupedAgainstCore = dedupeAgainstCoreFacts(contextDedupedEvents, coreFactsRead);
        }
    }
    const finalTopK = settings.eventbase_retrieval_top_k || 8;
    // 8. Seat the top-K, letting repeats of one event type cede seats to other types (event-variety-core.js).
    const varied = pickVariedEvents(dedupedAgainstCore, finalTopK, eventVarietyStrength(settings));
    const recall = !skipLiveQuery && !skipContextDedup && ownCollectionKey && liveCollectionIds?.includes(ownCollectionKey)
        && (settings.eventbase_thread_recall === true || settings.eventbase_date_recall === true)
        ? sceneRecall({
            candidates: dedupedAgainstCore, selected: varied, query: keywordQuery, settings,
            ownCollectionKey, collectionId: parseRegistryKey(ownCollectionKey).collectionId, sourceChat,
        }) : null;
    const displaced = recall && !varied.includes(recall.event) ? varied.at(-1) : null;
    const finalEvents = displaced ? [...varied.slice(0, -1), recall.event] : varied;
    // Scored entries are fresh per-search copies. Keep raw candidates and stored metadata untouched.
    if (recall) recall.event._recallReason = recall.reason;

    log.lifecycle(`[EventBase] Final events after dedup + trim: ${finalEvents.length}`);

    let traceToken = null;
    let traceChatKey = null;
    if (isInspectorEnabled(settings)) {
        traceChatKey = String(getChatUUID() || getCurrentChatId() || '');
        traceToken = recordRetrievalTrace(traceChatKey, buildRetrievalTrace({
            queryText: keywordQuery || searchText,
            backend: settings.vector_backend,
            rejected: (settings.eventbase_branch_isolation ? allCandidates : rawCandidates).filter(event => !importanceFiltered.includes(event)),
            scored,
            deduped: dedupedEvents,
            contextDeduped: contextDedupedEvents,
            coreDeduped: dedupedAgainstCore,
            final: finalEvents,
            ceded: eventsCededToVariety(dedupedAgainstCore, finalTopK, varied),
            displaced,
            components: new Map(scored.map(event => [event, event._rerankApplied
                ? {
                    formula: event._formulaScore ?? event.score ?? null,
                    anchor: event._anchorBoost ?? null,
                    ...adjustments(event),
                }
                : {
                    cosine: event.vectorScore ?? event.score ?? null,
                    importance: event.importance ?? null,
                    persist: event.should_persist === true ? 1 : 0,
                    recency: event._recency ?? null,
                    anchor: event._anchorBoost ?? null,
                    ...adjustments(event),
                }])),
        }), { isPreview });
        if (!traceToken) traceChatKey = null;
    }
    if (log.enabled('verbose')) {
        finalEvents.forEach((e, i) => {
            log.verbose(`  [${i}] type=${e.event_type} imp=${e.importance} score=${e._finalScore?.toFixed(3)} persist=${e.should_persist}`);
        });
    }

    return {
        events: finalEvents,
        // Everything the live searches found, before any filter or trim.
        poolEvents: rawCandidates,
        // The pinned events the Core Facts block holds, which StoryArc's block and Agent Mode's seats leave out too.
        coreFacts: coreFactsRead,
        debug: {
            dualQuery,
            keywordScoringMethod: ebSettings.keyword_scoring_method,
            nativeHybridPrefer: settings.hybrid_native_prefer !== false,
            fusionMethod: settings.hybrid_fusion_method || 'rrf',
            nativeRerank: useNativeRerank,
            rerankComparison: comparisonLog || undefined,
            rawCount: rawCandidates.length,
            failedSearchCount: failedSearches.length,
            searchFailureMessage: searchFailureMessageOf(failedSearches),
            setupFailureMessage: setupFailureMessageOf(failedSearches),
            archiveCandidates: additionalCandidates?.length || 0,
            afterImportanceFilter: importanceFiltered.length,
            afterDedup: dedupedEvents.length,
            afterContextDedup: contextDedupedEvents.length,
            finalCount: finalEvents.length,
            ...(traceToken ? { traceToken, traceChatKey } : {}),
            ...(recall ? { sceneRecall: { reason: recall.reason, promoted: Boolean(displaced) } } : {}),
            weights,
        },
    };
}
