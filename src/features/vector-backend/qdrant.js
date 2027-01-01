/**
 * ============================================================================
 * QDRANT BACKEND (via Unified Plugin API)
 * ============================================================================
 * Uses the Similharity plugin's unified /chunks/* endpoints.
 * Backend: Qdrant (external vector database server)
 *
 * COLLECTION STRATEGY (configurable via settings.qdrant_multitenancy):
 *
 * MULTITENANCY MODE (qdrant_multitenancy = true):
 * - Uses a single shared collection: "vectfox_main"
 * - Each point carries its collection's ID in the indexed tenant field content_type
 * - Every request about a collection's points sends that tenant as a filter (qdrantTarget)
 * - More efficient for resource usage, suitable for smaller deployments
 *
 * SEPARATE COLLECTIONS MODE (qdrant_multitenancy = false, DEFAULT):
 * - Creates separate collections per content type/source
 * - Each chat vectorization gets its own collection
 * - Each character gets its own collection
 * - Better organization and isolation of data
 * - Recommended for production use
 *
 * Requires either a local Qdrant instance or Qdrant Cloud account.
 *
 * @author VectFox
 * ============================================================================
 */

import { getRequestHeaders } from '../../sillytavern/requests.js';
import { VectorBackend } from './backend-interface.js';
import {
    embeddingProfileRequestFields,
    getModelFromSettings,
    resolveProviderApiUrl,
    throwIfEmbeddingConfigError,
    warnIfEmbeddingSlow,
    fetchQueryEmbedding,
    fetchQueryEmbeddings,
} from '../embedding/index.js';
import { notifyInvalidModel } from '../../shared/model-config-notifier.js';
import { VECTOR_LIST_LIMIT } from '../../shared/constants.js';
import { readEveryPage } from '../../shared/paged-listing.js';
import { log } from '../../sillytavern/log.js';
import { ensureTokenizerModeLoaded, invalidateCollectionMetadata, settleTokenizerMismatch } from './tokenizer-lock.js';
import { COLLECTION_PREFIXES, buildRegistryKey } from '../../shared/collection-ids.js';
import { chunkPayload, textWithKeywordSuffix } from './stored-chunk.js';
import { indexOfListing } from './listing-index.js';
import { readErrorBody, redactUrl } from '../../shared/server-error-text.js';
import { PLUGIN_UPDATE_INSTRUCTIONS, getPluginProbe, isSimilharityVersionBehind, similharityStanding } from '../../shared/similharity-plugin.js';
import { MULTITENANCY_COLLECTION, TENANTS_ANY_FILTER, TENANT_FIELD, qdrantTarget, stripRegistryPrefix } from './qdrant-target.js';
import { resolveQdrantApiKey } from './builtin-credentials.js';

// What a successful insert calls with the collection's registry key, so the collection
// shows in the registry. The registry sits above the backends, so index.js sets it at startup.
let insertedCollectionRegistrar = null;

/**
 * Sets what QdrantBackend.insertVectorItems() calls after a successful insert.
 * @param {(registryKey: string) => void} registrar
 */
export function setInsertedCollectionRegistrar(registrar) {
    insertedCollectionRegistrar = registrar;
}

const BACKEND_TYPE = 'qdrant';

// The first Similharity that numbers every point it writes and serves its change route (POST /chunks/changes).
const CHANGE_NUMBERS_PLUGIN_VERSION = '3.4.19';

function _isDimensionMismatch(errorBody) {
    return typeof errorBody === 'string' && errorBody.includes('Vector dimension error');
}

/** What a vector size mismatch stopped, on each path that meets one. */
const VECTOR_SIZE_MISMATCH_OUTCOME = Object.freeze({ insert: 'nothing was stored', search: 'this search found nothing' });

/**
 * A vector size mismatch as Qdrant's error text gives it, such as "Vector dimension error: expected dim: 1024, got
 * 768": the Qdrant collection it happened in, the size its vectors have, and the size the embedding model makes, each
 * null when the text does not say.
 *
 * @param {string} errorBody
 * @param {string} collection - The Qdrant collection the request named
 * @returns {{collection: string, storedSize: number|null, modelSize: number|null}}
 */
function _vectorSizeMismatchOf(errorBody, collection) {
    const sizes = /expected dim[: ]+(\d+)[^0-9]+(\d+)/i.exec(errorBody);
    return { collection, storedSize: sizes ? Number(sizes[1]) : null, modelSize: sizes ? Number(sizes[2]) : null };
}

/**
 * The message for a Qdrant collection whose vector size differs from what the embedding model makes, naming it.
 *
 * @param {{collection: string, storedSize: number|null, modelSize: number|null}} mismatch - From _vectorSizeMismatchOf
 * @param {string} outcome - What the mismatch stopped, from VECTOR_SIZE_MISMATCH_OUTCOME
 * @returns {string}
 */
function _vectorSizeMismatchMessage({ collection, storedSize, modelSize }, outcome) {
    const mismatch = storedSize && modelSize
        ? `the Qdrant collection ${collection} holds vectors of size ${storedSize}, but the current embedding model makes size ${modelSize}`
        : `the Qdrant collection ${collection} holds vectors of another size than the current embedding model makes`;
    return `Embedding: ${mismatch}, so ${outcome}. Don't change the embedding model: a different vector size means re-vectorizing the whole collection. Switch back to the model you were using.`;
}

function _isTokenizerMismatch(errorBody) {
    return typeof errorBody === 'string' && errorBody.includes('Tokenizer mode mismatch');
}

/** Whether a failed Qdrant reply says the collection has no text_sparse vector (a pre-sparse collection). */
function _isMissingSparseSchema(errorBody) {
    return typeof errorBody === 'string' && (
        /Not existing vector name error:\s*text_sparse/i.test(errorBody)
        || /was made before VectFox stored sparse \(BM25\) vectors/i.test(errorBody)
    );
}

/** The message for an insert Qdrant refused because the collection predates sparse (BM25) vectors. */
function _missingSparseSchemaMessage(collection) {
    return `Keyword search: the Qdrant collection ${collection} was made before VectFox stored sparse (BM25) vectors, so it has no "text_sparse" vector. Nothing was stored. Delete this collection and vectorize it again.`;
}

/**
 * The wire shape of an encoded sparse vector (Lot B T7 fix round): the
 * encoder's `tokenizerMode` is an internal stamp for the sentinel, never
 * part of the payload — Qdrant/plugin receive exactly {indices, values}.
 */
function _sparseVectorForWire(sparseVector) {
    if (!sparseVector) return sparseVector;
    return { indices: sparseVector.indices, values: sparseVector.values };
}

/**
 * The prologue both hybrid queries share: resolve the collection target, settle
 * the tokenizer-mode lock, and encode the sparse query. Indexed sparse vectors
 * carry the CJK tokenizer mode that was active at upsert; a mode change between
 * upsert and query silently breaks BM25 matching, so settleTokenizerMismatch
 * reads the collection's sentinel and asks the user to revert when they differ,
 * one question for every search meeting it.
 *
 * Returns null when the lock stops the search (the caller returns its empty
 * result). On success returns the target, its collection ID and the wire-shaped
 * sparse vector. A settle/encode failure goes to `onSparseSetupFailure`: it
 * either throws (hybridQuery wraps it) or returns a fallback result
 * (hybridQueryWithRerank falls back to a vector-only query), which this helper
 * hands back as `{fallbackResult}` for the caller to return unchanged. Target
 * resolution stays outside the try, as at both call sites before, so a
 * qdrantTarget throw is never routed to `onSparseSetupFailure`.
 *
 * @param {string} collectionId
 * @param {string} searchText
 * @param {object} settings
 * @param {(error: unknown) => unknown} onSparseSetupFailure
 * @returns {Promise<{target: object, actualCollectionId: string, sparseQueryVector: object}|{fallbackResult: unknown}|null>}
 */
