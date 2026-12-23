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
import { EvolutionHistory } from '../../shared/character-evolution.js';
import { EmotionalHistory, socialCue } from '../../shared/rp-social.js';
import { newestEvidence, sourceWindow } from './eventbase-message-hash.js';
import { StateIndex } from './eventbase-state-core.js';
import { ThreadIndex, threadKey } from './eventbase-threads-core.js';
import { subjectKeysOf } from './eventbase-subject-keys-core.js';
import { UpdateIndex } from './eventbase-updates-core.js';

/**
 * @typedef {{
 *   index: Map<string, Map<string, object>>,
 *   names: Map<string, string[]>,
 *   places: Map<string, {locations: string[], position: number, window: object}>,
 *   secrets: Map<string, {audience: string, window: object}>,
 *   threads: ThreadIndex,
 *   emotions: EmotionalHistory,
 *   evolution: EvolutionHistory,
 *   states: StateIndex,
 *   updates: UpdateIndex
 * }} CollectionIndex
 */
/** @type {Map<string, CollectionIndex>} */
const _indexByCollection = new Map();
// A new listing replaces the name map. In-place changes invalidate its cached cast.
const _castByNames = new WeakMap();
// The same for the places the events name.
const _placesByMap = new WeakMap();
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
 * @param {CollectionIndex} collection
 * @param {object[]} events
 */
function addTo({ index, names, places, secrets, threads, states, emotions, evolution, updates }, events) {
    _castByNames.delete(names);
    _placesByMap.delete(places);
    for (const event of events ?? []) {
        if (!event) continue;
        const window = sourceWindow(event);
        updates.add(event);
        threads.add(event, window);
        emotions.add(event, window);
        evolution.add(event, window);
        const keys = subjectKeysOf(event);
        states.add(event, keys, window);
        if (event?.event_id && Array.isArray(event.characters)) {
            names.set(String(event.event_id), event.characters.map(name => String(name ?? '').trim()).filter(Boolean));
        }
        if (event?.event_id && Array.isArray(event.locations) && Number.isSafeInteger(event.source_window_end) && event.source_window_end >= 0) {
            const locations = event.locations.map(place => String(place ?? '').trim()).filter(Boolean);
            // An event naming no place says nothing of where the story is.
            if (locations.length) places.set(String(event.event_id), { locations, position: event.source_window_end, window });
            else places.delete(String(event.event_id));
        }
        if (event.event_id) {
            const audience = (Array.isArray(event.informed_characters) ? event.informed_characters : []).map(name => String(name ?? '').trim()).filter(Boolean).join(', ');
            if (audience) secrets.set(String(event.event_id), { audience, window });
            else secrets.delete(String(event.event_id));
        }
        const position = event?.source_window_end;
        const eventId = event?.event_id;
        if (!Number.isSafeInteger(position) || position < 0 || !eventId) continue;
        for (const key of keys) {
            if (!index.has(key)) index.set(key, new Map());
            index.get(key).set(String(eventId), { position, window });
        }
    }
}

/**
 * Removes events from a collection's index and from its names.
 * @param {CollectionIndex} collection
 * @param {string[]} eventIds
 */
function forgetFrom({ index, names, places, secrets, threads, states, emotions, evolution, updates }, eventIds) {
    _castByNames.delete(names);
    _placesByMap.delete(places);
    const removed = new Set(eventIds.map(String));
    for (const eventId of removed) {
        names.delete(eventId);
        places.delete(eventId);
        secrets.delete(eventId);
        updates.forget(eventId);
        threads.forget(eventId);
        emotions.forget(eventId);
        evolution.forget(eventId);
        states.forget(eventId);
    }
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
    const collection = { index: new Map(), names: new Map(), places: new Map(), secrets: new Map(), threads: new ThreadIndex(), states: new StateIndex(), emotions: new EmotionalHistory(), evolution: new EvolutionHistory(), updates: new UpdateIndex() };
    addTo(collection, events);
    for (const change of listing?.journal.changes.slice(listing.from) ?? []) {
        if (change.eventIds === null) return;
        if (change.events) addTo(collection, change.events);
        else if (Array.isArray(change.eventIds)) forgetFrom(collection, change.eventIds);
    }
    _indexByCollection.set(collectionId, collection);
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
    if (index) addTo(index, events);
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
        return;
    }
    const index = _indexByCollection.get(collectionId);
    if (!index || !Array.isArray(eventIds)) return;
    forgetFrom(index, eventIds);
}

/**
 * The update projection of a collection, for resolving `updates` links at recall. Null when the collection is not
 * indexed, so a block never waits on a listing at reply time.
 * @param {string} collectionId
 * @returns {UpdateIndex|null}
 */
export function updateLookupFor(collectionId) {
    return _indexByCollection.get(collectionId)?.updates ?? null;
}

/**
 * Refresh the update projection of events whose `updates` link was rewritten alone (window replacement, compaction,
 * deleted-tail purge). Other indexed signals are untouched; a listing under way records the change so it survives.
 * @param {string} collectionId
 * @param {object[]} events - The events as stored after the rewrite, carrying the new `updates` (and the fields needed
 *   to keep their record; a missing summary/text keeps the version already indexed)
 */
export function refreshUpdateLinks(collectionId, events) {
    const index = _indexByCollection.get(collectionId);
    if (!index) return;
    noteChange(collectionId, { events });
    for (const event of events ?? []) index.updates.add(event);
}

/**
 * The newest position a collection's stored events hold for a subject key.
 * @param {string} collectionId
 * @param {string} key
 * @returns {number|null} null when the collection is not indexed or no event has the key
 */
