/**
 * ============================================================================
 * RECALL LAB — PURE CORE
 * ============================================================================
 * A labelled question set for EventBase retrieval: dataset schema and validation,
 * per-question and aggregate metrics, evaluation of one or two runs (profile A and
 * optional profile B), and the settings-override merge the runner applies.
 *
 * No SillyTavern, no network, no IndexedDB. Everything here is deterministic and
 * pure, so the metrics can be tested on known cases without a chat open.
 *
 * Metrics (computed per question, then averaged across questions):
 *  - recallAtK:  expected IDs found among the first K injected events / expected IDs
 *  - recallAll:  expected IDs found among every injected event / expected IDs
 *                ("couverture des attendus")
 *  - mrr:        1 / rank of the first expected event within the first K, else 0
 *  - ndcgAtK:    binary-relevance nDCG@K over the first K injected events
 *  - contamination: forbidden IDs injected (count, rate per question, and micro rate)
 *  - falseSupersession: stale IDs injected (count, rate per question, and micro rate)
 *  - injectedCount / injectedBytes: what the run injected, and its UTF-8 size
 * All matching is exact on the trimmed string form of the IDs stored by EventBase
 * (`event_id`, or the vector hash when an event has none).
 * ============================================================================
 */

/** The dataset versions read: 2 adds "one of these is enough" groups in expectedEventIds and a matching object. */
export const SUPPORTED_DATASET_VERSIONS = Object.freeze([1, 2]);
/** The fact matcher's options when a version-2 dataset names none (recall-lab-match-core.js). */
export const DEFAULT_MATCHING = Object.freeze({ summaryThreshold: 0.5, sameType: true });
/** Evaluation K when neither the runner nor the dataset names one. */
export const DEFAULT_K = 10;
export const MAX_K = 50;
export const MAX_QUESTIONS = 500;
export const MAX_EVENT_IDS_PER_QUESTION = 20;
const MAX_ID_CHARS = 120;
const MAX_QUERY_CHARS = 4000;
const MAX_NOTE_CHARS = 2000;
const MAX_SCENARIO_EVENTS = 1000;

const TOP_LEVEL_KEYS = new Set(['version', 'name', 'description', 'scenario', 'k', 'matching', 'questions']);
const MATCHING_KEYS = new Set(['summaryThreshold', 'sameType']);
const QUESTION_KEYS = new Set(['id', 'query', 'expectedEventIds', 'forbiddenEventIds', 'staleEventIds', 'type', 'note']);
const SCENARIO_KEYS = new Set(['name', 'description', 'events']);
const SCENARIO_EVENT_KEYS = new Set(['event_id', 'event_type', 'summary', 'updates']);
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const COMPARED_METRICS = Object.freeze([
    'recallAtK', 'recallAll', 'microRecallAtK', 'mrr', 'ndcgAtK', 'completeRecallAtK',
    'contaminationCount', 'contaminationRate', 'falseSupersessionCount', 'falseSupersessionRate',
    'avgInjectedCount', 'avgInjectedBytes', 'failedQuestions',
]);

/** An error a Recall Lab caller can show as-is; issues lists every schema problem found. */
export class RecallLabError extends Error {
    /**
     * @param {string} message
     * @param {{issues?: string[]}} [options]
     */
    constructor(message, { issues = [] } = {}) {
        super(message);
        this.name = 'RecallLabError';
        this.issues = Array.isArray(issues) ? issues : [];
    }
}

const has = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

function readString(value, path, maxChars, errors, { required = false, allowEmpty = false } = {}) {
    if (value === undefined || value === null) {
        if (required) errors.push(`${path}: required.`);
        return undefined;
    }
    if (typeof value !== 'string') {
        errors.push(`${path}: must be a string.`);
        return undefined;
    }
    const text = value.trim();
    if (!text && !allowEmpty) {
        errors.push(`${path}: must not be empty.`);
        return undefined;
    }
    if (text.length > maxChars) {
        errors.push(`${path}: at most ${maxChars} characters.`);
        return text.slice(0, maxChars);
    }
    return text;
}

