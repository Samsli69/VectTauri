import { describe, it, expect, vi } from 'vitest';
import { subjectKeysOf, changedSinceLabels } from '../src/features/eventbase/eventbase-subject-keys-core.js';

const ev = (event_type, end, fields = {}) => ({ event_type, source_window_start: end - 1, source_window_end: end, ...fields });
const noIndex = () => null;

describe('subjectKeysOf', () => {
    it('gives one key per family and the sorted, normalised cast', () => {
        expect(subjectKeysOf(ev('relationship_change', 1, { characters: [' Elena', 'marc', 'Elena'] }))).toEqual(['link:elena|marc']);
        expect(subjectKeysOf(ev('promise_or_oath', 1, { characters: ['Marc', 'Elena'] }))).toEqual([]);
        expect(subjectKeysOf(ev('death', 1, { characters: ['Marc'] }))).toEqual(['state:marc']);
    });

    it('gives one key per item', () => {
        expect(subjectKeysOf(ev('item_lost', 1, { items: ['Sword', 'ring'] }))).toEqual(['item:sword', 'item:ring']);
    });

    it('gives no key to other types or to an event with no name', () => {
        expect(subjectKeysOf(ev('combat', 1, { characters: ['Marc'] }))).toEqual([]);
        expect(subjectKeysOf(ev('travel', 1, { characters: [] }))).toEqual([]);
        expect(subjectKeysOf(ev('item_acquired', 1, { characters: ['Marc'] }))).toEqual([]);
    });
});

describe('changedSinceLabels', () => {
    const oath = ev('promise_or_oath', 10, { characters: ['Elena', 'Marc'] });

    it('never treats a new commitment as an amendment to another one with the same cast', () => {
        const loan = { ...oath, open_threads: ['Repay the loan'] };
        const meeting = { ...oath, open_threads: ['Meet at dawn'], source_window_end: 15 };
        const laterOath = { ...oath, source_window_end: 22 };
        expect(changedSinceLabels([loan, meeting, oath, laterOath], noIndex)).toEqual([null, null, null, null]);
        expect(changedSinceLabels([loan, meeting], () => 50)).toEqual([null, null]);
    });

    it('ignores malformed positions in the index or block', () => {
        expect(changedSinceLabels([oath, { ...oath, source_window_end: -1 }], () => Infinity)).toEqual([null, null]);
    });

    it('labels an event whose key has a newer position in the index', () => {
        expect(changedSinceLabels([oath], key => (key === 'link:elena|marc' ? 40 : null))).toEqual([40]);
    });

    it('labels from newer events inside the block', () => {
        const betrayal = ev('betrayal', 30, { characters: ['Marc', 'Elena'] });
        expect(changedSinceLabels([oath, betrayal], noIndex)).toEqual([30, null]);
    });

    it('does not label a tie or an older index entry', () => {
        expect(changedSinceLabels([oath], () => 10)).toEqual([null]);
        expect(changedSinceLabels([oath], () => 4)).toEqual([null]);
        const sameWindow = ev('relationship_change', 10, { characters: ['Elena', 'Marc'] });
        expect(changedSinceLabels([oath, sameWindow], noIndex)).toEqual([null, null]);
    });

    it('compares only within one frame', () => {
        const archived = ev('promise_or_oath', 5, { characters: ['Elena', 'Marc'], _sortFrame: 'a' });
        const chatOne = ev('betrayal', 50, { characters: ['Elena', 'Marc'] });
        const lookup = vi.fn(() => 90);
        const labels = changedSinceLabels([archived, chatOne], lookup);
        expect(labels[0]).toBeNull();
        expect(labels[1]).toBe(90);
        expect(lookup).toHaveBeenCalledTimes(1);
    });

    it('reads the index for events framed as the chat\'s own collection', () => {
        const ownOath = { ...oath, _sortFrame: 'qdrant:chat' };
        const otherOath = { ...oath, _sortFrame: 'qdrant:other' };
        const lookup = vi.fn(() => 40);
        expect(changedSinceLabels([ownOath, otherOath], lookup, ['qdrant:chat', 'chat'])).toEqual([40, null]);
        expect(lookup).toHaveBeenCalledTimes(1);
    });

    it('compares a chat event found under its registry key with one framed by its bare ID', () => {
        const older = { ...oath, _sortFrame: 'qdrant:chat' };
        const later = ev('betrayal', 30, { characters: ['Elena', 'Marc'], _sortFrame: 'chat' });
        expect(changedSinceLabels([older, later], noIndex, ['qdrant:chat', 'chat'])).toEqual([30, null]);
    });

    it('never labels across families', () => {
        const fight = ev('combat', 5, { characters: ['Elena', 'Marc'] });
        const bond = ev('relationship_change', 50, { characters: ['Elena', 'Marc'] });
        expect(changedSinceLabels([fight, bond], noIndex)).toEqual([null, null]);
    });
});
