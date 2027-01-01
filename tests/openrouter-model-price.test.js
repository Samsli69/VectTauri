/**
 * OpenRouter's public model list, read for a model's price (src/features/llm-provider/openrouter-model-price.js): one
 * document for every model, so a successful read is kept for ten minutes and concurrent callers share one request; a
 * failed read is not kept, so the next price display tries again.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const warnSpy = vi.hoisted(() => vi.fn());
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: warnSpy } }));

const {
    OPENROUTER_CATALOGUE_TTL_MS,
    readOpenRouterCatalogue,
    readOpenRouterModelPrice,
    resetOpenRouterCatalogueCache,
} = await import('../src/features/llm-provider/openrouter-model-price.js');

const LUNA = 'openai/gpt-6-luna';
const HARBOR = 'openai/gpt-6-harbor';
const CATALOGUE = [
    { id: LUNA, pricing: { prompt: '0.0000001', completion: '0.0000005', input_cache_write: '0.000000125' } },
    { id: HARBOR, pricing: { prompt: '0.0000002', completion: '0.0000008' } },
];
const LUNA_PRICE = { input: 0.000000125, output: 0.0000005 };
const HARBOR_PRICE = { input: 0.0000002, output: 0.0000008 };

const ok = data => ({ ok: true, status: 200, json: async () => ({ data }) });

beforeEach(() => {
    resetOpenRouterCatalogueCache();
    warnSpy.mockClear();
    vi.unstubAllGlobals();
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('reading a model price from OpenRouter', () => {
    it('keeps a successful catalogue for later prices, models and callers', async () => {
        const fetchMock = vi.fn(async () => ok(CATALOGUE));
        vi.stubGlobal('fetch', fetchMock);

        await expect(readOpenRouterModelPrice(LUNA)).resolves.toEqual(LUNA_PRICE);
        await expect(readOpenRouterModelPrice(LUNA)).resolves.toEqual(LUNA_PRICE);
        await expect(readOpenRouterModelPrice(HARBOR)).resolves.toEqual(HARBOR_PRICE);
        await expect(readOpenRouterModelPrice('openai/no-such-model')).resolves.toBeNull();
        await expect(readOpenRouterCatalogue()).resolves.toEqual(CATALOGUE);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/models');
        expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'GET' });
    });

    it('reuses the catalogue until its ten minutes pass, then reads it again', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-23T12:00:00Z'));
        const fetchMock = vi.fn(async () => ok(CATALOGUE));
        vi.stubGlobal('fetch', fetchMock);

        await expect(readOpenRouterModelPrice(LUNA)).resolves.toEqual(LUNA_PRICE);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(OPENROUTER_CATALOGUE_TTL_MS).toBe(10 * 60 * 1000);

        await vi.advanceTimersByTimeAsync(OPENROUTER_CATALOGUE_TTL_MS - 1);
        await expect(readOpenRouterModelPrice(LUNA)).resolves.toEqual(LUNA_PRICE);
        expect(fetchMock).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(1);
        await expect(readOpenRouterModelPrice(LUNA)).resolves.toEqual(LUNA_PRICE);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('shares one read in flight between concurrent callers', async () => {
        let release;
        const fetchMock = vi.fn(() => new Promise((resolve) => { release = () => resolve(ok(CATALOGUE)); }));
        vi.stubGlobal('fetch', fetchMock);

        const luna = readOpenRouterModelPrice(LUNA);
        const harbor = readOpenRouterModelPrice(HARBOR);
        const catalogue = readOpenRouterCatalogue();

        expect(fetchMock).toHaveBeenCalledTimes(1);
        release();

        await expect(Promise.all([luna, harbor])).resolves.toEqual([LUNA_PRICE, HARBOR_PRICE]);
        await expect(catalogue).resolves.toEqual(CATALOGUE);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('reads again after an explicit reset', async () => {
        const fetchMock = vi.fn(async () => ok(CATALOGUE));
        vi.stubGlobal('fetch', fetchMock);

        await readOpenRouterModelPrice(LUNA);
        resetOpenRouterCatalogueCache();
        await readOpenRouterModelPrice(LUNA);

        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('answers an already aborted signal before the cache, without fetching', async () => {
        const fetchMock = vi.fn(async () => ok(CATALOGUE));
        vi.stubGlobal('fetch', fetchMock);
        const reason = Object.assign(new Error('stopped by the caller'), { name: 'AbortError' });
        const controller = new AbortController();
        controller.abort(reason);

        await expect(readOpenRouterCatalogue(controller.signal)).rejects.toBe(reason);
        await readOpenRouterCatalogue();
        await expect(readOpenRouterCatalogue(controller.signal)).rejects.toBe(reason);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('a caller that aborts stops waiting alone: the shared read finishes for the other callers and fills the cache', async () => {
        let release;
        const fetchMock = vi.fn(() => new Promise((resolve) => { release = () => resolve(ok(CATALOGUE)); }));
        vi.stubGlobal('fetch', fetchMock);
        const reason = Object.assign(new Error('stopped by the caller'), { name: 'AbortError' });
        const starterController = new AbortController();
        const joinerController = new AbortController();

        const started = readOpenRouterCatalogue(starterController.signal);
        const joined = readOpenRouterCatalogue(joinerController.signal);
        const waiting = readOpenRouterModelPrice(LUNA);
        expect(fetchMock).toHaveBeenCalledTimes(1);

        starterController.abort(reason);
        await expect(started).rejects.toBe(reason);
        // The starter's abort did not cancel the shared request the other caller joined.
        joinerController.abort(reason);
        await expect(joined).rejects.toBe(reason);
        release();
        await expect(waiting).resolves.toEqual(LUNA_PRICE);
        await expect(readOpenRouterCatalogue()).resolves.toEqual(CATALOGUE);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});

describe('a failed catalogue read', () => {
    it('is not kept: the next price reads again and succeeds', async () => {
        const fetchMock = vi.fn()
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce(ok(CATALOGUE));
        vi.stubGlobal('fetch', fetchMock);

        await expect(readOpenRouterModelPrice(LUNA)).resolves.toBeNull();
        expect(warnSpy).toHaveBeenCalledTimes(1);
        await expect(readOpenRouterModelPrice(LUNA)).resolves.toEqual(LUNA_PRICE);

        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('an HTTP error is not kept either, and readOpenRouterCatalogue reports it', async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ data: [] }) })
            .mockResolvedValueOnce(ok(CATALOGUE));
        vi.stubGlobal('fetch', fetchMock);

        await expect(readOpenRouterCatalogue()).rejects.toThrow('HTTP 503');
        await expect(readOpenRouterModelPrice(LUNA)).resolves.toEqual(LUNA_PRICE);

        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('a failed concurrent read is shared by its callers and not cached, so the next call retries', async () => {
        let reject;
        const fetchMock = vi.fn()
            .mockImplementationOnce(() => new Promise((_, fail) => { reject = () => fail(new Error('offline')); }))
            .mockResolvedValueOnce(ok(CATALOGUE));
        vi.stubGlobal('fetch', fetchMock);

        const first = readOpenRouterModelPrice(LUNA);
        const second = readOpenRouterModelPrice(HARBOR);
        reject();

        await expect(Promise.all([first, second])).resolves.toEqual([null, null]);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        await expect(readOpenRouterModelPrice(LUNA)).resolves.toEqual(LUNA_PRICE);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });
});
