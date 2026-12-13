import { describe, it, expect, beforeEach, vi } from 'vitest';
vi.mock('../src/sillytavern/log.js', () => ({ log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
import {
    indexCollectionEvents, addIndexedEvents, forgetIndexedEvents, newestPositionOf, isCollectionIndexed,
} from '../src/features/eventbase/eventbase-subject-index.js';
import { announceEventsRemoved } from '../src/features/eventbase/eventbase-announcements.js';

const KEY = 'link:elena|marc';
const bond = (event_id, end) => ({ event_id, event_type: 'relationship_change', characters: ['Elena', 'Marc'], source_window_end: end });

describe('EventBase subject index', () => {
    beforeEach(() => {
        forgetIndexedEvents('chat', null);
        forgetIndexedEvents('other', null);
    });

    it('gives the newest position of a key across indexed events', () => {
        indexCollectionEvents('chat', [bond('a', 10), bond('b', 40), bond('c', 25)]);
        expect(isCollectionIndexed('chat')).toBe(true);
        expect(newestPositionOf('chat', KEY)).toBe(40);
        expect(newestPositionOf('chat', 'link:nobody')).toBeNull();
        expect(newestPositionOf('other', KEY)).toBeNull();
    });

    it('replaces a collection\'s index on a new listing', () => {
        indexCollectionEvents('chat', [bond('a', 40)]);
        indexCollectionEvents('chat', [bond('b', 12)]);
        expect(newestPositionOf('chat', KEY)).toBe(12);
    });

    it('adds inserted events to an indexed collection and ignores a collection not indexed', () => {
        indexCollectionEvents('chat', [bond('a', 10)]);
        addIndexedEvents('chat', [bond('b', 60)]);
        expect(newestPositionOf('chat', KEY)).toBe(60);
        addIndexedEvents('other', [bond('c', 60)]);
        expect(isCollectionIndexed('other')).toBe(false);
        expect(newestPositionOf('other', KEY)).toBeNull();
    });

    it('forgets removed events and falls back to the next newest', () => {
        indexCollectionEvents('chat', [bond('a', 10), bond('b', 40)]);
        forgetIndexedEvents('chat', ['b']);
        expect(newestPositionOf('chat', KEY)).toBe(10);
        forgetIndexedEvents('chat', ['a']);
        expect(newestPositionOf('chat', KEY)).toBeNull();
        expect(isCollectionIndexed('chat')).toBe(true);
    });

    it('drops a collection emptied as a whole', () => {
        indexCollectionEvents('chat', [bond('a', 10)]);
        forgetIndexedEvents('chat', null);
        expect(isCollectionIndexed('chat')).toBe(false);
        expect(newestPositionOf('chat', KEY)).toBeNull();
    });

    it('is fed by announceEventsRemoved', () => {
        indexCollectionEvents('chat', [bond('a', 10), bond('b', 40)]);
        announceEventsRemoved('chat', ['b']);
        expect(newestPositionOf('chat', KEY)).toBe(10);
        announceEventsRemoved('chat', null);
        expect(isCollectionIndexed('chat')).toBe(false);
    });
});

describe('known character names', () => {
    beforeEach(() => forgetIndexedEvents('chat', null));

    it('lists every name the indexed events name, once each, case ignored, and forgets removed events\' names', async () => {
        const { knownCharacterNames } = await import('../src/features/eventbase/eventbase-subject-index.js');
        indexCollectionEvents('chat', [
            { event_id: 'a', event_type: 'combat', characters: ['Marc', 'Elena'], source_window_end: 3 },
            { event_id: 'b', event_type: 'travel', characters: ['marc', 'Aria'], source_window_end: 5 },
        ]);
        expect(knownCharacterNames('chat').sort()).toEqual(['Aria', 'Elena', 'Marc']);
        expect(knownCharacterNames('chat')).toEqual(['Marc', 'Elena', 'Aria']);
        knownCharacterNames('chat').pop();
        expect(knownCharacterNames('chat')).toHaveLength(3);
        forgetIndexedEvents('chat', ['b']);
        expect(knownCharacterNames('chat').sort()).toEqual(['Elena', 'Marc']);
        addIndexedEvents('chat', [{ event_id: 'c', event_type: 'other', characters: ['Bram'], source_window_end: 9 }]);
        expect(knownCharacterNames('chat')).toContain('Bram');
        expect(knownCharacterNames('nothing')).toEqual([]);
    });
});
