/**
 * VectTauri - Built-in Similharity Shim
 *
 * Implements the subset of the Similharity plugin's HTTP contract that
 * VectTauri actually consumes (see plan §3), running entirely inside the
 * WebView. Vector data goes through SillyTavern's native /api/vector/* endpoints
 * (in TauriTavern these are answered by the Rust backend: redb storage +
 * on-device candle embeddings). Rich chunk metadata (importance, keywords,
 * conditions, ...) lives in the built-in store, keyed by collection + hash.
 *
 * The public surface is builtinFetch(path, init): a drop-in replacement for
 * the `fetch(getPluginUrl(path), init)` calls that every consumer already uses.
 * It returns a synthetic Response-like object so consumers need zero changes.
 */

import { getRequestHeaders } from '../../sillytavern/requests.js';
import { log } from '../../sillytavern/log.js';
import { extension_settings } from '../../sillytavern/settings.js';
import { getOverfetchAmount } from '../keyword-search/index.js';
import { readResponseBody, redactKeyMaterial } from '../../shared/server-error-text.js';
import { scanBuiltinQdrantCollections, handleBuiltinQdrant } from './builtin-qdrant.js';
import { askDecisionsInWebView } from './builtin-decisions.js';
import { formatError } from './builtin-safety.js';
import { createCollectionWriteOrder, itemsStillToWrite } from './builtin-write-order.js';
import {
    CLIENT_SIDE_SOURCES,
    canEmbedInWebView,
    embedSingleInWebView,
    embedTextsInWebView,
    resolveItemsWithVectors,
} from './builtin-embedding.js';
import {
    storeSetJson,
    storeGetJson,
    storeDeleteJson,
    storeListKeys,
    storeDropNamespace,
    globalSetJson,
    globalGetJson,
    globalDeleteJson,
    globalListKeys,
    getBuiltinStoreEpoch,
    STORE_SLICE_SIZE,
    parallelInSlices,
} from './builtin-store.js';

// HTTP contract level implemented by this shim, not the Node plugin's package version.
export const BUILTIN_PLUGIN_VERSION = '4.0.0';

const CHUNK_NS_PREFIX = 'chunkmeta::';
const REGISTRY_NS = '__vecttauri_registry';

// Callers (Database Browser, export, delete) may hand the shim a collectionId in
// registry-key form ("builtin:vf_eventbase_...", "vectra:vf_..."). The shim's
// chunk namespaces and its own registry are ALWAYS keyed by the BARE collection ID
// (the exact form insert used). Strip any leading backend label so list/query/
// delete/purge/stats read the same namespace insert wrote — otherwise the prefixed
// ID looks in a namespace that has no data and every route reports 0 chunks.
const BACKEND_PREFIX_RE = /^(standard|vectra|qdrant|builtin):/i;
const writeOrder = createCollectionWriteOrder();

function bareCollectionId(collectionId) {
    return String(collectionId ?? '').replace(BACKEND_PREFIX_RE, '');
}

function vectraWriteKey(collectionId) {
    return JSON.stringify(['vectra', bareCollectionId(collectionId)]);
}

// ---------------------------------------------------------------------------
// Response helper — mimics the subset of `fetch` Response consumers rely on:
// ok / status / statusText / json() / text()
// ---------------------------------------------------------------------------

function shimResponse(status, body) {
    const text = body === undefined ? '' : JSON.stringify(body);
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: status === 200 ? 'OK' : 'Error',
        json: async () => JSON.parse(text),
        text: async () => text,
    };
}

function ok(body) {
    return shimResponse(200, body ?? { success: true });
}

function fail(status, message) {
    return shimResponse(status, { success: false, error: message });
}

// ---------------------------------------------------------------------------
// Metadata store helpers
// ---------------------------------------------------------------------------

function chunkNamespace(collectionId) {
    return CHUNK_NS_PREFIX + bareCollectionId(collectionId);
}

// Per-collection in-memory record cache so repeated list/query/stats calls
// do not re-read every chunkmeta::* key from extension_settings/localStorage.
// shortcut: the bound counts collections, not bytes; upgrade to byte accounting if heap reports trace it.
const _collectionCache = new Map(); // bareCollectionId -> Map<string, object>

/** How many collections the record cache may hold: the setting clamped to 1..16, default 4 (an emptied field too). */
function maxCachedCollections() {
    const setting = extension_settings?.vecttauri?.builtin_collection_cache_max;
    // Number(null) and Number('') are 0, which would clamp to 1: an emptied field means the default, not the floor.
    const raw = setting === null || (typeof setting === 'string' && setting.trim() === '') ? NaN : Number(setting);
    if (!Number.isFinite(raw)) return 4;
    return Math.min(16, Math.max(1, Math.floor(raw)));
}

const _collectionMutationGen = new Map(); // bareCollectionId -> number
// Counts every whole-cache invalidation (purge-all). A read that started
// before one must not be cached, and resetting the per-collection counters
// instead would let a counter return to the value the read began with.
let _purgeAllGen = 0;
let _collectionCacheEpoch = -1;

function syncCacheEpoch() {
    const epoch = getBuiltinStoreEpoch();
    if (_collectionCacheEpoch !== epoch) {
        _collectionCache.clear();
        _collectionMutationGen.clear();
        _hashAliases.clear();
        _collectionCacheEpoch = epoch;
    }
}

function bumpCollectionMutationGen(collectionId) {
    const id = bareCollectionId(collectionId);
    _collectionMutationGen.set(id, (_collectionMutationGen.get(id) || 0) + 1);
}

async function loadCollectionRecordMap(collectionId) {
    syncCacheEpoch();
    const id = bareCollectionId(collectionId);
    const cached = _collectionCache.get(id);
    if (cached) {
        // Touch: Map order is LRU order, so re-inserting marks it most-recently used.
        _collectionCache.delete(id);
        _collectionCache.set(id, cached);
        return cached;
    }

    const genAtStart = _collectionMutationGen.get(id) || 0;
    const purgeAllGenAtStart = _purgeAllGen;
    const ns = chunkNamespace(id);
    const keys = await storeListKeys(ns);
    const sorted = keys.slice().sort();
    const records = await parallelInSlices(sorted, STORE_SLICE_SIZE, hash => storeGetJson(ns, hash));
    const map = new Map();
    for (let i = 0; i < sorted.length; i++) {
        if (records[i]) {
            map.set(String(sorted[i]), records[i]);
        }
    }
    syncCacheEpoch();
    if ((_collectionMutationGen.get(id) || 0) === genAtStart
        && _purgeAllGen === purgeAllGenAtStart
        && _collectionCacheEpoch === getBuiltinStoreEpoch()) {
        _collectionCache.set(id, map);
        // Bound the cache: evict least-recently used collections. The generation
        // counters in _collectionMutationGen are never evicted — correctness needs them.
        const max = maxCachedCollections();
        while (_collectionCache.size > max) {
            _collectionCache.delete(_collectionCache.keys().next().value);
        }
    }
    return map;
}

