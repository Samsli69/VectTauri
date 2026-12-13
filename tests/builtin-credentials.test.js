/**
 * Unit tests for the built-in shim credential resolver (builtin-credentials.js).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('\0sillytavern-host:/script.js', () => ({
    getRequestHeaders: () => ({ 'Content-Type': 'application/json', 'X-CSRF-Token': 'tok' }),
}));
vi.mock('\0sillytavern-host:/scripts/extensions.js', () => ({
    extension_settings: { vecttauri: {} },
}));
vi.mock('\0sillytavern-host:/extensions.js', () => ({
    extension_settings: { vecttauri: {} },
}));

import {
    KEY_SLOTS,
    forgetBuiltinKey,
    rememberBuiltinKey,
    resetHostSecretProbe,
    resolveBuiltinKey,
    resolveQdrantApiKey,
} from '../src/features/vector-backend/builtin-credentials.js';
import { resetBuiltinStoreProbe } from '../src/features/vector-backend/builtin-store.js';

/** A TauriTavern window whose extension store is the given Map. */
function stubTauriStore(memory, running = true) {
    vi.stubGlobal('window', {
        __TAURI_RUNNING__: running,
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
                        getJson: vi.fn(async ({ namespace, key }) => memory.get(`${namespace}:${key}`) ?? null),
                        deleteJson: vi.fn(async ({ namespace, key }) => { memory.delete(`${namespace}:${key}`); }),
                    },
                },
            },
        },
    });
}

