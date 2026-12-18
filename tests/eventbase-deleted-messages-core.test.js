import { describe, it, expect } from 'vitest';
import {
    DELETED_TAIL_CANDIDATE_LIMIT,
    deletedTailCandidates,
    findEventsOfDeletedMessages,
} from '../src/features/eventbase/eventbase-deleted-messages-core.js';
import { windowSpanOf } from '../src/features/eventbase/eventbase-window-replacement-core.js';

/** An event of the window `start` to `end`, whose extraction call started at `readStartedAt` (by default, its start). */
function ev(start, end, hashes, readStartedAt = start) {
    return {
        event_id: `e${start}-${end}`, source_window_start: start, source_window_end: end, source_message_hashes: hashes,
        read_started_at: readStartedAt,
    };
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

const spansOf = result => result.removedEvents.map(windowSpanOf);

describe('findEventsOfDeletedMessages', () => {
    it('removes every event whose window reaches the cut, a window cut in two included', () => {
        const result = findEventsOfDeletedMessages(windowsOfTwo(0, 7), story(5));
        expect(spansOf(result)).toEqual(['4-5', '6-7']);
        expect(result.refusal).toBeNull();
    });

    it('removes nothing when no event lies past the cut', () => {
        expect(findEventsOfDeletedMessages(windowsOfTwo(0, 3), story(6))).toEqual({ removedEvents: [], refusal: null });
    });

    it('refuses when no event ends before the cut', () => {
        expect(findEventsOfDeletedMessages([ev(0, 3, hashesOf(0, 3))], story(2))).toEqual({ removedEvents: [], refusal: 'nothing-kept' });
    });

    it('refuses when a summary is put in front of the chat', () => {
        // Messages 0 to 2 became one summary: messages 3 to 5 sit at 1 to 3.
        const result = findEventsOfDeletedMessages(windowsOfTwo(0, 5), [['S'], ['h3'], ['h4'], ['h5']]);
        expect(result).toEqual({ removedEvents: [], refusal: 'story-moved' });
    });

    it('refuses when a summary of most of the chat is put in front of it', () => {
        // Read to message 11, then messages 0 to 9 became one summary.
        const result = findEventsOfDeletedMessages(windowsOfTwo(0, 11), [['S'], ['h10'], ['h11']]);
        expect(result).toEqual({ removedEvents: [], refusal: 'story-moved' });
    });

    it('refuses when that summary leaves the chat at a window\'s end', () => {
        // Read to message 11, then messages 0 to 8 became one summary: the chat is 4 messages long.
        const result = findEventsOfDeletedMessages(windowsOfTwo(0, 11), [['S'], ['h9'], ['h10'], ['h11']]);
        expect(result).toEqual({ removedEvents: [], refusal: 'story-moved' });
    });

    it('refuses when a summary takes the place of the chat\'s last messages', () => {
        // Read to message 13, then messages 10 to 13 became one summary.
        const result = findEventsOfDeletedMessages(windowsOfTwo(0, 13), [...story(10), ['S']]);
        expect(result).toEqual({ removedEvents: [], refusal: 'moved-at-the-cut' });
    });

    it('refuses when a summary takes the place of the chat\'s last messages, some of them unread', () => {
        const result = findEventsOfDeletedMessages(windowsOfTwo(0, 11), [...story(10), ['S']]);
        expect(result).toEqual({ removedEvents: [], refusal: 'moved-at-the-cut' });
    });

    it('refuses when a message in the middle is deleted', () => {
        const withoutMessage3 = story(8).filter((_, i) => i !== 3);
        expect(findEventsOfDeletedMessages(windowsOfTwo(0, 7), withoutMessage3)).toEqual({ removedEvents: [], refusal: 'story-moved' });
    });

    it('removes only the events past the cut read after a summary, when events of both numberings are stored', () => {
        // Read to message 11, then messages 0 to 4 became one summary and play went on: messages 12 to 17 were read
        // at 8 to 13. Deleting back to message 13 leaves messages 10 and 11, read at 10 and 11, at 6 and 7.
        const before = windowsOfTwo(0, 11);
        const after = [ev(8, 9, ['h12', 'h13'], 108), ev(10, 11, ['h14', 'h15'], 110), ev(12, 13, ['h16', 'h17'], 112)];
        const chat = [['S'], ...story(14).slice(5)];
        const result = findEventsOfDeletedMessages([...before, ...after], chat);
        expect(result.refusal).toBeNull();
        expect(result.removedEvents.map(event => event.source_message_hashes)).toEqual([['h14', 'h15'], ['h16', 'h17']]);
    });

    it('removes nothing after a summary when only the chat grows', () => {
        // Read at windows of 6 to message 35, then messages 0 to 9 became one summary; messages 35 to 38 were read
        // at 26 to 29, and the chat now ends at message 40.
        const before = [0, 6, 12, 18, 24, 30].map(start => ev(start, start + 5, hashesOf(start, start + 5)));
        const after = [ev(26, 27, ['h35', 'h36'], 126), ev(28, 29, ['h37', 'h38'], 128)];
        const chat = [['S'], ...story(41).slice(10)];
        expect(findEventsOfDeletedMessages([...before, ...after], chat).removedEvents).toEqual([]);
    });

    it('keeps the events of summarized messages that lie wholly past the cut, read before the window it follows', () => {
        // Read to message 19, then messages 0 to 14 became one summary; messages 20 to 25 were read at 6 to 11, and the
        // last turn, messages 24 and 25, is deleted. The events of messages 10 to 13 were read before the summary.
        const before = windowsOfTwo(0, 19);
        const after = [ev(6, 7, ['h20', 'h21'], 106), ev(8, 9, ['h22', 'h23'], 108), ev(10, 11, ['h24', 'h25'], 110)];
        const chat = [['S'], ...story(24).slice(15)];
        const result = findEventsOfDeletedMessages([...before, ...after], chat);
        expect(result.refusal).toBeNull();
        expect(result.removedEvents.map(event => event.source_message_hashes)).toEqual([['h24', 'h25']]);
    });

    it('keeps an event past the cut whose read started before the window it follows', () => {
        const events = [ev(0, 1, hashesOf(0, 1), 50), ev(2, 3, hashesOf(2, 3), 10)];
        expect(findEventsOfDeletedMessages(events, story(2))).toEqual({ removedEvents: [], refusal: null });
    });

    it('removes an event past the cut whose read started with the window it follows, in the same batch', () => {
        const events = [ev(0, 1, hashesOf(0, 1), 50), ev(2, 3, hashesOf(2, 3), 50)];
        expect(spansOf(findEventsOfDeletedMessages(events, story(2)))).toEqual(['2-3']);
    });

    it('keeps an event past the cut that records no start of its read', () => {
        const { read_started_at: _none, ...unstamped } = ev(2, 3, hashesOf(2, 3));
        expect(findEventsOfDeletedMessages([ev(0, 1, hashesOf(0, 1)), unstamped], story(2)).removedEvents).toEqual([]);
    });

    it('takes the time of an older kept event from when its extraction ran', () => {
        const { read_started_at: _none, ...older } = { ...ev(0, 1, hashesOf(0, 1)), created_at: 40 };
        expect(spansOf(findEventsOfDeletedMessages([older, ev(2, 3, hashesOf(2, 3), 30), ev(4, 5, hashesOf(4, 5), 45)], story(3))))
            .toEqual(['4-5']);
    });

    it('accepts a message held under its whole-text hash', () => {
        const events = [ev(0, 1, ['h0', 'w1']), ev(2, 5, ['h2', 'w3', 'h4', 'h5'])];
        const result = findEventsOfDeletedMessages(events, [['h0'], ['h1', 'w1'], ['h2'], ['h3', 'w3']]);
        expect(spansOf(result)).toEqual(['2-5']);
        expect(result.refusal).toBeNull();
    });

    it('keeps an event whose hashes do not fill its window', () => {
        const events = [ev(0, 1, hashesOf(0, 1)), ev(2, 5, ['h2', 'h3'])];
        expect(findEventsOfDeletedMessages(events, story(3)).removedEvents).toEqual([]);
    });

    it('reads a collection of more events than a function takes arguments', () => {
        const kept = Array.from({ length: 300000 }, () => ev(0, 1, hashesOf(0, 1)));
        expect(spansOf(findEventsOfDeletedMessages([...kept, ev(2, 3, hashesOf(2, 3))], story(2)))).toEqual(['2-3']);
    });

    it('ignores an event with no window', () => {
        const noWindow = { event_id: 'loose', source_message_hashes: ['zzz'] };
        const result = findEventsOfDeletedMessages([noWindow, ...windowsOfTwo(0, 3)], story(2));
        expect(result.removedEvents.map(event => event.event_id)).toEqual(['e2-3']);
        expect(result.refusal).toBeNull();
    });

    it('keeps an event the live chat holds at its places after a regrowth, and removes the deleted end\'s one', () => {
        const kept = windowsOfTwo(0, 1);
        const old = { ...ev(2, 3, hashesOf(2, 3), 2), event_id: 'old' };
        const fresh = { ...ev(2, 3, ['n2', 'n3'], 5), event_id: 'fresh' };
        const live = [...story(2), ['n2'], ['n3']];
        const result = findEventsOfDeletedMessages([...kept, old, fresh], story(2), { liveStoryHashes: live });
        expect(result.removedEvents.map(event => event.event_id)).toEqual(['old']);
        expect(result.refusal).toBeNull();
    });

    it('keeps an event whose message was sent again verbatim instead of guessing it was deleted', () => {
        const old = ev(2, 3, hashesOf(2, 3), 2);
        const live = [...story(2), ['h2'], ['h3']];
        const result = findEventsOfDeletedMessages([...windowsOfTwo(0, 1), old], story(2), { liveStoryHashes: live });
        expect(result.removedEvents).toEqual([]);
        expect(result.refusal).toBeNull();
    });
});

describe('deletedTailCandidates', () => {
    it('names the stored events whose window reaches the new chat end, by event_id or stored hash', () => {
        const events = [
            ev(0, 1, hashesOf(0, 1)),
            ev(2, 3, hashesOf(2, 3)),
            { ...ev(4, 5, hashesOf(4, 5)), event_id: undefined, _hash: 9004 },
            { source_window_start: 6, source_window_end: 7, source_message_hashes: ['x', 'y'], _hash: 9006 },
            { event_id: 'loose', source_message_hashes: ['z'] },
        ];
        // Chat length 4: ends 1 and 3 are kept windows; 5 and 7 reach the new end. The loose event has no window.
        expect(deletedTailCandidates(events, 4)).toEqual({ eventKeys: ['9004', '9006'], eventCount: 2 });
        expect(deletedTailCandidates(events, 8)).toEqual({ eventKeys: [], eventCount: 0 });
    });

    it('exposes the candidates of each refusal: story-moved, moved-at-the-cut and nothing-kept', () => {
        const moved = { events: windowsOfTwo(0, 5), chat: [['S'], ['h3'], ['h4'], ['h5']] };
        expect(findEventsOfDeletedMessages(moved.events, moved.chat).refusal).toBe('story-moved');
        expect(deletedTailCandidates(moved.events, moved.chat.length)).toEqual({ eventKeys: ['e4-5'], eventCount: 1 });

        const cut = { events: windowsOfTwo(0, 13), chat: [...story(10), ['S']] };
        expect(findEventsOfDeletedMessages(cut.events, cut.chat).refusal).toBe('moved-at-the-cut');
        expect(deletedTailCandidates(cut.events, cut.chat.length)).toEqual({ eventKeys: ['e10-11', 'e12-13'], eventCount: 2 });

        const nothing = { events: [ev(0, 3, hashesOf(0, 3))], chat: story(2) };
        expect(findEventsOfDeletedMessages(nothing.events, nothing.chat).refusal).toBe('nothing-kept');
        expect(deletedTailCandidates(nothing.events, nothing.chat.length)).toEqual({ eventKeys: ['e0-3'], eventCount: 1 });
    });

    it('caps the keys at 50 while counting every candidate, and keeps a repeated key once', () => {
        const many = Array.from({ length: 60 }, (_, i) => ({ event_id: `e${i}`, source_window_start: 0, source_window_end: 10 }));
        const { eventKeys, eventCount } = deletedTailCandidates(many, 5);
        expect(eventKeys).toHaveLength(DELETED_TAIL_CANDIDATE_LIMIT);
        expect(eventKeys[0]).toBe('e0');
        expect(eventKeys.at(-1)).toBe('e49');
        expect(eventCount).toBe(60);
        expect(deletedTailCandidates(many, 5, { limit: 2 })).toEqual({ eventKeys: ['e0', 'e1'], eventCount: 60 });
        expect(deletedTailCandidates([
            { event_id: 'same', source_window_start: 0, source_window_end: 10 },
            { event_id: 'same', source_window_start: 0, source_window_end: 10 },
        ], 5)).toEqual({ eventKeys: ['same'], eventCount: 2 });
    });

    it('counts a candidate with neither event_id nor hash without inventing a key for it', () => {
        const anonymous = { source_window_start: 0, source_window_end: 10 };
        expect(deletedTailCandidates([anonymous], 5)).toEqual({ eventKeys: [], eventCount: 1 });
    });
});
