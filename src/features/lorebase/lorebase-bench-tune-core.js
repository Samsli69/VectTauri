/**
 * ============================================================================
 * LOREBASE BENCH — TUNE
 * ============================================================================
 * A small grid of Pick limits and Lore budgets around the current settings, for the bench's Tune: one pick per Pick
 * limit and scene, each Lore budget scored from those same picks, as the budget only cuts what a pick sends; and the
 * best point, by F2, the fewer tokens sent on a tie.
 * ============================================================================
 */
import { PICK_LIMIT_MAX, PICK_LIMIT_MIN, pickLimitOf } from './lorebase-pick-core.js';
import {
    LORE_BUDGET_MAX, LORE_BUDGET_MIN, isJevAccuracy, loreBaseAccuracyOf, loreBudgetOf, pickedEntryOf, sentPickOf, wholeEntryTokens, withinLoreBudget,
} from './lorebase-reply-core.js';

/** Why Tune refuses on Accurate and Fast [Jev]: its second Jev call picks the parts of each reply, so re-scoring whole entries would measure the wrong thing. */
export const TUNE_ACCURATE_MESSAGE = 'Tune is not available on Accurate and Fast [Jev]: its second Jev call picks the parts each reply uses, so a whole-entry re-score would measure the wrong thing. Compare Lore budgets with Profile B overrides, or use Tune on Fast and Cheap [Jev] or High Accuracy.';

// The Pick limits tried on each side of the current one, and the step Lore budgets are rounded to, the slider's.
const PICK_LIMIT_STEP = 2;
const LORE_BUDGET_STEP = 500;

const between = (value, least, most) => Math.min(most, Math.max(least, value));
const uniqueSorted = values => [...new Set(values)].sort((a, b) => a - b);

/**
 * The grid around the current settings: on High Accuracy the Pick limit 2 below and above; on a Jev choice (Fast and
 * Cheap [Jev] or Accurate and Fast [Jev]), which reads no Pick limit, the current one alone; and half and twice the Lore
 * budget, rounded to 500; each within its bounds.
 * @param {object} settings - VectFox settings
 * @returns {{accuracy: 'fast'|'accurate'|'high', pickLimits: number[], loreBudgets: number[]}}
 */
export function tuneGrid(settings) {
    const accuracy = loreBaseAccuracyOf(settings.lorebase_accuracy);
    const pickLimit = pickLimitOf(settings.lorebase_pick_limit);
    const loreBudget = loreBudgetOf(settings.lorebase_lore_budget_tokens);
    const pickLimits = isJevAccuracy(accuracy)
        ? [pickLimit]
        : uniqueSorted([pickLimit - PICK_LIMIT_STEP, pickLimit, pickLimit + PICK_LIMIT_STEP].map(value => between(value, PICK_LIMIT_MIN, PICK_LIMIT_MAX)));
    const rounded = value => Math.round(value / LORE_BUDGET_STEP) * LORE_BUDGET_STEP;
    const loreBudgets = uniqueSorted([rounded(loreBudget / 2), loreBudget, rounded(loreBudget * 2)].map(value => between(value, LORE_BUDGET_MIN, LORE_BUDGET_MAX)));
    return { accuracy, pickLimits, loreBudgets };
}

/**
 * How many picks Tune runs: one per Pick limit and scene.
 * @param {{pickLimits: number[]}} grid
 * @param {number} sceneCount
 * @returns {number}
 */
export function tuneCallCount(grid, sceneCount) {
    return grid.pickLimits.length * sceneCount;
}

/**
 * The most model calls Tune makes: one a pick; two on Accurate and Fast [Jev], which asks Jev again about the parts of
 * the best entries (Tune refuses there, but its grid still counts them); and two on High Accuracy with Second look on,
 * which asks the LoreBase model again when the scene names entries the pick left.
 * @param {{accuracy: 'fast'|'accurate'|'high', pickLimits: number[]}} grid
 * @param {number} sceneCount
 * @param {object} settings - VectFox settings
 * @returns {number}
 */
export function tuneModelCallsMost(grid, sceneCount, settings) {
    const perPick = grid.accuracy === 'accurate' || (grid.accuracy === 'high' && settings.lorebase_second_look === true) ? 2 : 1;
    return tuneCallCount(grid, sceneCount) * perPick;
}

/**
 * A pick's lore as it would go in at another Lore budget: its picks in order within it, as a reply fills it (Fast and
 * Cheap [Jev]'s fill stopping at the first that would pass it), with the tokens they send. A failed pick stays failed.
 * @param {{picks: object[], failure: string|null, seconds: number|null}} lore - As the bench scores it
 * @param {Array<{bookName: string, entries: object[]}>} books - The books the pick read
 * @param {number} loreBudget
 * @param {'fast'|'high'} accuracy
 * @returns {{picks: object[], sentPicks: object[], tokensSent: number, seconds: number|null, failure: string|null}}
 */
export function rebudgetedLore(lore, books, loreBudget, accuracy) {
    if (accuracy === 'accurate') throw new Error(TUNE_ACCURATE_MESSAGE);
    if (lore.failure) return { picks: [], sentPicks: [], tokensSent: 0, seconds: lore.seconds, failure: lore.failure };
    const known = lore.picks.filter(pick => books.some(book => book.bookName === pick.bookName && book.entries.some(entry => entry.uid === pick.uid)));
    const tokensOf = pick => wholeEntryTokens(pickedEntryOf(books, pick));
    const sent = withinLoreBudget(known, tokensOf, loreBudget, { shouldStopAtFirstMisfit: accuracy === 'fast' });
    return {
        picks: lore.picks,
        sentPicks: sent.map(pick => sentPickOf(pick, books)),
        tokensSent: sent.reduce((total, pick) => total + tokensOf(pick), 0),
        seconds: lore.seconds,
        failure: null,
    };
}

/**
 * The best point: the highest F2, the fewer tokens sent on a tie; null when no point has an F2. A point whose every
 * scene failed measured nothing, so it is never the best.
 * @param {Array<{pickLimit: number, loreBudget: number, aggregate: {f2: number|null, avgTokensSent: number|null,
 *   failedScenes?: number, sceneCount?: number}}>} points
 * @returns {object|null}
 */
export function bestTunePoint(points) {
    const scored = points.filter(({ aggregate }) => Number.isFinite(aggregate.f2) && !(aggregate.sceneCount > 0 && aggregate.failedScenes === aggregate.sceneCount));
    if (!scored.length) return null;
    return scored.reduce((best, point) => {
        const delta = point.aggregate.f2 - best.aggregate.f2;
        if (Math.abs(delta) > 1e-9) return delta > 0 ? point : best;
        return (point.aggregate.avgTokensSent ?? Infinity) < (best.aggregate.avgTokensSent ?? Infinity) ? point : best;
    });
}