describe('builtin-credentials', () => {
    const realFetch = globalThis.fetch;

    beforeEach(() => {
        resetBuiltinStoreProbe();
        resetHostSecretProbe();
        vi.unstubAllGlobals();
        globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }));
    });

    afterEach(() => {
        globalThis.fetch = realFetch;
        vi.unstubAllGlobals();
    });

    it('is a no-op in rememberBuiltinKey and forgetBuiltinKey when not running in TauriTavern', async () => {
        const setJson = vi.fn();
        const deleteJson = vi.fn();
        vi.stubGlobal('window', {
            __TAURI_RUNNING__: false,
            __TAURITAVERN__: { api: { extension: { store: { setJson, getJson: vi.fn(), deleteJson } } } },
        });
        await rememberBuiltinKey(KEY_SLOTS.openrouter, 'sk-or-test');
        await forgetBuiltinKey(KEY_SLOTS.openrouter);
        expect(setJson).not.toHaveBeenCalled();
        expect(deleteJson).not.toHaveBeenCalled();
    });

    it('uses the local copy first when no secretId is provided', async () => {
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
                            getJson: vi.fn(async ({ namespace, key }) => memory.get(`${namespace}:${key}`) ?? null),
                            deleteJson: vi.fn(async ({ namespace, key }) => { memory.delete(`${namespace}:${key}`); }),
                        },
                    },
                },
            },
        });
        await rememberBuiltinKey(KEY_SLOTS.openrouter, '  sk-or-local  ');
        const resolved = await resolveBuiltinKey(KEY_SLOTS.openrouter);
        expect(resolved).toBe('sk-or-local');
        expect(globalThis.fetch).not.toHaveBeenCalled();

        await forgetBuiltinKey(KEY_SLOTS.openrouter);
        expect(await resolveBuiltinKey(KEY_SLOTS.openrouter)).toBe('');
        // Under TauriTavern the miss must not fall through to the host lookup either.
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('prefers host /api/secrets/find when secretId is supplied and falls back to local copy on 403/masked (outside TauriTavern)', async () => {
        // The host lookup is only reached outside TauriTavern now (under it the host is never
        // asked — see the TauriTavern tests below), so seed the local copy under Tauri, then
        // resolve as a non-Tauri window over the same store.
        const memory = new Map();
        stubTauriStore(memory);
        await rememberBuiltinKey(KEY_SLOTS.openrouter, 'sk-or-local-copy');
        stubTauriStore(memory, false);

        // Plaintext host reply wins when secretId is given
        globalThis.fetch = vi.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({ value: 'sk-or-host-plain' }),
        }));
        expect(await resolveBuiltinKey(KEY_SLOTS.openrouter, { secretId: 'id-1' })).toBe('sk-or-host-plain');
        expect(globalThis.fetch).toHaveBeenCalledWith(
            '/api/secrets/find',
            expect.objectContaining({
                method: 'POST',
                body: JSON.stringify({ key: KEY_SLOTS.openrouter, id: 'id-1' }),
            }),
        );

        // Masked host reply is ignored and falls back to local copy
        globalThis.fetch = vi.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({ value: '*******abc' }),
        }));
        expect(await resolveBuiltinKey(KEY_SLOTS.openrouter, { secretId: 'id-1' })).toBe('sk-or-local-copy');

        // 403 host reply is ignored and falls back to local copy
        globalThis.fetch = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({}) }));
        expect(await resolveBuiltinKey(KEY_SLOTS.openrouter, { secretId: 'id-1' })).toBe('sk-or-local-copy');

        // The 403 latches: further lookups are not even attempted.
        expect(await resolveBuiltinKey(KEY_SLOTS.openrouter, { secretId: 'id-1' })).toBe('sk-or-local-copy');
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    });

    it('returns empty string when neither local copy nor host secret exists', async () => {
        globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ value: '*******xyz' }) }));
        expect(await resolveBuiltinKey(KEY_SLOTS.custom)).toBe('');
    });

    it('stops asking the host for secrets after it refuses key exposure', async () => {
        globalThis.fetch = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({}) }));
        expect(await resolveBuiltinKey(KEY_SLOTS.custom, { secretId: 'profile-secret' })).toBe('');
        expect(await resolveBuiltinKey(KEY_SLOTS.custom, { secretId: 'profile-secret' })).toBe('');
        expect(await resolveBuiltinKey(KEY_SLOTS.openrouter)).toBe('');
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    });

    it('never asks the host for a secret under TauriTavern when there is no local copy, and warns once per session', async () => {
        stubTauriStore(new Map());
        // If the host were asked, it would answer a plaintext key — the shim must not take it.
        globalThis.fetch = vi.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({ value: 'sk-host-plain' }),
        }));
        const logWarn = vi.spyOn((await import('../src/sillytavern/log.js')).log, 'warn').mockImplementation(() => {});

        expect(await resolveBuiltinKey(KEY_SLOTS.custom)).toBe('');
        expect(await resolveBuiltinKey(KEY_SLOTS.vllm, { secretId: 'profile-secret' })).toBe('');
        expect(await resolveBuiltinKey(KEY_SLOTS.openrouter)).toBe('');

        expect(globalThis.fetch).not.toHaveBeenCalled();
        const pasteWarnings = logWarn.mock.calls.filter(([message]) => String(message).includes('paste the key in a VectTauri key box'));
        expect(pasteWarnings).toHaveLength(1);
        logWarn.mockRestore();
    });

    it('returns the local copy under TauriTavern without asking the host, even with a secretId', async () => {
        stubTauriStore(new Map());
        await rememberBuiltinKey(KEY_SLOTS.custom, 'sk-local-copy');
        globalThis.fetch = vi.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({ value: 'sk-host-plain' }),
        }));

        expect(await resolveBuiltinKey(KEY_SLOTS.custom, { secretId: 'profile-secret' })).toBe('sk-local-copy');
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('still falls back to /api/secrets/find outside TauriTavern', async () => {
        vi.stubGlobal('window', { __TAURI_RUNNING__: false });
        globalThis.fetch = vi.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({ value: 'sk-host-plain' }),
        }));

        expect(await resolveBuiltinKey(KEY_SLOTS.custom)).toBe('sk-host-plain');
        expect(await resolveBuiltinKey(KEY_SLOTS.custom, { secretId: 'profile-secret' })).toBe('sk-host-plain');
        expect(globalThis.fetch).toHaveBeenCalledTimes(2);
        expect(globalThis.fetch.mock.calls[0][0]).toBe('/api/secrets/find');
        expect(JSON.parse(globalThis.fetch.mock.calls[1][1].body)).toEqual({ key: KEY_SLOTS.custom, id: 'profile-secret' });
    });

    describe('resolveQdrantApiKey', () => {
        const QDRANT_KEY = 'qd-cloud-key-0123456789abcdef';

        it('uses the slot the Core page Qdrant key box writes', () => {
            expect(KEY_SLOTS.qdrant).toBe('api_key_qdrant');
        });

        it('returns the key VectTauri kept from the Qdrant key box, without asking the host', async () => {
            stubTauriStore(new Map());
            await rememberBuiltinKey(KEY_SLOTS.qdrant, QDRANT_KEY);

            expect(await resolveQdrantApiKey()).toBe(QDRANT_KEY);
            expect(globalThis.fetch).not.toHaveBeenCalled();
        });

        it('does not ask the host for the key when VectTauri has no copy under TauriTavern', async () => {
            // resolveQdrantApiKey only ever runs under TauriTavern (it answers '' outside), and
            // there the host is never asked for exposed secrets: the key-box copy is the source.
            stubTauriStore(new Map());
            globalThis.fetch = vi.fn(async () => ({
                ok: true,
                status: 200,
                json: async () => ({ value: QDRANT_KEY }),
            }));

            expect(await resolveQdrantApiKey()).toBe('');
            expect(globalThis.fetch).not.toHaveBeenCalled();
        });

        it('returns an empty key when there is none, and never leaks what it reads', async () => {
            stubTauriStore(new Map());
            const logWarn = vi.spyOn((await import('../src/sillytavern/log.js')).log, 'warn').mockImplementation(() => {});
            globalThis.fetch = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({}) }));

            expect(await resolveQdrantApiKey()).toBe('');
            expect(globalThis.fetch).not.toHaveBeenCalled();
            expect(JSON.stringify(logWarn.mock.calls)).not.toContain(QDRANT_KEY);
        });

        it('answers empty outside TauriTavern, where a real plugin resolves the key on the server', async () => {
            vi.stubGlobal('window', { __TAURI_RUNNING__: false });
            expect(await resolveQdrantApiKey()).toBe('');
            expect(globalThis.fetch).not.toHaveBeenCalled();
        });
    });
});
