/**
 * ============================================================================
 * EVENTBASE UPDATES CORE
 * ============================================================================
 * The read side of the `updates` link (schema 1.7): an event may name the earlier event it changes. At recall, a
 * retrieved event that a later event superseded must not stand alone: the newer event is pulled into the block (plain
 * block) or its summary is shown in the mark (StoryArc), and both ends of the chain carry a mark.
 *
 * The projection lives beside the subject index (eventbase-subject-index.js): every event's position and summary,
 * plus the full event only for the events that carry `updates` (the only ones that can ever be pulled). A pure
 * resolver, `resolveUpdateLinks`, walks the chains without I/O so the rules (newest replacement, cycles, several
 * updaters, caps, missing targets, summary fallback, branch filter) are tested without a backend.
 * ============================================================================
 */

import { eventSummaryFromText, unprovenNoteOf } from '../../shared/eventbase-injection-core.js';
import { sourceWindow } from './eventbase-message-hash.js';

/** Most events a chain may hold, the retrieved event included. */
export const UPDATE_CHAIN_LIMIT = 6;
/** Most events one block may pull in as replacements, across every chain. */
export const UPDATE_ADD_LIMIT = 8;
/** Safety bound on the forward walk (branching graphs, bad links). */
const UPDATE_WALK_LIMIT = 64;
/** The storage backends a registry key may start with (shared/collection-ids.js, without its host imports). */
const BACKEND_PREFIXES = new Set(['standard', 'vectra', 'qdrant']);

/**
 * The bare collection id of an event's `_sortFrame`: own events carry a registry key, StoryArc events a bare id.
 * Kept here so the memory block does not import the host-coupled collection registry just to parse a frame.
 * @param {unknown} frame
 * @returns {string|null}
 */
export function collectionIdOfFrame(frame) {
    if (typeof frame !== 'string' || !frame) return null;
    const parts = frame.split(':');
    return parts.length >= 2 && BACKEND_PREFIXES.has(parts[0]) ? parts.slice(1).join(':') : frame;
}

/**
 * The summary a link's target is shown by: its own summary, or the first line of its embed text.
 * @param {object} event
 * @returns {string}
 */
export function updateSummaryOf(event) {
    const summary = typeof event?.summary === 'string' ? event.summary.trim() : '';
    if (summary) return summary;
    return eventSummaryFromText(event?.text ?? event?.metadata?.text ?? '').trim();
}

/** The source position of an event, or null when it has none. */
function positionOf(event) {
    const position = event?.source_window_end;
    return Number.isSafeInteger(position) && position >= 0 ? position : null;
}

/** The event id a stored `updates` link names, ignoring an empty value or a self-link. */
function targetIdOf(event, id) {
    const raw = event?.updates;
    if (typeof raw !== 'string') return null;
    const target = raw.trim();
    return target && target !== id ? target : null;
}

/** Whether an event is a belief or a report: neither changes a fact of the story. */
const isUnproven = event => Boolean(unprovenNoteOf(event));

/**
 * The update projection of one collection's indexed events. Filled by the subject index from the whole-collection
 * listing and kept current by inserts, removals and edits; only the update projection is refreshed when a stored
 * link is rewritten alone.
 */
export class UpdateIndex {
    /** @type {Map<string, {position: number|null, summary: string, window: object, isUnproven: boolean}>} */
    records = new Map();
    /** @type {Map<string, object>} Full events of the events that carry `updates`. */
    full = new Map();
    /** @type {Map<string, string>} Updater event id -> target event id. */
    targetOf = new Map();
    /** @type {Map<string, Set<string>>} Target event id -> updater event ids. */
    updatersOf = new Map();

