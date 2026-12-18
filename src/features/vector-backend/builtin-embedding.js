/**
 * WebView embedding helpers for the built-in Similharity shim.
 *
 * Handles OpenAI-compatible (`/embeddings`), OpenRouter, llama.cpp/KoboldCPP/vLLM
 * (`/v1/embeddings` vs trailing `/embeddings`), and Ollama (`/api/embeddings`)
 * requests directly from the WebView, respecting `body.apiUrl` and `body.model`
 * while resolving Custom / Electron Hub (and OpenRouter) credentials from the
 * built-in credential store, their secret slots.
 */

import { extension_settings } from '../../sillytavern/settings.js';
import { readResponseBody } from '../../shared/server-error-text.js';
import { KEY_SLOTS, resolveBuiltinKey } from './builtin-credentials.js';
import { assertSendableHeaders, sanitizeEmbeddingError, serverFailureText } from './builtin-safety.js';
import { embeddingsFromCacheOr } from './embedding-cache.js';
import { recordEmbeddingProviderCall } from './embedding-usage.js';
import { CLIENT_SIDE_SOURCES } from '../../shared/embedding-sources.js';

export { CLIENT_SIDE_SOURCES };
const OPENAI_STYLE_SOURCES = new Set(['llamacpp', 'koboldcpp', 'vllm']);
const WEBVIEW_SOURCES = new Set([...CLIENT_SIDE_SOURCES, ...OPENAI_STYLE_SOURCES, 'ollama', 'openrouter']);
const OPENAI_BATCH_LIMIT = 32;
const OPENROUTER_EMBEDDINGS_URL = 'https://openrouter.ai/api/v1/embeddings';
/** Electron Hub's fixed API root (their docs: https://api.electronhub.ai/v1). */
const ELECTRON_HUB_BASE_URL = 'https://api.electronhub.ai/v1';

const SOURCE_LABELS = {
    llamacpp: 'llama.cpp',
    koboldcpp: 'KoboldCPP',
    vllm: 'vLLM',
    custom: 'Custom',
    electronhub: 'Electron Hub',
    ollama: 'Ollama',
    openrouter: 'OpenRouter',
};

/**
 * Whether `source` can be embedded directly from the WebView shim.
 * @param {string} source
 * @returns {boolean}
 */
export function canEmbedInWebView(source) {
    return WEBVIEW_SOURCES.has(source);
}

/**
 * Normalizes a server URL into the source's embeddings endpoint.
 * Preserves URLs already ending in `/embeddings` (case-insensitive), appends
 * `/v1/embeddings` (after stripping any trailing `/v1`) for llama.cpp /
 * KoboldCPP / vLLM, `/embeddings` for Custom / Electron Hub, and
 * `/api/embeddings` for Ollama.
 *
 * @param {string} apiUrl
 * @param {string} source
 * @returns {string}
 */
export function normalizeEmbeddingsEndpoint(apiUrl, source) {
    const trimmed = String(apiUrl || '').trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    if (source === 'ollama') {
        return trimmed.toLowerCase().endsWith('/api/embeddings')
            ? trimmed
            : `${trimmed}/api/embeddings`;
    }
    if (trimmed.toLowerCase().endsWith('/embeddings')) return trimmed;
    if (OPENAI_STYLE_SOURCES.has(source)) {
        return `${trimmed.replace(/\/v1$/i, '')}/v1/embeddings`;
    }
    return `${trimmed}/embeddings`;
}

function assertValidUrl(endpoint, rawUrl, label) {
    try {
        return new URL(endpoint).href;
    } catch (error) {
        throw Object.assign(new Error(`${label} embedding: "${rawUrl}" is not a URL.`), { status: 400, cause: error });
    }
}

/** Monotonic milliseconds for a request's duration; Date.now() only where performance is absent. */
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * One provider HTTP request, counted in the embedding usage counters: `call` names the source and how many texts the
 * request carries. A request the WebView refuses before sending (a bad header) is not a provider request and is not
 * counted. Success means the provider answered 2xx with readable JSON; the caller's own shape check follows. The token
 * usage the provider reports (`usage` for OpenAI-compatible sources, `prompt_eval_count` for Ollama) is passed to the
 * counters; nothing else from the response body is kept.
 * @param {string} endpoint
 * @param {object} payload
 * @param {string} headerLabel
 * @param {string} errorPrefix
 * @param {object} [extraHeaders]
 * @param {AbortSignal|null} [signal]
 * @param {{source?: string, texts?: number}|null} [call]
 * @returns {Promise<object|null>}
 */
