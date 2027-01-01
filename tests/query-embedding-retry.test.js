/**
 * A failed query embedding is tried once more after a short pause, as a busy
 * provider's 500 or 429 tends to clear within a second, and an immediate retry
 * usually meets the same failure.
 *
 * Isolation: vector-api.js reaches ST modules that don't resolve under vitest,
 * so its import graph is stubbed, as in hedge-scheduling.test.js.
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
vi.mock('../src/sillytavern/log.js', () => ({ log: new Proxy({}, { get: () => () => {} }) }));

const { getQueryVector, QUERY_EMBEDDING_RETRY_PAUSE_MS } = await import('../src/features/vector-backend/vector-api.js');
const { clearEmbeddingCache } = await import('../src/features/vector-backend/embedding-cache.js');
const { throwIfEmbeddingConfigError } = await import('../src/features/embedding/embedding-request-failure.js');

const SETTINGS = { embedding_provider: 'openrouter' };

/** A fixed SHA-256 digest, so the cache's key resolves on a microtask the fake clock's pump always waits for. */
const FIXED_DIGEST = new Uint8Array(32).buffer;

let digest;
beforeEach(() => {
    clearEmbeddingCache();
    // The real SubtleCrypto digest settles on a macrotask the timer pump does not wait for: under load the clock could
    // move before the first embedQuery call and set the retry pause too late. A digest stub keeps every step on microtasks.
    digest = vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(FIXED_DIGEST);
    vi.useFakeTimers({ toFake: ['setTimeout'] });
});
afterEach(() => {
    vi.useRealTimers();
    digest.mockRestore();
});

describe('getQueryVector', () => {
    it('waits a short pause before its one retry', async () => {
        const backend = {
            embedQuery: vi.fn()
                .mockRejectedValueOnce(new Error("Query embedding via 'openrouter' failed: 500"))
                .mockResolvedValueOnce([0.1, 0.2]),
        };

        const vector = getQueryVector(backend, 'who won the duel', SETTINGS);
        await vi.advanceTimersByTimeAsync(QUERY_EMBEDDING_RETRY_PAUSE_MS - 1);
        expect(backend.embedQuery).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(1);
        expect(backend.embedQuery).toHaveBeenCalledTimes(2);
        await expect(vector).resolves.toEqual([0.1, 0.2]);
    });

    it('pauses for about a second', () => {
        expect(QUERY_EMBEDDING_RETRY_PAUSE_MS).toBe(1000);
    });

    it('throws the second failure when the retry fails too', async () => {
        const backend = {
            embedQuery: vi.fn()
                .mockRejectedValueOnce(new Error('first failure'))
                .mockRejectedValueOnce(new Error('second failure')),
        };

        const vector = getQueryVector(backend, 'who won the duel', SETTINGS);
        const outcome = expect(vector).rejects.toThrow('second failure');
        await vi.advanceTimersByTimeAsync(QUERY_EMBEDDING_RETRY_PAUSE_MS);
        await outcome;
        expect(backend.embedQuery).toHaveBeenCalledTimes(2);
    });

    it('does not retry an invalid model', async () => {
        const invalidModel = Object.assign(new Error('model not found'), { code: 'invalid_model_config' });
        const backend = { embedQuery: vi.fn().mockRejectedValue(invalidModel) };

        await expect(getQueryVector(backend, 'who won the duel', SETTINGS)).rejects.toBe(invalidModel);
        expect(backend.embedQuery).toHaveBeenCalledTimes(1);
    });

    // A 401 that Similharity wrapped in a 502 used to be tried twice; a retry meets the same refusal.
    it.each([
        ['401', () => Object.assign(new Error('Query embedding via openrouter failed: 401 Unauthorized'), { status: 401 })],
        ['403', () => new Error('Query embedding via openrouter failed: 403 Forbidden')],
        ['400', () => new Error('Query embedding via openrouter failed: 400 Bad Request')],
        ['401 wrapped in a 502', () => new Error('Query embedding via custom failed: 502 Bad Gateway - {"error":"OpenRouter: 401 Unauthorized"}')],
    ])('does not retry a %s from the embedding request', async (_label, makeFailure) => {
        const failure = makeFailure();
        const backend = { embedQuery: vi.fn().mockRejectedValue(failure) };

        await expect(getQueryVector(backend, 'who won the duel', SETTINGS)).rejects.toBe(failure);
        await vi.advanceTimersByTimeAsync(QUERY_EMBEDDING_RETRY_PAUSE_MS * 2);
        expect(backend.embedQuery).toHaveBeenCalledTimes(1);
    });

    it('still retries a 503 once after its pause', async () => {
        const backend = {
            embedQuery: vi.fn()
                .mockRejectedValueOnce(new Error('Query embedding failed: 503 Service Unavailable'))
                .mockResolvedValueOnce([0.1, 0.2]),
        };

        const vector = getQueryVector(backend, 'who won the duel', SETTINGS);
        await vi.advanceTimersByTimeAsync(QUERY_EMBEDDING_RETRY_PAUSE_MS);
        await expect(vector).resolves.toEqual([0.1, 0.2]);
        expect(backend.embedQuery).toHaveBeenCalledTimes(2);
    });

    it('retries an AbortError its caller did not ask for', async () => {
        const hostAbort = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
        const backend = {
            embedQuery: vi.fn()
                .mockRejectedValueOnce(hostAbort)
                .mockResolvedValueOnce([0.1, 0.2]),
        };

        const vector = getQueryVector(backend, 'who won the duel', SETTINGS);
        await vi.advanceTimersByTimeAsync(QUERY_EMBEDDING_RETRY_PAUSE_MS);
        await expect(vector).resolves.toEqual([0.1, 0.2]);
        expect(backend.embedQuery).toHaveBeenCalledTimes(2);
    });
});

describe('throwIfEmbeddingConfigError — refused embeddings at the source', () => {
    const errorOf = (send) => {
        try {
            send();
            return null;
        } catch (error) {
            return error;
        }
    };

    it('classifies a 401 wrapped in a 502 as invalid_model_config, so no layer retries it', () => {
        const error = errorOf(() => throwIfEmbeddingConfigError(SETTINGS, {
            status: 502,
            responseText: '{"error":"OpenRouter: 401 Unauthorized (the server refused the API key)"}',
        }));
        expect(error).toMatchObject({ code: 'invalid_model_config' });
        expect(error.message).toMatch(/refused the request as unauthorized/);
        expect(error.message).not.toMatch(/profile/);
    });

    it('classifies a plain 401/403 and a refused key named in the text, on any provider', () => {
        for (const [status, responseText] of [
            [401, 'Unauthorized'],
            [403, 'Forbidden'],
            [500, '{"error":"Invalid API Key"}'],
            [502, '{"error":{"message":"User not found."}}'],
        ]) {
            const error = errorOf(() => throwIfEmbeddingConfigError(SETTINGS, { status, responseText }));
            expect(error, `${status} ${responseText}`).toMatchObject({ code: 'invalid_model_config' });
        }
    });

    it('leaves a connection failure and a bad request to their own error, which the retry predicate decides', () => {
        const connection = errorOf(() => throwIfEmbeddingConfigError(SETTINGS, { status: 500, responseText: '{"error":"fetch failed (cause: connect ECONNREFUSED)"}' }));
        expect(connection).toBeNull();
        const badRequest = errorOf(() => throwIfEmbeddingConfigError(SETTINGS, { status: 400, responseText: '{"error":"Bad Request: context too long"}' }));
        expect(badRequest).toBeNull();
    });
});
