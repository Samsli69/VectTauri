import { describe, expect, it, vi } from 'vitest';
vi.mock('../src/features/eventbase/index.js', async () => ({
    ThreadIndex: (await vi.importActual('../src/features/eventbase/eventbase-threads-core.js')).ThreadIndex,
}));

const { buildRecap } = await import('../src/features/recap/recap-core.js');

const event = (n, extra = {}) => ({ event_id: `e${n}`, source_window_end: n, summary: `s${n}`, ...extra });

describe('buildRecap', () => {
    it('keeps the 10 latest verified events, oldest first', () => {
        const records = Array.from({ length: 12 }, (_, i) => event(i)).reverse();
        const { events } = buildRecap(records, r => r.source_window_end !== 11);
        expect(events.map(e => e.summary)).toEqual(['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10']);
    });
    it('writes the message number, with the story date when there is one', () => {
        const { events } = buildRecap([event(3), event(4, { DateTime: '1492-08-15T14:00:00' })], () => true);
        expect(events.map(e => e.when)).toEqual(['msg 3', 'msg 4 · 1492-08-15T14:00:00']);
    });
    it('reads the summary from the text when the event has no summary', () => {
        const { events } = buildRecap([event(1, { summary: undefined, text: '[travel] Tav leaves\nmore' })], () => true);
        expect(events[0].summary).toBe('Tav leaves');
    });
    it('lists open threads, keeping one resolved only on another branch', () => {
        const records = [event(1, { open_threads: ['Find the map', 'Pay Voss'] }),
            event(2, { resolved_threads: ['Pay Voss'] }), event(9, { resolved_threads: ['Find the map'] })];
        expect(buildRecap(records, r => r.source_window_end !== 9).threads).toEqual(['Find the map']);
    });
    it('keeps the 12 most recent threads across events', () => {
        const records = Array.from({ length: 15 }, (_, i) => event(i, { open_threads: [`t${i}`] }));
        const { threads } = buildRecap(records, () => true);
        expect(threads).toEqual(Array.from({ length: 12 }, (_, i) => `t${14 - i}`));
    });
    it('caps the threads of one event at 12', () => {
        const open = Array.from({ length: 20 }, (_, i) => `t${i}`);
        expect(buildRecap([event(1, { open_threads: open })], () => true).threads).toHaveLength(12);
    });
});
