import { describe, expect, it } from 'vitest';
import { socialReport } from '../src/shared/rp-social.js';

function event(position, summary, extra = {}) {
    return {
        source_window_end: position, event_type: 'relationship_change', characters: ['Bo', 'Ana'],
        state_basis: 'observed', summary, ...extra,
    };
}

describe('local relationship and knowledge evidence', () => {
    it('keeps the direction, the different feelings and the source of a change', () => {
        const events = [
            event(7, 'Ana se méfie de Bo.'),
            event(5, 'Bo distrusts Ana.'),
            event(3, 'Ana trusts Bo.'),
            event(4, 'Ana aime Bo.'),
            event(9, 'Ana n’aime plus Bo.'),
        ];
        expect(socialReport(events)).toEqual([
            { text: 'Msg 3 · Ana → Bo', name: 'Trust · Observed' },
            { text: 'Msg 4 · Ana → Bo', name: 'Love · Observed' },
            { text: 'Msg 5 · Bo → Ana', name: 'Distrust · Observed' },
            { text: 'Msg 7 · Ana → Bo', name: 'Trust (msg 3) → Distrust · Observed' },
            { text: 'Msg 9 · Ana → Bo', name: 'Love (msg 4) → Love ended · Observed' },
        ]);
        expect(events[0].source_window_end).toBe(7);
    });

    it('keeps uncertain claims and a flashback out of observed changes', () => {
        const rows = socialReport([
            event(1, 'Ana resents Bo.', { DateTime: '1630-02-01' }),
            event(2, 'Ana forgives Bo.', { state_basis: 'report' }),
            event(3, 'Ana forgives Bo.', { state_basis: 'edited' }),
            event(4, 'Ana forgives Bo.', { state_basis: 'belief' }),
            event(5, 'Ana forgives Bo.', { DateTime: '1620-02-01' }),
            event(6, 'Ana hates Bo.'),
        ]);
        expect(rows.at(-2).name).toContain('possible flashback');
        expect(rows.at(-1).name).toBe('Resentment (msg 1) → Hostility · Observed');
    });

    it('does not imply reciprocity, attribute a feeling to a group or assume a cast order', () => {
        const rows = socialReport([
            event(1, 'Ana denies that Bo loves Ana.'),
            event(2, 'Ana loves Bo?', { event_type: 'promise_or_oath' }),
            event(3, 'Ana trusts Bo.', { characters: ['Ana', 'Bo', 'Ray'] }),
            event(4, 'Bo loves Ana.', { result: 'Ana loves Bo.' }),
        ]);
        expect(rows).toHaveLength(3);
        expect(rows.every(row => row.name.includes('direction unknown'))).toBe(true);
    });

    it('limits private information to recorded participants without rendering the secret', () => {
        const rows = socialReport([
            event(0, 'Ana loves Bo.', { informed_characters: ['ana', 'Ray'], result: 'classified' }),
            event(1, 'Bo knows the secret.', { informed_characters: ['unknown'] }),
            event(2, 'Ana no longer loves Bo.'),
        ]);
        expect(rows[0]).toEqual({ text: 'Msg 0 · Private information', name: 'Informed · Ana · Observed' });
        expect(rows[1].name).toContain('Audience unknown');
        expect(JSON.stringify(rows)).not.toMatch(/classified|secret|Ray|Love \(msg 0\)/);
    });

    it('identifies only explicit witnesses or holders and keeps unconfirmed accounts separate', () => {
        const rows = socialReport([
            event(1, 'Éloïse croit que Bo est mort.', { event_type: 'revelation', characters: ['Éloïse', 'Bo'], state_basis: 'belief' }),
            event(2, 'Ana witnesses the theft.', { event_type: 'discovery' }),
            event(3, 'Ana apprend la nouvelle.', { event_type: 'revelation' }),
            event(4, 'The ring is missing.', { event_type: 'revelation' }),
        ]);
        expect(rows.map(row => row.name)).toEqual(['Éloïse · belief', 'Ana · witness', 'Ana · informed', 'Knowledge holder uncertain']);
        expect(rows[0].text).toContain('unconfirmed');
    });

    it('accepts stored records and isolates collection frames and unordered windows', () => {
        const rows = socialReport([
            { metadata: event(2, ''), text: '[relationship_change] Ana trusts Bo.\nRESULT: extra' },
            event(3, 'Ana distrusts Bo.', { _sortFrame: 'elsewhere' }),
            event(4, 'Ana trusts Bo.'),
            event(4, 'Ana distrusts Bo.'),
            event(5, 'Ana trusts Bo.'),
        ]);
        expect(rows[0].name).toBe('Trust · Observed');
        expect(rows[1].name).toBe('Distrust · Observed');
        expect(rows[3].name).toContain('same window');
        expect(rows[4].name).toBe('Trust · Observed');
    });

    it('bounds long inputs and ignores malformed data', () => {
        expect(socialReport(null)).toEqual([]);
        expect(socialReport([null, {}, event(-1, ''), event(0, '', { characters: 'Ana' })])).toEqual([]);
        const rows = socialReport(Array.from({ length: 600 }, (_, i) => event(i, 'Ana trusts Bo.')));
        expect(rows).toHaveLength(36);
        expect(rows.at(-1).text).toContain('Msg 499');
    });

    it("reads the direction of a French sentence whose name takes d'", () => {
        const read = summary => socialReport([event(1, summary)])[0];
        expect(read("Bo se méfie d'Ana.")).toEqual({ text: 'Msg 1 · Bo → Ana', name: 'Distrust · Observed' });
        expect(read('Bo est amoureux d’Ana.')).toEqual({ text: 'Msg 1 · Bo → Ana', name: 'Love · Observed' });
        expect(read("Bo n'a plus peur d'Ana.")).toEqual({ text: 'Msg 1 · Bo → Ana', name: 'Fear subsided · Observed' });
    });
});
