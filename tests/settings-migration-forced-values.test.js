/**
 * settings-migration-forced-values.test.js — a forced setting value applies once per push, over a saved value, and
 * never on a new install. Pure in-memory, no SillyTavern imports.
 */
import { describe, it, expect } from 'vitest';
import {
    FORCED_SETTING_VALUES,
    forcedSettingValueIds,
    migration_apply_forced_setting_values,
} from '../src/app/settings-migration-forced-values.js';

const pushes = Object.freeze([
    Object.freeze({ id: 'budget-4000', key: 'lore_budget', value: 4000 }),
    Object.freeze({ id: 'mode-fast', key: 'mode', value: 'fast' }),
]);

describe('migration_apply_forced_setting_values', () => {
    it('overwrites a value the user saved and records the push', () => {
        const settings = { lore_budget: 3000, mode: 'fast', other: true, forced_setting_values_applied: [] };
        const result = migration_apply_forced_setting_values(settings, pushes);
        expect(settings.lore_budget).toBe(4000);
        expect(settings.other).toBe(true);
        expect(settings.forced_setting_values_applied).toEqual(['budget-4000', 'mode-fast']);
        expect(result).toEqual({ migrated: 2, ids: ['budget-4000', 'mode-fast'], keys: ['lore_budget'] });
    });

    it('runs a push only once, so the value the user sets after it stays', () => {
        const settings = { lore_budget: 3000 };
        migration_apply_forced_setting_values(settings, pushes);
        settings.lore_budget = 6000;
        const again = migration_apply_forced_setting_values(settings, pushes);
        expect(settings.lore_budget).toBe(6000);
        expect(again).toEqual({ migrated: 0, ids: [], keys: [] });
    });

    it('applies every push on an install with no record, and a later push of the same key wins', () => {
        const settings = { lore_budget: 3000 };
        const later = [...pushes, { id: 'budget-5000', key: 'lore_budget', value: 5000 }];
        migration_apply_forced_setting_values(settings, later);
        expect(settings.lore_budget).toBe(5000);
        expect(settings.forced_setting_values_applied).toEqual(['budget-4000', 'mode-fast', 'budget-5000']);
    });

    it('applies only the pushes added since the last start', () => {
        const settings = { lore_budget: 3000, mode: 'high', forced_setting_values_applied: ['budget-4000'] };
        const result = migration_apply_forced_setting_values(settings, pushes);
        expect(settings.lore_budget).toBe(3000);
        expect(settings.mode).toBe('fast');
        expect(settings.forced_setting_values_applied).toEqual(['budget-4000', 'mode-fast']);
        expect(result.ids).toEqual(['mode-fast']);
    });

    it('applies nothing on a new install, which records every push as applied', () => {
        const settings = { lore_budget: 4500, forced_setting_values_applied: forcedSettingValueIds(pushes) };
        expect(migration_apply_forced_setting_values(settings, pushes)).toEqual({ migrated: 0, ids: [], keys: [] });
        expect(settings.lore_budget).toBe(4500);
    });

    it('writes a copy of an object value, never the listed one', () => {
        const listed = Object.freeze({ id: 'weights', key: 'weights', value: { a: 1 } });
        const settings = {};
        const result = migration_apply_forced_setting_values(settings, [listed]);
        settings.weights.a = 2;
        expect(listed.value.a).toBe(1);
        expect(result.keys).toEqual(['weights']);
        expect(migration_apply_forced_setting_values({ weights: { a: 1 } }, [listed]).keys).toEqual([]);
    });

    it('is safe on empty or non-object settings', () => {
        expect(migration_apply_forced_setting_values(null, pushes)).toEqual({ migrated: 0, ids: [], keys: [] });
        expect(migration_apply_forced_setting_values(undefined, pushes)).toEqual({ migrated: 0, ids: [], keys: [] });
        expect(migration_apply_forced_setting_values({}, [])).toEqual({ migrated: 0, ids: [], keys: [] });
    });
});

