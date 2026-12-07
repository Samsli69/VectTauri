/**
 * The exact embedding cache: one vector per text, provider, model and dimension; concurrent requests share one call;
 * the LRU stays at its bound; clearing forgets everything.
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
        });

        // The oldest five left the cache: text 0 is embedded again.
        await embeddingsFromCacheOr(['text 0'], IDENTITY, embed);
        expect(calls).toBe(total + 1);

        // The newest is still here.
        await embeddingsFromCacheOr([`text ${total - 1}`], IDENTITY, embed);
        expect(calls).toBe(total + 1);
    });
});
