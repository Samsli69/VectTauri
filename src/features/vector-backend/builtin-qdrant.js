/**
 * Direct Qdrant REST adapter for the built-in Similharity transport.
 *
 * Ported from VectFox's Similharity-Plugin/qdrant-backend.js. The Node plugin
 * is not available in TauriTavern, so the WebView performs the same Qdrant
 * operations itself. Standard/Vectra requests never enter this module.
 */

import { readResponseBody, redactKeyMaterial } from '../../shared/server-error-text.js';

const PLUGIN_PREFIX = '/api/plugins/similharity';
const MULTITENANCY_COLLECTION = 'vecttauri_main';
const SENTINEL_POINT_TYPE = '_vecttauri_meta';
const SENTINEL_FLAG_KEY = '_vecttauri_sentinel';
const SENTINEL_ID = '00000000-0000-0000-0000-0000feedf00d';
const REQUEST_TIMEOUT_MS = 60_000;
const CHANGES_COLLECTION = 'vecttauri_changes';
const LORE_KEYS_COLLECTION = 'vecttauri_lorebase_keys';
const CHANGE_NUMBER_FIELD = 'change_number';
const RECORD_COLLECTION_FIELD = 'collection';
const RECORD_KIND_FIELD = 'kind';
const CHANGE_REMOVED = 'removed';
const CHANGE_EMPTIED = 'emptied';
const TENANT_FIELDS = ['content_type', 'type', 'sourceId'];
const DEFAULT_CHANGES_PER_READ = 100;
const MOST_CHANGES_PER_READ = 1000;

let baseUrl = null;
let apiKey = null;
let serverVersion = null;
const changeCounters = new Map();
let changesCollectionReady = false;
let loreKeysCollectionReady = false;

class QdrantRequestError extends Error {
    constructor(message, status = 0) {
        super(message);
        this.name = 'QdrantRequestError';
        this.status = status;
    }
}

function result(status, body) {
    return { status, body };
}

function success(body = {}) {
    return result(200, { success: true, ...body });
}

function failure(status, message) {
    return result(status, { success: false, error: String(message || 'Unknown Qdrant error') });
}

function collectionPath(collectionId, suffix = '') {
    return `/collections/${encodeURIComponent(collectionId)}${suffix}`;
}

function parseVersion(value) {
    const match = String(value || '').match(/^(\d+)\.(\d+)\.(\d+)/);
    return match ? match.slice(1).map(Number) : [0, 0, 0];
}

function supportsFormulaQuery() {
    const [major, minor, patch] = parseVersion(serverVersion);
    const [minMajor, minMinor, minPatch] = [1, 13, 0];
    return major > minMajor
        || (major === minMajor && minor > minMinor)
        || (major === minMajor && minor === minMinor && patch >= minPatch);
}

function supportsChangeNumbers() {
    if (!serverVersion) return false;
    const [major, minor, patch] = parseVersion(serverVersion);
    const [minMajor, minMinor, minPatch] = [1, 8, 0];
    return major > minMajor
        || (major === minMajor && minor > minMinor)
        || (major === minMajor && minor === minMinor && patch >= minPatch);
}

function changeNumbersEnabled(collectionId) {
    return !!baseUrl && supportsChangeNumbers()
        && collectionId !== CHANGES_COLLECTION && collectionId !== LORE_KEYS_COLLECTION;
}

function normalizePointId(hash) {
    const value = typeof hash === 'string' && /^\d+$/.test(hash) ? Number(hash) : hash;
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new QdrantRequestError(`Invalid Qdrant point id/hash: ${JSON.stringify(hash)}`, 400);
    }
    return value;
}

async function request(method, endpoint, body = undefined, { signal = null, retries = 3 } = {}) {
    if (!baseUrl) throw new QdrantRequestError('Qdrant not initialized');
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers['api-key'] = apiKey;

    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
        const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
        const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
        try {
            const response = await fetch(`${baseUrl}${endpoint}`, {
                method,
                headers,
                body: body === undefined ? undefined : JSON.stringify(body),
                signal: requestSignal,
                // A custom api-key header is not guaranteed to be stripped on a
                // cross-origin redirect. Require the final Qdrant URL instead.
                redirect: 'error',
            });
            const text = await readResponseBody(response);
            if (!response.ok) {
                let detail = redactKeyMaterial(text) || response.statusText;
                try {
                    const parsed = text ? JSON.parse(text) : {};
                    detail = parsed.status?.error || parsed.error || parsed.message || detail;
                } catch {
                    // Qdrant's plain-text error is already the useful detail.
                }
                const error = new QdrantRequestError(
                    `Qdrant ${method} ${endpoint} failed: ${response.status} ${detail}`,
                    response.status,
                );
                if ((response.status === 429 || response.status >= 500) && attempt < retries) {
                    lastError = error;
                    await new Promise(resolve => setTimeout(resolve, Math.min(1000 * 2 ** attempt, 10_000)));
                    continue;
                }
                throw error;
            }
            if (!text.trim()) return null;
            try {
                return JSON.parse(text);
            } catch (error) {
                throw new QdrantRequestError(`Qdrant ${method} ${endpoint} returned invalid JSON: ${error.message}`);
            }
        } catch (error) {
            if (error instanceof QdrantRequestError) throw error;
            if (requestSignal.aborted) throw error;
            if (attempt < retries) {
                lastError = error;
                await new Promise(resolve => setTimeout(resolve, Math.min(1000 * 2 ** attempt, 10_000)));
                continue;
            }
            throw new QdrantRequestError(`Qdrant ${method} ${endpoint} failed: ${error.message}`);
        }
    }
    throw lastError;
}


async function initialize(config = {}) {
    const cloudUrl = String(config.url || '').trim().replace(/\/+$/, '');
    const host = String(config.host || '127.0.0.1').trim();
    const port = Number(config.port || 6333);
    if (!cloudUrl && (!host || !Number.isInteger(port) || port < 1 || port > 65535)) {
        throw new QdrantRequestError('A valid Qdrant host and port are required', 400);
    }

    const resolvedKey = config.apiKey || null;
    if (cloudUrl && !resolvedKey) {
        throw new QdrantRequestError(
            'Qdrant Cloud needs a host-side credential bridge. Use local Qdrant, or provide a key through the TauriTavern native backend.',
            403,
        );
    }

    baseUrl = cloudUrl || `http://${host}:${port}`;
    apiKey = resolvedKey;
    serverVersion = null;
    changeCounters.clear();
    changesCollectionReady = false;
    loreKeysCollectionReady = false;
    try {
        await request('GET', '/collections');
    } catch (error) {
        baseUrl = null;
        apiKey = null;
        throw error;
    }

    try {
        const root = await request('GET', '/', undefined, { retries: 0 });
        serverVersion = root?.version || root?.result?.version || null;
    } catch {
        // Formula rerank has an explicit version gate; an unknown version uses
        // the normal hybrid + client-side rerank path.
        serverVersion = null;
    }
}

async function getCollections() {
    if (!baseUrl) return [];
    const response = await request('GET', '/collections');
    return response?.result?.collections?.map(collection => collection.name) || [];
}

