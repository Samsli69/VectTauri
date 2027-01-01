/**
 * ============================================================================
 * EVENTBASE EVENT EDITS
 * ============================================================================
 * The one route for writing an edit of a collection's stored events, which the
 * Database Browser's Chunk Visualizer and the public API call: an event's new
 * text, embedded and stored under the ID EventBase gives the event; an event's
 * changed fields, named by its event ID, its text built again from them; and
 * events deleted, the windows they were read from kept read and their IDs told
 * to EventBase's listener. A field its text does not hold, such as importance,
 * is written alone (writeStoredFields), with no embedding.
 *
 * A new text writes the whole point again, payload and all, so it is built from
 * the point as stored at that moment, never from the copy the caller read, and
 * it takes its turn with the collection's field writes (eventbase-write-turns.js):
 * a StoryArc link or a field written after the caller's read stays on the event.
 * ============================================================================
 */

import { deleteVectorItems, describeEmbeddingFailure, getChunk, insertVectorItems, textWithoutKeywordSuffix } from '../vector-backend/index.js';
import { getStringHash } from '../../sillytavern/identifiers.js';
import { log } from '../../sillytavern/log.js';
import { invalidateCoreFactsCache } from '../../shared/core-facts-cache.js';
import { buildRegistryKey } from '../../shared/collection-ids.js';
import { announceEventCorrected, announceEventsRemoved } from './eventbase-announcements.js';
import { addIndexedEvents, forgetIndexedEvents, refreshUpdateLinks } from './eventbase-subject-index.js';
import { buildEmbedText, parseEmbedText } from './eventbase-schema.js';
import { eventPointHash, keepWindowsOfRemovedEvents, readStoredEvents } from './eventbase-store.js';
import { inTextEditTurn, writeStoredFields } from './eventbase-write-turns.js';
import { getCachedStoryEvents, invalidateStoryEventsCache } from './story-arc-events-cache.js';
import { linksMovedToReplacements, updatesMovedToReplacements } from './eventbase-window-replacement-core.js';
import { setEventsPinned } from '../collections/index.js';

/** The fields of an edit that only an event's payload holds: every other one is in its text too (buildEmbedText). */
const PAYLOAD_ONLY_FIELDS = new Set(['importance']);

/**
 * The ID a point with this text is stored under: an EventBase event keeps the one EventBase gives it from its event
 * ID, so its new text replaces it in place and a later read of its window replaces it again, never adding a second
 * copy; a point without an event ID, such as an older collection's chunk, takes its ID from its text.
 * @param {object} payload
 * @param {string} text
 * @returns {number}
 */
function storedHashFor(payload, text) {
    const eventId = payload.event_id;
    return typeof eventId === 'string' && eventId !== '' ? eventPointHash(eventId) : getStringHash(text);
}

/**
 * Write a stored point's new text, embedded, in the collection's text edit turn: its payload as stored now with the
 * fields changed beside the text, under the ID storedHashFor gives; then a copy under another ID goes. The new text
 * goes in first, so a failed embedding leaves the stored point as it was, and a later failure leaves both, never
 * neither.
 *
 * @param {string} collectionId
 * @param {{hash: number|string, index?: number}} point - The point's hash, and its place in the collection when the
 *   caller read it
 * @param {(stored: {text?: string, metadata: object}) => ({text: string, payload: object}|null)} editOf - The new text
 *   and the payload fields changed with it, from the point as stored now; null writes nothing
 * @param {object} settings - VectFox settings
 * @returns {Promise<{hash: number, metadata: object}|null>} The ID it is stored under now, and the payload stored with
 *   it; null when no point of that hash is stored, or editOf wrote nothing
 * @throws {Error} When its new text cannot be embedded, the error carrying `embeddingFailure` (describeEmbeddingFailure's
 *   reading of it); or when its old copy cannot be deleted, the error carrying `saved`, what was written
 */
