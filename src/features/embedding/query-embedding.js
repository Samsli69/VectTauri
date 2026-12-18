/**
 * Embeds a retrieval query's text through the Similharity plugin's /get-embedding
 * route, or several query texts in one request through its /batch-embeddings
 * route (LoreBase's two searches a reply).
 *
 * A query embeds its text ONCE (src/features/vector-backend/vector-api.js getQueryVector) and hands
 * the vector to every route and fallback it tries, so no request re-embeds the
 * same text server-side. Both backends call this from embedQuery(); each passes
 * its own provider params (apiUrl for URL-based sources, and a profile's key ID),
 * which the two backends build differently. A query's request takes the signal of
 * its step in a timed run (src/shared/timed-run.js), so the browser cancels it when
 * the run ends.
 *
 * A text over the provider's piece size is still embedded, with a console warning naming its size: every search that
 * embeds a person's or a chat's text cuts it with searchPieces first, so the warning names one that did not.
 *
 * Provider requests are counted for Diagnostics through the embedding usage bridge (embedding-usage.js in the
 * vector-backend feature), one count per request actually sent — a retry is a second request and counts again. In
 * TauriTavern the built-in shim answers these routes inside the WebView and embeds through builtin-embedding.js, whose
 * real provider request is counted there; the bridge ignores this outer report while the built-in host runs, so one
 * provider request is never counted twice. The bridge is a Symbol.for recorder because this feature cannot import
 * vector-backend without a feature cycle; vector-backend's index installs it when the extension loads. A response that
 * carries `usage` contributes the tokens it reports; one without it counts as having no token report (nothing is
 * estimated and no USD is computed).
 */

import { getRequestHeaders } from '../../sillytavern/requests.js';
import { getModelFromSettings } from './providers.js';
import { throwIfEmbeddingConfigError } from './embedding-request-failure.js';
import { warnIfEmbeddingSlow } from './embedding-latency-warning.js';
import { log } from '../../sillytavern/log.js';
import { readErrorBody } from '../../shared/server-error-text.js';
import { searchTokens } from './search-pieces-core.js';
import { searchPieceTokensOf } from './search-pieces.js';

/** The Symbol.for key embedding-usage.js installs its recorder under (same literal there). */
const USAGE_BRIDGE = Symbol.for('vecttauri.embedding-usage.v1');

const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Tell Diagnostics' embedding usage counters that one plugin-route request was sent. Missing bridge (a test importing
 * this file alone) and a throwing bridge never fail an embedding.
 * @param {{source: string, texts: number, durationMs: number, ok: boolean, usage?: object|null}} call
 */
function reportProviderRequest(call) {
    try {
        globalThis[USAGE_BRIDGE]?.recordPluginProviderRequest?.(call);
    } catch (error) {
        log.warn('VectFox: embedding usage counters failed:', error);
    }
}

/** How many texts a request body carries: one for get-embedding, each for batch-embeddings. */
function textCountOf(texts) {
    if (Array.isArray(texts?.texts)) return texts.texts.length;
    return texts?.text == null ? 0 : 1;
}

/**
 * Send an embedding request to a Similharity route, with the settings' source and model and the backend's provider
 * params, and read its answer.
 * @param {string} route - The route under /api/plugins/similharity/
 * @param {object} texts - The body's text field: {text} or {texts}
 * @param {object} settings - VectFox settings (embedding provider and model)
 * @param {object} providerParams - Provider-specific body params from the calling backend
 * @param {AbortSignal|null} signal - Cancels the request: its timed run's step signal (src/shared/timed-run.js)
 * @returns {Promise<object>} The answer, parsed
 * @throws {Error} When the request fails; a wrong setup with `code: 'invalid_model_config'`
 */
