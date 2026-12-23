import { describe, it, expect, beforeEach, vi } from 'vitest';
vi.mock('../src/sillytavern/log.js', () => ({ log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
import {
    indexCollectionEvents, addIndexedEvents, forgetIndexedEvents, newestPositionOf, isCollectionIndexed, secretAudiencesAt, refreshUpdateLinks, updateLookupFor, startCollectionListing, closeCollectionListing,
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

describe('the audiences of the private events told in a message', () => {
    const told = (event_id, start, end, informed_characters) => ({ event_id, characters: ['Mara', 'Lina'], source_window_start: start, source_window_end: end, ...(informed_characters && { informed_characters }) });
    beforeEach(() => forgetIndexedEvents('chat', null));

    it('gives each audience once, for the windows that hold the message in the open chat', () => {
        indexCollectionEvents('chat', [told('a', 4, 9, ['Mara', 'Lina']), told('b', 6, 9, ['Mara', 'Lina']), told('c', 6, 12, ['Tomas']), told('d', 4, 9)]);
        expect(secretAudiencesAt('chat', 4, () => true)).toEqual(['Mara, Lina']);
        expect(secretAudiencesAt('chat', 6, () => true)).toEqual(['Mara, Lina', 'Tomas']);
        expect(secretAudiencesAt('chat', 13, () => true)).toEqual([]);
        expect(secretAudiencesAt('chat', 6, window => window.source_window_end === 12)).toEqual(['Tomas']);
        expect(secretAudiencesAt('other', 6, () => true)).toEqual([]);
    });

    it('forgets the audience of a removed event, and of one no longer private', () => {
        indexCollectionEvents('chat', [told('a', 4, 9, ['Mara']), told('b', 4, 9, ['Lina'])]);
        forgetIndexedEvents('chat', ['a']);
        addIndexedEvents('chat', [told('b', 4, 9)]);
        expect(secretAudiencesAt('chat', 5, () => true)).toEqual([]);
    });
});

describe('update links projection', () => {
    it('indexes links and summaries, and follows an insert, a rewrite and a removal', () => {
        const a = { event_id: 'a', source_window_end: 10, text: '[fact] Old fact' };
        const b = { event_id: 'b', source_window_end: 20, updates: 'a', text: '[fact] New fact' };
        indexCollectionEvents('chat', [a, b]);
        expect(updateLookupFor('chat').updaterIdsOf('a')).toEqual(['b']);
        expect(updateLookupFor('chat').recordOf('a')).toMatchObject({ position: 10, summary: 'Old fact' });
        expect(updateLookupFor('chat').fullEventOf('b')).toMatchObject({ event_id: 'b', updates: 'a' });
        expect(updateLookupFor('other')).toBeNull();

        refreshUpdateLinks('chat', [{ ...b, updates: null }]);
        expect(updateLookupFor('chat').updaterIdsOf('a')).toEqual([]);
        expect(updateLookupFor('chat').fullEventOf('b')).toBeNull();

        addIndexedEvents('chat', [{ ...b, updates: 'a' }]);
        expect(updateLookupFor('chat').updaterIdsOf('a')).toEqual(['b']);
        forgetIndexedEvents('chat', ['b']);
        expect(updateLookupFor('chat').updaterIdsOf('a')).toEqual([]);
    });

    it('keeps the summary of the indexed version when a field rewrite carries no text', () => {
        indexCollectionEvents('chat', [
            { event_id: 'a', source_window_end: 10, summary: 'Old fact' },
            { event_id: 'b', source_window_end: 20, summary: 'New fact', updates: 'a' },
        ]);
        refreshUpdateLinks('chat', [{ event_id: 'b', source_window_end: 20, updates: 'a' }]);
        expect(updateLookupFor('chat').recordOf('b')).toMatchObject({ position: 20, summary: 'New fact' });
        expect(updateLookupFor('chat').updaterIdsOf('a')).toEqual(['b']);
    });

    it('does nothing for a collection that is not indexed', () => {
        refreshUpdateLinks('missing', [{ event_id: 'b', source_window_end: 20, updates: 'a' }]);
        expect(updateLookupFor('missing')).toBeNull();
    });

    it('keeps a link rewritten before the collection is first listed', () => {
        const listing = startCollectionListing('chat');
        refreshUpdateLinks('chat', [{ event_id: 'b', source_window_end: 20, updates: 'a', text: '[fact] New fact' }]);
        indexCollectionEvents('chat', [
            { event_id: 'a', source_window_end: 10, text: '[fact] Old fact' },
            { event_id: 'b', source_window_end: 20, updates: null, text: '[fact] New fact' },
        ], listing);
        closeCollectionListing(listing);
        expect(updateLookupFor('chat').updaterIdsOf('a')).toEqual(['b']);
        expect(updateLookupFor('chat').fullEventOf('b')).toMatchObject({ event_id: 'b', updates: 'a' });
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

describe('known places and open threads', () => {
    beforeEach(() => forgetIndexedEvents('chat', null));
    const at = (event_id, end, extra) => ({ event_id, event_type: 'dialogue', characters: ['Elena'], source_window_end: end, ...extra });

    it('lists every place the indexed events name, once each, case ignored', async () => {
        const { knownLocationNames } = await import('../src/features/eventbase/eventbase-subject-index.js');
        indexCollectionEvents('chat', [at('a', 3, { locations: ['Vell', 'Harbor Inn'] }), at('b', 5, { locations: ['vell'] })]);
        expect(knownLocationNames('chat')).toEqual(['Vell', 'Harbor Inn']);
        forgetIndexedEvents('chat', null);
        expect(knownLocationNames('chat')).toEqual([]);
    });

    it('gives the places of the newest event on the current branch', async () => {
        const { latestLocations } = await import('../src/features/eventbase/eventbase-subject-index.js');
        indexCollectionEvents('chat', [at('a', 8, { locations: ['Vell'] }), at('b', 12, { locations: ['Harbor Inn'] })]);
        expect(latestLocations('chat', () => true)).toEqual(['Harbor Inn']);
        expect(latestLocations('chat', window => window.source_window_end !== 12)).toEqual(['Vell']);
        expect(latestLocations('other', () => true)).toEqual([]);
    });

    it('skips a newer event that names no place', async () => {
        const { latestLocations } = await import('../src/features/eventbase/eventbase-subject-index.js');
        indexCollectionEvents('chat', [at('a', 8, { locations: ['Vell'] }), at('b', 12, { locations: [] })]);
        expect(latestLocations('chat', () => true)).toEqual(['Vell']);
    });

    it('lists the threads still open, in their own words', async () => {
        const { openThreadLabels } = await import('../src/features/eventbase/eventbase-subject-index.js');
        indexCollectionEvents('chat', [
            at('a', 5, { open_threads: ['The Debt to Marc'] }),
            at('b', 9, { resolved_threads: ['the debt to marc'] }),
            at('c', 7, { open_threads: ['Elena\'s Secret'] }),
        ]);
        expect(openThreadLabels('chat', () => true)).toEqual(['Elena\'s Secret']);
        expect(openThreadLabels('chat', window => window.source_window_end !== 9)).toEqual(['The Debt to Marc', 'Elena\'s Secret']);
    });
});
