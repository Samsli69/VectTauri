/**
 * Direct Qdrant REST adapter for the built-in Similharity transport.
 *
 * Ported from VectFox's Similharity-Plugin-Dev/qdrant-backend.js (and
 * qdrant-changes.js, lorebase-books.js, lorebase-keys.js). The Node plugin
 * is not available in TauriTavern, so the WebView performs the same Qdrant
 * operations itself. Standard/Vectra requests never enter this module.
 */

import { log } from '../../sillytavern/log.js';
import { readResponseBody, redactKeyMaterial } from '../../shared/server-error-text.js';
import { sha256 } from '../../shared/sha256.js';
import { assertSendableHeaders, formatError, serverFailureText } from './builtin-safety.js';
import { createCollectionWriteOrder, itemsStillToWrite, TENANT_FIELDS } from './builtin-write-order.js';
import { canEmbedInWebView, embedSingleInWebView, embedTextsInWebView } from './builtin-embedding.js';
import { KEY_SLOTS, canKeepBuiltinKeys, hasBuiltinKey, resolveQdrantApiKey } from './builtin-credentials.js';
import { waitUnlessAborted } from '../../shared/abortable-wait.js';
import { COLLECTION_PREFIXES } from '../../shared/collection-ids.js';
import { invalidateCollectionMetadata } from './tokenizer-lock.js';

const PLUGIN_PREFIX = '/api/plugins/similharity';
const MULTITENANCY_COLLECTION = 'vecttauri_main';
const TENANT_FIELD = 'content_type';
const TENANTS_ANY_FILTER = `${TENANT_FIELD}_any`;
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
const DEFAULT_CHANGES_PER_READ = 100;
const MOST_CHANGES_PER_READ = 1000;
const TENANT_FACET_LIMIT = 10000;
const UUID_FORMAT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_SAVED_MARK = '********';

let baseUrl = null;
let apiKey = null;
let serverVersion = null;
const changeCounters = new Map();
const tenantIndexed = new Set();
const readyChangeLogs = new Set();
const checkedChangeCollections = new Set();
let loreKeysCollectionReady = false;
const writeOrder = createCollectionWriteOrder();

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

/**
 * The wire shape of an encoded sparse vector (Lot B T7 fix round): the
 * encoder's `tokenizerMode` is an internal stamp for this module's sentinel,
 * never part of the Qdrant REST payload — exactly {indices, values} goes out.
 */
function _sparseVectorForWire(sparseVector) {
    if (!sparseVector) return sparseVector;
    return { indices: sparseVector.indices, values: sparseVector.values };
}

function failure(status, message) {
    return result(status, { success: false, error: String(message || 'Unknown Qdrant error') });
}

function parseCollectionName(collectionName) {
    if (!collectionName || typeof collectionName !== 'string') return collectionName;
    if (collectionName.startsWith('qdrant:')) return collectionName.substring(7);
    const colon = collectionName.indexOf(':');
    if (colon !== -1) return collectionName.slice(colon + 1);
    return collectionName;
}

function collectionPath(collectionId, suffix = '') {
    return `/collections/${encodeURIComponent(parseCollectionName(collectionId))}${suffix}`;
}

function qdrantWriteKey(collectionId) {
    return JSON.stringify(['qdrant', parseCollectionName(collectionId)]);
}

function assertNotInternalCollection(collectionId) {
    const resolved = parseCollectionName(collectionId);
    if (resolved === CHANGES_COLLECTION || resolved === LORE_KEYS_COLLECTION) {
        throw new QdrantRequestError(
            `${resolved} is an internal collection; chunk routes cannot read or modify it`,
            400,
        );
    }
    return resolved;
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

// The fusion constant stays Qdrant's own (2), as with VectFox's plugin: the RRF K box belongs to Standard's hybrid and
// is hidden on Qdrant, so the rrfK a request carries is not sent on.
const RRF_QUERY = Object.freeze({ fusion: 'rrf' });

function resolveWithPayload(value) {
    if (value === false) return false;
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object' && ('include' in value || 'exclude' in value)) {
        return value;
    }
    return true;
}

function isExternalUrl(url) {
    if (!/^https?:\/\//i.test(url)) return false;
    const origin = globalThis.window?.location?.origin;
    if (!origin) return true;
    try {
        // Compare parsed origins, not prefixes: "http://127.0.0.1:3080.attacker.tld" starts with the page origin
        // "http://127.0.0.1:3080" but is another host, so a prefix match would send it the Qdrant api-key outside
        // the guarded fallback.
        return new URL(url).origin !== origin;
    } catch {
        return true;
    }
}

/**
 * The host's `/proxy/<URL>` route (TauriTavern 2.5+): the page asks its own origin and the host asks `target` from the
 * Rust side, so a Qdrant server that refuses the WebView origin still answers. The target URL is encoded once so its
 * path and query string cannot alter the route, and `redirect: 'error'` keeps the page from following any redirect the
 * proxy answers: the host follows same-origin redirects only and hands a cross-origin 3xx back as a failure, so the
 * api-key header reaches no other origin.
 */
function hostProxyUrl(target) {
    return `/proxy/${encodeURIComponent(target)}`;
}

/** Whether the page runs in the TauriTavern host whose `/proxy/<URL>` route can serve external Qdrant requests. */
function hasHostProxy() {
    return Boolean(globalThis.window?.__TAURITAVERN__);
}

function getTauriHttpFetch() {
    const tauriFetch = globalThis.window?.__TAURI__?.http?.fetch;
    if (typeof tauriFetch === 'function') return tauriFetch;
    return null;
}

async function fetchQdrant(url, init) {
    try {
        return await fetch(url, init);
    } catch (error) {
        if (!(error instanceof TypeError || error?.name === 'TypeError') || !isExternalUrl(url)) throw error;
        // The WebView's fetch throws the same TypeError for a refused redirect as for a host it may not reach, so
        // this request may be the one a redirect was refused for. TauriTavern's host route answers from its own side
        // and the page refuses to follow its redirect answer; where an older host exposes no route but exposes the
        // native fetch, that fetch is told to follow none (tauri-plugin-http's maxRedirections): a redirect then
        // comes back as its 3xx answer, which request() reports as a failure. Either way the api-key header goes to
        // no other host.
        if (hasHostProxy()) {
            try {
                return await fetch(hostProxyUrl(url), { ...init, redirect: 'error' });
            } catch (proxyError) {
                // A host that refuses the route (or an older one without it) still has its native fetch where exposed.
                const nativeFetch = getTauriHttpFetch();
                if (nativeFetch) return await nativeFetch(url, { ...init, maxRedirections: 0 });
                throw proxyError;
            }
        }
        const nativeFetch = getTauriHttpFetch();
        if (nativeFetch) return await nativeFetch(url, { ...init, maxRedirections: 0 });
        throw error;
    }
}

function changeNumbersEnabled(collectionId) {
    const resolved = parseCollectionName(collectionId);
    return !!baseUrl && supportsChangeNumbers()
        && resolved !== CHANGES_COLLECTION && resolved !== LORE_KEYS_COLLECTION;
}

function normalizePointId(hash) {
    const value = typeof hash === 'string' && /^\d+$/.test(hash) ? Number(hash) : hash;
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new QdrantRequestError(`Invalid Qdrant point id/hash: ${JSON.stringify(hash)}`, 400);
    }
    return value;
}

function pointIdOf(item) {
    if (item?.id === undefined || item?.id === null) {
        return normalizePointId(item?.hash);
    }
    if (Number.isSafeInteger(item.id) && item.id >= 0) return item.id;
    if (typeof item.id === 'string' && UUID_FORMAT.test(item.id)) return item.id;
    throw new QdrantRequestError(
        `Point ID ${JSON.stringify(item.id)} is neither a whole number nor a UUID, so nothing was stored.`,
        400,
    );
}

function isMissingCollectionError(error) {
    return error?.status === 404 || /\bfailed: 404\b/.test(error?.message ?? '');
}

function isAlreadyExistsError(error) {
    return error?.status === 409 || Boolean(error?.message?.includes('409') || /already exists/i.test(error?.message ?? ''));
}

/**
 * The error for a request Qdrant gave no answer to, in the shape of every failed request's message, naming where the
 * shim looked for Qdrant: "Qdrant <method> <endpoint> failed: no answer from Qdrant at <URL> ...". VectTauri reads this
 * shape to tell the user that Qdrant itself failed (qdrant-failure.js).
 */
function noAnswerError(method, endpoint, error, isTimedOut) {
    const why = isTimedOut ? `within ${REQUEST_TIMEOUT_MS / 1000} s` : `(${formatError(error)})`;
    return new QdrantRequestError(`Qdrant ${method} ${endpoint} failed: no answer from Qdrant at ${baseUrl} ${why}`);
}

