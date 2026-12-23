/**
 * VectTauri - Built-in Store
 *
 * Key-value storage abstraction for built-in Similharity mode.
 *
 * In TauriTavern: uses the host's per-chat persistent KV API
 * (`window.__TAURITAVERN__.api.chat` → store.setJson/getJson/listKeys/deleteJson).
 * Outside TauriTavern (desktop ST / tests): falls back to a namespaced tree in
 * `extension_settings.vecttauri.builtinStores` so unit tests and standard ST
 * installs keep working.
 *
 * Data layout:
 *   - Chunk metadata (per-chat): namespace `chunkmeta::<collectionId>`, key = hash
 *     → TT store.* in TauriTavern, settings fallback elsewhere.
 *   - Collection registry (global/cross-chat): namespace `__vecttauri_registry`
 *     → always settings-backed (TT store is per-chat, registry must be visible
 *     from every chat) via the global* functions.
 */

import { extension_settings, saveSettingsDebounced } from '../../sillytavern/settings.js';

const SETTINGS_FALLBACK_KEY = 'builtinStores';
const GLOBAL_SETTINGS_KEY = 'builtinGlobal';
/** @type {object|null} Lazily-resolved TauriTavern chat API handle */

/**
 * Resolves the TT GLOBAL extension store handle once per session.
 *
 * Correct store per types.d.ts (2026-10-30): `window.__TAURITAVERN__.api`
 * is TauriTavernHostApi → **`api.extension.store`** is the GLOBAL
 * extension KV (TauriTavernExtensionStoreApi — setJson/getJson/tryGetJson/
 * listKeys/deleteJson, table-aware). Collections live in the native redb
 * vector store which is GLOBAL, so chunk metadata must be global too —
 * storing it in the per-chat `api.chat→handle.store` made Database Browser
 * "View chunks" read from a different scope than insert wrote to
 * ("No chunks found in this collection" bug).
 *
 * Ponytail rules: resolve whatever shape is present (api.chat may be a
 * factory), verify the methods exist, and on ANY mismatch return null so
 * callers fall back to the settings tree. Preference order:
 *   1. api.extension.store  (global — correct)
 *   2. api.chat() handle     (per-chat — legacy fallback, still better
 *                             than losing data to the settings tree)
 * @returns {Promise<object|null>} A verified store handle, or null.
 */
async function getTTStore() {
    const candidates = [];
    try {
        const root = window?.__TAURITAVERN__?.api;
        if (!root) return null;
        if (root.extension?.store) candidates.push(root.extension.store);
        let chatHandle = root.chat;
        // A throwing chat factory (host not ready for per-chat handles) must not lose the candidates
        // already collected above — extension.store is the correct global handle anyway.
        if (typeof chatHandle === 'function') {
            try { chatHandle = await chatHandle(); } catch { chatHandle = null; }
        }
        if (chatHandle?.store) candidates.push(chatHandle.store);
    } catch {
        return null;
    }
    for (const store of candidates) {
        if (store && typeof store.setJson === 'function' && typeof store.getJson === 'function') {
            return store;
        }
    }
    return null;
}

/** @type {object|null} resolved store handle (null = not resolved or unavailable) */
let ttStore = null;
/** @type {Promise<object|null>|null} in-flight resolution */
let ttStorePromise = null;

/**
 * Awaits the verified store handle (single-flight while a probe is in flight).
 * Only a positive resolution is cached: a null (host API not there yet) is forgotten as soon as the
 * probe settles, so the next call re-probes and a late-appearing TauriTavern API is still found
 * instead of the settings fallback being locked in for the whole session.
 * @returns {Promise<object|null>}
 */
async function ttStoreOrFallback() {
    if (ttStore) return ttStore;
    if (!ttStorePromise) {
        const probe = getTTStore()
            .then(s => { if (s) ttStore = s; return s; })
            .finally(() => { if (ttStorePromise === probe) ttStorePromise = null; });
        ttStorePromise = probe;
    }
    return ttStorePromise;
}

let _storeEpoch = 0;

/** Current store reset epoch, used by in-memory caches to detect test resets. */
export function getBuiltinStoreEpoch() {
    return _storeEpoch;
}

/**
 * Test hook: forces re-probe of the TT environment.
 * @internal Resets module state between tests.
 */
export function resetBuiltinStoreProbe() {
    ttStore = null;
    ttStorePromise = null;
    _storeEpoch += 1;
}


