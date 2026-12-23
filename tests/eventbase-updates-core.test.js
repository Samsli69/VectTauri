import { describe, it, expect } from 'vitest';
import {
    UpdateIndex,
    collectionIdOfFrame,
    resolveUpdateLinks,
} from '../src/features/eventbase/eventbase-updates-core.js';

const event = (id, end, extra = {}) => ({
    event_id: id,
    event_type: 'fact',
    summary: `Summary ${id}`,
    source_window_end: end,
    text: `[fact] Summary ${id}`,
    ...extra,
});
const buildIndex = (...events) => {
    const index = new UpdateIndex();
    for (const item of events) index.add(item);
    return index;
};
const resolve = (events, index, extra = {}) => resolveUpdateLinks(events, {
    collectionIdOf: () => 'c',
    lookupFor: () => index,
    currentFor: () => true,
    ...extra,
});
const eventOf = (result, id) => result.events.find(item => item.event_id === id);
const markOf = (result, id) => result.marks.get(eventOf(result, id));

describe('UpdateIndex', () => {
    it('keeps a compact record for every event and the full event only for updaters', () => {
        const a = event('a', 10);
        const b = event('b', 20, { updates: 'a' });
        const index = buildIndex(a, b);
        expect(index.recordOf('a')).toMatchObject({ position: 10, summary: 'Summary a' });
        expect(index.recordOf('b')).toMatchObject({ position: 20, summary: 'Summary b' });
        expect(index.fullEventOf('a')).toBeNull();
        expect(index.fullEventOf('b')).toEqual(b);
        expect(index.updaterIdsOf('a')).toEqual(['b']);
        expect(index.targetOf.get('b')).toBe('a');
    });

    it('reads the summary from the first line of the text when the record has none', () => {
        const index = buildIndex({ event_id: 't', source_window_end: 5, text: '[fact] From the text' });
        expect(index.recordOf('t').summary).toBe('From the text');
    });

    it('keeps the summary and text of the previous version when a field rewrite carries neither', () => {
        const b = event('b', 20, { updates: 'a', text: '[fact] Summary b' });
        const index = buildIndex(event('a', 10), b);
        index.add({ event_id: 'b', source_window_end: 20, updates: 'a' });
        expect(index.recordOf('b').summary).toBe('Summary b');
        expect(index.fullEventOf('b').text).toBe('[fact] Summary b');
    });

    it('drops the updater link when the event forgets its target, and the reverse link when it is removed', () => {
        const index = buildIndex(event('a', 10), event('b', 20, { updates: 'a' }));
        index.add({ event_id: 'b', source_window_end: 20, updates: null });
        expect(index.updaterIdsOf('a')).toEqual([]);
        expect(index.fullEventOf('b')).toBeNull();
        index.add({ event_id: 'b', source_window_end: 20, updates: 'a' });
        index.forget('b');
        expect(index.updaterIdsOf('a')).toEqual([]);
        expect(index.recordOf('b')).toBeNull();
    });

    it('parses a registry key to its bare collection id, leaving a bare id alone', () => {
        expect(collectionIdOfFrame('qdrant:vf_eventbase_a')).toBe('vf_eventbase_a');
        expect(collectionIdOfFrame('standard:my:collection')).toBe('my:collection');
        expect(collectionIdOfFrame('vf_eventbase_a')).toBe('vf_eventbase_a');
        expect(collectionIdOfFrame('')).toBeNull();
        expect(collectionIdOfFrame(null)).toBeNull();
    });
});

