/**
 * Session-scoped memory cache for StoryArc's listed events per collectionId.
 * Imports only pure core-facts-cache helpers so store, event-edits, and
 * story-arc-links can invalidate it without pulling story-arc-retrieval's heavy dependencies.
 */

import { filterMatchingCacheKeys } from '../../shared/core-facts-cache.js';
import { forgetReusableSearch } from '../../shared/eventbase-search-reuse.js';

/** How long a listing is served. Bounds what a write this session did not make (another device, a restore) can hide. */
export const STORY_EVENTS_CACHE_TTL_MS = 5 * 60 * 1000;

/** @type {Map<string, { events: object[], source: string, ts: number }>} */
const _cache = new Map();
/** @type {Map<string, Promise<object[]|null>>} */
const _inFlight = new Map();
/** @type {Map<string, number>} */
const _generations = new Map();
/** Bumped when everything is invalidated, so a collection never seen changes generation too. */
let _epoch = 0;

/**
 * @param {string} collectionId
 * @param {{source?: string, now?: number}} [read] - source: where the collection is read from (backend and server), as
 *   the entry was stored; a listing read elsewhere is not served
 * @returns {object[]|null}
 */
export function getCachedStoryEvents(collectionId, { source = '', now = Date.now() } = {}) {
    const hit = _cache.get(collectionId);
    if (!hit || hit.source !== source || now - hit.ts > STORY_EVENTS_CACHE_TTL_MS) return null;
    return hit.events;
}

/**
 * @param {string} collectionId
 * @param {object[]} events
 * @param {{source?: string, now?: number}} [read]
 */
export function setCachedStoryEvents(collectionId, events, { source = '', now = Date.now() } = {}) {
    _cache.set(collectionId, { events, source, ts: now });
}

/** @param {string} collectionId @returns {Promise<object[]|null>|undefined} */
export function getInFlightStoryEvents(collectionId) {
    return _inFlight.get(collectionId);
}

/** @param {string} collectionId @param {Promise<object[]|null>} promise */
export function setInFlightStoryEvents(collectionId, promise) {
    _inFlight.set(collectionId, promise);
}

/** @param {string} collectionId @param {Promise<object[]|null>} promise */
export function deleteInFlightStoryEvents(collectionId, promise) {
    if (_inFlight.get(collectionId) === promise) _inFlight.delete(collectionId);
}

/** @param {string} collectionId @returns {number} */
export function getStoryEventsGeneration(collectionId) {
    return _epoch + (_generations.get(bareCollectionIdOf(collectionId)) ?? 0);
}

/** The bare collection ID a cache key names, whether given bare or as a registry key "backend:id". */
function bareCollectionIdOf(collectionId) {
    const key = String(collectionId);
    const colon = key.indexOf(':');
    return colon === -1 ? key : key.slice(colon + 1);
}

/**
 * Invalidate cached StoryArc events for one collection (matching either bare
 * collectionId or registryKey "backend:collectionId"), or all when omitted.
 * Bumps generation so in-flight loads started before invalidation do not write back.
 *
 * @param {string} [collectionId]
 */
export function invalidateStoryEventsCache(collectionId) {
    // Every write to a collection comes through here, under whichever name: a swipe searches again after it.
    forgetReusableSearch();
    const allKeys = new Set([..._cache.keys(), ..._inFlight.keys(), ..._generations.keys()]);
    if (!collectionId) {
        _epoch++;
        _cache.clear();
        _inFlight.clear();
        return;
    }
    // The collection under the names a reader may hold it by, seen or not: a read begun before any cache entry or
    // load existed must still find its generation changed.
    const target = String(collectionId);
    const bare = bareCollectionIdOf(collectionId);
    for (const key of new Set([...filterMatchingCacheKeys(allKeys, collectionId), target, bare])) {
        _cache.delete(key);
        _inFlight.delete(key);
    }
    // One generation per collection, so invalidating either form is seen by reads holding the other.
    _generations.set(bare, (_generations.get(bare) ?? 0) + 1);
}
