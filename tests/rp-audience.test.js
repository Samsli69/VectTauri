/** @vitest-environment jsdom */
/* global document */
import { expect, it, vi } from 'vitest';
import { mountAudience, sameDisclosure } from '../src/features/diagnostics/rp-audience.js';

const row = { event_id: 'pair', source_window_end: 5, text: '[other] <b>Secret</b>', characters: ['Éva', 'Bo'], informed_characters: ['Éva'] };

it('shows a private summary only on selection, escapes it and submits one explicit audience edit', async () => {
    const host = document.createElement('div');
    const save = vi.fn(async () => true);
    const finish = vi.fn();
    mountAudience(host, [row], save, finish);
    const select = host.querySelector('select');
    expect(host.textContent).not.toContain('Secret');
    select.value = '0';
    select.dispatchEvent(new document.defaultView.Event('change'));
    expect(host.textContent).toContain('<b>Secret</b>');
    expect(host.querySelector('b')).toBeNull();
    const submit = host.querySelector('button');
    submit.click();
    expect(save).not.toHaveBeenCalled();
    host.querySelectorAll('input')[1].click();
    submit.click();
    submit.click();
    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith(row, ['Éva', 'Bo']);
    await vi.waitFor(() => expect(finish).toHaveBeenCalledWith(expect.stringContaining('saved')));
});

it('blocks a stale audience, cast, summary or message source', () => {
    const stored = { ...row, summary: '<b>Secret</b>' };
    expect(sameDisclosure(row, stored)).toBe(true);
    for (const change of [{ characters: ['Ana'] }, { informed_characters: [] }, { summary: 'Different' }, { source_message_hashes: ['x'] }]) {
        expect(sameDisclosure(row, { ...stored, ...change })).toBe(false);
    }
});