async function request(method, endpoint, body = undefined, { signal = null, retries = 3, extraHeaders = null } = {}) {
    if (!baseUrl) throw new QdrantRequestError('Qdrant not initialized');
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers['api-key'] = apiKey;
    if (extraHeaders) {
        const reserved = new Set(Object.keys(headers).map(name => name.toLowerCase()));
        for (const [name, value] of Object.entries(extraHeaders)) {
            if (!reserved.has(name.toLowerCase())) headers[name] = value;
        }
    }
    assertSendableHeaders(headers, 'Qdrant');

    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
        const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
        const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
        try {
            const response = await fetchQdrant(`${baseUrl}${endpoint}`, {
                method,
                headers,
                body: body === undefined ? undefined : JSON.stringify(body),
                signal: requestSignal,
                // WebView Fetch turns redirect:'manual' into an opaque redirect with no
                // readable Location header, so redirect:'error' is the safest WebView guard
                // against leaking the api-key header across hosts.
                redirect: 'error',
            });
            const text = await readResponseBody(response);
            if (!response.ok) {
                let detail = '';
                if (response.status === 401 || response.status === 403) {
                    detail = serverFailureText({
                        status: response.status,
                        statusText: response.statusText,
                        reply: text,
                    });
                } else {
                    detail = redactKeyMaterial(text) || response.statusText;
                    try {
                        const parsed = text ? JSON.parse(text) : {};
                        const parsedMsg = parsed.status?.error || parsed.error || parsed.message;
                        if (parsedMsg) detail = redactKeyMaterial(parsedMsg);
                    } catch {
                        // Qdrant's plain-text error is already the useful detail.
                    }
                    if (!detail && (response.status === 429 || response.status >= 500)) {
                        detail = serverFailureText({
                            status: response.status,
                            statusText: response.statusText,
                            reply: text,
                        });
                    }
                }
                const message = (response.status === 401 || response.status === 403) && detail
                    ? `Qdrant ${method} ${endpoint} failed: ${detail}`
                    : `Qdrant ${method} ${endpoint} failed: ${response.status} ${detail}`;
                const error = new QdrantRequestError(message, response.status);
                if ((response.status === 429 || response.status >= 500) && attempt < retries) {
                    lastError = error;
                    // A caller who stops during the backoff hears it at once, instead of waiting out the delay and
                    // running again; the wait resolves on abort and throwIfAborted throws the signal's reason.
                    await waitUnlessAborted(Math.min(1000 * 2 ** attempt, 10_000), signal);
                    signal?.throwIfAborted();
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
            if (signal?.aborted) throw error;
            // The time limit passing is Qdrant giving no answer; the caller hears it in the shape it reads
            // (qdrant-failure.js), as Similharity 4.0.5 words it.
            if (timeout.aborted) throw noAnswerError(method, endpoint, error, true);
            if (attempt < retries) {
                lastError = error;
                await waitUnlessAborted(Math.min(1000 * 2 ** attempt, 10_000), signal);
                signal?.throwIfAborted();
                continue;
            }
            throw noAnswerError(method, endpoint, error, false);
        }
    }
    throw lastError;
}

const INDEX_CONFIGS = [
    { field: TENANT_FIELD, schema: { type: 'keyword', is_tenant: true } },
    { field: 'type', schema: { type: 'keyword', is_tenant: true } },
    { field: 'sourceId', schema: { type: 'keyword', is_tenant: true } },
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
    { field: CHANGE_NUMBER_FIELD, schema: 'integer' },
    { field: 'should_persist', schema: 'bool' },
    { field: 'characters', schema: 'keyword' },
    { field: 'locations', schema: 'keyword' },
    { field: 'factions', schema: 'keyword' },
    { field: 'concepts', schema: 'keyword' },
    { field: 'items', schema: 'keyword' },
    { field: 'event_type', schema: 'keyword' },
];

function isIndexAsConfigured(reported, schema) {
    if (!reported) return false;
    const configuredType = typeof schema === 'object' ? schema.type : schema;
    if (reported.data_type && reported.data_type !== configuredType) return false;
    const isTenantField = typeof schema === 'object' && schema.is_tenant === true;
    return !isTenantField || reported.params?.is_tenant === true;
}

/**
 * Whether Qdrant answered a payload index request by refusing that one index: a 4xx answer about the request itself.
 * Not a refusal, so it goes up to the caller: no answer at all (network error, time limit, abort: no status), a 5xx
 * left after request()'s retries, 401/403 (the key is refused, not the index), 404 (the collection is gone), 408/499 (a
 * time limit, Qdrant's or a proxy's) and 429 (Qdrant is busy), and a 4xx in which Qdrant reports its own "Service internal error", as it does with a 400 for
 * damaged storage (qdrant-failure.js). 409 "already exists" is handled before this is asked.
 */
function isRefusedIndexError(error) {
    const status = error?.status ?? 0;
    return status >= 400 && status < 500 && ![401, 403, 404, 408, 429, 499].includes(status)
        && !/Service internal error/i.test(error?.message ?? '');
}

/**
 * Makes every payload index in `configs` that the collection lacks or holds with another schema. An index Qdrant
 * refuses is logged as a warning and the pass goes on with the other fields, as the Similharity plugin does, so one
 * field Qdrant will not index neither leaves the later fields unindexed nor fails the write that asked for the pass.
 * Returns false when the collection does not exist, true once the pass is done.
 */
async function diffPayloadIndexes(collectionId, configs, { wait = false, ...options } = {}) {
    const resolved = parseCollectionName(collectionId);
    let payloadSchema = null;
    try {
        const info = await request('GET', collectionPath(resolved), undefined, options);
        payloadSchema = info?.result?.payload_schema || {};
    } catch (error) {
        if (isMissingCollectionError(error)) return false;
        payloadSchema = null;
    }

    const suffix = wait ? '/index?wait=true' : '/index';
    for (const { field, schema } of configs) {
        if (payloadSchema && isIndexAsConfigured(payloadSchema[field], schema)) continue;
        try {
            await request('PUT', collectionPath(resolved, suffix), {
                field_name: field,
                field_schema: schema,
            }, options);
        } catch (error) {
            if (isAlreadyExistsError(error)) continue;
            if (!isRefusedIndexError(error)) throw error;
            log.warn(`[builtin] Qdrant refused the payload index on "${field}" in ${resolved}, so filters on it run unindexed: ${error.message}`);
        }
    }
    return true;
}

/**
 * Runs the payload index pass over every field in INDEX_CONFIGS. A finished pass counts the collection as checked, so
 * prepareChanges does not run it again, also when ensureCollection has just run it for a new collection.
 */
async function createPayloadIndexes(collectionId, options = {}) {
    const isDone = await diffPayloadIndexes(collectionId, INDEX_CONFIGS, options);
    if (isDone) checkedChangeCollections.add(`${baseUrl}\u0000${parseCollectionName(collectionId)}`);
    return isDone;
}

async function ensurePayloadIndexes(collectionId, options = {}) {
    try {
        await createPayloadIndexes(collectionId, options);
    } catch {
        // Non-fatal startup backfill: missing or unready collections are skipped.
    }
}

async function ensureTenantIndex(collectionId, options = {}) {
    const resolved = parseCollectionName(collectionId);
    const key = `${baseUrl}\u0000${resolved}`;
    if (tenantIndexed.has(key)) return;
    try {
        await request('PUT', collectionPath(resolved, '/index?wait=true'), {
            field_name: TENANT_FIELD,
            field_schema: { type: 'keyword', is_tenant: true },
        }, options);
    } catch (error) {
        if (!isAlreadyExistsError(error)) throw error;
    }
    tenantIndexed.add(key);
}

async function initialize(config = {}) {
    const cloudUrl = String(config.url || '').trim().replace(/\/+$/, '');
    const host = String(config.host || '127.0.0.1').trim();
    const port = Number(config.port || 6333);
    if (!cloudUrl && (!host || !Number.isInteger(port) || port < 1 || port > 65535)) {
        throw new QdrantRequestError('A valid Qdrant host and port are required', 400);
    }

    let resolvedKey = config.apiKey || null;
    if (cloudUrl && !resolvedKey && canKeepBuiltinKeys()) {
        resolvedKey = (await resolveQdrantApiKey()) || null;
    }
    if (cloudUrl && !resolvedKey) {
        throw new QdrantRequestError(
            'Qdrant Cloud needs its API key. Paste the key in the Qdrant key box on the Core page, then try again.',
            403,
        );
    }

    baseUrl = cloudUrl || `http://${host}:${port}`;
    apiKey = resolvedKey;
    serverVersion = null;
    changeCounters.clear();
    tenantIndexed.clear();
    readyChangeLogs.clear();
    checkedChangeCollections.clear();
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
        serverVersion = null;
    }

    await ensurePayloadIndexes(MULTITENANCY_COLLECTION);
    const collections = await getCollections();
    const ensured = new Set([MULTITENANCY_COLLECTION]);
    for (const collectionName of collections || []) {
        const storedName = parseCollectionName(collectionName);
        if (ensured.has(storedName)) continue;
        ensured.add(storedName);
        await ensurePayloadIndexes(storedName);
    }
}

async function getCollections() {
    if (!baseUrl) return [];
    const response = await request('GET', '/collections');
    return (response?.result?.collections?.map(collection => collection.name) || [])
        .filter(name => name !== CHANGES_COLLECTION && name !== LORE_KEYS_COLLECTION);
}

function denseDimension(info) {
    const vectors = info?.result?.config?.params?.vectors;
    return vectors?.size ?? vectors?.['']?.size ?? 0;
}

/** Whether an existing collection's schema names the text_sparse vector this module upserts into. */
function hasSparseTextVector(info) {
    const sparseVectors = info?.result?.config?.params?.sparse_vectors;
    return Boolean(sparseVectors && typeof sparseVectors === 'object' && Object.hasOwn(sparseVectors, 'text_sparse'));
}

/**
 * The refusal for an existing collection made before VectFox stored sparse (BM25) vectors: Qdrant refuses a named
 * text_sparse vector it does not know, so the insert stops before any write with what to do instead.
 */
function missingSparseTextVectorError(collection) {
    return new QdrantRequestError(
        `Keyword search: the Qdrant collection "${collection}" was made before VectFox stored sparse (BM25) vectors, so it has no "text_sparse" vector. Nothing was stored. Delete this collection and vectorize it again.`,
        400,
    );
}

async function ensureCollection(collectionId, vectorSize, nativeSparse, options = {}) {
    const resolved = parseCollectionName(collectionId);
    const collections = await request('GET', '/collections', undefined, options);
    const exists = collections?.result?.collections?.some(collection => collection.name === resolved);
    if (exists) {
        const info = await request('GET', collectionPath(resolved), undefined, options);
        const storedDimension = denseDimension(info);
        if (storedDimension && storedDimension !== vectorSize) {
            throw new QdrantRequestError(`Vector dimension error: expected dim: ${storedDimension}, got ${vectorSize}`, 400);
        }
        // A collection from before sparse vectors has the dense vector only: an upsert naming text_sparse would be
        // refused by Qdrant with an opaque "Not existing vector name error", and no write would ever succeed.
        if (nativeSparse && !hasSparseTextVector(info)) {
            throw missingSparseTextVectorError(resolved);
        }
        return info;
    }

    const body = { vectors: { size: vectorSize, distance: 'Cosine' } };
    if (nativeSparse) body.sparse_vectors = { text_sparse: { modifier: 'idf' } };
    try {
        await request('PUT', collectionPath(resolved), body, options);
    } catch (error) {
        if (!isAlreadyExistsError(error)) throw error;
    }
    // Waited: the seeding scroll that follows (takeNumbers) orders by change_number, which Qdrant answers
    // 400 "No range index" while the index build is still running.
    await createPayloadIndexes(resolved, { ...options, wait: true });
    return null;
}

/**
 * Whether a collection holds several tenants, each a content_type of its own: the shared chat collection and a
 * LoreBase account collection. Other collections hold one logical collection and keep the single sentinel.
 */
function isSharedCollection(collectionId) {
    const resolved = parseCollectionName(collectionId);
    return resolved === MULTITENANCY_COLLECTION || resolved.startsWith(COLLECTION_PREFIXES.VECTFOX_LOREBASE);
}

/**
 * The tenant a write belongs to: the shared collection's content_type, or null on a per-collection layout. The item's
 * metadata wins on an insert (qdrant.js stamps the collection ID there); an existing point's payload wins on an
 * update; the request's filter names it on a purge or delete; a legacy purge of vecttauri_main names it by sourceId.
 */
function sentinelTenantOf(collectionId, body = {}, items = [], existingPayload = null) {
    const resolved = parseCollectionName(collectionId);
    if (!isSharedCollection(resolved)) return null;
    const fromExisting = typeof existingPayload?.[TENANT_FIELD] === 'string' && existingPayload[TENANT_FIELD]
        ? existingPayload[TENANT_FIELD]
        : '';
    const fromItem = Array.isArray(items)
        ? items.find(item => typeof item?.metadata?.[TENANT_FIELD] === 'string' && item.metadata[TENANT_FIELD])?.metadata?.[TENANT_FIELD] || ''
        : '';
    const scope = extractTenantFromBody(body);
    const fromBody = typeof scope[TENANT_FIELD] === 'string' ? scope[TENANT_FIELD] : '';
    const fromLegacySource = resolved === MULTITENANCY_COLLECTION && typeof scope.sourceId === 'string' ? scope.sourceId : '';
    return fromExisting || fromItem || fromBody || fromLegacySource || null;
}

