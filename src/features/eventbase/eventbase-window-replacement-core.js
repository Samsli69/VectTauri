/**
 * ============================================================================
 * EVENTBASE WINDOW REPLACEMENT — pure logic
 * ============================================================================
 * A chat window EventBase extracts again replaces the events it holds. A window
 * is extracted again when one of its messages changed, as an edit or a script
 * rewriting old replies does, or when the record of extracted windows lost it.
 * Its earlier events would otherwise stay beside the new ones: two versions of
 * the same moment.
 *
 * A stored event is replaced when it is of the same window (the same first and
 * last message), shares at least one message with the new extraction, and was
 * written before it. A run that reads a stretch of the chat again also removes
 * the earlier events of a window whose new read finds none, as they may be junk,
 * such as a status panel read as story. Every run numbers its windows from the
 * chat's first message, a run from a later message included
 * (runEventBaseIngestion), so the same first and last message is the same window. The shared message keeps a
 * window from removing the events of other messages stored under its number, as
 * a message deleted or added earlier in the chat leaves them. It is a loose
 * check: a message repeated word for word, as a short user reply often is, has
 * the same hash wherever it sits. The time keeps two sessions extracting one
 * window at once from removing each other's newer events.
 *
 * StoryArc links, memory-aware `updates` links and Core Facts pins that pointed at a replaced event move to the event
 * of the new extraction that stood for the same moment: the one with the same `window_event_order` when nothing in
 * its type, cast or subject contradicts it, or else the one sharing the most characters, locations, items and
 * concepts (then the same type, the same summary and the closest order). A replaced event with no counterpart is not
 * given to an unrelated new event: its link is dropped (cleared for `updates`) and its pin dropped, as when the
 * window's new read found no event at all.
 *
 * createWindowReplacement (eventbase-store.js) reads and writes the collection.
 * ============================================================================
 */

/**
 * A window's place in the chat, its first and last message, as one key.
 *
 * @param {{source_window_start?: number, source_window_end?: number}} event
 * @returns {string}
 */
export function windowSpanOf(event) {
    return `${event.source_window_start}-${event.source_window_end}`;
}

/**
 * When an event's extraction call ran: its created_at, or else the time its event_id begins with.
 *
 * @param {{created_at?: number, event_id?: string}} event
 * @returns {number|null} null when the event records neither
 */
export function extractionTimeOf(event) {
    if (typeof event.created_at === 'number') return event.created_at;
    const idTime = /^eb_(\d+)_/.exec(String(event.event_id ?? ''))?.[1];
    return idTime === undefined ? null : Number(idTime);
}

/**
 * Whether a run's windows can hold events of earlier extractions, so the collection has to be
 * read. A window before the tip can, and with no tip known any window can. So can a run that
 * extracts more than one window, since a settings file saved by an older session puts back an
 * older tip along with an older record of extracted windows. A run that extracts only the window
 * after the newest, as an ordinary turn does, cannot.
 *
 * @param {object[]} runEvents - Every event the run stored so far
 * @param {number|null|undefined} tipAtRunStart - One past the last message extracted when the run began
 * @returns {boolean}
 */
export function mayHoldEarlierEvents(runEvents, tipAtRunStart) {
    if (typeof tipAtRunStart !== 'number') return true;
    if (new Set(runEvents.map(windowSpanOf)).size > 1) return true;
    return runEvents.some(event => event.source_window_start < tipAtRunStart);
}

/**
 * The stored events that new events replace: of the same window, sharing a message with the new
 * extraction, and written before it. An event that records no time counts as written before.
 *
 * @param {object[]} storedEvents - The collection's events, as read from the store
 * @param {object[]} newEvents - Events a run stored, of the windows it extracted
 * @param {Set<string>} runEventIds - event_id of every event the run stored
 * @param {object[]} [windowsReadEmpty] - Windows a run reading a stretch again read with no event found, each shaped
 *   as an event: source_window_start, source_window_end, source_message_hashes, and created_at, when its read began.
 *   Their earlier events are replaced by nothing.
 * @param {Map<string, Iterable<string>>} [readHashesBySpan] - By window span (windowSpanOf), every hash of the messages
 *   the run read there (sourceMessageHashes in eventbase-message-hash.js), so a stored event that holds them under the
 *   hash of their whole text, as earlier versions of VectFox stored it, shares a message too
 * @returns {object[]}
 */