function writeStoredText(collectionId, point, editOf, settings) {
    return inTextEditTurn(collectionId, async () => {
        const stored = await getChunk(collectionId, point.hash, settings);
        const edit = stored ? editOf(stored) : null;
        if (!edit) return null;
        const metadata = { ...stored.metadata, ...edit.payload };
        for (const field of ['hash', 'text']) delete metadata[field];
        // What was read from the event before now read other words (the living lorebook).
        if (metadata.event_id) metadata.edited_at = Date.now();
        const hash = storedHashFor(metadata, edit.text);
        // A fork/import copy in a shared collection is stored under a UUID point ID
        // (tenantPointId(cible, hash), copiedPointId) while a live write goes under its
        // numeric hash. When this edit keeps the point's hash, its insert carries the
        // stored point's own ID (getChunk returns it): the upsert replaces that very
        // point, so no numeric twin is added beside the UUID original. When the hash
        // changes the insert takes the new hash as its ID as before, and the old copy
        // is deleted by its old payload hash below. A backend that exposes no point
        // ID keeps the previous behaviour (its points live under their hash).
        const predecessorId = stored.id;
        const replacesPredecessor = predecessorId !== undefined && predecessorId !== null
            && String(hash) === String(point.hash);
        const item = { hash, text: edit.text, index: point.index, metadata };
        if (replacesPredecessor) item.id = predecessorId;
        try {
            await insertVectorItems(collectionId, [item], settings);
        } catch (error) {
            throw Object.assign(new Error(error?.message ?? String(error), { cause: error }), { embeddingFailure: describeEmbeddingFailure(error) });
        }
        const saved = { hash, metadata };
        if (!replacesPredecessor && String(hash) !== String(point.hash)) {
            try {
                await deleteVectorItems(collectionId, [point.hash], settings);
            } catch (error) {
                throw Object.assign(new Error(`the new text is saved, but the old copy is still in the collection: ${error.message}`, { cause: error }), { saved });
            }
        }
        return saved;
    });
}

/**
 * Set fields of a stored point alone, with no embedding, as the Chunk Visualizer's Save does when the text is
 * unchanged: writeStoredFields, and then StoryArc and Core Facts read the collection again.
 *
 * @param {string} collectionId
 * @param {number|string} hash - The point's hash
 * @param {object} fields - The payload fields to set, by their stored names
 * @param {object} settings - VectFox settings
 * @returns {Promise<void>}
 * @throws {Error} When the write does not get through
 */
export async function writeEditedFields(collectionId, hash, fields, settings) {
    await writeStoredFields(collectionId, hash, fields, settings);
    invalidateCoreFactsCache(collectionId);
    invalidateStoryEventsCache(collectionId);
}

/**
 * Write a stored event's new text, embedded, from the event as stored now with the fields changed beside the text
 * (writeStoredText), as the Chunk Visualizer's Save does.
 *
 * @param {string} collectionId
 * @param {{hash: number|string, index: number}} event - The event as the caller read it: its point's hash, and its
 *   place in the collection
 * @param {{text: string, payload: object}} changes - text: the new text; payload: the fields changed with it
 * @param {object} settings - VectFox settings
 * @returns {Promise<{hash: number, metadata: object}>} The ID it is stored under now, and the payload stored with it
 * @throws {Error} When it cannot be read as stored now, and then nothing is written; or as writeStoredText throws
 */
export async function writeEventText(collectionId, event, { text, payload }, settings) {
    const saved = await writeStoredText(collectionId, event, stored => {
        if (!stored.metadata?.event_id) return { text, payload };
        const before = parseEmbedText(textWithoutKeywordSuffix(stored.text ?? stored.metadata.text));
        const after = parseEmbedText(textWithoutKeywordSuffix(text));
        // Change only lines that were actually edited. The metadata may contain
        // richer labels than older comma-separated text can reconstruct.
        const changes = { ...payload };
        // A manual rewrite is no longer evidence that an outcome was directly shown.
        if (stored.metadata.state_basis) changes.state_basis = 'edited';
        for (const field of ['open_threads', 'resolved_threads', 'characters', 'informed_characters']) {
            if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) changes[field] = after[field] ?? [];
        }
        if (changes.characters || changes.informed_characters) {
            const cast = changes.characters ?? stored.metadata.characters ?? before.characters ?? [];
            const audience = changes.informed_characters ?? stored.metadata.informed_characters ?? before.informed_characters ?? [];
            const names = new Set(cast.map(name => String(name).trim().toLowerCase()));
            if (audience.some(name => !names.has(String(name).trim().toLowerCase()))) {
                throw new Error('Each name on the INFORMED line must also be on the CHARS line.');
            }
        }
        return { text, payload: changes };
    }, settings);
    if (!saved) throw new Error('it could not be read from the collection as stored now (another edit or a delete may have replaced it), so nothing was written');
    invalidateCoreFactsCache(collectionId);
    invalidateStoryEventsCache(collectionId);
    if (saved.metadata.event_id) {
        forgetIndexedEvents(collectionId, [saved.metadata.event_id]);
        // Its payload holds no text, and the index keeps a replacement's words to recall it.
        addIndexedEvents(collectionId, [{ ...saved.metadata, text: textWithoutKeywordSuffix(text) }]);
        announceEventCorrected(collectionId);
    }
    return saved;
}

/**
 * An event's fields as a stored point holds them: its payload, the fields an older event's payload lacks read back
 * from its text, and its summary, which only its text holds (insertEvents leaves it out of the payload), as the
 * EventBase feed reads them.
 * @param {{text?: string, metadata: object}} stored
 * @returns {object}
 */
