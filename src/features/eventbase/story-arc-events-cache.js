/**
 * Session-scoped memory cache for StoryArc's listed events per collectionId.
 * Imports only pure core-facts-cache helpers so store, event-edits, and
 * story-arc-links can invalidate it without pulling story-arc-retrieval's heavy dependencies.
 */

import { filterMatchingCacheKeys } from '../../shared/core-facts-cache.js';

/** @type {Map<string, object[]>} */
const _cache = new Map();
/** @type {Map<string, Promise<object[]|null>>} */
const _inFlight = new Map();
/** @type {Map<string, number>} */
const _generations = new Map();

/** @param {string} collectionId @returns {object[]|null} */
export function getCachedStoryEvents(collectionId) {
    return _cache.get(collectionId) ?? null;
}

/** @param {string} collectionId @param {object[]} events */
export function setCachedStoryEvents(collectionId, events) {
    _cache.set(collectionId, events);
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
    return _generations.get(collectionId) ?? 0;
}

/**
 * Invalidate cached StoryArc events for one collection (matching either bare
 * collectionId or registryKey "backend:collectionId"), or all when omitted.
 * Bumps generation so in-flight loads started before invalidation do not write back.
 *
 * @param {string} [collectionId]
 */
export function invalidateStoryEventsCache(collectionId) {
    const allKeys = new Set([..._cache.keys(), ..._inFlight.keys(), ..._generations.keys()]);
    if (!collectionId) {
        for (const key of allKeys) {
            _generations.set(key, (_generations.get(key) ?? 0) + 1);
        }
        _cache.clear();
        _inFlight.clear();
        return;
    }
    for (const key of filterMatchingCacheKeys(allKeys, collectionId)) {
        _cache.delete(key);
        _inFlight.delete(key);
        _generations.set(key, (_generations.get(key) ?? 0) + 1);
    }
}
