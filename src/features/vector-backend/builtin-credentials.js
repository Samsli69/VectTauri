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
});

function isTauriTavern() {
    return globalThis.window?.__TAURI_RUNNING__ === true;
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

async function lookupHostSecret(slot, secretId) {
    if (!slot) return '';
    try {
        const response = await fetch('/api/secrets/find', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify(secretId ? { key: slot, id: secretId } : { key: slot }),
        });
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
