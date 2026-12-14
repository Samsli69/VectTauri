/** @vitest-environment jsdom */
/* global document */
import { expect, it, vi } from 'vitest';
import { bindRpOptions, rpOptionsMarkup } from '../src/features/settings-panel/rp-options.js';

vi.mock('../src/sillytavern/connection-profiles.js', () => ({
    listConnectionProfileChoices: () => [{ id: 'my-profile', name: 'Memory', isSupported: true }],
}));
vi.mock('../src/sillytavern/settings.js', () => ({ saveSettingsDebounced: vi.fn() }));
vi.mock('../src/sillytavern/user.js', () => ({}));
vi.mock('../src/sillytavern/popup.js', () => ({}));
vi.mock('../src/features/eventbase/index.js', () => ({}));
vi.mock('../src/features/collections/index.js', () => ({}));
vi.mock('../src/features/llm-provider/index.js', () => ({ spendingSummary: () => null }));
vi.mock('../src/features/settings-panel/number-setting.js', () => ({ bindNumberSetting: vi.fn() }));

it('mounts the RP options, checks limits and changes language without translating profile names', () => {
    document.body.innerHTML = '<div id="VectFox_settings">' + rpOptionsMarkup() + '</div>';
    const settings = { llm_daily_limit_usd: 1, eventbase_simple_profile_id: 'my-profile' };
    bindRpOptions(settings);
    expect(document.body.textContent).toContain('Check the per-call reserve');
    document.querySelector('#VectFox_eventbase_memory_tiers').click();
    expect(settings.eventbase_memory_tiers).toBe(true);
    const language = document.querySelector('#VectFox_ui_language');
    language.value = 'fr';
    language.onchange();
    expect(document.body.textContent).toContain('Mémoire sensorielle');
    const profile = document.querySelector('#VectFox_eventbase_simple_profile_id');
    expect(profile.value).toBe('my-profile');
    expect(profile.selectedOptions[0].textContent).toBe('Memory');
});
