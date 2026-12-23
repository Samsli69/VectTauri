/**
 * ============================================================================
 * EVENTBASE SOURCE CORE
 * ============================================================================
 * Which chat messages a stored memory was read from, and how far the open chat still proves it. Pure: no host, no I/O.
 *
 * An event carries the window it was extracted from (`source_window_start`/`source_window_end`), the message positions
 * (`source_message_ids`) and a fingerprint of each source message by its name and words (`source_message_hashes`).
 * This module compares that record with the messages EventBase reads in the open chat (story order). A memory read from
 * the chat's window and matching every fingerprint is `verified`; one whose fingerprints moved together elsewhere is
 * `moved`; one whose window still exists but whose messages changed is `changed`; one whose messages are nowhere in the
 * chat is `missing`; an old memory with positions only is `unverified`; one with neither is `no-source`.
 *
 * Repeated messages are numbered in the whole story by distinguishRepeats (eventbase-message-hash.js), so a repeated
 * message is recognised at its own occurrence. A sequence that matches more than one place is reported as ambiguous in
 * the note, and the first place is shown. Text shown is bounded (`SOURCE_TEXT_LIMIT`); no markup or HTML is made here.
 * ============================================================================
 */

import { distinguishRepeats, sourceMessageHashes } from './eventbase-message-hash.js';

/** The states a memory's source may be in, as returned in `status`. */
export const SOURCE_STATUS = Object.freeze({
    VERIFIED: 'verified',
    CHANGED: 'changed',
    MOVED: 'moved',
    MISSING: 'missing',
    UNVERIFIED: 'unverified',
    NO_SOURCE: 'no-source',
});

/** How many characters of a message's text the source view keeps. */
export const SOURCE_TEXT_LIMIT = 600;
/** How many candidate places a moved note lists before counting the rest. */
const MAX_PLACES_SHOWN = 5;

const NOTES = Object.freeze({
    [SOURCE_STATUS.VERIFIED]: 'The chat messages match this memory\'s recorded fingerprints.',
    [SOURCE_STATUS.CHANGED]: 'These messages differ from those read: they were edited, or this memory was read in another chat, branch or archive.',
    [SOURCE_STATUS.MISSING]: 'The recorded messages were not found in this chat: they were deleted, or this memory was read in another chat or an archive.',
    [SOURCE_STATUS.UNVERIFIED]: 'Positions only: this memory has no message fingerprints, so these messages are not verified.',
    [SOURCE_STATUS.NO_SOURCE]: 'This memory has no source positions or message fingerprints to show.',
});

function eventIdOf(event) {
    const raw = event?.event_id;
    if (raw === undefined || raw === null) return null;
    const id = String(raw).trim();
    return id || null;
}

function positionsOf(event) {
    let start = Number.isSafeInteger(event?.source_window_start) ? event.source_window_start : null;
    let end = Number.isSafeInteger(event?.source_window_end) ? event.source_window_end : null;
    // Older or hand-made records may carry only the covered positions: use them when they are consecutive from the first.
    if ((start === null || end === null) && Array.isArray(event?.source_message_ids) && event.source_message_ids.length > 0) {
        const first = Number(event.source_message_ids[0]);
        const consecutive = Number.isSafeInteger(first) && first >= 0
            && event.source_message_ids.every((id, index) => Number(id) === first + index);
        if (consecutive) {
            start = first;
            end = first + event.source_message_ids.length - 1;
        }
    }
    return { start, end };
}

function validWindow(start, end, messages) {
    return start !== null && end !== null && start >= 0 && end >= start && end < messages.length;
}

/** The stored fingerprints as strings, blanks kept (a blank can never match). */
function storedHashesOf(event) {
    if (!Array.isArray(event?.source_message_hashes)) return [];
    return event.source_message_hashes.map(hash => (hash === undefined || hash === null ? '' : String(hash)));
}

/**
 * Every current message's comparable fingerprints: its own (sourceMessageHashes) and, when it is a repeated message,
 * the occurrence-numbered hashes distinguishRepeats gives it. The second lets a window of repeated messages be
 * recognised at its own occurrence rather than at another one.
 */
