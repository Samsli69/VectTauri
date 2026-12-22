import { describe, it, expect } from 'vitest';
import {
    canonicalJson, labFileName, mergeSettings, snapshotWithHash, validateOverrides,
} from '../src/shared/lab-report.js';

describe('shared lab report helpers', () => {
    it('names a lab file by its prefix, a slug of the name and a UTC stamp', () => {
        expect(labFileName('vectfox-lorebase-bench', 'Harbor chat', new Date('2026-12-20T10:11:12.345Z')))
            .toBe('vectfox-lorebase-bench-harbor-chat-20261220T101112Z.json');
        expect(labFileName('vectfox-lorebase-bench', '', new Date('2026-12-20T10:11:12.345Z')))
            .toBe('vectfox-lorebase-bench-dataset-20261220T101112Z.json');
    });

    it('redacts credential-looking settings in a snapshot and hashes it', () => {
        const { settings, settingsHash } = snapshotWithHash({ x: 1, openrouter_api_key: 'k', collections: { a: 1 } });
        expect(settings).toEqual({ x: 1, openrouter_api_key: '[redacted]' });
        expect(settingsHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('merges validated overrides over settings without touching either', () => {
        const base = { a: { b: 1, c: 2 }, d: [1] };
        const { overrides } = validateOverrides('{"a":{"b":5},"d":[2]}');
        expect(mergeSettings(base, overrides)).toEqual({ a: { b: 5, c: 2 }, d: [2] });
        expect(base).toEqual({ a: { b: 1, c: 2 }, d: [1] });
        expect(validateOverrides('{"__proto__":{"x":1}}').ok).toBe(false);
        expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    });

    it('removes a password or key written into a stored URL, and leaves an ordinary URL as it is', () => {
        const { settings } = snapshotWithHash({
            qdrant_url: 'https://bob:hunter2@q.example', embedding_vllm_url: 'https://e.example/v1?key=SECRET123', chat_vllm_url: 'http://127.0.0.1:8000/v1',
            nested: { custom_url: 'https://p.example/?token=SECRET456' }, note: 'see ?page=2',
        });
        expect(JSON.stringify(settings)).not.toMatch(/hunter2|SECRET/);
        expect(settings).toMatchObject({ chat_vllm_url: 'http://127.0.0.1:8000/v1', note: 'see ?page=2' });
    });
});
