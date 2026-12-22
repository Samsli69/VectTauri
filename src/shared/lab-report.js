/**
 * ============================================================================
 * LAB REPORT HELPERS
 * ============================================================================
 * What Recall Lab and the LoreBase bench share in a run's report: settings cloned and compared as canonical JSON,
 * profile B's overrides validated and deep-merged, the settings snapshot each profile ran with (internal state left
 * out, credential-looking values redacted) and its hash, the environment, number formats and the file name.
 * ============================================================================
 */
import { loadExtensionManifest } from './extension-manifest.js';
import { redactKeyMaterial, redactUrl } from './server-error-text.js';
import { sha256 } from './sha256.js';

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

/**
 * A lab file's JSON object, from its text or as given.
 * @param {unknown} input - JSON text, or the parsed value
 * @param {string} notObjectMessage - What to say when it is not a JSON object
 * @returns {{ok: true, value: object, error: null}|{ok: false, value: null, error: string}}
 */
export function readJsonObject(input, notObjectMessage) {
    let raw = input;
    if (typeof raw === 'string') {
        try {
            raw = JSON.parse(raw);
        } catch (error) {
            return { ok: false, value: null, error: `Invalid JSON: ${error.message}` };
        }
    }
    if (!isPlainObject(raw)) return { ok: false, value: null, error: notObjectMessage };
    return { ok: true, value: raw, error: null };
}

/** Deep copy of a settings-shaped value (plain objects and arrays copied; other values kept by reference). */
export function cloneSettings(value) {
    if (Array.isArray(value)) return value.map(cloneSettings);
    if (isPlainObject(value)) {
        const copy = {};
        for (const [key, item] of Object.entries(value)) copy[key] = cloneSettings(item);
        return copy;
    }
    return value;
}

/**
 * A stable JSON form for hashing: object keys sorted, undefined object members
 * skipped, undefined array members written as null, exactly as JSON.stringify
 * would write them. Two equal datasets or settings snapshots always give the
 * same text, whatever order their keys were built in.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalJson(value) {
    if (value === undefined) return 'null';
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
    const keys = Object.keys(value).filter(key => value[key] !== undefined).sort();
    return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function cloneOverrideValue(value, path, errors, ancestors) {
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
    if (typeof value === 'undefined') return undefined;
    if (Array.isArray(value)) {
        if (ancestors.has(value)) {
            errors.push(`${path}: circular override.`);
            return undefined;
        }
        ancestors.add(value);
        const copy = value.map((item, index) => cloneOverrideValue(item, `${path}[${index}]`, errors, ancestors));
        ancestors.delete(value);
        return copy;
    }
    if (isPlainObject(value)) {
        if (ancestors.has(value)) {
            errors.push(`${path}: circular override.`);
            return undefined;
        }
        ancestors.add(value);
        const copy = {};
        for (const [key, item] of Object.entries(value)) {
            if (DANGEROUS_KEYS.has(key)) {
                errors.push(`${path}: key "${key}" is not allowed.`);
                continue;
            }
            copy[key] = cloneOverrideValue(item, `${path}.${key}`, errors, ancestors);
        }
        ancestors.delete(value);
        return copy;
    }
    errors.push(`${path}: must be a JSON value.`);
    return undefined;
}

/**
 * Validate profile B's setting overrides (a JSON object, or its JSON text). Empty text
 * means no profile B. Never throws.
 *
 * @param {unknown} input
 * @returns {{ok: boolean, overrides: object|null, errors: string[]}}
 */
export function validateOverrides(input) {
    if (input === undefined || input === null) return { ok: true, overrides: null, errors: [] };
    let raw = input;
    if (typeof raw === 'string') {
        if (!raw.trim()) return { ok: true, overrides: null, errors: [] };
        try {
            raw = JSON.parse(raw);
        } catch (error) {
            return { ok: false, overrides: null, errors: [`Invalid JSON: ${error.message}`] };
        }
    }
    if (!isPlainObject(raw)) return { ok: false, overrides: null, errors: ['Overrides must be a JSON object of setting names and values.'] };
    const errors = [];
    const overrides = cloneOverrideValue(raw, 'overrides', errors, new Set());
    if (errors.length) return { ok: false, overrides: null, errors };
    return { ok: true, overrides, errors: [] };
}

function mergeOverrideInto(target, overrides) {
    const merged = cloneSettings(target);
    for (const [key, value] of Object.entries(overrides)) {
        if (isPlainObject(value) && isPlainObject(merged[key])) merged[key] = mergeOverrideInto(merged[key], value);
        else merged[key] = cloneSettings(value);
    }
    return merged;
}

/**
 * Deep-merge validated overrides over a settings object, cloning both so neither the
 * caller's settings nor the overrides are mutated.
 *
 * @param {object} settings
 * @param {object|null} overrides
 * @returns {object}
 */
export function mergeSettings(settings, overrides) {
    if (!isPlainObject(settings)) throw new TypeError('Settings must be an object.');
    if (!isPlainObject(overrides)) return cloneSettings(settings);
    return mergeOverrideInto(settings, overrides);
}