function readIdList(value, path, errors, { min = 0 } = {}) {
    if (!Array.isArray(value)) {
        errors.push(`${path}: must be an array of event IDs.`);
        return [];
    }
    if (value.length < min) errors.push(`${path}: at least ${min} ID(s).`);
    if (value.length > MAX_EVENT_IDS_PER_QUESTION) errors.push(`${path}: at most ${MAX_EVENT_IDS_PER_QUESTION} IDs.`);
    const ids = [];
    const seen = new Set();
    value.forEach((raw, index) => {
        const id = typeof raw === 'string' ? raw.trim() : typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : '';
        if (!id) {
            errors.push(`${path}[${index}]: must be a non-empty string or number.`);
            return;
        }
        if (id.length > MAX_ID_CHARS) {
            errors.push(`${path}[${index}]: at most ${MAX_ID_CHARS} characters.`);
            return;
        }
        if (seen.has(id)) {
            errors.push(`${path}[${index}]: duplicate event ID "${id}".`);
            return;
        }
        seen.add(id);
        ids.push(id);
    });
    return ids;
}

/**
 * A version-2 expectedEventIds list: each element an ID (a fact of one event) or a non-empty array of IDs (one fact,
 * any of them enough). Every ID once in the list.
 */
function readExpectedFacts(value, path, errors) {
    if (!Array.isArray(value)) {
        errors.push(`${path}: must be an array of event IDs or arrays of event IDs.`);
        return [];
    }
    if (value.length < 1) errors.push(`${path}: at least 1 ID(s).`);
    const facts = [];
    const seen = new Set();
    let idCount = 0;
    value.forEach((raw, index) => {
        if (!Array.isArray(raw)) {
            const [id] = readIdList([raw], `${path}[${index}]`, errors);
            if (id === undefined) return;
            if (seen.has(id)) errors.push(`${path}[${index}]: duplicate event ID "${id}".`);
            else facts.push(Object.assign([id], { written: id }));
            seen.add(id);
            idCount++;
            return;
        }
        if (!raw.length) {
            errors.push(`${path}[${index}]: a group needs at least 1 ID.`);
            return;
        }
        const ids = readIdList(raw, `${path}[${index}]`, errors);
        const repeated = ids.filter(id => seen.has(id));
        if (repeated.length) errors.push(`${path}[${index}]: duplicate event ID "${repeated[0]}".`);
        ids.forEach(id => seen.add(id));
        idCount += ids.length;
        if (ids.length) facts.push(Object.assign([...ids], { written: ids }));
    });
    if (idCount > MAX_EVENT_IDS_PER_QUESTION) errors.push(`${path}: at most ${MAX_EVENT_IDS_PER_QUESTION} IDs.`);
    return facts;
}

function readMatching(value, errors) {
    if (!isPlainObject(value)) {
        errors.push('matching: must be an object.');
        return undefined;
    }
    for (const key of Object.keys(value)) if (!MATCHING_KEYS.has(key)) errors.push(`matching: unknown key "${key}".`);
    const matching = { ...DEFAULT_MATCHING };
    if (has(value, 'summaryThreshold')) {
        const threshold = value.summaryThreshold;
        if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold <= 0 || threshold > 1) {
            errors.push('matching.summaryThreshold: must be a number above 0 and at most 1.');
        } else matching.summaryThreshold = threshold;
    }
    if (has(value, 'sameType')) {
        if (typeof value.sameType !== 'boolean') errors.push('matching.sameType: must be true or false.');
        else matching.sameType = value.sameType;
    }
    return matching;
}

