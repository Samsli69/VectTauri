/**
 * The entries a reply sends beside its pick (src/features/lorebase/lorebase-extras-core.js): those pinned in the chat,
 * first, and those carried over from the last replies, last, each whole within the lore budget, the pick's own in
 * between; and the pins kept in a chat's metadata, read back as book and uid.
 */
import { describe, expect, it } from 'vitest';
import { pinsOf, withExtraPicks } from '../src/features/lorebase/lorebase-extras-core.js';
import { wholeEntryTokens } from '../src/features/lorebase/lorebase-reply-core.js';

const entry = (uid, comment, words) => ({ uid, comment, content: Array(words).fill('word').join(' ') });
const books = [{ bookName: 'Harbor Atlas', entries: [entry(0, 'Lighthouse', 40), entry(1, 'Orrin', 40), entry(2, 'Bells', 40), entry(3, 'Market', 40)] }];
const size = wholeEntryTokens(books[0].entries[0]);
const pick = (uid, title) => ({ bookName: 'Harbor Atlas', uid, title, yes: 0.9 });
const sent = (uid, title) => ({ bookName: 'Harbor Atlas', uid, title, hasFrame: false });
const lore = { contentCount: 4, picks: [pick(1, 'Orrin')], sentPicks: [sent(1, 'Orrin')], failure: null };

describe('a reply with entries pinned in its chat', () => {
    it('sends each pin first, then the pick\'s own, and shows the pins among the picks', () => {
        const merged = withExtraPicks(lore, { pinned: [{ bookName: 'Harbor Atlas', uid: 0 }] }, books, 10 * size);
        expect(merged.sentPicks.map(item => [item.title, item.via ?? 'pick'])).toEqual([['Lighthouse', 'pin'], ['Orrin', 'pick']]);
        expect(merged.picks.map(item => [item.title, item.via ?? 'pick'])).toEqual([['Lighthouse', 'pin'], ['Orrin', 'pick']]);
    });

    it('leaves out a pick the pins leave no room for, and never sends an entry twice', () => {
        const merged = withExtraPicks(lore, { pinned: [{ bookName: 'Harbor Atlas', uid: 0 }, { bookName: 'Harbor Atlas', uid: 1 }] }, books, size);
        expect(merged.sentPicks.map(item => item.title)).toEqual(['Lighthouse']);
        expect(merged.picks.map(item => item.title)).toEqual(['Lighthouse', 'Orrin']);
    });

    it('skips a pin whose entry takes no part in the reply', () => {
        const merged = withExtraPicks(lore, { pinned: [{ bookName: 'Other Book', uid: 0 }, { bookName: 'Harbor Atlas', uid: 9 }] }, books, 10 * size);
        expect(merged.sentPicks.map(item => item.title)).toEqual(['Orrin']);
    });

    it('still sends the pins when the pick failed, and nothing carried over', () => {
        const failed = { ...lore, picks: [], sentPicks: [], failure: { detail: 'it did not answer' } };
        const merged = withExtraPicks(failed, { pinned: [{ bookName: 'Harbor Atlas', uid: 0 }], carried: [{ bookName: 'Harbor Atlas', uid: 2 }] }, books, 10 * size);
        expect(merged.sentPicks.map(item => item.title)).toEqual(['Lighthouse']);
        expect(merged.failure).toEqual(failed.failure);
    });

    it('gives back the same lore when nothing is pinned or carried', () => {
        expect(withExtraPicks(lore, {}, books, 10 * size)).toBe(lore);
    });
});

describe('a reply with entries carried over', () => {
    it('sends them after the pick\'s own while they fit, those already in left as they are', () => {
        const carried = [{ bookName: 'Harbor Atlas', uid: 1 }, { bookName: 'Harbor Atlas', uid: 2 }, { bookName: 'Harbor Atlas', uid: 3 }];
        const merged = withExtraPicks(lore, { carried }, books, 2 * size);
        expect(merged.sentPicks.map(item => [item.title, item.via ?? 'pick'])).toEqual([['Orrin', 'pick'], ['Bells', 'carry']]);
        expect(merged.picks.map(item => [item.title, item.via ?? 'pick'])).toEqual([['Orrin', 'pick'], ['Bells', 'carry'], ['Market', 'carry']]);
    });
});

describe("a chat's pins as its metadata holds them", () => {
    it('reads each book and uid once, and skips what is not one', () => {
        expect(pinsOf([{ bookName: 'Harbor Atlas', uid: 0 }, { bookName: 'Harbor Atlas', uid: 0 }, { bookName: '', uid: 1 }, 'x', { bookName: 'B', uid: '2' }, null]))
            .toEqual([{ bookName: 'Harbor Atlas', uid: 0 }, { bookName: 'B', uid: 2 }]);
        expect(pinsOf(undefined)).toEqual([]);
    });
});