/**
 * The only objects and lists a snapshot keeps. Every other one is a store the settings also hold: collections, the
 * chats' Story State notes, LoreBase's books, former character names. A store added later is left out unless named here.
 */
const SNAPSHOT_KEPT_OBJECTS = new Set(['cleaning', 'debug_domain']);

/** Single values that are internal state, not settings. */
const SNAPSHOT_OMIT_KEYS = new Set(['superadmin']);

const isSnapshotEntry = ([key, item]) => !SNAPSHOT_OMIT_KEYS.has(key)
    && (item === null || typeof item !== 'object' || SNAPSHOT_KEPT_OBJECTS.has(key));

/** A setting name that looks like a credential is redacted rather than copied. */
const SECRET_KEY = /(^|[_-])(api[_-]?key|secret|token|password|authorization)(?=$|[_-])/i;

/** A setting name that holds an address, which can carry a password or a key itself. */
const URL_KEY = /(^|_)(url|host|address)$/i;

const EMBEDDING_MODEL_FIELDS = Object.freeze({
    openrouter: 'embedding_openrouter_model',
    ollama: 'embedding_ollama_model',
    vllm: 'embedding_vllm_model',
    custom: 'embedding_vllm_model',
});

const encoder = new TextEncoder();

function redactEntry(key, item) {
    if (SECRET_KEY.test(key)) return '[redacted]';
    return URL_KEY.test(key) && typeof item === 'string' ? redactUrl(item) : redactSnapshot(item);
}

/**
 * Copy a settings value, or profile B's overrides, replacing secret-looking entries with a marker, and what an address
 * holds of one.
 */
export function redactSnapshot(value) {
    if (Array.isArray(value)) return value.map(redactSnapshot);
    if (value && typeof value === 'object') {
        const copy = {};
        for (const [key, item] of Object.entries(value)) {
            copy[key] = redactEntry(key, item);
        }
        return copy;
    }
    return value;
}

/**
 * A failure's text as a report holds it. It can quote a stored URL, so the value of each query parameter is removed too,
 * and the words after the URL stay.
 *
 * @param {unknown} text
 * @returns {string}
 */
export function redactFailureText(text) {
    return redactKeyMaterial(text).replace(/([?&][^=&#\s"']+=)[^&#\s"']*/g, '$1[removed]');
}

/**
 * The settings a profile actually ran with, ready to put in the report. What the settings
 * hold about chats, characters, books and collections is left out, and credential-looking
 * values are replaced by `[redacted]`; every single-value setting is kept, including the
 * ones that decide retrieval, ranking, dedup and budgets.
 *
 * @param {object} settings
 * @returns {object}
 */
function settingsSnapshot(settings) {
    return redactSnapshot(Object.fromEntries(Object.entries(settings).filter(isSnapshotEntry)));
}

/** The SHA-256 hex digest of some text, with the same bytes in a secure context and on plain http. */
export function sha256Hex(text) {
    return Array.from(sha256(encoder.encode(text)), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** The effective settings, their snapshot and the hash that identifies that snapshot. */
export function snapshotWithHash(settings) {
    const snapshot = settingsSnapshot(settings);
    return { settings: snapshot, settingsHash: sha256Hex(canonicalJson(snapshot)) };
}

/** The embedding provider, model and profile the run used, as far as settings can say. */
export function embeddingInfoOf(settings) {
    const provider = typeof settings.embedding_provider === 'string' ? settings.embedding_provider : null;
    const modelField = provider ? EMBEDDING_MODEL_FIELDS[provider] : null;
    return {
        provider,
        model: modelField && typeof settings[modelField] === 'string' && settings[modelField] ? settings[modelField] : null,
        connectionProfileId: typeof settings.embedding_connection_profile_id === 'string' && settings.embedding_connection_profile_id
            ? settings.embedding_connection_profile_id
            : null,
    };
}

/** The manifest version, or null when the manifest cannot be read (for example in a unit test). */
export async function extensionVersionOf() {
    try {
        const manifest = await loadExtensionManifest();
        return typeof manifest?.version === 'string' ? manifest.version : null;
    } catch {
        return null;
    }
}

/**
 * A number for display, or an em dash when it is missing.
 *
 * @param {unknown} value
 * @param {number} [digits]
 * @returns {string}
 */
export function formatNumber(value, digits = 2) {
    return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—';
}

/**
 * A signed number for a B - A delta.
 *
 * @param {unknown} value
 * @param {number} [digits]
 * @returns {string}
 */
export function formatDelta(value, digits = 2) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    return `${value > 0 ? '+' : ''}${value.toFixed(digits)}`;
}

/**
 * A ratio (0..1) as a percentage.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function formatPercent(value) {
    return typeof value === 'number' && Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '—';
}

/**
 * A lab file's name: the prefix, a slug of the dataset name and a UTC timestamp.
 *
 * @param {string} prefix - Such as vectfox-recall-lab
 * @param {unknown} name
 * @param {Date} [date]
 * @returns {string}
 */
export function labFileName(prefix, name, date = new Date()) {
    const slug = String(name ?? 'dataset')
        .normalize('NFD').replace(/\p{M}/gu, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'dataset';
    const stamp = date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    return `${prefix}-${slug}-${stamp}.json`;
}