// ---------------------------------------------------------------------------
// Component sanitization — TT store contract (file_extension_store_repository.rs)
// ---------------------------------------------------------------------------
// TT validates BOTH namespace and key against [A-Za-z0-9_.-] with no leading
// dot (validate_component). Collection IDs routinely contain ':' and other
// characters (vf_eventbase:<char>:<uuid>), so raw use of them as a namespace
// fails with "Invalid extension store namespace". Sanitize at THIS single
// choke point — every caller (shim, registry, DB browser) goes through these
// functions, so no call site needs to remember the rule.

/**
 * Sanitizes a namespace or key to TT's store component contract
 * ([A-Za-z0-9_.-], no leading dot — file_extension_store_repository.rs).
 *
 * The previous %-escaped scheme still emitted `%`, which TT itself REJECTS
 * (it is not in [A-Za-z0-9_.-]) — so sanitized namespaces kept failing with
 * "Invalid extension store namespace". Correction: use HEX ONLY.
 *
 * Rules (injective for the data this extension actually produces):
 *  - already-valid components pass through unchanged;
 *  - anything else becomes `hex_` + lowercase hex of its UTF-8 bytes, so the
 *    output alphabet is pure [0-9a-f] (+ the 'hex_' prefix, whose 'h'/'x' are
 *    NOT hex digits and therefore can never collide with a raw chunk hash key).
 *    Namespaces in this codebase ALWAYS contain "::", so they ALWAYS take the
 *    encoded branch and never collide with the raw branch.
 * @param {string} raw
 * @returns {string}
 */
export function sanitizeStoreComponent(raw) {
    const value = String(raw ?? '').trim();
    if (!value) return '_empty';
    if (/^[A-Za-z0-9_.-]+$/.test(value) && !value.startsWith('.')) {
        return value;
    }
    const bytes = new TextEncoder().encode(value);
    let hex = '';
    for (const b of bytes) hex += b.toString(16).padStart(2, '0');
    return `hex_${hex}`;
}

/**
 * Reverses sanitizeStoreComponent (used to turn listKeys output back into
 * raw keys before passing them to delete/get — those re-sanitize internally).
 * @param {string} encoded
 * @returns {string}
 */
export function unescapeStoreComponent(encoded) {
    const value = String(encoded ?? '');
    if (!value.startsWith('hex_')) return value;
    const hex = value.slice(4);
    if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/.test(hex)) return value;
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return new TextDecoder().decode(bytes);
}

// ---------------------------------------------------------------------------
// Settings fallback (non-TT environments)
// ---------------------------------------------------------------------------

function getFallbackTree() {
    if (!extension_settings.vecttauri) extension_settings.vecttauri = {};
    if (!extension_settings.vecttauri[SETTINGS_FALLBACK_KEY]) {
        extension_settings.vecttauri[SETTINGS_FALLBACK_KEY] = {};
    }
    return extension_settings.vecttauri[SETTINGS_FALLBACK_KEY];
}

// ---------------------------------------------------------------------------
// Public KV API
// ---------------------------------------------------------------------------

/**
 * Writes a JSON value under a namespace/key.
 * @param {string} namespace
 * @param {string} key
 * @param {*} value - JSON-serializable value
 * @returns {Promise<void>}
 */
// While TauriTavern runs, its store is the only home chunk metadata and key
// copies may use: a write that lands in the settings fallback before the host
// store appears would be invisible to every later read through the real store
// (split-brain data loss), and a key copy there would sit in settings.json.
// So those writes refuse instead, and the caller hears it; outside TauriTavern
// (tests, standard ST) the settings tree is the store and persists like the
// global tree below.
function tauriStoreUnresolved(store) {
    return !store && globalThis.window?.__TAURI_RUNNING__ === true;
}

const STORE_UNRESOLVED = () => new Error('VectTauri: the TauriTavern store is not ready yet, so nothing was written. Try again in a moment.');

export async function storeSetJson(namespace, key, value) {
    namespace = sanitizeStoreComponent(namespace);
    key = sanitizeStoreComponent(key);
    const store = await ttStoreOrFallback();
    if (store) {
        await store.setJson({ namespace, key, value });
        return;
    }
    if (tauriStoreUnresolved(store)) throw STORE_UNRESOLVED();
    const tree = getFallbackTree();
    if (!tree[namespace]) tree[namespace] = {};
    tree[namespace][key] = value;
    saveSettingsDebounced?.();
}

