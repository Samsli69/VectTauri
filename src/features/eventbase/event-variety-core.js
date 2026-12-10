/**
 * ============================================================================
 * EVENT VARIETY — pure logic
 * ============================================================================
 * Fills the memory block's seats so that routine events of one type (fights, travel, daily scenes) do not take them
 * all. Seats are filled one by one, best first; each event of a type already seated lowers the next candidate of
 * that type by a share of its score, so a rare event ranked just below gets a seat while a clearly better repeat
 * keeps its own. At strength 0 the seats are the first events, as before.
 * ============================================================================
 */

/** Default share of its score a candidate loses per event of its type already seated. */
const DEFAULT_STRENGTH = 0.15;
const MAX_STRENGTH = 0.5;

/**
 * The variety strength the settings ask for, kept within 0 to 0.5.
 * @param {object} settings
 * @returns {number}
 */
export function eventVarietyStrength(settings) {
    const value = settings?.eventbase_event_variety;
    if (typeof value !== 'number' || Number.isNaN(value)) return DEFAULT_STRENGTH;
    return Math.max(0, Math.min(MAX_STRENGTH, value));
}

/**
 * The events that take the seats, kept in their incoming order.
 *
 * @param {object[]} events - Candidates, best first, scored by `_finalScore`
 * @param {number} seatCount
 * @param {number} strength - 0 to 0.5
 * @returns {object[]}
 */
export function pickVariedEvents(events, seatCount, strength) {
    if (!(strength > 0)) return events.slice(0, seatCount);
    const remaining = events.map((event, order) => ({ event, order }));
    const seatedPerType = new Map();
    const seated = [];
    while (seated.length < seatCount && remaining.length > 0) {
        let bestPlace = 0;
        let bestScore = -Infinity;
        remaining.forEach(({ event }, place) => {
            const score = typeof event._finalScore === 'number' ? event._finalScore : 0;
            const repeats = seatedPerType.get(event.event_type ?? '') ?? 0;
            const adjusted = score - Math.abs(score) * (1 - (1 - strength) ** repeats);
            if (adjusted > bestScore) {
                bestScore = adjusted;
                bestPlace = place;
            }
        });
        const [picked] = remaining.splice(bestPlace, 1);
        const type = picked.event.event_type ?? '';
        seatedPerType.set(type, (seatedPerType.get(type) ?? 0) + 1);
        seated.push(picked);
    }
    return seated.sort((a, b) => a.order - b.order).map(({ event }) => event);
}

/**
 * The events plain top-K would have seated that variety passed over for another type, so the inspector can say they
 * gave their seat to Event variety rather than scored too low. Empty at strength 0, where the seats are the first
 * events.
 *
 * @param {object[]} events - The candidates given to pickVariedEvents
 * @param {number} seatCount
 * @param {object[]} seated - What pickVariedEvents returned
 * @returns {object[]}
 */
export function eventsCededToVariety(events, seatCount, seated) {
    const seatedSet = new Set(seated);
    return events.slice(0, seatCount).filter(event => !seatedSet.has(event));
}
