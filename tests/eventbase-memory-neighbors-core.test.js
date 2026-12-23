/**
 * Memory-aware extraction, pure part: which stored events a window is shown, how they are written into its prompt,
 * and how the model's reply sorts into events, "known" markers and "updates" links.
 */

import { describe, it, expect } from 'vitest';

import {
    formatMemoryBlock,
    MEMORY_NEIGHBOR_LIMITS,
    neighborOf,
    readMemoryReply,
    selectNeighbors,
} from '../src/features/eventbase/eventbase-memory-neighbors-core.js';
import { getMemoryBlockText } from '../src/features/eventbase/prompts-i18n.js';

describe('neighborOf', () => {
    it('reads summary from the embed text', () => {
        const n = neighborOf({
            text: '[item_acquired] Tav buys a breastplate.',
            metadata: { event_id: 'e1', event_type: 'item_acquired', characters: ['Tav'], source_window_start: 10, timeline_sort_key: 100000 },
        });
        expect(n).toMatchObject({ event_id: 'e1', summary: 'Tav buys a breastplate.', characters: ['Tav'], source_window_start: 10, timeline_sort_key: 100000 });
    });

    it('reads a search hit, whose fields and text sit side by side', () => {
        const n = neighborOf({ event_id: 'e3', event_type: 'combat', text: '[combat] A fight.\nRESULT: Tav wins', source_window_start: 4 });
        expect(n).toMatchObject({ event_id: 'e3', event_type: 'combat', summary: 'A fight.', result: 'Tav wins', source_window_start: 4 });
    });

    it('skips items without id or summary', () => {
        expect(neighborOf({ text: '[combat] A fight.', metadata: {} })).toBeNull();
        expect(neighborOf({ metadata: { event_id: 'e2' } })).toBeNull();
        expect(neighborOf(null)).toBeNull();
    });

    it('strips the keyword suffix Qdrant appends before reading the fields back', () => {
        const n = neighborOf({
            text: '[combat] A fight.\nRESULT: Tav wins [KEYWORDS: fight win]',
            metadata: { event_id: 'e4', event_type: 'combat', source_window_start: 4, timeline_sort_key: 40000 },
        });
        expect(n.result).toBe('Tav wins');
        expect(n.summary).toBe('A fight.');
    });

    it('strips a suffix whose keyword held a closing bracket, by its last marker', () => {
        const n = neighborOf({
            text: '[combat] A fight.\nRESULT: Tav wins [KEYWORDS: fight]]',
            metadata: { event_id: 'e4', event_type: 'combat', source_window_start: 4, timeline_sort_key: 40000 },
        });
        expect(n.result).toBe('Tav wins');
        expect(n.summary).toBe('A fight.');
    });
});

describe('selectNeighbors', () => {
    const ev = (id, start, key) => ({ event_id: id, summary: id, event_type: 'other', characters: [], DateTime: '', result: '', source_window_start: start, timeline_sort_key: key });

    it('keeps only earlier windows, the 2 latest for recent, recent first, ids in order', () => {
        const out = selectNeighbors({
            recent: [ev('a', 0, 1), ev('b', 6, 60000), ev('c', 12, 120000), ev('d', 12, 120001), ev('later', 24, 240000)],
            similar: [ev('c', 12, 120000), ev('far', 2, 20000), ev('future', 30, 300000), ev('x', 4, 40000), ev('y', 8, 80000)],
            windowStart: 18,
        });
        expect(out.map(n => n.event_id)).toEqual(['b', 'c', 'd', 'far', 'x', 'y']);
        expect(out.map(n => n.id)).toEqual(['M1', 'M2', 'M3', 'M4', 'M5', 'M6']);
    });

    it('caps recent at 3, latest kept', () => {
        const out = selectNeighbors({ recent: [ev('p', 12, 1), ev('q', 12, 2), ev('r', 12, 3), ev('s', 12, 4)], similar: [], windowStart: 18 });
        expect(out.map(n => n.event_id)).toEqual(['q', 'r', 's']);
    });

    it('caps similar at 3 in rank order and skips events of the window itself', () => {
        const out = selectNeighbors({ recent: [], similar: [ev('own', 18, 180000), ev('s1', 2, 1), ev('s2', 4, 2), ev('s3', 6, 3), ev('s4', 8, 4)], windowStart: 18 });
        expect(out.map(n => n.event_id)).toEqual(['s1', 's2', 's3']);
    });

    it('shows a recent event once when the listing returns it twice', () => {
        const out = selectNeighbors({ recent: [ev('b', 12, 120000), ev('b', 12, 120000), ev('a', 10, 100000)], similar: [], windowStart: 18 });
        expect(out.map(n => n.event_id)).toEqual(['a', 'b']);
    });

    it('drops neighbors with no known window position', () => {
        expect(selectNeighbors({ recent: [ev('n', null, 1)], similar: [ev('m', null, 2)], windowStart: 18 })).toEqual([]);
    });

    it('limits are the spec values', () => {
        expect(MEMORY_NEIGHBOR_LIMITS).toEqual({ recentWindows: 2, recent: 3, similar: 3 });
    });
});

