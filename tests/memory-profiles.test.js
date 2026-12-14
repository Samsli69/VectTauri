/** @vitest-environment jsdom */
import { describe, expect, it, vi } from 'vitest';
import { applyMemoryProfile } from '../src/shared/memory-profiles.js';
import { formatStoryArcForInjection } from '../src/shared/eventbase-injection-core.js';
import { previewMemory } from '../src/shared/memory-preview.js';
import { editMemoryProfiles } from '../src/features/settings-panel/memory-profiles.js';
import { formPopup, noticePopup } from '../src/sillytavern/popup.js';
import { saveSettingsDebounced } from '../src/sillytavern/settings.js';

vi.mock('../src/sillytavern/popup.js', () => ({ formPopup: vi.fn(), noticePopup: vi.fn() }));
vi.mock('../src/sillytavern/settings.js', () => ({ saveSettingsDebounced: vi.fn() }));
vi.mock('../src/features/lorebase/index.js', () => ({
    chatCharacters: () => [{ avatar: 'Ana.png', name: 'Ana' }], chatBookNames: () => ['Forest'],
}));

describe('memory preferences', () => {
    const ana = { avatar: 'Ana.png' };
    const settings = { eventbase_retrieval_top_k: 6, eventbase_memory_profiles: [
        { key: 'book:Forest', eventbase_retrieval_top_k: 4, enabled: false },
        { key: 'avatar:Ana.png', eventbase_retrieval_top_k: 12, eventbase_scene_budget: true, eventbase_retrieval_min_importance: 500 },
    ] };
    it('prefers the drafted avatar and applies only valid retrieval fields for one reply', () => {
        const reply = applyMemoryProfile(settings, [ana], ['Forest']);
        expect(reply.eventbase_retrieval_top_k).toBe(12);
        expect(reply.eventbase_scene_budget).toBe(true);
        expect(reply.eventbase_retrieval_min_importance).toBeUndefined();
        expect(settings.eventbase_retrieval_top_k).toBe(6);
        expect(applyMemoryProfile(settings, [], [])).toBe(settings);
    });
    it('uses the first matching book if there is no single active character', () => {
        const reply = applyMemoryProfile(settings, [ana, { avatar: 'B' }], ['Town', 'Forest']);
        expect(reply.eventbase_retrieval_top_k).toBe(4);
        expect(reply.enabled).toBeUndefined();
    });
    it('saves edits to multiple scopes together and can remove a profile', async () => {
        const local = { eventbase_retrieval_top_k: 7 };
        formPopup.mockImplementationOnce((lines, form) => {
            const target = form.querySelector('select');
            const [enable, count] = form.querySelectorAll('input');
            enable.click();
            count.value = '21';
            count.oninput();
            target.selectedIndex = 1;
            target.onchange();
            expect(count.value).toBe('7');
            enable.click();
            return true;
        });
        await editMemoryProfiles(local);
        expect(applyMemoryProfile(local, [ana], []).eventbase_retrieval_top_k).toBe(21);
        expect(local.eventbase_memory_profiles).toHaveLength(2);
        formPopup.mockImplementationOnce((lines, form) => { form.querySelector('input').click(); return true; });
        await editMemoryProfiles(local);
        expect(local.eventbase_memory_profiles.map(row => row.key)).toEqual(['book:Forest']);
        expect(saveSettingsDebounced).toHaveBeenCalledTimes(2);
    });
    it('shows prepared memory and lore as plain text and skips an empty preview', async () => {
        await previewMemory({ texts: {} }, '');
        expect(noticePopup).not.toHaveBeenCalled();
        await previewMemory({ texts: { eventBase: '<b>Secret</b>' } }, 'A forest');
        const { body } = noticePopup.mock.calls[0][1];
        expect(body.querySelector('b')).toBeNull();
        expect(body.textContent).toContain('<b>Secret</b>');
        expect(body.textContent).toContain('A forest');
    });
});

describe('progressive arc compression', () => {
    const event = Object.freeze({ source_window_start: 4, text: 'She left.', cause: 'Betrayal.', result: 'Exile.', locations: ['Town'] });
    const line = (age, shape = 'scene', extra = {}) => formatStoryArcForInjection(
        [{ ...event, ...extra }], shape, [], { arcAgeAt: () => age, notPresent: [['Bo']] },
    ).text;
    it('keeps the timeline, result and audience while reducing older detail', () => {
        expect(line(100)).toContain('Town');
        expect(line(101)).not.toContain('Town');
        expect(line(101)).toContain('Betrayal.');
        expect(line(501)).not.toContain('Betrayal.');
        expect(line(501)).toContain('#4: She left. Exile.');
        expect(line(501)).toContain('Bo');
    });
    it('retains cause for causal chains and protects high importance or disclosed events', () => {
        for (const shape of ['chain', 'why']) expect(line(600, shape)).toContain('Betrayal.');
        for (const fields of [{ importance: 8 }, { informed_characters: ['Bo'] }, { thread_status: ['pending'] }]) {
            expect(line(501, 'scene', fields)).toContain('Town');
        }
    });
});

it('keeps audience and disclosure evidence on old StoryArc lines across compression levels', () => {
    const secret = { source_window_start: 2, text: 'They share a password.', cause: 'A pact.', informed_characters: ['Ana'], locations: ['Tower'] };
    for (const age of [2, 200, 1500]) {
        const { text } = formatStoryArcForInjection([secret], 'chain', [], { arcAgeAt: () => age, notPresent: [['Bo']] });
        expect(text).toContain('Informed then: Ana. Others need separate evidence.');
        expect(text).toContain('Tower');
        expect(text).toContain('Bo');
    }
});