const INDEX_CONFIGS = [
    { field: 'type', schema: { type: 'keyword', is_tenant: true } },
    { field: 'sourceId', schema: { type: 'keyword', is_tenant: true } },
    { field: 'content_type', schema: { type: 'keyword', is_tenant: true } },
    { field: 'embeddingSource', schema: 'keyword' },
    { field: 'embeddingModel', schema: 'keyword' },
    { field: 'characterName', schema: 'keyword' },
    { field: 'chatId', schema: 'keyword' },
    { field: 'keywords', schema: 'keyword' },
    { field: 'text', schema: 'text' },
    { field: 'hash', schema: 'integer' },
    { field: 'timestamp', schema: 'integer' },
    { field: 'importance', schema: 'integer' },
    { field: 'source_window_end', schema: 'integer' },
    { field: 'timeline_sort_key', schema: 'integer' },
    { field: 'should_persist', schema: 'bool' },
    { field: 'characters', schema: 'keyword' },
    { field: 'locations', schema: 'keyword' },
    { field: 'factions', schema: 'keyword' },
    { field: 'concepts', schema: 'keyword' },
    { field: 'items', schema: 'keyword' },
    { field: 'event_type', schema: 'keyword' },
    { field: CHANGE_NUMBER_FIELD, schema: 'integer' },
];

async function createPayloadIndexes(collectionId, options = {}) {
    for (const { field, schema } of INDEX_CONFIGS) {
        try {
            await request('PUT', collectionPath(collectionId, '/index'), {
                field_name: field,
                field_schema: schema,
            }, options);
        } catch (error) {
            if (!error.message.includes('409') && !/already exists/i.test(error.message)) throw error;
        }
    }
}

function denseDimension(info) {
    const vectors = info?.result?.config?.params?.vectors;
    return vectors?.size ?? vectors?.['']?.size ?? 0;
}

async function ensureCollection(collectionId, vectorSize, nativeSparse, options = {}) {
    const collections = await request('GET', '/collections', undefined, options);
    const exists = collections?.result?.collections?.some(collection => collection.name === collectionId);
    if (exists) {
        const info = await request('GET', collectionPath(collectionId), undefined, options);
        const storedDimension = denseDimension(info);
        if (storedDimension && storedDimension !== vectorSize) {
            throw new QdrantRequestError(`Vector dimension error: expected dim: ${storedDimension}, got ${vectorSize}`, 400);
        }
        return info;
    }

    const body = { vectors: { size: vectorSize, distance: 'Cosine' } };
    if (nativeSparse) body.sparse_vectors = { text_sparse: { modifier: 'idf' } };
    try {
        await request('PUT', collectionPath(collectionId), body, options);
    } catch (error) {
        if (error.status !== 409 && !/already exists/i.test(error.message)) throw error;
    }
    await createPayloadIndexes(collectionId, options);
    return null;
}

async function getCollectionMetadata(collectionId, options = {}) {
    try {
        const response = await request('POST', collectionPath(collectionId, '/points'), {
            ids: [SENTINEL_ID],
            with_payload: true,
            with_vector: false,
        }, options);
        return response?.result?.[0]?.payload || null;
    } catch (error) {
        if (error.status === 404) return null;
        throw error;
    }
}

async function setCollectionMetadata(collectionId, metadata, vectorSize, options = {}) {
    const info = await request('GET', collectionPath(collectionId), undefined, options);
    const named = !!info?.result?.config?.params?.sparse_vectors;
    const zero = new Array(vectorSize).fill(0);
    await request('PUT', collectionPath(collectionId, '/points?wait=true'), {
        points: [{
            id: SENTINEL_ID,
            vector: named ? { '': zero } : zero,
            payload: {
                ...metadata,
                type: SENTINEL_POINT_TYPE,
                [SENTINEL_FLAG_KEY]: true,
                updated_at: Date.now(),
            },
        }],
    }, options);
}

function hasTenantFilters(body) {
    const direct = body?.filter;
    const simple = body?.filters;
    return !!(
        (direct && typeof direct === 'object' && Object.keys(direct).length > 0)
        || (simple && typeof simple === 'object' && Object.keys(simple).length > 0)
    );
}

function buildFilter(body = {}, collectionId = '', extraMust = []) {
    const direct = body.filter && typeof body.filter === 'object' ? body.filter : {};
    const simple = body.filters && typeof body.filters === 'object' ? body.filters : {};
    const must = [...(Array.isArray(direct.must) ? direct.must : []), ...extraMust];
    const mustNot = (Array.isArray(direct.must_not) ? direct.must_not : [])
        .filter(clause => clause?.match?.value !== SENTINEL_POINT_TYPE);
    const should = Array.isArray(direct.should) ? [...direct.should] : [];
    const add = (key, clause) => must.push({ key, ...clause });

    const legacySharedSource = collectionId === MULTITENANCY_COLLECTION && simple.sourceId && !simple.content_type;
    for (const key of ['type', 'sourceId', 'characterName', 'chatId', 'embeddingSource', 'content_type']) {
        // VectTauri's shared collection writes content_type, while its legacy purge
        // call names the same logical tenant sourceId. Do not also require the
        // payload's sourceId:"unknown" fallback, which would match no points.
        if (key === 'sourceId' && legacySharedSource) continue;
        if (simple[key]) add(key, { match: { value: simple[key] } });
    }
    if (legacySharedSource) add('content_type', { match: { value: simple.sourceId } });
    if (simple.minImportance !== undefined) add('importance', { range: { gte: simple.minImportance } });
    if (simple.importance_gte !== undefined) add('importance', { range: { gte: simple.importance_gte } });
    if (simple.timestampAfter !== undefined) add('timestamp', { range: { gte: simple.timestampAfter } });

    const anyMap = {
        characters_any: 'characters', locations_any: 'locations', factions_any: 'factions',
        concepts_any: 'concepts', items_any: 'items', event_type_any: 'event_type',
    };
    for (const [input, key] of Object.entries(anyMap)) {
        if (Array.isArray(simple[input]) && simple[input].length > 0) {
            should.push({ key, match: { any: simple[input] } });
        }
    }

    mustNot.push({ key: 'type', match: { value: SENTINEL_POINT_TYPE } });
    const filter = { must_not: mustNot };
    if (must.length) filter.must = must;
    if (should.length) filter.should = should;
    return filter;
}

