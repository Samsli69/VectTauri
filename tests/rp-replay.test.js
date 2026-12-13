// Fixed similarity scores replace the provider. Exercise the JS ranking, subject
// index and actual reply formatter together, with no host or network.
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { retrieveEvents } from '../src/features/eventbase/eventbase-retrieval.js';
import { formatRetrievedMemories } from '../src/features/eventbase/eventbase-memory-block.js';
import { indexCollectionEvents, forgetIndexedEvents } from '../src/features/eventbase/eventbase-subject-index.js';
import { formatCoreFactsBlock } from '../src/shared/eventbase-injection-core.js';

vi.mock('../src/features/vector-backend/index.js', () => ({}));
vi.mock('../src/features/embedding/index.js', () => ({ searchPieces: text => [text] }));
vi.mock('../src/features/collections/index.js', () => ({}));
vi.mock('../src/features/eventbase/story-arc-entities.js', () => ({}));
vi.mock('../src/shared/collection-ids.js', () => ({ getChatUUID: () => 'rp' }));
vi.mock('../src/shared/similharity-plugin.js', () => ({}));
vi.mock('../src/sillytavern/chat.js', () => ({}));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: {} }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { enabled: () => false, domainEnabled: () => false, verbose: vi.fn(), lifecycle: vi.fn(), trace: vi.fn() },
}));

const measurements = [];
afterAll(() => {
    if (measurements.length) console.table(measurements);
});

const ownCollection = { collectionId: 'rp', registryKey: 'qdrant:rp' };
const scene = { speakerNames: ['Cy'], recentTexts: ['Really?'], merges: {}, personaNames: [] };
const event = (id, end, type, text, fields = {}) => ({
    event_id: id, source_window_end: end, event_type: type, text,
    importance: 8, score: 0.9, characters: ['Ana', 'Bo'], ...fields,
});
const noise = event('weather', 109, 'travel', 'Rain over the bridge.', { importance: 5, score: 0.05 });
const debt = event('debt', 2, 'promise_or_oath', 'Bo owes Ana ten coins.', { open_threads: ['Repay Ana'] });
const secret = event('secret', 8, 'dialogue_significant', 'Ana privately tells Bo who hired Cy.', {
    characters: ['Ana', 'Bo', 'Cy'], informed_characters: ['Ana', 'Bo'], open_threads: ['Identity of employer'],
});

afterEach(() => forgetIndexedEvents('rp', null));

async function replay(query, candidates, history = candidates) {
    indexCollectionEvents('rp', history);
    const settings = { vector_backend: 'qdrant', eventbase_retrieval_top_k: candidates.length };
    const { events } = await retrieveEvents({
        settings, searchText: query, chatLength: 112, liveCollectionIds: [], entityMerges: {},
        additionalCandidates: [noise, ...candidates], skipLiveQuery: true,
    });
    expect(events.map(e => e.event_id).sort()).toEqual(candidates.map(e => e.event_id).sort());
    const render = (format, storyArcShape) => formatRetrievedMemories({
        ownCollection, scene, events, settings: { ...settings, eventbase_injection_format: format }, storyArcShape,
    }).text;
    const compact = render('compactjson');
    const full = render('jsonarray');
    const parse = text => JSON.parse(text.slice(text.indexOf('\n') + 1));
    const rows = parse(compact);
    const populated = parse(full).map(row => Object.fromEntries(Object.entries(row)
        .filter(([, value]) => value !== null && value !== '' && (!Array.isArray(value) || value.length))));
    expect(rows).toEqual(populated);
    expect(compact.length).toBeLessThan(full.length);
    if (process.env.npm_lifecycle_event === 'test:rp') measurements.push({
        query, ids: events.map(e => e.event_id).join(', '),
        denseChars: render('densetext').length, jsonChars: full.length, compactChars: compact.length,
    });
    return { rows, render };
}

