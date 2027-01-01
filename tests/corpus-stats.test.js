/**
 * Corpus statistics tests.
 *
 * The pass tokenizes every chunk of a collection to build the document
 * frequencies and the average document length. It now slices that work and
 * yields between slices; these tests pin down what must not change: the
 * numbers, the skip rules, and the per-collection session cache.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { tokenize } from '../src/features/keyword-search/bm25-scorer.js';

vi.mock('../src/sillytavern/requests.js', () => ({
    getRequestHeaders: () => ({ 'Content-Type': 'application/json', 'X-CSRF-Token': 'test' }),
}));
vi.mock('../src/sillytavern/chat.js', () => ({ getContext: vi.fn(() => ({})), getCurrentChatId: vi.fn(), chat_metadata: {} }));

vi.mock('../src/sillytavern/log.js', () => ({
    log: {
        error: vi.fn(),
        warn: vi.fn(),
        info: vi.fn(),
        debug: vi.fn(),
        trace: vi.fn(),
        verbose: vi.fn(),
        lifecycle: vi.fn(),
    },
}));

vi.mock('../src/features/embedding/index.js', () => ({
    getModelFromSettings: () => 'test-model',
}));

vi.mock('../src/shared/similharity-plugin.js', () => ({
    checkPluginAvailable: vi.fn(async () => true),
}));

vi.mock('../src/features/vector-backend/qdrant-target.js', async (importOriginal) => {
    const actual = await importOriginal();
    return { ...actual, qdrantTarget: (collectionId) => ({ collectionId, filters: {} }) };
});

// corpus-stats imports tokenize through the feature barrel. The barrel pulls in
// query-keyword-extractor and other modules this test does not need, so hand
// the pass the real tokenizer directly and keep the module graph small.
vi.mock('../src/features/keyword-search/index.js', async () => {
    const actual = await vi.importActual('../src/features/keyword-search/bm25-scorer.js');
    return { tokenize: actual.tokenize, getEffectiveCjkTokenizerMode: actual.getEffectiveCjkTokenizerMode };
});

import { checkPluginAvailable } from '../src/shared/similharity-plugin.js';
import { clearCorpusStatsCache, getCorpusStats, noteCorpusStatsWrites } from '../src/features/vector-backend/corpus-stats.js';

const SETTINGS = { vector_backend: 'standard', embedding_provider: 'transformers', model: 'test-model' };

const CORPUS_WORDS = [
    'dragon', 'wizard', 'spell', 'castle', 'river', 'ancient', 'fire', 'magic',
    'sword', 'journey', 'whisper', 'mountain', 'shadow', 'light', 'running',
    'agreed', 'ponies', 'quickly',
];

/** A deterministic corpus; the same text must always produce the same tokens. */
function makeCorpus(count) {
    const items = [];
    for (let i = 0; i < count; i++) {
        const length = 4 + (i % 15);
        const words = [];
        for (let j = 0; j < length; j++) {
            words.push(CORPUS_WORDS[(i * 7 + j * 3) % CORPUS_WORDS.length]);
        }
        items.push({ id: `chunk-${i}`, text: `${words.join(' ')} marker${i % 23}` });
    }
    return items;
}

/**
 * The pass as it ran before the slicing: one uninterrupted loop, the same
 * tokenizer. This is the reference the sliced pass must match exactly.
 *
 * avgDocLength is over the RAW (non-deduped) token count so it stays
 * commensurate with the client BM25 indexer's document lengths, which now
 * keep real term frequency; document frequencies stay deduped (one count
 * per term per document).
 */
function referenceStats(items) {
    const documentFrequencies = new Map();
    let totalLength = 0;
    for (const item of items) {
        const text = item?.text || item?.metadata?.text || '';
        if (!text) continue;
        const tokens = tokenize(text, { dedupe: false });
        totalLength += tokens.length;
        for (const term of new Set(tokens)) {
            documentFrequencies.set(term, (documentFrequencies.get(term) || 0) + 1);
        }
    }
    return {
        totalDocs: items.length,
        documentFrequencies,
        avgDocLength: items.length > 0 ? totalLength / items.length : 0,
    };
}

function responseWith(items) {
    return { ok: true, json: async () => ({ items }) };
}

/** A fetch response the test resolves by hand, to hold a build in flight. */
function deferred() {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return { promise, resolve };
}

let fetchMock;

beforeEach(() => {
    clearCorpusStatsCache();
    checkPluginAvailable.mockResolvedValue(true);
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
    clearCorpusStatsCache();
});