function cacheUpsertRecord(collectionId, hash, rec) {
    syncCacheEpoch();
    const id = bareCollectionId(collectionId);
    bumpCollectionMutationGen(id);
    const map = _collectionCache.get(id);
    if (map) {
        map.set(String(hash), rec);
    }
}

function cacheDeleteRecords(collectionId, hashes) {
    syncCacheEpoch();
    const id = bareCollectionId(collectionId);
    bumpCollectionMutationGen(id);
    const map = _collectionCache.get(id);
    if (map) {
        for (const hash of hashes) {
            map.delete(String(hash));
        }
    }
}

function invalidateCollectionCache(collectionId = null) {
    syncCacheEpoch();
    if (collectionId) {
        const id = bareCollectionId(collectionId);
        bumpCollectionMutationGen(id);
        _collectionCache.delete(id);
    } else {
        // Keep the per-collection counters: clearing them would reset them to
        // the value a pending read began with, and it would cache what it read.
        _purgeAllGen += 1;
        _collectionCache.clear();
    }
}

function readFilterField(rec, key) {
    if (!rec || typeof key !== 'string') return undefined;
    const meta = rec.metadata;
    if (meta && typeof meta === 'object' && key in meta) {
        return meta[key];
    }
    if (key in rec) {
        return rec[key];
    }
    const cleanKey = key.startsWith('metadata.') ? key.slice('metadata.'.length) : key;
    if (cleanKey.includes('.')) {
        let cur = meta;
        for (const part of cleanKey.split('.')) {
            if (!cur || typeof cur !== 'object') { cur = undefined; break; }
            cur = cur[part];
        }
        if (cur !== undefined) return cur;
    }
    return undefined;
}

function matchesFilterClause(rec, clause) {
    if (!clause || typeof clause !== 'object' || !clause.key) return true;
    const val = readFilterField(rec, clause.key);

    if (clause.match && typeof clause.match === 'object') {
        if ('value' in clause.match) {
            const matched = Array.isArray(val) ? val.includes(clause.match.value) : val === clause.match.value;
            if (!matched) return false;
        }
        if (Array.isArray(clause.match.any)) {
            const any = clause.match.any;
            const matched = Array.isArray(val) ? val.some(v => any.includes(v)) : any.includes(val);
            if (!matched) return false;
        }
    }

    if (clause.range && typeof clause.range === 'object') {
        if (val === null || val === undefined || val === '') return false;
        const num = typeof val === 'number' ? val : Number(val);
        if (Number.isNaN(num)) return false;
        const { gte, gt, lte, lt } = clause.range;
        if (gte != null && !(num >= gte)) return false;
        if (gt != null && !(num > gt)) return false;
        if (lte != null && !(num <= lte)) return false;
        if (lt != null && !(num < lt)) return false;
    }

    return true;
}

function matchesChunkFilter(rec, filter) {
    if (!filter || typeof filter !== 'object') return true;
    if (Array.isArray(filter.must) && !filter.must.every(c => matchesFilterClause(rec, c))) return false;
    if (Array.isArray(filter.must_not) && filter.must_not.some(c => matchesFilterClause(rec, c))) return false;
    if (Array.isArray(filter.should) && filter.should.length > 0 && !filter.should.some(c => matchesFilterClause(rec, c))) return false;
    return true;
}

/**
 * Reads the collection registry entry (model info, counts, timestamps).
 * The registry is GLOBAL (visible from every chat), so it always lives in
 * extension_settings via the global* store functions — TT's store.* is
 * per-chat and would hide collections created in other chats.
 */
async function getRegistryEntry(collectionId) {
    return (await globalGetJson(REGISTRY_NS, bareCollectionId(collectionId))) ?? null;
}

async function setRegistryEntry(collectionId, entry) {
    await globalSetJson(REGISTRY_NS, bareCollectionId(collectionId), entry);
}

/**
 * Every (source, model) pair the registry has attested for a collection, oldest first.
 * `entry.models` is the additive set (Lot A W2): an insert adds the models its records
 * were stamped with and never removes one, so a mixed collection lists them all.
 * A legacy entry written before the set existed seeds from its single model/source —
 * the only pair it ever attested.
 */
function registryModelPairs(entry) {
    const pairs = [];
    const seen = new Set();
    const add = (source, model) => {
        if (typeof model !== 'string' || !model) return;
        const key = `${source || ''}\u001f${model}`;
        if (seen.has(key)) return;
        seen.add(key);
        pairs.push({ source: typeof source === 'string' ? source : '', model });
    };
    if (Array.isArray(entry?.models)) {
        for (const known of entry.models) {
            add(known?.source, known?.model ?? known?.name ?? known?.path);
        }
    }
    if (pairs.length === 0) add(entry?.source, entry?.model);
    return pairs;
}

async function updateRegistryOnInsert(collectionId, model, source, seenModels = []) {
    const entry = (await getRegistryEntry(collectionId)) ?? {
        id: collectionId,
        createdAt: Date.now(),
    };
    entry.lastUsed = Date.now();
    const pairs = registryModelPairs(entry);
    const known = new Set(pairs.map(pair => `${pair.source}\u001f${pair.model}`));
    const add = (pairSource, pairModel) => {
        if (typeof pairModel !== 'string' || !pairModel) return;
        const key = `${pairSource || ''}\u001f${pairModel}`;
        if (known.has(key)) return;
        known.add(key);
        pairs.push({ source: typeof pairSource === 'string' ? pairSource : '', model: pairModel });
    };
    for (const seen of seenModels) add(seen?.source, seen?.model);
    // No per-record pair (the host embedded the batch from the request body): the body
    // pair is the one model this insert attests.
    if (seenModels.length === 0) add(source, model);
    if (pairs.length > 0) entry.models = pairs;
    // entry.model/source keep their legacy singular meaning for existing consumers
    // (stats, collection-metadata, /collections): the FIRST attested pair, set once —
    // overwriting it at every insert is what made the registry fallback blame the
    // last model for every record in a mixed collection (Lot A W2).
    if (!entry.model && pairs[0]) {
        entry.model = pairs[0].model;
        if (pairs[0].source) entry.source = pairs[0].source;
    }
    if (!entry.source) entry.source = source || pairs[0]?.source || 'transformers';
    await setRegistryEntry(collectionId, entry);
}

// ---------------------------------------------------------------------------
// Native /api/vector/* bridge (works in both ST and TauriTavern)
// ---------------------------------------------------------------------------

/**
 * Provider fields that the native /api/vector/* routes understand. The plugin
 * contract spreads extra fields (backend, source, model, provider URLs); only
 * these are meaningful to the TT backend — forward them verbatim so URL-based
 * sources (vllm/ollama/llamacpp/koboldcpp) satisfy its "apiUrl is required"
 * validation.
 */
