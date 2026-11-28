/**
 * Unit tests for LoreBase Fast and Cheap [Jev] WebView decisions client (builtin-decisions.js).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('\0sillytavern-host:/script.js', () => ({
    getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
}));
vi.mock('\0sillytavern-host:/scripts/extensions.js', () => ({
    extension_settings: { vecttauri: {} },
}));
vi.mock('\0sillytavern-host:/extensions.js', () => ({
    extension_settings: { vecttauri: {} },
}));

import {
    askDecisionsInWebView,
    checkedQuestions,
    decisionsEndpoint,
} from '../src/features/vector-backend/builtin-decisions.js';
import { KEY_SLOTS, rememberBuiltinKey } from '../src/features/vector-backend/builtin-credentials.js';
import { resetBuiltinStoreProbe } from '../src/features/vector-backend/builtin-store.js';

const QUESTIONS = {
    e1: { type: 'noul', instructions: 'Need Lighthouse?' },
    e2: { type: 'noul', instructions: 'Need Harbor?' },
};

describe('builtin-decisions', () => {
    const realFetch = globalThis.fetch;

    beforeEach(() => {
        resetBuiltinStoreProbe();
        vi.unstubAllGlobals();
    });

    afterEach(() => {
        globalThis.fetch = realFetch;
        vi.unstubAllGlobals();
    });

    it('builds endpoints for OpenRouter, Custom base URL, and existing /systemone URLs', () => {
        expect(decisionsEndpoint('openrouter')).toBe('https://openrouter.ai/api/v1/systemone');
        expect(decisionsEndpoint('custom', 'https://jev.example.com/api/')).toBe('https://jev.example.com/api/systemone');
        expect(decisionsEndpoint('custom', 'https://jev.example.com/api/systemone')).toBe('https://jev.example.com/api/systemone');
        expect(() => decisionsEndpoint('ollama', 'http://localhost:11434')).toThrow(RangeError);
        expect(() => decisionsEndpoint('custom', '')).toThrow(RangeError);
        expect(() => decisionsEndpoint('custom', 'ftp://jev.example.com')).toThrow(RangeError);
    });

    it('validates yes-or-no questions', () => {
        expect(checkedQuestions({ e1: { type: 'noul', instructions: 'Need?' } })).toEqual({
            e1: { type: 'noul', instructions: 'Need?' },
        });
        expect(() => checkedQuestions({})).toThrow(RangeError);
        expect(() => checkedQuestions({ e1: { type: 'other', instructions: 'Need?' } })).toThrow(RangeError);
        expect(() => checkedQuestions({ e1: { type: 'noul', instructions: '   ' } })).toThrow(RangeError);
    });

    it('returns 501 when OpenRouter has no stored or host key', async () => {
        globalThis.fetch = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({}) }));
        await expect(askDecisionsInWebView({
            source: 'openrouter',
            model: 'typesafe/jev-1.14',
            state: 'Scene text',
            questions: QUESTIONS,
        })).rejects.toMatchObject({ status: 501 });
    });

    it('sends Custom request without Authorization when keyless and parses answers + usage', async () => {
        const calls = [];
        globalThis.fetch = vi.fn(async (url, init) => {
            calls.push({ url: String(url), init });
            if (url === '/api/secrets/find') return { ok: false, status: 404, json: async () => ({}) };
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    answers: { e1: { noul: 0.85 }, e2: { noul: 0.12 } },
                    usage: { input_tokens: 420, cost: 0.00021 },
                }),
            };
        });

        const res = await askDecisionsInWebView({
            source: 'custom',
            apiUrl: 'https://jev.local/v1',
            model: 'jev-1.14.0',
            state: 'Scene text',
            questions: QUESTIONS,
        });

        expect(res).toEqual({
            yes: { e1: 0.85, e2: 0.12 },
            inputTokens: 420,
            usd: 0.00021,
        });
        const j = calls.find(c => c.url === 'https://jev.local/v1/systemone');
        expect(j).toBeDefined();
        expect(j.init.headers.Authorization).toBeUndefined();
        expect(j.init.redirect).toBe('error');
    });

    it('uses the Custom local key without asking TauriTavern to expose the profile secret', async () => {
        const memory = new Map();
        vi.stubGlobal('window', {
            __TAURI_RUNNING__: true,
            __TAURITAVERN__: {
                api: {
                    extension: {
                        store: {
                            setJson: vi.fn(async ({ namespace, key, value }) => { memory.set(`${namespace}:${key}`, value); }),
                            tryGetJson: vi.fn(async ({ namespace, key }) => (
                                memory.has(`${namespace}:${key}`)
                                    ? { found: true, value: memory.get(`${namespace}:${key}`) }
                                    : { found: false }
                            )),
                            getJson: vi.fn(),
                            deleteJson: vi.fn(),
                        },
                    },
                },
            },
        });
        await rememberBuiltinKey(KEY_SLOTS.custom, 'sk-nano-local');

        const calls = [];
        globalThis.fetch = vi.fn(async (url, init) => {
            calls.push({ url: String(url), init });
            if (url === '/api/secrets/find') return { ok: false, status: 403, json: async () => ({}) };
            return {
                ok: true,
                status: 200,
                json: async () => ({ answers: { e1: { noul: 0.8 }, e2: { noul: 0.2 } }, usage: {} }),
            };
        });

        await askDecisionsInWebView({
            source: 'custom',
            apiUrl: 'https://nano-gpt.com/api/v1',
            model: 'typesafe/jev-1.14',
            secret_id: 'nano-profile-secret',
            state: 'Scene text',
            questions: QUESTIONS,
        });

        expect(calls.some(call => call.url === '/api/secrets/find')).toBe(false);
        const request = calls.find(call => call.url === 'https://nano-gpt.com/api/v1/systemone');
        expect(request.init.headers.Authorization).toBe('Bearer sk-nano-local');
    });

    it('sends the Jev key box copy before the provider key, without asking TauriTavern', async () => {
        const memory = new Map();
        vi.stubGlobal('window', {
            __TAURI_RUNNING__: true,
            __TAURITAVERN__: {
                api: {
                    extension: {
                        store: {
                            setJson: vi.fn(async ({ namespace, key, value }) => { memory.set(`${namespace}:${key}`, value); }),
                            tryGetJson: vi.fn(async ({ namespace, key }) => (
                                memory.has(`${namespace}:${key}`)
                                    ? { found: true, value: memory.get(`${namespace}:${key}`) }
                                    : { found: false }
                            )),
                            getJson: vi.fn(),
                            deleteJson: vi.fn(),
                        },
                    },
                },
            },
        });
        await rememberBuiltinKey(KEY_SLOTS.custom, 'sk-custom-other');
        await rememberBuiltinKey(KEY_SLOTS.jev, 'sk-jev-own');

        const calls = [];
        globalThis.fetch = vi.fn(async (url, init) => {
            calls.push({ url: String(url), init });
            return {
                ok: true,
                status: 200,
                json: async () => ({ answers: { e1: { noul: 0.8 }, e2: { noul: 0.2 } }, usage: {} }),
            };
        });

        await askDecisionsInWebView({
            source: 'custom',
            apiUrl: 'https://nano-gpt.com/api/v1',
            model: 'typesafe/jev-1.14',
            secret_id: 'nano-profile-secret',
            state: 'Scene text',
            questions: QUESTIONS,
        });

        expect(calls.some(call => call.url === '/api/secrets/find')).toBe(false);
        const request = calls.find(call => call.url === 'https://nano-gpt.com/api/v1/systemone');
        expect(request.init.headers.Authorization).toBe('Bearer sk-jev-own');
    });

    it('sends OpenRouter Bearer key from local store and scrubs raw non-OK server replies', async () => {
        const memory = new Map();
        vi.stubGlobal('window', {
            __TAURI_RUNNING__: true,
            __TAURITAVERN__: {
                api: {
                    extension: {
                        store: {
                            setJson: vi.fn(async ({ namespace, key, value }) => { memory.set(`${namespace}:${key}`, value); }),
                            tryGetJson: vi.fn(async ({ namespace, key }) => (
                                memory.has(`${namespace}:${key}`)
                                    ? { found: true, value: memory.get(`${namespace}:${key}`) }
                                    : { found: false }
                            )),
                            getJson: vi.fn(),
                            deleteJson: vi.fn(),
                        },
                    },
                },
            },
        });
        await rememberBuiltinKey(KEY_SLOTS.openrouter, 'sk-or-secret-999');

        globalThis.fetch = vi.fn(async () => ({
            ok: false,
            status: 401,
            statusText: 'Unauthorized',
            text: async () => 'Invalid key sk-or-secret-999',
        }));

        let caught;
        try {
            await askDecisionsInWebView({
                source: 'openrouter',
                model: 'typesafe/jev-1.14',
                state: 'Scene text',
                questions: QUESTIONS,
            });
        } catch (err) {
            caught = err;
        }
        expect(caught).toBeDefined();
        expect(caught.status).toBe(502);
        expect(caught.message).toContain('401');
        expect(caught.message).not.toContain('sk-or-secret-999');

        // Missing noul score throws 502
        globalThis.fetch = vi.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({ answers: { e1: { noul: 0.8 }, e2: {} } }),
        }));
        await expect(askDecisionsInWebView({
            source: 'openrouter',
            model: 'typesafe/jev-1.14',
            state: 'Scene text',
            questions: QUESTIONS,
        })).rejects.toMatchObject({ status: 502 });
    });
});
