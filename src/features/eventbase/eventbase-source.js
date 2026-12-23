/**
 * ============================================================================
 * EVENTBASE SOURCE VIEW
 * ============================================================================
 * The read-only popup that shows the chat messages a stored memory was read from: opened from the Chunk Visualizer's
 * Source button and from "Where were we?"'s Latest events. It reads the open chat's messages through the same story
 * order EventBase reads, asks eventbase-source-core.js how far they still prove the memory, and shows the result with
 * its status. Nothing is written and no model, embedding or network call is made. Every stored value is put into the
 * DOM with textContent; the popup never interprets it as HTML.
 * ============================================================================
 */

import { noticePopup } from '../../sillytavern/popup.js';
import { log } from '../../sillytavern/log.js';
import { storyMessages } from '../../shared/chat-messages.js';
import { eventSummaryFromText } from '../../shared/eventbase-injection-core.js';
import { resolveEventSource, SOURCE_STATUS } from './eventbase-source-core.js';

/** How each source status is named in the popup. */
export const SOURCE_STATUS_LABELS = Object.freeze({
    [SOURCE_STATUS.VERIFIED]: 'Verified',
    [SOURCE_STATUS.CHANGED]: 'Changed since it was read',
    [SOURCE_STATUS.MOVED]: 'Moved',
    [SOURCE_STATUS.MISSING]: 'Missing',
    [SOURCE_STATUS.UNVERIFIED]: 'Positions only (not verified)',
    [SOURCE_STATUS.NO_SOURCE]: 'No source',
});

function element(tag, text = '', className = '') {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
}

/** The open chat's messages, or none when they cannot be read: a source view still opens and says what it knows. */
function readStoryMessages() {
    try {
        const messages = storyMessages();
        return Array.isArray(messages) ? messages : [];
    } catch (error) {
        log.warn('VectFox source view: the open chat\'s messages could not be read:', error);
        return [];
    }
}

function safeEventId(event) {
    const raw = event?.event_id;
    if (raw === undefined || raw === null) return null;
    const id = String(raw).trim();
    return id || null;
}

/** One labelled line of the memory's own fields; omitted when the value is absent or empty. */
function addLine(parent, label, rawValue) {
    if (rawValue === undefined || rawValue === null) return;
    const value = String(rawValue).trim();
    if (!value) return;
    const line = document.createElement('p');
    line.className = 'vfx-hint vfx-event-source-line';
    const name = document.createElement('span');
    name.className = 'vfx-event-source-label';
    name.textContent = `${label}: `;
    line.append(name, document.createTextNode(value));
    parent.append(line);
}

function sourceSummaryOf(event) {
    const summary = typeof event?.summary === 'string' ? event.summary.trim() : '';
    if (summary) return summary;
    return eventSummaryFromText(event?.text ?? '').trim();
}

function messageBlock(message) {
    const item = document.createElement('div');
    item.className = 'vfx-event-source-message';
    item.dataset.messageIndex = String(message.index);
    const speaker = message.name || 'Unknown speaker';
    const you = message.isUser ? ' (you)' : '';
    const match = message.hashMatches === false
        ? ' · differs from the recorded message'
        : message.hashMatches === null
            ? ' · positions only'
            : '';
    const head = element('p', `Message ${message.index} — ${speaker}${you}${match}`, 'vfx-event-source-speaker');
    const text = element('p', message.text, 'vfx-event-source-text');
    text.style.whiteSpace = 'pre-wrap';
    text.style.overflowWrap = 'anywhere';
    item.append(head, text);
    return item;
}

/**
 * Open the source of a stored memory in a wide popup.
 *
 * @param {object} params
 * @param {object|null} [params.event] - The stored event; its source fields, `_hash`/`hash`, type, importance and
 *   summary are shown
 * @param {object[]} [params.messages] - The chat messages to read the source against; omitted, the open chat's
 *   storyMessages() are read (a failure there opens the popup with no messages instead of throwing)
 * @param {string} [params.collectionName] - The collection the memory came from, shown when given
 * @returns {Promise<void>} Resolves when the popup closes
 */
export async function openEventSource({ event = null, messages = undefined, collectionName = '' } = {}) {
    const chatMessages = Array.isArray(messages) ? messages : readStoryMessages();
    const eventId = safeEventId(event);
    let source;
    try {
        source = resolveEventSource(event, chatMessages);
    } catch (error) {
        log.warn('VectFox source view: the memory\'s source could not be read:', error);
        source = {
            status: SOURCE_STATUS.NO_SOURCE,
            note: 'The source could not be read.',
            start: null,
            end: null,
            messages: [],
            matches: 0,
            mismatchCount: 0,
            eventId,
        };
    }

    const body = document.createElement('div');
    body.className = 'vfx-event-source vfx-stack';
    body.dataset.sourceStatus = source.status;
    body.append(element('h3', 'Source of this memory'));

    const meta = document.createElement('div');
    meta.className = 'vfx-event-source-meta';
    const pointHash = event?._hash ?? event?.hash ?? null;
    const importance = Number(event?.importance);
    addLine(meta, 'Event ID', source.eventId);
    addLine(meta, 'Point hash', pointHash);
    addLine(meta, 'Collection', collectionName);
    addLine(meta, 'Type', event?.event_type);
    addLine(meta, 'Importance', event?.importance !== undefined && event?.importance !== null && Number.isFinite(importance) ? `${importance} of 10` : null);
    addLine(meta, 'State basis', event?.state_basis);
    addLine(meta, 'Summary', sourceSummaryOf(event));
    if (meta.childElementCount) body.append(meta);

    const label = SOURCE_STATUS_LABELS[source.status] ?? source.status;
    body.append(element('p', `Status: ${label}`, 'vfx-event-source-status'));
    body.append(element('p', source.note, source.status === SOURCE_STATUS.VERIFIED ? 'vfx-hint vfx-event-source-note' : 'vfx-hint vfx-event-source-note vfx-event-source-warning'));

    body.append(element('h4', 'Messages read'));
    if (source.messages.length) {
        const list = document.createElement('div');
        list.className = 'vfx-event-source-messages vfx-stack';
        list.append(...source.messages.map(messageBlock));
        body.append(list);
    } else {
        body.append(element('p', 'No messages to show.', 'vfx-hint'));
    }

    await noticePopup([], { body, isWide: true });
}