    /**
     * Add or replace one event's record. A rewrite that carries only some fields keeps the summary and text of the
     * version already indexed, so a field write (window replacement, compaction, deleted-tail purge) never empties it.
     * @param {object} event
     */
    add(event) {
        if (!event?.event_id) return;
        const id = String(event.event_id);
        const previousRecord = this.records.get(id) ?? null;
        const previousFull = this.full.get(id) ?? null;
        this.forget(id);
        const summary = updateSummaryOf(event) || previousRecord?.summary || '';
        const position = positionOf(event);
        this.records.set(id, {
            position: position ?? previousRecord?.position ?? null,
            summary,
            window: sourceWindow(event),
            isUnproven: 'state_basis' in event ? isUnproven(event) : previousRecord?.isUnproven ?? false,
        });
        const target = targetIdOf(event, id);
        if (!target) return;
        // Keep the full event, carrying over the text of a previous version when the write did not include it.
        const full = {
            ...(previousFull ?? {}),
            ...event,
            ...(event.text == null && previousFull?.text != null ? { text: previousFull.text } : {}),
            ...(event.summary == null && previousFull?.summary != null ? { summary: previousFull.summary } : {}),
            ...(summary ? { summary } : {}),
        };
        this.full.set(id, full);
        this.targetOf.set(id, target);
        let updaters = this.updatersOf.get(target);
        if (!updaters) {
            updaters = new Set();
            this.updatersOf.set(target, updaters);
        }
        updaters.add(id);
    }

    /**
     * Forget one event. Its role as an updater is removed; its role as a target keeps its updaters, since an edit
     * forgets then re-adds the target and the links that point at it are still valid.
     * @param {string} id
     */
    forget(id) {
        const key = String(id);
        const target = this.targetOf.get(key);
        if (target !== undefined) {
            const updaters = this.updatersOf.get(target);
            updaters?.delete(key);
            if (updaters && !updaters.size) this.updatersOf.delete(target);
            this.targetOf.delete(key);
        }
        this.full.delete(key);
        this.records.delete(key);
    }

    /** @param {string} id @returns {{position: number|null, summary: string, window: object}|null} */
    recordOf(id) {
        return this.records.get(String(id)) ?? null;
    }

    /** @param {string} targetId @returns {string[]} */
    updaterIdsOf(targetId) {
        return [...(this.updatersOf.get(String(targetId)) ?? [])];
    }

    /** @param {string} id @returns {object|null} */
    fullEventOf(id) {
        return this.full.get(String(id)) ?? null;
    }
}

/**
 * Follow the events that update an event, from the retrieved one forward. Every branch is walked: `all` holds every
 * reachable updater, newest first, at most `maxChain - 1` of them. The newest one is what `superseded_by` names; the
 * other branches are shown as earlier updates. A belief or a report supersedes nothing, and is walked past.
 *
 * @param {string} startId
 * @param {object} options
 * @param {UpdateIndex} options.lookup
 * @param {(record: object, id: string) => boolean} options.isCurrent - Branch check for one updater
 * @param {number} options.maxChain
 * @returns {{all: string[], newestId: string|null, truncated: boolean}}
 */
function forwardChain(startId, { lookup, isCurrent, maxChain }) {
    const nodes = new Map();
    const seen = new Set([startId]);
    const queue = [startId];
    let truncated = false;
    while (queue.length) {
        const currentId = queue.shift();
        for (const updaterId of lookup.updaterIdsOf(currentId)) {
            if (seen.has(updaterId)) continue;
            if (seen.size >= UPDATE_WALK_LIMIT) {
                truncated = true;
                break;
            }
            const record = lookup.recordOf(updaterId);
            if (!record || record.position == null || !isCurrent(record, updaterId)) continue;
            seen.add(updaterId);
            if (!record.isUnproven) nodes.set(updaterId, record);
            queue.push(updaterId);
        }
        if (seen.size >= UPDATE_WALK_LIMIT) {
            truncated = true;
            break;
        }
    }
    if (!nodes.size) return { all: [], newestId: null, truncated };
    const sorted = [...nodes.entries()]
        .sort((left, right) => right[1].position - left[1].position || left[0].localeCompare(right[0]))
        .map(([id]) => id);
    const newestId = sorted[0];
    const limit = Math.max(0, maxChain - 1);
    if (limit === 0) return { all: [], newestId: null, truncated: true };
    const all = sorted.slice(0, limit);
    if (sorted.length > limit) truncated = true;
    return { all, newestId, truncated };
}

