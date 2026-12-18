/**
 * ============================================================================
 * EVENTBASE DELETED MESSAGES — pure logic
 * ============================================================================
 * Messages deleted at the end of a chat leave their events behind: events of
 * windows that reach past the new last message. They describe moments the chat
 * no longer holds, so a later turn would still recall them.
 *
 * An event lies past the cut when its window ends at or after the chat's length.
 * That includes a window cut in two, whose kept messages are read again by the
 * caller. Nothing is removed unless the chat can be trusted to have lost only its
 * end, which three checks decide:
 *
 * - The last window that ends before the cut still holds its messages at their
 *   places. A message deleted from the middle, or a summary put in front of the
 *   chat, moves them, so the positions are no longer the ones the events were
 *   stored under.
 * - Each event past the cut is weighed on its own messages: those it holds before
 *   the cut have to be the ones the chat holds at their places, and those it holds
 *   at or after the cut have to be gone from the chat. An event that fails either
 *   stays, as an event stored before a summary moved its messages, which are still
 *   in the chat, does.
 * - No event past the cut has lost its messages at or after the cut while those
 *   before it moved: that is a summary put in place of the chat's last messages,
 *   and the chat moved at the cut instead of losing its end.
 * - An event whose messages are still held by the live chat at their places stays.
 *   The snapshot was taken when the messages were deleted, but new messages may
 *   have been sent since, and their extraction may have stored new events before
 *   this purge ran. Those events are not memories of the deleted messages, even
 *   though they sit past the snapshot's end with hashes the snapshot never held.
 *   A message sent again verbatim is held at its place too, so its event stays as
 *   well rather than being removed on a guess.
 *
 * When the first or the last check fails, nothing is removed, and the refusal
 * says why.
 *
 * An event that passes them all goes only when its read started no earlier than
 * the read of the last kept window's events that hold their places
 * (read_started_at, or for an event stored before reads recorded it, the time its
 * extraction ran). A route is read after the window it follows: the windows of one
 * run start in the order of their messages, and runs come one after the other. The
 * events of messages a summary replaced were read before the summary, so before
 * any window read at the places it gave the chat, and they stay even when they lie
 * wholly past the cut. An event that records no start of its read stays too. A
 * summary's events are the chat's memory and never go.
 *
 * The caller reads and writes the collection.
 * ============================================================================
 */


import { extractionTimeOf } from './eventbase-window-replacement-core.js';

function hasWindow(event) {
    return typeof event?.source_window_start === 'number' && typeof event?.source_window_end === 'number';
}

/**
 * Whether an event's messages are the ones the story holds at the places of its window.
 *
 * @param {object} event
 * @param {string[][]} storyHashes - Every hash of each message of the story, by position
 * @returns {boolean}
 */
function holdsItsMessages(event, storyHashes) {
    return fillsItsWindow(event)
        && event.source_message_hashes.every((hash, i) => (storyHashes[event.source_window_start + i] ?? []).includes(String(hash)));
}

/** Whether an event holds one hash for each message of its window. */
function fillsItsWindow(event) {
    const hashes = event.source_message_hashes;
    return Array.isArray(hashes) && hashes.length === event.source_window_end - event.source_window_start + 1;
}

/** How many candidate event keys a refusal keeps, for the Database Browser; `eventCount` still counts them all. */
export const DELETED_TAIL_CANDIDATE_LIMIT = 50;

/**
 * The stored events a refused end-of-chat purge is about: every event whose window reaches the chat's new end
 * (`source_window_end >= chatLength`), with the keys the Database Browser finds them by: the event's own `event_id`,
 * else its stored point hash (`_hash`). At most `limit` keys are kept; `eventCount` counts every candidate.
 *
 * @param {object[]} storedEvents - The collection's events
 * @param {number} chatLength - The chat's length after the deletion
 * @param {{limit?: number}} [options] - limit: most keys to keep (default 50)
 * @returns {{eventKeys: string[], eventCount: number}} eventKeys: candidate keys (strings); eventCount: all candidates
 */