async function postEmbeddingRequest(route, texts, settings, providerParams, signal) {
    const source = settings.embedding_provider || 'transformers';
    const startedAt = nowMs();
    let ok = false;
    let reportedUsage = null;
    try {
        const response = await fetch(`/api/plugins/similharity/${route}`, {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({ ...texts, source, model: getModelFromSettings(settings), ...providerParams }),
            signal,
        });
        if (!response.ok) {
            const errorBody = await readErrorBody(response, '(no body)');
            throwIfEmbeddingConfigError(settings, { status: response.status, responseText: errorBody });
            throw new Error(`Query embedding via '${source}' failed: ${response.status} ${response.statusText} - ${errorBody.slice(0, 300)}`);
        }
        const data = await response.json();
        ok = true;
        reportedUsage = data?.usage ?? null;
        return data;
    } finally {
        // Every request that was sent counts, its retries too; a failure (HTTP, network, unreadable answer) counts one.
        // Token usage is reported only when the plugin's answer carries it.
        reportProviderRequest({ source, texts: textCountOf(texts), durationMs: nowMs() - startedAt, ok, usage: reportedUsage });
    }
}

/**
 * @param {string} searchText - Query text to embed
 * @param {object} settings - VectFox settings (embedding provider and model)
 * @param {object} providerParams - Provider-specific body params from the calling backend
 * @param {{signal?: AbortSignal|null}} [request] - signal: cancels the request
 * @returns {Promise<number[]>} The query vector
 */
export async function fetchQueryEmbedding(searchText, settings, providerParams, { signal = null } = {}) {
    const source = settings.embedding_provider || 'transformers';
    const pieceTokens = searchPieceTokensOf(settings);
    const textTokens = searchTokens(String(searchText ?? ''));
    if (textTokens > pieceTokens) {
        log.warn(`VectFox: a search text of about ${Math.round(textTokens)} tokens reached '${source}' whole, over its piece size of ${pieceTokens}; the search that sent it does not cut it with searchPieces`);
    }
    const tStart = performance.now();
    const data = await postEmbeddingRequest('get-embedding', { text: searchText }, settings, providerParams, signal);
    if (!Array.isArray(data.embedding) || data.embedding.length === 0) {
        throw new Error(`Query embedding via '${source}' failed: plugin returned no embedding vector`);
    }
    const embedMs = performance.now() - tStart;
    log.verbose(`[VectFox] Query embedding via '${source}': ${embedMs.toFixed(0)}ms, dim=${data.embedding.length}`);
    warnIfEmbeddingSlow(embedMs, settings, 'get-embedding');
    return data.embedding;
}

/**
 * Embed several query texts in one request, through Similharity's /batch-embeddings, which sends them as one batch
 * where the source takes one, and one at a time where it does not.
 * @param {string[]} searchTexts - Each within the provider's piece size
 * @param {object} settings - VectFox settings (embedding provider and model)
 * @param {object} providerParams - Provider-specific body params from the calling backend
 * @param {{signal?: AbortSignal|null}} [request] - signal: cancels the request
 * @returns {Promise<number[][]>} One vector for each text, in their order
 */
export async function fetchQueryEmbeddings(searchTexts, settings, providerParams, { signal = null } = {}) {
    const source = settings.embedding_provider || 'transformers';
    const tStart = performance.now();
    const data = await postEmbeddingRequest('batch-embeddings', { texts: searchTexts }, settings, providerParams, signal);
    const embeddings = Array.isArray(data.embeddings) ? data.embeddings : [];
    if (embeddings.length !== searchTexts.length || embeddings.some(vector => !Array.isArray(vector) || vector.length === 0)) {
        throw new Error(`Query embedding via '${source}' failed: the plugin returned ${embeddings.length} vectors for ${searchTexts.length} texts`);
    }
    const embedMs = performance.now() - tStart;
    log.verbose(`[VectFox] Query embedding of ${searchTexts.length} texts via '${source}': ${embedMs.toFixed(0)}ms, dim=${embeddings[0].length}`);
    warnIfEmbeddingSlow(embedMs, settings, 'batch-embeddings');
    return embeddings;
}
