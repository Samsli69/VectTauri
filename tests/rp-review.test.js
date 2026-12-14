/** @vitest-environment jsdom */
/* global document */
import { beforeEach, it, vi, expect } from 'vitest';
import { bindReview, reviewMarkup, storyReview } from '../src/features/diagnostics/rp-review.js';
import { branchCheck, hashSourceMessage } from '../src/features/eventbase/eventbase-message-hash.js';
import { clearContextReport, contextUsage, finishContextReport, recordMemoryBlocks, startContextReport } from '../src/shared/context-report.js';
import { EVENTBASE_PROMPT_TAG } from '../src/shared/constants.js';

const host = vi.hoisted(() => ({ embed: vi.fn(), count: vi.fn(), books: vi.fn() }));
vi.mock('../src/features/vector-backend/index.js', () => ({ getQueryVectors: host.embed }));
vi.mock('../src/features/lorebase/index.js', () => ({ loreHealth: host.books }));
vi.mock('../src/sillytavern/tokenizers.js', () => ({ getTokenCountAsync: host.count }));
let dispose;

function reply(index) {
    const slots = { [EVENTBASE_PROMPT_TAG]: { value: 'Our event block' } };
    recordMemoryBlocks(startContextReport([]), slots, 61440, 0, [{ text: 'Ana trusts her friend Bo.' }]);
    finishContextReport(index + 1, [{ mesId: index, oaiTotalTokens: 50000, worldInfoString: 'Bo has the trust of Ana.' }]);
}

beforeEach(() => {
    dispose?.();
    clearContextReport();
    vi.clearAllMocks();
    document.body.innerHTML = reviewMarkup();
    dispose = bindReview(document.body.firstElementChild, { vector_backend: 'qdrant' });
});

const click = name => document.querySelector(`[data-rp-review="${name}"]`).click();
const output = () => document.querySelector('[data-rp-results]').textContent;

it('keeps bounded anonymous history and clears results on chat changes', async () => {
    for (let i = 0; i < 24; i++) reply(i);
    expect(contextUsage()).toHaveLength(20);
    expect(JSON.stringify(contextUsage())).not.toMatch(/Ana|Bo/);
    click('history');
    await vi.waitFor(() => expect(output()).toContain('1/1 repeated'));
    expect(document.querySelectorAll('progress')).toHaveLength(20);
    const filter = document.querySelector('#vectfox_review_filter');
    filter.value = '#23';
    filter.dispatchEvent(new document.defaultView.Event('input'));
    expect(document.querySelectorAll('progress')).toHaveLength(1);
    expect(document.querySelector('progress').value).toBe(81);
    clearContextReport();
    expect(contextUsage()).toEqual([]);
    expect(document.querySelector('progress')).toBeNull();
    expect(output()).toBe('');
    expect(host.embed).not.toHaveBeenCalled();
});

it('counts available blocks only on demand and delegates semantic review separately', async () => {
    reply(2);
    host.count.mockResolvedValue(412);
    click('tokens');
    await vi.waitFor(() => expect(output()).toContain('412'));
    expect(host.count).toHaveBeenCalledTimes(2);
    expect(host.embed).not.toHaveBeenCalled();
    host.embed.mockResolvedValue([[1, 0], [1, 0]]);
    click('semantic');
    await vi.waitFor(() => expect(output()).toContain('Cosine'));
    expect(host.embed).toHaveBeenCalledTimes(1);
});

it('discards stale book results', async () => {
    let finish;
    host.books.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    click('books');
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    clearContextReport();
    finish([{ name: 'Stale' }]);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(output()).toBe('');
});

it('rejects events from a different swipe and missing hashes', () => {
    const msg = { mes: 'I trust you.', name: 'Ana' };
    const event = { source_window_start: 0, source_window_end: 0, source_message_ids: [0],
        source_message_hashes: [String(hashSourceMessage(msg))], characters: ['Ana', 'Bo'],
        event_type: 'relationship_change', state_basis: 'observed', summary: 'Ana trusts Bo.' };
    const records = [event, { ...event, source_message_hashes: [] }];
    expect(storyReview(records, [msg], branchCheck, '')[0][1][0].name).toBe('1 / 2');
    expect(storyReview(records, [{ ...msg, mes: 'Never!' }], branchCheck, '')[0][1][0].name).toBe('0 / 2');
});

it('shows card personality separately from the verified character arc without writing to it', () => {
    const card = Object.freeze({ name: 'Arthas', personality: 'Protecteur' });
    const row = { event_id: 'p1', characters: ['Arthas'], state_basis: 'observed', source_window_end: 1,
        evolution: { character: 'Arthas', kind: 'change', before: 'Protecteur', after: 'Impitoyable', trigger: 'Deuillegivre' } };
    const review = storyReview([row], [], () => () => true, '', undefined, card);
    expect(review.find(([key]) => key.startsWith('Character card'))[1][0].name).toBe('Protecteur');
    expect(review.find(([key]) => key.startsWith('Character evolution'))[1][0].name).toContain('Deuillegivre');
    expect(card.personality).toBe('Protecteur');
});
