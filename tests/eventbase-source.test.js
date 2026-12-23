/**
 * @vitest-environment jsdom
 *
 * The source view (src/features/eventbase/eventbase-source.js): a wide, read-only popup that shows a stored memory's
 * fields, an honest status and the chat messages it was read from; every stored value is text, never HTML; it reads
 * storyMessages() when no messages are passed, survives a chat read that throws, and writes or calls nothing else.
 */
/* global HTMLElement -- this file runs under the jsdom environment */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ messages: [], throwMessages: false, calls: [] }));

vi.mock('../src/sillytavern/popup.js', () => ({
    noticePopup: vi.fn(async (lines, options) => {
        host.calls.push({ lines, options });
    }),
}));
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: vi.fn() } }));
vi.mock('../src/shared/chat-messages.js', () => ({
    storyMessages: () => {
        if (host.throwMessages) throw new Error('the chat could not be read');
        return host.messages;
    },
}));

const { noticePopup } = await import('../src/sillytavern/popup.js');
const { log } = await import('../src/sillytavern/log.js');
const { openEventSource } = await import('../src/features/eventbase/eventbase-source.js');
const { distinguishRepeats, hashSourceMessage } = await import('../src/features/eventbase/eventbase-message-hash.js');

const msg = (name, mes, isUser = false) => ({ name, mes, is_user: isUser });

function eventOf(messages, start, end, extra = {}) {
    return {
        event_id: 'evt-1', event_type: 'travel', importance: 7, summary: 'Tav leaves the harbor.', state_basis: 'observed',
        source_window_start: start,
        source_window_end: end,
        source_message_ids: Array.from({ length: end - start + 1 }, (_, i) => start + i),
        source_message_hashes: distinguishRepeats(messages).slice(start, end + 1).map(hashSourceMessage),
        ...extra,
    };
}

function lastBody() {
    return host.calls.at(-1).options.body;
}

async function shown(params) {
    await openEventSource(params);
    return { body: lastBody(), text: lastBody().textContent, options: host.calls.at(-1).options };
}

const story = [msg('Ana', 'Hello.', true), msg('Bo', 'Hi there.'), msg('Ana', 'Bye.', true), msg('Bo', 'Take care.')];

beforeEach(() => {
    vi.clearAllMocks();
    host.messages = story;
    host.throwMessages = false;
    host.calls = [];
});