function storedEventOf(stored) {
    const fromText = parseEmbedText(textWithoutKeywordSuffix(stored.text ?? stored.metadata.text));
    return { ...fromText, ...stored.metadata, summary: fromText.summary ?? '' };
}

/**
 * Read a stored event by its event ID, from the point EventBase stores it under (eventPointHash).
 * @param {string} collectionId
 * @param {string} eventId
 * @param {object} settings - VectFox settings
 * @returns {Promise<{hash: number, text?: string, metadata: object}|null>} null when that point holds no event of
 *   this ID
 */
async function readEventPoint(collectionId, eventId, settings) {
    const hash = eventPointHash(eventId);
    const stored = await getChunk(collectionId, hash, settings);
    return stored?.metadata?.event_id === eventId ? { ...stored, hash } : null;
}

/**
 * Read stored events by their event IDs, for a caller that names events it has not listed, as the public API's
 * deleteEvents does.
 * @param {string} collectionId
 * @param {string[]} eventIds
 * @param {object} settings - VectFox settings
 * @returns {Promise<Array<{hash: number, summary: string, metadata: object}|null>>} One for each ID, in their order,
 *   null for an ID no stored event holds
 * @throws {Error} When the collection cannot be read
 */
export function readEventsById(collectionId, eventIds, settings) {
    return Promise.all(eventIds.map(async (eventId) => {
        const point = await readEventPoint(collectionId, eventId, settings);
        return point ? { hash: point.hash, summary: storedEventOf(point).summary, metadata: point.metadata } : null;
    }));
}

/**
 * Write changed fields of a stored event, named by its event ID. A field its text holds builds that text again
 * (buildEmbedText) from the event as stored now with the changes, and embeds it in place under the event's own ID
 * (writeStoredText); importance alone sets that payload field, with no embedding (writeStoredFields).
 *
 * @param {string} collectionId
 * @param {string} eventId
 * @param {object} fields - The changed fields by their stored names: any of summary, cause, result, characters,
 *   locations, importance, DateTime, scene_time, open_threads, resolved_threads and informed_characters
 * @param {object} settings - VectFox settings
 * @param {(stored: object) => boolean} [acceptTextEdit] - Optional check inside a text edit, before embedding
 * @returns {Promise<boolean>} false when the event is missing or the text edit check fails
 * @throws {Error} When the write does not get through, as writeStoredText and writeStoredFields throw
 */
export async function writeEventFields(collectionId, eventId, fields, settings, acceptTextEdit) {
    if (Object.keys(fields).every(field => PAYLOAD_ONLY_FIELDS.has(field))) {
        const point = await readEventPoint(collectionId, eventId, settings);
        if (!point) return false;
        await writeStoredFields(collectionId, point.hash, fields, settings);
        invalidateCoreFactsCache(collectionId);
        invalidateStoryEventsCache(collectionId);
        return true;
    }
    const { summary: _summaryInText, ...payload } = fields;
    let editedEvent = null;
    const saved = await writeStoredText(collectionId, { hash: eventPointHash(eventId) }, (stored) => {
        if (stored.metadata?.event_id !== eventId) return null;
        const current = storedEventOf(stored);
        if (acceptTextEdit && !acceptTextEdit(current)) return null;
        if (current.state_basis || fields.informed_characters) payload.state_basis = 'edited';
        const audience = fields.informed_characters ?? current.informed_characters;
        if (Array.isArray(audience) && (fields.characters || fields.informed_characters)) {
            const names = new Set(audience.map(name => name.toLowerCase()));
            payload.informed_characters = (fields.characters ?? current.characters ?? []).filter(name => names.has(name.toLowerCase()));
        }
        const text = buildEmbedText({ ...current, ...fields, ...payload });
        editedEvent = { ...stored.metadata, ...payload, text };
        return { text, payload };
    }, settings);
    if (saved !== null) {
        invalidateCoreFactsCache(collectionId);
        invalidateStoryEventsCache(collectionId);
        // A changed cast moves the event to another subject.
        forgetIndexedEvents(collectionId, [eventId]);
        addIndexedEvents(collectionId, [editedEvent]);
        announceEventCorrected(collectionId);
    }
    return saved !== null;
}

/**
 * The events of a collection StoryArc already listed and cached on this page, or null when it has not been read. The
 * source the cache is keyed by is storyEventsSourceOf in story-arc-retrieval.js: a listing read from another backend
 * or Qdrant server is not served, and the collection is read here instead.
 *
 * @param {string} collectionId
 * @param {object} settings - VectFox settings
 * @returns {object[]|null}
 */