const NATIVE_PROVIDER_FIELDS = [
    'source', 'model', 'apiUrl', 'keep', 'extrasUrl', 'extrasKey', 'api',
    'vertexai_auth_mode', 'vertexai_region', 'vertexai_express_project_id',
    'workers_ai_account_id', 'siliconflow_endpoint', 'embeddings', 'is_query',
];

function nativeBody(body) {
    const out = {};
    for (const field of NATIVE_PROVIDER_FIELDS) {
        if (body?.[field] !== undefined) out[field] = body[field];
    }
    return out;
}

async function nativeVector(endpoint, body, signal = null) {
    let response;
    try {
        response = await fetch(`/api/vector/${endpoint}`, {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify(body ?? {}),
            signal,
        });
    } catch (error) {
        if (signal?.aborted) throw error;
        throw new Error(`/api/vector/${endpoint} failed: ${formatError(error)}`);
    }
    const raw = await readResponseBody(response);
    if (!response.ok) {
        const errBody = redactKeyMaterial(raw).slice(0, 200) || '(no body)';
        throw new Error(`/api/vector/${endpoint} failed: ${response.status} ${errBody}`);
    }
    // TT answers SUCCESSFUL insert/delete/purge with an EMPTY body
    // (Response(null) via empty_response()). Blindly calling .json() there
    // throws SyntaxError ("Unexpected end of input" on older Android WebViews),
    // which this shim then reported as a 500 — turning successful writes into
    // "insert failed after 3 retries" mid-vectorization.
    if (!raw.trim()) return {};
    try {
        return JSON.parse(raw);
    } catch (e) {
        log.warn(`[builtin] /api/vector/${endpoint} returned a non-JSON 200 body (${e.message}); treating as empty`);
        return {};
    }
}

/**
 * Delete hashes from the host's vectors, in the place the request's source, model and server URL name. A client-side
 * source has none there: its vectors are only in the built-in store, and the host refuses a source it does not know.
 * Nor has KoboldCPP with no model: the host refuses that for an insert and a deletion alike.
 */
async function deleteNativeVectors(collectionId, hashes, body) {
    if (CLIENT_SIDE_SOURCES.includes(body?.source)) return;
    if (body?.source === 'koboldcpp' && !String(body.model ?? '').trim()) return;
    await nativeVector('delete', { ...nativeBody(body), source: body?.source || 'transformers', collectionId, hashes });
}

// ---------------------------------------------------------------------------
// Endpoint implementations
// ---------------------------------------------------------------------------

/**
 * POST /chunks/insert
 * Body: { backend, collectionId, items: [{hash, text, index, vector, metadata}] }
 * Vectors go to the native API; rich metadata goes to the built-in store.
 */
async function handleInsert(body, { signal = null } = {}) {
    const { items, source, model } = body ?? {};
    const collectionId = bareCollectionId(body?.collectionId);
    if (!collectionId || !Array.isArray(items)) {
        return fail(400, 'chunks/insert: collectionId and items[] are required');
    }

    const writeKey = vectraWriteKey(collectionId);
    const registered = writeOrder.startInsert(writeKey, items.map(it => ({ hash: it.hash })));
    try {
        await writeOrder.queueWrite(writeKey, async () => {
            const itemsToWrite = itemsStillToWrite(items, registered);
            if (itemsToWrite.length === 0) return;

            // Client-side sources: a native insert would fail (see CLIENT_SIDE_SOURCES) —
            // the vector persisted below is the only copy, and handleQuery scores it
            // client-side with cosine. The fork therefore owns those vectors and must
            // embed every item that arrives without one. KoboldCPP is the same when an
            // insert arrives without vectors: the host refuses to embed it server-side and
            // takes only vectors it is handed, so the WebView embeds and the store scores them.
            const carriesVectors = itemsToWrite.every(it => Array.isArray(it.vector) && it.vector.length > 0);
            const skipNativeInsert = CLIENT_SIDE_SOURCES.includes(source)
                || (source === 'koboldcpp' && !carriesVectors);
            const itemsWithVectors = skipNativeInsert
                ? await resolveItemsWithVectors(itemsToWrite, body, { signal })
                : itemsToWrite;

            if (!skipNativeInsert) {
                // An import or a fork carries the vectors it was exported with: the host's embeddings map takes them,
                // as VectTauri's own import route did, so it need not embed each text again. Only when every item has
                // one, since the map is all the host would read.
                await nativeVector('insert', {
                    ...nativeBody(body),
                    collectionId,
                    items: itemsToWrite.map(it => ({ hash: it.hash, text: it.text || '', index: it.index ?? 0 })),
                    ...(carriesVectors ? { embeddings: Object.fromEntries(itemsToWrite.map(it => [it.text || '', it.vector])) } : {}),
                });
            } else {
                log.verbose(`[builtin] insert: ${itemsWithVectors.length} item(s) embedded in the WebView for ${collectionId} — native insert skipped (source=${source})`);
            }

            // Rich metadata: keep the vector here too, so builtin query can score
            // even when the native query path lacks the same model subfolder.
            // Each record is stamped with the model that made ITS vector (Lot A W2):
            // an item that arrives carrying its vector and its poinçon (a fork/import
            // copy) keeps that poinçon — filling only a half the caller left absent —
            // while an item whose vector this insert made (resolved in the WebView, or
            // embedded by the host from the request body) takes the body's source/model.
            // Without a per-record poinçon the registry fallback blamed one model for
            // every record, so a mixed collection scored cross-model or not at all.
            const carriedVectorHashes = new Set(
                itemsToWrite
                    .filter(item => Array.isArray(item.vector) && item.vector.length > 0)
                    .map(item => String(item.hash)),
            );
            const ns = chunkNamespace(collectionId);
            syncCacheEpoch();
            // One write per hash: a repeated hash keeps its LAST item, so parallel
            // slices can never race two writes for the same key.
            const deduped = [...new Map(itemsWithVectors.map(it => [String(it.hash), it])).values()];
            const written = await parallelInSlices(deduped, STORE_SLICE_SIZE, async it => {
                const cached = _collectionCache.get(bareCollectionId(collectionId))?.get(String(it.hash));
                const existing = (cached ?? await storeGetJson(ns, it.hash)) ?? {};
                const nextText = it.text || '';
                const vector = Array.isArray(it.vector)
                    ? it.vector
                    : (existing.text === nextText ? existing.vector : undefined);
                const metadata = { ...(existing.metadata ?? {}), ...(it.metadata ?? {}) };
                if (carriedVectorHashes.has(String(it.hash))) {
                    if (!metadata.embeddingModel && model) metadata.embeddingModel = model;
                    if (!metadata.embeddingSource && source) metadata.embeddingSource = source;
                } else {
                    if (model) metadata.embeddingModel = model;
                    if (source) metadata.embeddingSource = source;
                }
                const record = {
                    ...existing,
                    hash: it.hash,
                    text: nextText,
                    index: it.index ?? 0,
                    vector,
                    metadata,
                };
                await storeSetJson(ns, it.hash, record);
                cacheUpsertRecord(collectionId, it.hash, record);
                return typeof metadata.embeddingModel === 'string' && metadata.embeddingModel
                    ? { source: metadata.embeddingSource || '', model: metadata.embeddingModel }
                    : null;
            });
            const seenModels = written.filter(Boolean);

            await updateRegistryOnInsert(collectionId, model, source, seenModels);
        });
        return ok({ success: true, inserted: items.length });
    } catch (e) {
        log.error(`[builtin] insert failed for ${collectionId}: ${e.message}`);
        return fail(500, e.message);
    } finally {
        registered.finish();
    }
}