/** The tenant(s) a metadata read names: content_type, or content_type_any for a multi-collection search. */
function requestedSentinelTenants(body = {}) {
    const any = body?.filters?.[TENANTS_ANY_FILTER];
    if (Array.isArray(any) && any.length && any.every(tenant => typeof tenant === 'string' && tenant)) return any;
    const scope = extractTenantFromBody(body);
    return typeof scope[TENANT_FIELD] === 'string' && scope[TENANT_FIELD] ? scope[TENANT_FIELD] : null;
}

/**
 * The sentinel point ID for a tenant: each tenant of a shared collection keeps its own CJK tokenizer lock, so the
 * first tenant's mode never pins another's. A per-collection layout keeps the one collection sentinel.
 */
async function sentinelIdFor(collectionId, tenant = null) {
    const resolved = parseCollectionName(collectionId);
    if (!tenant || !isSharedCollection(resolved)) return SENTINEL_ID;
    return uuidFrom(`vecttauri:sentinel:${resolved}:${tenant}`);
}

async function readSentinels(collectionId, options = {}, tenant = null) {
    const resolved = parseCollectionName(collectionId);
    const tenantId = await sentinelIdFor(resolved, tenant);
    const ids = tenantId === SENTINEL_ID ? [SENTINEL_ID] : [tenantId, SENTINEL_ID];
    try {
        const response = await request('POST', collectionPath(resolved, '/points'), {
            ids,
            with_payload: true,
            with_vector: false,
        }, options);
        return { tenantId, points: Array.isArray(response?.result) ? response.result : [] };
    } catch (error) {
        if (error.status === 404) return { tenantId, points: [] };
        throw error;
    }
}

function namedSentinelPayload(points, id) {
    return points.find(point => point?.id !== undefined && String(point.id) === String(id))?.payload || null;
}

function anonymousSentinelPayload(points) {
    return points.find(point => point?.id === undefined && point?.payload)?.payload || null;
}

async function getCollectionMetadata(collectionId, options = {}, tenant = null) {
    if (Array.isArray(tenant)) return getSharedSentinelsSummary(collectionId, options, tenant);
    const { tenantId, points } = await readSentinels(collectionId, options, tenant);
    if (tenantId !== SENTINEL_ID) {
        const own = namedSentinelPayload(points, tenantId);
        if (own) return own;
    }
    return namedSentinelPayload(points, SENTINEL_ID) || anonymousSentinelPayload(points) || null;
}

/**
 * The lock of several tenants searched together in one request: the shared mode when every tenant has a tenant
 * sentinel naming the same tokenizer, else each tenant's mode rather than one wrong answer for all.
 */
async function getSharedSentinelsSummary(collectionId, options = {}, tenants) {
    const resolved = parseCollectionName(collectionId);
    const tenantIds = await Promise.all(tenants.map(tenant => sentinelIdFor(resolved, tenant)));
    const ids = [...new Set([...tenantIds, SENTINEL_ID])];
    let points = [];
    try {
        const response = await request('POST', collectionPath(resolved, '/points'), {
            ids,
            with_payload: true,
            with_vector: false,
        }, options);
        points = Array.isArray(response?.result) ? response.result : [];
    } catch (error) {
        if (error.status === 404) return null;
        throw error;
    }
    const modes = [];
    let firstPayload = null;
    let complete = true;
    for (const tenantId of tenantIds) {
        const payload = namedSentinelPayload(points, tenantId);
        if (!payload?.cjk_tokenizer_mode) { complete = false; continue; }
        if (!firstPayload) firstPayload = payload;
        modes.push(payload.cjk_tokenizer_mode);
    }
    if (complete && modes.length) {
        const unique = [...new Set(modes)];
        if (unique.length === 1) return { ...firstPayload, cjk_tokenizer_mode: unique[0] };
        return { type: SENTINEL_POINT_TYPE, cjk_tokenizer_modes: modes };
    }
    return namedSentinelPayload(points, SENTINEL_ID) || anonymousSentinelPayload(points) || null;
}

async function setCollectionMetadata(collectionId, metadata, vectorSize, options = {}, tenant = null) {
    const resolved = parseCollectionName(collectionId);
    const sentinelId = await sentinelIdFor(resolved, tenant);
    const info = await request('GET', collectionPath(resolved), undefined, options);
    const named = !!info?.result?.config?.params?.sparse_vectors;
    const zero = new Array(vectorSize).fill(0);
    await request('PUT', collectionPath(resolved, '/points?wait=true'), {
        points: [{
            id: sentinelId,
            vector: named ? { '': zero } : zero,
            payload: {
                ...metadata,
                type: SENTINEL_POINT_TYPE,
                [SENTINEL_FLAG_KEY]: true,
                updated_at: Date.now(),
            },
        }],
    }, options);
    // A sentinel was just written: the cached lock of that tenant (or of the whole collection) is stale.
    invalidateCollectionMetadata(resolved, tenant);
}

/**
 * Drops a shared tenant's tokenizer sentinel, for a purge or a delete that emptied that tenant: its next
 * vectorization may choose another tokenizer without hitting the old lock, and a fresh sentinel is stamped then.
 * The read first keeps a tenant with no sentinel from sending a delete for nothing.
 */
async function deleteTenantSentinelIfPresent(collectionId, tenant, options = {}) {
    const resolved = parseCollectionName(collectionId);
    if (!tenant || !isSharedCollection(resolved)) return;
    const sentinelId = await sentinelIdFor(resolved, tenant);
    try {
        const response = await request('POST', collectionPath(resolved, '/points'), {
            ids: [sentinelId],
            with_payload: false,
            with_vector: false,
        }, options);
        const points = Array.isArray(response?.result) ? response.result : [];
        if (!points.some(point => point?.id !== undefined && String(point.id) === String(sentinelId))) return;
        await request('POST', collectionPath(resolved, '/points/delete?wait=true'), { points: [sentinelId] }, options);
        invalidateCollectionMetadata(resolved, tenant);
    } catch (error) {
        if (error.status !== 404) throw error;
    }
}

function namesTenant(filters = {}) {
    return Boolean(filters?.[TENANT_FIELD] || filters?.type || filters?.sourceId);
}

function filterClauseNamesTenant(clause) {
    if (!clause || typeof clause !== 'object') return false;
    if (TENANT_FIELDS.includes(clause.key)) return true;
    return Array.isArray(clause.must) && clause.must.some(filterClauseNamesTenant);
}

function hasTenantScope(body) {
    return namesTenant(body?.filters) || filterClauseNamesTenant(body?.filter);
}

function hasAnyFilter(body) {
    const direct = body?.filter;
    const simple = body?.filters;
    return !!(
        (direct && typeof direct === 'object' && Object.keys(direct).length > 0)
        || (simple && typeof simple === 'object' && Object.keys(simple).length > 0)
    );
}

function extractTenantFromBody(body) {
    const out = {};
    for (const field of TENANT_FIELDS) {
        if (body?.filters?.[field]) out[field] = body.filters[field];
    }
    for (const clause of body?.filter?.must ?? []) {
        if (TENANT_FIELDS.includes(clause?.key) && clause?.match?.value !== undefined) {
            out[clause.key] = clause.match.value;
        }
    }
    return out;
}

function tenantsAnyClause(tenants) {
    if (!Array.isArray(tenants) || !tenants.length || !tenants.every(tenant => typeof tenant === 'string' && tenant)) {
        throw new QdrantRequestError(
            `${TENANTS_ANY_FILTER} needs a list of at least one collection ID, and got ${JSON.stringify(tenants)}.`,
            400,
        );
    }
    return { key: TENANT_FIELD, match: { any: tenants } };
}

/**
 * A delete's body without its hashes. A delete names its points by the hash in their payload, as Similharity does;
 * left in, the hashes would also become a has_id clause, which no point stored under a UUID can meet.
 */
function scopeOf(body) {
    const { hashes: _hashes, ...scope } = body ?? {};
    return scope;
}

