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
