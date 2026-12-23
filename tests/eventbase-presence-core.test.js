import { describe, it, expect } from 'vitest';
import { notPresentLabels } from '../src/features/eventbase/eventbase-presence-core.js';

const talk = { event_id: 't', characters: ['Marc', 'Elena'] };
const duel = { event_id: 'd', characters: ['aria', 'Marc'] };
const KNOWN = ['Aria', 'Marc', 'Elena', 'Bram', 'You'];
const labels = (overrides = {}) => notPresentLabels({
    blockEvents: [talk, duel],
    knownNames: KNOWN,
    recentTexts: ['Aria walks in while Marc sharpens his blade.'],
    personaNames: ['You'],
    merges: {},
    ...overrides,
});

describe('notPresentLabels', () => {
    it('names the present characters an event does not name, case ignored', () => {
        expect(labels()).toEqual([['Aria'], null]);
    });

    it('sorts several absentees and finds names across the recent messages', () => {
        const texts = ['Bram nods.', 'Aria walks in.'];
        expect(labels({ recentTexts: texts })).toEqual([['Aria', 'Bram'], ['Bram']]);
    });

    it('finds names only as words', () => {
        expect(labels({ recentTexts: ['Marcus and Arianne talk.'] })).toEqual([null, null]);
    });

    it('finds names only where no digit or underscore touches them', () => {
        expect(labels({ recentTexts: ['Aria2 and the_Aria_x walk in.'] })).toEqual([null, null]);
    });

    it('never marks a persona name, even one stored as a character', () => {
        expect(labels({ recentTexts: ['You draw. Aria watches.'] })).toEqual([['Aria'], null]);
    });

    it('applies merges: another name is present as its kept name, and an event naming it names the kept one', () => {
        const merges = { Aria: ['the Queen'] };
        expect(labels({ merges, recentTexts: ['The Queen enters.'] })).toEqual([['Aria'], null]);
        const queenDuel = { event_id: 'q', characters: ['the queen'] };
        expect(labels({ merges, blockEvents: [queenDuel], recentTexts: ['Aria enters.'] })).toEqual([null]);
    });

    it('marks nothing with no known names or no recent text', () => {
        expect(labels({ knownNames: [] })).toEqual([null, null]);
        expect(labels({ recentTexts: [] })).toEqual([null, null]);
    });
});

describe('private disclosures', () => {
    const secret = {
        event_id: 's', characters: ['Marc', 'Elena', 'Aria'], informed_characters: ['Marc', 'Elena'],
        source_window_end: 5, open_threads: ['The secret of the crown'],
    };

    it('warns for a character mentioned in a confidence, including a speaker never named in dialogue', () => {
        expect(labels({ blockEvents: [secret], recentTexts: ['I see.'], speakerNames: ['The Queen', 'You'], merges: { Aria: ['the queen'] } }))
            .toEqual([['Aria']]);
    });

    it('accepts a later explicit disclosure of that single thread in the same frame', () => {
        const disclosures = (text, from) => text === 'The secret of the crown' && from === 5 ? [{ name: 'Queen', position: 9, isSure: false }] : [];
        const blockEvents = [secret, { ...secret, _sortFrame: 'local' }, { ...secret, _sortFrame: 'other' },
            { ...secret, open_threads: ['The secret of the crown', 'An unpaid debt'] }, { ...secret, source_window_end: undefined }];
        expect(labels({ blockEvents, ownFrames: ['local'], disclosures, merges: { Aria: ['Queen'] } }))
            .toEqual([null, null, ['Aria'], ['Aria'], ['Aria']]);
    });

    it('keeps the cast fallback for events without explicit private information', () => {
        expect(labels({ blockEvents: [{ ...secret, informed_characters: [] }, duel] })).toEqual([null, null]);
    });
});
