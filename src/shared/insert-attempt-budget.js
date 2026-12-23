/**
 * How many real insert requests one insert batch may send, counted over every layer that used to retry it on its own:
 * the vector API's retry rounds, each hedge copy, and EventBase's insert batch retry. A failed provider or database
 * could otherwise stack workflow × API × hedge (3 × 4 × 4 = 48 requests for one batch); the budget keeps that worst
 * case small (6 by default), hedge copies included.
 *
 * Pure, with no imports, so the counter can be tested on its own. A counter is created for a batch by EventBase's
 * insert retry (which shares it with the API through the settings object, `withInsertAttemptBudget`) or by the vector
 * API for one of its own batches when no caller supplied one. Only a real request takes a unit: a layer that finds the
 * budget spent sends nothing.
 */

/** Real insert requests one batch may send: its retries, EventBase's retry and the hedge included. */
export const INSERT_ATTEMPT_BUDGET = 6;

/** The key the budget travels under on the settings object; a symbol, so no request body or setting loop sees it. */
const BUDGET_KEY = Symbol.for('vecttauri.insert-attempt-budget.v1');

/** A usable positive attempt count, the default for anything else. */
function capOf(limit) {
    return Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : INSERT_ATTEMPT_BUDGET;
}

/**
 * A counter of real attempts, consumed by `take()` once per request actually sent.
 * @param {number} [limit=INSERT_ATTEMPT_BUDGET] - Real attempts allowed
 * @returns {{limit: number, used: number, remaining: number, canTake: () => boolean, take: () => boolean}}
 */
export function createInsertAttemptBudget(limit = INSERT_ATTEMPT_BUDGET) {
    const cap = capOf(limit);
    let used = 0;
    return {
        get limit() { return cap; },
        get used() { return used; },
        get remaining() { return Math.max(0, cap - used); },
        /** Whether a real attempt is still allowed, without consuming it. */
        canTake() { return used < cap; },
        /** Consume one attempt; false when the budget is spent and nothing may be sent. */
        take() {
            if (used >= cap) return false;
            used++;
            return true;
        },
    };
}

/**
 * One budget per insert batch (the vector API's batch of `insert_batch_size` items), kept together so EventBase's
 * insert retry can hand the same budgets to the vector API on every round: a batch's own retries and hedges share its
 * six requests, and the next batch starts with its own six. A multi-batch run (a local provider sends one item per
 * request) therefore never spends the allowance of batches it has not reached.
 *
 * @param {number} [limit=INSERT_ATTEMPT_BUDGET]
 * @returns {{limit: number, used: number, isExhausted: boolean, budgetFor: (batchIndex: number) => ReturnType<typeof createInsertAttemptBudget>}}
 */
export function createInsertAttemptBudgetPool(limit = INSERT_ATTEMPT_BUDGET) {
    const cap = capOf(limit);
    /** @type {Map<number, ReturnType<typeof createInsertAttemptBudget>>} */
    const budgets = new Map();
    return {
        get limit() { return cap; },
        /** Real requests taken over every batch of the pool. */
        get used() { return [...budgets.values()].reduce((total, budget) => total + budget.used, 0); },
        /** Whether any batch has spent its allowance, so another round of EventBase's retry would send nothing for it. */
        get isExhausted() { return [...budgets.values()].some(budget => !budget.canTake()); },
        /** The budget of one insert batch, created on first sight and kept for the run's later rounds. */
        budgetFor(batchIndex) {
            if (!budgets.has(batchIndex)) budgets.set(batchIndex, createInsertAttemptBudget(cap));
            return budgets.get(batchIndex);
        },
    };
}

/**
 * The settings a caller hands down with its batch's budget attached, as a copy so the caller's own settings stay
 * untouched.
 * @param {object} settings
 * @param {ReturnType<typeof createInsertAttemptBudget>|ReturnType<typeof createInsertAttemptBudgetPool>} budget - A
 *   batch's budget, or the run's pool of them
 * @returns {object}
 */
export function withInsertAttemptBudget(settings, budget) {
    return { ...settings, [BUDGET_KEY]: budget };
}

/**
 * The budget (or pool of budgets) a caller attached to its settings, or null for a batch that gets one of its own.
 * @param {object} settings
 * @returns {ReturnType<typeof createInsertAttemptBudget>|ReturnType<typeof createInsertAttemptBudgetPool>|null}
 */
export function insertAttemptBudgetOf(settings) {
    return settings?.[BUDGET_KEY] ?? null;
}

/**
 * The failure an attempt refused by a spent budget reports when no real failure came before it.
 * @param {ReturnType<typeof createInsertAttemptBudget>} budget
 * @returns {Error}
 */
export function insertAttemptBudgetExhaustedError(budget) {
    return Object.assign(
        new Error(`Insert attempt budget spent (${budget.used}/${budget.limit} attempts).`),
        { isInsertAttemptBudgetExhausted: true },
    );
}