async function insertVectors(collectionId, items, body, options = {}) {
    if (!Array.isArray(items)) throw new QdrantRequestError('items array is required', 400);
    if (items.length === 0) return;
    const missing = items.filter(item => !Array.isArray(item.vector) || item.vector.length === 0);
    if (missing.length) {
        throw new QdrantRequestError(
            `${missing.length} item(s) have no dense vector. This built-in Qdrant path requires a client-side embedding provider (Custom or Electron Hub).`,
            501,
        );
    }
    const vectorSize = items[0].vector.length;
    if (items.some(item => item.vector.length !== vectorSize)) {
        throw new QdrantRequestError('Vector dimension mismatch inside the insert batch', 400);
    }
    if (items.some(item => item.vector.some(value => !Number.isFinite(value)))) {
        throw new QdrantRequestError('Dense vectors contain a non-finite value', 400);
    }

    await ensureCollection(collectionId, vectorSize, !!body.nativeSparse, options);
    if (body.nativeSparse && body.cjkTokenizerMode) {
        const existing = await getCollectionMetadata(collectionId, options);
        if (!existing?.cjk_tokenizer_mode) {
            await setCollectionMetadata(collectionId, {
                cjk_tokenizer_mode: body.cjkTokenizerMode,
            }, vectorSize, options);
        } else if (existing.cjk_tokenizer_mode !== body.cjkTokenizerMode) {
            throw new QdrantRequestError(
                `Tokenizer mode mismatch: collection "${collectionId}" uses "${existing.cjk_tokenizer_mode}", not "${body.cjkTokenizerMode}". Delete and re-vectorize to change it.`,
                400,
            );
        }
    }

    const tenant = body.filters && typeof body.filters === 'object' ? body.filters : {};
    const source = body.source || 'transformers';
    const model = body.model || '';
    const changeNumbers = changeNumbersEnabled(collectionId)
        ? await takeNumbers(collectionId, items.length, options)
        : null;
    const points = items.map((item, index) => {
        const hash = normalizePointId(item.hash);
        return {
            id: hash,
            vector: body.nativeSparse && item.sparseVector
                ? { '': item.vector, text_sparse: item.sparseVector }
                : item.vector,
            payload: {
                ...(item.metadata || {}),
                ...(changeNumbers ? { [CHANGE_NUMBER_FIELD]: changeNumbers[index] } : {}),
                text: item.text || '',
                hash,
                type: tenant.type || 'chat',
                sourceId: tenant.sourceId || 'unknown',
                embeddingSource: source,
                embeddingModel: model,
                timestamp: item.metadata?.timestamp || Date.now(),
                messageIndex: item.index ?? item.metadata?.messageIndex ?? null,
                importance: item.importance ?? item.metadata?.importance ?? 100,
                keywords: item.keywords || item.metadata?.keywords || [],
                conditions: item.conditions ?? item.metadata?.conditions ?? null,
                isSummaryChunk: item.isSummaryChunk ?? item.metadata?.isSummaryChunk ?? false,
                parentHash: item.parentHash ?? item.metadata?.parentHash ?? null,
            },
        };
    });
    await request('PUT', collectionPath(collectionId, '/points?wait=true'), { points }, options);
}

function formatPoint(point, includeVectors = false) {
    const payload = point.payload || {};
    return {
        hash: payload.hash,
        text: payload.text || '',
        index: payload.messageIndex
            ?? payload.source_window_end
            ?? payload.source_window_start
            ?? payload.startIndex
            ?? payload.messageId
            ?? null,
        vector: includeVectors ? point.vector : undefined,
        metadata: payload,
    };
}

async function listItems(collectionId, body = {}, options = {}) {
    const items = [];
    let offset = null;
    const includeVectors = !!body.includeVectors;
    const filter = buildFilter(body, collectionId);
    try {
        do {
            const scrollBody = {
                limit: Number(body.scrollLimit) || 100,
                with_payload: true,
                with_vector: includeVectors,
                filter,
                ...(offset !== null ? { offset } : {}),
            };
            const response = await request('POST', collectionPath(collectionId, '/points/scroll'), scrollBody, options);
            items.push(...(response?.result?.points || []).map(point => formatPoint(point, includeVectors)));
            offset = response?.result?.next_page_offset;
        } while (offset !== null && offset !== undefined);
        return items;
    } catch (error) {
        if (error.status === 404) return [];
        throw error;
    }
}

async function queryCollection(collectionId, body, options = {}) {
    if (!Array.isArray(body.queryVector) || body.queryVector.length === 0) {
        throw new QdrantRequestError(
            'queryVector is required. Custom and Electron Hub queries embed in the extension before calling Qdrant.',
            400,
        );
    }
    const started = performance.now();
    try {
        const response = await request('POST', collectionPath(collectionId, '/points/search'), {
            vector: body.queryVector,
            limit: Number(body.topK) || 10,
            with_payload: true,
            filter: buildFilter(body, collectionId),
        }, options);
        const threshold = Number(body.threshold) || 0;
        const results = (response?.result || [])
            .filter(point => point.score >= threshold)
            .map(point => ({
                hash: point.payload?.hash,
                text: point.payload?.text || '',
                score: point.score,
                metadata: point.payload || {},
            }));
        return { results, queryMs: performance.now() - started };
    } catch (error) {
        if (error.status === 404) return { results: [], queryMs: performance.now() - started };
        throw error;
    }
}

async function getItem(collectionId, hash, body = {}, options = {}) {
    const numericHash = normalizePointId(hash);
    try {
        const response = await request('POST', collectionPath(collectionId, '/points/scroll'), {
            filter: buildFilter(body, collectionId, [{ key: 'hash', match: { value: numericHash } }]),
            limit: 1,
            with_payload: true,
            with_vector: true,
        }, options);
        const point = response?.result?.points?.[0];
        return point ? formatPoint(point, true) : null;
    } catch (error) {
        if (error.status === 404) return null;
        throw error;
    }
}

async function deleteVectors(collectionId, hashes, body, options = {}) {
    if (!Array.isArray(hashes)) throw new QdrantRequestError('hashes array is required', 400);
    if (hashes.length === 0) return;
    const numericHashes = hashes.map(normalizePointId);
    if (changeNumbersEnabled(collectionId)) {
        const events = (await pointsDeleted(collectionId, numericHashes, body, options))
            .filter(point => typeof point?.payload?.event_id === 'string' && point.payload.event_id);
        if (events.length) {
            const numbers = await takeNumbers(collectionId, events.length, options);
            await writeRecords(events.map((point, position) => ({
                [RECORD_COLLECTION_FIELD]: collectionId,
                [RECORD_KIND_FIELD]: CHANGE_REMOVED,
                [CHANGE_NUMBER_FIELD]: numbers[position],
                ...tenantFieldsOf(point.payload),
                hash: point.payload.hash,
                event_id: point.payload.event_id,
            })), options);
        }
    }
    const selector = hasTenantFilters(body)
        ? { filter: buildFilter(body, collectionId, [{ key: 'hash', match: { any: numericHashes } }]) }
        : { points: numericHashes };
    await request('POST', collectionPath(collectionId, '/points/delete?wait=true'), selector, options);
}

async function updateMetadata(collectionId, hash, metadata, body, options = {}) {
    const numericHash = normalizePointId(hash);
    const metadataToWrite = changeNumbersEnabled(collectionId)
        ? { ...metadata, [CHANGE_NUMBER_FIELD]: (await takeNumbers(collectionId, 1, options))[0] }
        : metadata;
    const selector = hasTenantFilters(body)
        ? { filter: buildFilter(body, collectionId, [{ key: 'hash', match: { value: numericHash } }]) }
        : { points: [numericHash] };
    await request('POST', collectionPath(collectionId, '/points/payload?wait=true'), {
        payload: metadataToWrite,
        ...selector,
    }, options);
}

