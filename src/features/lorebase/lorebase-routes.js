/**
 * Similharity's LoreBase key and storage routes, the one door every LoreBase call to them goes through (§3.1 and §3.5 of
 * InternalProject/Vectfox/plans/executed/vectfox-multi-collection-per-chat.md): its keys, read, written and deleted
 * (lorebase-keys.js), and its listing of this account's books with their keys and vectors (lorebase-storage.js). Jev's
 * decisions route needs no Qdrant, and lorebase-jev.js calls it on its own. Each
 * call gets Similharity's Qdrant connection ready first, through the vector backend as every vector call does: after a
 * SillyTavern restart Similharity holds none until a VectFox sends it one, which a VectFox turned off never does.
 */
import { getRequestHeaders } from '../../sillytavern/requests.js';
import { extension_settings } from '../../sillytavern/settings.js';
import { readErrorBody } from '../../shared/server-error-text.js';
import { getBackend } from '../vector-backend/index.js';

const LOREBASE_ROUTE = '/api/plugins/similharity/lorebase';
// LoreBase keeps its keys and vectors in Qdrant alone (D15 of lorebook-semantic-overhaul-passage-index.md).
const QDRANT_BACKEND = 'qdrant';
// How long a call to a route may take before it is given up: a Similharity that never answers must not hold a writing
// run's panel (and its Stop) forever.
const ROUTE_TIMEOUT_MS = 60000;

/**
 * Post to one of Similharity's LoreBase routes, once its Qdrant connection is ready.
 * @param {string} path - Under /lorebase, as 'keys/read' or 'books'
 * @param {object} body
 * @param {string} what - What the call does, for its error, as "read LoreBase's keys"
 * @param {{signal?: AbortSignal|null}} [request] - signal: cancels the request, not the connection's start, which every
 *   call shares; every request also carries a 60 s timeout of its own, so a route that never answers still ends
 * @returns {Promise<object>} The route's answer
 * @throws {Error} When Qdrant cannot be reached, or the route refuses the call
 */
export async function postLoreBaseRoute(path, body, what, { signal = null } = {}) {
    await getBackend(extension_settings.vecttauri, QDRANT_BACKEND);
    const timeLimit = AbortSignal.timeout(ROUTE_TIMEOUT_MS);
    const requestSignal = signal ? AbortSignal.any([timeLimit, signal]) : timeLimit;
    const response = await fetch(`${LOREBASE_ROUTE}/${path}`, { method: 'POST', headers: getRequestHeaders(), body: JSON.stringify(body), signal: requestSignal });
    if (!response.ok) {
        const detail = await readErrorBody(response, response.statusText);
        throw new Error(`Similharity could not ${what} (HTTP ${response.status}): ${detail}`);
    }
    return response.json();
}
