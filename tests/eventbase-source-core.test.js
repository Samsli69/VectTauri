/**
 * The source of a stored EventBase memory (src/features/eventbase/eventbase-source-core.js): the open chat's story
 * messages are compared with the event's window and recorded fingerprints, giving a verified, changed, moved, missing,
 * unverified or no-source answer; repeated messages are numbered by occurrence; moved sequences are found anywhere and
 * ambiguity is reported; text is bounded and no host or HTML is involved.
 */
import { describe, expect, it } from 'vitest';
import { distinguishRepeats, hashSourceMessage } from '../src/features/eventbase/eventbase-message-hash.js';
import {
    SOURCE_STATUS, SOURCE_TEXT_LIMIT, resolveEventSource,
} from '../src/features/eventbase/eventbase-source-core.js';

const msg = (name, mes, isUser = false, extra = {}) => ({ name, mes, is_user: isUser, ...extra });

function hashesOf(messages, start, end) {
    return distinguishRepeats(messages).slice(start, end + 1).map(hashSourceMessage);
}

function eventOf(messages, start, end, extra = {}) {
    return {
        event_id: 'evt-1', event_type: 'travel', importance: 6, summary: 'Tav leaves the harbor.', state_basis: 'observed',
        source_window_start: start,
        source_window_end: end,
        source_message_ids: Array.from({ length: end - start + 1 }, (_, i) => start + i),
        source_message_hashes: hashesOf(messages, start, end),
        ...extra,
    };
}

const story = [
    msg('Ana', 'Hello.', true),
    msg('Bo', 'Hi there.'),
    msg('Ana', 'Bye.', true),
    msg('Bo', 'Take care.'),
];

