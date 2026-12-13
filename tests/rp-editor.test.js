/** @vitest-environment jsdom */
/* global document */
import { beforeEach, expect, it, vi } from 'vitest';
import { bindEditor, editorMarkup } from '../src/features/diagnostics/rp-editor.js';

const host = vi.hoisted(() => ({ uuid: 'first', record: {}, save: vi.fn(), inject: vi.fn() }));
vi.mock('../src/shared/collection-ids.js', () => ({ getChatUUID: () => host.uuid }));
vi.mock('../src/features/vecttauri/index.js', () => ({
    getStoryStateRecord: () => ({ ...host.record }),
    getStoryStateText: () => host.record.text,
    setStoryStateText: host.save,
    resolveStoryStateConfig: settings => ({ enabled: settings.enabled, maxChars: settings.limit }),
    runStoryStateInjection: host.inject,
}));

const field = key => document.getElementById('vectfox_relation_' + key);
const button = key => document.querySelector(`[data-rp-edit="${key}"]`);
const message = () => document.querySelector('[data-rp-message]').textContent;
const click = async key => {
    const before = message();
    button(key).click();
    await vi.waitFor(() => expect(message()).not.toBe(before), { interval: 5 });
};
const original = 'SITUATION\nRain.\nRELATIONSHIPS\n- Bo → Ana — Loyal\nGOALS AND OPEN THREADS\nFind Mira.';

beforeEach(() => {
    host.uuid = 'first';
    host.record = { text: original, updatedAt: 12 };
    host.inject.mockClear();
    host.save.mockReset().mockImplementation((_uuid, text) => { host.record.text = text; });
    document.body.innerHTML = '<main></main>';
    const root = document.querySelector('main');
    bindEditor(root, { enabled: false, limit: 300 });
    root.innerHTML = editorMarkup();
    field('from').value = 'Ana';
    field('to').value = 'Bo';
});

it('loads, saves, edits and removes one direction while preserving the other notes', async () => {
    const refresh = vi.fn();
    document.addEventListener('vecttauri:story-state-updated', refresh, { once: true });
    expect(button('save').disabled).toBe(true);
    await click('load');
    expect(field('note').value).toBe('');
    expect(button('remove').disabled).toBe(true);
    field('note').value = 'Distrustful';
    await click('save');
    expect(host.save).toHaveBeenCalledWith('first', original.replace('RELATIONSHIPS', 'RELATIONSHIPS\n- Ana → Bo — Distrustful'), 300);
    expect(refresh).toHaveBeenCalledOnce();
    expect(host.inject).toHaveBeenCalledOnce();
    expect(message()).toContain('off');
    field('from').value = 'ana';
    await click('load');
    expect(field('note').value).toBe('Distrustful');
    field('note').value = 'On better terms';
    await click('save');
    expect(host.record.text).toContain('- ana → Bo — On better terms');
    await click('load');
    await click('remove');
    expect(host.record.text).toBe(original);
});

it.each(['chat', 'text', 'timestamp', 'draft', 'pair'])('blocks stale changes to the %s', async which => {
    await click('load');
    field('note').value = 'Trusts';
    if (which === 'chat') host.uuid = 'second';
    if (which === 'text') host.record.text += '\nchanged';
    if (which === 'timestamp') host.record.updatedAt++;
    if (which === 'draft') host.record.rebuildDraft = { text: 'Partial' };
    if (which === 'pair') field('to').value = 'Ray';
    await click('save');
    expect(host.save).not.toHaveBeenCalled();
    expect(host.inject).not.toHaveBeenCalled();
});

it('refuses truncation and keeps the editor available to correct the text', async () => {
    host.record.text = 'SITUATION\n' + 'a'.repeat(250);
    await click('load');
    field('note').value = 'long'.repeat(25);
    await click('save');
    expect(message()).toContain('/300');
    expect(host.save).not.toHaveBeenCalled();
    field('note').value = 'Trust';
    await click('save');
    expect(host.record.text).toContain('\nRELATIONSHIPS\n- Ana → Bo — Trust');
});

it('does not save in a closed chat, with markup or with ambiguous entries', async () => {
    host.uuid = null;
    await click('load');
    expect(message()).toContain('Open a chat');
    host.uuid = 'first';
    field('from').value = '<img>';
    await click('load');
    expect(button('save').disabled).toBe(true);
    field('from').value = 'Ana';
    host.record.text = original + '\nRELATIONSHIPS\n- Ana → Bo — Unclear';
    await click('load');
    expect(button('save').disabled).toBe(true);
    expect(host.save).not.toHaveBeenCalled();
});

it('invalidates edits when a name changes and refuses injected macros', async () => {
    await click('load');
    field('note').value = '{{user}}';
    await click('save');
    expect(host.save).not.toHaveBeenCalled();
    const from = field('from');
    from.value = 'Ray';
    from.dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
    expect(button('save').disabled).toBe(true);
    expect(field('note').value).toBe('');
});

it('can remove a sole entry and leaves text in other sections alone', async () => {
    host.record.text = '';
    await click('load');
    field('note').value = 'Allies';
    await click('save');
    await click('load');
    await click('remove');
    expect(host.record.text).toBe('');
    host.record.text = original + '\n- Ana → Bo — Different goal';
    await click('load');
    expect(button('save').disabled).toBe(true);
    expect(button('remove').disabled).toBe(true);
});