function cachedStoryEventsOf(collectionId, settings) {
    const qdrantPlace = settings?.qdrant_use_cloud ? settings?.qdrant_url : `${settings?.qdrant_host ?? ''}:${settings?.qdrant_port ?? ''}`;
    const source = [settings?.vector_backend, qdrantPlace].map(part => String(part ?? '')).join('|');
    return getCachedStoryEvents(collectionId, { source });
}

/**
 * After events are deleted, drops what other events still held to them: their Core Facts pins (by hash, under the
 * collection's registry key) and the StoryArc `story_links` and memory-aware `updates` links that pointed at their
 * event IDs — the same cleanup the end-of-chat purge and window replacement make. The collection is read for the
 * links only when an event ID went: from StoryArc's listing when this page already read it, else one whole read; no
 * event is written when none held a link to them. Never throws: the deletion has happened, so a cleanup that cannot
 * read or write is logged and the removal stays told.
 *
 * @param {string} collectionId
 * @param {Array<{hash: number|string}>} points - The deleted points, as deleteEventPoints takes them
 * @param {string[]} eventIds - The event IDs among them
 * @param {object} settings - VectFox settings
 */
async function dropReferencesToRemovedEvents(collectionId, points, eventIds, settings) {
    try {
        setEventsPinned(buildRegistryKey(collectionId, settings), points.map(point => point.hash).filter(hash => hash !== undefined && hash !== null), false);
    } catch (error) {
        log.warn(`[EventBase] Could not unpin the removed event(s) of ${collectionId}:`, error);
    }
    if (eventIds.length === 0) return;

    let storedEvents;
    try {
        storedEvents = cachedStoryEventsOf(collectionId, settings) ?? await readStoredEvents(collectionId, settings);
    } catch (error) {
        log.warn(`[EventBase] Could not read ${collectionId} to drop the links to the events just deleted, so walks skip them:`, error);
        return;
    }
    const removedIds = new Set(eventIds);
    const removedById = new Map(eventIds.map(eventId => [eventId, null]));
    const keptEvents = storedEvents.filter(event => !removedIds.has(event.event_id));
    const writesByEvent = new Map();
    for (const { event, links } of linksMovedToReplacements(keptEvents, removedById)) {
        writesByEvent.set(event.event_id, { event, fields: { story_links: links } });
    }
    for (const { event, updates } of updatesMovedToReplacements(keptEvents, removedById)) {
        const write = writesByEvent.get(event.event_id) ?? { event, fields: {} };
        write.fields.updates = updates;
        writesByEvent.set(event.event_id, write);
    }
    const writes = [...writesByEvent.values()];
    let droppedCount = 0;
    let isLinkDropped = false;
    for (const { event, fields } of writes) {
        try {
            await writeStoredFields(collectionId, event._hash, fields, settings);
            droppedCount++;
            if ('story_links' in fields) isLinkDropped = true;
            if ('updates' in fields) refreshUpdateLinks(collectionId, [{ ...event, ...fields }]);
        } catch (error) {
            log.warn(`[EventBase] Could not drop the links of the event at message ${event.source_window_start} to an event just deleted:`, error);
        }
    }
    if (droppedCount > 0) {
        if (isLinkDropped) invalidateStoryEventsCache(collectionId);
        log.lifecycle(`[EventBase] Dropped the links to the deleted event(s) on ${droppedCount} of ${writes.length} event(s) of ${collectionId}`);
    }
}

/**
 * Delete stored events, and any other points listed with them. The windows the events among them were read from stay
 * read, on the collection's record, so the next Catch up does not write their events again, and their IDs go to
 * EventBase's listener once they are gone. Their Core Facts pins go, and the StoryArc links and `updates` links other
 * events held to them are dropped, as for events removed by a purge or a window replacement. The delete is made
 * first: when it fails, nothing is unpinned or rewritten. Keeping the windows waits for the check that left no event,
 * which marks the collection as emptied by the user so the next Catch up keeps its record (A4).
 *
 * @param {string} collectionId
 * @param {Array<{hash: number|string, metadata?: object}>} points - Each point's hash, and its payload as read
 * @param {object} settings - VectFox settings
 * @returns {Promise<void>}
 * @throws {Error} When the delete does not get through, and then nothing else changes
 */
export async function deleteEventPoints(collectionId, points, settings) {
    await deleteVectorItems(collectionId, points.map(point => point.hash), settings);
    await keepWindowsOfRemovedEvents(collectionId, points.map(point => point.metadata ?? {}), settings);
    const eventIds = points.map(point => point.metadata?.event_id).filter(eventId => typeof eventId === 'string' && eventId !== '');
    announceEventsRemoved(collectionId, eventIds);
    await dropReferencesToRemovedEvents(collectionId, points, eventIds, settings);
    invalidateCoreFactsCache(collectionId);
    invalidateStoryEventsCache(collectionId);
}
