/**
 * ============================================================================
 * RECALL LAB — FACT MATCHER
 * ============================================================================
 * Two extractions of one chat give its events different IDs, so a label written on one collection is recognised in
 * another by what the event is: an event matches a labelled one (its fingerprint) when they share a source message
 * (by message hash; by window overlap when either has none), have the same event_type (unless the dataset sets
 * sameType: false), and their summaries share enough words (Dice of their 3+ character words, at least
 * summaryThreshold).
 *
 * A question is scored on facts: a fact (one labelled event, or a version-2 group where one is enough) is found when
 * an injected event matches one of its fingerprints. In rank order, each injected event is given to the label it
 * matches best among those not found yet (expected, forbidden or stale; an expected fact wins a tie), so one event
 * never counts twice. Every missed fact says whether its collection stores it at all, which is the case a wrong skip
 * at extraction leaves.
 *
 * Pure: no host, no I/O.
 * ============================================================================
 */

import { evaluateQuestion, expectedFactsOf } from './recall-lab-core.js';
import {
    MISS_CAUSE, NOT_STORED_NOTE, UNKNOWN_NOTE, causeOfKey, countMissCauses, summarizeTrace,
} from './recall-lab-causes-core.js';

/** How far under the summary threshold a stored event on the same messages, of the same type, is a near miss. */
export const NEAR_MISS_MARGIN = 0.15;

const MIN_WORD_LENGTH = 3;

/**
 * @typedef {object} Fingerprint
 * @property {string} eventId - event_id, else the vector hash
 * @property {string} eventType
 * @property {string} summary
 * @property {string[]} hashes - Source message hashes
 * @property {number|null} start - Source window start
 * @property {number|null} end - Source window end
 */

/**
 * A summary's words: lowercased, split on anything that is not a letter or a digit, those of 3+ characters.
 *
 * @param {unknown} text
 * @returns {Set<string>}
 */
export function summaryWords(text) {
    return new Set(String(text ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => [...word].length >= MIN_WORD_LENGTH));
}