describe('openEventSource', () => {
    it('opens a wide popup with the memory\'s fields, Verified status and its messages, as text only', async () => {
        const event = eventOf(story, 0, 1, {
            summary: 'Tav leaves <img src=x onerror=alert(1)>',
            _hash: 12345,
        });
        const messages = [msg('Ana', 'Hello <b>there</b>.', true), msg('Bo', 'Hi there.')];
        const evt = { ...event, source_message_hashes: eventOf(messages, 0, 1).source_message_hashes };
        const { body, text, options } = await shown({ event: evt, messages, collectionName: 'Harbor <i>chat</i>' });
        expect(noticePopup).toHaveBeenCalledWith([], { body: expect.any(HTMLElement), isWide: true });
        expect(options.isWide).toBe(true);
        expect(body.dataset.sourceStatus).toBe('verified');
        expect(body.querySelector('h3').textContent).toBe('Source of this memory');
        for (const line of [
            'Event ID: evt-1', 'Point hash: 12345', 'Collection: Harbor <i>chat</i>', 'Type: travel',
            'Importance: 7 of 10', 'State basis: observed', 'Summary: Tav leaves <img src=x onerror=alert(1)>',
            'Status: Verified', 'Message 0 — Ana (you)', 'Hello <b>there</b>.', 'Message 1 — Bo', 'Hi there.',
        ]) expect(text).toContain(line);
        // The stored values never become elements or attributes.
        expect(body.querySelector('img, b, i:not(.fa-solid):not(.fa-brands)')).toBeNull();
        expect(body.querySelectorAll('.vfx-event-source-message')).toHaveLength(2);
    });

    it('reads storyMessages() when no messages are passed, and uses an explicit empty list as empty', async () => {
        host.messages = story;
        const verified = await shown({ event: eventOf(story, 0, 1) });
        expect(verified.body.dataset.sourceStatus).toBe('verified');
        expect(verified.text).toContain('Hello.');

        const empty = await shown({ event: eventOf(story, 0, 1), messages: [] });
        expect(empty.body.dataset.sourceStatus).toBe('missing');
        expect(empty.text).toContain('No messages to show.');
    });

    it('shows a chat read that throws as a missing source without throwing, and logs why', async () => {
        host.throwMessages = true;
        const { body, text } = await shown({ event: eventOf(story, 0, 1) });
        expect(log.warn).toHaveBeenCalledTimes(1);
        expect(body.dataset.sourceStatus).toBe('missing');
        expect(text).toContain('Status: Missing');
        expect(text).toContain('No messages to show.');
        expect(noticePopup).toHaveBeenCalledTimes(1);
    });

    it('shows changed messages with the warning and marks each one that differs', async () => {
        const event = eventOf(story, 0, 1);
        const edited = [story[0], msg('Bo', 'Hi there, changed.'), story[2], story[3]];
        const { body, text } = await shown({ event, messages: edited });
        expect(body.dataset.sourceStatus).toBe('changed');
        expect(text).toContain('Status: Changed since it was read');
        expect(text).toMatch(/edited|another chat|branch/);
        expect(text).toContain('Message 1 — Bo · differs from the recorded message');
        expect(text).toContain('Hi there, changed.');
    });

    it('shows a moved window with its new message numbers and the recorded positions', async () => {
        const event = eventOf(story, 1, 2);
        const shifted = [story[1], story[2], msg('X', 'Other.')];
        const { body, text } = await shown({ event, messages: shifted });
        expect(body.dataset.sourceStatus).toBe('moved');
        expect(text).toContain('Status: Moved');
        expect(text).toContain('found at messages 0 to 1');
        expect(text).toContain('not at the recorded messages 1 to 2');
        expect(text).toContain('Message 0 — Bo');
        expect(text).toContain('Message 1 — Ana (you)');
    });

    it('shows a missing source honestly: no messages are invented', async () => {
        const { body, text } = await shown({ event: eventOf(story, 0, 1), messages: [msg('Z', 'Unrelated.')] });
        expect(body.dataset.sourceStatus).toBe('missing');
        expect(text).toContain('Status: Missing');
        expect(text).toContain('recorded messages were not found');
        expect(text).toContain('No messages to show.');
        expect(body.querySelectorAll('.vfx-event-source-message')).toHaveLength(0);
    });

    it('shows positions only for an old event without fingerprints', async () => {
        const old = { event_id: 'evt-old', source_window_start: 1, source_window_end: 2, summary: 'An old memory.' };
        const { body, text } = await shown({ event: old, messages: story });
        expect(body.dataset.sourceStatus).toBe('unverified');
        expect(text).toContain('Status: Positions only (not verified)');
        expect(text).toContain('Positions only:');
        expect(text).toContain('Message 1 — Bo · positions only');
        expect(text).toContain('Bye.');
    });

    it('shows no-source when the event has nothing to read a source from, and still names its ID', async () => {
        const { body, text } = await shown({ event: { event_id: 'evt-none', summary: 'No source.' }, messages: story });
        expect(body.dataset.sourceStatus).toBe('no-source');
        expect(text).toContain('Status: No source');
        expect(text).toContain('Event ID: evt-none');
        expect(text).toContain('No messages to show.');
        expect(body.querySelectorAll('.vfx-event-source-message')).toHaveLength(0);
    });

    it('falls back to the event text for a summary and formats a missing summary without crashing', async () => {
        const event = { ...eventOf(story, 0, 0), summary: undefined, text: '[travel] Tav walks away.\nMore.' };
        const { text } = await shown({ event, messages: story });
        expect(text).toContain('Summary: Tav walks away.');
        const { text: bare } = await shown({ event: { event_id: 'evt-bare' }, messages: story });
        expect(bare).not.toContain('Summary:');
    });
});