function hashSetsOf(messages) {
    const distinguished = distinguishRepeats(messages);
    return messages.map((message, index) => {
        const hashes = new Set();
        for (const hash of sourceMessageHashes(message)) hashes.add(String(hash));
        if (distinguished[index] !== message) {
            for (const hash of sourceMessageHashes(distinguished[index])) hashes.add(String(hash));
        }
        return hashes;
    });
}

/** Whether a stored fingerprint is among the current message's hashes. */
function matchesAt(hashSets, index, storedHash) {
    return Boolean(storedHash) && index >= 0 && index < hashSets.length && hashSets[index].has(storedHash);
}

/** Every start where the stored fingerprints appear contiguously in the chat. */
function movedStarts(hashSets, storedHashes) {
    if (!storedHashes.length || storedHashes.some(hash => !hash)) return [];
    const length = storedHashes.length;
    const starts = [];
    for (let start = 0; start + length <= hashSets.length; start++) {
        let found = true;
        for (let i = 0; i < length; i++) {
            if (!hashSets[start + i].has(storedHashes[i])) {
                found = false;
                break;
            }
        }
        if (found) starts.push(start);
    }
    return starts;
}

function truncate(text, limit) {
    const value = String(text ?? '');
    return value.length > limit ? `${value.slice(0, Math.max(0, limit - 1))}…` : value;
}

function messageView(messages, index, hashMatches, limit) {
    const message = messages[index] ?? {};
    return {
        index,
        name: typeof message.name === 'string' ? message.name : '',
        isUser: message.is_user === true,
        text: truncate(typeof message.mes === 'string' ? message.mes : String(message.mes ?? ''), limit),
        hashMatches,
    };
}

function windowLabel(start, end) {
    return start === end ? `message ${start}` : `messages ${start} to ${end}`;
}

/**
 * Read a stored event's source against the open chat's messages (story order).
 *
 * @param {object|null|undefined} event - A stored EventBase event: `event_id`, `source_window_start`,
 *   `source_window_end`, `source_message_hashes`, `source_message_ids`, `summary`, `event_type`, `importance`,
 *   `state_basis`, and its payload
 * @param {object[]} [messages] - The messages EventBase reads, in story order (the story messages of the chat)
 * @param {{textLimit?: number}} [options] - textLimit: how many characters of each message's text to keep
 * @returns {{status: string, note: string, start: number|null, end: number|null,
 *   messages: Array<{index: number, name: string, isUser: boolean, text: string, hashMatches: boolean|null}>,
 *   matches: number, mismatchCount: number, eventId: string|null}}
 *   status: verified (positions and every fingerprint match), changed (positions valid, some fingerprint differs),
 *   moved (the fingerprint sequence is contiguous elsewhere; note names ambiguity and the first place is shown),
 *   missing (the sequence is nowhere and no valid window can be shown), unverified (valid positions, no fingerprints),
 *   no-source (neither positions nor fingerprints). start/end are the indices of the returned messages, or null when
 *   none are returned. matches counts the stored fingerprints matched at the window (or moved); mismatchCount counts
 *   the window's unmatched places and stored fingerprints beyond it; missing counts every stored fingerprint;
 *   unverified and no-source count none.
 */
