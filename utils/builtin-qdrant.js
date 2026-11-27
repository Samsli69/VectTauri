/**
 * Direct Qdrant REST adapter for the built-in Similharity transport.
 *
 * Ported from VectFox's Similharity-Plugin/qdrant-backend.js. The Node plugin
 * is not available in TauriTavern, so the WebView performs the same Qdrant
 * operations itself. Standard/Vectra requests never enter this module.
 */

const PLUGIN_PREFIX = '/api/plugins/similharity';
const MULTITENANCY_COLLECTION = 'vecttauri_main';
const SENTINEL_POINT_TYPE = '_vecttauri_meta';
const SENTINEL_FLAG_KEY = '_vecttauri_sentinel';
const SENTINEL_ID = '00000000-0000-0000-0000-0000feedf00d';
const REQUEST_TIMEOUT_MS = 60_000;

let baseUrl = null;
let apiKey = null;
let serverVersion = null;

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
            const text = await response.text();
            if (!response.ok) {
                let detail = text || response.statusText;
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

async function readCloudApiKey() {
    const { findSecret } = await import('../../../../secrets.js');
    return await findSecret('api_key_qdrant');
}

async function initialize(config = {}) {
    const cloudUrl = String(config.url || '').trim().replace(/\/+$/, '');
    const host = String(config.host || '127.0.0.1').trim();
    const port = Number(config.port || 6333);
    if (!cloudUrl && (!host || !Number.isInteger(port) || port < 1 || port > 65535)) {
        throw new QdrantRequestError('A valid Qdrant host and port are required', 400);
    }

    let resolvedKey = config.apiKey || null;
    if (cloudUrl && !resolvedKey) {
        resolvedKey = await readCloudApiKey();
        if (!resolvedKey) {
            throw new QdrantRequestError(
                'Qdrant Cloud API key is unavailable to the WebView. Enable "Allow Keys Exposure" in TauriTavern Settings, then retry.',
                403,
            );
        }
    }

    baseUrl = cloudUrl || `http://${host}:${port}`;
    apiKey = resolvedKey;
    serverVersion = null;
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
    const points = items.map(item => {
        const hash = normalizePointId(item.hash);
        return {
            id: hash,
            vector: body.nativeSparse && item.sparseVector
                ? { '': item.vector, text_sparse: item.sparseVector }
                : item.vector,
            payload: {
                ...(item.metadata || {}),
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
    const selector = hasTenantFilters(body)
        ? { filter: buildFilter(body, collectionId, [{ key: 'hash', match: { any: numericHashes } }]) }
        : { points: numericHashes };
    await request('POST', collectionPath(collectionId, '/points/delete?wait=true'), selector, options);
}

async function updateMetadata(collectionId, hash, metadata, body, options = {}) {
    const numericHash = normalizePointId(hash);
    const selector = hasTenantFilters(body)
        ? { filter: buildFilter(body, collectionId, [{ key: 'hash', match: { value: numericHash } }]) }
        : { points: [numericHash] };
    await request('POST', collectionPath(collectionId, '/points/payload?wait=true'), {
        payload: metadata,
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

    const { getStringHash } = await import('../../../../utils.js');
    const oldHash = normalizePointId(hash);
    const newHash = normalizePointId(getStringHash(body.text));
    const named = !!existing.vector && !Array.isArray(existing.vector);
    let sparseVector = body.sparseVector;
    if (named && !sparseVector) {
        const { encodeSparseVector } = await import('../core/sparse-vector-encoder.js');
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
    const results = (response?.result?.points || []).map(point => ({
        hash: point.payload?.hash,
        text: point.payload?.text || '',
        score: point.score,
        metadata: point.payload || {},
        nativeSparse: true,
        fusionMethod: 'rrf',
    }));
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
    const results = (response?.result?.points || []).map(point => ({
        hash: point.payload?.hash,
        text: point.payload?.text || '',
        score: point.score,
        formulaScore: point.score,
        metadata: point.payload || {},
        nativeSparse: true,
        rerankApplied: true,
        fusionMethod: 'rrf',
    }));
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

/** Return Qdrant collections for the built-in /collections aggregation. */
export async function getBuiltinQdrantCollections() {
    const names = await getCollections();
    const collections = [];
    for (const id of names) {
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
    const { findSecret, secret_state } = await import('../../../../secrets.js');
    const state = secret_state?.api_key_qdrant;
    if (Array.isArray(state) && state.length > 0) return success({ set: true, masked: '********' });
    const value = await findSecret('api_key_qdrant');
    return success({ set: !!value, masked: value ? '********' : '' });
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
        '/chunks/hybrid-query', '/chunks/hybrid-query-rerank',
    ]);
    const route = path.startsWith(PLUGIN_PREFIX) ? path.slice(PLUGIN_PREFIX.length) : '';
    if (!qdrantManagement && !chunkMatch && !fixedChunkRoutes.has(route)) return null;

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
    if (!qdrantManagement && !isHybrid && !isIndexBackfill && routeBackend !== 'qdrant') {
        return null;
    }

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
        if (!collectionId) return failure(400, 'collectionId is required');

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
            default:
                return failure(404, `builtin Qdrant: no route for ${path}`);
        }
    });
}
