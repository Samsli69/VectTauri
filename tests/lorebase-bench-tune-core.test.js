/**
 * The LoreBase bench's Tune (src/features/lorebase/lorebase-bench-tune-core.js): a small grid of Pick limits and Lore
 * budgets around the current ones, a pick per Pick limit and scene, each Lore budget scored from those same picks, and
 * the best point by F2, the fewer tokens on a tie.
 */
import { describe, expect, it } from 'vitest';
import { TUNE_ACCURATE_MESSAGE, bestTunePoint, rebudgetedLore, tuneCallCount, tuneGrid, tuneModelCallsMost } from '../src/features/lorebase/lorebase-bench-tune-core.js';
import { jevPicks } from '../src/features/lorebase/lorebase-jev-core.js';
import { pickedEntryOf, wholeEntryTokens } from '../src/features/lorebase/lorebase-reply-core.js';

describe('the grid', () => {
    it('tries the Pick limit 2 below and above, and half and twice the Lore budget, on High Accuracy, within their bounds', () => {
        expect(tuneGrid({ lorebase_accuracy: 'high', lorebase_pick_limit: 6, lorebase_lore_budget_tokens: 4000 }))
            .toEqual({ accuracy: 'high', pickLimits: [4, 6, 8], loreBudgets: [2000, 4000, 8000] });
        expect(tuneGrid({ lorebase_accuracy: 'high', lorebase_pick_limit: 12, lorebase_lore_budget_tokens: 9000 }))
            .toEqual({ accuracy: 'high', pickLimits: [10, 12], loreBudgets: [4500, 9000, 12000] });
        expect(tuneGrid({ lorebase_accuracy: 'high', lorebase_pick_limit: 1, lorebase_lore_budget_tokens: 1000 }))
            .toEqual({ accuracy: 'high', pickLimits: [1, 3], loreBudgets: [1000, 2000] });
    });

    it('tries no Pick limit on Fast and Cheap [Jev], which reads none', () => {
        expect(tuneGrid({ lorebase_accuracy: 'fast', lorebase_pick_limit: 6, lorebase_lore_budget_tokens: 4000 }))
            .toEqual({ accuracy: 'fast', pickLimits: [6], loreBudgets: [2000, 4000, 8000] });
    });

    it('tries no Pick limit on Accurate and Fast [Jev] either, which reads none', () => {
        const grid = tuneGrid({ lorebase_accuracy: 'accurate', lorebase_pick_limit: 6, lorebase_lore_budget_tokens: 4000 });
        expect(grid).toEqual({ accuracy: 'accurate', pickLimits: [6], loreBudgets: [2000, 4000, 8000] });
        expect(tuneCallCount(grid, 20)).toBe(20);
    });

    it("counts up to two model calls a pick when High Accuracy's Second look is on, else one", () => {
        const grid = { accuracy: 'high', pickLimits: [4, 6, 8], loreBudgets: [2000, 4000, 8000] };
        expect(tuneModelCallsMost(grid, 20, { lorebase_second_look: true })).toBe(120);
        expect(tuneModelCallsMost(grid, 20, { lorebase_second_look: false })).toBe(60);
        expect(tuneModelCallsMost({ ...grid, accuracy: 'fast', pickLimits: [6] }, 20, { lorebase_second_look: true })).toBe(20);
    });

    it('counts two Jev calls a pick on Accurate and Fast [Jev]: the rating and its rating of the parts', () => {
        expect(tuneModelCallsMost({ accuracy: 'accurate', pickLimits: [6], loreBudgets: [2000, 4000, 8000] }, 20, { lorebase_second_look: true })).toBe(40);
    });

    it('costs one pick per Pick limit and scene: the Lore budgets need none', () => {
        expect(tuneCallCount({ pickLimits: [4, 6, 8], loreBudgets: [2000, 4000, 8000] }, 20)).toBe(60);
    });
});

describe('a Lore budget scored from the same picks', () => {
    const books = [{ bookName: 'Harbor Atlas', entries: [
        { uid: 0, content: 'word '.repeat(400) }, { uid: 1, content: 'word '.repeat(400) }, { uid: 2, content: 'short' },
    ] }];
    const lore = { picks: [0, 1, 2].map(uid => ({ bookName: 'Harbor Atlas', uid, title: `E${uid}` })), failure: null, seconds: 1 };

    it('sends the picks in order within it, skipping one that would pass it on High Accuracy and stopping there on Fast', () => {
        const small = rebudgetedLore(lore, books, 600, 'high');
        expect(small.sentPicks.map(pick => pick.uid)).toEqual([0, 2]);
        expect(small.tokensSent).toBeGreaterThan(0);
        expect(rebudgetedLore(lore, books, 600, 'fast').sentPicks.map(pick => pick.uid)).toEqual([0]);
        expect(rebudgetedLore(lore, books, 12000, 'high').sentPicks).toHaveLength(3);
    });

    it("sends at a smaller budget what Jev itself would pick at it, from Jev's picks at the widest", () => {
        const contents = [0, 1, 2].map(uid => ({ number: uid + 1, bookName: 'Harbor Atlas', uid, title: `E${uid}`, keys: [] }));
        const yes = { e1: 0.9, e2: 0.8, e3: 0.7 };
        const tokensOf = pick => wholeEntryTokens(pickedEntryOf(books, pick));
        const widest = { picks: jevPicks(yes, contents, tokensOf, 12000), failure: null, seconds: 1 };
        for (const budget of [600, 1000, 12000]) {
            expect(rebudgetedLore(widest, books, budget, 'fast').sentPicks.map(pick => pick.uid))
                .toEqual(jevPicks(yes, contents, tokensOf, budget).map(pick => pick.uid));
        }
    });

    it('keeps a failed pick failed', () => {
        const failed = { picks: [], failure: 'no answer', seconds: null };
        expect(rebudgetedLore(failed, books, 4000, 'high')).toMatchObject({ sentPicks: [], failure: 'no answer' });
    });

    it('refuses to re-score Accurate and Fast [Jev] picks as whole entries, naming Tune', () => {
        expect(() => rebudgetedLore(lore, books, 600, 'accurate')).toThrow(TUNE_ACCURATE_MESSAGE);
        expect(TUNE_ACCURATE_MESSAGE).toContain('Tune is not available on Accurate and Fast [Jev]');
    });
});

describe('the best point', () => {
    it('is the highest F2, the fewer tokens sent on a tie, and none when no point scored', () => {
        const point = (pickLimit, loreBudget, f2, avgTokensSent) => ({ pickLimit, loreBudget, aggregate: { f2, avgTokensSent } });
        expect(bestTunePoint([point(4, 2000, 0.5, 900), point(6, 4000, 0.7, 2100), point(8, 4000, 0.7, 1800)])).toMatchObject({ pickLimit: 8 });
        expect(bestTunePoint([point(4, 2000, null, null)])).toBeNull();
    });

    it('is never a point whose every scene failed, which scored nothing', () => {
        const point = (pickLimit, f2, failedScenes) => ({ pickLimit, loreBudget: 2000, aggregate: { f2, avgTokensSent: 0, failedScenes, sceneCount: 3 } });
        expect(bestTunePoint([point(4, 0, 3), point(6, 0, 0)])).toMatchObject({ pickLimit: 6 });
        expect(bestTunePoint([point(4, 0, 3)])).toBeNull();
        expect(bestTunePoint([point(4, 0.4, 2)])).toMatchObject({ pickLimit: 4 });
    });
});
