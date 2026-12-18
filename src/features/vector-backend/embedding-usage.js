/**
 * ============================================================================
 * EMBEDDING USAGE — provider calls and exact-cache counters for Diagnostics
 * ============================================================================
 * Embedding requests are paid work, and they sit outside the model-call ledger (src/features/llm-provider). This module
 * keeps the bounded, session-only counters Diagnostics shows in its "Embedding calls & cache" card: provider requests
 * counted where the request really leaves (the WebView embedder in builtin-embedding.js, or the plugin route in
 * query-embedding.js outside TauriTavern), the prompt/total tokens those providers report in their own usage, plus the
 * exact cache's hit/miss counters read from embedding-cache.js.
 *
 * Only counts survive: no chat text, prompt, URL, model name, key or error message is stored, and the per-source map is
 * bounded (at most MAX_PROVIDER_SOURCES labels, overflow under "other"). Provider requests the host makes itself, such
 * as a Standard backend's server-side embed or a host-side insert, never pass through this module and are not counted;
 * neither is a USD cost. Reported tokens come only from a provider's own response (`usage.prompt_tokens` /
 * `usage.total_tokens` / `usage.input_tokens`, or Ollama's `prompt_eval_count`); a response that reports none counts as
 * unknown rather than being estimated from text length. No tariff is applied and the generation spending ledger
 * (src/features/llm-provider/model-spending.js) is never touched: embeddings stay outside it.
 *
 * Double-count avoidance. In TauriTavern the built-in Similharity shim answers the plugin routes (get-embedding,
 * batch-embeddings) inside the WebView and embeds through builtin-embedding.js, whose real provider HTTP request is
 * counted there. The outer plugin request in query-embedding.js would then be the same request, so its report is
 * ignored while the built-in host runs. Outside TauriTavern the plugin makes the provider call server-side, and the
 * outer request is the only observable one: query-embedding reports it, builtin-embedding is never reached.
 *
 * query-embedding.js lives in the embedding feature, which already sits under vector-backend in the import graph
 * (vector-backend → embedding → query-embedding). It therefore cannot import this file without a feature cycle, so this
 * module publishes the tiny `Symbol.for` recorder bridge below and query-embedding calls it; vector-backend's index
 * re-exports this module, so the bridge is installed when the extension loads.
 * ============================================================================
 */

import { embeddingCacheStats, resetEmbeddingCacheCounters } from './embedding-cache.js';

/** The Symbol.for key query-embedding.js uses to report a plugin-route request (same literal there). */
const USAGE_BRIDGE = Symbol.for('vecttauri.embedding-usage.v1');

/** Most source labels one snapshot keeps: 15 named sources and an "other" bucket for any beyond them. */
export const MAX_PROVIDER_SOURCES = 16;

const SOURCE_LABEL_MAX = 40;

function emptyProviderCounters() {
    return {
        calls: 0,
        texts: 0,
        failures: 0,
        totalMs: 0,
        lastMs: null,
        promptTokens: 0,
        totalTokens: 0,
        tokenReports: 0,
        tokensUnknown: 0,
        sources: new Map(),
    };
}

/** @type {{calls: number, texts: number, failures: number, totalMs: number, lastMs: number|null, promptTokens: number, totalTokens: number, tokenReports: number, tokensUnknown: number, sources: Map<string, {source: string, calls: number, texts: number, failures: number}>}} */
let providerCounters = emptyProviderCounters();

/**
 * A provider source as the snapshot names it: lower-case letters, digits, '.', '_' and '-' only, capped in length. No
 * other setting or request field is ever kept.
 * @param {*} source
 * @returns {string}
 */
function sourceLabelOf(source) {
    const cleaned = String(source ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, SOURCE_LABEL_MAX);
    return cleaned || 'unknown';
}

/**
 * The row a source's counts go to, bounded: once MAX_PROVIDER_SOURCES - 1 named sources exist, a new label shares the
 * "other" row instead of growing the map.
 * @param {string} source - From sourceLabelOf
 * @returns {{source: string, calls: number, texts: number, failures: number}}
 */
function sourceRowOf(source) {
    const existing = providerCounters.sources.get(source);
    if (existing) return existing;
    if (providerCounters.sources.size >= MAX_PROVIDER_SOURCES - 1) {
        const other = providerCounters.sources.get('other');
        if (other) return other;
        const row = { source: 'other', calls: 0, texts: 0, failures: 0 };
        providerCounters.sources.set('other', row);
        return row;
    }
    const row = { source, calls: 0, texts: 0, failures: 0 };
    providerCounters.sources.set(source, row);
    return row;
}

/** A non-negative whole token count from a provider's reported value, or null when it is absent or unusable. */
function tokenCountOf(value) {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    const count = Number(value);
    return Number.isFinite(count) && count >= 0 ? Math.floor(count) : null;
}

/**
 * The tokens a provider reported for one request. Prompt-side counts come from `prompt_tokens`, `input_tokens` or
 * Ollama's `prompt_eval_count`; `total_tokens` is the total when reported. An embedding has no completion tokens, so a
 * provider that reports only one side still gives both: prompt falls back to total and total to prompt. Null when no
 * usable count was reported (nothing is estimated from the texts).
 * @param {*} usage - The response's `usage` object, when it carried one
 * @param {*} promptEvalCount - Ollama's top-level `prompt_eval_count`, when it carried one
 * @returns {{prompt: number, total: number}|null}
 */