describe('resolveUpdateLinks', () => {
    it('pulls the newest replacement before the old event and marks both ends of a chain', () => {
        const a = event('a', 10);
        const b = event('b', 20, { updates: 'a' });
        const c = event('c', 30, { updates: 'b' });
        const result = resolve([a], buildIndex(a, b, c));
        expect(result.events.map(item => item.event_id)).toEqual(['c', 'b', 'a']);
        expect(result.addedIds).toEqual(['c', 'b']);
        expect(result.marks.get(a).supersededBy).toMatchObject({ eventId: 'c', position: 30, summary: 'Summary c' });
        expect(markOf(result, 'b')).toMatchObject({
            supersededBy: { eventId: 'c', position: 30 },
            updates: { eventId: 'a', position: 10 },
        });
        expect(markOf(result, 'c')).toMatchObject({ updates: { eventId: 'b', position: 20 } });
        expect(markOf(result, 'c').supersededBy).toBeUndefined();
        expect(result.required.get(a).map(item => item.event_id)).toEqual(['c', 'b']);
        expect(result.required.get(eventOf(result, 'b')).map(item => item.event_id)).toEqual(['c']);
        expect(result.required.has(eventOf(result, 'c'))).toBe(false);
    });

    it('marks only the earlier event when the newest event is the one retrieved', () => {
        const a = event('a', 10);
        const b = event('b', 20, { updates: 'a' });
        const c = event('c', 30, { updates: 'b' });
        const result = resolve([c], buildIndex(a, b, c));
        expect(result.events.map(item => item.event_id)).toEqual(['c']);
        expect(result.addedIds).toEqual([]);
        expect(result.marks.get(c)).toMatchObject({ updates: { eventId: 'b', position: 20, summary: 'Summary b' } });
        expect(result.marks.get(c).supersededBy).toBeUndefined();
    });

    it('includes every branch and still names the newest updater as current', () => {
        const a = event('a', 10);
        const b = event('b', 20, { updates: 'a' });
        const d = event('d', 40, { updates: 'a' });
        const c = event('c', 50, { updates: 'd' });
        const result = resolve([a], buildIndex(a, b, c, d));
        expect(result.events.map(item => item.event_id)).toEqual(['c', 'd', 'b', 'a']);
        expect(result.addedIds).toEqual(['c', 'd', 'b']);
        expect(result.marks.get(a).supersededBy).toMatchObject({ eventId: 'c', position: 50 });
        expect(markOf(result, 'd')).toMatchObject({
            supersededBy: { eventId: 'c', position: 50 },
            updates: { eventId: 'a', position: 10 },
        });
        expect(markOf(result, 'b')).toMatchObject({ updates: { eventId: 'a', position: 10 } });
        expect(markOf(result, 'b').supersededBy).toBeUndefined();
        expect(result.required.get(a).map(item => item.event_id)).toEqual(['c', 'd', 'b']);
    });

    it.each(['report', 'belief'])('lets no %s supersede a fact, nor say it updates one, but walks past it to the fact after', (basis) => {
        const a = event('a', 10);
        const rumour = event('r', 20, { updates: 'a', state_basis: basis });
        const alone = resolve([a, rumour], buildIndex(a, rumour));
        expect(alone.events).toEqual([a, rumour]);
        expect(alone.marks.size).toBe(0);
        const b = event('b', 30, { updates: 'r', state_basis: 'observed' });
        const walked = resolve([a], buildIndex(a, rumour, b));
        expect(walked.events.map(item => item.event_id)).toEqual(['b', 'a']);
        expect(markOf(walked, 'a').supersededBy).toMatchObject({ eventId: 'b' });
        expect(markOf(resolve([rumour], buildIndex(a, rumour, b)), 'r')).toMatchObject({ supersededBy: { eventId: 'b' } });
    });

    it('lets an edited record supersede, and remembers a rumour through a rewrite that carries only some fields', () => {
        const a = event('a', 10);
        expect(resolve([a], buildIndex(a, event('b', 20, { updates: 'a', state_basis: 'edited' }))).addedIds).toEqual(['b']);
        const index = buildIndex(a, event('r', 20, { updates: 'a', state_basis: 'report' }));
        index.add({ event_id: 'r', source_window_end: 20, updates: 'a' });
        expect(resolve([a], index).addedIds).toEqual([]);
        index.add(event('r', 20, { updates: 'a', state_basis: 'observed' }));
        expect(resolve([a], index).addedIds).toEqual(['r']);
    });

    it('terminates on a cycle instead of walking forever', () => {
        const a = event('a', 10, { updates: 'b' });
        const b = event('b', 20, { updates: 'a' });
        const result = resolve([a], buildIndex(a, b));
        expect(result.events.map(item => item.event_id)).toEqual(['b', 'a']);
        expect(result.marks.get(a).supersededBy).toMatchObject({ eventId: 'b', position: 20 });
        expect(result.addedIds).toEqual(['b']);
    });

    it('ignores a replacement that is not on the current branch', () => {
        const a = event('a', 10);
        const b = event('b', 20, { updates: 'a' });
        const result = resolve([a], buildIndex(a, b), {
            currentFor: ({ eventId }) => eventId !== 'b',
        });
        expect(result.events.map(item => item.event_id)).toEqual(['a']);
        expect(result.addedIds).toEqual([]);
        expect(result.marks.size).toBe(0);
    });

    it('leaves a dangling link out instead of marking a target it cannot show', () => {
        const b = event('b', 20, { updates: 'gone' });
        const result = resolve([b], buildIndex(b));
        expect(result.events.map(item => item.event_id)).toEqual(['b']);
        expect(result.marks.size).toBe(0);
    });

    it('keeps the newest replacement when a chain is longer than the cap', () => {
        const chain = [event('a', 10)];
        for (let i = 1; i <= 6; i++) chain.push(event(String.fromCharCode(97 + i), 10 + i * 10, { updates: String.fromCharCode(96 + i) }));
        const result = resolve([chain[0]], buildIndex(...chain), { maxChain: 3 });
        expect(result.truncated).toBe(true);
        expect(result.events.map(item => item.event_id)).toEqual(['g', 'f', 'a']);
        expect(result.marks.get(chain[0]).supersededBy).toMatchObject({ eventId: 'g', position: 70 });
    });

    it('adds at most maxAdded replacements, newest first', () => {
        const a = event('a', 10);
        const b = event('b', 20, { updates: 'a' });
        const x = event('x', 11);
        const y = event('y', 21, { updates: 'x' });
        const result = resolve([a, x], buildIndex(a, b, x, y), { maxAdded: 1 });
        expect(result.truncated).toBe(true);
        expect(result.addedIds).toEqual(['y']);
        expect(result.events.map(item => item.event_id)).toEqual(['a', 'y', 'x']);
        expect(result.marks.get(a).supersededBy).toMatchObject({ eventId: 'b', summary: 'Summary b' });
        expect(result.marks.get(x).supersededBy).toMatchObject({ eventId: 'y' });
    });

    it('keeps the events and returns their summary marks when replacements are not pulled', () => {
        const a = event('a', 10);
        const b = event('b', 20, { updates: 'a' });
        const c = event('c', 30, { updates: 'b' });
        const result = resolve([a], buildIndex(a, b, c), { addReplacements: false });
        expect(result.events).toEqual([a]);
        expect(result.addedIds).toEqual([]);
        expect(result.marks.get(a).supersededBy).toMatchObject({ eventId: 'c', position: 30, summary: 'Summary c' });
    });

    it('leaves a block with no links untouched', () => {
        const a = event('a', 10);
        const b = event('b', 20);
        const result = resolve([a, b], buildIndex(a, b));
        expect(result.events).toEqual([a, b]);
        expect(result.events[0]).toBe(a);
        expect(result.addedIds).toEqual([]);
        expect(result.marks.size).toBe(0);
        expect(result.required.size).toBe(0);
    });

    it('keeps both copies of an event id that live in different frames', () => {
        const own = event('dup', 10);
        const foreign = { ...own, _sortFrame: 'standard:foreign' };
        const result = resolve([own, foreign], buildIndex(own));
        expect(result.events).toEqual([own, foreign]);
    });
});
