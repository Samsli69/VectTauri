/** @vitest-environment jsdom */
/* global document */
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountDashboard } from '../src/features/diagnostics/rp-dashboard.js';
import { localizePanel } from '../src/shared/rp-locale.js';
import { configureSpending, reserveModelCall, spendingSummary } from '../src/features/llm-provider/model-spending.js';
import { memoryDiscount, memoryDetails, consolidateMemories } from '../src/features/eventbase/memory-tiers.js';
import { buildExtractionPrompt, validateEvent } from '../src/features/eventbase/eventbase-schema.js';

/**
 * Node 26 defines a global `localStorage` that throws unless `--localstorage-file` is passed. In
 * Vitest's jsdom environment that global shadows jsdom's own Storage, so `globalThis.localStorage`
 * is undefined here on Node 26 while it works on Node 24. The spending ledger reads it and this
 * file clears it between tests; a plain in-memory Storage keeps the suite identical on both.
 */
function memoryStorage() {
    const entries = new Map();
    return {
        getItem: key => (entries.has(String(key)) ? entries.get(String(key)) : null),
        setItem: (key, value) => { entries.set(String(key), String(value)); },
        removeItem: key => { entries.delete(String(key)); },
        clear: () => { entries.clear(); },
        key: index => [...entries.keys()][index] ?? null,
        get length() { return entries.size; },
    };
}

beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    configureSpending(() => ({}), () => '');
});

it('charges one reserve per concurrent call, reconciles prices and resets by UTC date', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-30T23:59:59Z'));
    const settings = { llm_daily_limit_usd: 0.2, llm_monthly_limit_usd: 0.21, llm_call_reserve_usd: 0.1 };
    configureSpending(() => settings, () => 'alice');
    vi.stubGlobal('navigator', { locks: { request: async (_, options, task) => task() } });
    const [finish, unknown] = await Promise.all([reserveModelCall(), reserveModelCall()]);
    await expect(reserveModelCall()).rejects.toThrow('daily');
    await finish(0.02);
    await finish(0);
    await unknown(null);
    expect(spendingSummary()).toEqual({ dayUsd: 0.12, monthUsd: 0.12, unknownCalls: 1 });
    vi.advanceTimersByTime(2000);
    expect(spendingSummary().dayUsd).toBe(0);
    await expect(reserveModelCall()).rejects.toThrow('monthly');
    vi.advanceTimersByTime(86400000);
    expect(spendingSummary().monthUsd).toBe(0);
});

it('requires a working ledger only with limits enabled', async () => {
    expect(reserveModelCall()).toBeNull();
    configureSpending(() => ({ llm_daily_limit_usd: 1, llm_call_reserve_usd: 0.01 }), () => 'test');
    vi.stubGlobal('navigator', {});
    await expect(reserveModelCall()).rejects.toThrow('Web Locks');
});

it('restricts sensory details to observed public facts and respects custom extraction prompts', () => {
    const event = { event_type: 'discovery', importance: 5, summary: 'A bell rings.', state_basis: 'observed', habit: 'Taps twice', sensory_detail: '  Dull sound  ' };
    expect(validateEvent(event).event.sensory_detail).toBe('Dull sound');
    expect(memoryDetails({ ...event, informed_characters: ['Bo'] })).toEqual({});
    expect(memoryDetails({ ...event, state_basis: 'belief' })).toEqual({});
    const prompt = custom => buildExtractionPrompt('scene', 3, custom, 'intl', '', false, true, true);
    expect(prompt('')).toContain('sensory_detail');
    expect(prompt('{{text}}')).toBe('scene');
});

it('protects turning points, persistent memories and distinct occurrences', () => {
    const event = { text: 'Bell', state_basis: 'observed', source_window_start: 2, source_window_end: 5 };
    expect(memoryDiscount(event, 1000, 0.1)).toBeGreaterThan(0);
    for (const extra of [{ evolution: {} }, { should_persist: true }, { open_threads: ['Key'] }, { importance: 9 }]) {
        expect(memoryDiscount({ ...event, ...extra }, 1000, 0.1)).toBe(0);
    }
    const later = { ...event, source_window_start: 8, source_window_end: 10 };
    expect(consolidateMemories([event, event, later], () => true)).toEqual([event, later]);
});

it('filters the timeline, keeps relationship direction and never renders private details', () => {
    const root = document.createElement('div');
    root.innerHTML = '<div data-rp-dashboard></div><div class="vfx-nav-group">Memory</div>';
    const event = { characters: ['Ana', 'Bo'], state_basis: 'observed', source_window_end: 0, summary: 'Ana trusts Bo.', open_threads: ['Key'] };
    mountDashboard(root, [event, { ...event, source_window_end: 1, summary: 'Hidden', items: ['Secret'], informed_characters: ['Ana'] }]);
    expect(root.querySelector('.vfx-rp-edge').textContent).toBe('AnaTrust → #0Bo');
    expect(root.textContent).toContain('Private disclosure');
    expect(root.textContent).not.toMatch(/Hidden|Secret/);
    const slider = root.querySelector('input');
    slider.value = 0;
    slider.onchange();
    expect(root.textContent).not.toContain('Private disclosure');
    localizePanel(root, 'fr');
    expect(root.textContent).toContain('Mémoire');
    localizePanel(root, 'en');
    expect(root.textContent).toContain('Memory');
});
