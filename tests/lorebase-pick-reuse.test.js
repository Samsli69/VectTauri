import { describe, it, expect, beforeEach } from 'vitest';
import {
    pickReuseKey, reusablePick, keepPick, forgetReusablePick, reusedLore, PICK_REUSE_TTL_MS,
} from '../src/features/lorebase/lorebase-pick-reuse.js';

const BOOKS = [{
    bookName: 'Vell',
    entries: [{ uid: 1, comment: 'Lighthouse of Vell', content: 'The lighthouse at the mouth of Vell harbor.', position: 0 }],
    keysByUid: { 1: ['lighthouse', 'Vell'] },
    descriptionsByUid: { 1: 'The lighthouse; use when ships come in at night.' },
}];
const inputs = (overrides = {}) => ({
    chatId: 'chat',
    messages: [{ name: 'Orrin', text: 'The fog rolls in.' }, { name: 'You', text: 'I climb the lighthouse.' }],
    books: BOOKS,
    accuracy: 'fast',
    loreBudget: 4000,
    pickLimit: 12,
    models: 'Jev · jev-latest',
    settings: { lorebase_accuracy: 'fast', lorebase_lore_budget_tokens: 4000, profiles: { a: 1 } },
    ...overrides,
});
const lore = {
    contentCount: 1, picks: [{ bookName: 'Vell', uid: 1, title: 'Lighthouse of Vell', yes: 0.9 }], unreadItemCount: 0,
    pickSeconds: 0.8, search: { seats: 100, poolCount: null, seconds: null }, pickTokens: null,
    sentPicks: [{ bookName: 'Vell', uid: 1, title: 'Lighthouse of Vell', hasFrame: false }], failure: null,
};
const keep = (now = Date.now()) => keepPick(pickReuseKey(inputs()), lore, now);

describe('the reusable pick', () => {
    beforeEach(() => forgetReusablePick());

    it('is reused when the scene, the books and the settings are the same', () => {
        keep();
        expect(reusablePick(pickReuseKey(inputs()))).toBe(lore);
    });

    it('is not reused once 5 minutes have passed', () => {
        keep(1000);
        expect(reusablePick(pickReuseKey(inputs()), 1000 + PICK_REUSE_TTL_MS)).toBe(lore);
        expect(reusablePick(pickReuseKey(inputs()), 1001 + PICK_REUSE_TTL_MS)).toBeNull();
    });

    it('is not reused once forgotten', () => {
        keep();
        forgetReusablePick();
        expect(reusablePick(pickReuseKey(inputs()))).toBeNull();
    });

    it('keeps only the last pick', () => {
        keep();
        const other = pickReuseKey(inputs({ chatId: 'other' }));
        keepPick(other, lore);
        expect(reusablePick(pickReuseKey(inputs()))).toBeNull();
        expect(reusablePick(other)).toBe(lore);
    });

    it('never keeps a failed pick', () => {
        keepPick(pickReuseKey(inputs()), { ...lore, failure: { detail: 'it did not answer within 30 seconds' } });
        expect(reusablePick(pickReuseKey(inputs()))).toBeNull();
    });

    it.each([
        ['another chat', { chatId: 'other' }],
        ['a new user message', { messages: [{ name: 'You', text: 'I climb down.' }] }],
        ['an edited earlier message', { messages: [{ name: 'Orrin', text: 'The fog lifts.' }, { name: 'You', text: 'I climb the lighthouse.' }] }],
        ['another accuracy', { accuracy: 'high' }],
        ['another lore budget', { loreBudget: 3000 }],
        ['another pick limit', { pickLimit: 6 }],
        ['another model', { models: 'Jev · gemini-decision-1' }],
        ['a changed setting', { settings: { lorebase_accuracy: 'fast', lorebase_lore_budget_tokens: 4000, search_piece_tokens: 256 } }],
        ['an edited entry', { books: [{ ...BOOKS[0], entries: [{ ...BOOKS[0].entries[0], content: 'The lighthouse, now dark.' }] }] }],
        ['a moved entry', { books: [{ ...BOOKS[0], entries: [{ ...BOOKS[0].entries[0], position: 4 }] }] }],
        ['new keys', { books: [{ ...BOOKS[0], keysByUid: { 1: ['lighthouse'] } }] }],
        ['a new description', { books: [{ ...BOOKS[0], descriptionsByUid: { 1: 'The lighthouse.' } }] }],
        ['another entry selected', { books: [{ ...BOOKS[0], entries: [...BOOKS[0].entries, { uid: 2, comment: 'Keeper Orrin', content: 'The keeper.' }] }] }],
    ])('is not reused after %s', (_, change) => {
        keep();
        expect(reusablePick(pickReuseKey(inputs(change)))).toBeNull();
    });

    it('is reused when only an object setting changed, as the books and models stand for what it reads of them', () => {
        keep();
        expect(reusablePick(pickReuseKey(inputs({ settings: { lorebase_accuracy: 'fast', lorebase_lore_budget_tokens: 4000, profiles: { a: 2 } } })))).toBe(lore);
    });
});

describe('a reused pick', () => {
    it('is marked as reused, with no time of its own and no prompt tokens', () => {
        const reused = reusedLore({ ...lore, search: { seats: 100, poolCount: 100, seconds: 1.3 }, pickTokens: { prompt: 23212, cached: 18257 } });
        expect(reused).toMatchObject({
            isReused: true, pickSeconds: null, pickTokens: null, search: { seats: 100, poolCount: 100, seconds: null }, picks: lore.picks, sentPicks: lore.sentPicks,
        });
    });

    it('keeps no search on High Accuracy, which has none', () => {
        expect(reusedLore({ ...lore, search: undefined }).search).toBeUndefined();
    });
});
