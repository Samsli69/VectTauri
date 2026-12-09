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

describe('findEventsOfDeletedMessages', () => {
    it('removes every event whose window reaches the cut, a window cut in two included', () => {
        const events = [ev(0, 1, hashesOf(0, 1)), ev(2, 3, hashesOf(2, 3)), ev(4, 5, hashesOf(4, 5)), ev(6, 7, hashesOf(6, 7))];
        const result = findEventsOfDeletedMessages(events, story(5));
        expect(result.removedEvents.map(windowSpanOf)).toEqual(['4-5', '6-7']);
        expect(result.keptTip).toBe(4);
        expect(result.refusal).toBeNull();
        expect(result.deletedMessageHashes).toEqual(new Set(['h5', 'h6', 'h7']));
    });

    it('removes nothing when no event lies past the cut', () => {
        const events = [ev(0, 1, hashesOf(0, 1)), ev(2, 3, hashesOf(2, 3))];
        const result = findEventsOfDeletedMessages(events, story(6));
        expect(result.removedEvents).toEqual([]);
        expect(result.refusal).toBeNull();
        expect(result.keptTip).toBe(4);
    });

    it('refuses when the last kept window no longer holds its messages at their places', () => {
        const events = [ev(0, 1, hashesOf(0, 1)), ev(2, 3, hashesOf(2, 3)), ev(4, 5, hashesOf(4, 5))];
        const result = findEventsOfDeletedMessages(events, [['S'], ['h3'], ['h4'], ['h5']]);
        expect(result.refusal).toBe('story-moved');
        expect(result.removedEvents).toEqual([]);
    });

    it('refuses when no event ends before the cut', () => {
        const result = findEventsOfDeletedMessages([ev(0, 3, hashesOf(0, 3))], story(2));
        expect(result.refusal).toBe('nothing-kept');
        expect(result.removedEvents).toEqual([]);
        expect(result.keptTip).toBeNull();
    });

    it('accepts a message held under its whole-text hash', () => {
        const events = [ev(0, 1, ['h0', 'w1']), ev(2, 3, hashesOf(2, 3))];
        const result = findEventsOfDeletedMessages(events, [['h0'], ['h1', 'w1']]);
        expect(result.refusal).toBeNull();
        expect(result.removedEvents.map(windowSpanOf)).toEqual(['2-3']);
    });

    it('ignores an event with no window', () => {
        const noWindow = { event_id: 'loose', source_message_hashes: ['zzz'] };
        const events = [noWindow, ev(0, 1, hashesOf(0, 1)), ev(2, 3, hashesOf(2, 3))];
        const result = findEventsOfDeletedMessages(events, story(2));
        expect(result.removedEvents.map(event => event.event_id)).toEqual(['e2-3']);
        expect(result.refusal).toBeNull();
        expect(result.keptTip).toBe(2);
    });
});
