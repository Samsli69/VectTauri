/**
 * ============================================================================
 * EVENTBASE COMPACTION
 * ============================================================================
 * Compact collection, a Database Browser button: it reads an EventBase
 * collection, plans what to remove (eventbase-compaction-core.js), and removes
 * it, with no LLM call. StoryArc links move off the events it removes before
 * any event goes, so a stopped or failed move removes nothing, and pressing
 * Compact collection again finishes it. A Core Facts pin on a removed event
 * goes to the event that stays in its place, as it does when a window is
 * extracted again (movePinsOffReplacedEvents), and is dropped when nothing
 * stays; it never outlives its event as a hash nothing holds.
 * ============================================================================
 */

import { log } from '../../sillytavern/log.js';
import { buildRegistryKey } from '../../shared/collection-ids.js';
import { planCompaction } from './eventbase-compaction-core.js';
import { deleteEventPoints } from './eventbase-event-edits.js';
import { movePinsOffReplacedEvents } from './eventbase-store.js';
import { refreshUpdateLinks } from './eventbase-subject-index.js';
import { writeStoredFields } from './eventbase-write-turns.js';
import { moveStoryLinks } from './story-arc-links.js';
import { listStoryEvents } from './story-arc-retrieval.js';

/**
 * What Compact collection would change in a collection, without changing it.
 *
 * @param {string} collectionId
 * @param {object} settings
 * @returns {Promise<object>} the plan, from planCompaction
 * @throws When the collection's events cannot be read
 */
export async function planCollectionCompaction(collectionId, settings) {
    const events = await listStoryEvents(collectionId, settings);
    if (!events) throw new Error('Could not read this collection\'s events. See the console.');
    return planCompaction(events);
}

/**
 * Carry out a compaction plan: move the StoryArc links first, then move the Core Facts pins off the repeated
 * events to the events that stay, and remove the repeated events through EventBase's route for deleting its events
 * (deleteEventPoints), so their windows stay read on the collection's record and their IDs go to EventBase's
 * listener. The pins move before the events go, after the links did: a stopped or failed link move removes
 * nothing and moves no pin.
 *
 * @param {{repeats: object[], repeatWindowCount: number, linkMoves: object[], replacementById?: Map<string, string|null>}} plan - From planCollectionCompaction
 * @param {string} collectionId
 * @param {object} settings
 * @returns {Promise<{removedCount: number, linkMoves: {writtenCount: number, failedCount: number, isStopped: boolean}}>}
 *   removedCount 0 when the links did not all move, which the progress panel reports
 * @throws When the events cannot be removed, after the links moved
 */
export async function compactCollection(plan, collectionId, settings) {
    const linkMoves = plan.linkMoves.length > 0
        ? await moveStoryLinks(plan.linkMoves, collectionId, settings)
        : { writtenCount: 0, failedCount: 0, isStopped: false };
    if (linkMoves.failedCount > 0 || linkMoves.isStopped) return { removedCount: 0, linkMoves };

    // `updates` links point at event_id too: move them off a removed repeat before it goes, or clear them when
    // nothing replaced it. A failed write removes nothing, so pressing Compact collection again finishes it.
    let updateFailedCount = 0;
    for (const { event, updates } of plan.updateMoves ?? []) {
        try {
            await writeStoredFields(collectionId, event._hash, { updates }, settings);
            refreshUpdateLinks(collectionId, [{ ...event, updates }]);
        } catch (err) {
            updateFailedCount++;
            log.warn(`[EventBase] Could not move the updates link of the event at message ${event.source_window_start} off a repeated event:`, err);
        }
    }
    if (updateFailedCount > 0) return { removedCount: 0, linkMoves, updateFailedCount };

    movePinsOffReplacedEvents(buildRegistryKey(collectionId, settings), plan.repeats, plan.replacementById ?? new Map());
    await deleteEventPoints(collectionId, plan.repeats.map(event => ({ hash: event._hash, metadata: event })), settings);
    log.lifecycle(`[EventBase] Compacted ${collectionId}: removed ${plan.repeats.length} repeated event(s) in ${plan.repeatWindowCount} window(s), and moved the links of ${linkMoves.writtenCount} event(s)`);
    return { removedCount: plan.repeats.length, linkMoves };
}
