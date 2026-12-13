import { formatEventsForInjectionDetailed, formatStoryArcForInjection } from './eventbase-injection.js';
import { changedSinceLabels } from './eventbase-subject-keys-core.js';
import { knownCharacterNames, newestPositionOf, threadDisclosures, withThreadStatus } from './eventbase-subject-index.js';
import { notPresentLabels } from './eventbase-presence-core.js';

/**
 * Make the same memory block for previews, replies and offline replay. The search
 * cache holds unannotated events so each swipe can use its own scene and index.
 * @param {object} params
 * @returns {{text: string, includedCount: number, requestedCount: number}}
 */
export function formatRetrievedMemories({ events, storyArcShape, storyArcEntityNames, ownCollection, settings, scene }) {
    const ownFrames = ownCollection ? [ownCollection.registryKey, ownCollection.collectionId] : [];
    const changedSince = settings.eventbase_version_labels === false ? undefined : changedSinceLabels(
        events,
        key => (ownCollection ? newestPositionOf(ownCollection.collectionId, key) : null),
        ownFrames,
    );
    const notPresent = scene && ownCollection && settings.eventbase_presence_hints !== false ? notPresentLabels({
        ...scene,
        blockEvents: events,
        ownFrames,
        disclosures: (text, from) => threadDisclosures(ownCollection.collectionId, text, from),
        knownNames: knownCharacterNames(ownCollection.collectionId),
    }) : undefined;
    const block = ownCollection ? withThreadStatus(events, ownCollection.collectionId, ownCollection.registryKey) : events;
    return storyArcShape
        ? formatStoryArcForInjection(block, storyArcShape, storyArcEntityNames, { changedSince, notPresent })
        : formatEventsForInjectionDetailed(block, settings, { changedSince, notPresent });
}
