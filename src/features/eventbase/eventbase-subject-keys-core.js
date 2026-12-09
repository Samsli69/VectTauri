/**
 * ============================================================================
 * EVENTBASE SUBJECT KEYS — pure logic
 * ============================================================================
 * Which events of the memory block a later event about the same subject may have outdated: a broken oath, a former
 * place, an item lost since. Only event types that tell a state that changes have a subject, in five families: a link
 * between characters, where characters are, a character's state, an allegiance, and who holds an item. Two events
 * share a subject when they are of one family and name the same characters, or, for items, the same item. A combat
 * and a relationship change between the same people never compare.
 *
 * The event is never dropped or moved: the block only says it may be outdated, and since which message.
 * ============================================================================
 */

/** The family of each event type that tells a state that changes. */
const FAMILY_OF_TYPE = Object.freeze({
    relationship_change: 'link',
    promise_or_oath: 'link',
    betrayal: 'link',
    location_change: 'place',
    travel: 'place',
    character_state_change: 'state',
    death: 'state',
    faction_change: 'allegiance',
    item_acquired: 'item',
    item_lost: 'item',
});

/**
 * A list of names as compared: each trimmed and lowercased, the empty ones dropped, each once, in the list's order.
 * @param {unknown} names
 * @returns {string[]}
 */
function normalisedNames(names) {
    if (!Array.isArray(names)) return [];
    return [...new Set(names.map(name => String(name ?? '').trim().toLowerCase()).filter(Boolean))];
}

/**
 * An event's subject keys: one per family for the cast it names, or one per item for the item family. None for an
 * event type with no family, or an event that names no one (no item, for items).
 *
 * @param {object} event
 * @returns {string[]}
 */
export function subjectKeysOf(event) {
    const family = FAMILY_OF_TYPE[event?.event_type];
    if (!family) return [];
    if (family === 'item') return normalisedNames(event.items).map(item => `item:${item}`);
    const cast = normalisedNames(event.characters).sort();
    return cast.length ? [`${family}:${cast.join('|')}`] : [];
}

/**
 * For each event of a block, the position (source_window_end) of the newest later event about one of its subjects, or
 * null when none is later. Positions only compare within one conversation: later events are looked for among the
 * block's events of the same frame (_sortFrame, the collection a search found the event in), and, for events of the
 * chat's own collection, in that collection's index too. A tie is not later.
 *
 * @param {object[]} blockEvents
 * @param {(key: string) => number|null} newestByKey - The newest position the chat's own collection holds for a key
 * @param {string[]} [ownFrames] - The frames the chat's own collection goes by (its registry key and its bare ID). An
 *   event with no frame counts as the chat's own.
 * @returns {Array<number|null>} One entry per block event, in the block's order
 */
export function changedSinceLabels(blockEvents, newestByKey, ownFrames = []) {
    const own = new Set(ownFrames);
    const frameOf = event => (event._sortFrame == null || own.has(event._sortFrame) ? '' : String(event._sortFrame));
    const keysOfEvent = blockEvents.map(subjectKeysOf);
    const newestInFrame = new Map();
    blockEvents.forEach((event, index) => {
        const position = event.source_window_end;
        if (typeof position !== 'number') return;
        for (const key of keysOfEvent[index]) {
            const frameKey = `${frameOf(event)}\u0000${key}`;
            if (!(newestInFrame.get(frameKey) >= position)) newestInFrame.set(frameKey, position);
        }
    });
    return blockEvents.map((event, index) => {
        const position = event.source_window_end;
        if (typeof position !== 'number') return null;
        const frame = frameOf(event);
        let newest = null;
        for (const key of keysOfEvent[index]) {
            const candidates = [newestInFrame.get(`${frame}\u0000${key}`)];
            if (frame === '') candidates.push(newestByKey(key));
            for (const candidate of candidates) {
                if (typeof candidate === 'number' && candidate > position && (newest === null || candidate > newest)) newest = candidate;
            }
        }
        return newest;
    });
}