function readScenarioEvents(value, errors) {
    if (!Array.isArray(value)) {
        errors.push('scenario.events: must be an array.');
        return undefined;
    }
    if (value.length > MAX_SCENARIO_EVENTS) errors.push(`scenario.events: at most ${MAX_SCENARIO_EVENTS} events.`);
    const events = [];
    const seen = new Set();
    value.forEach((raw, index) => {
        const path = `scenario.events[${index}]`;
        if (!isPlainObject(raw)) {
            errors.push(`${path}: must be an object.`);
            return;
        }
        for (const key of Object.keys(raw)) if (!SCENARIO_EVENT_KEYS.has(key)) errors.push(`${path}: unknown key "${key}".`);
        const eventId = readString(raw.event_id, `${path}.event_id`, MAX_ID_CHARS, errors, { required: true });
        if (eventId) {
            if (seen.has(eventId)) errors.push(`${path}.event_id: duplicate event ID "${eventId}".`);
            seen.add(eventId);
        }
        const eventType = readString(raw.event_type, `${path}.event_type`, 80, errors);
        const summary = readString(raw.summary, `${path}.summary`, 1000, errors);
        const updates = readString(raw.updates, `${path}.updates`, MAX_ID_CHARS, errors);
        events.push({
            event_id: eventId ?? '',
            ...(eventType ? { event_type: eventType } : {}),
            ...(summary ? { summary } : {}),
            ...(updates ? { updates } : {}),
        });
    });
    return events;
}

function readScenario(value, errors) {
    if (value === undefined) return undefined;
    if (typeof value === 'string') {
        const text = value.trim();
        if (!text) {
            errors.push('scenario: string must not be empty.');
            return undefined;
        }
        return text;
    }
    if (!isPlainObject(value)) {
        errors.push('scenario: must be a string or an object.');
        return undefined;
    }
    for (const key of Object.keys(value)) if (!SCENARIO_KEYS.has(key)) errors.push(`scenario: unknown key "${key}".`);
    const name = readString(value.name, 'scenario.name', 200, errors);
    const description = readString(value.description, 'scenario.description', 2000, errors);
    const events = has(value, 'events') ? readScenarioEvents(value.events, errors) : undefined;
    return {
        ...(name ? { name } : {}),
        ...(description ? { description } : {}),
        ...(events ? { events } : {}),
    };
}

function readQuestion(raw, index, seenIds, errors, version) {
    const path = `questions[${index}]`;
    if (!isPlainObject(raw)) {
        errors.push(`${path}: must be an object.`);
        return null;
    }
    for (const key of Object.keys(raw)) if (!QUESTION_KEYS.has(key)) errors.push(`${path}: unknown key "${key}".`);
    const id = readString(raw.id, `${path}.id`, MAX_ID_CHARS, errors, { required: true });
    if (id) {
        if (seenIds.has(id)) errors.push(`${path}.id: duplicate question ID "${id}".`);
        seenIds.add(id);
    }
    const query = readString(raw.query, `${path}.query`, MAX_QUERY_CHARS, errors, { required: true });
    let expectedFacts = [];
    if (!has(raw, 'expectedEventIds')) errors.push(`${path}.expectedEventIds: required.`);
    else if (version === 2) expectedFacts = readExpectedFacts(raw.expectedEventIds, `${path}.expectedEventIds`, errors);
    else expectedFacts = readIdList(raw.expectedEventIds, `${path}.expectedEventIds`, errors, { min: 1 }).map(id => [id]);
    // A version-2 question keeps its groups as written, so a normalized dataset validates again to itself.
    const expectedEventIds = version === 2 ? expectedFacts.map(fact => fact.written) : expectedFacts.flat();
    const expectedIds = expectedFacts.flat();
    const forbiddenEventIds = has(raw, 'forbiddenEventIds')
        ? readIdList(raw.forbiddenEventIds, `${path}.forbiddenEventIds`, errors)
        : [];
    const staleEventIds = has(raw, 'staleEventIds')
        ? readIdList(raw.staleEventIds, `${path}.staleEventIds`, errors)
        : [];
    const type = readString(raw.type, `${path}.type`, 60, errors);
    const note = readString(raw.note, `${path}.note`, MAX_NOTE_CHARS, errors);
    const expected = new Set(expectedIds);
    for (const [label, list] of [['forbiddenEventIds', forbiddenEventIds], ['staleEventIds', staleEventIds]]) {
        const overlap = list.filter(eventId => expected.has(eventId));
        if (overlap.length) errors.push(`${path}.${label}: overlaps expectedEventIds (${overlap.join(', ')}).`);
    }
    const staleOverlap = forbiddenEventIds.filter(eventId => staleEventIds.includes(eventId));
    if (staleOverlap.length) errors.push(`${path}: forbiddenEventIds and staleEventIds overlap (${staleOverlap.join(', ')}).`);
    return {
        id: id ?? '',
        query: query ?? '',
        expectedEventIds,
        forbiddenEventIds,
        staleEventIds,
        ...(type ? { type } : {}),
        ...(note ? { note } : {}),
    };
}

