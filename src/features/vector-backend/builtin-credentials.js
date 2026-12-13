/**
 * Keys for the built-in shim's own outbound calls (OpenRouter embeddings, Jev),
 * which the Node plugin read with readSecret on SillyTavern's server.
 *
 * The WebView only sees masked keys in secret_state, so VectTauri keeps its own
 * copy of a key pasted in its key boxes in TauriTavern's extension store and
 * falls back to SillyTavern's /api/secrets/find route.
 */

import { getRequestHeaders } from '../../sillytavern/requests.js';
import { log } from '../../sillytavern/log.js';
import { storeDeleteJson, storeGetJson, storeSetJson } from './builtin-store.js';

const CREDENTIALS_NS = '__vecttauri_credentials';

export const KEY_SLOTS = Object.freeze({
    openrouter: 'api_key_openrouter',
    custom: 'api_key_custom',
    vllm: 'api_key_vllm',
    // SillyTavern's own Electron Hub slot (SECRET_KEYS.ELECTRONHUB), which the legacy
    // embedding_electronhub_api_key settings field is drained into (api-keys.js).
    electronhub: 'api_key_electronhub',
    // The slot the Core page's Qdrant key box writes. The copy in VectTauri's own
    // store is what lets the in-WebView Qdrant transport authenticate to Cloud.
    qdrant: 'api_key_qdrant',
    // Not a SillyTavern slot: kept only in VectTauri's own store, for Jev's calls,
    // since TauriTavern will not expose a profile's key to the WebView.
    jev: 'vecttauri_jev_key',
});

function isTauriTavern() {
    return globalThis.window?.__TAURI_RUNNING__ === true;
}

/** Whether VectTauri can keep its own copy of a key (TauriTavern only). */
export function canKeepBuiltinKeys() {
    return isTauriTavern();
}

/**
 * Whether VectTauri holds its own copy of a key in this slot. Presence only.
 *
 * @param {string} slot
 * @returns {Promise<boolean>}
 */
export async function hasBuiltinKey(slot) {
    if (!isTauriTavern()) return false;
    return Boolean(await readLocalCopy(slot));
}

/**
 * Stores a copy of a key pasted in a VectTauri key box inside TauriTavern's
 * extension store so the in-WebView shim can authenticate outbound calls.
 *
 * @param {string} slot
 * @param {string} value
 * @returns {Promise<void>}
 */
export async function rememberBuiltinKey(slot, value) {
    if (!isTauriTavern()) return;
    const trimmed = String(value ?? '').trim();
    if (!slot || !trimmed) return;
    try {
        await storeSetJson(CREDENTIALS_NS, slot, { value: trimmed });
    } catch (error) {
        log.warn(`VectTauri: could not remember key for ${slot}: ${error?.message || error}`);
    }
}

/**
 * Deletes VectTauri's stored copy of a key when cleared from a key box.
 *
 * @param {string} slot
 * @returns {Promise<void>}
 */
export async function forgetBuiltinKey(slot) {
    if (!isTauriTavern() || !slot) return;
    try {
        await storeDeleteJson(CREDENTIALS_NS, slot);
    } catch (error) {
        log.warn(`VectTauri: could not forget key for ${slot}: ${error?.message || error}`);
    }
}

async function readLocalCopy(slot) {
    if (!slot) return '';
    try {
        const stored = await storeGetJson(CREDENTIALS_NS, slot);
        return typeof stored?.value === 'string' ? stored.value.trim() : '';
    } catch {
        return '';
    }
}

// Under TauriTavern, never ask at all: the host refuses /api/secrets/find with 403 unless key
// exposure is allowed and shows a "Backend error" toast for each refusal, so the shim can only
// use a copy pasted in a VectTauri key box. Outside TauriTavern, once refused, stop asking for
// the rest of the session. The flag doubles as the warn-once latch for both paths.
let hostSecretsForbidden = false;
const HOST_SECRET_REFUSED_WARN = 'VectTauri: the host refuses to expose saved keys; paste the key in a VectTauri key box so the built-in shim can use it.';

/**
 * Test hook: forget a host refusal of /api/secrets/find.
 * @internal Resets module state between tests.
 */
export function resetHostSecretProbe() {
    hostSecretsForbidden = false;
}

async function lookupHostSecret(slot, secretId) {
    if (!slot) return '';
    if (isTauriTavern()) {
        if (!hostSecretsForbidden) {
            hostSecretsForbidden = true;
            log.warn(HOST_SECRET_REFUSED_WARN);
        }
        return '';
    }
    if (hostSecretsForbidden) return '';
    try {
        const response = await fetch('/api/secrets/find', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify(secretId ? { key: slot, id: secretId } : { key: slot }),
        });
        if (response.status === 403) {
            hostSecretsForbidden = true;
            log.warn(HOST_SECRET_REFUSED_WARN);
            return '';
        }
        if (!response.ok) return '';
        const data = await response.json();
        const value = typeof data?.value === 'string' ? data.value.trim() : '';
        if (!value || value.startsWith('*')) return '';
        return value;
    } catch {
        return '';
    }
}

/**
 * Resolves a plaintext API key for the built-in shim, returning `''` if none
 * is available (never returns masked values).
 *
 * @param {string} slot
 * @param {{secretId?: string, preferLocal?: boolean}} [options] - preferLocal avoids a forbidden host-secret lookup
 *   when a caller such as Jev can use VectTauri's own copy.
 * @returns {Promise<string>}
 */
export async function resolveBuiltinKey(slot, { secretId, preferLocal = false } = {}) {
    if (preferLocal) {
        const local = await readLocalCopy(slot);
        if (local) return local;
    }
    if (secretId) {
        return (await lookupHostSecret(slot, secretId)) || (await readLocalCopy(slot));
    }
    return (await readLocalCopy(slot)) || (await lookupHostSecret(slot, ''));
}

/**
 * The Qdrant Cloud key for the in-WebView transport: VectTauri's own copy of the
 * key pasted in the Core page's Qdrant key box — the host is never asked for
 * it. Outside TauriTavern there is no VectTauri copy and no built-in
 * transport to use it: a real Similharity plugin resolves the key on the server,
 * so this answers `''` without asking the host.
 *
 * @returns {Promise<string>} The key, or `''` when none is available
 */
export async function resolveQdrantApiKey() {
    if (!canKeepBuiltinKeys()) return '';
    return resolveBuiltinKey(KEY_SLOTS.qdrant);
}
