/**
 * ============================================================================
 * EVENTBASE SUBJECT INDEX
 * ============================================================================
 * For each collection, the newest position (source_window_end) each subject key (eventbase-subject-keys-core.js) has
 * among the collection's stored events, so the memory block can tell that an event it brings back may be outdated
 * without reading the collection at reply time.
 *
 * It is filled from the whole-collection listing auto-sync already reads once per page load (loadEventWindows), then
 * kept current by each insert and each removal EventBase announces. A collection never listed has no index: the block
 * then compares its own events only. Keyed by the bare collection ID.
 *
 * Beside it, the names each stored event's `characters` holds, for the presence hints (eventbase-presence-core.js):
 * the characters a chat knows, so a name in the scene's messages can be told from any other word.
 * ============================================================================
 */
import { subjectKeysOf } from './eventbase-subject-keys-core.js';

/** @type {Map<string, Map<string, Map<string, number>>>} collection ID → key → event_id → position */
const _indexByCollection = new Map();
/** @type {Map<string, Map<string, string[]>>} collection ID → event_id → the names its `characters` holds */
const _namesByCollection = new Map();

/**
 * Adds events to a collection's index and to its names.
 * @param {Map<string, Map<string, number>>} index
 * @param {Map<string, string[]>} names
 * @param {object[]} events
 */
function addTo(index, names, events) {
    for (const event of events ?? []) {
        if (event?.event_id && Array.isArray(event.characters)) {
            names.set(String(event.event_id), event.characters.map(name => String(name ?? '').trim()).filter(Boolean));
        }
        const position = event?.source_window_end;
        const eventId = event?.event_id;
        if (typeof position !== 'number' || !eventId) continue;
        for (const key of subjectKeysOf(event)) {
            if (!index.has(key)) index.set(key, new Map());
            index.get(key).set(String(eventId), position);
        }
    }
}

/**
 * Sets a collection's index to these events, the whole collection as just listed.
 * @param {string} collectionId
 * @param {object[]} events - Stored events (their metadata)
 */
export function indexCollectionEvents(collectionId, events) {
    const index = new Map();
    const names = new Map();
    addTo(index, names, events);
    _indexByCollection.set(collectionId, index);
    _namesByCollection.set(collectionId, names);
}

/**
 * Adds just-stored events to a collection's index. A collection not indexed yet is left so: its next listing holds them.
 * @param {string} collectionId
 * @param {object[]} events
 */
export function addIndexedEvents(collectionId, events) {
    const index = _indexByCollection.get(collectionId);
    if (index) addTo(index, _namesByCollection.get(collectionId), events);
}

/**
 * Forgets removed events of a collection, or, with null, the collection's whole index.
 * @param {string} collectionId
 * @param {string[]|null} eventIds
 */
export function forgetIndexedEvents(collectionId, eventIds) {
    if (eventIds === null) {
        _indexByCollection.delete(collectionId);
        _namesByCollection.delete(collectionId);
        return;
    }
    const index = _indexByCollection.get(collectionId);
    if (!index || !Array.isArray(eventIds)) return;
    const removed = new Set(eventIds.map(String));
    const names = _namesByCollection.get(collectionId);
    for (const eventId of removed) names?.delete(eventId);
    for (const [key, positions] of index) {
        for (const eventId of removed) positions.delete(eventId);
        if (positions.size === 0) index.delete(key);
    }
}

/**
 * The newest position a collection's stored events hold for a subject key.
 * @param {string} collectionId
 * @param {string} key
 * @returns {number|null} null when the collection is not indexed or no event has the key
 */
export function newestPositionOf(collectionId, key) {
    const positions = _indexByCollection.get(collectionId)?.get(key);
    if (!positions) return null;
    let newest = null;
    for (const position of positions.values()) if (newest === null || position > newest) newest = position;
    return newest;
}

/**
 * The characters a collection's stored events name, each once, case ignored, in the spelling first met.
 * @param {string} collectionId
 * @returns {string[]} Empty when the collection is not indexed
 */
export function knownCharacterNames(collectionId) {
    const byLowerCase = new Map();
    for (const names of _namesByCollection.get(collectionId)?.values() ?? []) {
        for (const name of names) if (!byLowerCase.has(name.toLowerCase())) byLowerCase.set(name.toLowerCase(), name);
    }
    return [...byLowerCase.values()];
}

/**
 * @internal Read by tests only.
 * @param {string} collectionId
 * @returns {boolean} Whether the collection was listed into the index this page load
 */
export function isCollectionIndexed(collectionId) {
    return _indexByCollection.has(collectionId);
}