/**
 * Validate and normalize a Recall Lab dataset (a parsed object or its JSON text).
 * Never throws; an invalid dataset answers ok: false with every issue found.
 *
 * @param {unknown} input
 * @returns {{ok: boolean, dataset: object|null, errors: string[]}}
 */
export function validateDataset(input) {
    const errors = [];
    let raw = input;
    if (typeof raw === 'string') {
        try {
            raw = JSON.parse(raw);
        } catch (error) {
            return { ok: false, dataset: null, errors: [`Invalid JSON: ${error.message}`] };
        }
    }
    if (!isPlainObject(raw)) return { ok: false, dataset: null, errors: ['Dataset must be a JSON object.'] };
    for (const key of Object.keys(raw)) if (!TOP_LEVEL_KEYS.has(key)) errors.push(`Unknown top-level key "${key}".`);
    if (!SUPPORTED_DATASET_VERSIONS.includes(raw.version)) {
        errors.push(`version: must be ${SUPPORTED_DATASET_VERSIONS.join(' or ')}${raw.version === undefined ? ' (missing)' : ` (got ${JSON.stringify(raw.version)})`}.`);
    }
    const version = raw.version === 2 ? 2 : 1;
    let matching;
    if (has(raw, 'matching')) {
        if (version === 2) matching = readMatching(raw.matching, errors);
        else errors.push('matching: needs version 2.');
    }
    const name = readString(raw.name, 'name', 200, errors);
    const description = readString(raw.description, 'description', 4000, errors);
    const scenario = readScenario(raw.scenario, errors);
    let k;
    if (has(raw, 'k')) {
        if (!Number.isInteger(raw.k) || raw.k < 1 || raw.k > MAX_K) errors.push(`k: must be a whole number from 1 to ${MAX_K}.`);
        else k = raw.k;
    }
    const questions = [];
    if (!has(raw, 'questions')) {
        errors.push('questions: required array.');
    } else if (!Array.isArray(raw.questions)) {
        errors.push('questions: must be an array.');
    } else {
        if (raw.questions.length < 1) errors.push('questions: at least 1 question.');
        if (raw.questions.length > MAX_QUESTIONS) errors.push(`questions: at most ${MAX_QUESTIONS} questions.`);
        const seenIds = new Set();
        raw.questions.forEach((rawQuestion, index) => {
            const question = readQuestion(rawQuestion, index, seenIds, errors, version);
            if (question) questions.push(question);
        });
    }
    if (errors.length) return { ok: false, dataset: null, errors };
    return {
        ok: true,
        dataset: {
            version,
            ...(name ? { name } : {}),
            ...(description ? { description } : {}),
            ...(scenario !== undefined ? { scenario } : {}),
            ...(k !== undefined ? { k } : {}),
            ...(matching ? { matching } : {}),
            questions,
        },
        errors: [],
    };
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
    if (!isPlainObject(settings)) throw new RecallLabError('Settings must be an object.');
    if (!isPlainObject(overrides)) return cloneSettings(settings);
    return mergeOverrideInto(settings, overrides);
}

/**
 * Resolve the evaluation K from a runner option, a dataset's k, and the default.
 *
 * @param {unknown} [optionK]
 * @param {unknown} [datasetK]
 * @returns {number}
 */
export function resolveK(optionK, datasetK) {
    const raw = optionK ?? datasetK ?? DEFAULT_K;
    if (!Number.isInteger(raw) || raw < 1 || raw > MAX_K) {
        throw new RecallLabError(`K must be a whole number from 1 to ${MAX_K}.`);
    }
    return raw;
}