describe('FORCED_SETTING_VALUES', () => {
    it('gives each push its own ID and a setting key', () => {
        const ids = FORCED_SETTING_VALUES.map(push => push.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const push of FORCED_SETTING_VALUES) {
            expect(typeof push.id === 'string' && push.id.length > 0).toBe(true);
            expect(typeof push.key === 'string' && push.key.length > 0).toBe(true);
            expect('value' in push).toBe(true);
        }
        expect(forcedSettingValueIds()).toEqual(ids);
    });

    it('sets an older install to 15 recent events, 1 message kept verbatim and the chat at depth 2, its switches untouched', () => {
        const settings = {
            summarizer_injection_count: 20, eventbase_ghost_keep_recent: 10, position: 0, depth: 4,
            summarizer_injection_enabled: false, eventbase_ghost_enabled: false,
        };
        migration_apply_forced_setting_values(settings);
        expect(settings).toMatchObject({
            summarizer_injection_count: 15, eventbase_ghost_keep_recent: 1, position: 1, depth: 2,
            summarizer_injection_enabled: false, eventbase_ghost_enabled: false,
        });
        expect(settings.forced_setting_values_applied).toEqual(FORCED_SETTING_VALUES.map(push => push.id));
    });

    it('empties a saved extraction prompt once, so extraction sends the built-in one', () => {
        const settings = { eventbase_custom_prompt: 'An older prompt: {{text}} {{maxCount}}', cjk_tokenizer_mode: 'jieba' };
        migration_apply_forced_setting_values(settings);
        expect(settings.eventbase_custom_prompt).toBe('');
        expect(settings.cjk_tokenizer_mode).toBe('jieba');
        settings.eventbase_custom_prompt = 'Written after the upgrade: {{text}}';
        migration_apply_forced_setting_values(settings);
        expect(settings.eventbase_custom_prompt).toBe('Written after the upgrade: {{text}}');
    });

    // The pushes listed before the native-rerank one: an install that has applied those but not the new push isolates
    // what the new push alone does (final-review Important 1: the default flip in src/index.js never reaches an
    // install whose saved settings already hold eventbase_native_rerank: true).
    const PRE_NATIVE_RERANK_IDS = [
        'summarizer-injection-count-15', 'ghosting-keep-recent-1', 'injection-position-in-chat', 'injection-depth-2',
        'eventbase-extraction-prompt-built-in',
    ];

    it('turns native rerank off on an inherited settings holding eventbase_native_rerank: true, once', () => {
        const settings = { eventbase_native_rerank: true, forced_setting_values_applied: [...PRE_NATIVE_RERANK_IDS] };
        const result = migration_apply_forced_setting_values(settings);
        expect(settings.eventbase_native_rerank).toBe(false);
        expect(result).toEqual({ migrated: 1, ids: ['eventbase-native-rerank-off'], keys: ['eventbase_native_rerank'] });
        expect(settings.forced_setting_values_applied).toEqual([...PRE_NATIVE_RERANK_IDS, 'eventbase-native-rerank-off']);
    });

    it('never turns native rerank off again once the push is recorded, so a manual re-enable stays', () => {
        const inherited = { eventbase_native_rerank: true, forced_setting_values_applied: [...PRE_NATIVE_RERANK_IDS] };
        migration_apply_forced_setting_values(inherited);
        inherited.eventbase_native_rerank = true;
        const again = migration_apply_forced_setting_values(inherited);
        expect(inherited.eventbase_native_rerank).toBe(true);
        expect(again).toEqual({ migrated: 0, ids: [], keys: [] });

        const recorded = {
            eventbase_native_rerank: true,
            forced_setting_values_applied: [...PRE_NATIVE_RERANK_IDS, 'eventbase-native-rerank-off'],
        };
        expect(migration_apply_forced_setting_values(recorded).migrated).toBe(0);
        expect(recorded.eventbase_native_rerank).toBe(true);
    });

    it('changes nothing but eventbase_native_rerank and the applied record when only its push is outstanding', () => {
        const settings = {
            summarizer_injection_count: 15, eventbase_ghost_keep_recent: 1, position: 1, depth: 2,
            eventbase_custom_prompt: '', eventbase_native_rerank: true, lore_budget: 3000, mode: 'high',
            forced_setting_values_applied: [...PRE_NATIVE_RERANK_IDS],
        };
        const before = structuredClone(settings);
        migration_apply_forced_setting_values(settings);
        expect(settings).toEqual({
            ...before,
            eventbase_native_rerank: false,
            forced_setting_values_applied: [...PRE_NATIVE_RERANK_IDS, 'eventbase-native-rerank-off'],
        });
    });

    it('turns on neither Summarizer Injection nor ghosting where the install saved no switch', () => {
        const settings = { summarizer_injection_count: 20 };
        migration_apply_forced_setting_values(settings);
        expect(settings).not.toHaveProperty('summarizer_injection_enabled');
        expect(settings).not.toHaveProperty('eventbase_ghost_enabled');
    });
});