/**
 * POST /chunks/list
 * Body: { backend, collectionId, source, model, offset, limit, includeVectors }
 * Consumers accept {items|chunks|results: [...]}.
 */
async function handleList(body) {
    // Plugin parity: limit 0 / absent means "everything"; the response carries
    // offset/limit/hasMore so a paginating caller can tell when it is done.
    const { includeVectors = false } = body ?? {};
    const offset = Math.max(0, Number(body?.offset) || 0);
    const limit = Math.max(0, Number(body?.limit) || 0);
    const filter = body?.filter && typeof body.filter === 'object' ? body.filter : null;
    const requestedHashes = Array.isArray(body?.hashes) ? body.hashes : null;
    const collectionId = bareCollectionId(body?.collectionId);
    if (!collectionId) return fail(400, 'chunks/list: collectionId is required');

    try {
        syncCacheEpoch();
        const ns = chunkNamespace(collectionId);
        let records = [];

        if (requestedHashes !== null) {
            const seen = new Set();
            const keys = [];
            for (const rawHash of requestedHashes) {
                const key = String(rawHash);
                if (seen.has(key)) continue;
                seen.add(key);
                keys.push(key);
            }
            const cachedMap = _collectionCache.get(collectionId);
            const fetched = cachedMap
                ? keys.map(key => cachedMap.get(key))
                : await parallelInSlices(keys, STORE_SLICE_SIZE, key => storeGetJson(ns, key));
            for (let i = 0; i < keys.length; i++) {
                if (fetched[i]) records.push([keys[i], fetched[i]]);
            }
        } else {
            const recMap = await loadCollectionRecordMap(collectionId);
            const sortedKeys = Array.from(recMap.keys()).sort();
            records = sortedKeys.map(key => [key, recMap.get(key)]);
        }

        const matched = filter
            ? records.filter(([, rec]) => matchesChunkFilter(rec, filter))
            : records;
        const page = limit > 0 ? matched.slice(offset, offset + limit) : matched.slice(offset);

        const items = page.map(([hash, rec]) => ({
            hash: rec.hash ?? hash,
            text: rec.text ?? '',
            index: rec.index ?? 0,
            vector: includeVectors ? (rec.vector ?? null) : undefined,
            metadata: rec.metadata ?? {},
        }));

        return ok({
            success: true,
            total: matched.length,
            offset,
            limit,
            hasMore: limit > 0 && offset + limit < matched.length,
            items,
        });
    } catch (e) {
        return fail(500, e.message);
    }
}

// The embedding model that made a record's vector, as one composite (source, model) key —
// LoreBase's embeddingModelKey (lorebase-vectors-core.js). A record's own metadata
// (embeddingSource/embeddingModel, stamped at insert since Lot A W2) wins. The registry is
// only the fallback for records with no poinçon of their own (legacy, predating the stamp),
// and only when it attests ONE model: with several attested, attributing any one of them
// to an unstamped record would drop or score it for the wrong reason, so it has no key.
// No key means the record stays scorable, as collections predating the field must
// (design §6 n°4). A query naming no model likewise filters nothing.
const MODEL_KEY_SEPARATOR = '\u001f';

function recordModelKey(rec, registry) {
    const metadata = rec?.metadata && typeof rec.metadata === 'object' ? rec.metadata : {};
    if (typeof metadata.embeddingModel === 'string' && metadata.embeddingModel) {
        return `${metadata.embeddingSource || ''}${MODEL_KEY_SEPARATOR}${metadata.embeddingModel}`;
    }
    const pairs = registryModelPairs(registry);
    if (pairs.length === 1) {
        return `${pairs[0].source || ''}${MODEL_KEY_SEPARATOR}${pairs[0].model}`;
    }
    return null;
}

/**
 * Cosine similarity for dense vectors (client-side scoring for builtin mode).
 */
function cosine(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) return 0;
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }
    if (na === 0 || nb === 0) return 0;
    return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/**
 * POST /chunks/query
 * Body: { backend, collectionId, topK, threshold, source, model, queryVector?, searchText? }
 * Returns { success, scoresSynthetic, results: [{hash, score, text, metadata}], timings: {embedMs, queryMs} }.
 * scoresSynthetic is true when the host's native query returned no score for at least one hit: that hit's score is then
 * rank-derived (1 - i/N × 0.5) to keep the host's order, not a cosine similarity. Standard passes the flag on.
 */
