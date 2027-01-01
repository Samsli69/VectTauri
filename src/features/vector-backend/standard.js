/**
 * ============================================================================
 * STANDARD BACKEND (Vectra - ST Native)
 * ============================================================================
 * Stores vectors in SillyTavern's own Vectra index, through ST's /api/vector/* routes or the Similharity plugin.
 * This is the default backend — no setup required.
 *
 * ## Plugin dependency rule
 *
 * On Transformers, Ollama (manual or on a profile), OpenRouter and vLLM the Similharity plugin
 * (/api/plugins/similharity/*) is an OPTIONAL enhancement: every method that calls the plugin MUST check
 * `this.pluginAvailable` first and fall back to ST's own route when the plugin is absent, so the backend stays fully
 * functional without it. Plugin-enhanced features (metadata, chunk listing, chunk editing) degrade to reduced
 * functionality — never to a hard error.
 *
 * On a llama.cpp, KoboldCPP or Custom profile the plugin is REQUIRED: ST's own routes take no key ID and would send
 * the slot's active key. With the plugin absent, insert, query and multi-collection search stop before any request
 * (refuseSillyTavernEmbeddingRoute); with it, multi-collection search queries each collection through the plugin.
 *
 * See "The Similharity plugin" in Doc/technical/dev_helper.md for when the plugin is needed.
 *
 * !! DO NOT add any unconditional plugin calls here !!
 *
 * @author VectFox
 * ============================================================================
 */

import { getRequestHeaders } from '../../sillytavern/requests.js';
import { oai_settings } from '../../sillytavern/connection-settings.js';
import { VectorBackend } from './backend-interface.js';
import {
    embeddingProfileKind,
    embeddingProfileRequestFields,
    getModelFromSettings,
    canEmbedQueryTexts,
    refuseSillyTavernEmbeddingRoute,
    resolveProviderApiUrl,
    throwIfEmbeddingConfigError,
    warnIfEmbeddingSlow,
    fetchQueryEmbedding,
    fetchQueryEmbeddings,
} from '../embedding/index.js';
import { CallQueue } from '../../shared/call-queue.js';
import { INTERNAL_COLLECTION_IDS } from '../../shared/collection-ids.js';
import { checkPluginAvailable } from '../../shared/similharity-plugin.js';
import { log } from '../../sillytavern/log.js';
import { chunkPayload } from './stored-chunk.js';
import { indexOfListing } from './listing-index.js';
import { CLIENT_SIDE_SOURCES } from './builtin-embedding.js';
import { readErrorBody } from '../../shared/server-error-text.js';


const BACKEND_PREFIXES = ['standard', 'vectra', 'qdrant'];

/** A registry key ("backend:collectionId") as the bare collection ID Similharity expects; a bare ID as it is. */
function withoutBackendPrefix(collectionId) {
    const parts = collectionId.split(':');
    return parts.length >= 2 && BACKEND_PREFIXES.includes(parts[0]) ? parts.slice(1).join(':') : collectionId;
}

/**
 * Build provider-specific parameters for API requests: a URL-based provider's server URL, and on a llama.cpp,
 * KoboldCPP or Custom profile its key's ID.
 * @param {object} settings - VectFox settings
 * @param {boolean} isQuery - Whether this is a query operation
 * @returns {Promise<object>} Provider-specific parameters
 * @throws {Error} With `code: 'invalid_model_config'`, when embedding runs on a profile that cannot be used
 */
async function getProviderSpecificParams(settings, isQuery = false) {
    const params = {};
    const source = settings.embedding_provider;

    switch (source) {
        case 'cohere':
            params.input_type = isQuery ? 'search_query' : 'search_document';
            break;

        case 'ollama':
            params.apiUrl = resolveProviderApiUrl(settings, 'ollama');
            params.keep = !!settings.ollama_keep;
            break;

        case 'vllm':
            params.apiUrl = resolveProviderApiUrl(settings, 'vllm');
            // No apiKey passed: ST's vLLM embedding handler
            // (src/vectors/vllm-vectors.js) reads SECRET_KEYS.VLLM server-side
            // via setAdditionalHeadersByType — anything set on params.apiKey is
            // ignored. VectFox's vLLM key inputs write that slot (and
            // SECRET_KEYS.CUSTOM for the chat side).
            break;

        case 'palm':
            params.api = 'makersuite';
            break;

        case 'vertexai':
            params.api = 'vertexai';
            params.vertexai_auth_mode = oai_settings.vertexai_auth_mode;
            params.vertexai_region = oai_settings.vertexai_region;
            params.vertexai_express_project_id = oai_settings.vertexai_express_project_id;
            break;

        default:
            break;
    }

    return { ...params, ...(await embeddingProfileRequestFields(settings)) };
}

/**
 * The saved-hashes status contract, shared by the plugin and native list routes: a 404 means the
 * collection is absent, so the caller lists it as empty; every other non-OK status — a 5xx included —
 * throws instead. An empty list reads as "collection gone", and discovery prunes on absence, so a
 * transient outage must never read as deletion: throwing is what keeps a live collection's registry
 * entry, metadata and locks through it. [] is reserved for a collection the backend answered about.
 * Callers invoke this only on a non-OK response.
 * @param {Response} response - A non-OK saved-hashes list response
 * @returns {Promise<boolean>} true when the collection is absent (404)
 * @throws {Error} With `status` set, on any non-OK status other than 404
 */
async function absentSavedHashesList(response) {
    if (response.status === 404) return true;
    const errorBody = await readErrorBody(response, 'No response body');
    throw Object.assign(
        new Error(`Failed to get saved hashes: ${response.status} ${response.statusText} - ${errorBody}`),
        { status: response.status },
    );
}

/**
 * The hash list for a collection the backend answered "no such collection" (404): an empty list,
 * marked `collectionAbsent` so a probe can tell this PROVEN absence from an ambiguous empty answer
 * (a real but empty collection, or a malformed 200 — both also list as []). The mark is
 * non-enumerable: equality, spreading the elements and serializing the list all keep seeing a
 * plain []. Same contract in qdrant.js's getSavedHashes.
 * @returns {number[]} An empty list carrying the proven-absence mark
 */
