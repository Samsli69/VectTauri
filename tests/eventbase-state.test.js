import { afterEach, describe, expect, it } from 'vitest';
import { buildExtractionPrompt, validateEvent } from '../src/features/eventbase/eventbase-schema.js';
import {
    addIndexedEvents, forgetIndexedEvents, indexCollectionEvents, newestPositionOf, withStateHints,
} from '../src/features/eventbase/eventbase-subject-index.js';

const cut = Object.freeze({
    event_id: 'cut', source_window_end: 5, event_type: 'character_state_change', characters: ['Ana'],
    result: 'Wrist injured.', state_basis: 'observed', DateTime: '2021-10-19',
});
const cast = { ...cut, event_id: 'cast', source_window_end: 8, result: 'Still wearing a cast.' };
const key = { ...cut, event_id: 'key', event_type: 'item_acquired', items: ['Key'], result: '' };
const gift = { ...key, event_id: 'gift', characters: ['Bo'], source_window_end: 10 };
const hints = event => withStateHints([event], 'chat', 'qdrant:chat')[0].state_hints;

describe('character state evidence', () => {
    afterEach(() => forgetIndexedEvents('chat', null));

    it('only adds evidence instructions to the opted-in built-in extractor', () => {
        for (const mode of ['intl', 'jieba', 'jieba_tw', 'korean', 'tiny_segmenter']) {
            expect(buildExtractionPrompt('scene', 1, '', mode)).not.toContain('state_basis');
            expect(buildExtractionPrompt('scene', 1, '', mode, '', true)).toContain('state_basis');
        }
        expect(buildExtractionPrompt('scene', 1, 'My {{text}}', 'intl', '', true)).toBe('My scene');
        for (const basis of ['belief', 'report', 'observed', 'invalid']) {
            expect(validateEvent({ ...cut, summary: 'The cut', state_basis: basis }).event.state_basis)
                .toBe(basis === 'invalid' ? undefined : basis);
        }
    });

    it('adds only the latest indexed evidence and restores earlier results after a rewind', () => {
        indexCollectionEvents('chat', [cast, cut]);
        expect(hints(cut)).toEqual(['Shown in scene at msg 8: Ana — Still wearing a cast.']);
        expect(hints(cast)).toBeUndefined();
        expect(cut).not.toHaveProperty('state_hints');
        addIndexedEvents('chat', [{ ...cast, event_id: 'check', source_window_end: 13, result: 'Cast removed.', state_basis: undefined }]);
        expect(hints(cut)).toEqual(['Unverified record at msg 13: Ana — Cast removed.']);
        forgetIndexedEvents('chat', ['check']);
        expect(hints(cut)[0]).toContain('Still wearing a cast.');
        forgetIndexedEvents('chat', ['cast']);
        expect(hints(cut)).toBeUndefined();
    });

    it('does not turn a belief, report or manual rewrite into a change of state', () => {
        for (const basis of ['belief', 'report', 'edited']) {
            const claim = { ...cast, state_basis: basis, result: 'Injury healed.' };
            indexCollectionEvents('chat', [cut, claim]);
            expect(hints(cut)).toBeUndefined();
            expect(newestPositionOf('chat', 'state:ana')).toBe(5);
            expect(hints(claim)[0]).toMatch(/belief|Unconfirmed|Edited/);
        }
    });

    it('flags uncertain ownership in a tied window, without inventing a final holder', () => {
        indexCollectionEvents('chat', [key, gift]);
        expect(hints(key)[0]).toContain('Bo acquired Key');
        addIndexedEvents('chat', [{ ...gift, event_id: 'lost', event_type: 'item_lost' }]);
        expect(hints(key)[0]).toContain('Possible possession conflict');
        expect(hints(key)[0]).not.toContain('Bo acquired');
    });

    it('matches a relationship in either order and identifies a flashback instead of overwriting history', () => {
        const pair = { ...cut, characters: ['Ana', 'Bo'], event_type: 'relationship_change' };
        const later = { ...cast, characters: ['Bo', 'Ana'], event_type: 'relationship_change', result: 'Reconciled.' };
        indexCollectionEvents('chat', [pair, later]);
        expect(hints(pair)[0]).toContain('Reconciled.');
        addIndexedEvents('chat', [{ ...later, DateTime: '2020-06-02' }]);
        expect(hints(pair)[0]).toContain('flashback');
    });

    it('excludes private, ambiguous or excessively long outcomes and other frames', () => {
        for (const change of [{ informed_characters: ['Ana'] }, { characters: ['Ana', 'Bo'] }, { result: 'x'.repeat(150) }, { result: '<tag>' }]) {
            indexCollectionEvents('chat', [cut, { ...cast, ...change }]);
            expect(hints(cut)).toBeUndefined();
        }
        indexCollectionEvents('chat', [cut, cast]);
        expect(hints({ ...cut, _sortFrame: 'elsewhere' })).toBeUndefined();
        expect(hints({ ...cut, characters: ['Other'] })).toBeUndefined();
        expect(hints({ ...cut, _sortFrame: 'qdrant:chat' })).toBeDefined();
    });

    it('bounds extra details by subject and by block', () => {
        const sources = Array.from({ length: 6 }, (_, id) => ({ ...cut, event_id: 'cut-' + id, characters: ['Ana' + id] }));
        indexCollectionEvents('chat', [...sources, ...sources.map(event => ({ ...event, event_id: event.event_id + '-later', source_window_end: 20 }))]);
        const shown = withStateHints([sources[0], ...sources], 'chat');
        expect(shown.filter(event => event.state_hints)).toHaveLength(4);
        expect(shown[1]).toBe(sources[0]);
    });
});
