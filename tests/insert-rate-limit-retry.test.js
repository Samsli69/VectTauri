/**
 * A rate limit on an insert (src/features/vector-backend/vector-api.js): the hedge race hands the provider's 429 to
 * insertVectorItems' retry (RETRY_CONFIG), which waits 5s, 8s and 8s between its 4 attempts, one request each, so a
 * limit that passes within the waits lets the insert through, and one that lasts ends as the provider's own error,
 * which the EventBase coordinator's insert retry takes again.
 *
 * Isolation: as in insert-request-batching.test.js, the ST import graph is stubbed and the embedding API rate
 * limiter's execute is a pass-through.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../../script.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../../../../extensions.js', () => ({ extension_settings: { vecttauri: {} }, modules: [] }));
vi.mock('../../../../secrets.js', () => ({ secret_state: {}, SECRET_KEYS: {}, findSecret: vi.fn(), writeSecret: vi.fn() }));
vi.mock('../../../../textgen-settings.js', () => ({ textgen_types: {}, textgenerationwebui_settings: {} }));
vi.mock('../../../../openai.js', () => ({ oai_settings: {} }));
vi.mock('../src/features/vector-backend/backend-registry.js', () => ({
    getBackend: vi.fn(), getBackendForCollection: vi.fn(), invalidateBackendHealth: vi.fn(),
    recordQuery: vi.fn(), recordInsert: vi.fn(), recordDelete: vi.fn(), recordError: vi.fn(),
}));
vi.mock('../src/sillytavern/log.js', () => ({
    log: new Proxy({}, { get: () => () => {} }),
}));

const { insertVectorItems, getQueryVector } = await import('../src/features/vector-backend/vector-api.js');
const { clearEmbeddingCache } = await import('../src/features/vector-backend/embedding-cache.js');
const { parseRetryAfterMs, retryAfterMsOf } = await import('../src/shared/retry.js');
const { CallQueue } = await import('../src/shared/call-queue.js');
const { getBackend } = await import('../src/features/vector-backend/backend-registry.js');
const {
    INSERT_ATTEMPT_BUDGET, createInsertAttemptBudget, createInsertAttemptBudgetPool, insertAttemptBudgetOf, withInsertAttemptBudget,
} = await import('../src/shared/insert-attempt-budget.js');

/** A Custom embedding profile with the hedge on, as an install has it. */
const SETTINGS = {
    insert_batch_size: 50,
    rate_limit_calls: 60,
    rate_limit_interval: 60,
    vector_hedge_after_ms: 15000,
    embedding_provider: 'custom',
};

const items = [{ text: 'first event', hash: 1 }, { text: 'second event', hash: 2 }];

const rateLimit = () => new Error('[Qdrant] Failed to insert 2 vectors into c: 500 Internal Server Error - {"error":"Custom embedding: 429 Too Many Requests (the server is busy or hit a rate limit)"}');

let backend;
let queueRun;

beforeEach(() => {
    vi.useFakeTimers();
    backend = { insertVectorItems: vi.fn() };
    getBackend.mockResolvedValue(backend);
    queueRun = vi.spyOn(CallQueue.prototype, 'run').mockImplementation(call => call());
});

afterEach(() => {
    queueRun.mockRestore();
    vi.useRealTimers();
});

describe('insertVectorItems — a rate limit', () => {
    it('waits before each new attempt, one request at a time, and goes through once the limit passes', async () => {
        backend.insertVectorItems.mockRejectedValueOnce(rateLimit()).mockRejectedValueOnce(rateLimit()).mockResolvedValue(undefined);

        const insert = insertVectorItems('collection', items, SETTINGS);
        await vi.advanceTimersByTimeAsync(0);
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(4999);
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(2);

        await vi.advanceTimersByTimeAsync(8000);
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(3);
        await expect(insert).resolves.toBeUndefined();
    });

    it('honors a provider Retry-After instead of its own shorter backoff', async () => {
        const rateLimited = Object.assign(rateLimit(), { headers: { 'Retry-After': '10' } });
        backend.insertVectorItems.mockRejectedValueOnce(rateLimited).mockResolvedValue(undefined);

        const insert = insertVectorItems('collection', items, SETTINGS);
        await vi.advanceTimersByTimeAsync(0);
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(1);

        // The plain backoff would retry at 5s and cap at 8s; the provider asked for 10s.
        await vi.advanceTimersByTimeAsync(9999);
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(2);
        await expect(insert).resolves.toBeUndefined();
    });

    it('ends as the provider\'s own error, not hedge-fatal, when the limit outlasts its 4 attempts', async () => {
        backend.insertVectorItems.mockImplementation(async () => { throw rateLimit(); });

        const outcome = insertVectorItems('collection', items, SETTINGS).then(() => 'resolved', error => error);
        await vi.advanceTimersByTimeAsync(5000 + 8000 + 8000);

        const error = await outcome;
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(4);
        expect(error.message).toContain('429 Too Many Requests');
        expect(error.isHedgeFatal).toBeUndefined();
    });
});