function absentHashList() {
    const hashes = [];
    Object.defineProperty(hashes, 'collectionAbsent', { value: true });
    return hashes;
}

// What a llama.cpp, KoboldCPP or Custom profile's user does when the Standard backend would send it to SillyTavern's
// own routes: the backend decided at startup that no plugin was there, and only a reload looks again.
const RELOAD_FOR_PLUGIN = 'The Standard backend started without finding Similharity, so reload the page to let it find the plugin.';

// ----------------------------------------------------------------------------
// One insert at a time per collection
// ----------------------------------------------------------------------------
// A Vectra collection is one JSON index file. An insert loads it, embeds, then
// writes the whole file back, so 2 inserts at once into 1 collection can lose
// one's items or corrupt the file (truncated-JSON 500s, `Unexpected
// non-whitespace character after JSON at position X`). Similharity runs a
// collection's writes one at a time itself (3.4.17 and later); SillyTavern's own
// /api/vector/insert does not.
//
// So every insert waits for the one before it in its collection (_queuedInsert):
// a run's batches, a hedge copy and callers writing at once alike. Different
// collections still run in parallel, as the queue is keyed by collectionId.
// Callers of insertVectorItems never see it.
/** Each collection's inserts, one at a time. @type {Map<string, CallQueue>} */
const _vectraWriteQueues = new Map();

export class StandardBackend extends VectorBackend {
    constructor() {
        super();
        this.pluginAvailable = false;
    }

    async initialize(_settings) {
        // Detect the plugin through the session-cached probe, so a no-plugin install
        // sends one /health request in total (at most one 404 in the browser console),
        // not one per backend or screen.
        log.verbose('VectFox DEBUG: Checking plugin availability...');
        try {
            this.pluginAvailable = await checkPluginAvailable();
            log.verbose('VectFox DEBUG: Plugin available:', this.pluginAvailable);

            if (this.pluginAvailable) {
                await fetch('/api/plugins/similharity/backend/init/vectra', {
                    method: 'POST',
                    headers: getRequestHeaders(),
                });
                log.verbose('VectFox: Standard backend initialized (plugin available)');
            } else {
                log.verbose('VectFox: Standard backend initialized (native ST API only - health check failed)');
            }
        } catch (e) {
            log.warn('VectFox: Standard backend initialized (native ST API only - error:', e.message, ')');
            this.pluginAvailable = false;
        }
        
    }

