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
