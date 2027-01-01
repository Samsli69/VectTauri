/**
 * The corpus statistics pass must yield to the event loop while it tokenizes.
 *
 * The pass slices its work and awaits a turn between slices. These tests pin
 * that down twice: the real build reports several slices, and in an environment
 * whose yield is a timer, a timer scheduled before the pass gets to run while
 * chunks are still being tokenized (a single uninterrupted loop would only let
 * it run after the last chunk).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const state = vi.hoisted(() => ({ calls: 0, probe: false, firedAt: -1 }));

vi.mock('../src/features/keyword-search/index.js', () => ({
    getEffectiveCjkTokenizerMode: () => 'intl',
    tokenize: () => {
        state.calls++;
        if (state.probe && state.calls === 1) {
            setTimeout(() => {
                state.firedAt = state.calls;
            }, 0);
        }
        return ['shared', `term${state.calls % 7}`];
    },
}));

vi.mock('../src/sillytavern/requests.js', () => ({
    getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
}));
vi.mock('../src/sillytavern/chat.js', () => ({ getContext: vi.fn(() => ({})), getCurrentChatId: vi.fn(), chat_metadata: {} }));

const log = vi.hoisted(() => ({ lifecycle: vi.fn(), verbose: vi.fn(), warn: vi.fn(), trace: vi.fn(), debug: vi.fn(), info: vi.fn(), error: vi.fn() }));

vi.mock('../src/sillytavern/log.js', () => ({ log }));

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

import { clearCorpusStatsCache, getCorpusStats } from '../src/features/vector-backend/corpus-stats.js';

const SETTINGS = { vector_backend: 'standard', embedding_provider: 'transformers', model: 'test-model' };
const CHUNKS = 1200;

function makeItems(count) {
    return Array.from({ length: count }, (_, i) => ({ id: `chunk-${i}`, text: `chunk number ${i}` }));
}

function responseWith(items) {
    return { ok: true, json: async () => ({ items }) };
}

/** The "[CorpusStats] Built …" line of the latest build, or undefined. */
function builtLine() {
    return log.lifecycle.mock.calls.map(([message]) => message).find(message => message.includes('[CorpusStats] Built'));
}

beforeEach(() => {
    clearCorpusStatsCache();
    state.calls = 0;
    state.probe = false;
    state.firedAt = -1;
    log.lifecycle.mockClear();
    vi.stubGlobal('fetch', vi.fn(async () => responseWith(makeItems(CHUNKS))));
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    clearCorpusStatsCache();
});

describe('corpus statistics slicing', () => {
    it('completes in several slices rather than one', async () => {
        const stats = await getCorpusStats('col-slices', SETTINGS);

        expect(stats.totalDocs).toBe(CHUNKS);
        // 1200 chunks at 250 per slice: four slices, four yields.
        expect(builtLine()).toContain('across 4 slice(s)');
    });

    it('gives a pending timer a turn in the middle of the pass, not only at the end', async () => {
        // Force the timer fallback so the turn is observable with fake timers.
        vi.stubGlobal('MessageChannel', undefined);
        vi.useFakeTimers();
        state.probe = true;

        const statsPromise = getCorpusStats('col-yield', SETTINGS);
        await vi.runAllTimersAsync();
        const stats = await statsPromise;

        expect(stats.totalDocs).toBe(CHUNKS);
        expect(state.calls).toBe(CHUNKS);
        // The probe was scheduled during the first chunk and ran while later
        // chunks were still being tokenized.
        expect(state.firedAt).toBeGreaterThan(0);
        expect(state.firedAt).toBeLessThan(CHUNKS);
    });

    it('tokenizes each chunk exactly once across the slices', async () => {
        const stats = await getCorpusStats('col-once', SETTINGS);

        expect(stats.totalDocs).toBe(CHUNKS);
        expect(state.calls).toBe(CHUNKS);
    });
});