export function deletedTailCandidates(storedEvents, chatLength, { limit = DELETED_TAIL_CANDIDATE_LIMIT } = {}) {
    const maxKeys = Number.isInteger(limit) && limit > 0 ? limit : DELETED_TAIL_CANDIDATE_LIMIT;
    const eventKeys = [];
    const seen = new Set();
    let eventCount = 0;
    for (const event of storedEvents) {
        if (!hasWindow(event) || event.source_window_end < chatLength) continue;
        eventCount++;
        if (eventKeys.length >= maxKeys) continue;
        const raw = event.event_id ?? event._hash;
        if (raw === undefined || raw === null) continue;
        const key = String(raw);
        if (key === '' || seen.has(key)) continue;
        seen.add(key);
        eventKeys.push(key);
    }
    return { eventKeys, eventCount };
}

/**
 * Which stored events lie past messages deleted at the end of a chat.
 *
 * @param {object[]} storedEvents - The collection's events
 * @param {string[][]} storyHashes - Every hash (sourceMessageHashes) of each message of the snapshot story, by position
 * @param {{liveStoryHashes?: string[][]|null}} [options] - liveStoryHashes: the live chat's hashes when it is still the
 *   snapshot's chat (same chat, possibly regrown); an event whose own messages all sit there at their places stays.
 *   Omit (or null) when the live chat is not known, as in pure callers with only a snapshot.
 * @returns {{ removedEvents: object[], refusal: null|'nothing-kept'|'story-moved'|'moved-at-the-cut' }} refusal says
 *   why nothing is removed, when the chat cannot be trusted to have lost only its end
 */
export function findEventsOfDeletedMessages(storedEvents, storyHashes, { liveStoryHashes = null } = {}) {
    const length = storyHashes.length;
    const windowed = storedEvents.filter(hasWindow);
    const pastCut = windowed.filter(event => event.source_window_end >= length);
    const kept = windowed.filter(event => event.source_window_end < length);
    const nothingRemoved = refusal => ({ removedEvents: [], refusal });

    if (pastCut.length === 0) return nothingRemoved(null);
    if (kept.length === 0) return nothingRemoved('nothing-kept');
    const lastKeptEnd = kept.reduce((max, event) => Math.max(max, event.source_window_end), -Infinity);
    const lastKeptInPlace = kept.filter(event => event.source_window_end === lastKeptEnd && holdsItsMessages(event, storyHashes));
    if (lastKeptInPlace.length === 0) return nothingRemoved('story-moved');
    // When the last kept window's read started: an event read after it started no earlier.
    const lastKeptReadAt = lastKeptInPlace.reduce((newest, event) => Math.max(newest, event.read_started_at ?? extractionTimeOf(event) ?? -Infinity), -Infinity);

    const storyHashSet = new Set(storyHashes.flat().map(String));
    const removedEvents = [];
    for (const event of pastCut.filter(fillsItsWindow)) {
        const start = event.source_window_start;
        const hashes = event.source_message_hashes.map(String);
        const isEndGone = hashes.every((hash, i) => start + i < length || !storyHashSet.has(hash));
        if (!isEndGone) continue;
        const isStartInPlace = hashes.every((hash, i) => start + i >= length || (storyHashes[start + i] ?? []).includes(hash));
        if (!isStartInPlace) return nothingRemoved('moved-at-the-cut');
        // The live chat may have regrown since deletion, and its extraction may already have stored events for the
        // new messages. Such an event's own messages sit at its window's places in the live chat: it is not a memory
        // of the deleted end. The snapshot's checks above cannot see it, because its hashes are not in the snapshot.
        if (liveStoryHashes && holdsItsMessages(event, liveStoryHashes)) continue;
        if (typeof event.read_started_at === 'number' && event.read_started_at >= lastKeptReadAt) removedEvents.push(event);
    }
    return { removedEvents, refusal: null };
}