describe('RP replay', () => {
    it('marks previous ownership when the transfer is outside the result set', async () => {
        const key = event('key', 0, 'item_acquired', 'Ana took the key.', { items: ['Key'] });
        const transfer = event('gift', 64, 'item_acquired', 'Bo received the key.', { items: ['key'] });
        const { rows } = await replay('Who holds the key?', [key], [key, transfer]);
        expect(rows[0]).toMatchObject({ message_order: 0, changed_since: expect.stringContaining('64'), should_persist: false });
    });

    it('distinguishes the subject of a secret from its audience until a later disclosure', async () => {
        const before = await replay('Who hired Cy?', [secret]);
        expect(before.rows[0].not_present).toContain('Cy');
        const reveal = event('reveal', 30, 'dialogue_significant', 'Bo tells Cy.', {
            characters: ['Cy', 'Bo'], informed_characters: ['Cy', 'Bo'], open_threads: secret.open_threads,
        });
        const after = await replay('Who hired Cy now?', [secret], [secret, reveal]);
        expect(after.rows[0]).not.toHaveProperty('not_present');
    });

    it('closes the dawn meeting but leaves the loan alone across all formats', async () => {
        const dawn = event('meeting', 22, 'promise_or_oath', 'Meet at dawn.', { open_threads: ['Dawn meeting'] });
        const noon = event('change', 52, 'promise_or_oath', 'Moved to noon.', {
            resolved_threads: dawn.open_threads, open_threads: ['Noon meeting'], characters: ['Ana', 'Bo', 'Cy'],
        });
        const { rows, render } = await replay('When is the meeting?', [debt, dawn], [debt, dawn, noon]);
        expect(rows[0]).not.toHaveProperty('changed_since');
        for (const text of ['densetext', 'summaryonly', 'compactjson', 'jsonarray'].map(f => render(f)).concat(render(null, 'chain'))) {
            expect(text).toContain('Resolved at msg 52: Dawn meeting');
            expect(text).toContain('Pending at msg 2, no recorded closure: Repay Ana');
        }
    });

    it('recomputes the same cached wedding on rewind without leaking the abandoned cancellation', async () => {
        const vow = event('vow', 20, 'promise_or_oath', 'They plan a wedding.', { open_threads: ['Wedding'] });
        const cancelled = event('cancel', 65, 'relationship_change', 'They cancel.', { resolved_threads: ['Wedding'] });
        const { render } = await replay('Wedding?', [vow], [vow, cancelled]);
        expect(render('densetext')).toContain('Resolved at msg 65');
        forgetIndexedEvents('rp', ['cancel']);
        expect(render('densetext')).not.toContain('65');
        expect(render('densetext')).toContain('Pending at msg 20');
        expect(vow.open_threads).toEqual(['Wedding']);
    });

    it('keeps fictional dates separate from recording order during a flashback', async () => {
        const present = event('now', 4, 'travel', 'Today.', { DateTime: '2026-03-08' });
        const past = event('then', 96, 'combat', 'Flashback.', { DateTime: '2025-03-08' });
        const { rows } = await replay('What did we remember?', [past, present]);
        expect(rows.map(r => [r.message_order, r.DateTime])).toEqual([[4, '2026-03-08'], [96, '2025-03-08']]);
    });

    it('keeps an old debt against recent noise and preserves pinned facts in compact output', async () => {
        const { rows } = await replay('Repay Ana?', [debt]);
        expect(rows[0].thread_status[0]).toContain('Repay Ana');
        const pin = formatCoreFactsBlock([debt], { eventbase_injection_format: 'compactjson' });
        expect(pin.text).toContain('"open_threads":["Repay Ana"]');
    });
});

describe('adaptive EventBase memory budget', () => {
    const settings = { eventbase_injection_format: 'compactjson', eventbase_adaptive_budget: true };
    const pool = [secret, ...Array.from({ length: 5 }, (_, i) => event('f' + i, 20 + i, 'other', '記憶'.repeat(250))), { ...debt, _recallReason: 'thread' }];

    it('keeps the best match and reserved seat with their original marks', () => {
        indexCollectionEvents('rp', pool);
        const block = formatRetrievedMemories({ events: pool, ownCollection, settings, scene, contextSize: 8192 });
        expect(block.selectedEvents.map(e => e.event_id)).toEqual(['secret', 'debt']);
        expect(block.includedCount).toBe(2);
        expect(block.requestedCount).toBe(pool.length);
        const rows = JSON.parse(block.text.slice(block.text.indexOf('\n') + 1));
        expect(rows.find(row => row.message_order === 8).not_present).toContain('Cy');
        expect(rows.find(row => row.message_order === 2).thread_status[0]).toContain('Repay Ana');
        expect(new TextEncoder().encode(block.text).length).toBeLessThanOrEqual(1965);
    });

    it('keeps a single whole event even when its size exceeds the target', () => {
        const input = { events: pool, settings };
        const tiny = formatRetrievedMemories({ ...input, contextSize: 128 });
        expect(tiny.selectedEvents).toEqual([secret]);
        expect(tiny.text).toContain(secret.text);
        expect(formatRetrievedMemories(input).selectedEvents).toEqual(pool);
        expect(formatRetrievedMemories({ ...input, contextSize: 128, storyArcShape: 'chain' }).includedCount).toBe(pool.length);
        expect(formatRetrievedMemories({ ...input, contextSize: 128, settings: {} }).includedCount).toBe(pool.length);
    });

    it('does not inject stale evidence before a changed branch has finished syncing', () => {
        const original = event('ill', 0, 'character_state_change', 'Ana falls ill.', {
            characters: ['Ana'], source_window_start: 0, source_message_ids: [0], source_message_hashes: [42],
        });
        const later = { ...original, event_id: 'well', result: 'Recovered.', source_window_start: 1,
            source_window_end: 1, source_message_ids: [1], source_message_hashes: [43] };
        indexCollectionEvents('rp', [original, later]);
        const render = hash => formatRetrievedMemories({
            events: [original], ownCollection, settings: { eventbase_state_hints: true }, sourceChat: [{ hash: 42 }, { hash }],
        }).text;
        expect(render(43)).toContain('Recovered.');
        expect(render(44)).not.toContain('Recovered.');
    });

    it.each(['densetext', 'summaryonly', 'jsonarray', 'compactjson', 'storyarc'])('retains the evidence warning in %s', format => {
        const belief = event('rumor', 12, 'character_state_change', 'Ana may be ill.', { characters: ['Ana'], state_basis: 'belief' });
        indexCollectionEvents('rp', [belief]);
        const input = { events: [belief], ownCollection, storyArcShape: format === 'storyarc' ? 'chain' : null };
        const render = enabled => formatRetrievedMemories({ ...input, settings: { eventbase_injection_format: format, eventbase_state_hints: enabled } });
        expect(render(true).text).toContain('Character belief');
        expect(render(false).text).not.toContain('Character belief');
    });
});