async function updateText(collectionId, hash, body, options = {}) {
    if (!body.text) throw new QdrantRequestError('collectionId and text are required', 400);
    if (!Array.isArray(body.vector) || body.vector.length === 0) {
        throw new QdrantRequestError('A re-embedded vector is required to update Qdrant chunk text', 501);
    }
    const existing = await getItem(collectionId, hash, body, options);
    if (!existing) throw new QdrantRequestError('Chunk not found', 404);

    const { getStringHash } = await import('../../../../../../utils.js');
    const oldHash = normalizePointId(hash);
    const newHash = normalizePointId(getStringHash(body.text));
    const named = !!existing.vector && !Array.isArray(existing.vector);
    let sparseVector = body.sparseVector;
    if (named && !sparseVector) {
        const { encodeSparseVector } = await import('./sparse-vector-encoder.js');
        sparseVector = encodeSparseVector(body.text);
    }
    const metadata = { ...(existing.metadata || {}), hash: newHash, text: body.text };
    await insertVectors(collectionId, [{
        hash: newHash,
        text: body.text,
        index: existing.index,
        vector: body.vector,
        sparseVector,
        metadata,
    }], {
        ...body,
        nativeSparse: named,
        filters: {
            type: existing.metadata?.type,
            sourceId: existing.metadata?.sourceId,
        },
        // Updating text must not overwrite the tokenizer lock.
        cjkTokenizerMode: null,
    }, options);
    if (newHash !== oldHash) {
        await request('POST', collectionPath(collectionId, '/points/delete?wait=true'), {
            points: [oldHash],
        }, options);
    }
    return { oldHash, newHash, text: body.text };
}

function mapHybridPoints(points, extra = {}) {
    return (points || []).map(point => ({
        hash: point.payload?.hash,
        text: point.payload?.text || '',
        score: point.score,
        metadata: point.payload || {},
        nativeSparse: true,
        fusionMethod: 'rrf',
        ...extra,
    }));
}

async function hybridQuery(collectionId, body, options = {}) {
    if (!Array.isArray(body.queryVector) || !body.sparseQueryVector) {
        throw new QdrantRequestError('queryVector and sparseQueryVector are required', 400);
    }
    const hybridOptions = { ...(body.hybridOptions || {}), ...(body.options || {}) };
    const filter = buildFilter(body, collectionId);
    const prefetchLimit = hybridOptions.prefetchLimit || (Number(body.topK) || 10) * 4;
    const dense = { query: body.queryVector, limit: prefetchLimit, filter };
    const sparse = { query: body.sparseQueryVector, using: 'text_sparse', limit: prefetchLimit, filter };
    const started = performance.now();
    const response = await request('POST', collectionPath(collectionId, '/points/query'), {
        prefetch: [dense, sparse],
        query: { fusion: 'rrf' },
        limit: Number(body.topK) || 10,
        with_payload: true,
    }, options);
    const results = mapHybridPoints(response?.result?.points);
    return { results, queryMs: performance.now() - started };
}

async function hybridQueryWithRerank(collectionId, body, options = {}) {
    if (!supportsFormulaQuery()) {
        throw new QdrantRequestError(`Qdrant ${serverVersion || '(unknown)'} does not support formula queries; requires 1.13+.`, 400);
    }
    if (!Array.isArray(body.queryVector) || !body.sparseQueryVector || !body.rerankParams) {
        throw new QdrantRequestError('queryVector, sparseQueryVector and rerankParams are required', 400);
    }
    const params = body.rerankParams;
    const weights = params.weights || { cosine: 0.4, importance: 0.2, persist: 0.2, recency: 0.2 };
    const chatLength = params.chatLength ?? 0;
    const halfLife = params.halfLife ?? 40;
    const minImportance = params.minImportance ?? 1;
    const visibleThreshold = params.visibleThreshold ?? -1;
    const applyContextDedupFilter = params.applyContextDedupFilter ?? true;
    const rrfScoreScale = params.rrfScoreScale ?? 1;
    const hybridOptions = { ...(body.hybridOptions || {}), ...(body.options || {}) };
    const topK = Number(body.topK) || 16;
    const prefetchLimit = hybridOptions.prefetchLimit || topK * 4;
    const tenantFilter = buildFilter(body, collectionId);
    const dense = { query: body.queryVector, limit: prefetchLimit, filter: tenantFilter };
    const sparse = { query: body.sparseQueryVector, using: 'text_sparse', limit: prefetchLimit, filter: tenantFilter };
    const outerMust = [...(tenantFilter.must || [])];
    if (typeof minImportance === 'number' && minImportance > 0) {
        outerMust.push({ key: 'importance', range: { gte: minImportance } });
    }
    if (applyContextDedupFilter && typeof visibleThreshold === 'number' && visibleThreshold >= 0) {
        outerMust.push({ key: 'source_window_end', range: { lt: visibleThreshold } });
    }

    const started = performance.now();
    const response = await request('POST', collectionPath(collectionId, '/points/query'), {
        prefetch: [{
            prefetch: [dense, sparse],
            query: { fusion: 'rrf' },
            limit: Math.max(topK, prefetchLimit / 2),
        }],
        query: {
            formula: {
                sum: [
                    { mult: [weights.cosine, { mult: [rrfScoreScale, '$score'] }] },
                    { mult: [weights.importance, { div: { left: 'importance', right: 10 } }] },
                    { mult: [weights.persist, { key: 'should_persist', match: { value: true } }] },
                    { mult: [weights.recency, { exp_decay: { x: 'source_window_end', target: chatLength, scale: halfLife, midpoint: 0.5 } }] },
                ],
            },
        },
        filter: {
            ...(outerMust.length ? { must: outerMust } : {}),
            must_not: tenantFilter.must_not,
            ...(tenantFilter.should ? { should: tenantFilter.should } : {}),
        },
        limit: topK,
        with_payload: true,
    }, options);
    const results = mapHybridPoints(response?.result?.points, { rerankApplied: true })
        .map(row => ({ ...row, formulaScore: row.score }));
    return { results, queryMs: performance.now() - started };
}

async function getStats(collectionId, body, options = {}) {
    let info = null;
    try {
        info = await request('GET', collectionPath(collectionId), undefined, options);
    } catch (error) {
        if (error.status !== 404) throw error;
    }
    const items = await listItems(collectionId, body, options);
    let totalCharacters = 0;
    const sources = {};
    const messages = new Set();
    for (const item of items) {
        totalCharacters += item.text.length;
        const source = item.metadata?.embeddingSource || 'unknown';
        sources[source] = (sources[source] || 0) + 1;
        if (item.metadata?.originalMessageHash !== undefined) messages.add(String(item.metadata.originalMessageHash));
    }
    return {
        chunkCount: items.length,
        totalPoints: info?.result?.points_count || 0,
        totalCharacters,
        totalTokens: Math.ceil(totalCharacters / 4),
        storageSize: 0,
        embeddingDimensions: denseDimension(info),
        avgChunkSize: items.length ? Math.round(totalCharacters / items.length) : 0,
        messageCount: messages.size,
        sources,
        backend: 'qdrant',
    };
}

// ---------------------------------------------------------------------------
// Change numbers and the vectorless change log (Qdrant 1.8+)
// ---------------------------------------------------------------------------