const normalized = text => String(text ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * How close two summaries are: the Dice coefficient of their word sets. A summary with no word of 3+ characters is
 * compared whole instead: 1 when both are equal (case and spacing aside), else 0.
 *
 * @param {unknown} a
 * @param {unknown} b
 * @returns {number}
 */
export function summaryOverlap(a, b) {
    const left = summaryWords(a);
    const right = summaryWords(b);
    if (!left.size || !right.size) return normalized(a) && normalized(a) === normalized(b) ? 1 : 0;
    let shared = 0;
    for (const word of left) if (right.has(word)) shared++;
    return (2 * shared) / (left.size + right.size);
}

const windowEdge = value => (Number.isSafeInteger(value) ? value : null);

// An event's fingerprint and a fingerprint's words, worked out once: a run compares each stored event with many labels.
const fingerprintCache = new WeakMap();
const wordCache = new WeakMap();

function wordsOf(fingerprint) {
    let words = wordCache.get(fingerprint);
    if (!words) {
        words = summaryWords(fingerprint.summary);
        wordCache.set(fingerprint, words);
    }
    return words;
}

/** summaryOverlap of two fingerprints, from their kept words. */
function fingerprintOverlap(left, right) {
    const leftWords = wordsOf(left);
    const rightWords = wordsOf(right);
    if (!leftWords.size || !rightWords.size) return summaryOverlap(left.summary, right.summary);
    let shared = 0;
    for (const word of leftWords) if (rightWords.has(word)) shared++;
    return (2 * shared) / (leftWords.size + rightWords.size);
}

/**
 * What a stored or injected event is, for matching. The same event object always gives the same fingerprint.
 *
 * @param {object} event - Event metadata (with `_hash` or `hash` when it has no event_id)
 * @returns {Fingerprint}
 */
export function fingerprintOf(event) {
    const isObject = event !== null && typeof event === 'object';
    if (isObject && fingerprintCache.has(event)) return fingerprintCache.get(event);
    const fingerprint = readFingerprint(event);
    if (isObject) fingerprintCache.set(event, fingerprint);
    return fingerprint;
}

function readFingerprint(event) {
    const id = event?.event_id ?? event?._hash ?? event?.hash;
    return {
        eventId: id == null ? '' : String(id).trim(),
        eventType: String(event?.event_type ?? ''),
        summary: String(event?.summary ?? ''),
        hashes: Array.isArray(event?.source_message_hashes) ? event.source_message_hashes.map(String) : [],
        start: windowEdge(event?.source_window_start),
        end: windowEdge(event?.source_window_end),
    };
}

function sharesMessagesWith(left, right) {
    // The very event a label names shares its messages, even with no hashes nor window (very old events).
    if (left.eventId && left.eventId === right.eventId) return true;
    if (left.hashes.length && right.hashes.length) {
        const hashes = new Set(left.hashes);
        return right.hashes.some(hash => hashes.has(hash));
    }
    if ([left.start, left.end, right.start, right.end].some(edge => edge === null)) return false;
    return left.start <= right.end && right.start <= left.end;
}

/**
 * How an event compares with a labelled one, criterion by criterion.
 *
 * @param {object} event
 * @param {Fingerprint} fingerprint
 * @param {{summaryThreshold: number, sameType: boolean}} matching
 * @returns {{matches: boolean, sharesMessages: boolean, sameType: boolean, overlap: number, failed: 'messages'|'type'|'summary'|null}}
 */
export function compareEvent(event, fingerprint, matching) {
    const own = fingerprintOf(event);
    const sharesMessages = sharesMessagesWith(own, fingerprint);
    const sameType = own.eventType === fingerprint.eventType;
    const overlap = fingerprintOverlap(own, fingerprint);
    let failed = null;
    if (!sharesMessages) failed = 'messages';
    else if (matching.sameType && !sameType) failed = 'type';
    else if (overlap < matching.summaryThreshold) failed = 'summary';
    return { matches: failed === null, sharesMessages, sameType, overlap, failed };
}

const KIND_ORDER = Object.freeze({ expected: 0, forbidden: 1, stale: 2 });

/** The best match of an event among a label's fingerprints, or null. */
function bestMatch(event, fingerprints, matching) {
    let best = null;
    for (const fingerprint of fingerprints) {
        const comparison = compareEvent(event, fingerprint, matching);
        if (comparison.matches && (!best || comparison.overlap > best.overlap)) best = comparison;
    }
    return best;
}

/** In rank order, each injected event to the label it matches best among those not found yet. */
function assignEvents(injectedEvents, labelSets, matching) {
    const foundAt = labelSets.map(() => -1);
    const assigned = injectedEvents.map((event, rank) => {
        let choice = null;
        labelSets.forEach((label, index) => {
            if (foundAt[index] >= 0) return;
            const match = bestMatch(event, label.fingerprints, matching);
            if (!match) return;
            if (!choice || match.overlap > choice.overlap
                || (match.overlap === choice.overlap && KIND_ORDER[label.kind] < KIND_ORDER[labelSets[choice.index].kind])) {
                choice = { index, overlap: match.overlap };
            }
        });
        if (!choice) return null;
        foundAt[choice.index] = rank;
        return choice.index;
    });
    return { foundAt, assigned };
}

// A collection's events by source message hash and by ID, built once per collection listing.
const collectionIndexes = new WeakMap();

function indexOf(events) {
    let index = collectionIndexes.get(events);
    if (index) return index;
    index = { byHash: new Map(), byId: new Map(), withoutHashes: [] };
    const add = (map, key, position) => {
        const positions = map.get(key);
        if (positions) positions.push(position);
        else map.set(key, [position]);
    };
    events.forEach((event, position) => {
        const { eventId, hashes } = fingerprintOf(event);
        if (eventId) add(index.byId, eventId, position);
        if (!hashes.length) index.withoutHashes.push(position);
        for (const hash of new Set(hashes)) add(index.byHash, hash, position);
    });
    collectionIndexes.set(events, index);
    return index;
}

/** The events that may share a message with a fingerprint, in collection order: the others cannot. */
function eventsNear(fingerprint, events) {
    if (!fingerprint.hashes.length) return events;
    const index = indexOf(events);
    const positions = new Set([...index.withoutHashes, ...(index.byId.get(fingerprint.eventId) ?? [])]);
    for (const hash of fingerprint.hashes) for (const position of index.byHash.get(hash) ?? []) positions.add(position);
    return [...positions].sort((left, right) => left - right).map(position => events[position]);
}

/** Every comparison of an event of `events` with one of a fact's fingerprints, on a shared source message. */
function candidatesFor(fingerprints, events, matching) {
    const candidates = [];
    for (const fingerprint of fingerprints) {
        for (const event of eventsNear(fingerprint, events)) {
            const comparison = compareEvent(event, fingerprint, matching);
            if (comparison.sharesMessages) candidates.push({ event, fingerprint, comparison });
        }
    }
    return candidates;
}

/** A near miss: on the fact's messages, the same type within the margin under the threshold, or another type past it. */
function isNearMissCandidate({ comparison }, matching) {
    return (comparison.sameType || !matching.sameType)
        ? comparison.overlap >= matching.summaryThreshold - NEAR_MISS_MARGIN
        : comparison.overlap >= matching.summaryThreshold;
}

const bestOverlap = candidates => candidates.reduce((best, candidate) => (
    !best || candidate.comparison.overlap > best.comparison.overlap ? candidate : best), null);

/**
 * Why a fact was missed. Stored: the closest event is the best stored match. Not stored: it is a near miss when any
 * event on its messages qualifies, and the closest is the best of those, else the best overlap of any.
 */
function explainMiss(fact, fingerprints, collectionEvents, injectedEvents, matching) {
    const candidates = candidatesFor(fingerprints, collectionEvents.length ? collectionEvents : injectedEvents, matching);
    const storedMatches = collectionEvents.length ? candidates.filter(candidate => candidate.comparison.matches) : [];
    const isStored = storedMatches.length > 0;
    const nearMisses = isStored ? [] : candidates.filter(candidate => isNearMissCandidate(candidate, matching));
    const near = bestOverlap(isStored ? storedMatches : (nearMisses.length ? nearMisses : candidates));
    const closest = near ? {
        eventId: fingerprintOf(near.event).eventId,
        summary: String(near.event.summary ?? ''),
        overlap: near.comparison.overlap,
        failed: near.comparison.failed,
    } : null;
    const labelSummary = (near?.fingerprint ?? fingerprints[0])?.summary ?? '';
    return { fact, reason: isStored ? 'stored-not-found' : 'not-stored', labelSummary, closest, isNearMiss: nearMisses.length > 0 };
}

/**
 * Score one question's injected events against its labelled facts by fingerprint. Gives the fields evaluateQuestion
 * gives (with real event and label IDs), plus the exact-ID Recall@K of the same events, the facts found only by an
 * event that is not one of their labels, and why each missed fact was missed.
 *
 * @param {object} question - A normalized question (expectedEventIds, forbiddenEventIds, staleEventIds)
 * @param {object[]} injectedEvents - Injected events, best first, with their stored metadata
 * @param {object} options
 * @param {number} options.k
 * @param {Map<string, Fingerprint>} options.labels - Every labelled ID's fingerprint, read on collection A
 * @param {object[]} options.collectionEvents - The profile's own collection, every event, for the miss reasons
 * @param {{summaryThreshold: number, sameType: boolean}} options.matching
 * @param {string[]} [options.resolvedEventIds] - Injected stale events whose replacement is present, or whose
 *   replacement summary is shown in the mark; they count as stale injected but not as a false supersession
 * @param {object|null} [options.retrievalTrace] - The question's compact retrieval trace (or the raw trace), for the
 *   cause of each missed fact: the stored event's key is looked up in it; absent gives unknown
 * @returns {object}
 */
export function evaluateMatchedQuestion(question, injectedEvents, { k, labels, collectionEvents, matching, resolvedEventIds = [], retrievalTrace = null }) {
    const events = Array.isArray(injectedEvents) ? injectedEvents : [];
    const stored = Array.isArray(collectionEvents) ? collectionEvents : [];
    const trace = summarizeTrace(retrievalTrace);
    const facts = expectedFactsOf(question);
    const forbidden = (question.forbiddenEventIds ?? []).map(String);
    const stale = (question.staleEventIds ?? []).map(String);
    const fingerprintsOf = ids => ids.map(id => labels.get(id)).filter(Boolean);
    const labelSets = [
        ...facts.map(ids => ({ kind: 'expected', ids, fingerprints: fingerprintsOf(ids) })),
        ...forbidden.map(id => ({ kind: 'forbidden', ids: [id], fingerprints: fingerprintsOf([id]) })),
        ...stale.map(id => ({ kind: 'stale', ids: [id], fingerprints: fingerprintsOf([id]) })),
    ];
    const { foundAt, assigned } = assignEvents(events, labelSets, matching);
    const injectedIds = events.map(event => fingerprintOf(event).eventId);
    // Each injected event stands for the label it was given, so evaluateQuestion's fact metrics apply as they are.
    const tokenOf = index => `${labelSets[index].kind}:${index}`;
    const tokens = assigned.map((index, rank) => (index === null ? `event:${rank}` : tokenOf(index)));
    const labelIndexes = kind => labelSets.map((label, index) => (label.kind === kind ? index : -1)).filter(index => index >= 0);
    const resolved = new Set((resolvedEventIds ?? []).map(String));
    const resolvedStaleTokens = labelIndexes('stale')
        .filter(index => labelSets[index].ids.some(id => resolved.has(id)))
        .map(tokenOf);
    const scored = evaluateQuestion({
        expectedFacts: labelIndexes('expected').map(index => [tokenOf(index)]),
        forbiddenEventIds: labelIndexes('forbidden').map(tokenOf),
        staleEventIds: labelIndexes('stale').map(tokenOf),
    }, tokens, { k, resolvedEventIds: resolvedStaleTokens });
    const idOfToken = token => injectedIds[tokens.indexOf(token)];
    const labelIdOfToken = token => labelSets[Number(token.split(':')[1])].ids[0];
    const injected = new Set(injectedIds);
    const expectedIndexes = labelIndexes('expected');
    const exact = evaluateQuestion(question, injectedIds, { k, resolvedEventIds: [...resolved] });
    const misses = expectedIndexes.filter(index => foundAt[index] < 0)
        .map(index => {
            const miss = explainMiss(labelSets[index].ids, labelSets[index].fingerprints, stored, events, matching);
            if (miss.reason === 'not-stored') return { ...miss, cause: MISS_CAUSE.NOT_STORED, causeNote: NOT_STORED_NOTE };
            // The stored event that matches the label is what the trace can explain; without a key, the cause stays unknown.
            const storedKey = miss.closest?.eventId;
            const found = storedKey ? causeOfKey(storedKey, trace, { stored: true }) : { cause: MISS_CAUSE.UNKNOWN, note: UNKNOWN_NOTE, rank: null };
            return {
                ...miss,
                cause: found.cause,
                causeNote: found.note,
                ...(found.rank !== null ? { causeRank: found.rank } : {}),
            };
        });
    return {
        ...scored,
        injectedEventIds: injectedIds,
        topKEventIds: injectedIds.slice(0, k),
        expectedHitsAtK: scored.expectedHitsAtK.map(idOfToken),
        expectedHitsAll: scored.expectedHitsAll.map(idOfToken),
        missedExpectedIds: expectedIndexes.filter(index => foundAt[index] < 0).flatMap(index => labelSets[index].ids),
        forbiddenInjectedIds: scored.forbiddenInjectedIds.map(labelIdOfToken),
        staleInjectedIds: scored.staleInjectedIds.map(labelIdOfToken),
        unresolvedStaleInjectedIds: scored.unresolvedStaleInjectedIds.map(labelIdOfToken),
        resolvedStaleInjectedIds: scored.resolvedStaleInjectedIds.map(labelIdOfToken),
        duplicateInjectedCount: injectedIds.length - new Set(injectedIds).size,
        exactRecallAtK: exact.recallAtK,
        foundByOtherEvent: expectedIndexes.filter(index => foundAt[index] >= 0 && !labelSets[index].ids.some(id => injected.has(id))).length,
        misses,
    };
}

/**
 * How many of a collection's events were read from the chat given: those whose every source message hash is among
 * the chat's message hashes (as EventBase hashes them, repeats told apart: the adapter's readChatMessageHashes).
 * Events with no hashes are not checked.
 *
 * @param {object[]} collectionEvents
 * @param {Iterable<string>} chatHashes
 * @returns {{checked: number, found: number, share: number|null}}
 */
export function sameChatShare(collectionEvents, chatHashes) {
    const known = new Set([...(chatHashes ?? [])].map(String));
    let checked = 0;
    let found = 0;
    for (const event of Array.isArray(collectionEvents) ? collectionEvents : []) {
        const hashes = Array.isArray(event?.source_message_hashes) ? event.source_message_hashes : [];
        if (!hashes.length) continue;
        checked++;
        if (hashes.every(hash => known.has(String(hash)))) found++;
    }
    return { checked, found, share: checked ? found / checked : null };
}

/**
 * The matcher's own counts over a profile's rows: its exact-ID Recall@K beside the matcher's, the facts found only by
 * an unlabelled event, and the missed facts by reason.
 *
 * @param {object[]} rows - Rows scored by evaluateMatchedQuestion
 * @returns {{exactRecallAtK: number, foundByOtherEvent: number, notStored: number, storedNotFound: number,
 *   nearMisses: number, missReasons: Record<string, number>}}
 */
export function matchedAggregate(rows) {
    const list = Array.isArray(rows) ? rows : [];
    const misses = list.flatMap(row => (Array.isArray(row?.misses) ? row.misses : []));
    return {
        exactRecallAtK: list.length ? list.reduce((sum, row) => sum + (Number.isFinite(row?.exactRecallAtK) ? row.exactRecallAtK : 0), 0) / list.length : 0,
        foundByOtherEvent: list.reduce((sum, row) => sum + (Number.isFinite(row?.foundByOtherEvent) ? row.foundByOtherEvent : 0), 0),
        notStored: misses.filter(miss => miss.reason === 'not-stored').length,
        storedNotFound: misses.filter(miss => miss.reason === 'stored-not-found').length,
        nearMisses: misses.filter(miss => miss.isNearMiss).length,
        missReasons: countMissCauses(misses.map(miss => miss?.cause ?? MISS_CAUSE.UNKNOWN)),
    };
}
