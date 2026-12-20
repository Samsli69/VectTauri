/**
 * ============================================================================
 * EVENTBASE WINDOW RANGE READ
 * ============================================================================
 * The events a collection holds whose source_window_end falls in a range of message positions, read through the
 * Similharity transport's filtered listing on Qdrant and on the Standard backend. The summarizer's recent recap and
 * memory-aware extraction's recent neighbors read with it.
 * ============================================================================
 */

import { getRequestHeaders } from '../../sillytavern/requests.js';
import { qdrantTarget } from '../vector-backend/index.js';
import { getModelFromSettings } from '../embedding/index.js';

/**
 * Fetch a disjoint interval of message positions. Scrolling returns point-id order, so we need all its pages.
 *
 * @param {string} collectionId
 * @param {object} settings
 * @param {{gte: number, lt?: number}} range
 * @param {'qdrant'|'standard'} [backendName='qdrant']
 * @param {AbortSignal|null} [signal] - Cancels the request
 * @returns {Promise<{ items: object[], hasMore: boolean }>}
 */
export async function fetchWindowRangeItems(collectionId, settings, range, backendName = 'qdrant', signal = null) {
    const isQdrant = backendName === 'qdrant';
    const target = isQdrant ? qdrantTarget(collectionId, settings) : { collectionId, filters: {} };
    const response = await fetch('/api/plugins/similharity/chunks/list', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({
            backend: isQdrant ? 'qdrant' : 'vectra',
            collectionId: target.collectionId,
            filters: target.filters,
            filter: { must: [{ key: 'source_window_end', range }] },
            source: settings?.embedding_provider || 'transformers',
            model: getModelFromSettings(settings),
            includeVectors: false,
            // A larger scroll page keeps a dense recent stretch to one or two round-trips.
            scrollLimit: 500,
        }),
        signal,
    });
    if (!response.ok) {
        throw new Error(`chunks/list ${response.status} ${response.statusText}`);
    }
    const data = await response.json();
    return {
        items: Array.isArray(data?.items) ? data.items : [],
        hasMore: data?.hasMore === true,
    };
}
