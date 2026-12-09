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
 * caller. Each such event is weighed on its own messages: those it holds before
 * the cut have to be the ones the chat holds at their places, and those it holds
 * at or after the cut have to be gone from the chat. An event that fails either
 * stays. A message deleted from the middle moves the messages after it, so the
 * events before the cut no longer find theirs at their places; a summary keeps
 * the messages it moves in the chat, so the events past the cut still find
 * theirs. In both, the chat did not lose its end and nothing is removed. Events
 * stored before a summary moved the messages, and events stored at the new
 * places after it, are each weighed against their own places.
 *
 * The caller reads and writes the collection.
 * ============================================================================
 */


function hasWindow(event) {
    return typeof event?.source_window_start === 'number' && typeof event?.source_window_end === 'number';
}

/**
 * Whether an event holds messages deleted at the end of the chat: each of its messages before the cut is the one the
 * story holds at its place, and each at or after the cut is nowhere in the story.
 *
 * @param {object} event - An event whose window ends at or after the story's length
 * @param {string[][]} storyHashes - Every hash of each message of the story, by position
 * @param {Set<string>} storyHashSet - Every hash of every message of the story
 * @returns {boolean}
 */
function holdsDeletedEnd(event, storyHashes, storyHashSet) {
    const hashes = event.source_message_hashes;
    const { source_window_start: start, source_window_end: end } = event;
    if (!Array.isArray(hashes) || hashes.length !== end - start + 1) return false;
    return hashes.every((hash, i) => (start + i < storyHashes.length
        ? (storyHashes[start + i] ?? []).includes(String(hash))
        : !storyHashSet.has(String(hash))));
}

/**
 * Which stored events lie past messages deleted at the end of a chat.
 *
 * @param {object[]} storedEvents - The collection's events
 * @param {string[][]} storyHashes - Every hash (sourceMessageHashes) of each message of the story, by position
 * @returns {object[]} The events to remove
 */
export function findEventsOfDeletedMessages(storedEvents, storyHashes) {
    const storyHashSet = new Set(storyHashes.flat().map(String));
    return storedEvents
        .filter(event => hasWindow(event) && event.source_window_end >= storyHashes.length)
        .filter(event => holdsDeletedEnd(event, storyHashes, storyHashSet));
}