describe('resolveEventSource', () => {
    it('reads a verified window: positions and every fingerprint match', () => {
        const event = eventOf(story, 0, 1);
        expect(resolveEventSource(event, story)).toEqual({
            status: SOURCE_STATUS.VERIFIED,
            note: expect.stringContaining('match'),
            start: 0,
            end: 1,
            messages: [
                { index: 0, name: 'Ana', isUser: true, text: 'Hello.', hashMatches: true },
                { index: 1, name: 'Bo', isUser: false, text: 'Hi there.', hashMatches: true },
            ],
            matches: 2,
            mismatchCount: 0,
            eventId: 'evt-1',
        });
    });

    it('names a message from an event with no event_id and keeps the event id null', () => {
        const event = { ...eventOf(story, 2, 2), event_id: undefined };
        expect(resolveEventSource(event, story)).toMatchObject({ status: 'verified', eventId: null, start: 2, end: 2 });
    });

    it('uses the covered message positions when an event carries source_message_ids without window bounds', () => {
        const base = eventOf(story, 1, 2);
        const event = {
            event_id: 'evt-ids', summary: 'Positions only in ids.',
            source_message_ids: [1, 2], source_message_hashes: base.source_message_hashes,
        };
        expect(resolveEventSource(event, story)).toMatchObject({
            status: SOURCE_STATUS.VERIFIED, start: 1, end: 2,
            messages: [
                { index: 1, name: 'Bo', isUser: false, text: 'Hi there.', hashMatches: true },
                { index: 2, name: 'Ana', isUser: true, text: 'Bye.', hashMatches: true },
            ],
        });
        // Non-consecutive ids do not invent a window: the fingerprints are searched instead.
        const broken = { ...event, source_message_ids: [1, 3] };
        expect(resolveEventSource(broken, story)).toMatchObject({ status: SOURCE_STATUS.MOVED, start: 1, end: 2 });
    });

    it('bounds the text of long messages, keeping the ellipsis inside the limit', () => {
        const long = `${'a'.repeat(SOURCE_TEXT_LIMIT + 40)}`;
        const messages = [msg('Ana', long)];
        const source = resolveEventSource(eventOf(messages, 0, 0), messages);
        expect(source.messages[0].text).toHaveLength(SOURCE_TEXT_LIMIT);
        expect(source.messages[0].text.endsWith('…')).toBe(true);
        const short = resolveEventSource(eventOf([msg('Ana', 'Hi')], 0, 0), [msg('Ana', 'Hi')], { textLimit: 10 });
        expect(short.messages[0].text).toBe('Hi');
        const cut = resolveEventSource(eventOf([msg('Ana', '123456789012345')], 0, 0), [msg('Ana', '123456789012345')], { textLimit: 10 });
        expect(cut.messages[0].text).toBe('123456789…');
    });

    it('marks a changed message and shows the current messages with their per-message match', () => {
        const event = eventOf(story, 0, 1);
        const edited = [story[0], { ...story[1], mes: 'Hi there, changed.' }, story[2], story[3]];
        const source = resolveEventSource(event, edited);
        expect(source).toMatchObject({
            status: SOURCE_STATUS.CHANGED,
            start: 0,
            end: 1,
            matches: 1,
            mismatchCount: 1,
            messages: [
                { index: 0, name: 'Ana', isUser: true, text: 'Hello.', hashMatches: true },
                { index: 1, name: 'Bo', isUser: false, text: 'Hi there, changed.', hashMatches: false },
            ],
        });
        expect(source.note).toMatch(/edited|another chat|branch/);
    });

    it('marks a memory read in another chat as changed when its window positions exist there', () => {
        const event = eventOf(story, 0, 1);
        const otherChat = [msg('X', 'Other opener.'), msg('Y', 'Other reply.')];
        const source = resolveEventSource(event, otherChat);
        expect(source).toMatchObject({
            status: SOURCE_STATUS.CHANGED, start: 0, end: 1, matches: 0, mismatchCount: 2,
            messages: [
                { index: 0, name: 'X', isUser: false, text: 'Other opener.', hashMatches: false },
                { index: 1, name: 'Y', isUser: false, text: 'Other reply.', hashMatches: false },
            ],
        });
        expect(source.note).toMatch(/another chat|archive|branch/);
    });

    it('moves a window whose fingerprints moved together elsewhere', () => {
        const event = eventOf(story, 1, 2);
        const shifted = [story[1], story[2], msg('X', 'Other.'), msg('Z', 'Tail.')];
        const source = resolveEventSource(event, shifted);
        expect(source).toMatchObject({
            status: SOURCE_STATUS.MOVED,
            start: 0,
            end: 1,
            matches: 2,
            mismatchCount: 0,
            messages: [
                { index: 0, name: 'Bo', isUser: false, text: 'Hi there.', hashMatches: true },
                { index: 1, name: 'Ana', isUser: true, text: 'Bye.', hashMatches: true },
            ],
        });
        expect(source.note).toContain('found at messages 0 to 1');
        expect(source.note).toContain('not at the recorded messages 1 to 2');
    });

    it('finds a moved window when the recorded positions are outside the chat', () => {
        const event = eventOf(story, 1, 2, { source_window_start: 40, source_window_end: 41 });
        const source = resolveEventSource(event, story);
        expect(source).toMatchObject({ status: SOURCE_STATUS.MOVED, start: 1, end: 2 });
        expect(source.note).toContain('not at the recorded messages 40 to 41');
        const noPositions = {
            ...eventOf(story, 1, 2), source_window_start: undefined, source_window_end: undefined, source_message_ids: undefined,
        };
        const moved = resolveEventSource(noPositions, story);
        expect(moved).toMatchObject({ status: SOURCE_STATUS.MOVED, start: 1, end: 2 });
        expect(moved.note).not.toContain('not at the recorded');
    });

    it('reports ambiguity when a repeated message matches several places, showing the first', () => {
        const repeated = [
            msg('Ana', 'Same words.'), msg('Bo', 'Middle.'),
            msg('Ana', 'Same words.'), msg('Bo', 'End.'),
        ];
        const plainHash = String(hashSourceMessage(repeated[0]));
        const event = {
            event_id: 'evt-repeat', summary: 'Repeated.',
            source_window_start: 9, source_window_end: 9,
            source_message_hashes: [plainHash],
        };
        const source = resolveEventSource(event, repeated);
        expect(source).toMatchObject({
            status: SOURCE_STATUS.MOVED, start: 0, end: 0, matches: 1, mismatchCount: 0,
            messages: [{ index: 0, name: 'Ana', isUser: false, text: 'Same words.', hashMatches: true }],
        });
        expect(source.note).toContain('2 possible places match');
        expect(source.note).toContain('message 0, message 2');
        expect(source.note).toContain('showing the first');
    });

    it('recognises a repeated message at its own occurrence with distinguishRepeats', () => {
        const repeated = [
            msg('Ana', 'Same words.'), msg('Bo', 'Middle.'),
            msg('Ana', 'Same words.'), msg('Bo', 'End.'),
        ];
        const numberedHash = String(hashSourceMessage(distinguishRepeats(repeated)[2]));
        expect(Number(numberedHash)).toBeGreaterThan(0xffffffff);
        const event = eventOf(repeated, 2, 2);
        expect(resolveEventSource(event, repeated)).toMatchObject({
            status: SOURCE_STATUS.VERIFIED, start: 2, end: 2,
            messages: [{ index: 2, name: 'Ana', isUser: false, text: 'Same words.', hashMatches: true }],
        });
        // Moving it elsewhere, the numbered hash only matches the second occurrence, so no ambiguity is reported.
        const movedEvent = { ...event, source_window_start: 9, source_window_end: 9 };
        const moved = resolveEventSource(movedEvent, repeated);
        expect(moved).toMatchObject({ status: SOURCE_STATUS.MOVED, start: 2, end: 2 });
        expect(moved.note).not.toContain('possible places');
    });

    it('recognises a window covering two repeated messages in order', () => {
        const repeated = [
            msg('Ana', 'Same words.'), msg('Ana', 'Same words.'), msg('Bo', 'End.'),
        ];
        const event = eventOf(repeated, 0, 1);
        expect(resolveEventSource(event, repeated)).toMatchObject({ status: SOURCE_STATUS.VERIFIED, start: 0, end: 1, matches: 2 });
        const eventSecond = eventOf(repeated, 1, 2);
        expect(resolveEventSource(eventSecond, repeated)).toMatchObject({ status: SOURCE_STATUS.VERIFIED, start: 1, end: 2, matches: 2 });
    });

    it('marks a shorter stored window at the same positions changed, not moved, and counts the unmatched place', () => {
        const event = eventOf(story, 0, 1);
        const shorter = { ...event, source_message_hashes: event.source_message_hashes.slice(0, 1) };
        expect(resolveEventSource(shorter, story)).toMatchObject({
            status: SOURCE_STATUS.CHANGED, start: 0, end: 1, matches: 1, mismatchCount: 1,
            messages: [
                { index: 0, hashMatches: true },
                { index: 1, hashMatches: false },
            ],
        });
    });

    it('marks missing when no window can be shown and the fingerprints are nowhere in the chat', () => {
        const event = eventOf(story, 0, 1);
        const source = resolveEventSource(event, [msg('Z', 'Nope.')]);
        // Positions 0..1 are invalid in a one-message chat, so no current messages are invented.
        expect(source).toMatchObject({
            status: SOURCE_STATUS.MISSING, start: null, end: null, messages: [], matches: 0, mismatchCount: 2,
        });
        expect(source.note).toMatch(/deleted|another chat|archive/);
        expect(resolveEventSource(event, []).status).toBe(SOURCE_STATUS.MISSING);
        expect(resolveEventSource(event, null).status).toBe(SOURCE_STATUS.MISSING);
    });

    it('marks an old event with positions only unverified and shows the messages at those positions', () => {
        const event = { event_id: 'evt-old', source_window_start: 1, source_window_end: 2, summary: 'Old memory.' };
        const source = resolveEventSource(event, story);
        expect(source).toMatchObject({
            status: SOURCE_STATUS.UNVERIFIED, start: 1, end: 2, matches: 0, mismatchCount: 0,
            messages: [
                { index: 1, name: 'Bo', isUser: false, text: 'Hi there.', hashMatches: null },
                { index: 2, name: 'Ana', isUser: true, text: 'Bye.', hashMatches: null },
            ],
        });
        expect(source.note).toContain('Positions only');
        expect(resolveEventSource({ ...event, source_message_hashes: [] }, story).status).toBe(SOURCE_STATUS.UNVERIFIED);
    });

    it('marks no-source when the event has neither positions nor fingerprints', () => {
        const source = resolveEventSource({ event_id: 'evt-empty', summary: 'No source.' }, story);
        expect(source).toEqual({
            status: SOURCE_STATUS.NO_SOURCE,
            note: expect.stringContaining('no source'),
            start: null,
            end: null,
            messages: [],
            matches: 0,
            mismatchCount: 0,
            eventId: 'evt-empty',
        });
        // Positions outside the chat and no fingerprints are no source either.
        expect(resolveEventSource({ event_id: 'evt-out', source_window_start: 9, source_window_end: 10 }, story).status).toBe(SOURCE_STATUS.NO_SOURCE);
        expect(resolveEventSource(null, story)).toMatchObject({ status: SOURCE_STATUS.NO_SOURCE, eventId: null });
        expect(resolveEventSource(undefined, undefined)).toMatchObject({ status: SOURCE_STATUS.NO_SOURCE, messages: [] });
    });
});