describe('insertVectorItems — failures a retry cannot change', () => {
    const refused = () => new Error('[Qdrant] Failed to insert 2 vectors into c: 502 Bad Gateway - {"error":"OpenRouter: 401 Unauthorized (the server refused the API key)"}');

    it('stops at once on a 401 wrapped in a 502, with one request', async () => {
        const error = refused();
        backend.insertVectorItems.mockRejectedValue(error);
        const insert = insertVectorItems('collection', items, SETTINGS).then(() => 'resolved', (e) => e);

        await vi.advanceTimersByTimeAsync(0);
        expect(await insert).toBe(error);
        await vi.advanceTimersByTimeAsync(30000);
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(1);
    });

    it('stops at once on a 400 Bad Request, with one request', async () => {
        const error = new Error('[Qdrant] Failed to insert 2 vectors into c: 400 Bad Request - {"error":"invalid request"}');
        backend.insertVectorItems.mockRejectedValue(error);
        const insert = insertVectorItems('collection', items, SETTINGS).then(() => 'resolved', (e) => e);

        await vi.advanceTimersByTimeAsync(0);
        expect(await insert).toBe(error);
        await vi.advanceTimersByTimeAsync(30000);
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(1);
    });
});

describe('insertVectorItems — the batch attempt budget', () => {
    const unavailable = () => new Error('[Qdrant] Failed to insert 2 vectors into c: 503 Service Unavailable - {"error":"upstream busy"}');

    // 4 retry rounds × 4 hedge attempts used to be 16 requests for one batch; the budget caps the batch at 6.
    it('bounds a 503 outage to six real requests, hedge copies included', async () => {
        backend.insertVectorItems.mockImplementation(async () => { throw unavailable(); });
        const insert = insertVectorItems('collection', items, SETTINGS).then(() => 'resolved', (error) => error);

        await vi.advanceTimersByTimeAsync(0);
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(4); // primary + 3 hedges, fired early within the budget
        await vi.advanceTimersByTimeAsync(4999);
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(4);
        await vi.advanceTimersByTimeAsync(1);
        const error = await insert;

        expect(backend.insertVectorItems).toHaveBeenCalledTimes(6);
        expect(INSERT_ATTEMPT_BUDGET).toBe(6);
        expect(error.message).toContain('503 Service Unavailable');
        expect(error.isHedgeFatal).toBeUndefined();
    });

    it('keeps a 503 retryable with the hedge off, within the same budget', async () => {
        backend.insertVectorItems.mockImplementation(async () => { throw unavailable(); });
        const insert = insertVectorItems('collection', items, { ...SETTINGS, vector_hedge_after_ms: 0 }).then(() => 'resolved', (error) => error);

        await vi.advanceTimersByTimeAsync(5000 + 8000 + 8000);
        const error = await insert;
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(4);
        expect(error.message).toContain('503 Service Unavailable');
    });

    it('honours a budget shared by the caller, spending it across retry rounds and hedges', async () => {
        const budget = createInsertAttemptBudget(2);
        backend.insertVectorItems.mockImplementation(async () => { throw unavailable(); });
        const insert = insertVectorItems('collection', items, withInsertAttemptBudget(SETTINGS, budget)).then(() => 'resolved', (error) => error);

        await vi.advanceTimersByTimeAsync(0);
        const error = await insert;
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(2); // primary + hedge 1; the budget stops the rest
        expect(error.message).toContain('503 Service Unavailable');
        expect(budget.used).toBe(2);
        expect(insertAttemptBudgetOf(SETTINGS)).toBeNull();
    });

    // The budget belongs to one batch: after a failed batch, the next one starts with its full allowance again.
    it('gives a later batch a fresh budget after a failed one spent its own', async () => {
        backend.insertVectorItems.mockImplementation(async () => { throw unavailable(); });

        const first = insertVectorItems('collection', items, SETTINGS).then(() => 'resolved', (error) => error);
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(5000);
        expect((await first).message).toContain('503 Service Unavailable');
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(6);

        backend.insertVectorItems.mockReset().mockResolvedValue(undefined);
        await expect(insertVectorItems('collection', items, SETTINGS)).resolves.toBeUndefined();
        expect(backend.insertVectorItems).toHaveBeenCalledTimes(1);
    });

    it('allows six real attempts by default, counting each one and refusing the seventh', () => {
        const budget = createInsertAttemptBudget();
        expect(budget.limit).toBe(6);
        expect(INSERT_ATTEMPT_BUDGET).toBe(6);
        expect(Array.from({ length: 6 }, () => budget.take())).toEqual([true, true, true, true, true, true]);
        expect(budget.take()).toBe(false);
        expect(budget.used).toBe(6);
        expect(budget.remaining).toBe(0);
        expect(budget.canTake()).toBe(false);
    });

    it('keeps one budget per insert batch, so a run with several batches never spends another batch\'s allowance', () => {
        const pool = createInsertAttemptBudgetPool();
        expect(pool.limit).toBe(6);
        expect(pool.isExhausted).toBe(false);
        const first = pool.budgetFor(1);
        const second = pool.budgetFor(2);
        expect(pool.budgetFor(1)).toBe(first);
        expect(first).not.toBe(second);

        for (let attempt = 0; attempt < 6; attempt++) expect(first.take()).toBe(true);
        expect(first.take()).toBe(false);
        expect(pool.isExhausted).toBe(true);
        expect(second.remaining).toBe(6); // the batch not yet sent keeps its own six
        expect(pool.used).toBe(6);
        expect(second.take()).toBe(true);
        expect(pool.used).toBe(7);
    });

    it('travels with the settings as a copy, under a symbol no setting loop or body sees', () => {
        const budget = createInsertAttemptBudget(3);
        const settings = withInsertAttemptBudget(SETTINGS, budget);
        expect(insertAttemptBudgetOf(settings)).toBe(budget);
        expect(insertAttemptBudgetOf(SETTINGS)).toBeNull();
        expect(settings).not.toBe(SETTINGS);
        expect(JSON.stringify(settings)).toBe(JSON.stringify(SETTINGS));
        expect(settings.embedding_provider).toBe(SETTINGS.embedding_provider);
        expect(budget.remaining).toBe(3);
        budget.take();
        expect(insertAttemptBudgetOf(settings).remaining).toBe(2);
    });
});