/**
 * Resolve the `updates` links of the selected events.
 *
 * Original selected events keep their object identity (the search cache and the trace compare them by identity);
 * a pulled replacement is a fresh copy. Marks and chain requirements are keyed by the event object (event ids may
 * repeat across frames) and are not attached to the originals, so a swipe cache is never mutated.
 *
 * @param {object[]} events - Selected events, best first.
 * @param {object} options
 * @param {(event: object) => string|null} [options.collectionIdOf] - The collection an event belongs to
 * @param {(collectionId: string) => UpdateIndex|null} [options.lookupFor] - The update projection of a collection
 * @param {(target: {window: object, collectionId: string, eventId: string}) => boolean} [options.currentFor] - Branch
 *   check for an event of that collection
 * @param {(collectionId: string, eventId: string) => boolean} [options.isSentElsewhere] - Whether another block of the
 *   reply already holds an event: it is then named in the mark, with its summary, and not pulled
 * @param {boolean} [options.addReplacements] - Pull missing chain events into the block (plain block); false keeps
 *   the selected events and only marks them (StoryArc)
 * @param {number} [options.maxChain]
 * @param {number} [options.maxAdded]
 * @returns {{events: object[], addedIds: string[], marks: Map<object, {supersededBy?: object, updates?: object}>,
 *   required: Map<object, object[]>, truncated: boolean}}
 */