async function postEmbeddingJson(endpoint, payload, headerLabel, errorPrefix, extraHeaders = {}, signal = null, call = null) {
    const headers = { 'Content-Type': 'application/json', ...extraHeaders };
    assertSendableHeaders(headers, headerLabel);
    const startedAt = nowMs();
    let ok = false;
    let reportedUsage = null;
    let promptEvalCount = null;
    try {
        const response = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            redirect: 'error',
            signal: signal || undefined,
        });
        const raw = await readResponseBody(response);
        if (!response.ok) {
            const summary = serverFailureText({ status: response.status, statusText: response.statusText, reply: raw });
            throw Object.assign(new Error(`${errorPrefix}${summary}`), { status: 502 });
        }
        try {
            const parsed = raw ? JSON.parse(raw) : null;
            ok = parsed !== null;
            if (ok) {
                reportedUsage = parsed?.usage ?? null;
                promptEvalCount = parsed?.prompt_eval_count ?? null;
            }
            return parsed;
        } catch {
            return null;
        }
    } finally {
        if (call) {
            recordEmbeddingProviderCall({
                ...call,
                durationMs: nowMs() - startedAt,
                ok,
                usage: reportedUsage,
                promptEvalCount,
            });
        }
    }
}

async function fetchOpenAiBatch(endpoint, texts, model, label, extraHeaders = {}, signal = null, source = '') {
    const embeddings = [];
    for (let start = 0; start < texts.length; start += OPENAI_BATCH_LIMIT) {
        const input = texts.slice(start, start + OPENAI_BATCH_LIMIT);
        const data = await postEmbeddingJson(
            endpoint,
            model ? { input, model } : { input },
            `${label} embedding`,
            `${label} embedding: `,
            extraHeaders,
            signal,
            { source: source || label, texts: input.length },
        );
        if (!Array.isArray(data?.data)) {
            throw Object.assign(new Error(`${label} embedding: the server's reply holds no data array.`), { status: 502 });
        }
        const sorted = [...data.data].sort((a, b) => (a?.index ?? 0) - (b?.index ?? 0)).map(item => item?.embedding);
        if (sorted.length !== input.length || sorted.some(vec => !Array.isArray(vec) || vec.length === 0)) {
            throw Object.assign(
                new Error(`${label} embedding: the server returned ${sorted.filter(Array.isArray).length} embeddings for ${input.length} texts.`),
                { status: 502 },
            );
        }
        embeddings.push(...sorted);
    }
    return embeddings;
}

async function fetchAuthorizedOpenAiBatch(endpoint, texts, model, label, key, extraHeaders = {}, signal = null, source = '') {
    const headers = { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...extraHeaders };
    try {
        return await fetchOpenAiBatch(endpoint, texts, model, label, headers, signal, source);
    } catch (error) {
        throw sanitizeEmbeddingError(error);
    }
}

async function fetchOllamaBatch(endpoint, texts, model, keep, signal = null, source = 'ollama') {
    const embeddings = [];
    for (const prompt of texts) {
        const data = await postEmbeddingJson(
            endpoint,
            { model, prompt, ...(keep ? { keep_alive: -1 } : {}) },
            'Ollama',
            'Ollama: Failed to get vector: ',
            {},
            signal,
            { source: source || 'ollama', texts: 1 },
        );
        if (!Array.isArray(data?.embedding) || data.embedding.length === 0) {
            throw Object.assign(new Error('Ollama: API response missing embedding array'), { status: 502 });
        }
        embeddings.push(data.embedding);
    }
    return embeddings;
}

/**
 * The model an embedding request actually names, for the cache's key: the body's model when it carries one, else the
 * provider's saved field, with Electron Hub's own default when neither names one.
 * @param {object} body - The embedding request body (source, model, apiUrl, ...)
 * @returns {string}
 */
function webViewEmbeddingModel(body) {
    const stated = String(body?.model || '').trim();
    if (stated) return stated;
    const settings = extension_settings?.vecttauri ?? {};
    switch (body?.source) {
        case 'openrouter':
            return String(settings.embedding_openrouter_model || '').trim();
        case 'electronhub':
            return String(settings.embedding_electronhub_model || '').trim() || 'text-embedding-3-small';
        case 'custom':
            return String(settings.embedding_custom_model || '').trim();
        default:
            return '';
    }
}

/**
 * Embeds an array of texts in the WebView for supported sources.
 * Respects `body.apiUrl` and `body.model` when supplied.
 *
 * One text is embedded once: a repeated text is served from the exact embedding cache (embedding-cache.js), and a text
 * already being embedded by a concurrent request waits for that request instead of starting a second one.
 *
 * @param {string[]} texts
 * @param {object} body
 * @returns {Promise<number[][]>}
 */