/** How many times a host store read is tried before its failure is reported. */
const STORE_READ_ATTEMPTS = 2;

/**
 * Reads one entry from a TauriTavern store handle, telling absence from a failed read: absence is null, a read that
 * fails twice throws. tryGetJson (the global store shape) answers absence outright; getJson is its fallback, and the
 * host's own key list tells a key getJson refused because it is not there (an empty store) from a real failure. A read
 * that fails is never reported as absence: callers that list or export must not go on with part of the data missing.
 *
 * @param {object} store - A verified host store handle
 * @param {string} namespace - Sanitized namespace
 * @param {string} key - Sanitized key
 * @returns {Promise<*|null>} The stored value, or null when the key is absent
 * @throws {Error} When the store could not be read on either attempt and the key is not proven absent
 */
async function readHostStoreJson(store, namespace, key) {
    let lastError = null;
    if (typeof store.tryGetJson === 'function') {
        for (let attempt = 1; attempt <= STORE_READ_ATTEMPTS; attempt++) {
            try {
                const res = await store.tryGetJson({ namespace, key });
                if (res && typeof res === 'object' && 'found' in res) return res.found ? (res.value ?? null) : null;
                lastError = new Error(`tryGetJson answered without a found flag for ${namespace}/${key}`);
            } catch (error) {
                lastError = error;
            }
        }
    }
    if (typeof store.getJson === 'function') {
        for (let attempt = 1; attempt <= STORE_READ_ATTEMPTS; attempt++) {
            try {
                return (await store.getJson({ namespace, key })) ?? null;
            } catch (error) {
                lastError = error;
            }
        }
    }
    // Both readers failed. A key the host's own list says is not there is absent (getJson may refuse a missing entry
    // on an empty store); anything else — the key is listed, or the list cannot tell — is a read failure to report.
    if (await isKeyAbsent(store, namespace, key)) return null;
    throw new Error(
        `VectTauri: the store could not read ${namespace}/${key} after ${STORE_READ_ATTEMPTS} attempts: ${lastError?.message || lastError}`,
        { cause: lastError },
    );
}

/**
 * Reads a JSON value from a namespace/key.
 * @param {string} namespace
 * @param {string} key
 * @returns {Promise<*|null>} The stored value, or null when absent.
 * @throws {Error} When the host store could not be read (absence is still null); an unreadable entry is never reported
 *   as an empty one
 */
export async function storeGetJson(namespace, key) {
    namespace = sanitizeStoreComponent(namespace);
    key = sanitizeStoreComponent(key);
    const store = await ttStoreOrFallback();
    if (store) {
        // Prefer tryGetJson (global store shape): returns {found, value} and
        // never throws for a missing key. getJson on the same store may throw
        // or reject for absent keys depending on the backend table.
        return readHostStoreJson(store, namespace, key);
    }
    if (tauriStoreUnresolved(store)) throw STORE_UNRESOLVED();
    return getFallbackTree()[namespace]?.[key] ?? null;
}

/** Whether the host's own list shows a key is not there; false when it cannot tell. */
async function isKeyAbsent(store, namespace, key) {
    try {
        const keys = await store.listKeys({ namespace });
        return Array.isArray(keys) && !keys.includes(key);
    } catch {
        return false; // EXPECTED: the deletion's own error is the one to show
    }
}

/**
 * Deletes a key from a namespace. A key already gone is deleted: TauriTavern refuses to delete one it does not have,
 * and a deletion cut halfway must still be finished by the next one.
 * @param {string} namespace
 * @param {string} key
 * @returns {Promise<void>}
 */
export async function storeDeleteJson(namespace, key) {
    namespace = sanitizeStoreComponent(namespace);
    key = sanitizeStoreComponent(key);
    const store = await ttStoreOrFallback();
    if (store) {
        try {
            await store.deleteJson({ namespace, key });
        } catch (error) {
            if (!await isKeyAbsent(store, namespace, key)) throw error;
        }
        return;
    }
    if (tauriStoreUnresolved(store)) throw STORE_UNRESOLVED();
    const tree = getFallbackTree();
    if (tree[namespace]) delete tree[namespace][key];
    saveSettingsDebounced?.();
}

/**
 * Lists all keys in a namespace.
 * @param {string} namespace
 * @returns {Promise<string[]>}
 */
