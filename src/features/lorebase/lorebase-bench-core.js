/**
 * ============================================================================
 * LOREBASE BENCH — CORE
 * ============================================================================
 * What the LoreBase bench reads and scores, without a model call: its dataset (scenes of the open chat, each with
 * the entries its next reply needed, an inner array being a group found when any of its entries is sent), the
 * scenes it proposes labels for, the candidates keys find in a scene, and a pick's recall, precision and F2 on a
 * scene, averaged per profile and compared B against A.
 * ============================================================================
 */
import { entryTitle } from './lorebase-splitter.js';
import { readJsonObject } from '../../shared/lab-report.js';

export const BENCH_KIND = 'lorebase-bench';
export const SCENES_DEFAULT = 20;
export const SCENES_MAX = 50;
export const CANDIDATE_CAP = 30;
/** How much of a scene's last user message the dataset keeps, to tell the chat was edited. */
export const LAST_USER_MESSAGE_CHARS = 200;

/**
 * Throw an AbortError once the bench's signal aborts: a proposal, a run, or the dry pick under them, stopped.
 * @param {AbortSignal|null} signal
 */
export function throwIfBenchStopped(signal) {
    if (!signal?.aborted) return;
    const error = new Error('The LoreBase bench was stopped.');
    error.name = 'AbortError';
    throw error;
}