function idList(value) {
    return Array.isArray(value) ? value.map(String) : [];
}

/**
 * A question's expected facts: each element of its expectedEventIds an ID (one event) or an array of IDs (one fact,
 * any of them enough, dataset version 2). An explicit expectedFacts wins.
 *
 * @param {{expectedEventIds?: Array<string|string[]>, expectedFacts?: string[][]}} question
 * @returns {string[][]}
 */
export function expectedFactsOf(question) {
    if (Array.isArray(question?.expectedFacts)) return question.expectedFacts.map(idList);
    return (Array.isArray(question?.expectedEventIds) ? question.expectedEventIds : [])
        .map(element => (Array.isArray(element) ? idList(element) : [String(element)]));
}

function ratio(hits, total) {
    return total > 0 ? hits / total : 0;
}

/**
 * Score one question's injected events. Injected IDs are in the retrieval's ranked
 * order; matching is exact after String() on the IDs.
 *
 * @param {{expectedEventIds: string[], forbiddenEventIds?: string[], staleEventIds?: string[]}} question
 * @param {string[]} injectedEventIds - Injected event IDs, best first
 * @param {{k: number, resolvedEventIds?: string[]}} options - resolvedEventIds: injected stale events whose replacement
 *   is present, or whose replacement summary is shown in the mark; they count as stale injected but not as a false
 *   supersession
 * @returns {object}
 */
export function evaluateQuestion(question, injectedEventIds, { k, resolvedEventIds = [] }) {
    const facts = expectedFactsOf(question);
    const forbidden = idList(question.forbiddenEventIds);
    const stale = idList(question.staleEventIds);
    const injected = idList(injectedEventIds);
    const topK = injected.slice(0, k);
    const injectedSet = new Set(injected);
    // A fact is found at the first rank of any of its IDs; each fact counts once.
    const factRanks = facts.map(fact => {
        const ranks = fact.map(id => injected.indexOf(id)).filter(rank => rank >= 0);
        return ranks.length ? Math.min(...ranks) : -1;
    });
    const foundBy = rank => (rank >= 0 ? injected[rank] : null);
    const hitsAtK = factRanks.filter(rank => rank >= 0 && rank < k).map(foundBy);
    const hitsAll = factRanks.filter(rank => rank >= 0).map(foundBy);
    const found = factRanks.filter(rank => rank >= 0);
    const firstRank = found.length ? Math.min(...found) : -1;
    const mrr = firstRank >= 0 && firstRank < k ? 1 / (firstRank + 1) : 0;
    let dcg = 0;
    for (const rank of factRanks) if (rank >= 0 && rank < k) dcg += 1 / Math.log2(rank + 2);
    let idcg = 0;
    for (let index = 0; index < Math.min(facts.length, k); index++) idcg += 1 / Math.log2(index + 2);
    const missedExpectedIds = facts.filter((_, index) => factRanks[index] < 0).flat();
    const forbiddenInjected = forbidden.filter(id => injectedSet.has(id));
    const staleInjected = stale.filter(id => injectedSet.has(id));
    const resolved = new Set(idList(resolvedEventIds));
    const unresolvedStaleInjected = staleInjected.filter(id => !resolved.has(id));
    const resolvedStaleInjected = staleInjected.filter(id => resolved.has(id));
    const injectedIdsAfterTrim = injected.map(id => id.trim());
    return {
        expectedCount: facts.length,
        forbiddenCount: forbidden.length,
        staleCount: stale.length,
        injectedCount: injected.length,
        injectedEventIds: injected,
        topKEventIds: topK,
        expectedHitsAtK: hitsAtK,
        expectedHitsAll: hitsAll,
        missedExpectedIds,
        forbiddenInjectedIds: forbiddenInjected,
        staleInjectedIds: staleInjected,
        unresolvedStaleInjectedIds: unresolvedStaleInjected,
        resolvedStaleInjectedIds: resolvedStaleInjected,
        recallAtK: ratio(hitsAtK.length, facts.length),
        recallAll: ratio(hitsAll.length, facts.length),
        mrr,
        firstExpectedRank: firstRank >= 0 ? firstRank + 1 : null,
        ndcgAtK: idcg > 0 ? dcg / idcg : 0,
        contaminationCount: forbiddenInjected.length,
        contaminationRate: ratio(forbiddenInjected.length, forbidden.length),
        falseSupersessionCount: unresolvedStaleInjected.length,
        falseSupersessionRate: ratio(unresolvedStaleInjected.length, stale.length),
        duplicateInjectedCount: injectedIdsAfterTrim.length - new Set(injectedIdsAfterTrim).size,
    };
}

