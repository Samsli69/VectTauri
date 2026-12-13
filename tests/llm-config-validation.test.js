/**
 * validateLLMConfig on settings whose chat_provider / chat_model / chat_vllm_url are not strings
 * (src/features/llm-provider/llm-config-validation.js, audit probe note 06 §4): a corrupt setting must come
 * back as { ok: false, reason } — the run then tells the user what to fix — and never throw. Valid string
 * settings keep exactly the results they had before the coercion. Only the OpenRouter key lookup and the
 * connection-profile check are replaced; the validation itself is the real one.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const profileCheck = vi.hoisted(() => ({ result: { ok: true } }));

vi.mock('../src/shared/api-keys.js', () => ({ captureLegacyEmbeddingKeyCopies: vi.fn(() => []), getOpenRouterApiKey: () => 'test-key' }));
vi.mock('../src/features/llm-provider/llm-provider-call.js', () => ({
    checkConnectionProfile: () => profileCheck.result,
}));

const { validateLLMConfig } = await import('../src/features/llm-provider/llm-config-validation.js');

beforeEach(() => {
    profileCheck.result = { ok: true };
});

describe('validateLLMConfig with non-string settings (audit probe)', () => {
    it('returns ok:false for the probe\'s combined case instead of throwing', () => {
        expect(() => validateLLMConfig({ chat_provider: {}, chat_model: 42, chat_vllm_url: null })).not.toThrow();
        expect(validateLLMConfig({ chat_provider: {}, chat_model: 42, chat_vllm_url: null }).ok).toBe(false);
    });

    it('returns ok:false when the provider is not a string, even with a valid model and URL', () => {
        for (const chat_provider of [{}, [], ['vllm'], 42, true]) {
            expect(validateLLMConfig({ chat_provider, chat_model: 'harbor-chat', chat_vllm_url: 'http://harbor.local/v1' }).ok).toBe(false);
        }
    });

    it('returns ok:false when the model is not a string', () => {
        for (const chat_model of [42, {}, [], null]) {
            expect(validateLLMConfig({ chat_provider: 'vllm', chat_model, chat_vllm_url: 'http://harbor.local/v1' }).ok).toBe(false);
        }
    });

    it('returns ok:false when the vLLM URL is not a string', () => {
        for (const chat_vllm_url of [null, 42, {}, []]) {
            expect(validateLLMConfig({ chat_provider: 'vllm', chat_model: 'harbor-chat', chat_vllm_url }).ok).toBe(false);
        }
    });

    it('never throws on absent settings', () => {
        expect(validateLLMConfig(null).ok).toBe(false);
        expect(validateLLMConfig().ok).toBe(false);
    });
});

describe('validateLLMConfig with valid string settings (unchanged results)', () => {
    it('accepts a filled-in vLLM config, provider case-insensitively', () => {
        expect(validateLLMConfig({ chat_provider: 'vllm', chat_model: 'harbor-chat', chat_vllm_url: 'http://harbor.local/v1' })).toEqual({ ok: true });
        expect(validateLLMConfig({ chat_provider: 'VLLM', chat_model: 'harbor-chat', chat_vllm_url: 'http://harbor.local/v1' })).toEqual({ ok: true });
    });

    it('accepts OpenRouter with a model, and defaults a missing provider to OpenRouter', () => {
        expect(validateLLMConfig({ chat_provider: 'openrouter', chat_model: 'harbor-chat' })).toEqual({ ok: true });
        expect(validateLLMConfig({ chat_model: 'harbor-chat' })).toEqual({ ok: true });
    });

    it('names the missing piece for an empty model, an empty vLLM URL and an unknown provider', () => {
        expect(validateLLMConfig({ chat_provider: 'openrouter', chat_model: '' }))
            .toEqual({ ok: false, reason: 'Summarization / EventBase extraction model is not set.' });
        expect(validateLLMConfig({ chat_provider: 'vllm', chat_model: 'harbor-chat', chat_vllm_url: '' }))
            .toEqual({ ok: false, reason: 'vLLM Base URL is not set.' });
        expect(validateLLMConfig({ chat_provider: 'cohere', chat_model: 'harbor-chat' }))
            .toEqual({ ok: false, reason: 'Unknown LLM provider: cohere' });
    });

    it('passes the connection-profile check\'s verdict through unchanged', () => {
        expect(validateLLMConfig({ chat_provider: 'connection_profile', chat_connection_profile_id: 'p1' })).toEqual({ ok: true });
        profileCheck.result = { ok: false, reason: 'EventBase: no connection profile is chosen.' };
        expect(validateLLMConfig({ chat_provider: 'connection_profile', chat_connection_profile_id: '' }))
            .toEqual({ ok: false, reason: 'EventBase: no connection profile is chosen.' });
    });
});
