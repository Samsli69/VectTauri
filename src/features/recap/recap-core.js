/**
 * What "Where were we?" shows of a chat's stored events: the latest ones and the threads still open, from the events
 * the filter lets through.
 */
import { eventSummaryFromText } from '../../shared/eventbase-injection-core.js';
import { inTimelineOrder, ThreadIndex } from '../eventbase/index.js';

function whenOf(event) {
    const date = event.DateTime || event.scene_time;
    return date ? `msg ${event.source_window_end} · ${date}` : `msg ${event.source_window_end}`;
}

function eventIdOf(event) {
    const raw = event?.event_id;
    if (raw === undefined || raw === null) return null;
    const id = String(raw).trim();
    return id || null;
}

/**
 * @param {object[]} records - A collection's events, as listStoryEvents gives them
 * @param {(record: object) => boolean} current - Whether the reply could recall it
 * @param {{limit?: number, threadLimit?: number}} [options]
 * @returns {{events: {when: string, summary: string, eventId: string|null, event: object}[], threads: string[]}}
 *   The events oldest first, each with its eventId and the retained event (for its source view), and the threads most
 *   recently opened first
 */
export function buildRecap(records, current, { limit = 10, threadLimit = 12 } = {}) {
    // A listing has no order of its own, and the events of one window share their message numbers.
    const verified = inTimelineOrder(records.filter(current));
    const index = new ThreadIndex();
    // openLabels answers in the order threads were added; a closure compares positions, whatever that order.
    for (let i = verified.length - 1; i >= 0; i--) index.add(verified[i], verified[i]);
    return {
        events: verified.slice(-limit).map(event => {
            const summary = event.summary || eventSummaryFromText(event.text);
            return {
                when: whenOf(event),
                summary,
                eventId: eventIdOf(event),
                event: { ...event, summary },
            };
        }),
        threads: index.openLabels().slice(0, threadLimit),
    };
}
