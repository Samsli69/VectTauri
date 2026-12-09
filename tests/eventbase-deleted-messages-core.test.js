import { describe, it, expect } from 'vitest';
import { findEventsOfDeletedMessages } from '../src/features/eventbase/eventbase-deleted-messages-core.js';
import { windowSpanOf } from '../src/features/eventbase/eventbase-window-replacement-core.js';

function ev(start, end, hashes) {
    return { event_id: `e${start}-${end}`, source_window_start: start, source_window_end: end, source_message_hashes: hashes };
}

function hashesOf(start, end) {
    return Array.from({ length: end - start + 1 }, (_, i) => `h${start + i}`);
}

function story(count) {
    return Array.from({ length: count }, (_, i) => [`h${i}`]);
}

/** Events of windows of 2 over messages `from` to `to`, stored at those positions. */
function windowsOfTwo(from, to) {
    return Array.from({ length: (to - from + 1) / 2 }, (_, i) => ev(from + 2 * i, from + 2 * i + 1, hashesOf(from + 2 * i, from + 2 * i + 1)));
}

describe('findEventsOfDeletedMessages', () => {
    it('removes every event whose window reaches the cut, a window cut in two included', () => {
        const events = windowsOfTwo(0, 7);
        expect(findEventsOfDeletedMessages(events, story(5)).map(windowSpanOf)).toEqual(['4-5', '6-7']);
    });

    it('removes nothing when no event lies past the cut', () => {
        expect(findEventsOfDeletedMessages(windowsOfTwo(0, 3), story(6))).toEqual([]);
    });

    it('removes the route when the chat is deleted back before the first window\'s end', () => {
        expect(findEventsOfDeletedMessages([ev(0, 3, hashesOf(0, 3))], story(2)).map(windowSpanOf)).toEqual(['0-3']);
    });

    it('removes nothing when a summary is put in front of the chat', () => {
        // Messages 0 to 2 became one summary: messages 3 to 5 sit at 1 to 3.
        expect(findEventsOfDeletedMessages(windowsOfTwo(0, 5), [['S'], ['h3'], ['h4'], ['h5']])).toEqual([]);
    });

    it('removes nothing when a summary takes the place of the chat\'s last messages', () => {
        expect(findEventsOfDeletedMessages(windowsOfTwo(0, 11), [...story(10), ['S']])).toEqual([]);
    });

    it('removes nothing when a message in the middle is deleted', () => {
        const withoutMessage3 = story(8).filter((_, i) => i !== 3);
        expect(findEventsOfDeletedMessages(windowsOfTwo(0, 7), withoutMessage3)).toEqual([]);
    });

    it('removes only the events past the cut read after a summary, when events of both numberings are stored', () => {
        // Read to message 11, then messages 0 to 4 became one summary and play went on: messages 12 to 17 were read
        // at 8 to 13. Deleting back to message 13 leaves messages 10 and 11, read at 10 and 11, at 6 and 7.
        const before = windowsOfTwo(0, 11);
        const after = [ev(8, 9, ['h12', 'h13']), ev(10, 11, ['h14', 'h15']), ev(12, 13, ['h16', 'h17'])];
        const chat = [['S'], ...story(14).slice(5)];
        const removed = findEventsOfDeletedMessages([...before, ...after], chat);
        expect(removed.map(event => event.source_message_hashes)).toEqual([['h14', 'h15'], ['h16', 'h17']]);
    });

    it('removes nothing after a summary when only the chat grows', () => {
        // Read at windows of 6 to message 35, then messages 0 to 9 became one summary; messages 35 to 38 were read
        // at 26 to 29, and the chat now ends at message 40.
        const before = [0, 6, 12, 18, 24, 30].map(start => ev(start, start + 5, hashesOf(start, start + 5)));
        const after = [ev(26, 27, ['h35', 'h36']), ev(28, 29, ['h37', 'h38'])];
        const chat = [['S'], ...story(41).slice(10)];
        expect(findEventsOfDeletedMessages([...before, ...after], chat)).toEqual([]);
    });

    it('accepts a message held under its whole-text hash', () => {
        const events = [ev(0, 3, ['h0', 'w1', 'h2', 'h3'])];
        expect(findEventsOfDeletedMessages(events, [['h0'], ['h1', 'w1']]).map(windowSpanOf)).toEqual(['0-3']);
    });

    it('keeps an event whose hashes do not fill its window', () => {
        expect(findEventsOfDeletedMessages([ev(0, 3, ['h0', 'h1'])], story(2))).toEqual([]);
    });

    it('ignores an event with no window', () => {
        const noWindow = { event_id: 'loose', source_message_hashes: ['zzz'] };
        const events = [noWindow, ...windowsOfTwo(0, 3)];
        expect(findEventsOfDeletedMessages(events, story(2)).map(event => event.event_id)).toEqual(['e2-3']);
    });
});