async function handleQuery(body, { signal = null } = {}) {
    const { topK = 10, threshold = 0, queryVector, searchText } = body ?? {};
    const collectionId = bareCollectionId(body?.collectionId);
    if (!collectionId) return fail(400, 'chunks/query: collectionId is required');

    try {
        const recMap = await loadCollectionRecordMap(collectionId);
        const records = Array.from(recMap.values());

        let denseVector = Array.isArray(queryVector) && queryVector.length > 0 ? queryVector : null;
        let embedMs = null;
        if (!denseVector && searchText && CLIENT_SIDE_SOURCES.includes(body?.source)) {
            const tEmbed = performance.now();
            denseVector = await embedSingleInWebView(searchText, { ...body, signal });
            embedMs = performance.now() - tEmbed;
        }

        // Collections can hold both records with stored `.vector` (client-side
        // embedded or imported) and vectorless records owned by the native host
        // store. Score any stored vectors locally with cosine, and supplement
        // vectorless records via nativeVector('query') when searchText is present.
        const vectorRecords = records.filter(rec => Array.isArray(rec.vector) && rec.vector.length > 0);
        const vectorlessRecords = records.filter(rec => !Array.isArray(rec.vector) || rec.vector.length === 0);
        const hasStoredVectors = vectorRecords.length > 0;
        const hasVectorless = vectorlessRecords.length > 0;

        const tQuery = performance.now();
        let results = [];
        // True when at least one hit got a rank-derived score instead of a real cosine.
        let usedSyntheticScores = false;

        if (!denseVector && !searchText) {
            return fail(400, 'chunks/query: queryVector or searchText is required');
        }
        if (denseVector && !hasStoredVectors && !searchText) {
            return fail(400, 'chunks/query: the stored chunks carry no vectors to compare, and no searchText was given to let the host embed the query');
        }

        // Another embedding model's vectors are never scored against this query, even at equal
        // dimension (Task 6): they are excluded before cosine and counted once per record in
        // embeddingModelMismatches (the count rides the response; no toast per query).
        const currentModelKey = body?.model
            ? `${body?.source || ''}${MODEL_KEY_SEPARATOR}${body.model}`
            : null;
        // The registry is only the fallback key source: a store read that fails must not break a
        // query that previously answered, so it degrades to "no recorded model" (scorable).
        let registry = null;
        if (currentModelKey) {
            try {
                registry = await getRegistryEntry(collectionId);
            } catch {
                registry = null;
            }
        }
        let embeddingModelMismatches = 0;
        const mismatchCounted = new Set();
        const isOtherModelRecord = (rec) => {
            if (!currentModelKey) return false;
            const storedKey = recordModelKey(rec, registry);
            if (storedKey !== null && storedKey !== currentModelKey && !mismatchCounted.has(rec)) {
                mismatchCounted.add(rec);
                embeddingModelMismatches++;
                return true;
            }
            return storedKey !== null && storedKey !== currentModelKey;
        };

        const resultsByHash = new Map();
        if (denseVector && hasStoredVectors) {
            for (const rec of vectorRecords) {
                if (isOtherModelRecord(rec)) continue;
                const score = cosine(denseVector, rec.vector);
                if (score >= threshold) {
                    const hit = {
                        hash: rec.hash ?? null,
                        score,
                        text: rec.text ?? '',
                        metadata: rec.metadata ?? {},
                    };
                    resultsByHash.set(String(hit.hash), hit);
                }
            }
        }

        const needNativeQuery = searchText && (!denseVector || !hasStoredVectors || hasVectorless);
        if (needNativeQuery) {
            const runNative = async () => {
                const overfetch = getOverfetchAmount(topK);
                const native = await nativeVector('query', {
                    ...nativeBody(body),
                    collectionId,
                    searchText,
                    topK: overfetch,
                    threshold,
                }, signal);
                const nativeHashes = Array.isArray(native)
                    ? native
                    : (native?.hashes ?? native?.results ?? []);
                const nativeMeta = Array.isArray(native?.metadata) ? native.metadata : [];
                const nativeScores = Array.isArray(native?.scores) ? native.scores : null;
                const byHash = new Map(records.map(r => [String(r.hash), r]));
                nativeHashes.forEach((raw, i) => {
                    const isObject = raw !== null && typeof raw === 'object';
                    const rawHash = isObject ? (raw.hash ?? raw.id ?? nativeMeta[i]?.hash) : raw;
                    if (rawHash === undefined || rawHash === null) return;
                    const rec = byHash.get(String(rawHash));
                    if (!rec) return;
                    // The local pass already refused this record's model; a native hit must not
                    // bring its (host-side) score back in through the other door.
                    if (isOtherModelRecord(rec)) return;
                    const explicitScore = isObject && typeof raw.score === 'number'
                        ? raw.score
                        : (typeof nativeScores?.[i] === 'number'
                            ? nativeScores[i]
                            : (typeof nativeMeta[i]?.score === 'number' ? nativeMeta[i].score : null));
                    if (explicitScore === null) usedSyntheticScores = true;
                    const score = explicitScore !== null
                        ? explicitScore
                        : 1 - (i / Math.max(nativeHashes.length, 1)) * 0.5;
                    const key = String(rec.hash ?? rawHash);
                    const existingHit = resultsByHash.get(key);
                    if (!existingHit || score > existingHit.score) {
                        resultsByHash.set(key, {
                            hash: rec.hash ?? rawHash,
                            score,
                            text: rec.text ?? '',
                            metadata: rec.metadata ?? {},
                        });
                    }
                });
            };

            if (denseVector && hasStoredVectors) {
                try {
                    await runNative();
                } catch (nativeErr) {
                    log.warn(`[builtin] mixed-collection native query skipped for ${collectionId}: ${nativeErr?.message || nativeErr}`);
                }
            } else {
                await runNative();
            }
        }

        results = Array.from(resultsByHash.values()).sort((a, b) => b.score - a.score);

        // The score is the cosine similarity alone, as Similharity answers: the keyword scoring the settings choose
        // runs once, on these results, in vector-api.js.
        results = results.slice(0, topK);
        const queryMs = performance.now() - tQuery;
        return ok({
            success: true,
            count: results.length,
            embeddingModelMismatches,
            scoresSynthetic: usedSyntheticScores,
            results,
            timings: { embedMs, queryMs },
        });
    } catch (e) {
        log.error(`[builtin] query failed for ${collectionId}: ${e.message}`);
        return fail(500, e.message);
    }
}

/**
 * POST /chunks/delete — native delete + drop stored metadata per hash.
 */
async function handleDelete(body) {
    const { hashes } = body ?? {};
    const collectionId = bareCollectionId(body?.collectionId);
    if (!collectionId || !Array.isArray(hashes)) {
        return fail(400, 'chunks/delete: collectionId and hashes[] are required');
    }
    const writeKey = vectraWriteKey(collectionId);
    writeOrder.overtake(writeKey, { hashes });
    try {
        await writeOrder.queueWrite(writeKey, async () => {
            await deleteNativeVectors(collectionId, hashes, body);
            const ns = chunkNamespace(collectionId);
            for (const hash of hashes) {
                await storeDeleteJson(ns, hash);
            }
            cacheDeleteRecords(collectionId, hashes);
        });
        return ok({ success: true, deleted: hashes.length });
    } catch (e) {
        return fail(500, e.message);
    }
}

/**
 * POST /chunks/purge — native purge + drop the whole metadata namespace. As on Qdrant, the metadata and the registry
 * entry go only once the host has dropped its vectors: a failed native purge answers an error and leaves the
 * collection intact, so the collection stays listed and can be purged again.
 */
async function handlePurge(body) {
    const { source, model } = body ?? {};
    const collectionId = bareCollectionId(body?.collectionId);
    if (!collectionId) return fail(400, 'chunks/purge: collectionId is required');
    const writeKey = vectraWriteKey(collectionId);
    writeOrder.overtake(writeKey);
    return writeOrder.queueWrite(writeKey, async () => {
        try {
            await nativeVector('purge', { collectionId, source: source || 'transformers', model });
        } catch (e) {
            return fail(e?.status || 500, `native vector purge failed: ${e?.message || e}`);
        }
        try {
            await storeDropNamespace(chunkNamespace(collectionId));
            await globalDeleteJson(REGISTRY_NS, collectionId);
            invalidateCollectionCache(collectionId);
        } catch (e) {
            return fail(500, `local purge failed: ${e?.message || e}`);
        }
        return ok({ success: true });
    });
}

/**
 * POST /purge-all — wipes every builtin namespace and the native vectors.
 */