describe('getCorpusStats', () => {
    it('reports the same document frequencies and average length as the single-pass build', async () => {
        const items = makeCorpus(300);
        fetchMock.mockResolvedValueOnce(responseWith(items));

        const stats = await getCorpusStats('col-numbers', SETTINGS);
        const expected = referenceStats(items);

        expect(stats.totalDocs).toBe(expected.totalDocs);
        expect(stats.avgDocLength).toBeCloseTo(expected.avgDocLength, 12);
        expect(stats.documentFrequencies).toEqual(expected.documentFrequencies);
    });

    it('reads every page past the 10 000-chunk page size instead of stopping at one page (CORPUS-STATS-10K)', async () => {
        const emptyPage = Array.from({ length: 10000 }, (_, i) => ({ id: `empty-${i}`, text: '' }));
        const tail = makeCorpus(3).map((item, i) => ({ ...item, id: `tail-${i}` }));
        fetchMock.mockImplementation(async (_url, init) => {
            const body = JSON.parse(init.body);
            if (body.offset === 0) return { ok: true, json: async () => ({ items: emptyPage, hasMore: true }) };
            if (body.offset === 10000) return { ok: true, json: async () => ({ items: tail, hasMore: false }) };
            throw new Error(`unexpected offset ${body.offset}`);
        });

        const stats = await getCorpusStats('col-pages', SETTINGS);
        const expected = referenceStats([...emptyPage, ...tail]);

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).offset)).toEqual([0, 10000]);
        expect(fetchMock.mock.calls.every(([, init]) => JSON.parse(init.body).limit === 10000)).toBe(true);
        expect(stats.totalDocs).toBe(10003);
        expect(stats.documentFrequencies).toEqual(expected.documentFrequencies);
        expect(stats.avgDocLength).toBeCloseTo(expected.avgDocLength, 12);
    });

    it('keys the cache and its write notes and clears by the normalized collection ID (VB-O10)', async () => {
        fetchMock.mockResolvedValue(responseWith(makeCorpus(40)));
        const first = await getCorpusStats('standard:col-forms', SETTINGS);
        // The build saw the bare collection ID, and the bare form serves the same entry.
        expect(JSON.parse(fetchMock.mock.calls[0][1].body).collectionId).toBe('col-forms');
        expect(await getCorpusStats('col-forms', SETTINGS)).toBe(first);
        expect(fetchMock).toHaveBeenCalledTimes(1);

        // A write noted under the registry key marks the bare-keyed entry dirty.
        noteCorpusStatsWrites('standard:col-forms', 256);
        expect(await getCorpusStats('col-forms', SETTINGS)).toBe(first);
        await vi.waitFor(async () => {
            expect(await getCorpusStats('col-forms', SETTINGS)).not.toBe(first);
        });
        expect(fetchMock).toHaveBeenCalledTimes(2);
        const rebuilt = await getCorpusStats('standard:col-forms', SETTINGS);

        // Clearing under the registry key removes the entry built under the bare ID.
        clearCorpusStatsCache('standard:col-forms');
        const afterClear = await getCorpusStats('col-forms', SETTINGS);
        expect(afterClear).not.toBe(rebuilt);
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('reads a collection from the backend its registry key or ID names, not the active one (VEC-04)', async () => {
        fetchMock.mockResolvedValue(responseWith(makeCorpus(5)));
        const activeStandard = { ...SETTINGS, vector_backend: 'standard' };

        await getCorpusStats('qdrant:col-on-qdrant', activeStandard);
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ backend: 'qdrant', collectionId: 'col-on-qdrant' });

        clearCorpusStatsCache();
        await getCorpusStats('vf_eventbase_qdrant_heron_col', activeStandard);
        expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ backend: 'qdrant', collectionId: 'vf_eventbase_qdrant_heron_col' });

        // An inherited registry key whose ID names no backend reads on the backend its caller resolved.
        clearCorpusStatsCache();
        fetchMock.mockClear();
        await getCorpusStats('legacy-col', activeStandard, { backend: 'qdrant' });
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ backend: 'qdrant', collectionId: 'legacy-col' });
    });

    it('keeps the stats of two homonym collections on different backends apart (VEC-04)', async () => {
        fetchMock
            .mockResolvedValueOnce(responseWith(makeCorpus(12)))
            .mockResolvedValueOnce(responseWith(makeCorpus(4)));
        const activeStandard = { ...SETTINGS, vector_backend: 'standard' };

        const standard = await getCorpusStats('standard:same-name', activeStandard);
        const qdrant = await getCorpusStats('qdrant:same-name', activeStandard);

        expect(standard.totalDocs).toBe(12);
        expect(qdrant.totalDocs).toBe(4);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).backend)).toEqual(['vectra', 'qdrant']);
        // Each backend keeps its own entry, and clearing the nom clears both.
        expect(await getCorpusStats('standard:same-name', activeStandard)).toBe(standard);
        expect(await getCorpusStats('qdrant:same-name', activeStandard)).toBe(qdrant);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        clearCorpusStatsCache('standard:same-name');
        fetchMock.mockResolvedValue(responseWith(makeCorpus(2)));
        await getCorpusStats('qdrant:same-name', activeStandard);
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('keeps the exact numbers of the pre-slicing build for a fixed corpus', async () => {
        const items = makeCorpus(300);
        fetchMock.mockResolvedValueOnce(responseWith(items));

        const stats = await getCorpusStats('col-snapshot', SETTINGS);

        expect(stats.totalDocs).toBe(300);
        expect(stats.documentFrequencies.size).toBe(40);
        expect(stats.avgDocLength).toBeCloseTo(11.333333333333334, 12); // raw-length mean: 3400 tokens / 300 chunks
        expect(stats.documentFrequencies.get('dragon')).toBe(94);
        expect(stats.documentFrequencies.get('run')).toBe(100);
        expect(stats.documentFrequencies.get('poni')).toBe(97);
        expect(stats.documentFrequencies.get('marker0')).toBe(14);
        expect(stats.documentFrequencies.get('marker22')).toBe(13);
    });

    it('skips chunks with no usable text and still counts every item as a document', async () => {
        const items = [
            { id: 'plain', text: 'the dragon guards the castle' },
            { id: 'metadata-only', metadata: { text: 'a wizard casts a spell' } },
            { id: 'empty', text: '' },
            { id: 'missing' },
            { id: 'empty-metadata', metadata: { text: '' } },
            { id: 'non-string', text: 12345 },
            { id: 'another', text: 'the dragon flies over the river' },
        ];
        fetchMock.mockResolvedValueOnce(responseWith(items));

        const stats = await getCorpusStats('col-skip', SETTINGS);
        const expected = referenceStats(items);

        expect(stats.totalDocs).toBe(items.length);
        expect(stats.totalDocs).toBe(7);
        expect(stats.documentFrequencies).toEqual(expected.documentFrequencies);
        expect(stats.avgDocLength).toBeCloseTo(expected.avgDocLength, 12);
    });

    it('measures avgDocLength on raw token counts while df stays deduped per document', async () => {
        const dragon = tokenize('dragon')[0];
        const wizard = tokenize('wizard')[0];
        const castle = tokenize('castle')[0];
        const river = tokenize('river')[0];
        const items = [
            // raw 3 tokens (dragon x2 + wizard), deduped 2
            { id: 'a', text: 'dragon dragon wizard' },
            // raw 5 tokens (castle x4 + river), deduped 2
            { id: 'b', text: 'castle castle castle castle river' },
        ];
        fetchMock.mockResolvedValueOnce(responseWith(items));

        const stats = await getCorpusStats('col-rawlen', SETTINGS);

        expect(stats.totalDocs).toBe(2);
        // (3 + 5) / 2 on RAW lengths — a deduped-length build would give 2.
        expect(stats.avgDocLength).toBe(4);
        // df counts each term once per document however often it repeats.
        expect(stats.documentFrequencies.get(dragon)).toBe(1);
        expect(stats.documentFrequencies.get(wizard)).toBe(1);
        expect(stats.documentFrequencies.get(castle)).toBe(1);
        expect(stats.documentFrequencies.get(river)).toBe(1);
    });

    it('rebuilds nothing on a second call for the same collection', async () => {
        const items = makeCorpus(120);
        fetchMock.mockResolvedValueOnce(responseWith(items));

        const first = await getCorpusStats('col-cache', SETTINGS);
        const second = await getCorpusStats('col-cache', SETTINGS);

        expect(second).toBe(first);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('shares one build between concurrent calls', async () => {
        const items = makeCorpus(120);
        fetchMock.mockResolvedValueOnce(responseWith(items));

        const [first, second] = await Promise.all([
            getCorpusStats('col-inflight', SETTINGS),
            getCorpusStats('col-inflight', SETTINGS),
        ]);

        expect(second).toBe(first);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('rebuilds after the cache is cleared', async () => {
        fetchMock.mockResolvedValue(responseWith(makeCorpus(40)));

        await getCorpusStats('col-clear', SETTINGS);
        clearCorpusStatsCache('col-clear');
        await getCorpusStats('col-clear', SETTINGS);

        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    // RED (Lot B T7, hunt42#5/hunt43#1): the cache key was the collection alone, so a
    // tokenizer-mode switch kept serving df built with the previous mode's tokens.
    it('rebuilds when the tokenizer mode changes, and still caches within one mode', async () => {
        fetchMock.mockResolvedValue(responseWith(makeCorpus(40)));
        const intl = { ...SETTINGS, cjk_tokenizer_mode: 'intl' };
        const tw = { ...SETTINGS, cjk_tokenizer_mode: 'jieba_tw' };

        const first = await getCorpusStats('col-mode', intl);
        expect(await getCorpusStats('col-mode', intl)).toBe(first);
        expect(fetchMock).toHaveBeenCalledTimes(1);

        const switched = await getCorpusStats('col-mode', tw);
        expect(switched).not.toBe(first);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        // Back to intl: its entry is still cached under its own mode.
        expect(await getCorpusStats('col-mode', intl)).toBe(first);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('serves the cached entry stale below the write threshold', async () => {
        fetchMock.mockResolvedValue(responseWith(makeCorpus(40)));

        const first = await getCorpusStats('col-stale', SETTINGS);
        expect(typeof noteCorpusStatsWrites).toBe('function');
        noteCorpusStatsWrites('col-stale', 10);

        const second = await getCorpusStats('col-stale', SETTINGS);
        expect(second).toBe(first);
        expect(second.builtAt).toBe(first.builtAt);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('serves stale past the threshold, then the background rebuild lands', async () => {
        let now = 1_000_000;
        const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
        try {
            fetchMock.mockResolvedValue(responseWith(makeCorpus(40)));

            const first = await getCorpusStats('col-dirty', SETTINGS);
            now += 10_000;
            noteCorpusStatsWrites('col-dirty', 256);

            const stale = await getCorpusStats('col-dirty', SETTINGS);
            expect(stale).toBe(first);

            await vi.waitFor(async () => {
                expect(await getCorpusStats('col-dirty', SETTINGS)).not.toBe(first);
            });
            const rebuilt = await getCorpusStats('col-dirty', SETTINGS);
            expect(rebuilt.builtAt).toBeGreaterThan(first.builtAt);
            expect(fetchMock).toHaveBeenCalledTimes(2);
        } finally {
            nowSpy.mockRestore();
        }
    });

    it('starts exactly one background rebuild while one is in flight', async () => {
        fetchMock.mockResolvedValueOnce(responseWith(makeCorpus(40)));

        const first = await getCorpusStats('col-stampede', SETTINGS);
        const pending = deferred();
        fetchMock.mockImplementationOnce(() => pending.promise);
        noteCorpusStatsWrites('col-stampede', 256);

        expect(await getCorpusStats('col-stampede', SETTINGS)).toBe(first);
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

        expect(await getCorpusStats('col-stampede', SETTINGS)).toBe(first);
        expect(await getCorpusStats('col-stampede', SETTINGS)).toBe(first);
        expect(fetchMock).toHaveBeenCalledTimes(2);

        pending.resolve(responseWith(makeCorpus(40)));
        await vi.waitFor(async () => {
            expect(await getCorpusStats('col-stampede', SETTINGS)).not.toBe(first);
        });
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('clear during a background rebuild discards it and rebuilds synchronously', async () => {
        fetchMock.mockResolvedValueOnce(responseWith(makeCorpus(40)));

        const first = await getCorpusStats('col-purge', SETTINGS);
        const pending = deferred();
        fetchMock.mockImplementationOnce(() => pending.promise);
        noteCorpusStatsWrites('col-purge', 256);

        expect(await getCorpusStats('col-purge', SETTINGS)).toBe(first);
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

        clearCorpusStatsCache('col-purge');
        fetchMock.mockResolvedValueOnce(responseWith(makeCorpus(40)));

        const rebuilt = await getCorpusStats('col-purge', SETTINGS);
        expect(rebuilt).not.toBe(first);
        expect(fetchMock).toHaveBeenCalledTimes(3);

        // The discarded build must never overwrite the synchronous rebuild.
        pending.resolve(responseWith(makeCorpus(99)));
        await new Promise(resolve => setTimeout(resolve, 0));
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(await getCorpusStats('col-purge', SETTINGS)).toBe(rebuilt);
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('keeps writes noted during a rebuild dirty so the next get re-triggers', async () => {
        fetchMock.mockResolvedValueOnce(responseWith(makeCorpus(40)));

        const first = await getCorpusStats('col-mid-rebuild', SETTINGS);
        const pending2 = deferred();
        fetchMock.mockImplementationOnce(() => pending2.promise);
        noteCorpusStatsWrites('col-mid-rebuild', 256);

        expect(await getCorpusStats('col-mid-rebuild', SETTINGS)).toBe(first);
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

        // Writes land while the background rebuild is in flight: its fetch
        // snapshot excludes them, so they must stay dirty after it completes.
        noteCorpusStatsWrites('col-mid-rebuild', 256);
        const pending3 = deferred();
        fetchMock.mockImplementationOnce(() => pending3.promise);
        pending2.resolve(responseWith(makeCorpus(40)));

        await vi.waitFor(async () => {
            expect(await getCorpusStats('col-mid-rebuild', SETTINGS)).not.toBe(first);
        });
        const second = await getCorpusStats('col-mid-rebuild', SETTINGS);
        expect(second).not.toBe(first);
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));

        pending3.resolve(responseWith(makeCorpus(40)));
        await vi.waitFor(async () => {
            expect(await getCorpusStats('col-mid-rebuild', SETTINGS)).not.toBe(second);
        });
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('completing one mode rebuild does not clear another mode dirty count', async () => {
        fetchMock.mockResolvedValue(responseWith(makeCorpus(40)));
        const intl = { ...SETTINGS, cjk_tokenizer_mode: 'intl' };
        const tw = { ...SETTINGS, cjk_tokenizer_mode: 'jieba_tw' };

        const intlFirst = await getCorpusStats('col-modes-dirty', intl);
        const twFirst = await getCorpusStats('col-modes-dirty', tw);
        expect(fetchMock).toHaveBeenCalledTimes(2);

        noteCorpusStatsWrites('col-modes-dirty', 256);

        const pending = deferred();
        fetchMock.mockImplementationOnce(() => pending.promise);
        expect(await getCorpusStats('col-modes-dirty', intl)).toBe(intlFirst);
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
        pending.resolve(responseWith(makeCorpus(40)));
        await vi.waitFor(async () => {
            expect(await getCorpusStats('col-modes-dirty', intl)).not.toBe(intlFirst);
        });
        expect(fetchMock).toHaveBeenCalledTimes(3);

        // The jieba_tw entry is still dirty: served stale, rebuilt in background.
        expect(await getCorpusStats('col-modes-dirty', tw)).toBe(twFirst);
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
        await vi.waitFor(async () => {
            expect(await getCorpusStats('col-modes-dirty', tw)).not.toBe(twFirst);
        });
        expect(fetchMock).toHaveBeenCalledTimes(4);
    });

    it('age trigger: old entry with a dirty write rebuilds, old clean entry does not', async () => {
        let now = 1_000_000;
        const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
        try {
            fetchMock.mockResolvedValue(responseWith(makeCorpus(40)));

            const agedFirst = await getCorpusStats('col-age-dirty', SETTINGS);
            const cleanFirst = await getCorpusStats('col-age-clean', SETTINGS);
            expect(fetchMock).toHaveBeenCalledTimes(2);

            now += 10 * 60 * 1000 + 1;

            // Old but clean: no background fetch.
            expect(await getCorpusStats('col-age-clean', SETTINGS)).toBe(cleanFirst);
            await new Promise(resolve => setTimeout(resolve, 0));
            await new Promise(resolve => setTimeout(resolve, 0));
            expect(fetchMock).toHaveBeenCalledTimes(2);

            // Old with one dirty write: stale served, background rebuild starts.
            noteCorpusStatsWrites('col-age-dirty', 1);
            expect(await getCorpusStats('col-age-dirty', SETTINGS)).toBe(agedFirst);
            await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
            await vi.waitFor(async () => {
                expect(await getCorpusStats('col-age-dirty', SETTINGS)).not.toBe(agedFirst);
            });
            expect(fetchMock).toHaveBeenCalledTimes(3);
        } finally {
            nowSpy.mockRestore();
        }
    });

    it('returns null without fetching when the plugin is unavailable', async () => {
        checkPluginAvailable.mockResolvedValue(false);

        const stats = await getCorpusStats('col-no-plugin', SETTINGS);

        expect(stats).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
