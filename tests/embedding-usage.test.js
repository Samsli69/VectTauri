/**
 * Embedding usage counters for Diagnostics: provider requests count once per real request (never when the TauriTavern
 * built-in shim embeds the request in the WebView, where builtin-embedding counts it), reported tokens sum only what
 * providers reported (no estimate, no USD), snapshots are bounded and keep no text, model, URL or secret, and reset
 * clears the provider and cache counters while keeping cached vectors.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/sillytavern/log.js', () => ({
    log: { verbose: vi.fn(), warn: vi.fn(), lifecycle: vi.fn(), trace: vi.fn(), enabled: () => false },
}));

import {
    MAX_PROVIDER_SOURCES,
    embeddingDiagnosticsSnapshot,
    recordEmbeddingProviderCall,
    resetEmbeddingDiagnostics,
} from '../src/features/vector-backend/embedding-usage.js';
import { clearEmbeddingCache, embeddingsFromCacheOr } from '../src/features/vector-backend/embedding-cache.js';

const BRIDGE = globalThis[Symbol.for('vecttauri.embedding-usage.v1')];

beforeEach(() => {
    vi.unstubAllGlobals();
    clearEmbeddingCache();
    resetEmbeddingDiagnostics();
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('embeddingDiagnosticsSnapshot', () => {
    it('starts empty, with the cache shape and no durations', () => {
        const snapshot = embeddingDiagnosticsSnapshot();
        expect(snapshot.provider).toEqual({
            calls: 0, texts: 0, failures: 0, averageMs: null, lastMs: null,
            promptTokens: 0, totalTokens: 0, tokenReports: 0, tokensUnknown: 0, sources: [],
        });
        expect(snapshot.cache).toMatchObject({
            size: 0, requested: 0, hits: 0, shared: 0, misses: 0, bypassed: 0, evictions: 0, inFlight: 0,
        });
    });

    it('counts requests, texts, failures and whole-millisecond average and last durations, by source', () => {
        recordEmbeddingProviderCall({ source: 'openrouter', texts: 2, durationMs: 10, ok: true });
        recordEmbeddingProviderCall({ source: 'OpenRouter', texts: 3, durationMs: 31, ok: false });
        recordEmbeddingProviderCall({ source: 'ollama', texts: 1, durationMs: 5, ok: true });

        expect(embeddingDiagnosticsSnapshot().provider).toEqual({
            calls: 3,
            texts: 6,
            failures: 1,
            averageMs: 15,
            lastMs: 5,
            promptTokens: 0,
            totalTokens: 0,
            tokenReports: 0,
            tokensUnknown: 3,
            sources: [
                { source: 'openrouter', calls: 2, texts: 5, failures: 1 },
                { source: 'ollama', calls: 1, texts: 1, failures: 0 },
            ],
        });
    });

    it('keeps no prompt text, model, URL or secret, and sanitizes the source label', () => {
        recordEmbeddingProviderCall({
            source: '<img src=x onerror=alert(1)>',
            texts: 1,
            durationMs: 4,
            ok: true,
            text: 'private chat line',
            prompt: 'private prompt',
            model: 'private-model-name',
            apiUrl: 'https://private.example/v1',
            apiKey: 'sk-secret-value',
            usage: {
                prompt_tokens: 5, total_tokens: 5,
                text: 'usage secret', apiKey: 'sk-usage-secret', model: 'usage-model-name',
            },
        });
        const snapshot = embeddingDiagnosticsSnapshot();
        const json = JSON.stringify(snapshot);
        expect(json).not.toContain('private chat line');
        expect(json).not.toContain('private prompt');
        expect(json).not.toContain('private-model-name');
        expect(json).not.toContain('private.example');
        expect(json).not.toContain('sk-secret-value');
        expect(json).not.toContain('usage secret');
        expect(json).not.toContain('sk-usage-secret');
        expect(json).not.toContain('usage-model-name');
        expect(json).not.toContain('<img');
        expect(snapshot.provider).toMatchObject({ promptTokens: 5, totalTokens: 5, tokenReports: 1, tokensUnknown: 0 });
        expect(snapshot.provider.sources[0].source).toBe('img_src_x_onerror_alert_1');
    });

    it('bounds the source rows and folds labels beyond the bound into "other"', () => {
        for (let index = 0; index < 25; index++) {
            recordEmbeddingProviderCall({ source: `provider-${index}`, texts: 1, durationMs: 1, ok: true });
        }
        const { sources } = embeddingDiagnosticsSnapshot().provider;
        expect(sources).toHaveLength(MAX_PROVIDER_SOURCES);
        expect(sources.some(row => row.source === 'other')).toBe(true);
        expect(sources.reduce((sum, row) => sum + row.calls, 0)).toBe(25);
    });

    it('never throws on a malformed report and counts no negative text or duration', () => {
        expect(() => recordEmbeddingProviderCall()).not.toThrow();
        expect(() => recordEmbeddingProviderCall({
            source: 'custom', texts: -4, durationMs: Number.NaN, ok: true,
        })).not.toThrow();
        expect(embeddingDiagnosticsSnapshot().provider).toMatchObject({
            calls: 2, texts: 0, failures: 0, averageMs: 0, lastMs: 0,
            promptTokens: 0, totalTokens: 0, tokenReports: 0, tokensUnknown: 2,
        });
    });

    it('clears the provider and cache counters on reset while keeping cached vectors', async () => {
        const embed = vi.fn(async texts => texts.map(() => [1, 2]));
        await embeddingsFromCacheOr(['hello'], { provider: 'openrouter', model: 'm' }, embed);
        recordEmbeddingProviderCall({
            source: 'openrouter', texts: 1, durationMs: 7, ok: true, usage: { prompt_tokens: 6, total_tokens: 6 },
        });
        expect(embeddingDiagnosticsSnapshot()).toMatchObject({
            provider: { calls: 1, texts: 1, promptTokens: 6, totalTokens: 6, tokenReports: 1, tokensUnknown: 0 },
            cache: { size: 1, requested: 1, misses: 1 },
        });

        resetEmbeddingDiagnostics();
        const snapshot = embeddingDiagnosticsSnapshot();
        expect(snapshot.provider).toMatchObject({
            calls: 0, texts: 0, promptTokens: 0, totalTokens: 0, tokenReports: 0, tokensUnknown: 0, sources: [],
        });
        expect(snapshot.cache).toMatchObject({
            size: 1, requested: 0, hits: 0, shared: 0, misses: 0, bypassed: 0, evictions: 0,
        });
    });

    it('sums tokens providers report across usage fields, and marks every call without a usable report unknown', () => {
        recordEmbeddingProviderCall({ source: 'openrouter', texts: 1, usage: { prompt_tokens: 12, total_tokens: 12 } });
        recordEmbeddingProviderCall({ source: 'openrouter', texts: 2, usage: { prompt_tokens: 7 } });
        recordEmbeddingProviderCall({ source: 'custom', texts: 1, usage: { total_tokens: 5 } });
        recordEmbeddingProviderCall({ source: 'custom', texts: 1, usage: { input_tokens: 3 } });
        recordEmbeddingProviderCall({ source: 'ollama', texts: 1, promptEvalCount: 9 });
        recordEmbeddingProviderCall({ source: 'ollama', texts: 1, usage: { prompt_tokens: 0, total_tokens: 0 } });
        recordEmbeddingProviderCall({ source: 'openrouter', texts: 1, usage: {} });
        recordEmbeddingProviderCall({ source: 'openrouter', texts: 1, usage: { prompt_tokens: -1, total_tokens: 'bad' } });
        recordEmbeddingProviderCall({ source: 'openrouter', texts: 1 });

        const { promptTokens, totalTokens, tokenReports, tokensUnknown, calls, texts } = embeddingDiagnosticsSnapshot().provider;
        expect({ calls, texts, promptTokens, totalTokens, tokenReports, tokensUnknown }).toEqual({
            calls: 9,
            texts: 10,
            promptTokens: 36,
            totalTokens: 36,
            tokenReports: 6,
            tokensUnknown: 3,
        });
        expect(tokenReports + tokensUnknown).toBe(calls);
    });
});

describe('the plugin-route bridge', () => {
    it('counts a plugin report outside TauriTavern, where the plugin makes the provider call', () => {
        BRIDGE.recordPluginProviderRequest({
            source: 'openrouter', texts: 2, durationMs: 9, ok: true, usage: { prompt_tokens: 4, total_tokens: 4 },
        });
        expect(embeddingDiagnosticsSnapshot().provider).toMatchObject({
            calls: 1, texts: 2, lastMs: 9, promptTokens: 4, totalTokens: 4, tokenReports: 1, tokensUnknown: 0,
        });
    });

    it('ignores the outer plugin report while the built-in host runs, as builtin-embedding counts the real call', () => {
        vi.stubGlobal('window', { __TAURI_RUNNING__: true });
        BRIDGE.recordPluginProviderRequest({
            source: 'openrouter', texts: 1, durationMs: 9, ok: true, usage: { prompt_tokens: 4, total_tokens: 4 },
        });
        expect(embeddingDiagnosticsSnapshot().provider).toMatchObject({
            calls: 0, promptTokens: 0, totalTokens: 0, tokenReports: 0, tokensUnknown: 0,
        });
    });
});