function reportedTokensOf(usage, promptEvalCount) {
    const prompt = tokenCountOf(usage?.prompt_tokens)
        ?? tokenCountOf(usage?.input_tokens)
        ?? tokenCountOf(promptEvalCount)
        ?? tokenCountOf(usage?.prompt_eval_count);
    const total = tokenCountOf(usage?.total_tokens);
    if (prompt === null && total === null) return null;
    return { prompt: prompt ?? total, total: total ?? prompt };
}

/**
 * Count one real provider request. Never throws: counting must never fail an embedding.
 * @param {{source?: string, texts?: number, durationMs?: number, ok?: boolean, usage?: object|null,
 *   promptEvalCount?: number|null}} call - One request: provider source, how many texts it carried, how long it took,
 *   whether it answered (ok false counts a failure), and the token usage its response reported (usage object and/or
 *   Ollama's prompt_eval_count); absent usage counts the call as having no token report
 */
export function recordEmbeddingProviderCall(call = {}) {
    try {
        const source = sourceLabelOf(call?.source);
        const texts = Number.isFinite(Number(call?.texts)) ? Math.max(0, Math.floor(Number(call.texts))) : 0;
        const durationMs = Number.isFinite(Number(call?.durationMs)) ? Math.max(0, Number(call.durationMs)) : 0;
        const ok = call?.ok !== false;
        const reported = reportedTokensOf(call?.usage, call?.promptEvalCount);
        const row = sourceRowOf(source);
        providerCounters.calls += 1;
        providerCounters.texts += texts;
        if (!ok) providerCounters.failures += 1;
        providerCounters.totalMs += durationMs;
        providerCounters.lastMs = durationMs;
        if (reported) {
            providerCounters.promptTokens += reported.prompt;
            providerCounters.totalTokens += reported.total;
            providerCounters.tokenReports += 1;
        } else {
            providerCounters.tokensUnknown += 1;
        }
        row.calls += 1;
        row.texts += texts;
        if (!ok) row.failures += 1;
    } catch {
        // Counting is best effort; a malformed counter call never reaches the embedding path.
    }
}

/**
 * The provider-request counters, bounded and with no text, URL, model, key or error kept. `averageMs` and `lastMs` are
 * whole milliseconds; null while no request has been counted. `promptTokens`/`totalTokens` sum only the token counts
 * providers reported; `tokenReports` counts the calls that reported them and `tokensUnknown` the ones that did not
 * (`tokenReports + tokensUnknown === calls`). No tariff or USD is computed.
 * @returns {{calls: number, texts: number, failures: number, averageMs: number|null, lastMs: number|null,
 *   promptTokens: number, totalTokens: number, tokenReports: number, tokensUnknown: number,
 *   sources: Array<{source: string, calls: number, texts: number, failures: number}>}}
 */
export function embeddingProviderUsageSnapshot() {
    const sources = [...providerCounters.sources.values()]
        .sort((a, b) => b.calls - a.calls || a.source.localeCompare(b.source))
        .map(({ source, calls, texts, failures }) => ({ source, calls, texts, failures }));
    return {
        calls: providerCounters.calls,
        texts: providerCounters.texts,
        failures: providerCounters.failures,
        averageMs: providerCounters.calls ? Math.round(providerCounters.totalMs / providerCounters.calls) : null,
        lastMs: providerCounters.lastMs === null ? null : Math.round(providerCounters.lastMs),
        promptTokens: providerCounters.promptTokens,
        totalTokens: providerCounters.totalTokens,
        tokenReports: providerCounters.tokenReports,
        tokensUnknown: providerCounters.tokensUnknown,
        sources,
    };
}

/**
 * The whole Diagnostics snapshot: provider requests counted and the exact cache's current size and counters. Bounded
 * and free of text and secrets.
 * @returns {{provider: ReturnType<typeof embeddingProviderUsageSnapshot>,
 *   cache: ReturnType<typeof embeddingCacheStats>}}
 */
export function embeddingDiagnosticsSnapshot() {
    return { provider: embeddingProviderUsageSnapshot(), cache: embeddingCacheStats() };
}

/**
 * Reset the Diagnostics counters: the provider requests and the cache's hits/misses/evictions. Cached vectors stay.
 */
export function resetEmbeddingDiagnostics() {
    providerCounters = emptyProviderCounters();
    resetEmbeddingCacheCounters();
}

/**
 * Accept a plugin-route request's report from query-embedding.js. While the TauriTavern built-in host runs, the shim
 * embeds in the WebView and builtin-embedding.js counts the real provider request, so this outer report is dropped to
 * keep one provider request counted once.
 * @param {{source?: string, texts?: number, durationMs?: number, ok?: boolean, usage?: object|null}} call
 */
function recordPluginProviderRequest(call) {
    if (globalThis.window?.__TAURI_RUNNING__ === true) return;
    recordEmbeddingProviderCall(call);
}

// Installed on load (vector-backend's index re-exports this module, so the extension has it before any embedding
// request). query-embedding.js reports through the same Symbol.for key; see this file's header for why it cannot import
// this module directly.
globalThis[USAGE_BRIDGE] = Object.freeze({ recordPluginProviderRequest });