    async healthCheck() {
        // Native ST API is always available if ST is running
        try {
            // Quick test: try to list a non-existent collection (should return empty array or error)
            const response = await fetch('/api/vector/list', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify({
                    collectionId: INTERNAL_COLLECTION_IDS[0],
                    source: 'transformers'
                }),
            });
            // 200 = works (empty collection), 500 = syntax error (no collection), both are "working"
            return response.status === 200 || response.status === 500;
        } catch (error) {
            log.error('[Standard] Health check failed:', error);
            return false;
        }
    }

    /**
     * Get saved hashes for a collection
     * Uses native ST API
     *
     * Status contract (Task 14): a 404 means the collection is absent and returns [].
     * A 5xx (or a network failure, which rejects the fetch) THROWS instead of returning []:
     * an empty list reads as "collection gone", and callers that prune on absence (discovery's
     * probeCollection) would unregister a live collection and purge its metadata/locks on a
     * transient backend outage. [] is reserved for a collection the backend answered about.
     * @param {string} collectionId
     * @param {object} settings - VectFox settings
     * @param {{signal?: AbortSignal|null}} [request] - signal: cancels the request
     * @throws {Error} With `status` set, on any non-OK status other than 404
     */
    async getSavedHashes(collectionId, settings, { signal = null } = {}) {
        const bareCollectionId = withoutBackendPrefix(collectionId);
        if (this.pluginAvailable) {
            const response = await fetch('/api/plugins/similharity/chunks/list', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify({
                    backend: 'vectra',
                    collectionId: bareCollectionId,
                    source: settings.embedding_provider || 'transformers',
                    model: getModelFromSettings(settings),
                    offset: 0,
                    limit: 0,
                    includeVectors: false,
                }),
                signal,
            });

            if (response.ok) {
                const data = await response.json();
                const items = Array.isArray(data?.items) ? data.items : (Array.isArray(data?.results) ? data.results : []);
                return items.map(item => item?.hash).filter(h => h !== undefined && h !== null);
            }
            // 404 = the plugin answered "no such collection": absent, and marked as proven absent.
            if (await absentSavedHashesList(response)) {
                return absentHashList();
            }
        }

        const providerParams = await getProviderSpecificParams(settings, false);
        const model = getModelFromSettings(settings);

        const response = await fetch('/api/vector/list', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                collectionId: bareCollectionId,
                source: settings.embedding_provider || 'transformers',
                model: model,
                ...providerParams,
            }),
            signal,
        });

        if (!response.ok) {
            // 404 = absent, marked as proven (a proxy/shim may answer it; ST's own route creates
            // an empty index and answers 200 [] for a missing collection — that 200 [] stays
            // unmarked: it also lists a real, empty collection).
            if (await absentSavedHashesList(response)) {
                return absentHashList();
            }
        }

        const data = await response.json();
        // Native API returns array of hashes directly
        return Array.isArray(data) ? data : [];
    }

    /**
     * Inserts vector items, through the plugin when it is there (it keeps their metadata), else
     * through SillyTavern's own route. Each call is its own POST, queued behind the one before it in
     * its collection (`_queuedInsert`), so a collection takes one insert at a time, and inserts into
     * different collections run in parallel. Abort is checked again when a call's turn comes.
     */
    async insertVectorItems(collectionId, items, settings, abortSignal = null) {
        if (items.length === 0) return;
        return this._queuedInsert(collectionId, items, settings, abortSignal);
    }

    /**
     * Per-collection queue (src/shared/call-queue.js): one insert runs at a time in a collection, and inserts into
     * different collections run in parallel.
     *
     * A call behind another starts one task after that call ends, so that call's caller has acted
     * on its answer first. When callWithHedge's attempt won there, its race has ended, and a copy of
     * the same insert still waiting here leaves the queue on its aborted signal and is never sent. Sent, it would
     * write again after the caller moved on, and on SillyTavern's own route bring back a point the
     * caller deleted meanwhile (GitHub issue #25). The user's Stop ends a wait the same way.
     */
    _queuedInsert(collectionId, items, settings, abortSignal) {
        let inserts = _vectraWriteQueues.get(collectionId);
        if (!inserts) {
            inserts = new CallQueue({ callsAtOnce: 1, shouldWaitATaskBetweenCalls: true });
            _vectraWriteQueues.set(collectionId, inserts);
        }
        return inserts.run(() => this._insertVectorItemsImpl(collectionId, items, settings, abortSignal), { signal: abortSignal });
    }

    /**
     * Internal — does the actual HTTP POST + response handling. Always called
     * via `_queuedInsert` so per-collection serialization holds.
     */
    async _insertVectorItemsImpl(collectionId, items, settings, abortSignal = null) {
        if (items.length === 0) return;

        const providerParams = await getProviderSpecificParams(settings, false);
        const model = getModelFromSettings(settings);

        // Log chunk statistics for debugging OOM issues
        const textLengths = items.map(item => (item.text || '').length);
        const maxLen = Math.max(...textLengths);
        const avgLen = Math.round(textLengths.reduce((a, b) => a + b, 0) / textLengths.length);
        const longestChunkIndex = textLengths.indexOf(maxLen);

        // Count how many chunks have keywords
        const chunksWithKeywords = items.filter(item => chunkPayload(item).keywords.length > 0).length;

        log.verbose(`VectFox: Embedding ${items.length} chunks (avg: ${avgLen} chars, max: ${maxLen} chars at index ${longestChunkIndex}) - ${chunksWithKeywords} chunks have keywords`);

        // Debug: Log first chunk's keywords if any
        if (chunksWithKeywords > 0) {
            const firstChunkWithKeywords = items.find(item => chunkPayload(item).keywords.length > 0);
            log.trace(`VectFox DEBUG: First chunk keywords:`, chunkPayload(firstChunkWithKeywords).keywords);
        }

        // Warn if chunks are unusually large (potential OOM risk)
        if (maxLen > 2000) {
            log.warn(`VectFox: Large chunk detected (${maxLen} chars). If you see OOM errors, try reducing chunk size.`);
            log.warn(`VectFox: Problematic chunk preview: "${(items[longestChunkIndex]?.text || '').substring(0, 100)}..."`);
        }

        try {
            // Try plugin API first (supports metadata) - fallback to native API if unavailable
            log.verbose('VectFox DEBUG: this.pluginAvailable =', this.pluginAvailable);
            let usePluginApi = this.pluginAvailable;
            if (!usePluginApi) refuseSillyTavernEmbeddingRoute(settings.embedding_provider, RELOAD_FOR_PLUGIN);
            let endpoint = usePluginApi ? '/api/plugins/similharity/chunks/insert' : '/api/vector/insert';

            log.verbose(`VectFox DEBUG: Using ${usePluginApi ? 'PLUGIN' : 'NATIVE'} API for insertion (${endpoint})`);
            
            // Warn if keywords will be lost
            if (!usePluginApi && chunksWithKeywords > 0) {
                log.warn(`⚠️ VectFox: ${chunksWithKeywords} chunks have keywords, but SillyTavern's native vector route cannot store them!`);
                log.warn('⚠️ VectFox: The built-in Similharity transport saves keyword metadata; the native ST route cannot store it.');
            }

            const payload = usePluginApi ? {
                backend: 'vectra',
                collectionId: collectionId,
                items: items.map(item => {
                    // Stamp the poinçon of the model that made this item's vector (Lot A
                    // W2): an item carrying both its vector and its poinçon (a fork/import
                    // copy) keeps them; an item without a vector is embedded by the plugin
                    // from this request's source/model, and one with a vector but no
                    // poinçon was embedded upstream under those same settings — both take
                    // the request's pair. The built-in shim applies the same rule, so the
                    // poinçon survives whichever transport stores the chunk.
                    const payload = chunkPayload(item);
                    const carried = Array.isArray(item.vector) && item.vector.length > 0
                        && typeof payload.embeddingModel === 'string' && payload.embeddingModel;
                    const stampSource = settings.embedding_provider || 'transformers';
                    const metadata = carried
                        ? { ...payload, embeddingSource: payload.embeddingSource || stampSource }
                        : {
                            ...payload,
                            ...(stampSource ? { embeddingSource: stampSource } : {}),
                            ...(model ? { embeddingModel: model } : {}),
                        };
                    const mappedItem = {
                        hash: item.hash,
                        text: item.text || '',
                        index: item.index ?? 0,
                        vector: item.vector,
                        metadata,
                    };
                    // Debug: Log first item's metadata
                    if (item === items[0] && item.keywords?.length > 0) {
                        log.trace(`VectFox DEBUG: First item metadata being sent:`, mappedItem.metadata);
                    }
                    return mappedItem;
                }),
                source: settings.embedding_provider || 'transformers',
                model: model,
                ...providerParams,
            } : {
                collectionId: collectionId,
                items: items.map(item => ({
                    hash: item.hash,
                    text: item.text || '',
                    index: item.index ?? 0,
                })),
                source: settings.embedding_provider || 'transformers',
                model: model,
                // Embeddings the items already carry, so the server embeds none of them again
                embeddings: items[0]?.vector ? Object.fromEntries(items.map(i => [
                    i.text || '',
                    i.vector
                ])) : undefined,
                ...providerParams,
            };

            // DEBUG: capture body size and per-field breakdown so we can pin
            // down where a runaway-large insert body is coming from.
            const bodyJson = JSON.stringify(payload);
            const sizeKB = (bodyJson.length / 1024).toFixed(1);
            const sizeMB = (bodyJson.length / (1024 * 1024)).toFixed(2);
            const firstItem = payload.items?.[0];
            const fieldSizes = firstItem
                ? Object.fromEntries(
                    Object.entries(firstItem).map(([k, v]) => [
                        k,
                        JSON.stringify(v ?? null).length,
                    ])
                )
                : {};
            const metadataFieldSizes = firstItem?.metadata
                ? Object.fromEntries(
                    Object.entries(firstItem.metadata).map(([k, v]) => [
                        k,
                        JSON.stringify(v ?? null).length,
                    ])
                )
                : {};
            log.verbose(
                `VectFox DEBUG: insert body = ${sizeKB} KB (${sizeMB} MB), ` +
                `source="${payload.source}", model="${payload.model}", ` +
                `backend="${payload.backend}", ` +
                `items=${payload.items?.length || 0}, ` +
                `first item field sizes:`, fieldSizes,
                `metadata field sizes:`, metadataFieldSizes
            );
            if (bodyJson.length > 500 * 1024) {
                // The fact stays at warn; the body itself is content, so the dump goes to gated trace.
                log.warn(`VectFox DEBUG: ⚠️ insert body exceeds 500 KB (${sizeKB} KB)`);
                log.trace(`VectFox DEBUG: insert body first 1000 chars: ${bodyJson.slice(0, 1000)}`);
            }

            const response = await fetch(endpoint, {
                method: 'POST',
                headers: getRequestHeaders(),
                signal: abortSignal
                    ? AbortSignal.any([abortSignal, AbortSignal.timeout(120000)])
                    : AbortSignal.timeout(120000),
                body: bodyJson,
            });

            if (!response.ok) {
                const errorBody = await readErrorBody(response, 'No response body');
                // The plugin embeds server-side, so a retired/unknown embedding model
                // surfaces here in the forwarded body — often wrapped as 500, hence
                // enforceStatusGate:false. Surface it instead of silently failing ingestion.
                throwIfEmbeddingConfigError(settings, { status: response.status, responseText: errorBody });
                throw new Error(`Failed to insert vectors: ${response.status} - ${errorBody} (sent body size: ${sizeKB} KB)`);
            }

            log.verbose(`VectFox Standard: Inserted ${items.length} vectors into ${collectionId}`);
        } catch (error) {
            // Enhanced error logging for OOM debugging
            const isOOM = error.message?.includes('OrtRun') || error.message?.includes('error code = 6');
            if (isOOM) {
                log.error(`VectFox: ONNX OOM Error while embedding. Diagnostics:`);
                log.error(`  - Provider: ${settings.embedding_provider}`);
                log.error(`  - Model: ${model || '(default)'}`);
                log.error(`  - Batch size: ${items.length} chunks`);
                log.error(`  - Largest chunk: ${maxLen} chars (index ${longestChunkIndex})`);
                log.error(`  - Average chunk: ${avgLen} chars`);
                log.error(`  - Tip: Try reducing chunk size in settings, or use a smaller embedding model`);
            }
            throw error;
        }
    }

    /**
     * Delete vector items from a collection
     * Uses native ST API
     */
    async deleteVectorItems(collectionId, hashes, settings) {
        const model = getModelFromSettings(settings);
        const source = settings.embedding_provider || 'transformers';

        // Strip backend prefix from registry keys (same as queryCollection)
        const bareCollectionId = withoutBackendPrefix(collectionId);

        // Storage path is vectors/{source}/{collectionId}/{model}/. Both the plugin
        // and ST's native /api/vector/delete honor `model` when it's in the body —
        // mirror the insertVectorItems/getSavedHashes payload shape so delete lands
        // in the same partition the insert wrote to (e2e TEST 009 covers the
        // native path).
        if (this.pluginAvailable) {
            // The host keeps a user-run server's vectors under its URL. A client-side source's are in our own store.
            const providerParams = CLIENT_SIDE_SOURCES.includes(source) ? {} : await getProviderSpecificParams(settings, false);
            const response = await fetch('/api/plugins/similharity/chunks/delete', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify({
                    backend: 'vectra',
                    collectionId: bareCollectionId,
                    hashes,
                    source,
                    model,
                    ...providerParams,
                }),
            });

            if (!response.ok) {
                const errorBody = await readErrorBody(response, 'No response body');
                throw new Error(`Failed to delete vectors (plugin): ${response.status} ${response.statusText} - ${errorBody}`);
            }
            return;
        }

        // Fallback: native ST API
        const providerParams = await getProviderSpecificParams(settings, false);
        const response = await fetch('/api/vector/delete', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                collectionId: bareCollectionId,
                hashes: hashes,
                source,
                model,
                ...providerParams,
            }),
        });

        if (!response.ok) {
            const errorBody = await readErrorBody(response, 'No response body');
            throw new Error(`Failed to delete vectors: ${response.status} ${response.statusText} - ${errorBody}`);
        }
    }

    /**
     * Embed a query text once so every request of the query can reuse the vector
     * (see src/features/vector-backend/vector-api.js getQueryVector). Only the
     * client-side sources (Custom, Electron Hub) keep their vectors in the fork's
     * own store; for every other source the host owns them and embeds the query
     * itself, so this returns null and no WebView embedding call is spent.
     * @param {string} searchText
     * @param {object} settings - VectFox settings
     * @param {{signal?: AbortSignal|null}} [request] - signal: cancels the request
     * @returns {Promise<number[]|null>}
     */
    async embedQuery(searchText, settings, { signal = null } = {}) {
        if (!this.pluginAvailable) return null;
        if (!CLIENT_SIDE_SOURCES.includes(settings.embedding_provider)) return null;
        return fetchQueryEmbedding(searchText, settings, await getProviderSpecificParams(settings, true), { signal });
    }

    /**
     * Embed several query texts in one request (fetchQueryEmbeddings), for a caller that needs the vectors themselves:
     * Quote similar wording's comparison by meaning. The batch route returns the vectors, so the sources it can embed
     * are accepted (canEmbedQueryTexts: the client-side sources, and in TauriTavern every WebView-supported source)
     * while a source only the host embeds in its own query request (Transformers) still returns null, as without the
     * transport, so a caller skips the comparison instead of sending a request the host answers without vectors.
     * @param {string[]} searchTexts
     * @param {object} settings - VectFox settings
     * @param {{signal?: AbortSignal|null}} [request] - signal: cancels the request
     * @returns {Promise<number[][]|null>} One vector for each text, in their order
     */
    async embedQueries(searchTexts, settings, { signal = null } = {}) {
        if (!this.pluginAvailable) return null;
        // Standard is the backend here whichever one the active setting names: its own batch route decides.
        if (!canEmbedQueryTexts({ ...settings, vector_backend: 'standard' })) return null;
        return fetchQueryEmbeddings(searchTexts, settings, await getProviderSpecificParams(settings, true), { signal });
    }

    /**
     * Query a collection for similar vectors — through the Similharity plugin when
     * it is available, otherwise ST's native /api/vector/query.
     * @param {string} collectionId
     * @param {string} searchText
     * @param {number} topK
     * @param {object} settings - VectFox settings
     * @param {number[]|null} [queryVector] - The query's embedding; without it the text is embedded server-side
     * @param {{signal?: AbortSignal|null, threshold?: number}} [request] - signal: cancels the request; threshold:
     *   the similarity floor the caller applies inside the query (EventBase's own, never a setting the migration
     *   removed)
     * @returns {Promise<{hashes: number[], metadata: object[], scoresSynthetic?: true}>} scoresSynthetic marks
     *   rank-derived scores the transport derived from the host's order because it answered no similarity: they keep
     *   that order and are not cosines (Doc/technical/hybrid-backend-comparison.md, "Standard, with and without
     *   Similharity")
     */
    async queryCollection(collectionId, searchText, topK, settings, queryVector = null, { signal = null, threshold = 0 } = {}) {
        const model = getModelFromSettings(settings);
        const source = settings.embedding_provider || 'transformers';

        // Registry keys arrive as "backend:collectionId". Strip the backend prefix
        // to get the bare ID the Similharity plugin expects.
        const bareCollectionId = withoutBackendPrefix(collectionId);

        // When the Similharity plugin is available, data was inserted via the plugin's
        // path: vectors/{source}/{collectionId}/{model}/
        // The native ST /api/vector/query does NOT include the model subfolder, so it
        // looks at the wrong path and always returns 0 results.
        // Route queries through the plugin so they use the same storage path.
        if (this.pluginAvailable) {
            const pluginBody = {
                backend: 'vectra',
                collectionId: bareCollectionId,
                topK,
                threshold,
                source,
                model,
                // Pass provider params (apiUrl for url-based sources like vllm/
                // ollama/llamacpp) so the plugin embeds the searchText against the
                // user's configured endpoint instead of falling back to localhost.
                // Without this the plugin defaulted to http://localhost:8000, which
                // hit SillyTavern itself and failed CSRF (GitHub issue #7). Matches
                // the insert path and the qdrant backend's query body.
                ...(await getProviderSpecificParams(settings, true)),
            };
            // The built-in transport embeds the keyword text on every query, so
            // send it even when a vector is passed. The vector is only meaningful
            // for the sources whose vectors the fork keeps itself; the host embeds
            // the query for every other source, once.
            pluginBody.searchText = searchText;
            if (queryVector && CLIENT_SIDE_SOURCES.includes(source)) {
                pluginBody.queryVector = queryVector;
            }

            log.verbose(`[VectFox] queryCollection via plugin: collectionId=${bareCollectionId}, source=${source}, model=${model}, topK=${topK}, threshold=${threshold}, hasQueryVector=${!!pluginBody.queryVector}`);

            const response = await fetch('/api/plugins/similharity/chunks/query', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify(pluginBody),
                signal,
            });

            log.verbose(`[VectFox] plugin query response: status=${response.status} ok=${response.ok}`);

            if (!response.ok) {
                const errorBody = await readErrorBody(response, 'No response body');
                log.error(`[VectFox] plugin query failed: ${errorBody}`);
                throwIfEmbeddingConfigError(settings, { status: response.status, responseText: errorBody });
                throw new Error(`Failed to query collection (plugin): ${response.status} ${response.statusText} - ${errorBody}`);
            }

            const data = await response.json();
            const scoresSynthetic = data.scoresSynthetic === true;
            log.verbose(`[VectFox] plugin query result: count=${data.count}, results.length=${data.results?.length}, embed=${data.timings?.embedMs ?? 'n/a'}ms, query=${data.timings?.queryMs ?? 'n/a'}ms, error=${data.error || 'none'}${scoresSynthetic ? ', scoresSynthetic=true (rank-derived scores, order kept)' : ''}`);
            warnIfEmbeddingSlow(data.timings?.embedMs, settings, 'query');

            // Plugin returns { success, results: [{ hash, score, text, metadata }], scoresSynthetic? }. When the host
            // gave no similarity, the built-in transport derived rank scores (1 - i/N × 0.5) from its order and flagged
            // them: they stay the vectorScore so that order is kept, and the flag rides the result for any caller that
            // must not read them as a cosine.
            const results = data.results || [];
            return {
                hashes: results.map(r => r.hash),
                metadata: results.map(r => ({
                    ...r.metadata,
                    hash: r.hash,
                    text: r.text ?? r.metadata?.text,
                    score: r.score || 0,
                })),
                ...(scoresSynthetic ? { scoresSynthetic: true } : {}),
            };
        }

        // Fallback: native ST API (used when plugin is not available)
        // Note: does NOT include model subfolder — only works for collections
        // vectorized via the native API.
        refuseSillyTavernEmbeddingRoute(source, RELOAD_FOR_PLUGIN);
        const providerParams = await getProviderSpecificParams(settings, true);
        const requestBody = {
            collectionId: bareCollectionId,
            searchText,
            topK,
            threshold,
            source,
            model,
            ...providerParams,
        };

        if (queryVector) {
            requestBody.embeddings = { [searchText]: queryVector };
        }

        const response = await fetch('/api/vector/query', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify(requestBody),
            signal,
        });

        if (!response.ok) {
            const errorBody = await readErrorBody(response, 'No response body');
            throwIfEmbeddingConfigError(settings, { status: response.status, responseText: errorBody });
            throw new Error(`Failed to query collection: ${response.status} ${response.statusText} - ${errorBody}`);
        }

        const data = await response.json();

        // Native API returns { hashes: [], metadata: [] }
        return {
            hashes: data.hashes || [],
            metadata: (data.metadata || []).map((m, idx) => ({
                hash: data.hashes?.[idx],
                text: m.text,
                score: m.score || 0,
                ...m,
            })),
        };
    }

    /**
     * Query multiple collections through SillyTavern's own /api/vector/query-multi, which works with or without the
     * plugin. A llama.cpp, KoboldCPP or Custom profile instead embeds the text once through the plugin and queries
     * each collection there, since SillyTavern's route takes no key ID.
     */
    async queryMultipleCollections(collectionIds, searchText, topK, threshold, settings, queryVector = null, { signal = null } = {}) {
        if (this.pluginAvailable || embeddingProfileKind(settings.embedding_provider)?.sendsKeyId) {
            return this._queryEachCollectionThroughPlugin(collectionIds, searchText, topK, threshold, settings, queryVector, { signal });
        }
        const providerParams = await getProviderSpecificParams(settings, true);
        const model = getModelFromSettings(settings);

        const requestBody = {
            collectionIds: collectionIds,
            searchText: searchText,
            topK: topK,
            threshold: threshold,
            source: settings.embedding_provider || 'transformers',
            model: model,
            ...providerParams,
        };

        if (queryVector) {
            requestBody.embeddings = { [searchText]: queryVector };
        }

        const response = await fetch('/api/vector/query-multi', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify(requestBody),
            signal,
        });

        if (!response.ok) {
            // Fallback: query each collection individually
            log.warn('VectFox: query-multi failed, falling back to individual queries');
            const results = {};
            const errors = [];
            for (const collectionId of collectionIds) {
                try {
                    results[collectionId] = await this.queryCollection(collectionId, searchText, topK, settings, queryVector, { signal, threshold });
                } catch (e) {
                    if (signal?.aborted) throw e;
                    log.error(`VectFox: Query failed for collection ${collectionId}:`, e.message);
                    errors.push(`${collectionId}: ${e.message}`);
                    results[collectionId] = { hashes: [], metadata: [], error: e.message };
                }
            }
            if (errors.length > 0) {
                log.error(`VectFox: ${errors.length} collection(s) failed to query:`, errors);
            }
            return results;
        }

        return await response.json();
    }

    /**
     * Query several collections one by one through the plugin, on one query vector, for a provider SillyTavern's own
     * routes cannot carry. A failure to embed the text, a rejected key included, stops the whole search; a collection
     * that fails to answer keeps its error, as query-multi's fallback does.
     */
    async _queryEachCollectionThroughPlugin(collectionIds, searchText, topK, threshold, settings, queryVector, { signal = null } = {}) {
        if (!this.pluginAvailable) refuseSillyTavernEmbeddingRoute(settings.embedding_provider, RELOAD_FOR_PLUGIN);
        if (!collectionIds || collectionIds.length === 0) return {};
        const vector = queryVector ?? await this.embedQuery(searchText, settings, { signal });
        const results = {};
        await Promise.all(collectionIds.map(async (collectionId) => {
            try {
                results[collectionId] = await this.queryCollection(collectionId, searchText, topK, settings, vector, { signal, threshold });
            } catch (error) {
                if (signal?.aborted) throw error;
                log.error(`VectFox: Query failed for collection ${collectionId}:`, error);
                results[collectionId] = { hashes: [], metadata: [], error: error.message };
            }
        }));
        return results;
    }

    /**
     * Purge (delete) a collection
     * Uses native ST API
     */
    /**
     * ╔══════════════════════════════════════════════════════════════════╗
     * ║  TEST-ONLY helper — do NOT call from production code paths       ║
     * ╚══════════════════════════════════════════════════════════════════╝
     *
     * Aggressively remove a collection's entire on-disk folder under
     * `/data/{handle}/vectors/{source}/{collectionId}/`.
     *
     * Why this exists separately from purgeVectorIndex:
     *   - The Similharity plugin's purge handler at index.js calls
     *     `store.deleteIndex()` which only removes the index files inside
     *     `{collectionId}/{model}/`. The parent `{collectionId}/` folder
     *     remains empty on disk after a normal purge.
     *   - Production doesn't care (queries skip empty folders), but the
     *     Playwright suite leaves 30+ orphan folders per session that ST's
     *     plugin scan then rediscovers as zero-chunk collections, polluting
     *     the registry and slowing down subsequent runs.
     *   - Tests need a way to leave NO trace. Production must NOT change
     *     behavior (the only-models-subdir purge is the agreed contract).
     *
     * What this helper does:
     *   1. Runs the normal plugin purge to drop the model subdir.
     *   2. Calls ST's native /api/vector/purge as a finisher. Depending on
     *      ST version this may or may not drop the parent folder — we call
     *      it best-effort and don't fail the helper if it 404s.
     *
     * Only `tests/Eventbase-test.spec.js` should call this. Marked with a
     * leading underscore + explicit `forTestCleanup` suffix so the intent is
     * unambiguous in any code review.
     *
     * @param {string} collectionId - bare collection ID (no `backend:` prefix)
     * @param {object} settings - VectFox settings (source + model)
     * @returns {Promise<{pluginOk: boolean, nativeOk: boolean}>}
     */
    async _purgeCollectionFolderForTestCleanup(collectionId, settings) {
        const result = { pluginOk: false, nativeOk: false };

        // Step 1: standard plugin-side purge (removes the model subdir).
        try {
            await this.purgeVectorIndex(collectionId, settings);
            result.pluginOk = true;
        } catch (e) {
            log.warn(`[test cleanup] plugin purgeVectorIndex failed for ${collectionId}: ${e.message}`);
        }

        // Step 2: ST native /api/vector/purge as a finisher. Best-effort —
        // some ST versions drop the parent folder, some don't. Either way
        // it's the highest leverage we have without adding a new plugin
        // endpoint or filesystem permissions.
        try {
            const response = await fetch('/api/vector/purge', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify({ collectionId }),
            });
            result.nativeOk = response.ok;
            if (!response.ok) {
                const body = await readErrorBody(response);
                log.warn(`[test cleanup] native /api/vector/purge ${response.status} for ${collectionId}: ${body.slice(0, 120)}`);
            }
        } catch (e) {
            log.warn(`[test cleanup] native purge fetch failed for ${collectionId}: ${e.message}`);
        }

        return result;
    }

    async purgeVectorIndex(collectionId, settings) {
        const bareCollectionId = withoutBackendPrefix(collectionId);
        // Prefer the Similharity plugin's purge endpoint when available: it purges
        // one `{source}/{collectionId}/{model}/` index at a time. When the DB Browser passes
        // `_discoveredSources` (from the plugin's collection discovery), purge
        // every {source, model} index found on disk. One collection ID can sit in
        // several source folders (one per embedding provider it was written with);
        // any index left behind brings the collection back on the next discovery
        // scan. Without discovery data, target the current provider and model.
        if (this.pluginAvailable) {
            const discoveredSources = Array.isArray(settings._discoveredSources) ? settings._discoveredSources : [];
            const targets = discoveredSources.length > 0
                // A source whose model discovery could not name (Transformers has none) still has its one index.
                ? discoveredSources.flatMap(({ source, models }) =>
                    (models?.length ? models : [null]).map(m => ({ source, model: m?.path ?? '' })))
                : [{ source: settings.embedding_provider || 'transformers', model: getModelFromSettings(settings) }];

            const errors = [];
            for (const { source, model } of targets) {
                try {
                    const response = await fetch('/api/plugins/similharity/chunks/purge', {
                        method: 'POST',
                        headers: getRequestHeaders(),
                        body: JSON.stringify({
                            backend: 'vectra',
                            collectionId: bareCollectionId,
                            source,
                            model,
                        }),
                    });
                    if (!response.ok) {
                        const errBody = await readErrorBody(response, 'No response body');
                        errors.push(`source="${source}" model="${model}": ${response.status} ${errBody}`);
                    }
                } catch (e) {
                    errors.push(`source="${source}" model="${model}": ${e.message}`);
                }
            }
            // An index left behind brings the collection back on the next scan, so a purge that missed one failed.
            if (errors.length > 0) {
                const scope = errors.length < targets.length ? `${errors.length} of ${targets.length} indexes left: ` : '';
                throw new Error(`Failed to purge collection via plugin: ${scope}${errors.join('; ')}`);
            }
            return;
        }

        // Fallback (no plugin): ST's native purge endpoint, which deletes the
        // collection's folder under every source SillyTavern lists, model folders included.
        const response = await fetch('/api/vector/purge', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                collectionId: bareCollectionId,
            }),
        });

        if (!response.ok) {
            const errorBody = await readErrorBody(response, 'No response body');
            throw new Error(`Failed to purge collection: ${response.status} ${response.statusText} - ${errorBody}`);
        }
    }

    async purgeFileVectorIndex(collectionId, settings) {
        return this.purgeVectorIndex(collectionId, settings);
    }

    /**
     * Purge all vector indexes
     * Uses native ST API
     */
    async purgeAllVectorIndexes(_settings) {
        const endpoint = this.pluginAvailable ? '/api/plugins/similharity/purge-all' : '/api/vector/purge-all';
        const response = await fetch(endpoint, {
            method: 'POST',
            headers: getRequestHeaders(),
            ...(this.pluginAvailable ? { body: JSON.stringify({ backend: 'vectra' }) } : {}),
        });

        if (!response.ok) {
            const errorBody = await readErrorBody(response, 'No response body');
            throw new Error(`Failed to purge all: ${response.status} ${response.statusText} - ${errorBody}`);
        }
    }

    // ========================================================================
    // EXTENDED API METHODS (plugin-only, graceful fallback)
    // ========================================================================

    /**
     * List chunks with pagination (plugin-only feature)
     * Falls back to basic hash list if plugin unavailable, unless the listing was cancelled
     * @param {string} collectionId
     * @param {object} settings - VectFox settings
     * @param {{offset?: number, limit?: number, includeVectors?: boolean, signal?: AbortSignal|null, source?: string,
     *   model?: string}} [options] - signal: cancels the request; source and model: the index of a collection embedded
     *   with another model than the one set now, which the plugin reads in place of the settings' (source given)
     */
    async listChunks(collectionId, settings, options = {}) {
        const signal = options.signal ?? null;
        const bareCollectionId = withoutBackendPrefix(collectionId);
        if (this.pluginAvailable) {
            try {
                const requestBody = {
                    backend: 'vectra',
                    collectionId: bareCollectionId,
                    ...indexOfListing(settings, options),
                    offset: options.offset || 0,
                    limit: options.limit ?? 100,
                    includeVectors: options.includeVectors || false,
                };
                if (options.filter) requestBody.filter = options.filter;
                if (Array.isArray(options.hashes)) requestBody.hashes = options.hashes;

                const response = await fetch('/api/plugins/similharity/chunks/list', {
                    method: 'POST',
                    headers: getRequestHeaders(),
                    body: JSON.stringify(requestBody),
                    signal,
                });

                if (response.ok) {
                    return await response.json();
                }
                // Split the !ok path: 4xx is misconfiguration (wrong route,
                // bad params, plugin version skew) — fail loud so the DB
                // Browser shows a real error instead of silently rendering
                // empty rows for collections that actually have data. 5xx
                // is treated as a transient plugin outage — warn and fall
                // back to native list (hashes only) so the UI stays usable.
                const errBody = await readErrorBody(response, '<no body>');
                if (response.status >= 400 && response.status < 500) {
                    // Log BEFORE throwing so the failure leaves a console trace
                    // even if the throw is caught silently upstream. This branch
                    // hasn't been triggered in regression testing yet — keep the
                    // log loud so a real 4xx in the wild is unmissable.
                    log.error(`VectFox: Plugin listChunks ${response.status} ${response.statusText} for ${collectionId} — failing loud (misconfiguration / version skew suspected). Body: ${errBody.slice(0, 500)}`);
                    throw new Error(`Plugin listChunks ${response.status} ${response.statusText} for ${collectionId}: ${errBody.slice(0, 200)}`);
                }
                log.warn(`VectFox: Plugin listChunks returned ${response.status} ${response.statusText} — falling back to native (hashes only). Body: ${errBody.slice(0, 200)}`);
            } catch (e) {
                // Re-throw the 4xx error we raised above, and a listing its signal
                // cancelled; only swallow real network/transport failures (fetch
                // reject, timeout, etc.) which match the "transient outage"
                // graceful-degrade case.
                if (e?.message?.startsWith('Plugin listChunks 4') || signal?.aborted) throw e;
                log.warn('VectFox: Plugin listChunks threw, using native fallback:', e.message);
            }
        }

        // Fallback: use native list (hashes only). A failed listing degrades to an empty
        // page (warned) rather than failing the browser — display only, nothing prunes on
        // this. A cancelled listing still propagates.
        let hashes;
        try {
            hashes = await this.getSavedHashes(collectionId, settings, { signal });
        } catch (e) {
            if (signal?.aborted) throw e;
            log.warn(`VectFox: listChunks fallback could not list ${collectionId} (${e.message}) — showing an empty list.`);
            hashes = [];
        }
        if (Array.isArray(options.hashes)) {
            const want = new Set(options.hashes.map(String));
            hashes = hashes.filter(h => want.has(String(h)));
        }
        return {
            items: hashes.map(hash => ({ hash, text: '', metadata: {} })),
            total: hashes.length,
        };
    }

    /**
     * Get a single chunk by hash (plugin-only feature)
     * Returns null if plugin unavailable
     */
    async getChunk(collectionId, hash, settings) {
        if (!this.pluginAvailable) return null;
        const bareCollectionId = withoutBackendPrefix(collectionId);

        try {
            const response = await fetch(`/api/plugins/similharity/chunks/${encodeURIComponent(hash)}?` + new URLSearchParams({
                backend: 'vectra',
                collectionId: bareCollectionId,
                source: settings.embedding_provider || 'transformers',
                model: getModelFromSettings(settings),
            }), {
                headers: getRequestHeaders(),
            });

            if (response.ok) {
                const data = await response.json();
                return data.chunk;
            }
        } catch (e) {
            log.warn('VectFox: Plugin getChunk failed:', e);
        }

        return null;
    }

    /**
     * Update chunk metadata (plugin-only feature)
     */
    async updateChunkMetadata(collectionId, hash, metadata, settings) {
        if (!this.pluginAvailable) {
            throw new Error('Chunk metadata editing requires the Similharity plugin');
        }
        const bareCollectionId = withoutBackendPrefix(collectionId);

        const response = await fetch(`/api/plugins/similharity/chunks/${encodeURIComponent(hash)}/metadata`, {
            method: 'PATCH',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                backend: 'vectra',
                collectionId: bareCollectionId,
                metadata: metadata,
                source: settings.embedding_provider || 'transformers',
                model: getModelFromSettings(settings),
            }),
        });

        if (!response.ok) {
            const errorBody = await readErrorBody(response, 'No response body');
            throw new Error(`Failed to update chunk metadata: ${response.status} ${response.statusText} - ${errorBody}`);
        }

        return await response.json();
    }

    /**
     * Update chunk text and re-embed (plugin-only feature)
     */
    async updateChunkText(collectionId, hash, text, settings, options = {}) {
        if (!this.pluginAvailable) {
            throw new Error('Chunk text editing requires the Similharity plugin');
        }
        const bareCollectionId = withoutBackendPrefix(collectionId);

        const providerParams = await getProviderSpecificParams(settings, false);
        const body = {
            backend: 'vectra',
            collectionId: bareCollectionId,
            text,
            source: settings.embedding_provider || 'transformers',
            model: getModelFromSettings(settings),
            ...providerParams,
        };
        if (Array.isArray(options.vector)) {
            body.vector = options.vector;
        }

        const response = await fetch(`/api/plugins/similharity/chunks/${encodeURIComponent(hash)}/text`, {
            method: 'PATCH',
            headers: getRequestHeaders(),
            body: JSON.stringify(body),
        });

        if (!response.ok) {
            const errorBody = await readErrorBody(response, 'No response body');
            throw new Error(`Failed to update chunk text: ${response.status} ${response.statusText} - ${errorBody}`);
        }

        return await response.json();
    }

    /**
     * Get collection statistics (plugin-only feature)
     * Falls back to basic count if plugin unavailable
     */
    async getStats(collectionId, settings) {
        const bareCollectionId = withoutBackendPrefix(collectionId);
        if (this.pluginAvailable) {
            try {
                const response = await fetch('/api/plugins/similharity/chunks/stats', {
                    method: 'POST',
                    headers: getRequestHeaders(),
                    body: JSON.stringify({
                        backend: 'vectra',
                        collectionId: bareCollectionId,
                        source: settings.embedding_provider || 'transformers',
                        model: getModelFromSettings(settings),
                    }),
                });

                if (response.ok) {
                    const data = await response.json();
                    return data.stats;
                }
            } catch (e) {
                log.warn('VectFox: Plugin getStats failed, using native fallback:', e);
            }
        }

        // Fallback: just return count from hash list. An unreachable backend reports 0
        // (warned) instead of failing the caller — a count is display data, nothing prunes on it.
        let hashes = [];
        try {
            hashes = await this.getSavedHashes(collectionId, settings);
        } catch (e) {
            log.warn(`VectFox: getStats fallback could not count ${collectionId} (${e.message}) — reporting 0 chunks.`);
        }
        return {
            count: hashes.length,
            source: 'native',
        };
    }

}
