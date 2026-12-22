/**
 * Tests for the EventBase event validator (validateEvent in src/features/eventbase/eventbase-schema.js), on the fields
 * of named things.
 *
 * Guards that:
 *   - sub_tags keeps each known mark on a name its mark's tag holds, keyed as the tag writes the name, each mark in
 *     lower case and once,
 *   - a mark not known, a name its mark's tag does not hold, marks not given as a list, and a sub_tags that is not an
 *     object are dropped, each with a note,
 *   - a reply without sub_tags stores no marks, and a factions list is not stored.
 */

import { afterEach, describe, it, expect } from 'vitest';

import { buildExtractionPrompt, validateEvent } from '../src/features/eventbase/eventbase-schema.js';
import { parseStoryTime } from '../src/shared/story-time.js';

const replyEvent = fields => ({ event_type: 'dialogue_significant', importance: 5, summary: 'Aria bows to the Tide Queen at Grey Harbor.', ...fields });

describe('validateEvent, sub_tags', () => {
    it('keeps a known mark on a name its tag holds, keyed as the tag writes the name', () => {
        const { event, errors } = validateEvent(replyEvent({
            characters: ['Aria', 'the Tide Queen'],
            locations: ['Grey Harbor'],
            sub_tags: { 'The Tide Queen ': ['Title', 'title'], 'Grey Harbor': ['faction'] },
        }));
        expect(event.sub_tags).toEqual({ 'the Tide Queen': ['title'], 'Grey Harbor': ['faction'] });
        expect(errors).toEqual([]);
    });

    it('drops a mark not known, a name its mark\'s tag does not hold, and marks not given as a list, with a note each', () => {
        const { event, errors } = validateEvent(replyEvent({
            characters: ['Aria'],
            locations: ['Grey Harbor'],
            sub_tags: { Aria: ['elsewhere'], 'Grey Harbor': ['title'], Leon: ['title'], Vell: 'faction' },
        }));
        expect(event.sub_tags).toEqual({});
        expect(errors).toEqual([
            'sub_tags "Aria": mark "elsewhere" is not known — dropped',
            'sub_tags "Grey Harbor": not in characters, so "title" is dropped',
            'sub_tags "Leon": not in characters, so "title" is dropped',
            'sub_tags "Vell": its marks are not a list — dropped',
        ]);
    });

    it('stores no marks for a reply without sub_tags, and drops one that is not an object', () => {
        expect(validateEvent(replyEvent({})).event.sub_tags).toEqual({});
        const { event, errors } = validateEvent(replyEvent({ characters: ['the Tide Queen'], sub_tags: ['the Tide Queen'] }));
        expect(event.sub_tags).toEqual({});
        expect(errors).toEqual(['sub_tags is not an object — dropped']);
    });
});

describe('validateEvent, DateTime', () => {
    const dateTimeOf = fields => validateEvent(replyEvent(fields));

    it('keeps a real ISO-8601 date and datetime, normalized', () => {
        const date = dateTimeOf({ DateTime: '1577-08-17' });
        expect(date.event.DateTime).toBe('1577-08-17T00:00:00.000Z');
        expect(date.errors).toEqual([]);
        const dateTime = dateTimeOf({ DateTime: '2024-01-01T12:00:00Z' });
        expect(dateTime.event.DateTime).toBe('2024-01-01T12:00:00.000Z');
        expect(dateTime.errors).toEqual([]);
        expect(dateTimeOf({ DateTime: '2024-02-29' }).event.DateTime).toBe('2024-02-29T00:00:00.000Z');
        expect(dateTimeOf({ DateTime: '2024-03-15T10:30:00+05:30' }).event.DateTime).toBe('2024-03-15T05:00:00.000Z');
    });

    it('drops fictional-calendar prose instead of fabricating a date from it', () => {
        for (const value of ['Day 3', 'Third Age 47', 'March 3, 2024']) {
            const { event, errors } = dateTimeOf({ DateTime: value });
            expect(event.DateTime).toBeNull();
            expect(errors.some(error => error.includes('is not valid ISO-8601'))).toBe(true);
        }
    });

    it('drops impossible calendar dates instead of rolling them into real ones', () => {
        for (const value of ['2024-02-30', '2023-02-29', '2024-13-01', '2024-00-10', '2024-01-00', '2024-01-01T25:00:00Z', '2024-01-01T12:60:00Z']) {
            const { event, errors } = dateTimeOf({ DateTime: value });
            expect(event.DateTime).toBeNull();
            expect(errors.some(error => error.includes('is not valid ISO-8601'))).toBe(true);
        }
    });

    it('drops a numeric DateTime instead of parsing it as a year', () => {
        const { event, errors } = dateTimeOf({ DateTime: 0 });
        expect(event.DateTime).toBeNull();
        expect(errors.some(error => error.includes('is not valid ISO-8601'))).toBe(true);
    });

    it('stores null without a note when DateTime is absent or empty', () => {
        for (const fields of [{}, { DateTime: null }, { DateTime: '' }]) {
            const { event, errors } = dateTimeOf(fields);
            expect(event.DateTime).toBeNull();
            expect(errors).toEqual([]);
        }
    });
});

describe('validateEvent, factions', () => {
    it('stores no factions list', () => {
        expect(validateEvent(replyEvent({ factions: ['the Iron Company'] })).event).not.toHaveProperty('factions');
    });
});

describe('private exchange audience', () => {
    it('keeps only names from the cast and preserves them in native text storage', async () => {
        const { buildEmbedText, parseEmbedText } = await import('../src/features/eventbase/eventbase-schema.js');
        const { event } = validateEvent(replyEvent({ characters: ['Ana', 'Bo', 'Cy'], informed_characters: ['ana', ' BO ', 'Stranger'] }));
        expect(event.informed_characters).toEqual(['Ana', 'Bo']);
        expect(parseEmbedText(buildEmbedText(event)).informed_characters).toEqual(['Ana', 'Bo']);
        expect(validateEvent(replyEvent({ characters: ['Ana'], informed_characters: ['Stranger'] })).event).not.toHaveProperty('informed_characters');
    });
});

describe('buildExtractionPrompt', () => {
    it('sends the excerpt as written, dollar signs included', () => {
        const excerpt = "It costs $$5, she said. He took '100$' and $& left $`x";
        expect(buildExtractionPrompt(excerpt, 3, 'Read: {{text}} End.')).toBe(`Read: ${excerpt} End.`);
    });
});

describe('validateEvent, a DateTime with no time zone, on a computer away from UTC', () => {
    const computerZone = process.env.TZ;
    afterEach(() => {
        if (computerZone === undefined) delete process.env.TZ;
        else process.env.TZ = computerZone;
    });

    it.each(['Europe/Paris', 'America/Los_Angeles'])('keeps the story\'s day and hour in %s', zone => {
        process.env.TZ = zone;
        expect(new Date(2024, 2, 5).getTimezoneOffset()).not.toBe(0);
        for (const written of ['2024-03-05T00:30:00', '2024-03-05 00:30']) {
            const { event } = validateEvent(replyEvent({ DateTime: written }));
            expect(event.DateTime, written).toBe('2024-03-05T00:30:00.000Z');
            expect(event.source_datetime, written).toBeUndefined();
        }
        expect(validateEvent(replyEvent({ DateTime: '2024-03-05T00:30:00+02:00' })).event.DateTime).toBe('2024-03-04T22:30:00.000Z');
        expect(parseStoryTime('2024-03-05T00:30')).toBe(Date.UTC(2024, 2, 5, 0, 30));
        expect(parseStoryTime('2024-03-05')).toBe(Date.UTC(2024, 2, 5));
    });
});