export function resolveUpdateLinks(events, {
    collectionIdOf = () => null,
    lookupFor = () => null,
    currentFor = () => true,
    isSentElsewhere = () => false,
    addReplacements = true,
    maxChain = UPDATE_CHAIN_LIMIT,
    maxAdded = UPDATE_ADD_LIMIT,
} = {}) {
    const list = Array.isArray(events) ? events : [];
    if (!list.length) return { events: list, addedIds: [], marks: new Map(), required: new Map(), truncated: false };

    /** @type {Map<string, object[]>} Selected events by event id; ids may repeat across frames. */
    const byId = new Map();
    for (const event of list) {
        if (event?.event_id == null) continue;
        const id = String(event.event_id);
        const bucket = byId.get(id);
        if (bucket) bucket.push(event);
        else byId.set(id, [event]);
    }
    const selectedIn = (collectionId, id) => (byId.get(id) ?? []).some(event => collectionIdOf(event) === collectionId);

    /** @type {Map<object, {collectionId: string, lookup: UpdateIndex, all: string[], newestId: string|null, truncated: boolean}|null>} */
    const chainByEvent = new Map();
    let truncated = false;

    const lookupOf = event => {
        const collectionId = collectionIdOf(event);
        return collectionId ? lookupFor(collectionId) : null;
    };

    const chainOf = event => {
        const id = event?.event_id != null ? String(event.event_id) : '';
        if (!id) return null;
        if (chainByEvent.has(event)) return chainByEvent.get(event);
        const collectionId = collectionIdOf(event);
        const lookup = lookupOf(event);
        if (!lookup) {
            chainByEvent.set(event, null);
            return null;
        }
        const isCurrent = (record, updaterId) => currentFor({ window: record.window, collectionId, eventId: updaterId });
        const { all, newestId, truncated: cut } = forwardChain(id, { lookup, isCurrent, maxChain });
        const info = { collectionId, lookup, all, newestId, truncated: cut };
        if (cut) truncated = true;
        chainByEvent.set(event, info);
        return info;
    };

    for (const event of list) chainOf(event);

    // Candidate replacements: updaters on a selected event's forward chain that are not selected already.
    const candidates = new Map();
    for (const event of list) {
        const info = chainOf(event);
        if (!info) continue;
        for (const updaterId of info.all) {
            if (selectedIn(info.collectionId, updaterId) || isSentElsewhere(info.collectionId, updaterId)) continue;
            const key = `${info.collectionId}:${updaterId}`;
            if (candidates.has(key)) continue;
            const record = info.lookup.recordOf(updaterId);
            const full = info.lookup.fullEventOf(updaterId);
            if (!record || !full || record.position == null) continue;
            candidates.set(key, {
                id: updaterId,
                collectionId: info.collectionId,
                record,
                full,
                frame: event._sortFrame,
                position: record.position,
            });
        }
    }

    const added = [];
    const addedById = new Map();
    if (addReplacements && candidates.size) {
        const ordered = [...candidates.values()].sort((a, b) => b.position - a.position || a.id.localeCompare(b.id));
        for (const candidate of ordered) {
            if (added.length >= maxAdded) {
                truncated = true;
                break;
            }
            const copy = { ...candidate.full };
            if (!copy.text) copy.text = `[${copy.event_type ?? 'other'}] ${candidate.record.summary}`;
            if (!copy.summary && candidate.record.summary) copy.summary = candidate.record.summary;
            if (candidate.frame !== undefined) copy._sortFrame = candidate.frame;
            added.push(copy);
            addedById.set(`${candidate.collectionId}:${candidate.id}`, copy);
        }
    }

    // Plain block: put the chain before the event it supersedes, newest first, so a byte-budget prefix can drop the
    // old event but not the current one. An event already selected is promoted the same way. StoryArc keeps its order.
    const expanded = [];
    if (addReplacements) {
        const emitted = new Set();
        const emit = event => {
            if (!event || emitted.has(event)) return;
            emitted.add(event);
            expanded.push(event);
        };
        const chainEventsOf = info => info.all.map(updaterId => {
            const selected = (byId.get(updaterId) ?? []).find(event => collectionIdOf(event) === info.collectionId);
            return selected ?? addedById.get(`${info.collectionId}:${updaterId}`) ?? null;
        }).filter(Boolean);
        for (const event of list) {
            if (emitted.has(event)) continue;
            const info = chainOf(event);
            if (info) {
                const chain = chainEventsOf(info);
                for (const chainEvent of chain) emit(chainEvent);
            }
            emit(event);
        }
        for (const event of added) emit(event);
        for (const event of list) emit(event);
    } else {
        expanded.push(...list);
    }

    // Marks, on every expanded event (including pulled ones). The summary is always kept here; the caller decides
    // whether to show it (only when the referenced event is not in the final block).
    const marks = new Map();
    const required = new Map();
    for (const event of expanded) {
        const id = String(event.event_id);
        const info = chainOf(event);
        if (!info) continue;
        const mark = {};
        if (info.newestId) {
            const newestId = info.newestId;
            const newest = info.lookup.recordOf(newestId);
            if (newest && newest.position != null) {
                mark.supersededBy = { eventId: newestId, position: newest.position, summary: newest.summary ?? '' };
            }
        }
        const targetId = targetIdOf(event, id);
        const target = targetId && !isUnproven(event) ? info.lookup.recordOf(targetId) : null;
        if (target && target.position != null
            && currentFor({ window: target.window, collectionId: info.collectionId, eventId: targetId })) {
            mark.updates = { eventId: targetId, position: target.position, summary: target.summary ?? '' };
        }
        if (mark.supersededBy || mark.updates) marks.set(event, mark);
        if (addReplacements && info.all.length) {
            const chain = info.all.map(updaterId => {
                const selected = (byId.get(updaterId) ?? []).find(candidate => collectionIdOf(candidate) === info.collectionId);
                return selected ?? addedById.get(`${info.collectionId}:${updaterId}`) ?? null;
            }).filter(Boolean);
            if (chain.length) required.set(event, chain);
        }
    }

    return { events: expanded, addedIds: added.map(event => String(event.event_id)), marks, required, truncated };
}