export function newestPositionOf(collectionId, key, current = () => true) {
    const positions = _indexByCollection.get(collectionId)?.index.get(key);
    if (!positions) return null;
    return newestEvidence(positions, current)[0]?.position ?? null;
}

/**
 * The characters a collection's stored events name, each once, case ignored, in the spelling first met.
 * @param {string} collectionId
 * @returns {string[]} Empty when the collection is not indexed
 */
export function knownCharacterNames(collectionId) {
    const source = _indexByCollection.get(collectionId)?.names;
    if (!source) return [];
    const cached = _castByNames.get(source);
    if (cached) return cached.slice();
    const byLowerCase = new Map();
    for (const names of source.values()) {
        for (const name of names) if (!byLowerCase.has(name.toLowerCase())) byLowerCase.set(name.toLowerCase(), name);
    }
    const cast = [...byLowerCase.values()];
    _castByNames.set(source, cast);
    return cast.slice();
}

/**
 * Who alone knows each secret the events read from a message tell, so its words are not quoted as common knowledge.
 * @param {string} collectionId
 * @param {number} position - The message's place in story order
 * @param {(window: object) => boolean} current - Whether a window's messages are still the open chat's (branchCheck)
 * @returns {string[]} Each audience once, its names joined; empty when the collection is not indexed
 */
export function secretAudiencesAt(collectionId, position, current) {
    const secrets = [...(_indexByCollection.get(collectionId)?.secrets.values() ?? [])];
    return [...new Set(secrets
        .filter(({ window }) => window.source_window_start <= position && position <= window.source_window_end && current(window))
        .map(({ audience }) => audience))];
}

/**
 * The scene memory budget reads it before trusting the index for signals (scene-budget.js).
 * @param {string} collectionId
 * @returns {boolean} Whether the collection was listed into the index this page load
 */
export function isCollectionIndexed(collectionId) {
    return _indexByCollection.has(collectionId);
}

/** Annotate only retrieved events belonging to the chat, without mutating swipe caches. */
export function withThreadStatus(events, collectionId, registryKey, current) {
    const threads = _indexByCollection.get(collectionId)?.threads;
    if (!threads) return events;
    return events.map(event => {
        if (event._sortFrame && event._sortFrame !== collectionId && event._sortFrame !== registryKey) return event;
        return threads.annotate(event, current);
    });
}

/** Later explicit disclosures of the same single thread through its first recorded resolution. */
export function threadDisclosures(collectionId, threadText, fromPosition, current) {
    return _indexByCollection.get(collectionId)?.threads?.disclosures(threadText, fromPosition, current) ?? [];
}

/** State evidence is local to the same collection as the indexed events. */
export function withStateHints(events, collectionId, registryKey, current) {
    return _indexByCollection.get(collectionId)?.states.annotate(events, collectionId, registryKey, current) ?? events;
}

/**
 * Every place the collection's indexed events name, once each, case ignored.
 * @param {string} collectionId
 * @returns {string[]} Empty when the collection is not indexed
 */
export function knownLocationNames(collectionId) {
    const source = _indexByCollection.get(collectionId)?.places;
    if (!source) return [];
    const cached = _placesByMap.get(source);
    if (cached) return cached.slice();
    const byLowerCase = new Map();
    for (const { locations } of source.values()) {
        for (const place of locations) if (!byLowerCase.has(place.toLowerCase())) byLowerCase.set(place.toLowerCase(), place);
    }
    const known = [...byLowerCase.values()];
    _placesByMap.set(source, known);
    return known.slice();
}

/**
 * The places of the newest event on the current branch that names any.
 * @param {string} collectionId
 * @param {(window: object) => boolean} current
 * @returns {string[]}
 */
export function latestLocations(collectionId, current) {
    const places = _indexByCollection.get(collectionId)?.places;
    if (!places) return [];
    return newestEvidence(places, current).flatMap(record => record.locations);
}

/**
 * The collection's threads opened with no recorded closure, in their own words.
 * @param {string} collectionId
 * @param {(window: object) => boolean} current
 * @returns {string[]}
 */
export function openThreadLabels(collectionId, current) {
    return _indexByCollection.get(collectionId)?.threads.openLabels(current) ?? [];
}

/** Only for verified memories from the active collection. */
export function indexedSocialCue(event, collectionId, current) {
    return socialCue(event, _indexByCollection.get(collectionId)?.emotions, current);
}

/**
 * Who a later scene tells a private event's secret, for one of a single open thread. Only for a verified memory from the
 * active collection, as stored: thread annotations remove the labels of resolved threads.
 * @param {object} event
 * @param {string} collectionId
 * @param {(window: object) => boolean} current
 * @param {Record<string, string[]>} [merges] - StoryArc's entity merges: { kept name: [other names] }
 * @returns {Array<{name: string, position: number}>} Each person once, by the kept name
 */
export function informedLater(event, collectionId, current, merges = {}) {
    if (!event.informed_characters?.length || event.open_threads?.length !== 1 || event.resolved_threads?.length) return [];
    const keptByKey = new Map(Object.entries(merges).flatMap(([kept, others]) => others.map(other => [threadKey(other), kept])));
    const keptOf = name => keptByKey.get(threadKey(name)) ?? name;
    const known = new Set(event.informed_characters.map(name => threadKey(keptOf(name))));
    const later = [];
    for (const { name, position, isSure } of threadDisclosures(collectionId, event.open_threads[0], event.source_window_end, current)) {
        const key = threadKey(keptOf(name));
        if (!isSure || known.has(key)) continue;
        known.add(key);
        later.push({ name: keptOf(name), position });
    }
    return later;
}

export function evolutionFor(collectionId) {
    return _indexByCollection.get(collectionId)?.evolution;
}
