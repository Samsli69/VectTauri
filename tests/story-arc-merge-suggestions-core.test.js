/**
 * StoryArc's merge suggestions: the pairs of names a popup offers to merge after an EventBase run, found by the word
 * rule alone (docs/superpowers/specs/2026-12-19-entity-merge-suggestions-design.md).
 */
import { describe, expect, it } from 'vitest';
import { MAX_MERGE_SUGGESTIONS, dismissedPairKey, findMergeSuggestions } from '../src/features/eventbase/story-arc-merge-suggestions-core.js';

const row = (name, eventCount, otherNames = []) => ({ name, otherNames, eventCount });

describe('findMergeSuggestions', () => {
    it('offers "Chisa" for "Chisa Yukizome", keeping the name more events use', () => {
        expect(findMergeSuggestions([row('Chisa', 12), row('Chisa Yukizome', 8)], {}, []))
            .toEqual([{ keptName: 'Chisa', otherName: 'Chisa Yukizome', keptCount: 12, otherCount: 8 }]);
    });

    it('keeps the longer name on a tie', () => {
        expect(findMergeSuggestions([row('Chisa', 5), row('Chisa Yukizome', 5)], {}, []))
            .toEqual([{ keptName: 'Chisa Yukizome', otherName: 'Chisa', keptCount: 5, otherCount: 5 }]);
    });

    it('offers nothing for a name that fits two longer names', () => {
        expect(findMergeSuggestions([row('Yukizome', 4), row('Chisa Yukizome', 9), row('Hiro Yukizome', 3)], {}, [])).toEqual([]);
    });

    it('offers nothing for a family name once one of the two people it fits is merged or hidden', () => {
        const rows = [row('Hiro', 6, ['Hiro Yukizome']), row('Chisa Yukizome', 5), row('Yukizome', 2)];
        expect(findMergeSuggestions(rows, { Hiro: ['Hiro Yukizome'] }, [])).toEqual([]);
        const plain = [row('Hiro Yukizome', 6), row('Chisa Yukizome', 5), row('Yukizome', 2)];
        expect(findMergeSuggestions(plain, {}, [], ['Hiro Yukizome'])).toEqual([]);
    });

    it('never offers a pair with a hidden name in it', () => {
        expect(findMergeSuggestions([row('Chisa', 12), row('Chisa Yukizome', 8)], {}, [], ['chisa yukizome'])).toEqual([]);
        expect(findMergeSuggestions([row('Chisa', 12), row('Chisa Yukizome', 8)], {}, [], ['Chisa'])).toEqual([]);
    });

    it('never offers a pair with an everyday word in it, as the short name or the longer one', () => {
        const everyday = { isEverydayWord: true };
        expect(findMergeSuggestions([{ ...row('Master', 12), ...everyday }, row('Master of Arms', 8)], {}, [])).toEqual([]);
        expect(findMergeSuggestions([row('Master', 12), { ...row('Master of Arms', 8), ...everyday }], {}, [])).toEqual([]);
    });

    it('skips names already one entity, and refused pairs', () => {
        expect(findMergeSuggestions([row('Chisa', 20, ['Chisa Yukizome'])], { Chisa: ['Chisa Yukizome'] }, [])).toEqual([]);
        expect(findMergeSuggestions([row('Chisa', 12), row('Chisa Yukizome', 8)], { Chisa: ['Chisa Yukizome'] }, [])).toEqual([]);
        expect(findMergeSuggestions([row('Chisa', 12), row('Chisa Yukizome', 8)], {}, [dismissedPairKey('Chisa Yukizome', 'chisa')])).toEqual([]);
    });

    it('splits on the separators full names use', () => {
        expect(findMergeSuggestions([row('Chisa', 3), row('Chisa·Yukizome', 2)], {}, []))
            .toEqual([{ keptName: 'Chisa', otherName: 'Chisa·Yukizome', keptCount: 3, otherCount: 2 }]);
    });

    it('does not pair a part found inside another word, nor names differing only in case', () => {
        expect(findMergeSuggestions([row('Chi', 3), row('Chisa Yukizome', 2)], {}, [])).toEqual([]);
        expect(findMergeSuggestions([row('chisa', 3), row('Chisa', 2)], {}, [])).toEqual([]);
    });

    it(`returns at most ${MAX_MERGE_SUGGESTIONS}, most named first`, () => {
        const rows = ['Ann', 'Bea', 'Cid', 'Dan', 'Eve', 'Fay', 'Gus'].flatMap((first, index) => [row(first, index + 1), row(`${first} Moor`, 1)]);
        const suggestions = findMergeSuggestions(rows, {}, []);
        expect(suggestions).toHaveLength(5);
        expect(suggestions[0]).toMatchObject({ keptName: 'Gus', otherName: 'Gus Moor' });
        expect(suggestions.map(pair => pair.keptName)).toEqual(['Gus', 'Fay', 'Eve', 'Dan', 'Cid']);
    });
});

describe('dismissedPairKey', () => {
    it('ignores the order and the case of the two names', () => {
        expect(dismissedPairKey('A b', 'c')).toBe(dismissedPairKey('C', ' a B '));
        expect(dismissedPairKey('A b', 'c')).not.toBe(dismissedPairKey('A', 'b c'));
    });
});
