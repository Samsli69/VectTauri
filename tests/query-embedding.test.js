/**
 * Query embeddings through the Similharity plugin routes are counted for Diagnostics: one provider request counted per
 * get-embedding / batch-embeddings request actually sent (a retry sent again counts again), with its texts, source,
 * duration and success or failure, plus the tokens the response reports in its own `usage` (calls without it stay
 * unknown; nothing is estimated or priced), and no prompt or secret kept. While the TauriTavern built-in host runs,
 * the outer plugin request is not counted: the shim embeds inside the WebView and builtin-embedding counts that real
 * request.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/sillytavern/log.js', () => ({
    log: { warn: vi.fn(), verbose: vi.fn(), lifecycle: vi.fn(), trace: vi.fn(), error: vi.fn() },
}));
vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({ 'Content-Type': 'application/json' }) }));
vi.mock('../src/features/embedding/embedding-latency-warning.js', () => ({ warnIfEmbeddingSlow: vi.fn() }));
vi.mock('../src/features/embedding/embedding-request-failure.js', () => ({ throwIfEmbeddingConfigError: vi.fn() }));
vi.mock('../src/features/embedding/search-pieces.js', () => ({ searchPieceTokensOf: () => Infinity }));
vi.mock('../src/features/embedding/search-pieces-core.js', () => ({ searchTokens: () => 1 }));
vi.mock('../src/features/embedding/providers.js', () => ({ getModelFromSettings: () => 'embed-model' }));
vi.mock('../src/shared/server-error-text.js', () => ({ readErrorBody: async () => 'provider error body' }));

const { embeddingDiagnosticsSnapshot, resetEmbeddingDiagnostics } = await import('../src/features/vector-backend/embedding-usage.js');
const { fetchQueryEmbedding, fetchQueryEmbeddings } = await import('../src/features/embedding/query-embedding.js');

const realFetch = globalThis.fetch;

beforeEach(() => {
    vi.unstubAllGlobals();
    resetEmbeddingDiagnostics();
});

afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllGlobals();
});

describe('plugin-route embedding provider counters', () => {
    it('counts a get-embedding request with its text, source, duration and success, and keeps no prompt or secret', async () => {
        globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ embedding: [0.1, 0.2] }) }));

        await expect(fetchQueryEmbedding('private search text', { embedding_provider: 'openrouter' }, {
            apiKey: 'sk-secret', apiUrl: 'https://private.example/v1',
        })).resolves.toEqual([0.1, 0.2]);

        const snapshot = embeddingDiagnosticsSnapshot();
        expect(snapshot.provider).toMatchObject({
            calls: 1,
            texts: 1,
            failures: 0,
            promptTokens: 0,
            totalTokens: 0,
            tokenReports: 0,
            tokensUnknown: 1,
            sources: [{ source: 'openrouter', calls: 1, texts: 1, failures: 0 }],
        });
        expect(snapshot.provider.averageMs).toBeGreaterThanOrEqual(0);
        expect(snapshot.provider.lastMs).toBeGreaterThanOrEqual(0);
        const json = JSON.stringify(snapshot);
        expect(json).not.toContain('private search text');
        expect(json).not.toContain('sk-secret');
        expect(json).not.toContain('private.example');
    });

    it('counts a batch-embeddings request once, with every text it carried', async () => {
        globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ embeddings: [[1], [2], [3]] }) }));

        await expect(fetchQueryEmbeddings(['a', 'b', 'c'], { embedding_provider: 'custom' }, {}))
            .resolves.toEqual([[1], [2], [3]]);

        expect(embeddingDiagnosticsSnapshot().provider).toMatchObject({
            calls: 1,
            texts: 3,
            failures: 0,
            tokenReports: 0,
            tokensUnknown: 1,
            sources: [{ source: 'custom', calls: 1, texts: 3, failures: 0 }],
        });
    });

    it('counts a failed request as a failure and a request sent again as another call', async () => {
        globalThis.fetch = vi.fn(async () => ({
            ok: false, status: 500, statusText: 'Internal Server Error',
        }));
        await expect(fetchQueryEmbedding('will fail', { embedding_provider: 'openrouter' }, {})).rejects.toThrow(/Query embedding via 'openrouter' failed/);
        expect(embeddingDiagnosticsSnapshot().provider).toMatchObject({
            calls: 1, texts: 1, failures: 1, tokenReports: 0, tokensUnknown: 1,
        });

        globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ embedding: [0.4] }) }));
        await expect(fetchQueryEmbedding('will fail', { embedding_provider: 'openrouter' }, {})).resolves.toEqual([0.4]);
        expect(embeddingDiagnosticsSnapshot().provider).toMatchObject({
            calls: 2,
            texts: 2,
            failures: 1,
            tokenReports: 0,
            tokensUnknown: 2,
            sources: [{ source: 'openrouter', calls: 2, texts: 2, failures: 1 }],
        });
    });

    it('counts the tokens a plugin response reports in usage, sums batch usage, and leaves calls without usage unknown', async () => {
        let mode = 'single';
        globalThis.fetch = vi.fn(async () => {
            if (mode === 'single') {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        embedding: [0.1],
                        usage: {
                            prompt_tokens: 9, total_tokens: 9,
                            text: 'usage secret', apiKey: 'sk-usage-secret',
                        },
                    }),
                };
            }
            if (mode === 'batch') {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ embeddings: [[1], [2]], usage: { prompt_tokens: 13, total_tokens: 13 } }),
                };
            }
            return { ok: true, status: 200, json: async () => ({ embedding: [0.2] }) };
        });

        await expect(fetchQueryEmbedding('first', { embedding_provider: 'openrouter' }, {})).resolves.toEqual([0.1]);
        expect(embeddingDiagnosticsSnapshot().provider).toMatchObject({
            calls: 1, texts: 1, promptTokens: 9, totalTokens: 9, tokenReports: 1, tokensUnknown: 0,
        });

        mode = 'batch';
        await expect(fetchQueryEmbeddings(['a', 'b'], { embedding_provider: 'custom' }, {})).resolves.toEqual([[1], [2]]);
        expect(embeddingDiagnosticsSnapshot().provider).toMatchObject({
            calls: 2, texts: 3, promptTokens: 22, totalTokens: 22, tokenReports: 2, tokensUnknown: 0,
        });

        mode = 'none';
        await expect(fetchQueryEmbedding('third', { embedding_provider: 'openrouter' }, {})).resolves.toEqual([0.2]);
        expect(embeddingDiagnosticsSnapshot().provider).toMatchObject({
            calls: 3, texts: 4, promptTokens: 22, totalTokens: 22, tokenReports: 2, tokensUnknown: 1,
        });

        const json = JSON.stringify(embeddingDiagnosticsSnapshot());
        expect(json).not.toContain('usage secret');
        expect(json).not.toContain('sk-usage-secret');
    });

    it('leaves the outer plugin request uncounted while the TauriTavern built-in host embeds it in the WebView', async () => {
        vi.stubGlobal('window', { __TAURI_RUNNING__: true });
        globalThis.fetch = vi.fn(async () => ({
            ok: true, status: 200, json: async () => ({ embedding: [0.5], usage: { prompt_tokens: 7, total_tokens: 7 } }),
        }));

        await expect(fetchQueryEmbedding('builtin host search', { embedding_provider: 'openrouter' }, {})).resolves.toEqual([0.5]);
        expect(embeddingDiagnosticsSnapshot().provider).toMatchObject({
            calls: 0, promptTokens: 0, totalTokens: 0, tokenReports: 0, tokensUnknown: 0,
        });
    });
});
