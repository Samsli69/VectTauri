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
 *
 * When the first or the last check fails, nothing is removed, and the refusal
 * says why. A summary's events are the chat's memory and never go.
 *
 * The caller reads and writes the collection.
 * ============================================================================
 */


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

/**
 * Which stored events lie past messages deleted at the end of a chat.
 *
 * @param {object[]} storedEvents - The collection's events
 * @param {string[][]} storyHashes - Every hash (sourceMessageHashes) of each message of the story, by position
 * @returns {{ removedEvents: object[], refusal: null|'nothing-kept'|'story-moved'|'moved-at-the-cut' }} refusal says
 *   why nothing is removed, when the chat cannot be trusted to have lost only its end
 */
export function findEventsOfDeletedMessages(storedEvents, storyHashes) {
    const length = storyHashes.length;
    const windowed = storedEvents.filter(hasWindow);
    const pastCut = windowed.filter(event => event.source_window_end >= length);
    const kept = windowed.filter(event => event.source_window_end < length);
    const nothingRemoved = refusal => ({ removedEvents: [], refusal });

    if (pastCut.length === 0) return nothingRemoved(null);
    if (kept.length === 0) return nothingRemoved('nothing-kept');
    const lastKeptEnd = kept.reduce((max, event) => Math.max(max, event.source_window_end), -Infinity);
    const lastKept = kept.filter(event => event.source_window_end === lastKeptEnd);
    if (!lastKept.some(event => holdsItsMessages(event, storyHashes))) return nothingRemoved('story-moved');

    const storyHashSet = new Set(storyHashes.flat().map(String));
    const removedEvents = [];
    for (const event of pastCut.filter(fillsItsWindow)) {
        const start = event.source_window_start;
        const hashes = event.source_message_hashes.map(String);
        const isEndGone = hashes.every((hash, i) => start + i < length || !storyHashSet.has(hash));
        if (!isEndGone) continue;
        const isStartInPlace = hashes.every((hash, i) => start + i >= length || (storyHashes[start + i] ?? []).includes(hash));
        if (!isStartInPlace) return nothingRemoved('moved-at-the-cut');
        removedEvents.push(event);
    }
    return { removedEvents, refusal: null };
}