async function handlePurgeAll() {
    try {
        writeOrder.overtakeWhere(key => key.startsWith('["vectra",'));
        await nativeVector('purge-all', {});
        const regKeys = await globalListKeys(REGISTRY_NS);
        for (const collectionId of regKeys) {
            await storeDropNamespace(chunkNamespace(collectionId));
        }
        for (const id of regKeys) {
            await globalDeleteJson(REGISTRY_NS, id);
        }
        invalidateCollectionCache();
        return ok({ success: true });
    } catch (e) {
        return fail(500, e.message);
    }
}

/**
 * POST /chunks/stats — aggregates from the metadata store.
 * Consumers read `data.stats`.
 */
async function handleStats(body) {
    const collectionId = bareCollectionId(body?.collectionId);
    if (!collectionId) return fail(400, 'chunks/stats: collectionId is required');
    try {
        const recMap = await loadCollectionRecordMap(collectionId);
        let totalChars = 0;
        let dimensions = 0;
        const messages = new Set();
        for (const rec of recMap.values()) {
            totalChars += (rec.text || '').length;
            if (!dimensions && Array.isArray(rec.vector)) dimensions = rec.vector.length;
            const origin = rec.metadata?.originalMessageHash;
            if (origin !== undefined && origin !== null) messages.add(String(origin));
        }
        const chunkCount = recMap.size;
        const reg = await getRegistryEntry(collectionId);
        const source = reg?.source ?? 'transformers';
        return ok({
            success: true,
            backend: 'vectra',
            collectionId,
            stats: {
                collectionId,
                chunkCount,
                totalCharacters: totalChars,
                totalTokens: Math.ceil(totalChars / 4),
                avgChunkSize: chunkCount ? Math.round(totalChars / chunkCount) : 0,
                embeddingDimensions: dimensions,
                messageCount: messages.size,
                sources: chunkCount ? { [source]: chunkCount } : {},
                storageSize: 0,
                backend: 'vectra',
                // Legacy builtin fields — kept for existing consumers.
                totalSize: totalChars,
                model: reg?.model ?? null,
                source,
                exists: chunkCount > 0,
            },
        });
    } catch (e) {
        return fail(500, e.message);
    }
}

/**
 * POST /chunks/collection-metadata
 * Consumers read fields like totalChunks / models.
 */
async function handleCollectionMetadata(body) {
    const collectionId = bareCollectionId(body?.collectionId);
    if (!collectionId) return fail(400, 'collection-metadata: collectionId is required');
    try {
        const keys = await storeListKeys(chunkNamespace(collectionId));
        const reg = await getRegistryEntry(collectionId);
        return ok({
            success: true,
            exists: keys.length > 0,
            info: {
                id: collectionId,
                exists: keys.length > 0,
                totalChunks: keys.length,
                // Every model the registry attested (Lot A W2 additive set), oldest first;
                // a legacy single-model entry reads as its one model, as before.
                models: registryModelPairs(reg).map(pair => ({ name: pair.model, size: null })),
            },
        });
    } catch (e) {
        return fail(500, e.message);
    }
}

/**
 * GET /collections — unified collection list from the registry + Qdrant discovery.
 * Consumers read {success, collections, qdrantScanned, qdrantTenantsScanned}.
 */
async function handleCollections() {
    try {
        const ids = await globalListKeys(REGISTRY_NS);
        const collections = [];
        for (const id of ids) {
            const reg = await getRegistryEntry(id);
            const chunkCount = (await storeListKeys(chunkNamespace(id))).length;
            // Legacy singular fields stay (model = first attested, source as recorded);
            // models/modelCount expose the full additive set (Lot A W2) so discovery and
            // purge-by-model see every partition this collection was inserted under.
            const pairs = registryModelPairs(reg);
            const model = reg?.model || pairs[0]?.model || '';
            collections.push({
                id,
                source: reg?.source ?? 'transformers',
                backend: 'vectra',
                chunkCount,
                modelCount: pairs.length,
                model,
                models: pairs.map(pair => ({ name: pair.model, path: pair.model, chunkCount })),
            });
        }
        let qdrantScanned = false;
        let qdrantTenantsScanned = false;
        let qdrantError = null;
        try {
            const qdrant = await scanBuiltinQdrantCollections();
            collections.push(...qdrant.collections);
            qdrantScanned = qdrant.qdrantScanned;
            qdrantTenantsScanned = qdrant.qdrantTenantsScanned;
        } catch (error) {
            // A Qdrant outage must not hide healthy built-in collections or make
            // the discovery flow prune unrelated local metadata: qdrantScanned stays
            // false, and qdrantError says why, as Similharity 4.0.5 does.
            qdrantError = error.message;
            log.warn(`[builtin] Qdrant collection scan failed: ${qdrantError}`);
        }
        return ok({
            success: true, count: collections.length, collections, qdrantScanned, qdrantTenantsScanned,
            ...(qdrantError ? { qdrantError } : {}),
        });
    } catch (e) {
        return fail(500, e.message);
    }
}

/**
 * POST /chunks/ensure-eventbase-indexes — no-op in builtin mode
 * (the metadata store needs no manual index creation).
 */
async function handleEnsureIndexes() {
    return ok({ success: true });
}

/**
 * POST /get-embedding — embeds a single text for WebView-supported sources.
 */
async function handleGetEmbedding(body, { signal = null } = {}) {
    const { text, source } = body ?? {};
    if (!text) return fail(400, 'get-embedding: text is required');
    if (!source || !canEmbedInWebView(source)) {
        return fail(501, source
            ? `get-embedding: source "${source}" needs the plugin's host-side embedding bridge; pass queryVector instead`
            : 'get-embedding is not available without a WebView-supported source in builtin mode; pass queryVector instead');
    }
    try {
        const embedding = await embedSingleInWebView(String(text), { ...body, skipCache: true, signal });
        return ok({ success: true, embedding });
    } catch (e) {
        return fail(e?.status || 502, `get-embedding: ${e?.message || e}`);
    }
}

/**
 * POST /chunks/changes for a non-Qdrant backend. Change numbers are a Qdrant-only
 * feature of the plugin; answer with its supported:false shape rather than an error.
 */
async function handleChangesUnsupported(body) {
    const collectionId = body?.collectionId;
    if (!collectionId) return fail(400, 'chunks/changes: collectionId is required');
    return ok({
        success: true,
        supported: false,
        collectionId,
        reason: `Change numbers are kept on Qdrant only, and this collection is on ${body?.backend || 'vectra'}.`,
    });
}

/**
 * POST /batch-embeddings — embeds texts in the WebView for supported sources
 * (custom, electronhub, llamacpp, koboldcpp, vllm, ollama), honoring body.apiUrl
 * and body.model.
 */
