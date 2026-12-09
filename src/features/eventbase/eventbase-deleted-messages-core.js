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
 * caller. Before anything is removed, the last window that ends before the cut
 * has to still hold its messages at their places. When it does not, as after a
 * summary is put in front of the chat or a message is deleted from the middle,
 * the positions are no longer the ones the events were stored under, and nothing
 * is removed: the chat did not lose its end, it moved.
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
    const hashes = event.source_message_hashes;
    const { source_window_start: start, source_window_end: end } = event;
    if (!Array.isArray(hashes) || hashes.length !== end - start + 1) return false;
    return hashes.every((hash, i) => (storyHashes[start + i] ?? []).includes(String(hash)));
}

/**
 * Which stored events lie past messages deleted at the end of a chat.
 *
 * @param {object[]} storedEvents - The collection's events
 * @param {string[][]} storyHashes - Every hash (sourceMessageHashes) of each message of the story, by position
 * @returns {{
 *   removedEvents: object[],
 *   keptTip: number|null,
 *   refusal: null|'nothing-kept'|'story-moved',
 *   deletedMessageHashes: Set<string>
 * }} keptTip is one past the last kept window's end, or null when nothing is kept; refusal says why nothing is
 *   removed, when the chat cannot be trusted to have lost only its end; deletedMessageHashes holds the hashes of the
 *   removed events' messages at positions the chat no longer has
 */
export function findEventsOfDeletedMessages(storedEvents, storyHashes) {
    const length = storyHashes.length;
    const windowed = storedEvents.filter(hasWindow);
    const pastCut = windowed.filter(event => event.source_window_end >= length);
    const kept = windowed.filter(event => event.source_window_end < length);
    const lastKeptEnd = kept.reduce((max, event) => Math.max(max, event.source_window_end), -1);
    const keptTip = kept.length > 0 ? lastKeptEnd + 1 : null;
    const result = { removedEvents: [], keptTip, refusal: null, deletedMessageHashes: new Set() };

    if (pastCut.length === 0) return result;
    if (kept.length === 0) return { ...result, refusal: 'nothing-kept' };

    const lastKept = kept.filter(event => event.source_window_end === lastKeptEnd);
    if (!lastKept.some(event => holdsItsMessages(event, storyHashes))) return { ...result, refusal: 'story-moved' };

    for (const event of pastCut) {
        const hashes = Array.isArray(event.source_message_hashes) ? event.source_message_hashes : [];
        hashes.forEach((hash, i) => {
            if (event.source_window_start + i >= length) result.deletedMessageHashes.add(String(hash));
        });
    }
    result.removedEvents = pastCut;
    return result;
}
