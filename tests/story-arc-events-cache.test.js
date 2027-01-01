/**
 * StoryArc's cache of a collection's listed events (src/features/eventbase/story-arc-events-cache.js): what it serves,
 * for how long, and what an invalidation does to a read under way.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
    STORY_EVENTS_CACHE_TTL_MS,
    getCachedStoryEvents,
    getStoryEventsGeneration,
    invalidateStoryEventsCache,
    setCachedStoryEvents,
} from '../src/features/eventbase/story-arc-events-cache.js';

const EVENTS = [{ event_id: 'eb_1' }];

describe('the StoryArc events cache', () => {
    beforeEach(() => invalidateStoryEventsCache());

    it('serves what it was given for the collection, from the place it was read', () => {
        setCachedStoryEvents('harbor', EVENTS, { source: 'qdrant|local', now: 1000 });
        expect(getCachedStoryEvents('harbor', { source: 'qdrant|local', now: 2000 })).toBe(EVENTS);
    });

    it('serves nothing once the entry is older than its time to live', () => {
        setCachedStoryEvents('harbor', EVENTS, { source: 'qdrant|local', now: 1000 });
        expect(getCachedStoryEvents('harbor', { source: 'qdrant|local', now: 1000 + STORY_EVENTS_CACHE_TTL_MS + 1 })).toBeNull();
    });

    it('serves nothing read from another backend or server', () => {
        setCachedStoryEvents('harbor', EVENTS, { source: 'qdrant|local', now: 1000 });
        expect(getCachedStoryEvents('harbor', { source: 'qdrant|cloud', now: 2000 })).toBeNull();
    });

    it('marks a collection it has never seen as changed, so a read begun before the write is not kept', () => {
        const before = getStoryEventsGeneration('lighthouse');
        invalidateStoryEventsCache('lighthouse');
        expect(getStoryEventsGeneration('lighthouse')).not.toBe(before);

        const beforeByKey = getStoryEventsGeneration('pier');
        invalidateStoryEventsCache('qdrant:pier');
        expect(getStoryEventsGeneration('pier')).not.toBe(beforeByKey);

        const beforeAll = getStoryEventsGeneration('quay');
        invalidateStoryEventsCache();
        expect(getStoryEventsGeneration('quay')).not.toBe(beforeAll);
    });

    it('marks a read under the registry key as changed when a write invalidates its bare ID, seen or not', () => {
        const beforeUnseen = getStoryEventsGeneration('qdrant:jetty');
        invalidateStoryEventsCache('jetty');
        expect(getStoryEventsGeneration('qdrant:jetty')).not.toBe(beforeUnseen);

        setCachedStoryEvents('qdrant:buoy', EVENTS, { source: 'qdrant|local', now: 1000 });
        const beforeCached = getStoryEventsGeneration('qdrant:buoy');
        invalidateStoryEventsCache('buoy');
        expect(getStoryEventsGeneration('qdrant:buoy')).not.toBe(beforeCached);
        expect(getCachedStoryEvents('qdrant:buoy', { source: 'qdrant|local', now: 2000 })).toBeNull();
    });
});