export function findReplacedEvents(storedEvents, newEvents, runEventIds, windowsReadEmpty = [], readHashesBySpan = new Map()) {
    const newCallBySpan = new Map();
    for (const event of [...newEvents, ...windowsReadEmpty]) {
        const span = windowSpanOf(event);
        const time = extractionTimeOf(event);
        if (time === null || newCallBySpan.has(span)) continue;
        const messageHashes = new Set([...(event.source_message_hashes ?? []), ...(readHashesBySpan.get(span) ?? [])].map(String));
        newCallBySpan.set(span, { time, messageHashes });
    }
    return storedEvents.filter((event) => {
        const newCall = newCallBySpan.get(windowSpanOf(event));
        if (!newCall || runEventIds.has(event.event_id)) return false;
        const sharesMessage = (event.source_message_hashes ?? []).some(hash => newCall.messageHashes.has(String(hash)));
        const time = extractionTimeOf(event);
        return sharesMessage && (time === null || time < newCall.time);
    });
}

/** Event fields that say what an event is about: its cast and its subjects. */
const SUBJECT_FIELDS = Object.freeze(['characters', 'locations', 'items', 'concepts']);

const cleanName = value => String(value ?? '').trim().toLowerCase();
const namesOf = (event, fields) => new Set(fields.flatMap(field => (Array.isArray(event?.[field]) ? event[field] : []))
    .map(cleanName).filter(Boolean));
const typeOf = event => String(event?.event_type ?? '').trim().toLowerCase();
const summaryOf = event => (typeof event?.summary === 'string' ? event.summary.trim().replace(/\s+/g, ' ').toLowerCase() : '');
const orderOf = event => (Number.isInteger(event?.window_event_order) ? event.window_event_order : null);

function messageKeysOf(event) {
    const keys = new Set();
    for (const hash of event?.source_message_hashes ?? []) keys.add(`hash:${hash}`);
    for (const id of event?.source_message_ids ?? []) keys.add(`id:${id}`);
    return keys;
}

function countShared(first, second) {
    if (!first.size || !second.size) return 0;
    let count = 0;
    for (const value of first) if (second.has(value)) count += 1;
    return count;
}

/**
 * How one new event of a replaced event's window compares with it. The signals are the ones replacementIdsOf's
 * matching follows: the window order, the type, the cast and subject names, the summary, and the messages both rest
 * on (a message hash or position).
 */
function signalsOf(replaced, candidate) {
    const oldType = typeOf(replaced);
    const newType = typeOf(candidate);
    const oldSummary = summaryOf(replaced);
    const newSummary = summaryOf(candidate);
    const oldSubjects = namesOf(replaced, SUBJECT_FIELDS);
    const newSubjects = namesOf(candidate, SUBJECT_FIELDS);
    const subjectOverlap = countShared(oldSubjects, newSubjects);
    const hasSubjects = oldSubjects.size > 0 && newSubjects.size > 0;
    const oldOrder = orderOf(replaced);
    const newOrder = orderOf(candidate);
    return {
        sameOrder: oldOrder !== null && oldOrder === newOrder,
        orderDistance: oldOrder !== null && newOrder !== null ? Math.abs(oldOrder - newOrder) : null,
        sameType: Boolean(oldType && newType && oldType === newType),
        typeConflict: Boolean(oldType && newType && oldType !== newType),
        subjectOverlap,
        subjectConflict: hasSubjects && subjectOverlap === 0,
        sameSummary: Boolean(oldSummary && oldSummary === newSummary),
        sharedMessages: countShared(messageKeysOf(replaced), messageKeysOf(candidate)),
    };
}

/**
 * Whether the same window order and the content actively disagree: two types with no cast or subject in common, or
 * disjoint casts (and subjects) when the type is not the same on both sides.
 */
const isContradicted = ({ sameType, typeConflict, subjectConflict, subjectOverlap }) => (typeConflict && subjectOverlap === 0)
    || (!sameType && subjectConflict);

/**
 * Whether two events agree on content enough to stand for one another even when their order moved: a common cast or
 * subject name, the same type with no conflicting names, or the same summary.
 */
const isContentMatch = ({ sameType, subjectConflict, subjectOverlap, sameSummary }) => sameSummary || subjectOverlap > 0
    || (sameType && !subjectConflict);

function bestOrderMatch(scored) {
    return scored.slice().sort((a, b) => Number(b.signals.sameSummary) - Number(a.signals.sameSummary)
        || b.signals.subjectOverlap - a.signals.subjectOverlap
        || Number(b.signals.sameType) - Number(a.signals.sameType)
        || b.signals.sharedMessages - a.signals.sharedMessages
        || a.index - b.index)[0].candidate;
}