function numberOf(point) {
    const number = point?.payload?.[CHANGE_NUMBER_FIELD];
    return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

function tenantFieldsOf(fields) {
    return Object.fromEntries(TENANT_FIELDS.filter(field => fields?.[field]).map(field => [field, fields[field]]));
}

function recordsOf(collectionId) {
    return { key: RECORD_COLLECTION_FIELD, match: { value: collectionId } };
}

/** Deterministic UUID for a point ID (SHA-256 in the WebView, FNV-1a where SubtleCrypto is absent). */
async function uuidFrom(input) {
    const bytes = new TextEncoder().encode(input);
    let hex;
    if (globalThis.crypto?.subtle?.digest) {
        const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
        hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    } else {
        const parts = [];
        for (let seed = 0; seed < 4; seed++) {
            let hash = (2166136261 ^ Math.imul(seed + 1, 0x9e3779b9)) >>> 0;
            for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
            parts.push(hash.toString(16).padStart(8, '0'));
        }
        hex = parts.join('');
    }
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

async function ensureVectorlessCollection(collectionId, options = {}) {
    try {
        await request('GET', collectionPath(collectionId), undefined, options);
    } catch (error) {
        if (error.status !== 404) throw error;
        try {
            await request('PUT', collectionPath(collectionId), { vectors: {} }, options);
        } catch (createError) {
            if (createError.status !== 409 && !/already exists/i.test(createError.message)) throw createError;
        }
    }
}

async function ensureChangeLog(options = {}) {
    if (changesCollectionReady) return;
    await ensureVectorlessCollection(CHANGES_COLLECTION, options);
    const indexes = [
        [RECORD_COLLECTION_FIELD, 'keyword'],
        [RECORD_KIND_FIELD, 'keyword'],
        [CHANGE_NUMBER_FIELD, 'integer'],
        ...TENANT_FIELDS.map(field => [field, { type: 'keyword', is_tenant: true }]),
    ];
    for (const [field, fieldSchema] of indexes) {
        try {
            await request('PUT', collectionPath(CHANGES_COLLECTION, '/index?wait=true'), {
                field_name: field,
                field_schema: fieldSchema,
            }, options);
        } catch (error) {
            if (error.status !== 409 && !/already exists/i.test(error.message)) throw error;
        }
    }
    changesCollectionReady = true;
}

async function scrollAll(collectionId, filter, withPayload = true, options = {}) {
    const points = [];
    let offset = null;
    try {
        do {
            const response = await request('POST', collectionPath(collectionId, '/points/scroll'), {
                filter,
                limit: 1000,
                with_payload: withPayload,
                with_vector: false,
                ...(offset === null ? {} : { offset }),
            }, options);
            points.push(...(response?.result?.points ?? []));
            offset = response?.result?.next_page_offset ?? null;
        } while (offset !== null);
    } catch (error) {
        if (error.status === 404) return points;
        throw error;
    }
    return points;
}

async function byNumber(collectionId, filter, direction, limit, withPayload = true, options = {}) {
    try {
        const response = await request('POST', collectionPath(collectionId, '/points/scroll'), {
            filter,
            limit,
            with_payload: withPayload,
            with_vector: false,
            order_by: { key: CHANGE_NUMBER_FIELD, direction },
        }, options);
        return response?.result?.points ?? [];
    } catch (error) {
        if (error.status === 404) return [];
        throw error;
    }
}

async function highestNumber(collectionId, filter, options = {}) {
    const [point] = await byNumber(collectionId, filter, 'desc', 1, { include: [CHANGE_NUMBER_FIELD] }, options);
    return numberOf(point);
}

async function prepareChanges(collectionId, options = {}) {
    await ensureChangeLog(options);
    if (changeCounters.has(collectionId)) return;
    // order_by on change_number needs a range index, also on collections made
    // before this route existed. A missing collection has nothing to index.
    try {
        await createPayloadIndexes(collectionId, options);
    } catch (error) {
        if (error.status !== 404) throw error;
    }
    const [inPoints, inRecords] = await Promise.all([
        highestNumber(collectionId, undefined, options),
        highestNumber(CHANGES_COLLECTION, { must: [recordsOf(collectionId)] }, options),
    ]);
    changeCounters.set(collectionId, Math.max(inPoints, inRecords));
}

async function takeNumbers(collectionId, count, options = {}) {
    await prepareChanges(collectionId, options);
    const last = changeCounters.get(collectionId) ?? 0;
    changeCounters.set(collectionId, last + count);
    return Array.from({ length: count }, (_, position) => last + position + 1);
}

async function writeRecords(records, options = {}) {
    if (!records.length) return;
    await ensureChangeLog(options);
    const recordedAt = new Date().toISOString();
    const points = [];
    for (const record of records) {
        points.push({
            id: await uuidFrom(`${recordedAt}\u0000${JSON.stringify(record)}`),
            vector: {},
            payload: { ...record, recorded_at: recordedAt },
        });
    }
    await request('PUT', collectionPath(CHANGES_COLLECTION, '/points?wait=true'), { points }, options);
}

async function pointsDeleted(collectionId, hashes, body, options = {}) {
    const include = ['hash', 'event_id', ...TENANT_FIELDS];
    if (hasTenantFilters(body)) {
        return scrollAll(collectionId, buildFilter(body, collectionId, [{ key: 'hash', match: { any: hashes } }]), { include }, options);
    }
    try {
        const response = await request('POST', collectionPath(collectionId, '/points'), {
            ids: hashes,
            with_payload: { include },
            with_vector: false,
        }, options);
        return response?.result ?? [];
    } catch (error) {
        if (error.status === 404) return [];
        throw error;
    }
}

function recordsFilter(collectionId, filters, after = null) {
    const must = [recordsOf(collectionId)];
    if (after !== null) must.push({ key: CHANGE_NUMBER_FIELD, range: { gt: after } });
    const tenant = tenantFieldsOf(filters);
    if (!Object.keys(tenant).length) return { must };
    return {
        must,
        should: [
            { must: Object.entries(tenant).map(([field, value]) => ({ key: field, match: { value } })) },
            { must: TENANT_FIELDS.map(field => ({ is_empty: { key: field } })) },
        ],
    };
}

async function readChanges(collectionId, filters = {}, { after = null, limit = DEFAULT_CHANGES_PER_READ } = {}, options = {}) {
    if (collectionId === CHANGES_COLLECTION || collectionId === LORE_KEYS_COLLECTION) {
        throw new QdrantRequestError(`${collectionId} is an internal collection; changes are not read from it`, 400);
    }
    if (after !== null && !(Number.isSafeInteger(after) && after >= 0)) {
        throw new QdrantRequestError('after must be a whole number of 0 or more, or left out for a full read', 400);
    }
    if (!(Number.isSafeInteger(limit) && limit >= 1 && limit <= MOST_CHANGES_PER_READ)) {
        throw new QdrantRequestError(`limit must be a whole number from 1 to ${MOST_CHANGES_PER_READ}`, 400);
    }
    if (!baseUrl) throw new QdrantRequestError('Qdrant not initialized');
    if (!supportsChangeNumbers()) {
        return {
            supported: false,
            reason: `Change numbers need Qdrant 1.8 or newer, and this Qdrant's version is ${serverVersion || 'unknown'}.`,
        };
    }
    await prepareChanges(collectionId, options);
    const scope = buildFilter({ filters }, collectionId);
    if (after === null) {
        const points = await scrollAll(collectionId, scope, true, options);
        const inRecords = await highestNumber(CHANGES_COLLECTION, recordsFilter(collectionId, filters), options);
        return {
            supported: true,
            points: points.map(point => ({
                hash: point.payload?.hash,
                text: point.payload?.text || '',
                metadata: point.payload ?? {},
            })),
            removed: [],
            emptied: false,
            cursor: points.reduce((highest, point) => Math.max(highest, numberOf(point)), inRecords),
            hasMore: false,
        };
    }
    const numberMust = { key: CHANGE_NUMBER_FIELD, range: { gt: after } };
    const [points, records] = await Promise.all([
        byNumber(collectionId, { ...scope, must: [...(scope.must ?? []), numberMust] }, 'asc', limit + 1, true, options),
        byNumber(CHANGES_COLLECTION, recordsFilter(collectionId, filters, after), 'asc', limit + 1, true, options),
    ]);
    const changes = [
        ...points.map(point => ({ number: numberOf(point), point })),
        ...records.map(record => ({ number: numberOf(record), record })),
    ].sort((first, second) => first.number - second.number);
    const page = changes.slice(0, limit);
    const lastEmptied = page.findLastIndex(change => change.record?.payload?.[RECORD_KIND_FIELD] === CHANGE_EMPTIED);
    const kept = page.slice(lastEmptied + 1);
    return {
        supported: true,
        points: kept.filter(change => change.point).map(change => ({
            hash: change.point.payload?.hash,
            text: change.point.payload?.text || '',
            metadata: change.point.payload ?? {},
        })),
        removed: kept
            .filter(change => change.record?.payload?.[RECORD_KIND_FIELD] === CHANGE_REMOVED)
            .map(change => ({
                hash: change.record.payload.hash,
                event_id: change.record.payload.event_id,
                [CHANGE_NUMBER_FIELD]: numberOf(change.record),
            })),
        emptied: lastEmptied >= 0,
        cursor: page.length ? page[page.length - 1].number : after,
        hasMore: changes.length > limit,
    };
}

async function recordEmptied(collectionId, body, options = {}) {
    if (!changeNumbersEnabled(collectionId)) return;
    const filters = body?.filters && typeof body.filters === 'object' ? body.filters : body?.filter;
    const tenant = tenantFieldsOf(filters);
    if (hasTenantFilters(body) && !Object.keys(tenant).length) return;
    try {
        await request('GET', collectionPath(collectionId), undefined, options);
    } catch (error) {
        if (error.status === 404) return;
        throw error;
    }
    const [number] = await takeNumbers(collectionId, 1, options);
    await writeRecords([{
        [RECORD_COLLECTION_FIELD]: collectionId,
        [RECORD_KIND_FIELD]: CHANGE_EMPTIED,
        [CHANGE_NUMBER_FIELD]: number,
        ...tenant,
    }], options);
}

// ---------------------------------------------------------------------------
// LoreBase keys and books: vectorless Qdrant collection, one point per entry
// ---------------------------------------------------------------------------

function assertLoreName(value, what) {
    if (typeof value !== 'string' || !value.trim() || value.length > 500) {
        throw new QdrantRequestError(`${what} must be a name of 1 to 500 characters`, 400);
    }
}

async function ensureLoreKeysCollection(options = {}) {
    if (loreKeysCollectionReady) return;
    await ensureVectorlessCollection(LORE_KEYS_COLLECTION, options);
    const indexes = [
        ['user', { type: 'keyword', is_tenant: true }],
        ['book', 'keyword'],
    ];
    for (const [field, fieldSchema] of indexes) {
        try {
            await request('PUT', collectionPath(LORE_KEYS_COLLECTION, '/index?wait=true'), {
                field_name: field,
                field_schema: fieldSchema,
            }, options);
        } catch (error) {
            if (error.status !== 409 && !/already exists/i.test(error.message)) throw error;
        }
    }
    loreKeysCollectionReady = true;
}

function checkedKeyEntries(entries) {
    if (!Array.isArray(entries) || entries.length < 1 || entries.length > 2000) {
        throw new QdrantRequestError('entries must list 1 to 2000 entries', 400);
    }
    return entries.map(entry => {
        const uid = String(entry?.uid ?? '');
        assertLoreName(uid, "An entry's uid");
        const keys = entry?.keys;
        if (!Array.isArray(keys) || keys.length > 200
            || keys.some(key => typeof key !== 'string' || !key.trim() || key.length > 300)) {
            throw new QdrantRequestError(`Entry ${uid}'s keys must be 0 to 200 strings of up to 300 characters`, 400);
        }
        const title = entry?.title;
        if (title === undefined) return { uid, keys };
        if (typeof title !== 'string' || title.length > 2000) {
            throw new QdrantRequestError(`Entry ${uid}'s title must be a string of up to 2000 characters`, 400);
        }
        return { uid, keys, title };
    });
}

async function writeLoreKeys(user, book, entries, options = {}) {
    assertLoreName(user, 'The user');
    assertLoreName(book, 'The book');
    const checked = checkedKeyEntries(entries);
    await ensureLoreKeysCollection(options);
    const writtenAt = new Date().toISOString();
    for (let start = 0; start < checked.length; start += 256) {
        const points = [];
        for (const { uid, keys, title } of checked.slice(start, start + 256)) {
            points.push({
                id: await uuidFrom(`${user}\u0000${book}\u0000${uid}`),
                vector: {},
                payload: { user, book, uid, keys, ...(title === undefined ? {} : { title }), written_at: writtenAt },
            });
        }
        await request('PUT', collectionPath(LORE_KEYS_COLLECTION, '/points?wait=true'), { points }, options);
    }
    return checked.length;
}

async function readLoreKeys(user, books, options = {}) {
    assertLoreName(user, 'The user');
    if (!Array.isArray(books) || books.length > 2000) throw new QdrantRequestError('books must be a list of book names', 400);
    books.forEach(book => assertLoreName(book, 'A book'));
    const found = {
        books: Object.fromEntries(books.map(book => [book, {}])),
        titles: Object.fromEntries(books.map(book => [book, {}])),
    };
    if (!books.length) return found;
    await ensureLoreKeysCollection(options);
    const points = await scrollAll(LORE_KEYS_COLLECTION, {
        must: [
            { key: 'user', match: { value: user } },
            { key: 'book', match: { any: books } },
        ],
    }, { include: ['book', 'uid', 'keys', 'title'] }, options);
    for (const point of points) {
        const { book, uid, keys, title } = point.payload ?? {};
        if (!Object.hasOwn(found.books, book) || !Array.isArray(keys)) continue;
        found.books[book][String(uid)] = keys;
        if (typeof title === 'string') found.titles[book][String(uid)] = title;
    }
    return found;
}

async function deleteLoreKeys(user, books, uids, options = {}) {
    assertLoreName(user, 'The user');
    if (books !== undefined) {
        if (!Array.isArray(books) || !books.length || books.length > 2000) {
            throw new QdrantRequestError('books must list 1 to 2000 book names; leave it out to delete every book', 400);
        }
        books.forEach(book => assertLoreName(book, 'A book'));
    }
    if (uids !== undefined) {
        if (books?.length !== 1) throw new QdrantRequestError('uids must come with books naming the one book that holds them', 400);
        if (!Array.isArray(uids) || !uids.length || uids.length > 2000) {
            throw new QdrantRequestError('uids must list 1 to 2000 entry uids', 400);
        }
        for (const uid of uids) assertLoreName(String(uid), "An entry's uid");
    }
    await ensureLoreKeysCollection(options);
    const must = [{ key: 'user', match: { value: user } }];
    if (books !== undefined) must.push({ key: 'book', match: { any: books } });
    if (uids !== undefined) {
        const ids = [];
        for (const uid of uids) ids.push(await uuidFrom(`${user}\u0000${books[0]}\u0000${String(uid)}`));
        must.push({ has_id: ids });
    }
    const filter = { must };
    const counted = await request('POST', collectionPath(LORE_KEYS_COLLECTION, '/points/count'), { filter, exact: true }, options);
    await request('POST', collectionPath(LORE_KEYS_COLLECTION, '/points/delete?wait=true'), { filter }, options);
    return counted?.result?.count ?? 0;
}

async function facetValues(collectionId, key, filter, options = {}) {
    try {
        const response = await request('POST', collectionPath(collectionId, '/facet'), {
            key,
            ...(filter ? { filter } : {}),
            limit: 10000,
            exact: true,
        }, options);
        return response?.result?.hits ?? [];
    } catch (error) {
        if (error.status === 404 || /facet/i.test(error.message)) return null;
        throw error;
    }
}

async function keyCountsByBook(user, options = {}) {
    await ensureLoreKeysCollection(options);
    const hits = await facetValues(LORE_KEYS_COLLECTION, 'book', { must: [{ key: 'user', match: { value: user } }] }, options);
    if (hits) {
        return hits.filter(hit => (hit.count ?? 0) > 0).map(hit => ({ book: String(hit.value), entryCount: hit.count }));
    }
    // A Qdrant without facet still answers with a scroll over the user's keys.
    const points = await scrollAll(LORE_KEYS_COLLECTION, { must: [{ key: 'user', match: { value: user } }] }, { include: ['book'] }, options);
    const counts = new Map();
    for (const point of points) {
        const book = point.payload?.book;
        if (typeof book === 'string') counts.set(book, (counts.get(book) ?? 0) + 1);
    }
    return [...counts].map(([book, entryCount]) => ({ book, entryCount }));
}

function loreBaseAccountSegment(handle) {
    return String(handle).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
}

async function bookTenantsIn(collectionId, prefix, existing, options = {}) {
    if (!existing.has(collectionId)) return [];
    const hits = await facetValues(collectionId, 'content_type', undefined, options) ?? [];
    const tenants = hits
        .filter(hit => (hit.count ?? 0) > 0)
        .map(hit => String(hit.value))
        .filter(tenant => tenant.startsWith(prefix));
    const described = [];
    for (const tenant of tenants) {
        const filter = buildFilter({ filter: { must: [{ key: 'content_type', match: { value: tenant } }] } }, collectionId);
        const response = await request('POST', collectionPath(collectionId, '/points/scroll'), {
            filter,
            limit: 1,
            with_payload: { include: ['lorebookName', 'embeddingSource', 'embeddingModel'] },
            with_vector: false,
        }, options);
        const sample = response?.result?.points?.[0]?.payload ?? {};
        described.push({
            collection: collectionId,
            tenant,
            book: typeof sample.lorebookName === 'string' ? sample.lorebookName : null,
            pointCount: hits.find(hit => String(hit.value) === tenant)?.count ?? 0,
            embeddingSource: sample.embeddingSource || 'unknown',
            embeddingModel: sample.embeddingModel || '',
        });
    }
    return described;
}

async function listLoreBooks(user, options = {}) {
    assertLoreName(user, 'The user');
    const keys = await keyCountsByBook(user, options);
    const listed = await request('GET', '/collections', undefined, options);
    const existing = new Set((listed?.result?.collections ?? []).map(collection => collection.name));
    const segment = loreBaseAccountSegment(user);
    const prefix = `vf_lorebase_qdrant_${segment}_`;
    const accountCollection = `vf_lorebase_${segment}`;
    const vectors = [
        ...await bookTenantsIn(accountCollection, prefix, existing, options),
        ...await bookTenantsIn(MULTITENANCY_COLLECTION, prefix, existing, options),
    ];
    return { keys, vectors };
}

function loreUserFrom(body) {
    return body?.user || globalThis.SillyTavern?.getContext?.()?.name1 || '';
}

/** Return Qdrant collections for the built-in /collections aggregation. */
export async function getBuiltinQdrantCollections() {
    const names = await getCollections();
    const collections = [];
    for (const id of names.filter(name => name !== CHANGES_COLLECTION && name !== LORE_KEYS_COLLECTION)) {
        const items = await listItems(id, {});
        collections.push({
            id,
            source: items[0]?.metadata?.embeddingSource || 'unknown',
            backend: 'qdrant',
            chunkCount: items.length,
            modelCount: new Set(items.map(item => item.metadata?.embeddingModel).filter(Boolean)).size,
        });
    }
    return collections;
}

async function keyStatus() {
    const { secret_state } = await import('../../../../../../secrets.js');
    const state = secret_state?.api_key_qdrant;
    return success({ set: Array.isArray(state) && state.length > 0, masked: '' });
}

function parseBody(init) {
    if (!init?.body) return {};
    try {
        return typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    } catch {
        throw new QdrantRequestError('invalid JSON body', 400);
    }
}

async function execute(callback) {
    try {
        return await callback();
    } catch (error) {
        const status = error.status === 400 || error.status === 403 || error.status === 404 || error.status === 501
            ? error.status
            : 500;
        return failure(status, error.message);
    }
}

/**
 * Handles one Similharity request, or returns null when it is not Qdrant-owned.
 * The caller converts {status, body} into its synthetic Response contract.
 */
export async function handleBuiltinQdrant(path, init = {}) {
    const method = String(init.method || 'GET').toUpperCase();
    const qdrantManagement = path === `${PLUGIN_PREFIX}/backend/init/qdrant`
        || path === `${PLUGIN_PREFIX}/backend/health/qdrant`
        || path === `${PLUGIN_PREFIX}/qdrant/key-status`;
    const chunkMatch = path.match(/^\/api\/plugins\/similharity\/chunks\/(-?\d+)(\/text|\/metadata)?(?:\?(.*))?$/);
    const fixedChunkRoutes = new Set([
        '/chunks/insert', '/chunks/list', '/chunks/query', '/chunks/delete', '/chunks/purge',
        '/chunks/stats', '/chunks/collection-metadata', '/chunks/ensure-eventbase-indexes',
        '/chunks/hybrid-query', '/chunks/hybrid-query-rerank', '/chunks/changes',
    ]);
    const lorebaseRoutes = new Set([
        '/lorebase/books', '/lorebase/keys/read', '/lorebase/keys/write', '/lorebase/keys/delete',
    ]);
    const route = path.startsWith(PLUGIN_PREFIX) ? path.slice(PLUGIN_PREFIX.length) : '';
    if (!qdrantManagement && !lorebaseRoutes.has(route) && !chunkMatch && !fixedChunkRoutes.has(route)) return null;

    let body;
    try {
        body = parseBody(init);
    } catch (error) {
        return failure(400, error.message);
    }
    let query = {};
    if (chunkMatch) {
        const params = new URLSearchParams(chunkMatch[3] || '');
        query = Object.fromEntries(params.entries());
        if (params.get('filters')) {
            try { query.filters = JSON.parse(params.get('filters')); } catch { return failure(400, 'invalid filters JSON'); }
        }
    }
    const isHybrid = route === '/chunks/hybrid-query' || route === '/chunks/hybrid-query-rerank';
    const isIndexBackfill = route === '/chunks/ensure-eventbase-indexes' && !body.backend && !!baseUrl;
    const isChunkRead = chunkMatch && !chunkMatch[2];
    const routeBackend = isChunkRead ? query.backend : body.backend;
    if (!qdrantManagement && !lorebaseRoutes.has(route) && !isHybrid && !isIndexBackfill && routeBackend !== 'qdrant') {
        return null;
    }
    if (lorebaseRoutes.has(route) && method !== 'POST') return failure(405, 'POST required');
    return execute(async () => {
        if (path === `${PLUGIN_PREFIX}/backend/init/qdrant`) {
            if (method !== 'POST') return failure(405, 'POST required');
            await initialize(body);
            return success({ message: 'Qdrant initialized' });
        }
        if (path === `${PLUGIN_PREFIX}/backend/health/qdrant`) {
            try {
                await request('GET', '/collections', undefined, { retries: 0 });
                return success({ backend: 'qdrant', healthy: true, message: 'Qdrant connected' });
            } catch {
                return success({ backend: 'qdrant', healthy: false, message: 'Qdrant not available' });
            }
        }
        if (path === `${PLUGIN_PREFIX}/qdrant/key-status`) return keyStatus();

        const collectionId = isChunkRead ? query.collectionId : body.collectionId;
        if (!lorebaseRoutes.has(route) && !collectionId) return failure(400, 'collectionId is required');

        if (chunkMatch) {
            const hash = chunkMatch[1];
            const suffix = chunkMatch[2];
            if (!suffix && method === 'GET') {
                const chunk = await getItem(collectionId, hash, query, { signal: init.signal });
                return chunk ? success({ chunk }) : failure(404, 'Chunk not found');
            }
            if (suffix === '/metadata' && method === 'PATCH') {
                if (!body.metadata || typeof body.metadata !== 'object') return failure(400, 'metadata is required');
                await updateMetadata(collectionId, hash, body.metadata, body, { signal: init.signal });
                return success({ backend: 'qdrant', hash, metadata: body.metadata });
            }
            if (suffix === '/text' && method === 'PATCH') {
                const updated = await updateText(collectionId, hash, body, { signal: init.signal });
                return success({ backend: 'qdrant', ...updated });
            }
            return failure(405, `${method} not supported for this chunk route`);
        }

        switch (route) {
            case '/chunks/insert':
                await insertVectors(collectionId, body.items, body, { signal: init.signal });
                return success({ backend: 'qdrant', collectionId, inserted: body.items.length });
            case '/chunks/list': {
                const all = await listItems(collectionId, body, { signal: init.signal });
                const offset = Math.max(0, Number(body.offset) || 0);
                const limit = Math.max(0, Number(body.limit) || 0);
                const items = limit > 0 ? all.slice(offset, offset + limit) : all.slice(offset);
                return success({ backend: 'qdrant', collectionId, items, total: all.length, offset, limit, hasMore: limit > 0 && offset + limit < all.length });
            }
            case '/chunks/query': {
                const { results, queryMs } = await queryCollection(collectionId, body, { signal: init.signal });
                return success({ backend: 'qdrant', collectionId, count: results.length, results, timings: { embedMs: null, queryMs } });
            }
            case '/chunks/delete':
                await deleteVectors(collectionId, body.hashes, body, { signal: init.signal });
                return success({ backend: 'qdrant', collectionId, deleted: body.hashes.length });
            case '/chunks/purge':
                await recordEmptied(collectionId, body, { signal: init.signal });
                if (hasTenantFilters(body)) {
                    await request('POST', collectionPath(collectionId, '/points/delete?wait=true'), {
                        filter: buildFilter(body, collectionId),
                    }, { signal: init.signal });
                } else {
                    try {
                        await request('DELETE', collectionPath(collectionId), undefined, { signal: init.signal });
                    } catch (error) {
                        if (error.status !== 404) throw error;
                    }
                }
                return success({ backend: 'qdrant', collectionId, message: `Collection ${collectionId} purged` });
            case '/chunks/stats':
                return success({ backend: 'qdrant', collectionId, stats: await getStats(collectionId, body, { signal: init.signal }) });
            case '/chunks/collection-metadata':
                return success({ payload: await getCollectionMetadata(collectionId, { signal: init.signal }), supported: true });
            case '/chunks/ensure-eventbase-indexes':
                await createPayloadIndexes(collectionId, { signal: init.signal });
                return success({ ensured: true, collectionId });
            case '/chunks/hybrid-query': {
                const { results, queryMs } = await hybridQuery(collectionId, body, { signal: init.signal });
                return success({ backend: 'qdrant', collectionId, count: results.length, results, timings: { embedMs: null, queryMs } });
            }
            case '/chunks/hybrid-query-rerank': {
                const { results, queryMs } = await hybridQueryWithRerank(collectionId, body, { signal: init.signal });
                return success({ backend: 'qdrant', collectionId, count: results.length, rerankApplied: true, results, timings: { embedMs: null, queryMs } });
            }
            case '/chunks/changes': {
                const changes = await readChanges(collectionId, body.filters ?? {}, {
                    after: body.after ?? null,
                    limit: body.limit ?? DEFAULT_CHANGES_PER_READ,
                }, { signal: init.signal });
                return success({ backend: 'qdrant', collectionId, ...changes });
            }
            case '/lorebase/books':
                return success(await listLoreBooks(loreUserFrom(body), { signal: init.signal }));
            case '/lorebase/keys/read': {
                const { books, titles } = await readLoreKeys(loreUserFrom(body), body.books, { signal: init.signal });
                return success({ books, titles });
            }
            case '/lorebase/keys/write': {
                const written = await writeLoreKeys(loreUserFrom(body), body.book, body.entries, { signal: init.signal });
                return success({ written });
            }
            case '/lorebase/keys/delete': {
                const deleted = await deleteLoreKeys(loreUserFrom(body), body.books, body.uids, { signal: init.signal });
                return success({ deleted });
            }
            default:
                return failure(404, `builtin Qdrant: no route for ${path}`);
        }
    });
}
