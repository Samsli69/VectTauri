import { describe, it, expect } from 'vitest';
import { pickVariedEvents, eventVarietyStrength, eventsCededToVariety } from '../src/features/eventbase/event-variety-core.js';

const ev = (id, event_type, _finalScore) => ({ event_id: id, event_type, _finalScore });
const ids = events => events.map(event => event.event_id);

describe('pickVariedEvents', () => {
    const fights = [ev('f1', 'combat', 0.8), ev('f2', 'combat', 0.8), ev('f3', 'combat', 0.8), ev('f4', 'combat', 0.78)];
    const revelation = ev('r', 'revelation', 0.6);

    it('keeps the incoming order and seat count at strength 0', () => {
        const events = [...fights, revelation];
        expect(pickVariedEvents(events, 4, 0)).toEqual(events.slice(0, 4));
    });

    it('gives a repeated type\'s last seat to another type when scores are close', () => {
        expect(ids(pickVariedEvents([...fights, revelation], 4, 0.15))).toEqual(['f1', 'f2', 'f3', 'r']);
    });

    it('keeps a clearly better repeat ahead of a weak other type', () => {
        const strong = [ev('f1', 'combat', 0.95), ev('f2', 'combat', 0.95), ev('f3', 'combat', 0.95), ev('f4', 'combat', 0.95), ev('o', 'travel', 0.5)];
        expect(ids(pickVariedEvents(strong, 4, 0.15))).toEqual(['f1', 'f2', 'f3', 'f4']);
    });

    it('returns every candidate once when there are fewer than the seats', () => {
        expect(ids(pickVariedEvents([fights[0], revelation], 8, 0.15))).toEqual(['f1', 'r']);
        expect(pickVariedEvents([], 8, 0.15)).toEqual([]);
    });

    it('never raises a negative score', () => {
        const events = [ev('a', 'combat', -0.1), ev('b', 'combat', -0.2), ev('c', 'travel', -0.25)];
        expect(ids(pickVariedEvents(events, 2, 0.5))).toEqual(['a', 'c']);
    });

    it('reads a missing score as 0 and a missing type as one shared type', () => {
        const events = [{ event_id: 'x' }, { event_id: 'y', event_type: 'combat', _finalScore: 0.1 }, { event_id: 'z' }];
        expect(ids(pickVariedEvents(events, 3, 0.15))).toEqual(['x', 'y', 'z']);
        expect(ids(pickVariedEvents(events, 2, 0.15))).toEqual(['x', 'y']);
    });
});

describe('eventVarietyStrength', () => {
    it('defaults to 0.15 and clamps to 0..0.5', () => {
        expect(eventVarietyStrength({})).toBe(0.15);
        expect(eventVarietyStrength({ eventbase_event_variety: 'x' })).toBe(0.15);
        expect(eventVarietyStrength({ eventbase_event_variety: 0 })).toBe(0);
        expect(eventVarietyStrength({ eventbase_event_variety: 2 })).toBe(0.5);
        expect(eventVarietyStrength({ eventbase_event_variety: -1 })).toBe(0);
    });
});

describe('eventsCededToVariety', () => {
    const fights = [ev('f1', 'combat', 0.8), ev('f2', 'combat', 0.8), ev('f3', 'combat', 0.8), ev('f4', 'combat', 0.78)];
    const revelation = ev('r', 'revelation', 0.6);

    it('names the top-K repeat that gave its seat to another type', () => {
        const events = [...fights, revelation];
        expect(ids(eventsCededToVariety(events, 4, pickVariedEvents(events, 4, 0.15)))).toEqual(['f4']);
    });

    it('names none at strength 0', () => {
        const events = [...fights, revelation];
        expect(eventsCededToVariety(events, 4, pickVariedEvents(events, 4, 0))).toEqual([]);
    });
});