async function _hybridSparseQuerySetup(collectionId, searchText, settings, onSparseSetupFailure) {
    const target = qdrantTarget(collectionId, settings);
    const actualCollectionId = target.collectionId;
    let sparseQueryVector;
    try {
        if (!(await settleTokenizerMismatch(settings, actualCollectionId, target.filters?.[TENANT_FIELD] ?? null))) return null;
        const { encodeSparseQuery } = await import('./sparse-vector-encoder.js');
        sparseQueryVector = _sparseVectorForWire(encodeSparseQuery(searchText));
    } catch (error) {
        return { fallbackResult: await onSparseSetupFailure(error) };
    }
    return { target, actualCollectionId, sparseQueryVector };
}

/**
 * The message for an insert into a collection made with another CJK tokenizer than VectFox is set to, which
 * Similharity refuses, read from its error text, such as 'was built with "intl" but insert is using "jieba_tw"'.
 *
 * @param {string} errorBody
 * @returns {Promise<string>}
 */
async function _tokenizerMismatchMessage(errorBody) {
    const { languageModeLabel } = await import('../keyword-search/index.js');
    const modes = /built with \\?"([^"\\]+)\\?" but insert is using \\?"([^"\\]+)\\?"/.exec(errorBody);
    if (!modes) {
        return 'Keyword search: this collection was made with another CJK tokenizer than VectFox is set to, so nothing was stored. '
            + 'Set the CJK tokenizer back to the one it was made with, or delete this collection and vectorize it again.';
    }
    const madeWith = languageModeLabel(modes[1]);
    return `Keyword search: this collection was made with the CJK tokenizer "${madeWith}", and VectFox is set to "${languageModeLabel(modes[2])}", `
        + `so nothing was stored. Set the CJK tokenizer back to "${madeWith}", or delete this collection and vectorize it again.`;
}

/**
 * Tells the user a search met a vector size mismatch, in the sticky toast a wrong configuration raises.
 * @param {string} errorBody
 * @param {string} collection - The Qdrant collection the search named
 */
function _warnDimensionMismatch(errorBody, collection) {
    const message = _vectorSizeMismatchMessage(_vectorSizeMismatchOf(errorBody, collection), VECTOR_SIZE_MISMATCH_OUTCOME.search);
    log.error('[VectFox] Vector size mismatch:', message);
    notifyInvalidModel(message);
}

/**
 * A vector size mismatch is a deliberate dead end on every search path, NOT a fallback:
 * it fails identically everywhere, so retrying another path just burns a round-trip.
 * Warns (via _warnDimensionMismatch) and returns true when the caller must stop with an
 * empty result.
 * @param {string} errorBody
 * @param {string} collection
 * @returns {boolean}
 */
function _emptyIfDimensionMismatch(errorBody, collection) {
    if (!_isDimensionMismatch(errorBody)) return false;
    _warnDimensionMismatch(errorBody, collection);
    return true;
}

/**
 * The failure preamble both hybrid query paths share after a non-OK response: read the
 * error body, time the failure, and stop on a dimension mismatch. Returns null when the
 * mismatch was handled (the caller returns its empty result); otherwise the body and
 * elapsed milliseconds for the path's own failure log/throw/fallback.
 * @param {Response} response
 * @param {number} startedAt - performance.now() when the request started
 * @param {string} collection
 * @returns {Promise<{errorBody: string, failMs: string}|null>}
 */
async function _queryFailureOf(response, startedAt, collection) {
    const errorBody = await readErrorBody(response, '(no body)');
    const failMs = (performance.now() - startedAt).toFixed(1);
    if (_emptyIfDimensionMismatch(errorBody, collection)) return null;
    return { errorBody, failMs };
}

// A query request sent WITHOUT a queryVector embeds the search text server-side
// before touching Qdrant. Qdrant on LAN answers in <50ms, so a slow/504 response
// then almost always means the embedding provider is the bottleneck — not Qdrant.
// This note is appended to the failure logs of such requests so the embedding
// step is never misattributed to Qdrant.
/**
 * Lot A W2 (hunt03#2): the cross-model drop existed only in the built-in transport, so on
 * the Node plugin path (ST desktop) another model's hits were scored as the current
 * model's. This client-side drop is the same filter — composite (source, model) key from
 * the poinçon each result's metadata carries, absent/empty model stays scorable, a query
 * naming no model filters nothing — applied here, where every plugin Qdrant result is
 * mapped, dense and hybrid and rerank alike. In built-in mode the transport already
 * dropped and counted server-side; `serverMismatches` carries that count through and
 * this pass finds nothing left to drop, so the total is never double-counted.
 * @param {object[]} rows - Mapped results, each carrying its payload as `metadata`
 * @param {object} settings - VectFox settings (current source/model)
 * @param {number} [serverMismatches] - Mismatches the transport already counted
 * @returns {{rows: object[], embeddingModelMismatches: number}}
 */
function dropOtherModelRows(rows, settings, serverMismatches = 0) {
    let embeddingModelMismatches = Number.isFinite(serverMismatches) ? serverMismatches : 0;
    const model = getModelFromSettings(settings);
    if (!model) return { rows, embeddingModelMismatches };
    const currentKey = `${settings?.embedding_provider || 'transformers'}\u001f${model}`;
    const kept = [];
    for (const row of rows) {
        const meta = row?.metadata && typeof row.metadata === 'object' ? row.metadata : {};
        const rowModel = meta.embeddingModel ?? row?.embeddingModel;
        if (typeof rowModel === 'string' && rowModel) {
            const rowSource = meta.embeddingSource ?? row?.embeddingSource ?? '';
            if (`${rowSource}\u001f${rowModel}` !== currentKey) {
                embeddingModelMismatches++;
                continue;
            }
        }
        kept.push(row);
    }
    return { rows: kept, embeddingModelMismatches };
}

/**
 * One plugin-Qdrant query path's result shaping (Lot A gate jscpd): map the plugin rows
 * (`hash`/`text`, then the path's own fields, then the payload spread last so it wins as
 * before), drop other-model hits via dropOtherModelRows, and shape the shared
 * `{hashes, metadata, embeddingModelMismatches}` return. Dense paths pass only `score`;
 * the hybrid paths add their fusion/rerank fields — the score SOURCE differs per path
 * (cosine lookup vs formula score) and stays at the caller.
 * @param {object[]} results - The plugin response's result rows
 * @param {object} settings - VectFox settings (current source/model)
 * @param {number} [serverMismatches] - Mismatches the transport already counted
 * @param {(row: object) => object} extraFieldsFor - The path's fields between text and payload
 * @returns {{hashes: number[], metadata: object[], embeddingModelMismatches: number}}
 */
function shapedQueryResultOf(results, settings, serverMismatches, extraFieldsFor) {
    const mapped = results.map(r => ({ hash: r.hash, text: r.text, ...extraFieldsFor(r), ...r.metadata }));
    const { rows: metadata, embeddingModelMismatches } = dropOtherModelRows(mapped, settings, serverMismatches);
    return { hashes: metadata.map(r => r.hash), metadata, embeddingModelMismatches };
}

function _embedTimeoutHint(settings) {
    const source = settings?.embedding_provider || 'transformers';
    return `NOTE: this request embeds server-side via '${source}' before querying Qdrant. Qdrant on LAN answers in <50ms, so a timeout/504 here points to the embedding provider ('${source}'), NOT Qdrant.`;
}

/**
 * Sends a read to one of Similharity's chunk routes with its signal. A request that throws, unless its signal cancelled
 * it, gets a console warning naming the read and how long it ran.
 * @param {string} route - The route under /api/plugins/similharity/chunks/
 * @param {object} body
 * @param {object} read
 * @param {string} read.name - The read, as the warning names it: 'queryCollection'
 * @param {number} read.startedAt - performance.now() when the read started
 * @param {AbortSignal|null} read.signal - Cancels the request
 * @param {string} [read.hint] - What the warning adds after the error
 * @returns {Promise<Response>}
 */
async function _postChunkRead(route, body, { name, startedAt, signal, hint = '' }) {
    try {
        return await fetch(`/api/plugins/similharity/chunks/${route}`, {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify(body),
            signal,
        });
    } catch (error) {
        const failMs = (performance.now() - startedAt).toFixed(1);
        if (!signal?.aborted) log.warn(`[Qdrant timing] ${name} FAILED after ${failMs}ms (exception): ${error.message}${hint}`);
        throw error;
    }
}


/**
 * The embedding fields a plugin request carries besides the source and model: a URL-based provider's server URL,
 * Ollama's Keep model in memory, and on a llama.cpp, KoboldCPP or Custom profile its key's ID.
 *
 * @param {object} settings - VectFox settings
 * @returns {Promise<object>}
 * @throws {Error} With `code: 'invalid_model_config'`, when embedding runs on a profile that cannot be used
 */
async function getPluginProviderParams(settings) {
    const params = {};

    switch (settings.embedding_provider) {
        case 'ollama':
            params.apiUrl = resolveProviderApiUrl(settings, 'ollama');
            params.keep = !!settings.ollama_keep;
            // No apiKey: SillyTavern has no Ollama key, and the setAdditionalHeadersByType
            // call in its ollama-vectors.js adds no header for Ollama.
            break;
        case 'vllm':
            params.apiUrl = resolveProviderApiUrl(settings, 'vllm')
                ?.replace(/\/$/, '')
                .replace(/\/v1\/embeddings$/, '')
                .replace(/\/embeddings$/, '');
            // No apiKey passed: ST's vLLM embedding handler reads
            // SECRET_KEYS.VLLM server-side via setAdditionalHeadersByType.
            // Same rationale as src/features/vector-backend/standard.js — see comment there.
            break;
        default:
            break;
    }

    return { ...params, ...(await embeddingProfileRequestFields(settings)) };
}

export class QdrantBackend extends VectorBackend {
    async initialize(settings) {
        // Get Qdrant config from settings
        // Only send relevant config based on cloud vs local mode
        let config;

        if (settings.qdrant_use_cloud) {
            // Cloud mode: use URL. This fork has no server plugin to read the key
            // from ST's secret slot, so the key has to travel with the config: the
            // Core page's Qdrant key box keeps a copy in VectTauri's own store
            // (builtin-credentials.js), which the built-in transport sends as the
            // api-key header. With no stored key, apiKey stays null and the
            // transport asks the user to paste one.
            const apiKey = await resolveQdrantApiKey();
            config = {
                url: settings.qdrant_url || null,
                apiKey: apiKey || null,
                // Explicitly clear local settings to prevent conflicts
                host: null,
                port: null,
            };
            log.verbose('VectFox: Initializing Qdrant Cloud:', redactUrl(config.url));
        } else {
            // Local mode: use host and port
            config = {
                host: settings.qdrant_host || '127.0.0.1',
                port: settings.qdrant_port || 6333,
                // Explicitly clear cloud settings to prevent conflicts
                url: null,
                apiKey: null,
            };
            log.verbose('VectFox: Initializing local Qdrant:', `${config.host}:${config.port}`);
        }

        // The key travels in the config, or in the URL; never log it.
        const loggedConfig = { ...config, url: config.url && redactUrl(config.url), apiKey: config.apiKey ? '[key stored]' : null };
        log.trace('VectFox: Sending Qdrant config to Similharity plugin:', JSON.stringify(loggedConfig));

        const response = await fetch('/api/plugins/similharity/backend/init/qdrant', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify(config),
        });

        if (!response.ok) {
            const errorBody = await readErrorBody(response, 'No response body');
            throw new Error(`[Qdrant] Failed to initialize Qdrant: ${response.status} ${response.statusText} - ${errorBody}`);
        }

        const responseData = await response.json().catch(() => ({}));
        log.trace('VectFox: Qdrant initialization response:', responseData);
        log.verbose('VectFox: Using Qdrant backend (production-grade vector search)');
    }

    async healthCheck() {
        try {
            const response = await fetch('/api/plugins/similharity/backend/health/qdrant', {
                headers: getRequestHeaders(),
            });

            if (!response.ok) return false;

            const data = await response.json();
            return data.healthy === true;
        } catch (error) {
            log.error('[Qdrant] Health check failed:', error);
            return false;
        }
    }

    /**
     * Strip registry key prefix (backend:source:collectionId) to get just the collection ID
     * @param {string} collectionId - May be plain ID or prefixed registry key
     * @returns {string} - Just the collection ID part
     */
    _stripRegistryPrefix(collectionId) {
        return stripRegistryPrefix(collectionId);
    }

    /**
     * Parse collection ID to extract type and sourceId for multitenancy
     * Handles registry key format: backend:source:collectionId
     * Extracts just the collectionId part and parses it
     *
     * Supported formats:
     *   vf_{type}_{sourceId} (VectFox)
     */
    _parseCollectionId(collectionId) {
        // First strip any registry prefix
        collectionId = this._stripRegistryPrefix(collectionId);
        if (!collectionId || typeof collectionId !== 'string') {
            return { type: 'unknown', sourceId: 'unknown' };
        }

        // Parse the actual collection ID
        const parts = collectionId.split('_');

        // VectFox format: vf_{type}_{sourceId}
        if (parts.length >= 3 && parts[0] === 'vf') {
            return {
                type: parts[1],
                sourceId: parts.slice(2).join('_')
            };
        }

        // Fallback: assume it's a chat with raw ID
        log.warn('VectFox: Unknown collection ID format:', collectionId);
        return {
            type: 'chat',
            sourceId: collectionId
        };
    }

    async _fetchChunksList(body, errorPrefix, signal = null) {
        const response = await fetch('/api/plugins/similharity/chunks/list', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify(body),
            signal,
        });
        if (!response.ok) {
            const errorBody = await readErrorBody(response, 'No response body');
            throw Object.assign(
                new Error(`${errorPrefix}: ${response.status} ${response.statusText} - ${errorBody}`),
                { status: response.status },
            );
        }
        return response.json();
    }

    /**
     * Every point hash a collection holds, a page of VECTOR_LIST_LIMIT at a time while the route says more are left,
     * so a collection past one page is counted whole.
     */
    async getSavedHashes(collectionId, settings) {
        const target = qdrantTarget(collectionId, settings);
        let items;
        try {
            items = await readEveryPage(offset => this._fetchChunksList({
                backend: BACKEND_TYPE,
                collectionId: target.collectionId,
                filters: target.filters,
                source: settings.embedding_provider || 'transformers',
                model: getModelFromSettings(settings),
                offset,
                limit: VECTOR_LIST_LIMIT,
                withPayload: ['hash'],
            }, `[Qdrant] Failed to get saved hashes for ${collectionId}`));
        } catch (error) {
            // A 404 is the backend answering "no such collection": proven absence, marked on the
            // empty list (non-enumerable `collectionAbsent`, same contract as standard.js) so a
            // discovery probe can tell it from an ambiguous empty/malformed 200 below. Every
            // other failure still throws — unreachable, never absence.
            if (error?.status === 404) {
                const hashes = [];
                Object.defineProperty(hashes, 'collectionAbsent', { value: true });
                return hashes;
            }
            throw error;
        }
        return items.map(item => item.hash);
    }

    async insertVectorItems(collectionId, items, settings, abortSignal = null) {
        if (items.length === 0) return;

        const strippedCollectionId = this._stripRegistryPrefix(collectionId);
        const target = qdrantTarget(collectionId, settings);
        const actualCollectionId = target.collectionId;
        const sentinelTenant = target.filters?.[TENANT_FIELD] ?? null;

        // Compute sparse vectors per item. The browser owns tokenization (CJK pipeline lives
        // here), so we encode each item's text into Qdrant's {indices, values} format and
        // ship it as opaque payload to the plugin. Single path for Qdrant.
        const { encodeSparseVector } = await import('./sparse-vector-encoder.js');

        // Fail-closed before any encoding (Lot B T7 fix round, hunt42#1): the
        // configured jieba/jieba_tw cutter must really be loaded first. The
        // startup load is fire-and-forget, so without this gate an insert in
        // that window (or after a failed load) cut every point with Intl and
        // stamped it "jieba" on the sentinel — a mixed collection no later
        // search lock can detect. Nothing is stored when the loader fails.
        const configuredMode = settings.cjk_tokenizer_mode;
        if (!(await ensureTokenizerModeLoaded(configuredMode))) {
            const err = new Error(`[Qdrant] The "${configuredMode}" CJK tokenizer could not be loaded, so nothing was stored in ${actualCollectionId}. `
                + 'Reload the page and try again; if it keeps failing, the tokenizer files may be missing from the VectFox installation.');
            err.code = 'invalid_model_config';
            throw err;
        }

        // Batch items to avoid exceeding Qdrant's 32MB payload limit
        // Qdrant's default limit is 33554432 bytes (32MB)
        const BATCH_SIZE = 100; // Conservative batch size to stay well under limit
        const batches = [];
        for (let i = 0; i < items.length; i += BATCH_SIZE) {
            batches.push(items.slice(i, i + BATCH_SIZE));
        }

        log.verbose(`VectFox Qdrant: Inserting ${items.length} vectors in ${batches.length} batch(es) of up to ${BATCH_SIZE} items`);

        // Process each batch
        for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
            const batch = batches[batchIndex];
            const batchNum = batchIndex + 1;

            // Encode the batch first so the sentinel mode below is the one the
            // encoder actually cut with (second barrier behind the ensure gate:
            // a residual fallback still stamps its real mode, never the label).
            // `tokenizerMode` itself stays local — only {indices, values} is sent.
            const prepared = batch.map(item => {
                const metadata = chunkPayload(item);
                // The stored text carries the keywords, so the sparse (BM25) vector built from it,
                // and a vector the plugin embeds from it, match them.
                const textWithKeywords = textWithKeywordSuffix(item.text || '', metadata.keywords);

                // The tenant field, so each point of vectfox_main says which collection it belongs to
                if (settings.qdrant_multitenancy) {
                    metadata[TENANT_FIELD] = strippedCollectionId;
                }

                const encoded = encodeSparseVector(textWithKeywords);
                return {
                    // The point ID, when the caller chose one (LoreBase's, a UUID per book and part); Similharity
                    // stores the point under its hash otherwise.
                    wireItem: {
                        id: item.id,
                        hash: item.hash,
                        text: textWithKeywords,
                        index: item.index,
                        vector: item.vector,
                        metadata,
                        sparseVector: _sparseVectorForWire(encoded),
                    },
                    effectiveMode: encoded?.tokenizerMode,
                };
            });
            const effectiveMode = prepared.find(entry => entry.effectiveMode)?.effectiveMode ?? configuredMode;

            const response = await fetch('/api/plugins/similharity/chunks/insert', {
                method: 'POST',
                headers: getRequestHeaders(),
                signal: abortSignal
                    ? AbortSignal.any([abortSignal, AbortSignal.timeout(120000)])
                    : AbortSignal.timeout(120000),
                body: JSON.stringify({
                    backend: BACKEND_TYPE,
                    collectionId: actualCollectionId,
                    items: prepared.map(entry => entry.wireItem),
                    source: settings.embedding_provider || 'transformers',
                    model: getModelFromSettings(settings),
                    nativeSparse: true,
                    cjkTokenizerMode: effectiveMode,
                    ...(await getPluginProviderParams(settings)),
                }),
            });

            if (!response.ok) {
                const errorBody = await readErrorBody(response, 'No response body');

                // Configuration errors, so auto-sync pauses and the sticky toast shows them. A size mismatch also
                // carries where it happened and both sizes, which LoreBase reads to offer its own way out.
                if (_isDimensionMismatch(errorBody)) {
                    const vectorSizeMismatch = _vectorSizeMismatchOf(errorBody, actualCollectionId);
                    const err = new Error(_vectorSizeMismatchMessage(vectorSizeMismatch, VECTOR_SIZE_MISMATCH_OUTCOME.insert));
                    err.code = 'invalid_model_config';
                    err.vectorSizeMismatch = vectorSizeMismatch;
                    throw err;
                }
                if (_isTokenizerMismatch(errorBody)) {
                    const err = new Error(await _tokenizerMismatchMessage(errorBody));
                    err.code = 'invalid_model_config';
                    throw err;
                }
                if (_isMissingSparseSchema(errorBody)) {
                    const err = new Error(_missingSparseSchemaMessage(actualCollectionId));
                    err.code = 'invalid_model_config';
                    throw err;
                }

                throwIfEmbeddingConfigError(settings, { status: response.status, responseText: errorBody });
                throw new Error(`[Qdrant] Failed to insert ${items.length} vectors into ${actualCollectionId}: ${response.status} ${response.statusText} - ${errorBody}`);
            }

            log.verbose(`VectFox Qdrant: Batch ${batchNum}/${batches.length} completed (${batch.length} vectors)`);
        }
        // The first write of a tenant stamps its sentinel (or a legacy one is refused): the cached lock may be stale.
        invalidateCollectionMetadata(actualCollectionId, sentinelTenant);
        try {
            if (!insertedCollectionRegistrar) throw new Error('no registrar set: index.js calls setInsertedCollectionRegistrar() at startup');
            // The canonical registry-key form ("backend:id") — see Doc/technical/collection_helper.md
            // (storage-key convention). A bare collectionId would leave a duplicate registry
            // entry that the DB Browser shows as a phantom "VECTRA"-badged 0-chunk orphan,
            // because no prefix defaults to the standard backend in the badge logic.
            insertedCollectionRegistrar(buildRegistryKey(collectionId, settings));
        } catch (e) {
            log.warn('VectFox: Failed to register collection after Qdrant insert:', e);
        }

        const mode = settings.qdrant_multitenancy ? 'multitenancy' : 'separate';
        log.verbose(`VectFox Qdrant: Inserted ${items.length} vectors into ${actualCollectionId} (${mode} mode, content_type: ${strippedCollectionId})`);
    }

    async deleteVectorItems(collectionId, hashes, settings) {
        const target = qdrantTarget(collectionId, settings);

        const body = {
            backend: BACKEND_TYPE,
            collectionId: target.collectionId,
            filters: target.filters,
            hashes: hashes,
            source: settings.embedding_provider || 'transformers',
            model: getModelFromSettings(settings),
        };

        const response = await fetch('/api/plugins/similharity/chunks/delete', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify(body),
        });

        if (!response.ok) {
            const errorBody = await readErrorBody(response, 'No response body');
            throw new Error(`[Qdrant] Failed to delete vectors from ${collectionId}: ${response.status} ${response.statusText} - ${errorBody}`);
        }
        // Deleting the last point of a tenant (Start over) drops its sentinel: the cached lock must be read again.
        invalidateCollectionMetadata(target.collectionId, target.filters?.[TENANT_FIELD] ?? null);
    }

    /**
     * @param {string} collectionId
     * @param {string} searchText
     * @param {number} topK
     * @param {object} settings - VectFox settings
     * @param {number[]|null} [queryVector] - The query's embedding; without it the plugin embeds searchText itself
     * @param {{signal?: AbortSignal|null, filter?: object, withPayload?: boolean|string[]}} [options] - signal: cancels
     *   the request; filter and withPayload go to the route as they are
     * @returns {Promise<{hashes: number[], metadata: object[]}>}
     */
    async queryCollection(collectionId, searchText, topK, settings, queryVector = null, options = {}) {
        const signal = options?.signal ?? null;
        const target = qdrantTarget(collectionId, settings);

        const body = {
            backend: BACKEND_TYPE,
            collectionId: target.collectionId,
            filters: target.filters,
            searchText: searchText,
            topK: topK,
            threshold: 0.0,
            source: settings.embedding_provider || 'transformers',
            model: getModelFromSettings(settings),
            eventbaseDebug: !!settings.eventbase_debug_qdrant_backend,
            ...(options?.filter ? { filter: options.filter } : {}),
            ...(options?.withPayload !== undefined ? { withPayload: options.withPayload } : {}),
            ...(await getPluginProviderParams(settings)),
        };

    //Use queryVector if provided, otherwise searchText
        if (queryVector) {
            body.queryVector = queryVector;
        } else if (searchText?.trim()) {
            body.searchText = searchText;
        } else {
            log.warn('[Qdrant] No queryVector or searchText provided');
            return { hashes: [], metadata: [] };
        }

        // The plugin embeds server-side only when no queryVector was sent; only
        // then can a slow or failed request be the embedding provider's fault.
        const embedHint = queryVector ? '' : ` ${_embedTimeoutHint(settings)}`;
        const tNetStart = performance.now();
        const response = await _postChunkRead('query', body, { name: 'queryCollection', startedAt: tNetStart, signal, hint: `.${embedHint}` });

        if (!response.ok) {
            const errorBody = await readErrorBody(response, 'No response body');
            const failMs = (performance.now() - tNetStart).toFixed(1);
            log.warn(`[Qdrant timing] queryCollection FAILED after ${failMs}ms (HTTP ${response.status}).${embedHint} Server said: ${errorBody.slice(0, 300)}`);
            throwIfEmbeddingConfigError(settings, { status: response.status, responseText: errorBody });
            throw new Error(`[Qdrant] Failed to query collection ${collectionId}: ${response.status} ${response.statusText} - ${errorBody}`);
        }

        const data = await response.json();
        if (log.enabled('verbose')) {
            const totalMs = (performance.now() - tNetStart).toFixed(1);
            const embedNote = queryVector ? 'query vector supplied' : `incl. server-side embed via '${settings.embedding_provider || 'transformers'}'`;
            log.verbose(`[Qdrant timing] queryCollection total=${totalMs}ms (${embedNote}), embed=${data.timings?.embedMs ?? 'n/a'}ms, qdrant=${data.timings?.queryMs ?? 'n/a'}ms, results=${data.results?.length || 0}`);
        }
        warnIfEmbeddingSlow(data.timings?.embedMs, settings, 'query');

        // Format results to match expected output, dropping hits another embedding
        // model made (Lot A W2; a no-op over the built-in transport, which dropped them).
        return shapedQueryResultOf(data.results, settings, data.embeddingModelMismatches, r => ({ score: r.score }));
    }

    /**
     * Multi-collection query.
     *
     * `queryVector = null` matches StandardBackend.queryMultipleCollections's
     * signature. queryMultipleCollections() in src/features/vector-backend/vector-api.js
     * passes queryVector as the 6th positional arg when the upstream path generated an
     * embedding; each collection is then queried by that vector instead of re-embedding
     * searchText.
     */
    async queryMultipleCollections(collectionIds, searchText, topK, threshold, settings, queryVector = null, { signal = null } = {}) {
        const results = {};

        for (const collectionId of collectionIds) {
            try {
                const target = qdrantTarget(collectionId, settings);

                const body = {
                    backend: BACKEND_TYPE,
                    collectionId: target.collectionId,
                    filters: target.filters,
                    searchText: searchText,
                    topK: topK,
                    threshold: threshold,
                    source: settings.embedding_provider || 'transformers',
                    model: getModelFromSettings(settings),
                    ...(await getPluginProviderParams(settings)),
                };


                // Use queryVector if provided, otherwise searchText
                if (queryVector) {
                    body.queryVector = queryVector;
                } else if (searchText?.trim()) {
                    body.searchText = searchText;
                } else {
                    log.warn(`[Qdrant] No queryVector or searchText for ${collectionId}`);
                    results[collectionId] = { hashes: [], metadata: [] };
                    continue;
                }

                const response = await fetch('/api/plugins/similharity/chunks/query', {
                    method: 'POST',
                    headers: getRequestHeaders(),
                    body: JSON.stringify(body),
                    signal,
                });

                if (response.ok) {
                    const data = await response.json();
                    const resultArray = data.results || data.chunks || [];
                    results[collectionId] = shapedQueryResultOf(
                        resultArray, settings, data.embeddingModelMismatches, r => ({ score: r.score }),
                    );
                } else {
                    const errorBody = await readErrorBody(response, 'No response body');
                    const errorMsg = `${response.status} ${response.statusText} - ${errorBody}`;
                    log.error(`VectFox: Query failed for ${collectionId}: ${errorMsg}`);
                    results[collectionId] = { hashes: [], metadata: [], error: errorMsg };
                }
            } catch (error) {
                if (signal?.aborted) throw error;
                log.error(`Failed to query collection ${collectionId}:`, error);
                results[collectionId] = { hashes: [], metadata: [], error: error.message };
            }
        }

        return results;
    }

    /**
     * Empty a collection where "One shared collection" puts it now. `_isDeletedEverywhere`, which deleteCollection()
     * sets, takes it from the other place too: its points stay where the option put them when they were written, and
     * Qdrant answers a deletion that finds nothing as one that worked.
     */
    async purgeVectorIndex(collectionId, settings) {
        // The other place first: when it refuses, the points in use are all still there.
        if (settings?._isDeletedEverywhere) await this._purgeWhereOptionPointed(collectionId, settings);
        await this._purgeWhereOptionPoints(collectionId, settings);
    }

    /** Empty a collection where the option put it before it was switched, if it can be there. */
    async _purgeWhereOptionPointed(collectionId, settings) {
        const isInShared = !settings.qdrant_multitenancy;
        if (isInShared) {
            // A plugin known to be too old lists no collection of the shared one, so none is deleted from it.
            const { version, requiredVersion } = similharityStanding();
            if (version && requiredVersion && isSimilharityVersionBehind(version, requiredVersion)) return;
        } else {
            // This purge deletes the whole Qdrant collection of that name: never one that holds other collections'
            // points, nor the one Similharity reads after a colon, which no ID VectTauri makes has.
            const ownId = stripRegistryPrefix(collectionId);
            if (ownId === MULTITENANCY_COLLECTION || ownId.startsWith(COLLECTION_PREFIXES.VECTFOX_LOREBASE) || ownId.includes(':')) return;
        }
        await this._purgeWhereOptionPoints(collectionId, { ...settings, qdrant_multitenancy: isInShared, qdrant_shared_collection: null });
    }

    async _purgeWhereOptionPoints(collectionId, settings) {
        const target = qdrantTarget(collectionId, settings);
        const actualCollectionId = target.collectionId;

        // In vectfox_main a purge deletes one collection's points by its tenant filter. A plugin older than the floor
        // ignores that filter and answers that it purged nothing, so this stops rather than report a deletion that
        // did not happen.
        if (settings?.qdrant_multitenancy && !similharityStanding().isCurrent) {
            const { version, requiredVersion } = similharityStanding();
            throw new Error(`Deleting a collection from the shared Qdrant collection needs Similharity ${requiredVersion} or later`
                + `${version ? `, and ${version} is installed` : ''}, so nothing was deleted. ${PLUGIN_UPDATE_INSTRUCTIONS}`);
        }

        // With a shared collection, the tenant filter deletes this collection's points only; with none, the plugin
        // deletes the collection's own Qdrant collection.
        const body = {
            backend: BACKEND_TYPE,
            collectionId: actualCollectionId,
            source: settings.embedding_provider || 'transformers',
            model: getModelFromSettings(settings),
            ...(settings?.qdrant_multitenancy ? { filters: target.filters } : {}),
        };

        const response = await fetch('/api/plugins/similharity/chunks/purge', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify(body),
        });

        if (!response.ok) {
            const errorBody = await readErrorBody(response, 'No response body');
            throw new Error(`[Qdrant] Failed to purge collection ${collectionId}: ${response.status} ${response.statusText} - ${errorBody}`);
        }

        // The purged collection's sentinel is gone or about to be rewritten by the next
        // vectorization, so the session cache must re-read it.
        invalidateCollectionMetadata(actualCollectionId);
        log.verbose(`VectFox Qdrant: Purged ${actualCollectionId}`);
    }

    async purgeFileVectorIndex(collectionId, settings) {
        return this.purgeVectorIndex(collectionId, settings);
    }

    async purgeAllVectorIndexes(_settings) {
        // Note: With separate collections per content type, we need to purge each collection individually
        log.warn('VectFox: purgeAllVectorIndexes now requires calling purgeVectorIndex for each collection');
        throw new Error('purgeAllVectorIndexes requires collection IDs - call purgeVectorIndex for each collection instead');
    }

    // ========================================================================
    // EXTENDED API METHODS (for UI components)
    // ========================================================================

    /**
     * Get a single chunk by hash
     */
    async getChunk(collectionId, hash, settings) {
        const target = qdrantTarget(collectionId, settings);
        const response = await fetch(`/api/plugins/similharity/chunks/${encodeURIComponent(hash)}?` + new URLSearchParams({
            backend: BACKEND_TYPE,
            collectionId: target.collectionId,
            filters: JSON.stringify(target.filters),
            source: settings.embedding_provider || 'transformers',
            model: getModelFromSettings(settings),
        }), {
            headers: getRequestHeaders(),
        });

        if (!response.ok) {
            if (response.status === 404) return null;
            const errorBody = await readErrorBody(response, 'No response body');
            throw new Error(`[Qdrant] Failed to get chunk ${hash} from ${collectionId}: ${response.status} ${response.statusText} - ${errorBody}`);
        }

        const data = await response.json();
        return data.chunk;
    }

    /**
     * List chunks with pagination
     * @param {string} collectionId
     * @param {object} settings - VectFox settings
     * @param {{offset?: number, limit?: number, includeVectors?: boolean, signal?: AbortSignal|null, source?: string,
     *   model?: string}} [options] - signal: cancels the request; source and model: those of a collection embedded with
     *   another model than the one set now (source given)
     */
    async listChunks(collectionId, settings, options = {}) {
        const target = qdrantTarget(collectionId, settings);
        const body = {
            backend: BACKEND_TYPE,
            collectionId: target.collectionId,
            filters: target.filters,
            ...indexOfListing(settings, options),
            offset: options.offset || 0,
            limit: options.limit ?? 100,
            includeVectors: options.includeVectors || false,
        };
        if (options.filter) body.filter = options.filter;
        if (Array.isArray(options.hashes)) body.hashes = options.hashes;
        if (options.withPayload !== undefined) body.withPayload = options.withPayload;

        return this._fetchChunksList(body, `[Qdrant] Failed to list chunks in ${collectionId}`, options.signal ?? null);
    }

    /**
     * What changed in a collection after a change number, from Similharity's change route: the points written and the
     * events removed since, a page at a time in number order, or with no number every point and the highest number the
     * collection holds. A plugin older than the route answers that change numbers are not supported, without a request
     * when the plugin probe has read its version, and so does Similharity itself on a Qdrant older than 1.8.
     * @param {string} collectionId
     * @param {object} settings
     * @param {{after?: number|null, limit?: number}} [page] - after: the last number read, null for a full read
     * @returns {Promise<object>} Similharity's answer: `{ supported: true, points, removed, emptied, cursor, hasMore }`
     *   or `{ supported: false, reason }`
     * @throws {Error} When the route answers with an error
     */
    async readChanges(collectionId, settings, { after = null, limit } = {}) {
        const pluginVersion = getPluginProbe().version;
        if (pluginVersion && isSimilharityVersionBehind(pluginVersion, CHANGE_NUMBERS_PLUGIN_VERSION)) {
            return { supported: false, reason: `Change numbers need Similharity ${CHANGE_NUMBERS_PLUGIN_VERSION} or later, and ${pluginVersion} is installed.` };
        }
        const target = qdrantTarget(collectionId, settings);
        const response = await fetch('/api/plugins/similharity/chunks/changes', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                backend: BACKEND_TYPE,
                collectionId: target.collectionId,
                filters: target.filters,
                after,
                ...(limit === undefined ? {} : { limit }),
            }),
        });
        if (response.status === 404) {
            return { supported: false, reason: `Similharity has no change route: change numbers need Similharity ${CHANGE_NUMBERS_PLUGIN_VERSION} or later.` };
        }
        if (!response.ok) {
            const errorBody = await readErrorBody(response, 'No response body');
            throw new Error(`[Qdrant] Failed to read the changes of ${collectionId}: ${response.status} ${response.statusText} - ${errorBody}`);
        }
        return await response.json();
    }

    /**
     * Update chunk metadata (no re-embedding)
     */
    async updateChunkMetadata(collectionId, hash, metadata, settings) {
        const target = qdrantTarget(collectionId, settings);
        const response = await fetch(`/api/plugins/similharity/chunks/${encodeURIComponent(hash)}/metadata`, {
            method: 'PATCH',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                backend: BACKEND_TYPE,
                collectionId: target.collectionId,
                filters: target.filters,
                metadata: metadata,
                source: settings.embedding_provider || 'transformers',
                model: getModelFromSettings(settings),
            }),
        });

        if (!response.ok) {
            const errorBody = await readErrorBody(response, 'No response body');
            throw new Error(`[Qdrant] Failed to update chunk metadata in ${collectionId} (hash: ${hash}): ${response.status} ${response.statusText} - ${errorBody}`);
        }

        return await response.json();
    }

    /**
     * Get collection statistics
     */
    async getStats(collectionId, settings) {
        const target = qdrantTarget(collectionId, settings);
        const response = await fetch('/api/plugins/similharity/chunks/stats', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                backend: BACKEND_TYPE,
                collectionId: target.collectionId,
                filters: target.filters,
                source: settings.embedding_provider || 'transformers',
                model: getModelFromSettings(settings),
            }),
        });

        if (!response.ok) {
            const errorBody = await readErrorBody(response, 'No response body');
            throw new Error(`[Qdrant] Failed to get stats for ${collectionId}: ${response.status} ${response.statusText} - ${errorBody}`);
        }

        const data = await response.json();
        return data.stats;
    }

    // ========================================================================
    // HYBRID SEARCH METHODS
    // ========================================================================

    /**
     * Check if this backend supports the Similharity server-side hybrid path.
     *
     * It does: hybridQuery sends Qdrant its own dense and sparse (BM25) search, fused by RRF
     * on the Qdrant server (A3 in Doc/technical/hybrid-backend-comparison.md).
     *
     * @returns {boolean}
     */
    supportsHybridSearch() {
        return true;
    }

    /**
     * Embed a query text once so every request of the query can reuse the vector
     * (see src/features/vector-backend/vector-api.js getQueryVector).
     * @param {string} searchText
     * @param {object} settings - VectFox settings
     * @param {{signal?: AbortSignal|null}} [request] - signal: cancels the request
     * @returns {Promise<number[]>}
     */
    async embedQuery(searchText, settings, { signal = null } = {}) {
        return fetchQueryEmbedding(searchText, settings, await getPluginProviderParams(settings), { signal });
    }

    /**
     * Embed several query texts in one request (fetchQueryEmbeddings).
     * @param {string[]} searchTexts
     * @param {object} settings - VectFox settings
     * @param {{signal?: AbortSignal|null}} [request] - signal: cancels the request
     * @returns {Promise<number[][]>} One vector for each text, in their order
     */
    async embedQueries(searchTexts, settings, { signal = null } = {}) {
        return fetchQueryEmbeddings(searchTexts, settings, await getPluginProviderParams(settings), { signal });
    }

    /**
     * One fused search over several collections of one shared collection, in one request: Qdrant's dense and sparse
     * legs, each fetching four times what the search returns, fused by RRF, every point of any collection listed
     * (Similharity's content_type_any, 3.4.13 on). Its scores are the RRF scores, whose order is the search's; no cosine
     * lookup follows, as no threshold reads them. The shared collection is the one the settings name (qdrantTarget).
     * Throws on every failure, a vector size mismatch included, after its warning: no other path could search.
     * @param {string[]} collectionIds - The collections, each a tenant of the shared collection
     * @param {string} searchText
     * @param {number} topK - How many points it returns
     * @param {object} settings - VectFox settings, with "One shared collection" on, as a request's copy sets it
     * @param {number[]} queryVector - The text's embedding
     * @param {{signal?: AbortSignal|null}} [request] - signal: cancels the request
     * @returns {Promise<Array<{hash: number, score: number, metadata: object}>>} Best first
     * @throws {Error} When the search cannot run, or the user stops it over the collection's CJK tokenizer
     */
    async hybridQueryCollections(collectionIds, searchText, topK, settings, queryVector, { signal = null } = {}) {
        const actualCollectionId = qdrantTarget(collectionIds[0], settings).collectionId;
        if (!(await settleTokenizerMismatch(settings, actualCollectionId, collectionIds.map(stripRegistryPrefix)))) {
            throw new Error(`The search of ${actualCollectionId} stopped: it was made with another CJK tokenizer than VectFox is set to.`);
        }
        const { encodeSparseQuery } = await import('./sparse-vector-encoder.js');
        const response = await fetch('/api/plugins/similharity/chunks/hybrid-query', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                backend: BACKEND_TYPE,
                collectionId: actualCollectionId,
                queryVector,
                topK,
                threshold: 0.0,
                source: settings.embedding_provider || 'transformers',
                model: getModelFromSettings(settings),
                hybrid: true,
                hybridOptions: { fusionMethod: 'rrf', prefetchLimit: topK * 4 },
                sparseQueryVector: _sparseVectorForWire(encodeSparseQuery(searchText)),
                filters: { [TENANTS_ANY_FILTER]: collectionIds },
            }),
            signal,
        });
        if (!response.ok) {
            const errorBody = await readErrorBody(response, '(no body)');
            if (_isDimensionMismatch(errorBody)) _warnDimensionMismatch(errorBody, actualCollectionId);
            throw new Error(`[Qdrant] Hybrid query of ${collectionIds.length} collections in ${actualCollectionId} failed: ${response.status} ${response.statusText} - ${errorBody.slice(0, 500)}`);
        }
        const data = await response.json();
        const mapped = (data.results ?? []).map(result => ({ hash: result.hash, score: result.score, metadata: result.metadata ?? {} }));
        const { rows, embeddingModelMismatches } = dropOtherModelRows(mapped, settings, data.embeddingModelMismatches);
        // The counter rides the returned array as a property: this method's shape is a
        // bare points array, and its callers iterate it as one.
        rows.embeddingModelMismatches = embeddingModelMismatches;
        return rows;
    }

    /**
     * Perform hybrid search using Qdrant's sparse + dense vector capabilities.
     *
     * Score contract: each result's `score` is the COSINE similarity (0-1) from a
     * parallel dense-only lookup, NOT the RRF fused score — RRF is rank-derived
     * (top hit ≈ 1/(rrfK+1) ≈ 0.016) and carries no similarity magnitude, which
     * would defeat every downstream threshold (score_threshold) tuned for 0-1
     * similarities. Result ORDER is still the RRF
     * fusion order; the raw fused score is kept as `fusionScore`.
     *
     * Throws on failure — it does NOT degrade to vector-only itself. Fallback for
     * the hybrid path is owned solely by src/features/vector-backend/hybrid-search.js::hybridSearch.
     * The one exception is a vector-dimension mismatch, which returns an empty
     * result because no other path could succeed either.
     *
     * @param {string} collectionId - Collection to query
     * @param {string} searchText - Query text
     * @param {number} topK - Number of results to return
     * @param {object} settings - VectFox settings
     * @param {object} hybridOptions - Hybrid search options
     * @param {number[]|null} [queryVector] - The query's embedding, when the caller
     *   already has it; otherwise this method embeds searchText itself
     * @param {{signal?: AbortSignal|null}} [request] - signal: cancels every request of the query
     * @returns {Promise<{hashes: number[], metadata: object[]}>}
     */
    async hybridQuery(collectionId, searchText, topK, settings, hybridOptions = {}, queryVector = null, { signal = null } = {}) {
        const {
            vectorWeight = 0.5,
            textWeight = 0.5,
            fusionMethod = 'rrf',
            rrfK = 60
        } = hybridOptions;

        // Native sparse vectors + Qdrant-server-side RRF. Single path for Qdrant.
        // (See InternalProject/Vectfox/plans/executed/qdrant-native-sparse-hybrid-rrf.md — winner of the A/B/C, others removed.)
        //
        // Tokenizer-mode lock: indexed sparse vectors carry the CJK tokenizer mode that was
        // active at upsert. A mode change between upsert and query silently breaks BM25
        // matching, so settleTokenizerMismatch reads the collection's sentinel and asks the
        // user to revert when they differ, one question for every search meeting it.
        const setup = await _hybridSparseQuerySetup(collectionId, searchText, settings, error => {
            // Throw rather than falling back here. Fallback for the whole hybrid
            // path is owned by src/features/vector-backend/hybrid-search.js — see the "single fallback
            // owner" note on the catch at the end of this method.
            log.warn('[Qdrant] sparse query setup failed:', error?.message);
            throw new Error(`[Qdrant] Sparse query setup failed for ${collectionId}: ${error?.message || error}`, { cause: error });
        });
        if (!setup) return { hashes: [], metadata: [] };
        const { target, actualCollectionId, sparseQueryVector } = setup;

        // One vector serves both requests below. Retrieval callers pass the vector
        // src/features/vector-backend/vector-api.js getQueryVector embedded once for the whole query;
        // embed here only for a caller that has none. Letting each request re-embed
        // server-side was the dominant cost of a retrieval (measured 2.9s-16s via
        // OpenRouter vs 18-23ms for the Qdrant query itself).
        const vector = queryVector ?? await this.embedQuery(searchText, settings, { signal });

        const prefetchLimit = topK * 4;

        // Cosine gate: RRF fused scores are rank-derived (top hit ≈ 1/(rrfK+1) =
        // 0.0164 at k=60) — they carry NO similarity magnitude, so thresholding
        // them is meaningless. Every consumer of this method (the chunk
        // pipeline's score_threshold) gates on a
        // 0-1 similarity, which is what Vectra returns and what these collections
        // measure natively (created with distance: 'Cosine'). So: a parallel
        // dense-only lookup fetches the real cosine per hash, and the returned
        // `score` is COSINE — RRF keeps deciding ordering and candidate
        // membership via the hybrid query itself. A sparse-leg hit that ranks
        // outside the dense lookup window has no cosine → scores 0 → gated: a
        // keyword match with no semantic similarity does not clear a similarity
        // threshold (deliberate).
        const cosineLookupPromise = this.queryCollection(collectionId, searchText, prefetchLimit, settings, vector, { signal, withPayload: ['hash'] })
            .catch(error => ({ __cosineLookupError: error }));

        const body = {
            backend: BACKEND_TYPE,
            collectionId: actualCollectionId,
            // queryVector makes the plugin skip its server-side embed; searchText
            // is still sent so a plugin old enough to ignore queryVector simply
            // embeds it itself and keeps working.
            queryVector: vector,
            searchText: searchText,
            topK: topK,
            threshold: 0.0,
            source: settings.embedding_provider || 'transformers',
            model: getModelFromSettings(settings),
            hybrid: true,
            hybridOptions: {
                vectorWeight,
                textWeight,
                fusionMethod,
                rrfK,
                eventbaseDebug: !!settings.eventbase_debug_qdrant_backend,
                prefetchLimit,
            },
            ...(hybridOptions.withPayload !== undefined ? { withPayload: hybridOptions.withPayload } : {}),
            sparseQueryVector,
            ...(await getPluginProviderParams(settings)),
        };

        // The tenant filter travels in the plugin's filters field, which its _buildHybridFilter reads.
        body.filters = target.filters;

        log.verbose(`[EventBase] Hybrid request: collection=${body.collectionId}, topK=${topK}, sparse=${sparseQueryVector.indices.length} tokens`);
        if (log.enabled('trace')) {
            const preview = String(searchText || '').replace(/\s+/g, ' ').slice(0, 280);
            try {
                const { tokenize } = await import('../keyword-search/index.js');
                const terms = [...new Set(tokenize(searchText, { dedupe: false }))];
                log.trace(`[EventBase] Hybrid request: terms=[${terms.join(', ')}], preview="${preview}"`);
            } catch (error) {
                log.warn('[EventBase] Hybrid request: its terms could not be listed for the trace log:', error);
                log.trace(`[EventBase] Hybrid request: preview="${preview}"`);
            }
        }

        const tNetStart = performance.now();

        // Single fallback owner: this method does not degrade to vector-only. hybridSearch in
        // src/features/vector-backend/hybrid-search.js catches whatever this throws and runs the
        // client-side fusion path: ONE vector query with BM25 re-ranking on top. A second fallback
        // here would cost an extra request per failing query and hand the caller an empty result
        // it could not tell from "no match".
        const response = await _postChunkRead('hybrid-query', body, { name: 'hybridQuery', startedAt: tNetStart, signal });

        if (response.ok) {
            const data = await response.json();
            const totalMs = (performance.now() - tNetStart).toFixed(1);
            log.verbose(`[Qdrant timing] total=${totalMs}ms, serverEmbed=${data.timings?.embedMs ?? 'n/a'}ms, qdrant=${data.timings?.queryMs ?? 'n/a'}ms, results=${data.results?.length || 0}`);
            // serverEmbed is normally null (we sent queryVector); non-null means an
            // old plugin ignored it and embedded anyway — still worth surfacing.
            warnIfEmbeddingSlow(data.timings?.embedMs, settings, 'hybrid-query');

            // Cosine gate join (see the comment at cosineLookupPromise). A lookup
            // failure throws — the single fallback owner in hybrid-search.js
            // degrades to client-side fusion, whose scores are already 0-1.
            const cosineLookup = await cosineLookupPromise;
            if (cosineLookup.__cosineLookupError) throw cosineLookup.__cosineLookupError;
            const cosineScoreByHash = new Map(cosineLookup.metadata.map(m => [m.hash, m.score]));

            // score is COSINE similarity (0-1) so every downstream threshold means
            // "how similar", same as Vectra. Array order stays the RRF fusion order;
            // the raw fused score is kept as fusionScore for debugging.
            return shapedQueryResultOf(data.results, settings, data.embeddingModelMismatches, r => ({
                score: cosineScoreByHash.get(r.hash) ?? 0,
                fusionScore: r.score,
                vectorScore: r.vectorScore,
                textScore: r.textScore,
                fusionMethod: r.fusionMethod || 'rrf',
                hybridSearch: true,
                nativeSparse: true,
            }));
        }

        const failure = await _queryFailureOf(response, tNetStart, actualCollectionId);
        if (!failure) return { hashes: [], metadata: [] };
        log.warn(`[Qdrant timing] hybridQuery FAILED after ${failure.failMs}ms (HTTP ${response.status}). Server said: ${failure.errorBody.slice(0, 500)}`);
        throw new Error(`[Qdrant] Hybrid query failed for ${collectionId}: ${response.status} ${response.statusText} - ${failure.errorBody.slice(0, 500)}`);
    }

    /**
     * Hybrid query + server-side EventBase re-rank in one call.
     *
     * Posts to `/api/plugins/similharity/chunks/hybrid-query-rerank`, which wraps
     * the dense + sparse + RRF hybrid in an outer Qdrant `formula` query that
     * computes the EventBase weighted score (cosine × $score + importance + persist
     * + recency decay) server-side, plus min-importance + dedup-depth filters.
     *
     * Returns the same envelope shape as `hybridQuery()` but `score` is the
     * post-formula re-ranked score. Anchor boost, pairwise dedup, and cross-
     * collection merge still run client-side in eventbase-retrieval.js.
     *
     * Falls back to `hybridQuery()` on any error (plugin returns 400 when Qdrant
     * version is < 1.13). Caller can also pre-check by issuing a hybrid query and
     * observing the response, but the route's own version check is authoritative.
     *
     * @param {string} collectionId
     * @param {string} searchText
     * @param {number} topK - Outer formula limit (typically finalTopK × 2 for dedup overfetch)
     * @param {object} settings - VectFox settings
     * @param {object} rerankParams - { weights, chatLength, halfLife, minImportance, visibleThreshold, applyContextDedupFilter }
     * @param {object} hybridOptions - { prefetchLimit }
     * @param {number[]|null} [queryVector] - The query's embedding, reused by this
     *   call and by both fallbacks; without it the plugin embeds searchText itself
     * @param {{signal?: AbortSignal|null}} [request] - signal: cancels every request of the query; once it fires, no
     *   fallback runs
     * @returns {Promise<{hashes:number[], metadata:object[]}>}
     */
    async hybridQueryWithRerank(collectionId, searchText, topK, settings, rerankParams, hybridOptions = {}, queryVector = null, { signal = null } = {}) {
        // Same sparse-query encoding path as hybridQuery() — including the
        // tokenizer-mode lock. If sparse setup fails, fall back to vector-only
        // (matches the legacy behavior).
        const setup = await _hybridSparseQuerySetup(collectionId, searchText, settings, error => {
            log.warn('[Qdrant] sparse query setup failed (rerank path):', error?.message);
            return this.queryCollection(collectionId, searchText, topK, settings, queryVector, { signal });
        });
        if (!setup) return { hashes: [], metadata: [] };
        if ('fallbackResult' in setup) return setup.fallbackResult;
        const { target, actualCollectionId, sparseQueryVector } = setup;

        const body = {
            backend: BACKEND_TYPE,
            collectionId: actualCollectionId,
            // Same contract as hybridQuery: queryVector skips the plugin's
            // server-side embed, searchText keeps an older plugin working.
            queryVector,
            searchText,
            topK,
            threshold: 0.0,
            source: settings.embedding_provider || 'transformers',
            model: getModelFromSettings(settings),
            hybrid: true,
            hybridOptions: {
                eventbaseDebug: !!settings.eventbase_debug_qdrant_backend,
                prefetchLimit: hybridOptions.prefetchLimit || topK * 4,
                ...(hybridOptions.rrfK !== undefined ? { rrfK: hybridOptions.rrfK } : {}),
            },
            ...(hybridOptions.withPayload !== undefined ? { withPayload: hybridOptions.withPayload } : {}),
            sparseQueryVector,
            rerankParams,
            ...(await getPluginProviderParams(settings)),
        };

        body.filters = target.filters;

        log.verbose(`[EventBase] Hybrid+rerank request: collection=${body.collectionId}, topK=${topK}, sparse=${sparseQueryVector.indices.length} tokens`);
        if (log.enabled('trace')) {
            const preview = String(searchText || '').replace(/\s+/g, ' ').slice(0, 280);
            log.trace(`[EventBase] Hybrid+rerank request: preview="${preview}"`);
        }

        // Only a vector-less request embeds server-side (see queryCollection).
        const embedHint = queryVector ? '' : ` ${_embedTimeoutHint(settings)}`;
        const tNetStart = performance.now();

        try {
            const response = await fetch('/api/plugins/similharity/chunks/hybrid-query-rerank', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify(body),
                signal,
            });

            if (response.ok) {
                const data = await response.json();
                const totalMs = (performance.now() - tNetStart).toFixed(1);
                log.verbose(`[Qdrant timing] hybrid+rerank total=${totalMs}ms, embed=${data.timings?.embedMs ?? 'n/a'}ms, qdrant=${data.timings?.queryMs ?? 'n/a'}ms, results=${data.results?.length || 0}`);
                warnIfEmbeddingSlow(data.timings?.embedMs, settings, 'hybrid-query-rerank');

                return shapedQueryResultOf(data.results, settings, data.embeddingModelMismatches, r => ({
                    score: r.score,                  // = formula score
                    formulaScore: r.formulaScore,
                    fusionMethod: r.fusionMethod || 'rrf',
                    hybridSearch: true,
                    nativeSparse: true,
                    rerankApplied: true,
                }));
            }

            const failure = await _queryFailureOf(response, tNetStart, actualCollectionId);
            if (!failure) return { hashes: [], metadata: [] };
            log.warn(`[Qdrant timing] hybrid+rerank FAILED after ${failure.failMs}ms (HTTP ${response.status}), falling back to hybridQuery.${embedHint} Server said: ${failure.errorBody.slice(0, 500)}`);
        } catch (error) {
            // A query its signal cancelled is over: no fallback request.
            if (signal?.aborted) throw error;
            const failMs = (performance.now() - tNetStart).toFixed(1);
            log.warn(`[Qdrant timing] hybrid+rerank FAILED after ${failMs}ms (exception): ${error.message}.${embedHint}`);
        }

        // Fallback: regular hybridQuery (no server-side rerank). The caller
        // (eventbase-retrieval) will then need to apply JS re-rank itself; the
        // result lacks `rerankApplied: true` so the caller can detect and branch.
        return this.hybridQuery(collectionId, searchText, topK, settings, hybridOptions, queryVector, { signal });
    }
}