/**
 * Aggregate per-question rows into the summary metrics, macro-averaging the ratios and
 * micro-averaging contamination and supersession over every referenced ID.
 *
 * @param {object[]} rows
 * @returns {object}
 */
export function aggregateMetrics(rows) {
    const list = Array.isArray(rows) ? rows : [];
    const total = list.length;
    const sum = key => list.reduce((acc, row) => acc + (Number.isFinite(row?.[key]) ? row[key] : 0), 0);
    const countOf = key => list.reduce((acc, row) => acc + (Array.isArray(row?.[key]) ? row[key].length : 0), 0);
    const avg = key => (total ? sum(key) / total : 0);
    const expectedTotal = sum('expectedCount');
    const forbiddenTotal = sum('forbiddenCount');
    const staleTotal = sum('staleCount');
    const contaminationCount = sum('contaminationCount');
    const falseSupersessionCount = sum('falseSupersessionCount');
    return {
        questions: total,
        failedQuestions: list.filter(row => Boolean(row?.error || row?.failureMessage)).length,
        expectedTotal,
        expectedHitsAtK: countOf('expectedHitsAtK'),
        microRecallAtK: ratio(countOf('expectedHitsAtK'), expectedTotal),
        recallAtK: avg('recallAtK'),
        recallAll: avg('recallAll'),
        mrr: avg('mrr'),
        ndcgAtK: avg('ndcgAtK'),
        completeRecallAtK: list.filter(row => (row?.expectedCount ?? 0) > 0 && row.recallAtK === 1).length,
        contaminationCount,
        contaminationRate: ratio(contaminationCount, forbiddenTotal),
        questionsWithContamination: list.filter(row => (row?.contaminationCount ?? 0) > 0).length,
        falseSupersessionCount,
        falseSupersessionRate: ratio(falseSupersessionCount, staleTotal),
        questionsWithFalseSupersession: list.filter(row => (row?.falseSupersessionCount ?? 0) > 0).length,
        injectedTotal: sum('injectedCount'),
        avgInjectedCount: avg('injectedCount'),
        totalInjectedBytes: sum('injectedBytes'),
        avgInjectedBytes: avg('injectedBytes'),
    };
}

function runOf(runs, id) {
    if (runs instanceof Map) return runs.get(id);
    return runs && typeof runs === 'object' ? runs[id] : undefined;
}

/**
 * Score one complete run against a normalized dataset.
 *
 * @param {object} dataset - From validateDataset
 * @param {Map<string, object>|Record<string, object>} runs - Per question id: {injectedEventIds, resolvedEventIds?,
 *   injectedBytes, failureMessage?, error?}
 * @param {{k?: number|null, scoreQuestion?: ((question: object, run: object, k: number, injectedEventIds: string[]) => object)|null}} [options]
 *   scoreQuestion: scores one question instead of the exact-ID evaluateQuestion (the fact matcher's)
 * @returns {{k: number, perQuery: object[], aggregate: object}}
 */