async function handleBatchEmbeddings(body, { signal = null } = {}) {
    const { texts, source } = body ?? {};
    if (!Array.isArray(texts) || texts.length === 0 || !source) {
        return fail(400, 'batch-embeddings: texts[] and source are required');
    }
    if (!canEmbedInWebView(source)) {
        return fail(501, `batch-embeddings: source "${source}" needs the plugin's host-side embedding bridge; pass pre-computed vectors in builtin mode`);
    }
    try {
        const embeddings = await embedTextsInWebView(texts.map(text => String(text)), { ...body, skipCache: true, signal });
        return ok({ success: true, embeddings });
    } catch (e) {
        return fail(e?.status || 502, `batch-embeddings: ${e?.message || e}`);
    }
}

/** GET /sources — the embedding providers the built-in shim can serve. */
async function handleSources() {
    return ok({
        success: true,
        sources: ['transformers', 'ollama', 'vllm', 'llamacpp', 'koboldcpp', 'openrouter', 'electronhub', 'custom'],
    });
}

/** POST /backend/init/vectra — Vectra is always ready in builtin mode. */
async function handleInitVectra() {
    return ok({ success: true, backend: 'vectra', message: 'Vectra initialized' });
}

/** POST /lorebase/decisions — asks Jev (/systemone) directly from the WebView. */
async function handleLorebaseDecisions(body, { signal = null } = {}) {
    try {
        return ok(await askDecisionsInWebView(body ?? {}, { signal }));
    } catch (error) {
        if (error instanceof RangeError) return fail(400, error.message);
        // A failure answers 500, never 502 or 504: a proxy in front of the page replaces those with a page of its own.
        return fail(error?.status === 501 ? 501 : 500, formatError(error));
    }
}

// ---------------------------------------------------------------------------
// Per-chunk routes: GET /chunks/:hash, PATCH /chunks/:hash/text, PATCH /chunks/:hash/metadata
// ---------------------------------------------------------------------------

const CHUNK_ROUTE_RE = /^\/api\/plugins\/similharity\/chunks\/(-?\d+)(\/text|\/metadata)?(?:\?(.*))?$/;

const HASH_ALIAS_TTL_MS = 60_000;
const _hashAliases = new Map();

function _aliasKey(collectionId, hash) {
    return `${collectionId}::${hash}`;
}

/** Finds a stored chunk by hash, following a recent text-edit alias. */
async function loadChunk(collectionId, hash) {
    syncCacheEpoch();
    const ns = chunkNamespace(collectionId);
    const direct = await storeGetJson(ns, String(hash));
    if (direct) return { rec: direct, hash: String(hash) };

    const alias = _hashAliases.get(_aliasKey(collectionId, hash));
    if (alias && Date.now() - alias.ts <= HASH_ALIAS_TTL_MS) {
        const moved = await storeGetJson(ns, String(alias.newHash));
        if (moved) return { rec: moved, hash: String(alias.newHash) };
    }
    return null;
}

/** GET /chunks/:hash?collectionId=… → { success, chunk } */
async function handleGetChunk(hash, query) {
    const collectionId = bareCollectionId(new URLSearchParams(query || '').get('collectionId'));
    if (!collectionId) return fail(400, 'chunks/:hash: collectionId is required');
    try {
        const found = await loadChunk(collectionId, hash);
        if (!found) return fail(404, 'Chunk not found');
        const { rec } = found;
        return ok({
            success: true,
            chunk: {
                hash: rec.hash ?? found.hash,
                text: rec.text ?? '',
                index: rec.index ?? 0,
                metadata: rec.metadata ?? {},
            },
        });
    } catch (e) {
        return fail(500, e.message);
    }
}

function updateChunkInTurn(collectionId, hash, onFound, errorLabel = '') {
    const writeKey = vectraWriteKey(collectionId);
    writeOrder.overtake(writeKey, { hashes: [hash] });
    return writeOrder.queueWrite(writeKey, async () => {
        try {
            const found = await loadChunk(collectionId, hash);
            if (!found) return fail(404, 'Chunk not found');
            return await onFound(found);
        } catch (e) {
            if (errorLabel) log.error(`[builtin] ${errorLabel} failed for ${collectionId}: ${e.message}`);
            return fail(e?.status || 500, e.message);
        }
    });
}

/**
 * PATCH /chunks/:hash/metadata — shallow-merge metadata, no re-embedding.
 * `hash` and `text` belong to the chunk itself and are never overwritten.
 */
async function handlePatchMetadata(hash, body) {
    const collectionId = bareCollectionId(body?.collectionId);
    const patch = body?.metadata;
    if (!collectionId || !patch || typeof patch !== 'object' || Array.isArray(patch)) {
        return fail(400, 'chunks/:hash/metadata: collectionId and metadata{} are required');
    }
    return updateChunkInTurn(collectionId, hash, async (found) => {
        const incoming = { ...patch };
        delete incoming.hash;
        delete incoming.text;
        const merged = { ...(found.rec.metadata ?? {}), ...incoming };
        const updated = { ...found.rec, metadata: merged };
        await storeSetJson(chunkNamespace(collectionId), found.hash, updated);
        cacheUpsertRecord(collectionId, found.hash, updated);
        return ok({ success: true, backend: 'vectra', hash: found.hash, metadata: merged });
    });
}

/**
 * PATCH /chunks/:hash/text — replace the text and re-embed.
 * The new hash is the hash of the new text (clients must follow `newHash`).
 * The new point is written BEFORE the old one is removed, so a failure midway
 * leaves a duplicate rather than losing the chunk.
 */