describe('formatMemoryBlock', () => {
    const neighbor = { id: 'M1', event_id: 'e1', event_type: 'item_acquired', DateTime: '1492-08-15T14:00:00', characters: ['Tav'], summary: 'Tav buys a breastplate.', result: '80 gp spent', source_window_start: 0, timeline_sort_key: 1 };

    it('is empty without neighbors', () => expect(formatMemoryBlock([], 'intl')).toBe(''));

    it('shows only the allowed fields', () => {
        const text = formatMemoryBlock([{ ...neighbor, cause: 'needed armor', keywords: ['secret-keyword'] }], 'intl');
        expect(text).toContain('M1 | item_acquired | 1492-08-15T14:00:00 | Tav | Tav buys a breastplate. | result: 80 gp spent');
        expect(text).not.toContain('e1');
        expect(text).not.toContain('needed armor');
        expect(text).not.toContain('secret-keyword');
    });

    it('leaves out an empty date and result', () => {
        const text = formatMemoryBlock([{ ...neighbor, DateTime: '', result: '' }], 'intl');
        expect(text).toContain('M1 | item_acquired | Tav | Tav buys a breastplate.');
        expect(text).not.toContain('result:');
    });

    it('carries the rules of the prompt mode', () => {
        expect(formatMemoryBlock([neighbor], 'korean')).toContain(getMemoryBlockText('korean').rules);
        expect(getMemoryBlockText('korean').rules).not.toBe(getMemoryBlockText('intl').rules);
        expect(getMemoryBlockText('unknown-mode')).toEqual(getMemoryBlockText('intl'));
    });
});

describe('readMemoryReply', () => {
    const neighbors = [{ id: 'M1', event_id: 'e1' }, { id: 'M2', event_id: 'e2' }];

    it('sorts events, known markers and links', () => {
        const r = readMemoryReply([{ known: 'M1' }, { summary: 'Tav sells it.', updates: 'm2 ' }, { summary: 'New.' }], neighbors);
        expect(r.known.map(n => n.event_id)).toEqual(['e1']);
        expect(r.eventItems.map(i => i.updates)).toEqual(['e2', null]);
        expect(r.eventItems.map(i => i.raw.summary)).toEqual(['Tav sells it.', 'New.']);
    });

    it('drops an unknown or malformed updates and keeps the event', () => {
        const r = readMemoryReply([{ summary: 'A', updates: 'M9' }, { summary: 'B', updates: 3 }], neighbors);
        expect(r.eventItems.map(i => i.updates)).toEqual([null, null]);
        expect(r.dropped).toHaveLength(2);
    });

    it('known and updates on the same id: event kept, updates dropped', () => {
        const r = readMemoryReply([{ summary: 'C', updates: 'M2' }, { known: 'M2' }], neighbors);
        expect(r.eventItems[0].updates).toBeNull();
        expect(r.known).toHaveLength(1);
        expect(r.dropped).toHaveLength(1);
    });

    it('an unknown known id is ignored, not counted', () => {
        const r = readMemoryReply([{ known: 'M7' }], neighbors);
        expect(r.known).toEqual([]);
        expect(r.eventItems).toEqual([]);
        expect(r.dropped).toHaveLength(1);
    });

    it('a known id counts once', () => {
        expect(readMemoryReply([{ known: 'M1' }, { known: 'm1' }], neighbors).known).toHaveLength(1);
    });

    it('passes non-object items through for validation to reject', () => {
        const r = readMemoryReply([null, 'junk'], neighbors);
        expect(r.eventItems.map(i => i.raw)).toEqual([null, 'junk']);
    });
});