export function resolveEventSource(event, messages, { textLimit = SOURCE_TEXT_LIMIT } = {}) {
    const list = Array.isArray(messages) ? messages : [];
    const limit = Number.isInteger(textLimit) && textLimit > 0 ? textLimit : SOURCE_TEXT_LIMIT;
    const eventId = eventIdOf(event);
    const { start: declaredStart, end: declaredEnd } = positionsOf(event);
    const stored = storedHashesOf(event);
    const hasFingerprints = stored.some(hash => hash !== '');
    const windowValid = validWindow(declaredStart, declaredEnd, list);

    if (!hasFingerprints) {
        if (windowValid) {
            const shown = [];
            for (let index = declaredStart; index <= declaredEnd; index++) shown.push(messageView(list, index, null, limit));
            return {
                status: SOURCE_STATUS.UNVERIFIED,
                note: NOTES[SOURCE_STATUS.UNVERIFIED],
                start: declaredStart,
                end: declaredEnd,
                messages: shown,
                matches: 0,
                mismatchCount: 0,
                eventId,
            };
        }
        return {
            status: SOURCE_STATUS.NO_SOURCE,
            note: NOTES[SOURCE_STATUS.NO_SOURCE],
            start: null,
            end: null,
            messages: [],
            matches: 0,
            mismatchCount: 0,
            eventId,
        };
    }

    const hashSets = hashSetsOf(list);

    if (windowValid) {
        const length = declaredEnd - declaredStart + 1;
        let everyMatch = stored.length === length;
        for (let i = 0; i < length; i++) {
            if (!matchesAt(hashSets, declaredStart + i, stored[i] ?? '')) everyMatch = false;
        }
        if (everyMatch) {
            const shown = [];
            for (let index = declaredStart; index <= declaredEnd; index++) shown.push(messageView(list, index, true, limit));
            return {
                status: SOURCE_STATUS.VERIFIED,
                note: NOTES[SOURCE_STATUS.VERIFIED],
                start: declaredStart,
                end: declaredEnd,
                messages: shown,
                matches: length,
                mismatchCount: 0,
                eventId,
            };
        }

        // A sequence that only matches at the declared start (a shorter stored window there) is a partial window,
        // not a move elsewhere.
        const starts = movedStarts(hashSets, stored).filter(start => start !== declaredStart);
        if (starts.length) return movedView(list, stored, starts, { declaredStart, declaredEnd, eventId, limit });

        const shown = [];
        let shownMatches = 0;
        for (let i = 0; i < length; i++) {
            const ok = matchesAt(hashSets, declaredStart + i, stored[i] ?? '');
            if (ok) shownMatches++;
            shown.push(messageView(list, declaredStart + i, ok, limit));
        }
        return {
            status: SOURCE_STATUS.CHANGED,
            note: NOTES[SOURCE_STATUS.CHANGED],
            start: declaredStart,
            end: declaredEnd,
            messages: shown,
            matches: shownMatches,
            mismatchCount: Math.max(length, stored.length) - shownMatches,
            eventId,
        };
    }

    const starts = movedStarts(hashSets, stored);
    if (starts.length) return movedView(list, stored, starts, { declaredStart, declaredEnd, eventId, limit });

    return {
        status: SOURCE_STATUS.MISSING,
        note: NOTES[SOURCE_STATUS.MISSING],
        start: null,
        end: null,
        messages: [],
        matches: 0,
        mismatchCount: stored.length,
        eventId,
    };
}

function movedView(messages, stored, starts, { declaredStart, declaredEnd, eventId, limit }) {
    const first = starts[0];
    const last = first + stored.length - 1;
    const recorded = declaredStart !== null && declaredEnd !== null && declaredStart >= 0 && declaredEnd >= declaredStart;
    const recordedDifferent = recorded && (first !== declaredStart || last !== declaredEnd);
    const listed = starts.slice(0, MAX_PLACES_SHOWN).map(start => windowLabel(start, start + stored.length - 1)).join(', ');
    const more = starts.length > MAX_PLACES_SHOWN ? ` and ${starts.length - MAX_PLACES_SHOWN} more` : '';
    const places = starts.length > 1
        ? ` ${starts.length} possible places match (${listed}${more}); showing the first.`
        : '';
    const note = `The recorded messages were found at ${windowLabel(first, last)}${recordedDifferent ? `, not at the recorded ${windowLabel(declaredStart, declaredEnd)}` : ''}.${places}`;
    const shown = [];
    for (let index = first; index <= last; index++) shown.push(messageView(messages, index, true, limit));
    return {
        status: SOURCE_STATUS.MOVED,
        note,
        start: first,
        end: last,
        messages: shown,
        matches: stored.length,
        mismatchCount: 0,
        eventId,
    };
}