/**
 * The endpoint the WebView embeds at, as the request resolves it: the URL the request names, else the provider's own
 * default or saved URL. '' when it cannot be told, and the caller then skips the cache rather than risk another
 * server's vector.
 * @param {object} body - The embedding request body (source, model, apiUrl, ...)
 * @returns {string}
 */
function webViewEmbeddingEndpoint(body) {
    const source = body?.source;
    const rawApiUrl = String(body?.apiUrl || '').trim();
    const baseSettings = extension_settings?.vecttauri ?? {};
    if (source === 'openrouter') return OPENROUTER_EMBEDDINGS_URL;
    if (source === 'ollama') return rawApiUrl || 'http://127.0.0.1:11434';
    if (CLIENT_SIDE_SOURCES.includes(source)) {
        const urlField = source === 'electronhub' ? 'embedding_electronhub_url' : 'embedding_custom_url';
        return rawApiUrl || String(baseSettings[urlField] || '').trim()
            || (source === 'electronhub' ? ELECTRON_HUB_BASE_URL : '');
    }
    if (OPENAI_STYLE_SOURCES.has(source)) return rawApiUrl || (source === 'vllm' ? 'http://127.0.0.1:8000' : '');
    return '';
}

export async function embedTextsInWebView(texts, body = {}) {
    const source = body?.source;
    if (!canEmbedInWebView(source)) {
        throw Object.assign(
            new Error(`source "${source}" needs the plugin's host-side embedding bridge; pass pre-computed vectors in builtin mode`),
            { status: 501 },
        );
    }
    const normalizedTexts = texts.map(text => String(text ?? ''));
    // Callers coming through vector-api.js (which already holds the single 256-entry LRU) or batch chunk
    // insertions pass skipCache: true so we neither double-cache one query nor evict queries during ingestion.
    if (body?.skipCache === true) {
        return embedUncachedInWebView(normalizedTexts, body);
    }
    const endpoint = webViewEmbeddingEndpoint(body);
    // An endpoint the settings do not name: no exact key, so no cache. Another server's vector is worse than a
    // second request.
    if (!endpoint) return embedUncachedInWebView(normalizedTexts, body);
    return embeddingsFromCacheOr(
        normalizedTexts,
        { provider: String(source || ''), model: webViewEmbeddingModel(body), endpoint },
        (missing, signal) => embedUncachedInWebView(missing, { ...body, signal }),
        { signal: body?.signal || null },
    );
}

/**
 * Embeds an array of texts in the WebView for supported sources, one request per batch and no cache: the source of
 * embedTextsInWebView, which caches the vectors and shares concurrent requests.
 *
 * @param {string[]} texts
 * @param {object} body
 * @returns {Promise<number[][]>}
 */
