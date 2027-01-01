/**
 * ============================================================================
 * OPENROUTER MODEL PRICE
 * ============================================================================
 * A model's price per token, from OpenRouter's public model list, which needs
 * no key. VectFox shows a price only where it can read one: a model run on
 * manual OpenRouter. Any other model, on a connection profile or vLLM, has no
 * price VectFox can know, so the caller shows tokens alone.
 *
 * The public list is one document for every model, so a successful read is kept for a short while (ten minutes) and a
 * read already in flight is shared: opening several price displays, or changing a model, costs one request, not one
 * each. A failed read is never kept, so the next display tries again.
 * ============================================================================
 */

import { log } from '../../sillytavern/log.js';

/** How long a read of the public model list is reused, in ms. */
export const OPENROUTER_CATALOGUE_TTL_MS = 10 * 60 * 1000;

/** @type {{data: any, expiresAt: number}|null} */
let cachedCatalogue = null;
/** @type {Promise<any>|null} The read in flight, shared by every caller while it runs. */
let inflightCatalogue = null;

/** The reason a caller's abort ends its own wait with, as the browser's fetch would reject. */
function abortReasonOf(signal) {
    return signal?.reason ?? Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
}

/**
 * Waits for the shared read while the caller's signal is live: its data when it settles, or its own abort reason. A
 * caller that aborts stops waiting; the read itself goes on for the other callers and keeps its answer for the cache.
 * @param {Promise<any>} request
 * @param {AbortSignal} [signal]
 * @returns {Promise<any>}
 */
function waitForCatalogue(request, signal) {
    if (!signal) return request;
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(abortReasonOf(signal));
            return;
        }
        const onAbort = () => reject(abortReasonOf(signal));
        signal.addEventListener('abort', onAbort, { once: true });
        request.then(
            value => { signal.removeEventListener('abort', onAbort); resolve(value); },
            error => { signal.removeEventListener('abort', onAbort); reject(error); },
        );
    });
}

/**
 * Forget the cached model list and the read in flight. For tests, so each case sees only its own fetch.
 * @internal
 */
export function resetOpenRouterCatalogueCache() {
    cachedCatalogue = null;
    inflightCatalogue = null;
}

/**
 * A model's price per token on OpenRouter. A prompt is priced at the cache-write price where the model has one, as a
 * whole StoryArc link pass on GPT-6 Luna was billed.
 *
 * @param {string} modelId - The model's OpenRouter ID
 * @returns {Promise<{input: number, output: number}|null>} null when the list has no price for it, or could not be read
 */
export async function readOpenRouterModelPrice(modelId) {
    if (!modelId) return null;
    try {
        const data = await readOpenRouterCatalogue();
        const pricing = (data ?? []).find(model => model.id === modelId)?.pricing;
        const input = Number(pricing?.input_cache_write ?? pricing?.prompt);
        const output = Number(pricing?.completion);
        return Number.isFinite(input) && Number.isFinite(output) ? { input, output } : null;
    } catch (err) {
        log.warn(`[VectFox] Could not read the price of ${modelId} from OpenRouter:`, err);
        return null;
    }
}

/**
 * OpenRouter's public model list. A successful read is reused for OPENROUTER_CATALOGUE_TTL_MS, and concurrent callers
 * share the one read in flight (single-flight); a failed read is not cached, so the next caller retries. A caller's
 * signal ends only its own wait: an aborted caller rejects before the cache is read, and a read another caller started
 * goes on for everyone else and still fills the cache. The shared request carries no caller's signal.
 * @param {AbortSignal} [signal] - Cancels the request
 * @returns {Promise<any[]>} The list's `data`
 */
export async function readOpenRouterCatalogue(signal) {
    if (signal?.aborted) throw abortReasonOf(signal);
    if (cachedCatalogue && Date.now() < cachedCatalogue.expiresAt) return cachedCatalogue.data;
    if (!inflightCatalogue) {
        const request = (async () => {
            const response = await fetch('https://openrouter.ai/api/v1/models', { method: 'GET' });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const { data } = await response.json();
            cachedCatalogue = { data, expiresAt: Date.now() + OPENROUTER_CATALOGUE_TTL_MS };
            return data;
        })();
        inflightCatalogue = request;
        // Cleared once the shared read itself settles, whether or not any caller is still waiting for it.
        request.then(
            () => { if (inflightCatalogue === request) inflightCatalogue = null; },
            () => { if (inflightCatalogue === request) inflightCatalogue = null; },
        );
    }
    return waitForCatalogue(inflightCatalogue, signal);
}
