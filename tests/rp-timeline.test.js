import { describe, expect, it } from 'vitest';
import { timelineReport } from '../src/shared/rp-timeline.js';

const event = (position, type, fields) => ({
    source_window_end: position, event_type: type, characters: ['Ana'], state_basis: 'observed', ...fields,
});
const textOf = lines => lines.map(({ text, name }) => text + ' ' + name).join('\n');

describe('RP timeline', () => {
    it('shows canon as an undated baseline, keeps older states, and identifies new owners and places', () => {
        const records = [
            event(10, 'item_acquired', { items: ['Sapphire'], characters: ['Mira'], DateTime: '1620-03-01' }),
            event(3, 'item_lost', { items: ['Sapphire'], DateTime: '1620-02-01' }),
            event(6, 'location_change', { locations: ['Haven'] }),
            event(2, 'death'),
        ];
        const { timeline } = timelineReport(records, 'Ana possède Sapphire. Ana is in Vell. Ana est vivante.');
        expect(timeline).toHaveLength(4);
        expect(textOf(timeline.slice(0, 1))).toMatch(/Ana died.*canon/i);
        expect(textOf(timeline.slice(1, 2))).toMatch(/1620-02-01.*Ana lost Sapphire.*canon/i);
        expect(textOf(timeline.slice(2, 3))).toMatch(/Haven.*Vell/);
        expect(textOf(timeline.slice(3))).toMatch(/Mira acquired Sapphire.*msg 3/);
        expect(records[0].source_window_end).toBe(10);
    });

    it('marks tied records and flashbacks without making them the new present', () => {
        const at = (msg, date, place) => event(msg, 'travel', { DateTime: date, locations: [place] });
        const { timeline } = timelineReport([
            at(2, '1620-02-01', 'Vell'), at(7, '1610-03-01', 'Haven'),
            at(8, '1620-04-01', 'Mora'), at(8, '1620-04-01', 'New Hall'),
        ]);
        expect(timeline[1].name).toMatch(/flashback/i);
        expect(timeline[2].name).toContain('msg 2');
        expect(timeline[3].name).toMatch(/order unknown/i);
    });

    it('never promotes claims, private disclosures, or ambiguous roles to an owner', () => {
        const items = ['Lamp'];
        const changes = [{ characters: ['A', 'B'] }, { informed_characters: ['Ana'] },
            { state_basis: 'report' }, { state_basis: 'belief' }, { state_basis: 'edited' }, { items: ['Lamp', 'Oil'] }];
        expect(timelineReport(changes.map((fields, i) => event(i, 'item_acquired', { items, ...fields }))).timeline).toEqual([]);
    });

    it('reads legacy embedded summaries and keeps unknown times distinct from message order', () => {
        const { timeline } = timelineReport([event(15, 'character_state_change', {
            text: '[character_state_change] Ana recovered.\nItems: Coin', scene_time: 'Day 7', state_basis: undefined,
        })]);
        expect(textOf(timeline)).toMatch(/Day 7.*Ana recovered.*unverified/i);
        expect(textOf(timeline)).not.toContain('Coin');
    });

    it('keeps exact unresolved labels open, including same-window and earlier-dated closures', () => {
        const open = event(2, 'promise_or_oath', { open_threads: ['Rendre la clé'], DateTime: '1620-01-01' });
        const close = position => event(position, 'other', { resolved_threads: [' RENDRE  la cle\u0301 '] });
        const pending = [close(2), { ...close(4), DateTime: '1619-12-01' }, { ...close(5), state_basis: 'belief' },
            event(6, 'other', { resolved_threads: ['Rendre une clé'] })];
        expect(textOf(timelineReport([open, ...pending]).threads)).toMatch(/promise.*Rendre la clé/i);
        expect(timelineReport([open, ...pending, close(8)]).threads).toEqual([]);
        expect(textOf(timelineReport([open, close(8), { ...open, source_window_end: 10 }]).threads)).toContain('msg 10');
    });

    it('does not reopen an explicitly fulfilled promise during a flashback', () => {
        const opening = event(2, 'promise_or_oath', { open_threads: ['Ambrose owes Mira'], DateTime: '1620-01-02' });
        const closure = event(3, 'other', { resolved_threads: opening.open_threads, DateTime: '1620-02-01' });
        const flashback = { ...opening, source_window_end: 5 };
        expect(timelineReport([opening, closure, flashback]).threads).toEqual([]);
        expect(timelineReport([opening, closure, { ...flashback, DateTime: '1620-03-01' }]).threads).toHaveLength(1);
    });

    it('ignores ambiguous and reported owners in lore', () => {
        const record = event(6, 'item_acquired', { items: ['Sapphire'] });
        for (const lore of ['Mira thinks Ana owns Sapphire.', 'She owns Sapphire.', 'Mira owns Sapphire. Ana owns Sapphire.']) {
            expect(textOf(timelineReport([record], lore).timeline)).not.toContain('canon');
        }
    });

    it('suggests a lead and links recorded results to later causes only with evidence', () => {
        const result = 'The mayor closed the market.';
        const { threads } = timelineReport([
            event(1, 'main_quest_update', { open_threads: ['Missing seal'], result }),
            event(3, 'other', { cause: 'The mayor', result: 'Wrong link.' }),
            event(9, 'other', { cause: result, result: 'Food prices doubled.' }),
        ]);
        expect(textOf(threads)).toMatch(/quest.*Missing seal/i);
        expect(textOf(threads)).toMatch(/msg 1.*msg 9.*Food prices doubled/);
        expect(textOf(threads)).not.toContain('Wrong link');
    });

    it('bounds reports and tolerates missing or malformed data', () => {
        expect(timelineReport(null)).toEqual({ timeline: [], threads: [] });
        expect(timelineReport([{}, null, event(-1, 'death')]).timeline).toEqual([]);
        const large = Array.from({ length: 2000 }, (_, i) => event(i, 'death', { open_threads: ['Task ' + i] }));
        const { timeline, threads } = timelineReport(large);
        expect(timeline.length).toBeLessThanOrEqual(20);
        expect(threads.length).toBeLessThanOrEqual(20);
        expect(textOf(timeline)).toContain('msg 1999');
    });
});