async function embedUncachedInWebView(texts, body = {}) {
    const source = body?.source;
    const model = String(body?.model || '').trim();
    const rawApiUrl = String(body?.apiUrl || '').trim();
    const signal = body?.signal || null;
    const label = SOURCE_LABELS[source] || source;

    if (CLIENT_SIDE_SOURCES.includes(source)) {
        const baseSettings = extension_settings?.vecttauri ?? {};
        const urlField = source === 'electronhub' ? 'embedding_electronhub_url' : 'embedding_custom_url';
        const modelField = source === 'electronhub' ? 'embedding_electronhub_model' : 'embedding_custom_model';
        // The secret slot is the only source of the key: the legacy plaintext settings fields are drained
        // into it by migrateLegacyApiKeys at startup and never read here. A stored key is its presence in
        // the slot (local copy or host secret), resolved once and reused below.
        const slotKey = source === 'electronhub'
            ? await resolveBuiltinKey(KEY_SLOTS.electronhub, { secretId: body?.secret_id })
            : await resolveBuiltinKey(KEY_SLOTS.custom, { secretId: body?.secret_id });
        const hasStoredKey = Boolean(slotKey);

        // Custom endpoint with body.apiUrl (e.g. local or OpenAI-compatible server on a profile such as NanoGPT).
        if (!hasStoredKey && source === 'custom' && rawApiUrl) {
            const endpoint = assertValidUrl(normalizeEmbeddingsEndpoint(rawApiUrl, source), rawApiUrl, label);
            return fetchAuthorizedOpenAiBatch(endpoint, texts, model, label, slotKey, {}, signal, source);
        }

        // Electron Hub has a fixed root that a saved URL may override; Custom has none.
        const apiUrl = rawApiUrl
            || String(baseSettings[urlField] || '').trim()
            || (source === 'electronhub' ? ELECTRON_HUB_BASE_URL : '');
        const effectiveModel = model
            || String(baseSettings[modelField] || '').trim()
            || (source === 'electronhub' ? 'text-embedding-3-small' : '');
        if (!apiUrl) {
            throw Object.assign(new Error(`${label} embedding: the embeddings URL is not set.`), { status: 400 });
        }
        if (!effectiveModel) {
            throw Object.assign(new Error(`${label} embedding: the embedding model is not set.`), { status: 400 });
        }
        const key = slotKey;
        if (!key) {
            throw Object.assign(new Error(`${label} embedding: the API key is not set.`), { status: 400 });
        }
        const endpoint = assertValidUrl(normalizeEmbeddingsEndpoint(apiUrl, source), apiUrl, label);
        return fetchAuthorizedOpenAiBatch(endpoint, texts, effectiveModel, label, key, {}, signal, source);
    }

    if (OPENAI_STYLE_SOURCES.has(source)) {
        const apiUrl = rawApiUrl || (source === 'vllm' ? 'http://127.0.0.1:8000' : '');
        if (!apiUrl) {
            throw Object.assign(new Error(`${label} embedding: the request names no server URL.`), { status: 400 });
        }
        const endpoint = assertValidUrl(normalizeEmbeddingsEndpoint(apiUrl, source), apiUrl, label);
        const key = source === 'vllm'
            ? (await resolveBuiltinKey(KEY_SLOTS.vllm, { secretId: body?.secret_id }))
                || (await resolveBuiltinKey(KEY_SLOTS.custom, { secretId: body?.secret_id }))
            : '';
        return fetchAuthorizedOpenAiBatch(endpoint, texts, model, label, key, {}, signal, source);
    }

    if (source === 'openrouter') {
        const effectiveModel = model || String(extension_settings?.vecttauri?.embedding_openrouter_model || '').trim();
        if (!effectiveModel) {
            throw Object.assign(new Error('OpenRouter embedding: no model is set.'), { status: 400 });
        }
        const key = await resolveBuiltinKey(KEY_SLOTS.openrouter, { secretId: body?.secret_id });
        if (!key) {
            throw Object.assign(
                new Error('OpenRouter embedding in TauriTavern needs your key in VectTauri: paste it again in the OpenRouter key box (Core → Embedding).'),
                { status: 501 },
            );
        }
        return fetchAuthorizedOpenAiBatch(
            OPENROUTER_EMBEDDINGS_URL,
            texts,
            effectiveModel,
            'OpenRouter',
            key,
            { 'X-Title': 'VectTauri' },
            signal,
            source,
        );
    }

    // Ollama
    const apiUrl = rawApiUrl || 'http://127.0.0.1:11434';
    const endpoint = assertValidUrl(normalizeEmbeddingsEndpoint(apiUrl, 'ollama'), apiUrl, label);
    return fetchOllamaBatch(endpoint, texts, model, !!body?.keep, signal, source);
}

/**
 * Embeds a single text in the WebView for supported sources.
 *
 * @param {string} text
 * @param {object} body
 * @returns {Promise<number[]>}
 */
export async function embedSingleInWebView(text, body = {}) {
    const [embedding] = await embedTextsInWebView([String(text)], body);
    return embedding;
}

/**
 * Fills in the dense vector of every item that arrives without one, embedding
 * only those items. The fork owns the vectors on the client-side sources
 * (Custom, Electron Hub) — nobody else embeds them — so an insert from those
 * sources must persist a finished vector. Items that already carry a vector
 * (a retry, or a caller that embedded the batch itself) are left untouched, and
 * the input order is preserved.
 *
 * @param {Array<{text?: string, vector?: number[]}>} items
 * @param {object} body - The embedding request body (source, model, apiUrl, ...)
 * @returns {Promise<Array<{text?: string, vector?: number[]}>>}
 * @throws {Error} With `status: 501`, when the source cannot be embedded in the WebView
 */
export async function resolveItemsWithVectors(items, body = {}, { signal = null } = {}) {
    const missing = items.filter(item => !Array.isArray(item.vector) || item.vector.length === 0);
    if (missing.length === 0) return items;
    if (!canEmbedInWebView(body?.source)) {
        throw Object.assign(
            new Error(`${missing.length} item(s) have no dense vector, and source "${body?.source}" cannot be embedded in the WebView.`),
            { status: 501 },
        );
    }
    const vectors = await embedTextsInWebView(missing.map(item => String(item.text || '')), { ...body, skipCache: true, signal });
    let index = 0;
    return items.map(item => (
        Array.isArray(item.vector) && item.vector.length > 0 ? item : { ...item, vector: vectors[index++] }
    ));
}