async function handlePatchText(hash, body) {
    const collectionId = bareCollectionId(body?.collectionId);
    const text = typeof body?.text === 'string' ? body.text : '';
    if (!collectionId || !text.trim()) {
        return fail(400, 'chunks/:hash/text: collectionId and non-empty text are required');
    }
    const isClientSide = CLIENT_SIDE_SOURCES.includes(body?.source);
    return updateChunkInTurn(collectionId, hash, async (found) => {
        const { rec } = found;
        const oldHash = rec.hash ?? found.hash;
        const { getStringHash } = await import('../../sillytavern/identifiers.js');
        const newHash = getStringHash(text);
        const textUnchanged = (rec.text ?? '') === text;
        if (String(newHash) === String(oldHash) && textUnchanged) {
            return ok({ success: true, backend: 'vectra', oldHash, newHash, text });
        }

        const ns = chunkNamespace(collectionId);
        const index = rec.index ?? 0;
        // The replacement text is embedded from this request's source/model, so its vector
        // takes that poinçon when the request names one (Lot A W2); with no model named,
        // the existing poinçon is kept rather than erased to '' (which would make the
        // record scorable against every model forever).
        const metadata = { ...(rec.metadata ?? {}) };
        if (typeof body?.model === 'string' && body.model) {
            metadata.embeddingModel = body.model;
            if (body?.source) metadata.embeddingSource = body.source;
        }
        let newVector;

        if (isClientSide) {
            newVector = Array.isArray(body?.vector) && body.vector.length > 0
                ? body.vector
                : await embedSingleInWebView(text, { ...body, skipCache: true });
        } else {
            await nativeVector('insert', {
                ...nativeBody(body),
                collectionId,
                items: [{ hash: newHash, text, index }],
            });
        }

        const updatedRecord = {
            hash: newHash,
            text,
            index,
            ...(Array.isArray(newVector) ? { vector: newVector } : {}),
            metadata,
        };
        await storeSetJson(ns, newHash, updatedRecord);
        cacheUpsertRecord(collectionId, newHash, updatedRecord);

        if (String(newHash) !== String(oldHash)) {
            await deleteNativeVectors(collectionId, [oldHash], body);
            await storeDeleteJson(ns, found.hash);
            cacheDeleteRecords(collectionId, [found.hash]);
            _hashAliases.set(_aliasKey(collectionId, hash), { newHash, ts: Date.now() });
        }

        return ok({ success: true, backend: 'vectra', oldHash, newHash, text });
    }, 'chunk text update');
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const POST_ROUTES = [
    { match: p => p === '/api/plugins/similharity/chunks/insert', handler: handleInsert },
    { match: p => p === '/api/plugins/similharity/chunks/list', handler: handleList },
    { match: p => p === '/api/plugins/similharity/chunks/query', handler: handleQuery },
    { match: p => p === '/api/plugins/similharity/chunks/delete', handler: handleDelete },
    { match: p => p === '/api/plugins/similharity/chunks/purge', handler: handlePurge },
    { match: p => p === '/api/plugins/similharity/chunks/stats', handler: handleStats },
    { match: p => p === '/api/plugins/similharity/chunks/collection-metadata', handler: handleCollectionMetadata },
    { match: p => p === '/api/plugins/similharity/chunks/ensure-eventbase-indexes', handler: handleEnsureIndexes },
    { match: p => p === '/api/plugins/similharity/purge-all', handler: handlePurgeAll },
    { match: p => p === '/api/plugins/similharity/get-embedding', handler: handleGetEmbedding },
    { match: p => p === '/api/plugins/similharity/chunks/changes', handler: handleChangesUnsupported },
    { match: p => p === '/api/plugins/similharity/batch-embeddings', handler: handleBatchEmbeddings },
    { match: p => p === '/api/plugins/similharity/backend/init/vectra', handler: handleInitVectra },
    { match: p => p === '/api/plugins/similharity/lorebase/decisions', handler: handleLorebaseDecisions },
];

/**
 * True when the request targets a Similharity path this shim can serve.
 * @param {string} path
 * @returns {boolean}
 * @internal Only tests ask it; a request is routed by builtinFetch.
 */
export function isBuiltinRoute(path) {
    if (typeof path !== 'string') return false;
    if (path === '/api/plugins/similharity/health') return true;
    if (path === '/api/plugins/similharity/collections') return true;
    if (path === '/api/plugins/similharity/backend/init/qdrant') return true;
    if (path === '/api/plugins/similharity/backend/health/qdrant') return true;
    if (path === '/api/plugins/similharity/qdrant/key-status') return true;
    if (path === '/api/plugins/similharity/chunks/hybrid-query') return true;
    if (path === '/api/plugins/similharity/chunks/hybrid-query-rerank') return true;
    if (path === '/api/plugins/similharity/sources') return true;
    if (path === '/api/plugins/similharity/backend/init/vectra') return true;
    if (path === '/api/plugins/similharity/chunks/changes') return true;
    if (path === '/api/plugins/similharity/batch-embeddings') return true;
    if (path === '/api/plugins/similharity/lorebase/books') return true;
    if (path === '/api/plugins/similharity/lorebase/keys/read') return true;
    if (path === '/api/plugins/similharity/lorebase/keys/write') return true;
    if (path === '/api/plugins/similharity/lorebase/keys/delete') return true;
    if (path === '/api/plugins/similharity/lorebase/decisions') return true;
    if (CHUNK_ROUTE_RE.test(path)) return true;
    return POST_ROUTES.some(r => r.match(path));
}

/**
 * Handles a request inside the builtin shim.
 * @param {string} path - e.g. '/api/plugins/similharity/chunks/query'
 * @param {RequestInit|undefined} init - original fetch init (body is parsed)
 * @returns {Promise<object>} Synthetic Response-like object
 */
export async function builtinFetch(path, init) {
    // As Similharity 4.0.2 stops its own requests when the browser cancels, the shim hands the request's signal to
    // every request it sends in turn, and answers a cancelled request as fetch does: by rejecting with its reason.
    const signal = init?.signal ?? null;
    signal?.throwIfAborted();
    const response = await endedByAbort(_builtinFetch(path, init, signal), signal);
    signal?.throwIfAborted();
    return response;
}

/**
 * The handler's answer, or the signal's reason as soon as it aborts. A handler waits on calls that take no signal
 * (the host's insert, whose half-done write must not be cut) or that never answer; without this, a caller's timeout
 * and Stop would wait with it. The handler goes on by itself, as a server does once the browser has gone.
 *
 * @param {Promise<object>} handled
 * @param {AbortSignal|null} signal
 * @returns {Promise<object>}
 */
function endedByAbort(handled, signal) {
    if (!signal) return handled;
    return new Promise((resolve, reject) => {
        const onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        handled.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
}

async function _builtinFetch(path, init, signal) {
    const qdrant = await handleBuiltinQdrant(path, init);
    if (qdrant) return shimResponse(qdrant.status, qdrant.body);

    // Health: always green in builtin mode.
    if (path === '/api/plugins/similharity/health') {
        return ok({
            status: 'ok',
            plugin: 'similharity-builtin',
            version: BUILTIN_PLUGIN_VERSION,
            backends: ['vectra', 'qdrant'],
            features: ['builtin-metadata', 'native-vector', 'collection-browser', 'chunk-edit'],
        });
    }

    if (path === '/api/plugins/similharity/collections') {
        return handleCollections();
    }

    if (path === '/api/plugins/similharity/sources') return handleSources();

    const chunkRoute = CHUNK_ROUTE_RE.exec(path);
    if (chunkRoute) {
        const [, hash, suffix, query] = chunkRoute;
        const method = String(init?.method || 'GET').toUpperCase();
        if (!suffix && method === 'GET') return handleGetChunk(hash, query);

        let patchBody = {};
        if (init?.body) {
            try {
                patchBody = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
            } catch {
                return fail(400, 'invalid JSON body');
            }
        }
        if (suffix === '/metadata' && method === 'PATCH') return handlePatchMetadata(hash, patchBody);
        if (suffix === '/text' && method === 'PATCH') return handlePatchText(hash, patchBody);
        return fail(405, `builtin shim: ${method} not supported for ${path}`);
    }

    let body = {};
    if (init?.body) {
        try {
            body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
        } catch {
            return fail(400, 'invalid JSON body');
        }
    }

    for (const route of POST_ROUTES) {
        if (route.match(path)) {
            return route.handler(body, { signal });
        }
    }

    return fail(404, `builtin shim: no route for ${path}`);
}
