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
 * A listing takes time, and the collection can change while it runs. Each insert, removal and edit made meanwhile is
 * written down too, and played again over the listing once it lands, so none is lost to a listing read before it.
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
 * The changes made to a collection while at least one listing of it runs, in order, and how many run. Each change is
 * {events} added or {eventIds} forgotten, eventIds null when the whole collection was forgotten.
 * @type {Map<string, {open: number, changes: Array<{events?: object[], eventIds?: string[]|null}>}>}
 */
const _changesDuringListings = new Map();

/** Writes a change down for the listings of the collection under way, if any. */
function noteChange(collectionId, change) {
    _changesDuringListings.get(collectionId)?.changes.push(change);
}

/**
 * Starts a listing of a collection: from now on the changes made to it are written down, for the listing to play
 * again when it lands (indexCollectionEvents). Close it with closeCollectionListing however it ends.
 * @param {string} collectionId
 * @returns {{collectionId: string, from: number, journal: {open: number, changes: object[]}, isOpen: boolean}}
 */
export function startCollectionListing(collectionId) {
    let journal = _changesDuringListings.get(collectionId);
    if (!journal) {
        journal = { open: 0, changes: [] };
        _changesDuringListings.set(collectionId, journal);
    }
    journal.open += 1;
    return { collectionId, from: journal.changes.length, journal, isOpen: true };
}

/**
 * Ends a listing, landed or not. Once none of the collection's runs, its changes are no longer written down.
 * @param {ReturnType<typeof startCollectionListing>} listing
 */
export function closeCollectionListing(listing) {
    if (!listing?.isOpen) return;
    listing.isOpen = false;
    listing.journal.open -= 1;
    if (listing.journal.open === 0 && _changesDuringListings.get(listing.collectionId) === listing.journal) {
        _changesDuringListings.delete(listing.collectionId);
    }
}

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
 * Removes events from a collection's index and from its names.
 * @param {Map<string, Map<string, number>>} index
 * @param {Map<string, string[]>|undefined} names
 * @param {string[]} eventIds
 */
function forgetFrom(index, names, eventIds) {
    const removed = new Set(eventIds.map(String));
    for (const eventId of removed) names?.delete(eventId);
    for (const [key, positions] of index) {
        for (const eventId of removed) positions.delete(eventId);
        if (positions.size === 0) index.delete(key);
    }
}

/**
 * Sets a collection's index to these events, the whole collection as just listed. Given the listing they came from
 * (startCollectionListing), it then plays again the changes made since that listing started, in order, since the
 * listing may have read the collection before them: an insert is added, a removal or an edit's old version forgotten.
 * A collection forgotten as a whole meanwhile keeps no index: the listing read events no longer there.
 * @param {string} collectionId
 * @param {object[]} events - Stored events (their metadata)
 * @param {ReturnType<typeof startCollectionListing>} [listing]
 */
export function indexCollectionEvents(collectionId, events, listing) {
    let index = new Map();
    let names = new Map();
    addTo(index, names, events);
    for (const change of listing?.journal.changes.slice(listing.from) ?? []) {
        if (change.eventIds === null) index = names = null;
        else if (!index) continue;
        else if (change.events) addTo(index, names, change.events);
        else if (Array.isArray(change.eventIds)) forgetFrom(index, names, change.eventIds);
    }
    if (!index) return;
    _indexByCollection.set(collectionId, index);
    _namesByCollection.set(collectionId, names);
}

/**
 * Adds just-stored events to a collection's index. A collection not indexed yet is left so: its next listing holds them,
 * or, for a listing under way, plays them again once it lands.
 * @param {string} collectionId
 * @param {object[]} events
 */
export function addIndexedEvents(collectionId, events) {
    noteChange(collectionId, { events });
    const index = _indexByCollection.get(collectionId);
    if (index) addTo(index, _namesByCollection.get(collectionId), events);
}

/**
 * Forgets removed events of a collection, or, with null, the collection's whole index.
 * @param {string} collectionId
 * @param {string[]|null} eventIds
 */
export function forgetIndexedEvents(collectionId, eventIds) {
    noteChange(collectionId, { eventIds });
    if (eventIds === null) {
        _indexByCollection.delete(collectionId);
        _namesByCollection.delete(collectionId);
        return;
    }
    const index = _indexByCollection.get(collectionId);
    if (!index || !Array.isArray(eventIds)) return;
    forgetFrom(index, _namesByCollection.get(collectionId), eventIds);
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