describe('a query embedding and a rate limit — Retry-After', () => {
    it('waits at least the provider\'s Retry-After (2s) before its one retry, not its usual 1s pause', async () => {
        clearEmbeddingCache();
        // The real digest settles on a macrotask the fake clock's pump does not wait for (query-embedding-retry.test.js).
        const digest = vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(new Uint8Array(32).buffer);
        try {
            const rateLimited = Object.assign(new Error('Query embedding failed: 429 Too Many Requests'), { headers: { 'retry-after': '2' } });
            const queryBackend = {
                embedQuery: vi.fn().mockRejectedValueOnce(rateLimited).mockResolvedValueOnce([0.1, 0.2]),
            };

            const vector = getQueryVector(queryBackend, 'who held the lamp during the duel', SETTINGS);
            await vi.advanceTimersByTimeAsync(1999);
            expect(queryBackend.embedQuery).toHaveBeenCalledTimes(1);

            await vi.advanceTimersByTimeAsync(1);
            expect(queryBackend.embedQuery).toHaveBeenCalledTimes(2);
            await expect(vector).resolves.toEqual([0.1, 0.2]);
        } finally {
            digest.mockRestore();
        }
    });
});

describe('parsing a Retry-After', () => {
    const NOW = Date.UTC(2026, 11, 12, 12, 0, 0);

    it('reads delay-seconds and an HTTP date, and caps the wait at 60s', () => {
        expect(parseRetryAfterMs('2', NOW)).toBe(2000);
        expect(parseRetryAfterMs(new Date(NOW + 3000).toUTCString(), NOW)).toBe(3000);
        expect(parseRetryAfterMs('120', NOW)).toBe(60000);
        expect(parseRetryAfterMs(new Date(NOW - 3000).toUTCString(), NOW)).toBe(0);
        expect(parseRetryAfterMs('whenever', NOW)).toBeNull();
    });

    it('finds it on an error\'s headers, a Headers instance, or a ready retryAfterMs', () => {
        expect(retryAfterMsOf(Object.assign(new Error('429'), { headers: { 'Retry-After': '3' } }), NOW)).toBe(3000);
        expect(retryAfterMsOf(Object.assign(new Error('429'), { headers: new Headers({ 'Retry-After': '4' }) }), NOW)).toBe(4000);
        expect(retryAfterMsOf(Object.assign(new Error('429'), { retryAfterMs: 1500 }), NOW)).toBe(1500);
        expect(retryAfterMsOf(new Error('boom'), NOW)).toBeNull();
    });
});