export function evaluateRun(dataset, runs, { k = null, scoreQuestion = null } = {}) {
    const effectiveK = resolveK(k, dataset.k);
    const perQuery = dataset.questions.map(question => {
        const run = runOf(runs, question.id) ?? {};
        const injectedEventIds = idList(run.injectedEventIds).map(id => id.trim()).filter(Boolean);
        const resolvedEventIds = idList(run.resolvedEventIds);
        const bytes = Number.isFinite(run.injectedBytes) && run.injectedBytes > 0 ? Math.round(run.injectedBytes) : 0;
        return {
            id: question.id,
            query: question.query,
            type: question.type ?? null,
            note: question.note ?? null,
            expectedEventIds: expectedFactsOf(question).flat(),
            expectedFacts: expectedFactsOf(question),
            forbiddenEventIds: [...(question.forbiddenEventIds ?? [])],
            staleEventIds: [...(question.staleEventIds ?? [])],
            ...(scoreQuestion ? scoreQuestion(question, run, effectiveK, injectedEventIds) : evaluateQuestion(question, injectedEventIds, { k: effectiveK, resolvedEventIds })),
            injectedBytes: bytes,
            failureMessage: typeof run.failureMessage === 'string' ? run.failureMessage : '',
            error: typeof run.error === 'string' && run.error ? run.error : null,
        };
    });
    return { k: effectiveK, perQuery, aggregate: aggregateMetrics(perQuery) };
}

function metricDelta(before, after) {
    return Number.isFinite(after) && Number.isFinite(before) ? after - before : 0;
}

function outcomeOf(a, b) {
    const tuple = row => [
        row?.recallAtK ?? 0,
        row?.recallAll ?? 0,
        row?.mrr ?? 0,
        row?.ndcgAtK ?? 0,
        -(row?.contaminationCount ?? 0),
        -(row?.falseSupersessionCount ?? 0),
        -(row?.injectedBytes ?? 0),
    ];
    const left = tuple(a);
    const right = tuple(b);
    for (let i = 0; i < left.length; i++) {
        if (right[i] > left[i] + 1e-12) return 'better';
        if (right[i] < left[i] - 1e-12) return 'worse';
    }
    return 'same';
}

/**
 * Compare profile B's run with profile A's run: aggregate deltas (B - A), per-question
 * deltas and outcomes, and how many questions improved, worsened or tied.
 *
 * @param {{perQuery: object[], aggregate: object}} runA
 * @param {{perQuery: object[], aggregate: object}} runB
 * @returns {{deltas: Record<string, number>, rows: object[], summary: {better: number, worse: number, same: number}}}
 */
export function compareRuns(runA, runB) {
    const deltas = {};
    for (const key of COMPARED_METRICS) deltas[key] = metricDelta(runA.aggregate[key], runB.aggregate[key]);
    const bById = new Map((runB.perQuery || []).map(row => [row.id, row]));
    const summary = { better: 0, worse: 0, same: 0 };
    const rows = (runA.perQuery || []).map(a => {
        const b = bById.get(a.id) ?? null;
        const outcome = outcomeOf(a, b);
        summary[outcome]++;
        return {
            id: a.id,
            query: a.query,
            type: a.type ?? null,
            delta: {
                recallAtK: metricDelta(a.recallAtK, b?.recallAtK),
                recallAll: metricDelta(a.recallAll, b?.recallAll),
                mrr: metricDelta(a.mrr, b?.mrr),
                ndcgAtK: metricDelta(a.ndcgAtK, b?.ndcgAtK),
                contaminationCount: metricDelta(a.contaminationCount, b?.contaminationCount),
                falseSupersessionCount: metricDelta(a.falseSupersessionCount, b?.falseSupersessionCount),
                injectedCount: metricDelta(a.injectedCount, b?.injectedCount),
                injectedBytes: metricDelta(a.injectedBytes, b?.injectedBytes),
            },
            outcome,
        };
    });
    return { deltas, rows, summary };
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
 * The report's file name: a slug of the dataset name and a UTC timestamp.
 *
 * @param {unknown} name
 * @param {Date} [date]
 * @returns {string}
 */
export function reportFileName(name, date = new Date()) {
    const slug = String(name ?? 'dataset')
        .normalize('NFD').replace(/\p{M}/gu, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'dataset';
    const stamp = date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    return `vectfox-recall-lab-${slug}-${stamp}.json`;
}