function buildFilter(body = {}, collectionId = '', extraMust = [], { allowTenantsAny = false } = {}) {
    const resolved = parseCollectionName(collectionId);
    const direct = body.filter && typeof body.filter === 'object' ? body.filter : {};
    const simple = body.filters && typeof body.filters === 'object' ? body.filters : {};
    const must = [...(Array.isArray(direct.must) ? direct.must : []), ...extraMust];
    const mustNot = (Array.isArray(direct.must_not) ? direct.must_not : [])
        .filter(clause => clause?.match?.value !== SENTINEL_POINT_TYPE);
    const should = Array.isArray(direct.should) ? [...direct.should] : [];
    const add = (key, clause) => must.push({ key, ...clause });

    const hasTenantsAny = allowTenantsAny && simple[TENANTS_ANY_FILTER] !== undefined;
    const legacySharedSource = resolved === MULTITENANCY_COLLECTION && simple.sourceId && !simple.content_type && !hasTenantsAny;
    for (const key of ['type', 'sourceId', 'characterName', 'chatId', 'embeddingSource', TENANT_FIELD]) {
        // VectTauri's shared collection writes content_type, while its legacy purge
        // call names the same logical tenant sourceId. Do not also require the
        // payload's sourceId:"unknown" fallback, which would match no points.
        if (key === 'sourceId' && legacySharedSource) continue;
        if (simple[key]) add(key, { match: { value: simple[key] } });
    }
    if (legacySharedSource) add(TENANT_FIELD, { match: { value: simple.sourceId } });
    if (hasTenantsAny) must.push(tenantsAnyClause(simple[TENANTS_ANY_FILTER]));
    if (simple.minImportance !== undefined) add('importance', { range: { gte: simple.minImportance } });
    if (simple.importance_gte !== undefined) add('importance', { range: { gte: simple.importance_gte } });
    if (simple.timestampAfter !== undefined) add('timestamp', { range: { gte: simple.timestampAfter } });
    if (Array.isArray(body.hashes) && body.hashes.length > 0) {
        const hashes = body.hashes
            .filter(h => h !== undefined && h !== null && h !== '')
            .map(h => (typeof h === 'string' && /^\d+$/.test(h) ? Number(h) : h));
        // In the payload, not by point ID: a copy in the shared collection is stored under a UUID (copiedPointId).
        if (hashes.length > 0) add('hash', { match: { any: hashes } });
    }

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

async function resolveItemsWithVectors(items, body, { signal = null } = {}) {
    const missing = items.filter(item => !Array.isArray(item.vector) || item.vector.length === 0);
    if (missing.length === 0) return items;
    if (!canEmbedInWebView(body?.source)) {
        throw new QdrantRequestError(
            `${missing.length} item(s) have no dense vector. This built-in Qdrant path requires a client-side embedding provider (OpenRouter, Custom, vLLM, or Electron Hub).`,
            501,
        );
    }
    // Outside the query cache, as the Standard path embeds its inserts: ingestion would evict the queries' vectors,
    // and a hedge copy would join the very request it is sent to outrun.
    const vectors = await embedTextsInWebView(missing.map(item => String(item.text || '')), { ...body, skipCache: true, signal });
    let idx = 0;
    return items.map(item => (
        Array.isArray(item.vector) && item.vector.length > 0 ? item : { ...item, vector: vectors[idx++] }
    ));
}

function validateVectors(items) {
    const vectorSize = items[0].vector.length;
    if (vectorSize === 0) {
        throw new QdrantRequestError('First item has empty vector (dimension 0)', 400);
    }
    if (items.some(item => item.vector.length !== vectorSize)) {
        throw new QdrantRequestError('Vector dimension mismatch inside the insert batch', 400);
    }
    if (items.some(item => item.vector.some(value => !Number.isFinite(value)))) {
        throw new QdrantRequestError('Dense vectors contain a non-finite value', 400);
    }
    return vectorSize;
}

async function insertVectorsInTurn(collectionId, items, pointIds, body, options = {}) {
    const resolved = parseCollectionName(collectionId);
    const vectorSize = validateVectors(items);

    await ensureCollection(resolved, vectorSize, !!body.nativeSparse, options);
    if (items.some(item => item.metadata?.[TENANT_FIELD])) {
        await ensureTenantIndex(resolved, options);
    }
    // Sentinel mode (Lot B T7 fix round): the mode that actually cut these
    // points — the encoder's effective mode carried on an item when present —
    // never a caller's settings label alone. The qdrant.js insert path already
    // ensures the configured cutter and stamps this same effective mode in
    // body.cjkTokenizerMode; deriving it here too is the second barrier for
    // direct in-process callers.
    const effectiveTokenizerMode = items.find(item => item.sparseVector?.tokenizerMode)?.sparseVector.tokenizerMode
        ?? body.cjkTokenizerMode;
    if (body.nativeSparse && effectiveTokenizerMode) {
        const sentinelTenant = sentinelTenantOf(resolved, body, items);
        const { tenantId, points } = await readSentinels(resolved, options, sentinelTenant);
        const own = tenantId === SENTINEL_ID
            ? namedSentinelPayload(points, SENTINEL_ID) || anonymousSentinelPayload(points)
            : namedSentinelPayload(points, tenantId);
        if (!own?.cjk_tokenizer_mode) {
            // A legacy collection-wide sentinel (a shared collection written before per-tenant locks) binds only
            // a tenant that already holds points there: its existing points were cut under that mode. A new
            // tenant of the same shared collection may use another tokenizer, and its first write stamps its own
            // sentinel below.
            const legacy = tenantId === SENTINEL_ID ? null : namedSentinelPayload(points, SENTINEL_ID);
            if (legacy?.cjk_tokenizer_mode && legacy.cjk_tokenizer_mode !== effectiveTokenizerMode) {
                const existingPoints = sentinelTenant
                    ? await countPointsWithFilter(
                        resolved,
                        buildFilter({ filters: { [TENANT_FIELD]: sentinelTenant } }, resolved),
                        options,
                    )
                    : 0;
                if (existingPoints > 0) {
                    throw new QdrantRequestError(
                        `Tokenizer mode mismatch: collection "${resolved}" uses "${legacy.cjk_tokenizer_mode}", not "${effectiveTokenizerMode}". Delete and re-vectorize to change it.`,
                        400,
                    );
                }
            }
            await setCollectionMetadata(resolved, {
                cjk_tokenizer_mode: effectiveTokenizerMode,
            }, vectorSize, options, sentinelTenant);
        } else if (own.cjk_tokenizer_mode !== effectiveTokenizerMode) {
            throw new QdrantRequestError(
                `Tokenizer mode mismatch: collection "${resolved}" uses "${own.cjk_tokenizer_mode}", not "${effectiveTokenizerMode}". Delete and re-vectorize to change it.`,
                400,
            );
        }
    }

    const tenant = body.filters && typeof body.filters === 'object' ? body.filters : {};
    const source = body.source || 'transformers';
    const model = body.model || '';
    const changeNumbers = changeNumbersEnabled(resolved)
        ? await takeNumbers(resolved, items.length, options)
        : null;
    const points = items.map((item, index) => {
        const hash = normalizePointId(item.hash);
        return {
            id: pointIds[index],
            vector: body.nativeSparse && item.sparseVector
                ? { '': item.vector, text_sparse: _sparseVectorForWire(item.sparseVector) }
                : item.vector,
            payload: {
                ...(item.metadata || {}),
                ...(changeNumbers ? { [CHANGE_NUMBER_FIELD]: changeNumbers[index] } : {}),
                text: item.text || '',
                hash,
                type: tenant.type || 'chat',
                sourceId: tenant.sourceId || 'unknown',
                // Provenance (Lot A W2): a point that arrives carrying its poinçon — a
                // fork/import copy, whose vector was made by that model — keeps it, per
                // field; only an absent/empty half is filled from this request. Stamping
                // the current settings over a carried poinçon relabelled foreign vectors
                // as conforming and blinded the cross-model filter for good. Callers that
                // embed the vector in this request (list insert of a vectorless item,
                // updateText) overwrite the poinçon with their body's before calling.
                embeddingSource: typeof item.metadata?.embeddingSource === 'string' && item.metadata.embeddingSource
                    ? item.metadata.embeddingSource
                    : source,
                embeddingModel: typeof item.metadata?.embeddingModel === 'string' && item.metadata.embeddingModel
                    ? item.metadata.embeddingModel
                    : model,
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
    await request('PUT', collectionPath(resolved, '/points?wait=true'), { points }, options);
}

async function insertVectors(collectionId, items, body, options = {}) {
    if (!Array.isArray(items)) throw new QdrantRequestError('items array is required', 400);
    if (items.length === 0) return;
    const resolved = assertNotInternalCollection(collectionId);
    const pointIds = items.map(pointIdOf);
    const tenantFilters = body.filters && typeof body.filters === 'object' ? body.filters : {};
    const writeKey = qdrantWriteKey(resolved);
    const registered = writeOrder.startInsert(writeKey, items.map(item => ({
        hash: item.hash,
        tenant: {
            [TENANT_FIELD]: item.metadata?.[TENANT_FIELD] ?? tenantFilters[TENANT_FIELD],
            type: tenantFilters.type || 'chat',
            sourceId: tenantFilters.sourceId || 'unknown',
        },
    })));
    try {
        const resolvedItems = await resolveItemsWithVectors(items, body, options);
        // An item whose vector this insert just embedded (it arrived without one) was made
        // by THIS request's model, whatever poinçon its carried metadata claims (an import
        // being re-embedded keeps the file's metadata): stamp the body's pair over it
        // (Lot A W2). Items arriving with their vector keep their carried poinçon, which
        // insertVectorsInTurn now preserves.
        const itemsWithVectors = resolvedItems.map((item, position) => (
            Array.isArray(items[position]?.vector) && items[position].vector.length > 0
                ? item
                : {
                    ...item,
                    metadata: {
                        ...(item.metadata || {}),
                        embeddingSource: body.source || 'transformers',
                        embeddingModel: body.model || '',
                    },
                }
        ));
        await writeOrder.queueWrite(writeKey, async () => {
            const keptEntries = itemsStillToWrite(
                itemsWithVectors.map((item, position) => ({ item, id: pointIds[position] })),
                registered,
            );
            if (keptEntries.length === 0) return;
            await insertVectorsInTurn(
                resolved,
                keptEntries.map(entry => entry.item),
                keptEntries.map(entry => entry.id),
                body,
                options,
            );
        });
    } finally {
        registered.finish();
    }
}

function formatPoint(point, includeVectors = false) {
    const payload = point.payload || {};
    return {
        id: point.id,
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

/**
 * Count the points a filter selects, exactly as a scroll of the same filter would walk them.
 *
 * @param {string} resolved - The Qdrant collection's name
 * @param {object} filter - buildFilter's output
 * @param {object} [options]
 * @returns {Promise<number>}
 */
async function countPointsWithFilter(resolved, filter, options = {}) {
    const response = await request('POST', collectionPath(resolved, '/points/count'), { filter, exact: true }, options);
    return response?.result?.count ?? 0;
}

/**
 * A collection's points, one scroll page at a time, stopping as soon as it holds the page the caller asked for.
 *
 * `offset`/`limit` in body are the caller's page (offset: how many points to pass by, limit: how many to keep; no
 * limit or 0 means every point). The scroll is walked only until that page is filled, so a caller that asks for ten
 * points reads ten payloads, not the collection. A caller that asks for everything still walks the whole collection,
 * in the same point-id order as before.
 *
 * @param {string} collectionId
 * @param {object} [body]
 * @param {object} [options]
 * @returns {Promise<{items: object[], total: number, hasMore: boolean}>} total is the filtered collection's count;
 *   it is counted only when the scroll stopped short, since a walk that reached the end has seen every point.
 */
async function listItemsPage(collectionId, body = {}, options = {}) {
    const resolved = assertNotInternalCollection(collectionId);
    if (Array.isArray(body.hashes) && body.hashes.length === 0) {
        return { items: [], total: 0, hasMore: false };
    }
    const items = [];
    const includeVectors = !!body.includeVectors;
    const withPayload = resolveWithPayload(body.withPayload);
    const filter = buildFilter(body, resolved);
    const skip = Math.max(0, Number(body.offset) || 0);
    const requestedLimit = Number(body.limit);
    const wanted = Number.isFinite(requestedLimit) && requestedLimit > 0 ? Math.floor(requestedLimit) : Infinity;
    const pageSize = Math.max(1, Number(body.scrollLimit) || 100);
    let offset = null;
    let skipped = 0;
    let walked = 0;
    let hasMore = false;
    try {
        do {
            const remainingSkip = Math.max(0, skip - skipped);
            const remainingWanted = wanted === Infinity ? Infinity : Math.max(0, wanted - items.length);
            const scrollBody = {
                // Ask for exactly what the page still needs: no payload for points beyond it.
                limit: Math.max(1, Math.min(pageSize, remainingSkip + remainingWanted)),
                with_payload: withPayload,
                with_vector: includeVectors,
                filter,
                ...(offset !== null ? { offset } : {}),
            };
            const response = await request('POST', collectionPath(resolved, '/points/scroll'), scrollBody, options);
            const points = response?.result?.points || [];
            walked += points.length;
            let index = 0;
            if (skipped < skip) {
                const passing = Math.min(points.length, skip - skipped);
                skipped += passing;
                index = passing;
            }
            for (; index < points.length && items.length < wanted; index++) {
                items.push(formatPoint(points[index], includeVectors));
            }
            offset = response?.result?.next_page_offset;
            hasMore = offset !== null && offset !== undefined;
        } while (hasMore && items.length < wanted);

        const total = hasMore ? await countPointsWithFilter(resolved, filter, options) : walked;
        return { items, total, hasMore: hasMore && skip + items.length < total };
    } catch (error) {
        if (error.status === 404) return { items: [], total: 0, hasMore: false };
        throw error;
    }
}

async function listItems(collectionId, body = {}, options = {}) {
    return (await listItemsPage(collectionId, body, options)).items;
}

async function resolveQueryVector(body, { signal = null } = {}) {
    if (Array.isArray(body?.queryVector) && body.queryVector.length > 0) {
        return { vector: body.queryVector, embedMs: null };
    }
    if (!body?.searchText) {
        throw new QdrantRequestError('queryVector or searchText is required', 400);
    }
    if (!canEmbedInWebView(body?.source)) {
        throw new QdrantRequestError(
            `queryVector is required; source "${body?.source || 'transformers'}" needs the plugin's host-side embedding bridge.`,
            501,
        );
    }
    const started = performance.now();
    const vector = await embedSingleInWebView(body.searchText, { ...body, signal });
    return { vector, embedMs: performance.now() - started };
}

// The embedding model that made a point, as one composite (source, model) key — LoreBase's
// embeddingModelKey (lorebase-vectors-core.js): the same model name under another source is
// another model's vectors. A query that names no model has no key and filters nothing, and a
// point whose payload names no model (absent/empty embeddingModel, collections predating the
// field) has none either: both stay scorable (design §6 n°4, compatibility).
const MODEL_KEY_SEPARATOR = '\u001f';

function modelKeyOf(source, model) {
    return `${source || ''}${MODEL_KEY_SEPARATOR}${model || ''}`;
}

function currentModelKey(body) {
    const model = body?.model || '';
    return model ? modelKeyOf(body?.source, model) : null;
}

function payloadModelKey(payload) {
    const model = payload?.embeddingModel;
    return typeof model === 'string' && model ? modelKeyOf(payload.embeddingSource, model) : null;
}

function isOtherModelPayload(payload, currentKey) {
    if (!currentKey) return false;
    const storedKey = payloadModelKey(payload);
    return storedKey !== null && storedKey !== currentKey;
}

/** Results whose payload another embedding model made, dropped and counted (client-side filter). */
function dropOtherModelResults(results, body) {
    const currentKey = currentModelKey(body);
    let embeddingModelMismatches = 0;
    const kept = [];
    for (const row of results) {
        if (isOtherModelPayload(row.metadata, currentKey)) {
            embeddingModelMismatches++;
            continue;
        }
        kept.push(row);
    }
    return { results: kept, embeddingModelMismatches };
}

async function queryCollection(collectionId, body, options = {}) {
    const resolved = assertNotInternalCollection(collectionId);
    const { vector, embedMs } = await resolveQueryVector(body, options);
    const started = performance.now();
    try {
        const response = await request('POST', collectionPath(resolved, '/points/search'), {
            vector,
            limit: Number(body.topK) || 10,
            with_payload: resolveWithPayload(body.withPayload),
            filter: buildFilter(body, resolved),
        }, options);
        const threshold = Number(body.threshold) || 0;
        // Client-side filter on the returned payloads (a server filter would leave the mismatch
        // count unknowable without a second counting query): points another embedding model made
        // are never scored against this query's vector, even at equal dimension. The search asked
        // for topK, so the kept results may fall below topK — assumed and reported via the count.
        const currentKey = currentModelKey(body);
        let embeddingModelMismatches = 0;
        const results = (response?.result || [])
            .filter(point => {
                if (isOtherModelPayload(point.payload, currentKey)) {
                    embeddingModelMismatches++;
                    return false;
                }
                return point.score >= threshold;
            })
            .map(point => ({
                hash: point.payload?.hash,
                text: point.payload?.text || '',
                score: point.score,
                metadata: point.payload || {},
            }));
        return { results, embedMs, queryMs: performance.now() - started, embeddingModelMismatches };
    } catch (error) {
        if (error.status === 404) return { results: [], embedMs, queryMs: performance.now() - started, embeddingModelMismatches: 0 };
        throw error;
    }
}

async function getItem(collectionId, hash, body = {}, options = {}) {
    const resolved = assertNotInternalCollection(collectionId);
    const numericHash = normalizePointId(hash);
    try {
        const response = await request('POST', collectionPath(resolved, '/points/scroll'), {
            filter: buildFilter(body, resolved, [{ key: 'hash', match: { value: numericHash } }]),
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
    if (hashes.length === 0) return 0;
    const resolved = assertNotInternalCollection(collectionId);
    const numericHashes = hashes.map(normalizePointId);
    const writeKey = qdrantWriteKey(resolved);
    writeOrder.overtake(writeKey, { hashes: numericHashes, tenant: extractTenantFromBody(body) });
    return await writeOrder.queueWrite(writeKey, async () => {
        // Resolve the points this delete will remove by their payload hash first: the
        // count answered is that real number (Qdrant's delete answer carries no count),
        // and a point stored under a UUID is found whether or not the body names a tenant.
        const deletedPoints = await pointsWithHashes(resolved, numericHashes, body, options);
        // Every removed point gets a `removed` record, event or not and whether or not it carried a change number: a
        // legacy event stored before numbers existed must still reach `removedEventIds`, and deleting the point at the
        // current maximum must not let a restart re-seed below it and reissue its number to another point, invisible to
        // a reader whose cursor has passed it. The numbers are reserved before the delete (seeding must still see the
        // dying points) but the records are written only after the delete succeeded, so a failed delete leaves no
        // phantom removal in the journal.
        const journaled = changeNumbersEnabled(resolved) ? deletedPoints : [];
        const numbers = journaled.length ? await takeNumbers(resolved, journaled.length, options) : null;
        const selector = { filter: buildFilter(scopeOf(body), resolved, [{ key: 'hash', match: { any: numericHashes } }]) };
        await request('POST', collectionPath(resolved, '/points/delete?wait=true'), selector, options);
        if (journaled.length) {
            await writeRecords(journaled.map((point, position) => ({
                [RECORD_COLLECTION_FIELD]: resolved,
                [RECORD_KIND_FIELD]: CHANGE_REMOVED,
                [CHANGE_NUMBER_FIELD]: numbers[position],
                ...tenantFieldsOf(point.payload),
                hash: point.payload.hash,
                ...(typeof point.payload.event_id === 'string' && point.payload.event_id ? { event_id: point.payload.event_id } : {}),
            })), options);
        }
        if (changeNumbersEnabled(resolved)) {
            // Deleting the last point empties the collection (or the tenant of the shared collection): Start over
            // deletes every event this way, and a consumer reading after its cursor must hear `emptied` rather than
            // chase removed events that no longer exist. The emptied record follows the removals, so it supersedes
            // them for a reader paging through this delete.
            const remaining = await countPointsWithFilter(resolved, buildFilter(scopeOf(body), resolved), options);
            if (remaining === 0) {
                await recordEmptied(resolved, body, options);
                await deleteTenantSentinelIfPresent(resolved, sentinelTenantOf(resolved, body), options);
            }
        }
        return deletedPoints.length;
    });
}

async function updateMetadata(collectionId, hash, metadata, body, options = {}) {
    const resolved = assertNotInternalCollection(collectionId);
    const numericHash = normalizePointId(hash);
    const writeKey = qdrantWriteKey(resolved);
    writeOrder.overtake(writeKey, { hashes: [numericHash], tenant: extractTenantFromBody(body) });
    return await writeOrder.queueWrite(writeKey, async () => {
        // Resolve by payload hash first, tenant scope included when the body names one:
        // a point stored under a UUID is found with or without it, and a hash no point
        // holds is refused instead of answered as updated (and consumes no change number).
        const matched = await pointsWithHashes(resolved, [numericHash], body, options);
        if (matched.length === 0) {
            throw new QdrantRequestError(`Chunk not found: no point with hash ${numericHash} in ${resolved}`, 404);
        }
        const metadataToWrite = changeNumbersEnabled(resolved)
            ? { ...metadata, [CHANGE_NUMBER_FIELD]: (await takeNumbers(resolved, 1, options))[0] }
            : metadata;
        const selector = { filter: buildFilter(scopeOf(body), resolved, [{ key: 'hash', match: { value: numericHash } }]) };
        await request('POST', collectionPath(resolved, '/points/payload?wait=true'), {
            payload: metadataToWrite,
            ...selector,
        }, options);
        return matched.length;
    });
}

async function updateText(collectionId, hash, body, options = {}) {
    if (!body.text) throw new QdrantRequestError('collectionId and text are required', 400);
    const resolved = assertNotInternalCollection(collectionId);
    const oldHash = normalizePointId(hash);
    const writeKey = qdrantWriteKey(resolved);
    writeOrder.overtake(writeKey, { hashes: [oldHash], tenant: extractTenantFromBody(body) });

    let denseVector = body.vector;
    if (!Array.isArray(denseVector) || denseVector.length === 0) {
        if (!canEmbedInWebView(body?.source)) {
            throw new QdrantRequestError('A re-embedded vector is required to update Qdrant chunk text', 501);
        }
        denseVector = await embedSingleInWebView(body.text, body);
    }

    return writeOrder.queueWrite(writeKey, async () => {
        const existing = await getItem(resolved, oldHash, body, options);
        if (!existing) throw new QdrantRequestError('Chunk not found', 404);

        const { getStringHash } = await import('../../sillytavern/identifiers.js');
        const newHash = normalizePointId(getStringHash(body.text));
        const named = !!existing.vector && !Array.isArray(existing.vector);
        let sparseVector = body.sparseVector;
        if (named && !sparseVector) {
            const { encodeSparseVector } = await import('./sparse-vector-encoder.js');
            // Fail-closed before encoding (Lot B T7 fix round): the updated
            // text must be cut by the collection's locked cutter (or, with no
            // lock yet, the configured one). Ensuring the locked mode here —
            // and refusing an effective-mode mismatch below — keeps an update
            // in the startup window from injecting Intl tokens into a jieba
            // collection whose sentinel rightly stays untouched (cjkTokenizerMode
            // null at the insertVectorsInTurn call below).
            const { ensureTokenizerModeLoaded } = await import('./tokenizer-lock.js');
            const sentinelTenant = sentinelTenantOf(resolved, body, [], existing.metadata);
            const { tenantId, points } = await readSentinels(resolved, options, sentinelTenant);
            const ownSentinel = tenantId === SENTINEL_ID
                ? namedSentinelPayload(points, SENTINEL_ID) || anonymousSentinelPayload(points)
                : namedSentinelPayload(points, tenantId);
            const legacySentinel = tenantId === SENTINEL_ID ? null : namedSentinelPayload(points, SENTINEL_ID);
            const lockMode = ownSentinel?.cjk_tokenizer_mode || legacySentinel?.cjk_tokenizer_mode || null;
            let modeToEnsure = lockMode;
            if (!modeToEnsure) {
                const keywordSearch = await import('../keyword-search/index.js');
                modeToEnsure = typeof keywordSearch.getCjkTokenizerMode === 'function'
                    ? keywordSearch.getCjkTokenizerMode()
                    : null;
            }
            if (!(await ensureTokenizerModeLoaded(modeToEnsure))) {
                throw new QdrantRequestError(
                    `The "${modeToEnsure}" CJK tokenizer could not be loaded, so the update of chunk ${oldHash} in "${resolved}" was not applied. Reload the page and try again.`,
                    400,
                );
            }
            sparseVector = encodeSparseVector(body.text);
            if (lockMode && sparseVector?.tokenizerMode && sparseVector.tokenizerMode !== lockMode) {
                throw new QdrantRequestError(
                    `Tokenizer mode mismatch: collection "${resolved}" uses "${lockMode}", but the updated text was tokenized with "${sparseVector.tokenizerMode}". Revert the CJK tokenizer setting, reload, and try again.`,
                    400,
                );
            }
        }
        const metadata = { ...(existing.metadata || {}), hash: newHash, text: body.text };
        // The new text's vector is embedded from this request (or carried in body.vector
        // by a caller that embedded it with this request's model), so a named model
        // re-stamps the poinçon; with no model named the existing poinçon stands instead
        // of being erased to '' (Lot A W2, hunt03#5).
        if (typeof body.model === 'string' && body.model) {
            metadata.embeddingModel = body.model;
            if (body.source) metadata.embeddingSource = body.source;
        }
        const mergedFilters = {
            ...(body.filters && typeof body.filters === 'object' ? body.filters : {}),
            ...(existing.metadata?.[TENANT_FIELD] ? { [TENANT_FIELD]: existing.metadata[TENANT_FIELD] } : {}),
            type: existing.metadata?.type,
            sourceId: existing.metadata?.sourceId,
        };
        const targetId = body.id !== undefined ? body.id : existing.id;
        const item = {
            ...(targetId !== undefined && targetId !== null ? { id: targetId } : {}),
            hash: newHash,
            text: body.text,
            index: existing.index,
            vector: denseVector,
            sparseVector,
            metadata,
        };
        await insertVectorsInTurn(resolved, [item], [pointIdOf(item)], {
            ...body,
            nativeSparse: named,
            filters: mergedFilters,
            // Updating text must not overwrite the tokenizer lock.
            cjkTokenizerMode: null,
        }, options);
        if (newHash !== oldHash) {
            // Delete by the old payload hash, tenant scope included when named, never by
            // point ID: the upsert above rewrites the existing point under its own ID
            // (targetId defaults to existing.id) with the new hash in its payload, so a
            // {points: [existing.id]} delete without a tenant killed the point just
            // rewritten. By payload hash the rewritten point no longer matches; only a
            // separate copy still carrying the old hash goes.
            const deleteSelector = { filter: buildFilter(scopeOf(body), resolved, [{ key: 'hash', match: { any: [oldHash] } }]) };
            await request('POST', collectionPath(resolved, '/points/delete?wait=true'), deleteSelector, options);
        }
        return { oldHash, newHash, text: body.text };
    });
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
    const resolved = assertNotInternalCollection(collectionId);
    if (!body.sparseQueryVector) {
        throw new QdrantRequestError('sparseQueryVector is required', 400);
    }
    const { vector, embedMs } = await resolveQueryVector(body, options);
    const hybridOptions = { ...(body.hybridOptions || {}), ...(body.options || {}) };
    const filter = buildFilter(body, resolved, [], { allowTenantsAny: true });
    const prefetchLimit = hybridOptions.prefetchLimit || (Number(body.topK) || 10) * 4;
    const dense = { query: vector, limit: prefetchLimit, filter };
    const sparse = { query: _sparseVectorForWire(body.sparseQueryVector), using: 'text_sparse', limit: prefetchLimit, filter };
    const started = performance.now();
    const response = await request('POST', collectionPath(resolved, '/points/query'), {
        prefetch: [dense, sparse],
        query: RRF_QUERY,
        limit: Number(body.topK) || 10,
        with_payload: resolveWithPayload(body.withPayload),
    }, options);
    const { results, embeddingModelMismatches } = dropOtherModelResults(mapHybridPoints(response?.result?.points), body);
    return { results, embedMs, queryMs: performance.now() - started, embeddingModelMismatches };
}

async function hybridQueryWithRerank(collectionId, body, options = {}) {
    const resolved = assertNotInternalCollection(collectionId);
    if (!supportsFormulaQuery()) {
        throw new QdrantRequestError(`Qdrant ${serverVersion || '(unknown)'} does not support formula queries; requires 1.13+.`, 400);
    }
    if (!body.sparseQueryVector || !body.rerankParams) {
        throw new QdrantRequestError('sparseQueryVector and rerankParams are required', 400);
    }
    const { vector, embedMs } = await resolveQueryVector(body, options);
    const params = body.rerankParams;
    const weights = params.weights || { cosine: 0.4, importance: 0.2, persist: 0.2, recency: 0.2 };
    const chatLength = params.chatLength ?? 0;
    const halfLife = params.halfLife ?? 40;
    const minImportance = params.minImportance ?? 1;
    const visibleThreshold = params.visibleThreshold ?? -1;
    const applyContextDedupFilter = params.applyContextDedupFilter ?? true;
    // $score here is an RRF fusion score, not a cosine, so this formula does
    // NOT rank like the JS path at the displayed weights (native rerank is
    // therefore opt-in, default off — src/index.js). Real measurement
    // (task-1-report.md, disposable collection on dedicated Qdrant):
    // median Spearman vs JS 0.719 at scale 3 (0.654 at scale 1), and at an
    // identical pool scale 3 was no closer than scale 1 (0.900 vs 0.909);
    // at k=2 a double rank-1 also scales to 2.0, outside the cosine range,
    // and Qdrant may normalize $score — no scale fixes that. Do not raise
    // this default or re-emit a scale from the client until a pre-registered
    // protocol on a real chat proves otherwise: common fixed candidate
    // pool, median Spearman > 0.95 and min > 0.90, $score regime pinned by
    // a saved probe. The hybrid RRF $score enters the formula unscaled; no
    // caller sends a scale and none is read here.
    const hybridOptions = { ...(body.hybridOptions || {}), ...(body.options || {}) };
    const topK = Number(body.topK) || 16;
    const prefetchLimit = hybridOptions.prefetchLimit || topK * 4;
    const tenantFilter = buildFilter(body, resolved, [], { allowTenantsAny: true });
    const dense = { query: vector, limit: prefetchLimit, filter: tenantFilter };
    const sparse = { query: _sparseVectorForWire(body.sparseQueryVector), using: 'text_sparse', limit: prefetchLimit, filter: tenantFilter };
    const outerMust = [...(tenantFilter.must || [])];
    // Missing-field tolerance (01-10): the JS path keeps a point whose
    // importance/source_window_end is absent (eventbase-retrieval.js:818
    // `imp == null` passes; windowEnd `?? -1` at :504 is below any visible
    // threshold), so the native bounds accept `is_empty` beside the range —
    // present-field points face the same bounds as before.
    if (typeof minImportance === 'number' && minImportance > 0) {
        outerMust.push({ should: [
            { key: 'importance', range: { gte: minImportance } },
            { is_empty: { key: 'importance' } },
        ] });
    }
    if (applyContextDedupFilter && typeof visibleThreshold === 'number' && visibleThreshold >= 0) {
        outerMust.push({ should: [
            { key: 'source_window_end', range: { lt: visibleThreshold } },
            { is_empty: { key: 'source_window_end' } },
        ] });
    }

    const queryBody = {
        prefetch: [{
            prefetch: [dense, sparse],
            query: RRF_QUERY,
            limit: Math.max(topK, prefetchLimit / 2),
        }],
        query: {
            formula: {
                sum: [
                    { mult: [weights.cosine, '$score'] },
                    { mult: [weights.importance, { div: { left: 'importance', right: 10 } }] },
                    { mult: [weights.persist, { key: 'should_persist', match: { value: true } }] },
                    { mult: [weights.recency, { exp_decay: { x: 'source_window_end', target: chatLength, scale: halfLife, midpoint: 0.5 } }] },
                ],
            },
            // JS scoring missing-field defaults (eventbase-retrieval.js:
            // importance `?? 5` in _jsFinalScore, windowEnd `?? 0` in
            // _recencyBonus — the exp_decay is this default's only consumer;
            // the dedup-depth filter's `?? -1` at :504 is a different site,
            // mirrored by the is_empty clause above, not by this value).
            // Without these Qdrant rejects the whole formula on any
            // candidate that lacks the field.
            defaults: { importance: 5, source_window_end: 0 },
        },
        filter: {
            ...(outerMust.length ? { must: outerMust } : {}),
            must_not: tenantFilter.must_not,
            ...(tenantFilter.should ? { should: tenantFilter.should } : {}),
        },
        limit: topK,
        with_payload: resolveWithPayload(body.withPayload),
    };

    const started = performance.now();
    let response;
    try {
        response = await request('POST', collectionPath(resolved, '/points/query'), queryBody, options);
    } catch (error) {
        if (error.message?.includes('should_persist')) {
            await request('PUT', collectionPath(resolved, '/index'), {
                field_name: 'should_persist',
                field_schema: 'bool',
            }, options);
            response = await request('POST', collectionPath(resolved, '/points/query'), queryBody, options);
        } else {
            throw error;
        }
    }
    const { results, embeddingModelMismatches } = dropOtherModelResults(
        mapHybridPoints(response?.result?.points, { rerankApplied: true }), body,
    );
    return {
        results: results.map(row => ({ ...row, formulaScore: row.score })),
        embedMs,
        queryMs: performance.now() - started,
        embeddingModelMismatches,
    };
}

async function getStats(collectionId, body, options = {}) {
    const resolved = assertNotInternalCollection(collectionId);
    let info = null;
    try {
        info = await request('GET', collectionPath(resolved), undefined, options);
    } catch (error) {
        if (error.status !== 404) throw error;
    }
    const items = await listItems(resolved, body, options);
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

/** The first 32 hex digits of a hash, written as a UUID, the ID form Qdrant takes. */
function uuidShaped(hex) {
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Deterministic UUID for a point ID: the first 16 bytes of the input's SHA-256. crypto.subtle hashes it where the page
 * is a secure context; elsewhere (plain http on a LAN address) the plain-JavaScript SHA-256 gives the same bytes, so a
 * LoreBase key keeps one ID and its per-entry delete finds it from either kind of page.
 */
async function uuidFrom(input) {
    const bytes = new TextEncoder().encode(input);
    const digest = globalThis.crypto?.subtle?.digest
        ? new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes))
        : sha256(bytes);
    const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    return uuidShaped(hex);
}

/**
 * The ID uuidFrom gave before it had a plain-JS SHA-256: a four-seed FNV-1a hash, used where the page has no
 * crypto.subtle (plain http on a LAN address). LoreBase key points written there are still stored under it, so a write
 * drops them and a delete reaches them (writeLoreKeys, deleteLoreKeys).
 * @param {string} input
 * @returns {string}
 */
function legacyFnvIdFrom(input) {
    const bytes = new TextEncoder().encode(input);
    const parts = [];
    for (let seed = 0; seed < 4; seed++) {
        let hash = (2166136261 ^ Math.imul(seed + 1, 0x9e3779b9)) >>> 0;
        for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
        parts.push(hash.toString(16).padStart(8, '0'));
    }
    const hex = parts.join('');
    return uuidShaped(hex);
}

async function ensureVectorlessWithIndexes(collectionId, indexConfigs, options = {}) {
    let payloadSchema = null;
    try {
        const info = await request('GET', collectionPath(collectionId), undefined, options);
        payloadSchema = info?.result?.payload_schema ?? {};
    } catch (error) {
        if (!isMissingCollectionError(error)) throw error;
    }
    if (payloadSchema === null) {
        try {
            await request('PUT', collectionPath(collectionId), { vectors: {} }, options);
        } catch (createError) {
            if (!isAlreadyExistsError(createError)) throw createError;
        }
        payloadSchema = {};
    }
    for (const { field, schema } of indexConfigs) {
        if (isIndexAsConfigured(payloadSchema[field], schema)) continue;
        try {
            await request('PUT', collectionPath(collectionId, '/index?wait=true'), {
                field_name: field,
                field_schema: schema,
            }, options);
        } catch (error) {
            if (!isAlreadyExistsError(error)) throw error;
        }
    }
}

/**
 * A request on one of the shim's own vectorless collections (LoreBase's keys, the change log), made first where it is
 * not there. A user may delete one in Qdrant while TauriTavern runs, or point VectTauri at a new Qdrant on the same
 * address: a request that then finds it gone makes it again, empty, and is sent once more. A second 404, or any other
 * failure, is not retried (Similharity 4.0.3's qdrant-own-collections.js).
 */
async function requestOnOwnCollection({ ensure, forget, name }, method, endpoint, body, options = {}) {
    await ensure(options);
    try {
        return await request(method, endpoint, body, options);
    } catch (error) {
        if (!isMissingCollectionError(error)) throw error;
        forget();
        log.warn(`[builtin] ${name} is gone from Qdrant, so it is made again, empty, and ${method} ${endpoint} is sent once more`);
        await ensure(options);
        return await request(method, endpoint, body, options);
    }
}

const CHANGE_LOG = Object.freeze({
    name: CHANGES_COLLECTION,
    ensure: options => ensureChangeLog(options),
    forget: () => readyChangeLogs.delete(baseUrl),
});

async function ensureChangeLog(options = {}) {
    if (readyChangeLogs.has(baseUrl)) return;
    await ensureVectorlessWithIndexes(CHANGES_COLLECTION, [
        { field: RECORD_COLLECTION_FIELD, schema: 'keyword' },
        { field: RECORD_KIND_FIELD, schema: 'keyword' },
        { field: CHANGE_NUMBER_FIELD, schema: 'integer' },
        ...TENANT_FIELDS.map(field => ({ field, schema: { type: 'keyword', is_tenant: true } })),
    ], options);
    readyChangeLogs.add(baseUrl);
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
    const key = `${baseUrl}\u0000${parseCollectionName(collectionId)}`;
    if (!checkedChangeCollections.has(key)) {
        // Waited for the same reason as in ensureCollection: byNumber orders by change_number right after this.
        await createPayloadIndexes(collectionId, { ...options, wait: true });
    }
}

/**
 * The next change numbers for a collection, from its in-process counter seeded once at
 * `Math.max(highest in its points, highest in its journal records)`. Seeding from the
 * records as well as the points is what keeps a deleted point's number unreused after a
 * restart, provided its removal was journalled (deleteVectors). LIMIT (documented, not
 * fixed): there is no atomic client-side increment in Qdrant, so two processes, tabs or
 * devices seeding the same maximum can issue the same number to different points, and a
 * reader paging `gt cursor` can then miss one of them; the write queue serializes this
 * counter within one process only. A journal purged by hand likewise lowers the seed to
 * the surviving points' maximum, so numbers below it may be reissued.
 */
async function takeNumbers(collectionId, count, options = {}) {
    const key = `${baseUrl}\u0000${collectionId}`;
    if (!changeCounters.has(key)) {
        await prepareChanges(collectionId, options);
        const [inPoints, inRecords] = await Promise.all([
            highestNumber(collectionId, undefined, options),
            highestNumber(CHANGES_COLLECTION, { must: [recordsOf(collectionId)] }, options),
        ]);
        changeCounters.set(key, Math.max(inPoints, inRecords));
    }
    const last = changeCounters.get(key) ?? 0;
    changeCounters.set(key, last + count);
    return Array.from({ length: count }, (_, position) => last + position + 1);
}

async function writeRecords(records, options = {}) {
    if (!records.length) return;
    const recordedAt = new Date().toISOString();
    const points = [];
    for (const record of records) {
        points.push({
            id: await uuidFrom(`${recordedAt}\u0000${JSON.stringify(record)}`),
            vector: {},
            payload: { ...record, recorded_at: recordedAt },
        });
    }
    await requestOnOwnCollection(CHANGE_LOG, 'PUT', collectionPath(CHANGES_COLLECTION, '/points?wait=true'), { points }, options);
}

/**
 * The points a payload-hash delete or metadata update will act on, resolved by a scroll
 * on the `hash` payload field (plus the body's tenant scope when it names one). Resolving
 * by point ID instead would miss every point stored under a UUID — LoreBase's and the
 * fork/import copies in the shared collection — while the caller was told it had deleted
 * or updated `hashes.length` points. The change number rides along so a delete can
 * journal every numbered point it removes.
 */
async function pointsWithHashes(collectionId, hashes, body, options = {}) {
    const include = ['hash', 'event_id', CHANGE_NUMBER_FIELD, ...TENANT_FIELDS];
    return scrollAll(collectionId, buildFilter(scopeOf(body), collectionId, [{ key: 'hash', match: { any: hashes } }]), { include }, options);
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
    const resolved = assertNotInternalCollection(collectionId);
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
    await prepareChanges(resolved, options);
    const scope = buildFilter({ filters }, resolved);
    if (after === null) {
        const points = await scrollAll(resolved, scope, true, options);
        const inRecords = await highestNumber(CHANGES_COLLECTION, recordsFilter(resolved, filters), options);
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
        byNumber(resolved, { ...scope, must: [...(scope.must ?? []), numberMust] }, 'asc', limit + 1, true, options),
        byNumber(CHANGES_COLLECTION, recordsFilter(resolved, filters, after), 'asc', limit + 1, true, options),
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
    const tenant = extractTenantFromBody(body);
    if (hasAnyFilter(body) && !Object.keys(tenant).length) return;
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

async function purgeCollection(collectionId, body, options = {}) {
    const resolved = assertNotInternalCollection(collectionId);
    const filteredPurge = hasAnyFilter(body);
    if (filteredPurge) {
        let exists = true;
        try {
            await request('GET', collectionPath(resolved), undefined, options);
        } catch (error) {
            if (isMissingCollectionError(error)) exists = false;
            else throw error;
        }
        if (!exists) return;
        if (!hasTenantScope(body)) {
            const filterKeys = Object.keys(body.filters || body.filter || {});
            throw new QdrantRequestError(
                `A purge of ${resolved} by filter needs a tenant (${TENANT_FIELD}, type or sourceId), and these filters name none: ${JSON.stringify(filterKeys)}. Nothing was deleted.`,
                400,
            );
        }
        await recordEmptied(resolved, body, options);
        await request('POST', collectionPath(resolved, '/points/delete?wait=true'), {
            filter: buildFilter(body, resolved),
        }, options);
        await deleteTenantSentinelIfPresent(resolved, sentinelTenantOf(resolved, body), options);
        invalidateCollectionMetadata(resolved, sentinelTenantOf(resolved, body));
        return;
    }

    await recordEmptied(resolved, body, options);
    try {
        await request('DELETE', collectionPath(resolved), undefined, options);
    } catch (error) {
        if (error.status !== 404) throw error;
    }
    invalidateCollectionMetadata(resolved);
}

// ---------------------------------------------------------------------------
// Discovery: listTenants, countPoints, samplePayload, describeCollections
// ---------------------------------------------------------------------------

function modelFields(model, chunkCount) {
    return model ? { model, models: [{ name: model, path: model, chunkCount }] } : {};
}

async function listTenants(collectionId, options = {}) {
    const resolved = parseCollectionName(collectionId);
    await ensureTenantIndex(resolved, options);
    const response = await request('POST', collectionPath(resolved, '/facet'), {
        key: TENANT_FIELD,
        limit: TENANT_FACET_LIMIT,
        exact: true,
    }, options);
    const hits = response?.result?.hits ?? [];
    if (hits.length >= TENANT_FACET_LIMIT) {
        throw new QdrantRequestError(
            `${resolved} has at least ${TENANT_FACET_LIMIT} tenants, more than one discovery lists`,
            500,
        );
    }
    return hits.filter(hit => (hit.count ?? 0) > 0).map(hit => ({ tenant: String(hit.value), count: hit.count }));
}

async function countPoints(collectionId, filters = {}, options = {}) {
    const resolved = parseCollectionName(collectionId);
    const response = await request('POST', collectionPath(resolved, '/points/count'), {
        filter: buildFilter({ filters }, resolved),
        exact: true,
    }, options);
    return response?.result?.count ?? 0;
}

async function samplePayload(collectionId, filters = {}, fields = [], options = {}) {
    const resolved = parseCollectionName(collectionId);
    const response = await request('POST', collectionPath(resolved, '/points/scroll'), {
        filter: buildFilter({ filters }, resolved),
        limit: 1,
        with_payload: { include: fields },
        with_vector: false,
    }, options);
    return response?.result?.points?.[0]?.payload ?? null;
}

async function sampleEmbedding(collectionId, filters = {}, options = {}) {
    const payload = await samplePayload(collectionId, filters, ['embeddingSource', 'embeddingModel'], options);
    return { source: payload?.embeddingSource || 'unknown', model: payload?.embeddingModel || '' };
}

async function describeCollections() {
    const collections = [];
    let tenantsListed = true;
    for (const name of await getCollections()) {
        if (name === MULTITENANCY_COLLECTION) {
            try {
                for (const { tenant, count } of await listTenants(name)) {
                    const { source, model } = await sampleEmbedding(name, { [TENANT_FIELD]: tenant });
                    collections.push({
                        id: tenant,
                        source,
                        chunkCount: count,
                        sharedCollection: name,
                        ...modelFields(model, count),
                    });
                }
                continue;
            } catch {
                tenantsListed = false;
            }
        }
        const parts = name.split(':');
        const { source, model } = parts.length === 2 ? { source: parts[0], model: '' }
            : parts.length === 3 ? { source: parts[1], model: '' }
                : await sampleEmbedding(name);
        const chunkCount = await countPoints(name);
        collections.push({ id: name, source, chunkCount, ...modelFields(model, chunkCount) });
    }
    return { collections, tenantsListed };
}

/**
 * Scans Qdrant collections for `/collections`, returning `{ collections, qdrantScanned, qdrantTenantsScanned }`.
 * @throws {QdrantRequestError} When Qdrant cannot be read, so discovery says why (`qdrantError`) instead of reading
 *   a failed listing as Qdrant holding no collection
 */
export async function scanBuiltinQdrantCollections() {
    if (!baseUrl) {
        return { collections: [], qdrantScanned: false, qdrantTenantsScanned: false };
    }
    const { collections, tenantsListed } = await describeCollections();
    return {
        collections: collections.map(collection => ({ ...collection, backend: 'qdrant', modelCount: 1 })),
        qdrantScanned: true,
        qdrantTenantsScanned: tenantsListed,
    };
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
    await ensureVectorlessWithIndexes(LORE_KEYS_COLLECTION, [
        { field: 'user', schema: { type: 'keyword', is_tenant: true } },
        { field: 'book', schema: 'keyword' },
    ], options);
    loreKeysCollectionReady = true;
}

const LORE_KEYS = Object.freeze({
    name: LORE_KEYS_COLLECTION,
    ensure: options => ensureLoreKeysCollection(options),
    forget: () => { loreKeysCollectionReady = false; },
});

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
        const { title, description } = entry;
        if (title !== undefined && (typeof title !== 'string' || title.length > 2000)) {
            throw new QdrantRequestError(`Entry ${uid}'s title must be a string of up to 2000 characters`, 400);
        }
        if (description !== undefined && (typeof description !== 'string' || description.length > 2000)) {
            throw new QdrantRequestError(`Entry ${uid}'s description must be a string of up to 2000 characters`, 400);
        }
        return { uid, keys, ...(title === undefined ? {} : { title }), ...(description === undefined ? {} : { description }) };
    });
}

async function writeLoreKeys(user, book, entries, options = {}) {
    assertLoreName(user, 'The user');
    assertLoreName(book, 'The book');
    const checked = checkedKeyEntries(entries);
    const writtenAt = new Date().toISOString();
    for (let start = 0; start < checked.length; start += 256) {
        const points = [];
        const legacyIds = [];
        for (const { uid, ...stored } of checked.slice(start, start + 256)) {
            points.push({
                id: await uuidFrom(`${user}\u0000${book}\u0000${uid}`),
                vector: {},
                payload: { user, book, uid, ...stored, written_at: writtenAt },
            });
            legacyIds.push(legacyFnvIdFrom(`${user}\u0000${book}\u0000${uid}`));
        }
        await requestOnOwnCollection(LORE_KEYS, 'PUT', collectionPath(LORE_KEYS_COLLECTION, '/points?wait=true'), { points }, options);
        // A point an earlier version wrote for the same entry under its old ID would keep the entry's old keys.
        await requestOnOwnCollection(LORE_KEYS, 'POST', collectionPath(LORE_KEYS_COLLECTION, '/points/delete?wait=true'), {
            filter: { must: [{ key: 'user', match: { value: user } }, { key: 'book', match: { value: book } }, { has_id: legacyIds }] },
        }, options);
    }
    return checked.length;
}

async function readLoreKeys(user, books, options = {}) {
    assertLoreName(user, 'The user');
    if (!Array.isArray(books) || books.length > 2000) throw new QdrantRequestError('books must be a list of book names', 400);
    books.forEach(book => assertLoreName(book, 'A book'));
    const byBook = () => Object.fromEntries(books.map(book => [book, {}]));
    const found = { books: byBook(), titles: byBook(), descriptions: byBook() };
    if (!books.length) return found;
    await ensureLoreKeysCollection(options);
    const points = await scrollAll(LORE_KEYS_COLLECTION, {
        must: [
            { key: 'user', match: { value: user } },
            { key: 'book', match: { any: books } },
        ],
    }, { include: ['book', 'uid', 'keys', 'title', 'description'] }, options);
    for (const point of points) {
        const { book, uid, keys, title, description } = point.payload ?? {};
        if (!Object.hasOwn(found.books, book) || !Array.isArray(keys)) continue;
        found.books[book][String(uid)] = keys;
        if (typeof title === 'string') found.titles[book][String(uid)] = title;
        if (typeof description === 'string') found.descriptions[book][String(uid)] = description;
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
    const must = [{ key: 'user', match: { value: user } }];
    if (books !== undefined) must.push({ key: 'book', match: { any: books } });
    if (uids !== undefined) {
        const ids = [];
        for (const uid of uids) {
            const point = `${user}\u0000${books[0]}\u0000${String(uid)}`;
            // Also the ID an earlier version gave it on a page with no crypto.subtle (legacyFnvIdFrom).
            ids.push(await uuidFrom(point), legacyFnvIdFrom(point));
        }
        must.push({ has_id: ids });
    }
    const filter = { must };
    const counted = await requestOnOwnCollection(LORE_KEYS, 'POST', collectionPath(LORE_KEYS_COLLECTION, '/points/count'), { filter, exact: true }, options);
    await requestOnOwnCollection(LORE_KEYS, 'POST', collectionPath(LORE_KEYS_COLLECTION, '/points/delete?wait=true'), { filter }, options);
    return counted?.result?.count ?? 0;
}

async function facetValues(collectionId, key, filter, options = {}) {
    try {
        const response = await request('POST', collectionPath(collectionId, '/facet'), {
            key,
            ...(filter ? { filter } : {}),
            limit: TENANT_FACET_LIMIT,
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
        if (hits.length >= TENANT_FACET_LIMIT) {
            throw new QdrantRequestError(
                `The user has LoreBase keys in at least ${TENANT_FACET_LIMIT} books, more than one count lists.`,
                500,
            );
        }
        return hits.filter(hit => (hit.count ?? 0) > 0).map(hit => ({ book: String(hit.value), entryCount: hit.count }));
    }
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
    const tenants = (await listTenants(collectionId, options))
        .filter(({ tenant }) => tenant.startsWith(prefix));
    const described = [];
    for (const { tenant, count } of tenants) {
        const sample = await samplePayload(
            collectionId,
            { [TENANT_FIELD]: tenant },
            ['lorebookName', 'embeddingSource', 'embeddingModel'],
            options,
        ) ?? {};
        described.push({
            collection: collectionId,
            tenant,
            book: typeof sample.lorebookName === 'string' ? sample.lorebookName : null,
            pointCount: count,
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

async function loreUserFrom(body) {
    if (body?.user) return body.user;
    try {
        const { getCurrentUserHandle } = await import('../../sillytavern/user.js');
        const handle = getCurrentUserHandle?.();
        if (handle) return handle;
    } catch {
        // Test environments without host user.js fall through to SillyTavern global context.
    }
    return globalThis.SillyTavern?.getContext?.()?.currentUser?.handle
        || globalThis.SillyTavern?.getContext?.()?.name1
        || '';
}

async function keyStatus() {
    const { secret_state } = await import('../../sillytavern/secrets.js');
    const state = secret_state?.api_key_qdrant;
    const hostSet = Array.isArray(state) ? state.length > 0 : Boolean(state);
    const builtinSet = canKeepBuiltinKeys() && await hasBuiltinKey(KEY_SLOTS.qdrant);
    const isSet = hostSet || builtinSet;
    return success({ set: isSet, masked: isSet ? KEY_SAVED_MARK : '' });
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
        const status = error.status === 400 || error.status === 403 || error.status === 404 || error.status === 501 || error.status === 502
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

        const rawCollectionId = isChunkRead ? query.collectionId : body.collectionId;
        if (!lorebaseRoutes.has(route) && !rawCollectionId) return failure(400, 'collectionId is required');
        const collectionId = lorebaseRoutes.has(route) ? rawCollectionId : assertNotInternalCollection(rawCollectionId);

        if (chunkMatch) {
            const hash = chunkMatch[1];
            const suffix = chunkMatch[2];
            if (!suffix && method === 'GET') {
                const chunk = await getItem(collectionId, hash, query, { signal: init.signal });
                return chunk ? success({ chunk }) : failure(404, 'Chunk not found');
            }
            if (suffix === '/metadata' && method === 'PATCH') {
                if (!body.metadata || typeof body.metadata !== 'object') return failure(400, 'metadata is required');
                const updated = await updateMetadata(collectionId, hash, body.metadata, body, { signal: init.signal });
                return success({ backend: 'qdrant', hash, metadata: body.metadata, updated });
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
                return success({ backend: 'qdrant', collectionId: rawCollectionId, inserted: body.items.length });
            case '/chunks/list': {
                const page = await listItemsPage(collectionId, body, { signal: init.signal });
                const offset = Math.max(0, Number(body.offset) || 0);
                const limit = Math.max(0, Number(body.limit) || 0);
                return success({
                    backend: 'qdrant',
                    collectionId: rawCollectionId,
                    items: page.items,
                    total: page.total,
                    offset,
                    limit,
                    hasMore: page.hasMore,
                });
            }
            case '/chunks/query': {
                const { results, embedMs, queryMs, embeddingModelMismatches } = await queryCollection(collectionId, body, { signal: init.signal });
                return success({ backend: 'qdrant', collectionId: rawCollectionId, count: results.length, embeddingModelMismatches, results, timings: { embedMs, queryMs } });
            }
            case '/chunks/delete': {
                const deleted = await deleteVectors(collectionId, body.hashes, body, { signal: init.signal });
                return success({ backend: 'qdrant', collectionId: rawCollectionId, deleted });
            }
            case '/chunks/purge': {
                const writeKey = qdrantWriteKey(collectionId);
                if (hasAnyFilter(body)) {
                    if (hasTenantScope(body)) {
                        writeOrder.overtake(writeKey, { tenant: extractTenantFromBody(body) });
                    }
                } else {
                    writeOrder.overtake(writeKey);
                }
                await writeOrder.queueWrite(writeKey, () => purgeCollection(collectionId, body, { signal: init.signal }));
                return success({ backend: 'qdrant', collectionId: rawCollectionId, message: `Collection ${rawCollectionId} purged` });
            }
            case '/chunks/stats':
                return success({ backend: 'qdrant', collectionId: rawCollectionId, stats: await getStats(collectionId, body, { signal: init.signal }) });
            case '/chunks/collection-metadata':
                return success({ payload: await getCollectionMetadata(collectionId, { signal: init.signal }, requestedSentinelTenants(body)), supported: true });
            case '/chunks/ensure-eventbase-indexes':
                await createPayloadIndexes(collectionId, { signal: init.signal });
                return success({ ensured: true, collectionId: rawCollectionId });
            case '/chunks/hybrid-query': {
                const { results, embedMs, queryMs, embeddingModelMismatches } = await hybridQuery(collectionId, body, { signal: init.signal });
                return success({ backend: 'qdrant', collectionId: rawCollectionId, count: results.length, embeddingModelMismatches, results, timings: { embedMs, queryMs } });
            }
            case '/chunks/hybrid-query-rerank': {
                const { results, embedMs, queryMs, embeddingModelMismatches } = await hybridQueryWithRerank(collectionId, body, { signal: init.signal });
                return success({ backend: 'qdrant', collectionId: rawCollectionId, count: results.length, embeddingModelMismatches, rerankApplied: true, results, timings: { embedMs, queryMs } });
            }
            case '/chunks/changes': {
                const changes = await writeOrder.queueWrite(
                    qdrantWriteKey(collectionId),
                    () => readChanges(collectionId, body.filters ?? {}, {
                        after: body.after ?? null,
                        limit: body.limit ?? DEFAULT_CHANGES_PER_READ,
                    }, { signal: init.signal }),
                );
                return success({ backend: 'qdrant', collectionId: rawCollectionId, ...changes });
            }
            case '/lorebase/books':
                return success(await listLoreBooks(await loreUserFrom(body), { signal: init.signal }));
            case '/lorebase/keys/read': {
                const { books, titles, descriptions } = await readLoreKeys(await loreUserFrom(body), body.books, { signal: init.signal });
                return success({ books, titles, descriptions });
            }
            case '/lorebase/keys/write': {
                const written = await writeLoreKeys(await loreUserFrom(body), body.book, body.entries, { signal: init.signal });
                return success({ written });
            }
            case '/lorebase/keys/delete': {
                const deleted = await deleteLoreKeys(await loreUserFrom(body), body.books, body.uids, { signal: init.signal });
                return success({ deleted });
            }
            default:
                return failure(404, `builtin Qdrant: no route for ${path}`);
        }
    });
}
