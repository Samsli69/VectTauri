/**
 * Serve VectFox's Similharity HTTP contract inside TauriTavern.
 *
 * Alpha intentionally calls the plugin through fetch() in several feature
 * modules. Intercept only that namespace so those calls work unchanged; every
 * other request goes to the host's original fetch, including /api/vector/*,
 * provider calls and direct Qdrant URLs.
 */
import { builtinFetch } from './builtin-similharity.js';

const PLUGIN_PREFIX = '/api/plugins/similharity/';
let installed = false;

function pluginPath(input) {
    if (typeof input === 'string' && input.startsWith(PLUGIN_PREFIX)) return input;
    const raw = input instanceof Request ? input.url : String(input);
    try {
        const url = new URL(raw, globalThis.location?.origin);
        if (globalThis.location && url.origin !== globalThis.location.origin) return null;
        const path = `${url.pathname}${url.search}`;
        return path.startsWith(PLUGIN_PREFIX) ? path : null;
    } catch {
        return null;
    }
}



/** Install once, after TauriTavern's own fetch router and before backend use. */
export function installBuiltinSimilharityTransport() {
    if (installed) return;
    installed = true;
    const hostFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = async (input, init) => {
        const path = pluginPath(input);
        return path ? builtinFetch(path, init) : hostFetch(input, init);
    };
}