const MAX_SCENES = 100;
const MAX_NEEDED = 30;
const MAX_NAME_CHARS = 200;
const MAX_NOTE_CHARS = 2000;
const MAX_ID_CHARS = 120;
const MAX_TITLE_CHARS = 300;
const TOP_LEVEL_KEYS = new Set(['kind', 'version', 'name', 'chatId', 'scenes']);
const SCENE_KEYS = new Set(['id', 'messageIndex', 'lastUserMessage', 'needed', 'note']);
const ENTRY_KEYS = new Set(['book', 'uid', 'title']);
const LATIN_KEY = /^[\p{Script=Latin}\d\s'-]+$/u;
const REGEX_KEY = /^\/.+\/[a-z]*$/s;
const SAME = 1e-9;

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isIndex = value => Number.isInteger(value) && value >= 0;

/** A needed entry's identity, the same for a label and a pick. */
export function entryKey(book, uid) {
    return `${book}\u0000${uid}`;
}

function unknownKeys(value, allowed, path, errors) {
    for (const key of Object.keys(value)) if (!allowed.has(key)) errors.push(`${path}: unknown key "${key}".`);
}

function readEntry(value, path, errors) {
    if (!isPlainObject(value)) {
        errors.push(`${path}: must be an entry {book, uid, title}.`);
        return null;
    }
    unknownKeys(value, ENTRY_KEYS, path, errors);
    if (typeof value.book !== 'string' || !value.book.trim()) errors.push(`${path}.book: must be a lorebook name.`);
    if (!isIndex(value.uid)) errors.push(`${path}.uid: must be an entry uid (a whole number of 0 or more).`);
    if (value.title !== undefined && (typeof value.title !== 'string' || value.title.length > MAX_TITLE_CHARS)) {
        errors.push(`${path}.title: must be text of ${MAX_TITLE_CHARS} characters or fewer.`);
    }
    return { book: value.book, uid: value.uid, title: typeof value.title === 'string' ? value.title : '' };
}

function readNeeded(value, path, errors) {
    if (!Array.isArray(value)) {
        errors.push(`${path}: must be a list of entries and groups.`);
        return [];
    }
    const facts = value.map((item, index) => {
        if (!Array.isArray(item)) return [readEntry(item, `${path}[${index}]`, errors)];
        if (!item.length) errors.push(`${path}[${index}]: a group needs at least one entry.`);
        return item.map((entry, inner) => readEntry(entry, `${path}[${index}][${inner}]`, errors));
    });
    const count = facts.reduce((total, fact) => total + fact.length, 0);
    if (count > MAX_NEEDED) errors.push(`${path}: holds ${count} entries; ${MAX_NEEDED} at most.`);
    return facts;
}

function readScene(value, path, errors) {
    if (!isPlainObject(value)) {
        errors.push(`${path}: must be a scene object.`);
        return null;
    }
    unknownKeys(value, SCENE_KEYS, path, errors);
    if (typeof value.id !== 'string' || !value.id.trim() || value.id.length > MAX_ID_CHARS) {
        errors.push(`${path}.id: must be text of 1 to ${MAX_ID_CHARS} characters.`);
    }
    if (!isIndex(value.messageIndex)) errors.push(`${path}.messageIndex: must be a message index (a whole number of 0 or more).`);
    if (typeof value.lastUserMessage !== 'string' || value.lastUserMessage.length > LAST_USER_MESSAGE_CHARS) {
        errors.push(`${path}.lastUserMessage: must be text of ${LAST_USER_MESSAGE_CHARS} characters or fewer.`);
    }
    if (value.note !== undefined && (typeof value.note !== 'string' || value.note.length > MAX_NOTE_CHARS)) {
        errors.push(`${path}.note: must be text of ${MAX_NOTE_CHARS} characters or fewer.`);
    }
    return {
        id: value.id,
        messageIndex: value.messageIndex,
        lastUserMessage: value.lastUserMessage,
        needed: readNeeded(value.needed, `${path}.needed`, errors),
        note: typeof value.note === 'string' && value.note ? value.note : null,
    };
}

/**
 * Read a LoreBase bench dataset, a JSON object or its text. Never throws.
 * @param {unknown} input
 * @returns {{ok: true, dataset: {kind: string, version: number, name: string|null, chatId: string,
 *   scenes: Array<{id: string, messageIndex: number, lastUserMessage: string,
 *   needed: Array<Array<{book: string, uid: number, title: string}>>, note: string|null}>}, errors: string[]}
 *   | {ok: false, dataset: null, errors: string[]}} needed as facts: each a list of entries, any of which finds it
 */
export function validateBenchDataset(input) {
    const read = readJsonObject(input, 'The dataset must be a JSON object.');
    if (!read.ok) return { ok: false, dataset: null, errors: [read.error] };
    const raw = read.value;
    const errors = [];
    unknownKeys(raw, TOP_LEVEL_KEYS, 'dataset', errors);
    if (raw.kind !== BENCH_KIND) errors.push(`dataset.kind: must be "${BENCH_KIND}".`);
    if (raw.version !== 1) errors.push('dataset.version: must be 1.');
    if (raw.name !== undefined && raw.name !== null && (typeof raw.name !== 'string' || raw.name.length > MAX_NAME_CHARS)) {
        errors.push(`dataset.name: must be text of ${MAX_NAME_CHARS} characters or fewer.`);
    }
    if (typeof raw.chatId !== 'string' || !raw.chatId) errors.push("dataset.chatId: must be the labelled chat's id.");
    let scenes = [];
    if (!Array.isArray(raw.scenes) || !raw.scenes.length || raw.scenes.length > MAX_SCENES) {
        errors.push(`dataset.scenes: must hold 1 to ${MAX_SCENES} scenes.`);
    } else {
        scenes = raw.scenes.map((scene, index) => readScene(scene, `dataset.scenes[${index}]`, errors));
        const seen = new Set();
        for (const scene of scenes) {
            if (!scene || typeof scene.id !== 'string') continue;
            if (seen.has(scene.id)) errors.push(`dataset.scenes: the id "${scene.id}" is used twice.`);
            seen.add(scene.id);
        }
    }
    if (errors.length) return { ok: false, dataset: null, errors };
    return {
        ok: true,
        dataset: { kind: BENCH_KIND, version: 1, name: typeof raw.name === 'string' && raw.name ? raw.name : null, chatId: raw.chatId, scenes },
        errors: [],
    };
}

const plainEntry = entry => ({ book: entry.book, uid: entry.uid, title: entry.title ?? '' });

/**
 * The dataset file of labelled scenes, as validateBenchDataset reads it: a one-entry fact is written as the entry.
 * @param {{name?: string|null, chatId: string, scenes: Array<{id: string, messageIndex: number, lastUserMessage: string,
 *   needed: Array<object|object[]>, note?: string|null}>}} labels
 * @returns {object}
 */
export function benchDatasetOf({ name = null, chatId, scenes }) {
    return {
        kind: BENCH_KIND,
        version: 1,
        ...(name ? { name: String(name).slice(0, MAX_NAME_CHARS) } : {}),
        chatId,
        scenes: scenes.map(scene => ({
            id: scene.id,
            messageIndex: scene.messageIndex,
            lastUserMessage: String(scene.lastUserMessage ?? '').slice(0, LAST_USER_MESSAGE_CHARS),
            needed: scene.needed.map(fact => {
                if (!Array.isArray(fact)) return plainEntry(fact);
                return fact.length === 1 ? plainEntry(fact[0]) : fact.map(plainEntry);
            }),
            ...(scene.note ? { note: scene.note } : {}),
        })),
    };
}

const isContextMessage = message => message && !message.is_system;
const isLabelledUserMessage = message => isContextMessage(message) && message.is_user && typeof message.mes === 'string' && message.mes.trim();

/**
 * The chat indexes of the user messages to label: those with text and at least two messages before them (system
 * messages left out), `count` of them spread evenly, the first and last included.
 * @param {Array<{is_user?: boolean, is_system?: boolean, mes?: string}>} chat
 * @param {number} count
 * @returns {number[]}
 */
export function sceneIndexes(chat, count) {
    const eligible = [];
    let before = 0;
    chat.forEach((message, index) => {
        if (isLabelledUserMessage(message) && before >= 2) eligible.push(index);
        if (isContextMessage(message)) before += 1;
    });
    if (count >= eligible.length) return eligible;
    if (count <= 1) return eligible.slice(-1);
    const step = (eligible.length - 1) / (count - 1);
    return Array.from({ length: count }, (_, position) => eligible[Math.round(position * step)]);
}

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whether a key is in some text: a key of Latin letters and digits as a whole word, case aside; any other key as a
 * substring; a regex key (/.../) never.
 * @param {string} key
 * @param {string} text
 * @returns {boolean}
 */
export function keyMatches(key, text) {
    const trimmed = String(key ?? '').trim();
    if (!trimmed || REGEX_KEY.test(trimmed)) return false;
    if (LATIN_KEY.test(trimmed)) return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(trimmed)}(?![\\p{L}\\p{N}])`, 'iu').test(text);
    return text.toLowerCase().includes(trimmed.toLowerCase());
}

/**
 * The entries whose LoreBase keys or author keys are in a scene's text, in the books' order.
 * @param {string} sceneText
 * @param {Array<{bookName: string, entries: object[], keysByUid?: Record<string, string[]>}>} books
 * @returns {Array<{book: string, uid: number, title: string}>}
 */
export function keyCandidates(sceneText, books) {
    const found = [];
    for (const book of books) {
        for (const entry of book.entries) {
            const keys = [...(book.keysByUid?.[String(entry.uid)] ?? []), ...(Array.isArray(entry.key) ? entry.key : [])];
            if (keys.some(key => keyMatches(key, sceneText))) found.push({ book: book.bookName, uid: entry.uid, title: entryTitle(entry) });
        }
    }
    return found;
}

const asEntry = item => ({ book: item.book ?? item.bookName, uid: item.uid, title: item.title ?? '' });

/**
 * One scene's candidates for its labels: keys' first, then Jev's pick, then High Accuracy's, each entry once with
 * every source that found it, CANDIDATE_CAP at most.
 * @param {{keys: object[], jev: object[], high: object[]}} sources - Entries {book, uid, title} or picks {bookName, uid, title}
 * @returns {{candidates: Array<{book: string, uid: number, title: string, sources: string[]}>, isCapped: boolean}}
 */
export function mergeCandidates({ keys = [], jev = [], high = [] }) {
    const byKey = new Map();
    for (const [source, items] of [['keys', keys], ['jev', jev], ['high', high]]) {
        for (const item of items) {
            const entry = asEntry(item);
            const key = entryKey(entry.book, entry.uid);
            const known = byKey.get(key);
            if (known) {
                if (!known.sources.includes(source)) known.sources.push(source);
            } else {
                byKey.set(key, { ...entry, sources: [source] });
            }
        }
    }
    const all = [...byKey.values()];
    return { candidates: all.slice(0, CANDIDATE_CAP), isCapped: all.length > CANDIDATE_CAP };
}

function uniqueEntries(picks) {
    const byKey = new Map();
    for (const pick of picks ?? []) {
        const entry = asEntry(pick);
        byKey.set(entryKey(entry.book, entry.uid), entry);
    }
    return byKey;
}

function recallOf(facts, sent) {
    if (!facts.length) return { recall: null, foundCount: 0 };
    const foundCount = facts.filter(fact => fact.some(entry => sent.has(entryKey(entry.book, entry.uid)))).length;
    return { recall: foundCount / facts.length, foundCount };
}

/**
 * F2, recall weighted: 5PR / (4P + R); 0 when recall is 0, sent or not; empty when the scene needed nothing.
 * @param {number|null} precision
 * @param {number|null} recall
 * @returns {number|null}
 */
function f2Of(precision, recall) {
    if (recall === null) return null;
    // Nothing the scene needed went in: F2 is 0, as by its definition, even with nothing sent and so no precision.
    if (recall === 0) return 0;
    if (precision === null) return null;
    return (5 * precision * recall) / (4 * precision + recall);
}

/**
 * A pick's score on one labelled scene. A failed pick scores as sending nothing.
 * @param {{needed: Array<Array<{book: string, uid: number, title: string}>>}} scene
 * @param {{picks: object[], sentPicks: object[], tokensSent?: number|null, seconds?: number|null, failure?: string|null}} lore
 * @returns {{recall: number|null, precision: number|null, f2: number|null, pickedRecall: number|null, entriesSent: number,
 *   tokensSent: number|null, seconds: number|null, failure: string|null, neededCount: number, foundCount: number,
 *   found: object[], missed: object[], missedFacts: object[][], extra: object[]}} missedFacts holds each missed fact,
 *   the group of entries any one of which the scene needed; missed, their entries flat
 */
export function scoreScene(scene, lore) {
    const failure = lore.failure ?? null;
    const sent = failure ? new Map() : uniqueEntries(lore.sentPicks);
    const picked = failure ? new Map() : uniqueEntries(lore.picks);
    const facts = scene.needed;
    const neededKeys = new Set(facts.flat().map(entry => entryKey(entry.book, entry.uid)));
    const { recall, foundCount } = recallOf(facts, sent);
    const sentEntries = [...sent.entries()];
    const found = sentEntries.filter(([key]) => neededKeys.has(key)).map(([, entry]) => entry);
    const precision = sent.size ? found.length / sent.size : null;
    const missedFacts = facts.filter(fact => !fact.some(entry => sent.has(entryKey(entry.book, entry.uid)))).map(fact => fact.map(plainEntry));
    return {
        recall,
        precision,
        f2: f2Of(precision, recall),
        pickedRecall: recallOf(facts, picked).recall,
        entriesSent: sent.size,
        tokensSent: failure ? 0 : (Number.isFinite(lore.tokensSent) ? lore.tokensSent : null),
        seconds: Number.isFinite(lore.seconds) ? lore.seconds : null,
        failure,
        neededCount: facts.length,
        foundCount,
        found,
        missed: missedFacts.flat(),
        missedFacts,
        extra: sentEntries.filter(([key]) => !neededKeys.has(key)).map(([, entry]) => entry),
    };
}

function meanOf(rows, field) {
    const values = rows.map(row => row[field]).filter(value => typeof value === 'number' && Number.isFinite(value));
    return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
}

/**
 * A profile's figures over its scenes: macro averages of the values that are not empty, micro recall, failed scenes.
 * @param {Array<ReturnType<typeof scoreScene>>} rows
 * @returns {{precision: number|null, recall: number|null, f2: number|null, pickedRecall: number|null,
 *   microRecall: number|null, avgEntriesSent: number|null, avgTokensSent: number|null, avgSeconds: number|null,
 *   failedScenes: number, sceneCount: number}}
 */
export function aggregateBench(rows) {
    const needed = rows.reduce((total, row) => total + row.neededCount, 0);
    const found = rows.reduce((total, row) => total + row.foundCount, 0);
    const ran = rows.filter(row => !row.failure);
    return {
        precision: meanOf(rows, 'precision'),
        recall: meanOf(rows, 'recall'),
        f2: meanOf(rows, 'f2'),
        pickedRecall: meanOf(rows, 'pickedRecall'),
        microRecall: needed ? found / needed : null,
        avgEntriesSent: meanOf(ran, 'entriesSent'),
        avgTokensSent: meanOf(ran, 'tokensSent'),
        avgSeconds: meanOf(rows, 'seconds'),
        failedScenes: rows.filter(row => row.failure).length,
        sceneCount: rows.length,
    };
}

/** -1, 0 or 1 when both are numbers and B is lower, the same or higher; null when either is empty. */
function sign(a, b) {
    if (typeof a !== 'number' || typeof b !== 'number') return null;
    if (Math.abs(b - a) <= SAME) return 0;
    return b > a ? 1 : -1;
}

function outcomeOf(a, b) {
    if (a.failure || b.failure) {
        if (a.failure && b.failure) return 'same';
        return b.failure ? 'worse' : 'better';
    }
    const recall = sign(a.recall, b.recall);
    if (recall) return recall > 0 ? 'better' : 'worse';
    const precision = sign(a.precision, b.precision);
    if (precision) return precision > 0 ? 'better' : 'worse';
    const tokens = sign(a.tokensSent, b.tokensSent);
    if (tokens) return tokens < 0 ? 'better' : 'worse';
    return 'same';
}

/**
 * Profile B against A: the deltas B - A of their figures, and per scene whether B did better, worse or the same:
 * recall first, then precision, then fewer tokens sent.
 * @param {Array<{id: string}>} rowsA - Scored scenes with their id
 * @param {Array<{id: string}>} rowsB
 * @returns {{deltas: Record<string, number|null>, summary: {better: number, worse: number, same: number},
 *   outcomes: Record<string, 'better'|'worse'|'same'>}}
 */
export function compareBench(rowsA, rowsB) {
    const aggregateA = aggregateBench(rowsA);
    const aggregateB = aggregateBench(rowsB);
    const deltas = {};
    for (const key of Object.keys(aggregateA)) {
        if (key === 'sceneCount') continue;
        const [a, b] = [aggregateA[key], aggregateB[key]];
        deltas[key] = typeof a === 'number' && typeof b === 'number' ? b - a : null;
    }
    const byId = new Map(rowsB.map(row => [row.id, row]));
    const outcomes = {};
    const summary = { better: 0, worse: 0, same: 0 };
    for (const rowA of rowsA) {
        const rowB = byId.get(rowA.id);
        if (!rowB) continue;
        const outcome = outcomeOf(rowA, rowB);
        outcomes[rowA.id] = outcome;
        summary[outcome] += 1;
    }
    return { deltas, summary, outcomes };
}