describe('branch changes before auto-sync completes', () => {
    const at = (record, i) => ({ ...record, source_window_start: i, source_window_end: i,
        source_message_ids: [i], source_message_hashes: [i + 1] });
    const first = at(secret, 0);
    const later = at({ ...secret, event_id: 'later', informed_characters: ['Cy'],
        resolved_threads: secret.open_threads, open_threads: [] }, 1);
    function show(events, hashes, extra = {}) {
        return formatRetrievedMemories({ events, scene, settings: { eventbase_state_hints: true },
            ownCollection, sourceChat: hashes.map(hash => ({ hash })), ...extra }).text;
    }

    it('does not transfer knowledge from a rejected swipe', () => {
        indexCollectionEvents('rp', [first, later]);
        expect(show([first], [1, 99])).toContain('not_present: Cy');
        expect(show([first], [1, 2])).not.toContain('not_present: Cy');
    });

    it('ignores a deleted resolution and finds the next valid one', () => {
        indexCollectionEvents('rp', [first, later, at({ ...later, event_id: 'next' }, 2)]);
        expect(show([first], [1])).toContain('Pending at msg 0');
        expect(show([first], [1, 99, 3])).toContain('Resolved at msg 2');
    });

    it('uses the latest verified change for both state and version labels', () => {
        const a = at(event('a', 0, 'character_state_change', 'Cut', { characters: ['Ana'] }), 0);
        const b = at({ ...a, event_id: 'b', result: 'Bandaged' }, 1);
        const c = at({ ...a, event_id: 'c', result: 'Healed' }, 2);
        indexCollectionEvents('rp', [a, b, c]);
        expect(show([a], [1, 2, 99])).toContain('changed_since: msg 1');
        expect(show([a], [1, 2, 99])).toContain('Bandaged');
        expect(show([a], [1, 99])).not.toContain('changed_since:');
    });

    it('releases a reserved seat too large to fit beside the strongest match', () => {
        const events = [first, debt, { ...noise, text: 'a'.repeat(8000), _recallReason: 'thread' }];
        const result = formatRetrievedMemories({ events, settings: { eventbase_adaptive_budget: true }, contextSize: 8192 });
        expect(result.selectedEvents.map(e => e.event_id)).toEqual(['secret', 'debt']);
        expect(result.text).toContain(debt.text);
    });
});

it('shares space only with confirmed copies and keeps annotated memories and foreign frames', () => {
    const records = [secret, debt, { ...noise, characters: ['Cy'] }].map(e => ({ ...e, _sortFrame: ownCollection.registryKey }));
    const events = [...records, { ...records[2], _sortFrame: 'standard:foreign' }];
    indexCollectionEvents('rp', records);
    const shared = { ...ownCollection, usedBytes: 100, pinnedIds: ['weather'], recapIds: ['debt', 'secret'] };
    const input = { settings: { eventbase_shared_budget: true }, events, ownCollection, scene, shared };
    const result = formatRetrievedMemories(input);
    expect(result.selectedEvents).toEqual([events[0], events[1], events[3]]);
    expect(result.text).toContain('not_present: Cy');
    expect(formatRetrievedMemories({ ...input, storyArcShape: 'chain' }).includedCount).toBe(4);
    expect(formatRetrievedMemories({ ...input, events: [records[2]] }).text).toBe('');
    expect(formatRetrievedMemories({ ...input, shared: { ...shared, registryKey: 'standard:rp' } }).includedCount).toBe(4);
});