function bestContentMatch(scored) {
    const distanceOf = ({ orderDistance }) => orderDistance ?? Number.POSITIVE_INFINITY;
    return scored.slice().sort((a, b) => Number(b.signals.sameSummary) - Number(a.signals.sameSummary)
        || b.signals.subjectOverlap - a.signals.subjectOverlap
        || Number(b.signals.sameType) - Number(a.signals.sameType)
        || distanceOf(a.signals) - distanceOf(b.signals)
        || b.signals.sharedMessages - a.signals.sharedMessages
        || a.index - b.index)[0].candidate;
}

/**
 * The new event of the window that stands for a replaced one, or null. The same window order wins when type and names
 * do not contradict it; else the best content match does; an event of an old version that recorded neither type nor
 * names takes the window's sole new event when it has one, as nothing can tell them apart.
 */
function replacementEventOf(replaced, candidates) {
    if (!candidates.length) return null;
    const scored = candidates.map((candidate, index) => ({ candidate, index, signals: signalsOf(replaced, candidate) }));
    const orderMatches = scored.filter(({ signals }) => signals.sameOrder && !isContradicted(signals));
    if (orderMatches.length) return bestOrderMatch(orderMatches);
    const contentMatches = scored.filter(({ signals }) => isContentMatch(signals));
    if (contentMatches.length) return bestContentMatch(contentMatches);
    const [only] = scored;
    if (scored.length === 1 && !typeOf(replaced) && namesOf(replaced, SUBJECT_FIELDS).size === 0) return only.candidate;
    return null;
}

/**
 * Which new event takes the links and Core Facts pin of each replaced one: the event of the same window that stands
 * for the same moment, or none when the window's new read found no event or none that corresponds to it.
 *
 * A new event corresponds when it has the same `window_event_order` and its type and cast/subject names do not
 * contradict it; else the one sharing the most characters, locations, items and concepts, then the same type and
 * summary, the nearest order and the most messages (hashes or positions). A replaced event with no counterpart maps
 * to null: its link is dropped (cleared for `updates`) and its pin dropped rather than moved to an unrelated event.
 *
 * @param {object[]} replacedEvents
 * @param {object[]} newEvents
 * @returns {Map<string, string|null>} replaced event_id → new event_id, or null for none
 */
export function replacementIdsOf(replacedEvents, newEvents) {
    const newBySpan = new Map();
    for (const event of newEvents) {
        const span = windowSpanOf(event);
        if (!newBySpan.has(span)) newBySpan.set(span, []);
        newBySpan.get(span).push(event);
    }
    return new Map(replacedEvents.map(event => [event.event_id, replacementEventOf(event, newBySpan.get(windowSpanOf(event)) ?? [])?.event_id ?? null]));
}

/**
 * The events whose StoryArc links change when the links to replaced events move to their
 * replacements. A link to a replaced event with no replacement is dropped. Links that end up the
 * same, to one event with one type, become the first of them: links to two earlier versions of one
 * window, or a moved link and one the event already had to that event.
 *
 * @param {object[]} storedEvents - The collection's events, with their story_links
 * @param {Map<string, string|null>} replacementById - From replacementIdsOf
 * @returns {{event: object, links: object[]}[]} each event whose links change, with its new links
 */
export function linksMovedToReplacements(storedEvents, replacementById) {
    const writes = [];
    for (const event of storedEvents) {
        const links = Array.isArray(event.story_links) ? event.story_links : [];
        if (replacementById.has(event.event_id) || !links.some(link => replacementById.has(link?.event_id))) continue;
        const keptKeys = new Set();
        const newLinks = [];
        for (const link of links) {
            const target = replacementById.get(link?.event_id);
            if (target === null) continue;
            const newLink = target === undefined ? link : { ...link, event_id: target };
            const key = `${newLink?.event_id}|${newLink?.type}`;
            if (keptKeys.has(key)) continue;
            keptKeys.add(key);
            newLinks.push(newLink);
        }
        writes.push({ event, links: newLinks });
    }
    return writes;
}

/**
 * The events whose `updates` link points at a replaced event. The link moves to the event that replaces its target,
 * or is cleared (null) when nothing replaced it, so no `updates` outlives the event it named. Events being replaced
 * themselves are left out: they are going.
 *
 * @param {object[]} storedEvents - The collection's events, with their updates link
 * @param {Map<string, string|null>} replacementById - From replacementIdsOf
 * @returns {{event: object, updates: string|null}[]} each event whose updates link changes, with its new link
 */
export function updatesMovedToReplacements(storedEvents, replacementById) {
    const writes = [];
    for (const event of storedEvents) {
        if (replacementById.has(event.event_id)) continue;
        if (typeof event.updates !== 'string' || !replacementById.has(event.updates)) continue;
        const target = replacementById.get(event.updates);
        if (target === event.updates) continue;
        writes.push({ event, updates: target ?? null });
    }
    return writes;
}
