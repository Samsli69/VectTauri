/**
 * The exact embedding cache: one vector per text, provider, model and dimension; concurrent requests share one call;
 * the LRU stays at its bound; clearing forgets everything; session counters count texts (requested, hits, shared,
 * misses, bypassed, evictions) and reset cleanly.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/sillytavern/log.js', () => ({
    log: { verbose: vi.fn(), warn: vi.fn(), lifecycle: vi.fn(), trace: vi.fn(), enabled: () => false },
}));

import {
    EMBEDDING_CACHE_MAX_ENTRIES,
    clearEmbeddingCache,
    embeddingCacheKey,
    embeddingCacheStats,
    embeddingFromCacheOr,
    embeddingsFromCacheOr,
    hashEmbeddingText,
    resetEmbeddingCacheCounters,
} from '../src/features/vector-backend/embedding-cache.js';

const IDENTITY = { provider: 'openrouter', model: 'embed-model' };

beforeEach(() => clearEmbeddingCache());

describe('hashEmbeddingText', () => {
    it('is the SHA-256 of the trimmed text', async () => {
        expect(await hashEmbeddingText('  abc  '))
            .toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    });
});

describe('embeddingCacheKey', () => {
    it('names the provider, the model, the dimension and the text digest', () => {
        const key = embeddingCacheKey('openrouter', 'embed-model', 768, 'abc123');
        expect(key).not.toBe(embeddingCacheKey('openrouter', 'embed-model', 1024, 'abc123'));
        expect(key).not.toBe(embeddingCacheKey('openrouter', 'other-model', 768, 'abc123'));
        expect(key).not.toBe(embeddingCacheKey('ollama', 'embed-model', 768, 'abc123'));
        expect(key).not.toBe(embeddingCacheKey('openrouter', 'embed-model', 768, 'abc124'));
    });
});

describe('embeddingFromCacheOr', () => {
    it('serves the same text, provider and model from the cache after one call', async () => {
        const embed = vi.fn(async () => [1, 2, 3]);

        const first = await embeddingFromCacheOr('hello', IDENTITY, embed);
        const second = await embeddingFromCacheOr('  hello  ', IDENTITY, embed);

        expect(first).toEqual([1, 2, 3]);
        expect(second).toEqual(first);
        expect(embed).toHaveBeenCalledTimes(1);
    });

    it('misses on another text, model or provider and never returns the wrong vector', async () => {
        let call = 0;
        const embed = vi.fn(async () => [++call]);

        await embeddingFromCacheOr('hello', IDENTITY, embed);
        await embeddingFromCacheOr('hello!', IDENTITY, embed);
        await embeddingFromCacheOr('hello', { ...IDENTITY, model: 'other-model' }, embed);
        await embeddingFromCacheOr('hello', { ...IDENTITY, provider: 'ollama' }, embed);

        expect(embed).toHaveBeenCalledTimes(4);
        const nearMatch = await embeddingFromCacheOr('hello!', IDENTITY, embed);
        expect(nearMatch).toEqual([2]);
    });

    it('shares one in-flight request between concurrent calls for one text', async () => {
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        const embed = vi.fn(() => gate.then(() => [0.5, 0.25]));

        const first = embeddingFromCacheOr('the same search', IDENTITY, embed);
        const second = embeddingFromCacheOr('the same search', IDENTITY, embed);
        await vi.waitFor(() => expect(embed).toHaveBeenCalledTimes(1));

        release();
        await expect(Promise.all([first, second])).resolves.toEqual([[0.5, 0.25], [0.5, 0.25]]);
        expect(embed).toHaveBeenCalledTimes(1);
    });

    it('starts a request of its own for a text whose request was just cancelled', async () => {
        const controller = new AbortController();
        // A request that learns of its cancellation late, as a fetch does: the flight is still there when the next caller asks.
        const cancelled = vi.fn((texts, signal) => new Promise((_, reject) => {
            signal.addEventListener('abort', () => setTimeout(() => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), 20));
        }));
        const first = embeddingsFromCacheOr(['shared text'], IDENTITY, cancelled, { signal: controller.signal });
        await vi.waitFor(() => expect(cancelled).toHaveBeenCalledTimes(1));
        controller.abort();
        await expect(first).rejects.toMatchObject({ name: 'AbortError' });

        const fresh = vi.fn(async texts => texts.map(() => [1, 2, 3]));
        await expect(embeddingsFromCacheOr(['shared text'], IDENTITY, fresh)).resolves.toEqual([[1, 2, 3]]);
        expect(fresh).toHaveBeenCalledTimes(1);
    });

    it('does not cache a null vector, which a server-side backend returns', async () => {
        const embed = vi.fn(async () => null);

        expect(await embeddingFromCacheOr('hello', IDENTITY, embed)).toBeNull();
        expect(await embeddingFromCacheOr('hello', IDENTITY, embed)).toBeNull();
        expect(embed).toHaveBeenCalledTimes(2);
    });

    it('is cleared on request', async () => {
        const embed = vi.fn(async () => [1, 2]);

        await embeddingFromCacheOr('hello', IDENTITY, embed);
        clearEmbeddingCache();
        expect(embeddingCacheStats().size).toBe(0);
        await embeddingFromCacheOr('hello', IDENTITY, embed);

        expect(embed).toHaveBeenCalledTimes(2);
    });
});

describe('embeddingsFromCacheOr', () => {
    it('asks once for the unique missing texts of a batch, duplicates included', async () => {
        const embed = vi.fn(async texts => texts.map(text => [text.length]));

        const vectors = await embeddingsFromCacheOr(['same', 'same', 'other'], IDENTITY, embed);

        expect(vectors).toEqual([[4], [4], [5]]);
        expect(embed).toHaveBeenCalledTimes(1);
        expect(embed.mock.calls[0][0]).toEqual(['same', 'other']);
    });

    it('keeps a near-match out: each text gets the vector embedded for it', async () => {
        const first = await embeddingsFromCacheOr(['the cat sat'], IDENTITY, texts => texts.map(() => [1, 1]));
        const second = await embeddingsFromCacheOr(['the cat sat.'], IDENTITY, texts => texts.map(() => [2, 2]));

        expect(first).toEqual([[1, 1]]);
        expect(second).toEqual([[2, 2]]);
        expect(embeddingCacheStats()).toMatchObject({ requested: 2, hits: 0, shared: 0, misses: 2, bypassed: 0 });
    });

    it('stays at its bound, evicting the least recently used entry', async () => {
        let calls = 0;
        const embed = vi.fn(async texts => texts.map(() => [++calls]));
        const total = EMBEDDING_CACHE_MAX_ENTRIES + 5;

        for (let index = 0; index < total; index++) {
            await embeddingsFromCacheOr([`text ${index}`], IDENTITY, embed);
        }

        expect(embeddingCacheStats()).toEqual({
            size: EMBEDDING_CACHE_MAX_ENTRIES,
            max: EMBEDDING_CACHE_MAX_ENTRIES,
            inFlight: 0,
            requested: total,
            hits: 0,
            shared: 0,
            misses: total,
            bypassed: 0,
            evictions: 5,
        });

        // The oldest five left the cache: text 0 is embedded again.
        await embeddingsFromCacheOr(['text 0'], IDENTITY, embed);
        expect(calls).toBe(total + 1);

        // The newest is still here.
        await embeddingsFromCacheOr([`text ${total - 1}`], IDENTITY, embed);
        expect(calls).toBe(total + 1);
        expect(embeddingCacheStats()).toMatchObject({ requested: total + 2, hits: 1, misses: total + 1, evictions: 6 });
    });
});

describe('batch item isolation: only a real 400 about an over-long input splits the batch', () => {
    it('isolates the too-long text of a 400 and keeps the other texts cached', async () => {
        const embed = vi.fn(async texts => {
            if (texts.length > 1) throw Object.assign(new Error('400 Bad Request: maximum context length exceeded'), { status: 400 });
            if (texts[0] === 'bad') throw Object.assign(new Error('400 Bad Request: input is too long'), { status: 400 });
            return [[0.1, 0.9]];
        });

        await expect(embeddingsFromCacheOr(['good', 'bad'], IDENTITY, embed)).rejects.toThrow('input is too long');
        expect(embed.mock.calls.map(call => call[0])).toEqual([['good', 'bad'], ['good'], ['bad']]);

        embed.mockClear();
        await expect(embeddingsFromCacheOr(['good'], IDENTITY, embed)).resolves.toEqual([[0.1, 0.9]]);
        expect(embed).not.toHaveBeenCalled();
    });

    it('isolates a provider 400 that the built-in transport wraps in its own 502', async () => {
        const wrapped = new Error('Query embedding via \'openrouter\' failed: 502 Bad Gateway - {"error":"batch-embeddings: OpenRouter embedding: 400 Bad Request (the server says the input is too long)"}');
        const embed = vi.fn(async texts => {
            if (texts.length > 1 || texts[0] === 'bad') throw wrapped;
            return [[0.5, 0.5]];
        });

        await expect(embeddingsFromCacheOr(['good', 'bad'], IDENTITY, embed)).rejects.toBe(wrapped);
        expect(embed.mock.calls.map(call => call[0])).toEqual([['good', 'bad'], ['good'], ['bad']]);
    });

    it.each([
        ['a 429 quota error that names tokens and input', Object.assign(new Error('429 Too Many Requests: tokens per minute limit reached for input'), { status: 429 })],
        ['a 5xx that names context, length and input', Object.assign(new Error('500 Internal Server Error: context deadline exceeded while reading input of that length'), { status: 500 })],
        ['a 502 that names a token limit with no 400', new Error('502 Bad Gateway: token limit exceeded for input')],
        ['a 400 about the setup, not the input', Object.assign(new Error('OpenRouter embedding: the API key is not set.'), { status: 400 })],
    ])('does not split the batch on %s', async (_label, failure) => {
        const embed = vi.fn(async () => { throw failure; });

        await expect(embeddingsFromCacheOr(['one', 'two'], IDENTITY, embed)).rejects.toBe(failure);
        expect(embed).toHaveBeenCalledTimes(1);
        expect(embed.mock.calls[0][0]).toEqual(['one', 'two']);
    });
});

describe('cache counters', () => {
    it('counts each text once as a hit, shared in-flight join, miss or bypass', async () => {
        const embed = vi.fn(async texts => texts.map(text => [text.length]));
        await embeddingsFromCacheOr(['same', 'same', 'other'], IDENTITY, embed);
        expect(embeddingCacheStats()).toMatchObject({
            requested: 3, hits: 0, shared: 1, misses: 2, bypassed: 0, evictions: 0, size: 2,
        });

        await embeddingsFromCacheOr(['same', 'other'], IDENTITY, embed);
        const stats = embeddingCacheStats();
        expect(stats).toMatchObject({ requested: 5, hits: 2, shared: 1, misses: 2, bypassed: 0 });
        expect(stats.hits + stats.shared + stats.misses + stats.bypassed).toBe(stats.requested);
        expect(embed).toHaveBeenCalledTimes(1);
    });

    it('counts a text with no digest as bypassed, never as a miss', async () => {
        vi.stubGlobal('crypto', {});
        try {
            // embeddingFromCacheOr hands its embed callback the batch signal, not texts: this callback returns one vector.
            const embed = vi.fn(async () => [1, 2]);
            await expect(embeddingFromCacheOr('no digest here', IDENTITY, embed)).resolves.toEqual([1, 2]);
            await expect(embeddingFromCacheOr('no digest here', IDENTITY, embed)).resolves.toEqual([1, 2]);
            expect(embeddingCacheStats()).toMatchObject({
                size: 0, requested: 2, hits: 0, shared: 0, misses: 0, bypassed: 2, evictions: 0,
            });
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('resets its counters on request without dropping cached vectors, and with a full clear', async () => {
        const embed = vi.fn(async () => [1, 2]);
        await embeddingFromCacheOr('hello', IDENTITY, embed);
        await embeddingFromCacheOr('hello', IDENTITY, embed);
        expect(embeddingCacheStats()).toMatchObject({ size: 1, requested: 2, hits: 1, misses: 1 });

        resetEmbeddingCacheCounters();
        expect(embeddingCacheStats()).toMatchObject({
            size: 1, requested: 0, hits: 0, shared: 0, misses: 0, bypassed: 0, evictions: 0,
        });
        // The warm entry is still served, counted as the first hit since the reset.
        await embeddingFromCacheOr('hello', IDENTITY, embed);
        expect(embed).toHaveBeenCalledTimes(1);
        expect(embeddingCacheStats()).toMatchObject({ requested: 1, hits: 1, misses: 0 });

        clearEmbeddingCache();
        expect(embeddingCacheStats()).toMatchObject({
            size: 0, requested: 0, hits: 0, shared: 0, misses: 0, bypassed: 0, evictions: 0,
        });
    });
});
