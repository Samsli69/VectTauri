import { describe, it, expect } from 'vitest';
import {
    canonicalJson, labFileName, mergeSettings, redactFailureText, snapshotWithHash, validateOverrides,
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

    // What the settings hold beside settings: a chat's note, a book's records, a character's name.
    const PRIVATE_STORES = {
        story_state_by_chat: { 'chat-uuid': { text: 'Wren hides the harbor key.' } },
        lorebase_books: { 'Harbor lore': { selections: [{ name: 'Wren', lockedToCharacterAvatars: ['Wren.png'] }] } },
        former_character_names: [['Wren', 'Wrenna']],
        eventbase_memory_profiles: [{ key: 'avatar:Wren.png', eventbase_retrieval_top_k: 4 }],
        builtinStores: { 'Wren - harbor': { index: {} } },
        builtinGlobal: { 'Wren - harbor': { model: 'm' } },
        collections: { vecttauri_eventbase_wren: { name: 'Wren' } },
        vecttauri_collection_registry: ['qdrant:custom:vecttauri_eventbase_wren'],
        chat_lock_index: { 'Wren - harbor': ['vecttauri_eventbase_wren'] },
        forced_setting_values_applied: ['wren'],
        a_store_added_later: { 'Wren - harbor': 1 },
    };
    const RUN_SETTINGS = {
        eventbase_retrieval_top_k: 10, rag_context: 'Memories:', embedding_connection_profile_id: null,
        debug_domain: { agent: true }, cleaning: { selectedPreset: 'custom', customPatterns: [{ pattern: '<hud>.*?</hud>' }], enabledBuiltins: ['mvu'] },
    };

    it('leaves out every store the settings hold, one added later included, and keeps what decides a run', () => {
        const { settings } = snapshotWithHash({ ...RUN_SETTINGS, ...PRIVATE_STORES, superadmin: true });
        expect(settings).toEqual(RUN_SETTINGS);
        expect(JSON.stringify(settings)).not.toMatch(/wren/i);
    });

    it('removes a key an error quotes in a URL, and keeps the reason after it', () => {
        expect(redactFailureText('HTTP 502: "e.example/v1?key=SECRET1&v=2" is not a URL. Why? a=b')).toBe('HTTP 502: "e.example/v1?key=[removed]&v=[removed]" is not a URL. Why? a=b');
        expect(redactFailureText('https://bob:SECRET2@q.example refused')).not.toMatch(/SECRET/);
    });

    it('gives the same hash when only a store changed, and another when a setting did', () => {
        const { settingsHash } = snapshotWithHash({ ...RUN_SETTINGS, ...PRIVATE_STORES });
        expect(snapshotWithHash({ ...RUN_SETTINGS, story_state_by_chat: { 'chat-uuid': { text: 'The key is found.' } } }).settingsHash).toBe(settingsHash);
        expect(snapshotWithHash({ ...RUN_SETTINGS, cleaning: { selectedPreset: 'none' } }).settingsHash).not.toBe(settingsHash);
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
            qdrant_url: 'https://bob:hunter2@q.example', milvus_address: 'https://bob:hunter2@m.example', embedding_vllm_url: 'https://e.example/v1?key=SECRET123', chat_vllm_url: 'http://127.0.0.1:8000/v1',
            cleaning: { custom_url: 'https://p.example/?token=SECRET456' }, note: 'see ?page=2',
        });
        expect(JSON.stringify(settings)).not.toMatch(/hunter2|SECRET/);
        expect(settings).toMatchObject({
            chat_vllm_url: 'http://127.0.0.1:8000/v1', note: 'see ?page=2', cleaning: { custom_url: 'https://p.example/?token=[removed]' },
        });
    });
});