export async function storeListKeys(namespace) {
    namespace = sanitizeStoreComponent(namespace);
    const store = await ttStoreOrFallback();
    if (store) {
        const res = await store.listKeys({ namespace });
        return Array.isArray(res) ? res : [];
    }
    if (tauriStoreUnresolved(store)) throw STORE_UNRESOLVED();
    return Object.keys(getFallbackTree()[namespace] ?? {});
}

/**
 * Drops an entire namespace (used by purge flows).
 * TT has no dropNamespace, so this enumerates and deletes keys.
 * @param {string} namespace
 * @returns {Promise<void>}
 */
export async function storeDropNamespace(namespace) {
    // NOTE: no sanitize here — storeListKeys/storeDeleteJson sanitize the raw
    // namespace themselves, and pre-sanitizing would double-encode (%3a → %253a)
    // and read/delete a namespace that was never written.
    const encodedKeys = await storeListKeys(namespace);
    await parallelInSlices(encodedKeys, STORE_SLICE_SIZE, encoded => storeDeleteJson(namespace, unescapeStoreComponent(encoded)));
}

/** At most this many store reads in flight at once when batching record loads. */
export const STORE_SLICE_SIZE = 32;

/**
 * Runs `fn` over `values` in consecutive slices of at most `limit`, waiting for
 * a slice to settle before starting the next. Results keep input order.
 * @param {Array} values
 * @param {number} limit
 * @param {(value: *, index: number) => Promise<*>} fn
 * @returns {Promise<Array>}
 */
export async function parallelInSlices(values, limit, fn) {
    const results = new Array(values.length);
    const size = Math.max(1, Math.floor(Number(limit)) || 1);
    for (let start = 0; start < values.length; start += size) {
        const slice = values.slice(start, start + size);
        // Settle the whole slice before propagating a failure: already-launched
        // siblings must land before callers (e.g. a queued write behind this one)
        // are released to run, or an orphaned write can resurrect a deleted record.
        const settled = await Promise.allSettled(slice.map(async (value, i) => fn(value, start + i)));
        for (const outcome of settled) {
            if (outcome.status === 'rejected') throw outcome.reason;
        }
        for (let i = 0; i < settled.length; i++) results[start + i] = settled[i].value;
    }
    return results;
}

// ---------------------------------------------------------------------------
// Global (cross-chat) storage — settings-backed everywhere
// ---------------------------------------------------------------------------
// TT's store.* is per-chat, so anything that must be visible from every chat
// (collection registry, per-collection model info) lives in
// extension_settings.vecttauri instead. Small JSON values only.

function getGlobalTree() {
    if (!extension_settings.vecttauri) extension_settings.vecttauri = {};
    if (!extension_settings.vecttauri[GLOBAL_SETTINGS_KEY]) {
        extension_settings.vecttauri[GLOBAL_SETTINGS_KEY] = {};
    }
    return extension_settings.vecttauri[GLOBAL_SETTINGS_KEY];
}

/**
 * Writes a JSON value to global (cross-chat) storage.
 * @param {string} namespace
 * @param {string} key
 * @param {*} value
 * @returns {Promise<void>}
 */
export async function globalSetJson(namespace, key, value) {
    const tree = getGlobalTree();
    if (!tree[namespace]) tree[namespace] = {};
    tree[namespace][key] = value;
    // Persist like registerCollection does: this tree holds the cross-chat registry, and a write no
    // later writer happens to save would be lost on restart. Optional call: host test doubles that
    // mock script.js minimally may not provide the saver.
    saveSettingsDebounced?.();
}

/**
 * Reads a JSON value from global (cross-chat) storage.
 * @param {string} namespace
 * @param {string} key
 * @returns {Promise<*|null>}
 */
export async function globalGetJson(namespace, key) {
    return getGlobalTree()[namespace]?.[key] ?? null;
}

/**
 * Deletes a key from global (cross-chat) storage.
 * @param {string} namespace
 * @param {string} key
 * @returns {Promise<void>}
 */
export async function globalDeleteJson(namespace, key) {
    const tree = getGlobalTree();
    if (tree[namespace]) delete tree[namespace][key];
    saveSettingsDebounced?.();
}

/**
 * Lists keys in a global namespace.
 * @param {string} namespace
 * @returns {Promise<string[]>}
 */
export async function globalListKeys(namespace) {
    return Object.keys(getGlobalTree()[namespace] ?? {});
}
