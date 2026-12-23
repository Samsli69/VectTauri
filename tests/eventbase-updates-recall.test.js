import { describe, it, expect, beforeEach, vi } from 'vitest';
vi.mock('../src/sillytavern/log.js', () => ({
    log: { enabled: () => false, domainEnabled: () => false, verbose: vi.fn(), lifecycle: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
import { formatRetrievedMemories } from '../src/features/eventbase/eventbase-memory-block.js';
import { forgetIndexedEvents, indexCollectionEvents } from '../src/features/eventbase/eventbase-subject-index.js';

const ownCollection = { collectionId: 'up', registryKey: 'qdrant:up' };
const event = (id, end, extra = {}) => ({
    event_id: id,
    event_type: 'item_lost',
    summary: `Summary ${id}`,
    source_window_end: end,
    text: `[item_lost] Summary ${id}`,
    importance: 6,
    items: ['ring'],
    _sortFrame: ownCollection.registryKey,
    ...extra,
});
const render = (events, extra = {}) => formatRetrievedMemories({
    events,
    ownCollection,
    settings: { eventbase_injection_format: 'densetext' },
    ...extra,
});
const ids = result => result.selectedEvents.map(item => item.event_id);

beforeEach(() => {
    forgetIndexedEvents('up', null);
    forgetIndexedEvents('other', null);
});

describe('updates at recall', () => {
    it('pulls the replacement, marks both ends and reports the old event as resolved', () => {
        const a = event('a', 10);
        const b = event('b', 20, { event_type: 'item_acquired', updates: 'a' });
        indexCollectionEvents('up', [a, b]);
        const result = render([a]);
        expect(ids(result)).toEqual(['b', 'a']);
        expect(result.selectedEvents[1]).toBe(a);
        expect(result.text).toContain('superseded_by: msg 20');
        expect(result.text).toContain('updates: msg 10');
        expect(result.text).not.toContain('superseded_by: msg 20 —');
        expect(result.text).not.toContain('updates: msg 10 —');
        expect(result.text).not.toContain('changed_since:');
        expect(result.resolvedEventIds).toEqual(['a']);
    });

    it('keeps the replacement summary in the mark when the replacement was already sent in another block', () => {
        const a = event('a', 10);
        const b = event('b', 20, { event_type: 'item_acquired', updates: 'a' });
        indexCollectionEvents('up', [a, b]);
        const shared = { ...ownCollection, recapIds: ['b'], pinnedIds: [], usedBytes: 0 };
        const result = render([a], { shared });
        expect(ids(result)).toEqual(['a']);
        expect(result.text).toContain('superseded_by: msg 20 — Summary b');
        expect(result.resolvedEventIds).toEqual(['a']);
    });

    it('does not pull a replacement Core Facts already sends, and keeps its summary in the mark', () => {
        const a = event('a', 10);
        const b = event('b', 20, { event_type: 'item_acquired', updates: 'a' });
        indexCollectionEvents('up', [a, b]);
        const result = render([a], { coreFacts: [{ ...b, _sortFrame: 'up' }] });
        expect(ids(result)).toEqual(['a']);
        expect(result.text).toContain('superseded_by: msg 20 — Summary b');
        // A pin of the same ID in another collection is another event.
        expect(ids(render([a], { coreFacts: [{ ...b, _sortFrame: 'other' }] }))).toEqual(['b', 'a']);
    });

    it('keeps an event of the chat in use whose character was renamed since', async () => {
        const { hashSourceMessage } = await import('../src/features/eventbase/eventbase-message-hash.js');
        const { setFormerNames } = await import('../src/shared/former-names.js');
        const read = [{ name: 'Wren', is_user: true, mes: 'Hello.' }, { name: 'Bot', mes: 'Welcome.' }];
        const a = event('a', 1, { source_window_start: 0, read_started_at: 1, source_message_ids: [0, 1], source_message_hashes: read.map(hashSourceMessage) });
        const sourceChat = [read[0], { ...read[1], name: 'Botty' }];
        expect(ids(render([a], { sourceChat }))).toEqual([]);
        setFormerNames({ Botty: ['Bot'] });
        expect(ids(render([a], { sourceChat }))).toEqual(['a']);
        // The user's own name is not a character's.
        expect(ids(render([a], { sourceChat: [read[0], { ...sourceChat[1], is_user: true }] }))).toEqual([]);
        setFormerNames({});
    });

    it('marks StoryArc with the replacement summary instead of pulling the event', () => {
        const a = event('a', 10);
        const b = event('b', 20, { event_type: 'item_acquired', updates: 'a' });
        indexCollectionEvents('up', [a, b]);
        const result = render([a], { storyArcShape: 'chain' });
        expect(ids(result)).toEqual(['a']);
        expect(result.text).toContain('superseded by msg 20 — Summary b');
        expect(result.resolvedEventIds).toEqual(['a']);
    });

    it('resolves links of another locked collection from its own index', () => {
        const x = event('x', 10, { _sortFrame: 'qdrant:other' });
        const y = event('y', 20, { _sortFrame: 'qdrant:other', event_type: 'item_acquired', updates: 'x' });
        indexCollectionEvents('other', [x, y]);
        const result = render([x]);
        expect(ids(result)).toEqual(['y', 'x']);
        expect(result.text).toContain('superseded_by: msg 20');
        expect(result.resolvedEventIds).toEqual(['x']);
    });

    it('says what the newer event changed once the budget cuts the old one, within the budget', () => {
        const a = event('a', 10, { summary: 'Ana lives in the lighthouse', text: '[fact] Ana lives in the lighthouse\n' + 'x'.repeat(100) });
        const b = event('b', 200, { updates: 'a', summary: 'Ana moves to the mill', text: '[fact] Ana moves to the mill' });
        const others = Array.from({ length: 4 }, (_, i) => event('n' + i, 30 + i, { text: '[fact] ' + 'noise '.repeat(20) }));
        indexCollectionEvents('up', [a, b, ...others]);
        let cutCount = 0;
        for (let cap = 400; cap <= 2400; cap += 100) {
            const settings = {
                eventbase_injection_format: 'densetext', eventbase_adaptive_budget: true,
                _sceneBudget: { contextProfile: 1, totalBytes: 100000, caps: { eventBase: cap }, allocate: false },
            };
            const result = render([b, ...others, a], { settings, contextSize: 8192 });
            const isOldKept = ids(result).includes('a');
            const said = ' — Ana lives in the lighthouse';
            const isSaid = result.text.includes('updates: msg 10' + said);
            // Left out only when the old event is there to say it, or there is no room for it.
            const hasRoom = new TextEncoder().encode(result.text).length + (isSaid ? 0 : new TextEncoder().encode(said).length) <= cap;
            expect(isSaid).toBe(!isOldKept && hasRoom);
            if (ids(result).length > 1) expect(new TextEncoder().encode(result.text).length).toBeLessThanOrEqual(cap);
            if (isSaid) cutCount += 1;
        }
        expect(cutCount).toBeGreaterThan(0);
    });

    it('leaves the old event\'s summary out when it would take the block past the budget', () => {
        const cappedAt = (events, cap) => render(events, { contextSize: 8192, settings: {
            eventbase_injection_format: 'densetext', eventbase_adaptive_budget: true,
            _sceneBudget: { contextProfile: 1, totalBytes: 100000, caps: { eventBase: cap }, allocate: false },
        } });
        const long = 'Ana lives in the lighthouse '.repeat(12).trim();
        const a = event('a', 10, { summary: long, text: `[fact] ${long}` });
        const b = event('b', 20, { updates: 'a' });
        indexCollectionEvents('up', [a, b]);
        const whole = cappedAt([b, a], 100).budget;
        const tight = cappedAt([b, a], whole.bytes + 10);
        expect(whole.overBytes).toBeGreaterThan(0);
        expect(ids(tight)).toEqual(['b']);
        expect(tight.text).toMatch(/updates: msg 10(?! —)/);
        expect(tight.budget.overBytes).toBe(0);

        // Several events that changed one: a wider budget never keeps fewer events.
        const updaters = [30, 40, 50].map(end => event('u' + end, end, { updates: 'a' }));
        const noise = [60, 70].map(end => event('n' + end, end, { text: '[fact] ' + 'noise '.repeat(20) }));
        indexCollectionEvents('up', [a, ...updaters, ...noise]);
        let keptCount = 0;
        for (let cap = 400; cap <= 3000; cap += 10) {
            const count = ids(cappedAt([...updaters, a, ...noise], cap)).length;
            expect(count).toBeGreaterThanOrEqual(keptCount);
            keptCount = count;
        }
    });

    it('never keeps a superseded event alone under a byte budget, including a reserved seat', () => {
        const a = event('a', 10, { summary: 'Old fact '.repeat(40), text: '[item_lost] ' + 'Old fact '.repeat(40) });
        const b = event('b', 20, { event_type: 'item_acquired', updates: 'a', summary: 'New fact '.repeat(40), text: '[item_acquired] ' + 'New fact '.repeat(40) });
        const noise = event('n', 30, { summary: 'noise', text: '[item_lost] noise' });
        indexCollectionEvents('up', [a, b]);
        let sawPair = false;
        for (const cap of [200, 400, 600, 800, 1000, 1200, 1600, 2400]) {
            const settings = {
                eventbase_injection_format: 'densetext',
                eventbase_adaptive_budget: true,
                _sceneBudget: { contextProfile: 1, totalBytes: 100000, caps: { eventBase: cap }, allocate: false },
            };
            const plain = render([noise, a], { settings, contextSize: 8192 });
            const reserved = render([noise, { ...a, _recallReason: 'thread' }], { settings, contextSize: 8192 });
            for (const result of [plain, reserved]) {
                const selected = ids(result);
                if (selected.includes('a')) expect(selected).toContain('b');
                if (selected.includes('a') && selected.includes('b')) sawPair = true;
            }
        }
        expect(sawPair).toBe(true);
    });
});
