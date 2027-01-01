/**
 * Hash of one chat message as EventBase records it: in `source_message_hashes` on every stored event, and in the
 * window fingerprints of a collection's record (eventbase-store.js). Window fingerprints, the extractor's stored source
 * hashes, ghosting, the match of another chat's events to this chat (eventbase-fork-core.js) and a window read again
 * (eventbase-window-replacement-core.js) all compare these values, so every caller hashes through this module.
 *
 * A message's hash is of its name and its words: every HTML comment and every HTML tag, with its attributes, is set
 * aside and runs of white space count as one, so markup another extension rewrites in a message after EventBase read
 * it, as a picture or a background re-rolled, leaves it read; the words between tags, as a <maintext>'s story, still
 * count. Earlier versions of VectFox recorded the hash of a message's whole text, markup and all, so every check of
 * whether a message was read accepts that hash too (sourceMessageHashes), and the hashes a character's message had under the names it bore
 * before a rename.
 */

import { formerNamesOf, formerNamesRevision } from '../../shared/former-names.js';
import { wordsOf } from '../../shared/message-words.js';

// Only reuse hashes while both inputs still match. Host messages can be edited
// in place or replaced on a swipe. Weak keys do not retain closed chats.
const cache = new WeakMap();
function messageEntry(message) {
    const name = message?.name || '';
    const text = String(message?.mes ?? '');
    const cached = cache.get(message);
    if (cached && cached.name === name && cached.text === text) return cached;
    const entry = { name, text, hash: djb2(name + ':' + wordsOf(text)) };
    if (message && typeof message === 'object') cache.set(message, entry);
    return entry;
}

/**
 * The hash EventBase records for a message: the message's own `hash` when it has one, as a summary a message source
 * gives does, otherwise a djb2 hash of `name:words` (wordsOf).
 *
 * @param {{ hash?: number|string, name?: string, mes?: string }} message
 * @returns {number|string}
 */
export function hashSourceMessage(message) {
    if (message?.hash != null) return message.hash;
    return messageEntry(message).hash;
}

/** The hashes of a character's message under its former names, latest first. The user's messages follow no rename. */
function formerWordHashes(message) {
    if (message?.is_user) return [];
    return formerNamesOf(message?.name || '').map(name => djb2(name + ':' + wordsOf(message.mes)));
}

// Assign occurrence numbers in the entire story, before slicing windows or splitting
// extraction calls. Leave the host chat untouched. The first occurrence retains its
// historical 32-bit hash. Repeats use the high bits of a safe JS integer.
export function distinguishRepeats(messages) {
    const seen = new Map();
    return messages.map(message => {
        if (message?.hash != null || !message) return message;
        const hash = hashSourceMessage(message);
        const occurrence = seen.get(hash) ?? 0;
        seen.set(hash, occurrence + 1);
        if (!occurrence) return message;
        const numbered = value => occurrence * 0x100000000 + value;
        return { ...message, hash: numbered(hash), formerHashes: formerWordHashes(message).map(value => String(numbered(value))) };
    });
}

/**
 * Every hash a record may hold a message under, as strings: its hash (hashSourceMessage) and, for a message without its
 * own `hash`, the hash of its whole text, markup and all, that earlier versions of VectFox recorded, when it differs;
 * then both under each former name of its character. A message counts as read when a record holds any of them.
 *
 * @param {{ hash?: number|string, formerHashes?: string[], name?: string, mes?: string, is_user?: boolean }} message
 * @returns {string[]}
 */
export function sourceMessageHashes(message) {
    if (message?.hash != null) return [String(message.hash), ...(message.formerHashes ?? [])];
    const entry = messageEntry(message);
    const isUser = Boolean(message?.is_user);
    if (!entry.variants || entry.isUser !== isUser || entry.revision !== formerNamesRevision()) {
        const wholeHashOf = name => String(djb2(name + ':' + entry.text.trim()));
        const former = isUser ? [] : formerNamesOf(entry.name);
        entry.variants = Object.freeze([...new Set([
            String(entry.hash), wholeHashOf(entry.name), ...formerWordHashes(message).map(String), ...former.map(wholeHashOf),
        ])]);
        entry.isUser = isUser;
        entry.revision = formerNamesRevision();
    }
    return entry.variants;
}

/**
 * A message's hashes as strings: the list sourceMessageHashes gives, or the one hash a caller holds for it.
 * @param {number|string|Array<number|string>} messageHashes
 * @returns {string[]}
 */
export function asMessageHashes(messageHashes) {
    return Array.isArray(messageHashes) ? messageHashes.map(String) : [String(messageHashes)];
}

/**
 * Whether a message, by its hashes (asMessageHashes), is known: any of them is.
 * @param {number|string|Array<number|string>} messageHashes
 * @param {(hash: string) => boolean} isHashKnown
 * @returns {boolean}
 */
export function isMessageKnown(messageHashes, isHashKnown) {
    return asMessageHashes(messageHashes).some(isHashKnown);
}

function djb2(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) {
        h = ((h << 5) + h) ^ str.charCodeAt(i);
        h >>>= 0;
    }
    return h;
}

/** Verify an entire recorded event window against this branch in story order. */
function inCurrentBranch(event, messages, hashes) {
    const { source_window_start: start, source_window_end: end, source_message_hashes: stored, source_message_ids: ids } = event;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end >= messages.length) return false;
    if (!Array.isArray(ids) || !Array.isArray(stored) || ids.length !== end - start + 1 || stored.length !== ids.length) return false;
    for (let i = 0; i < ids.length; i++) {
        const index = start + i;
        if (ids[i] !== index || !messages[index]) return false;
        if (!hashes.has(index)) hashes.set(index, sourceMessageHashes(messages[index]));
        if (!hashes.get(index).includes(String(stored[i]))) return false;
    }
    return true;
}

/** Share only the source coordinates across the indexes, never the full event. */
export function sourceWindow(event) {
    const { source_window_start, source_window_end, source_message_hashes, source_message_ids } = event;
    return { source_window_start, source_window_end, source_message_hashes, source_message_ids };
}

/** A read-local memo. A later swipe must never inherit earlier hash checks. */
export function branchCheck(messages) {
    if (!messages) return () => true;
    const hashes = new Map();
    // Older events still prove their origin by their recorded positions. Only
    // build occurrence hashes if an event uses the new high bits.
    let numbered;
    const numberedHashes = new Map();
    return window => {
        if (inCurrentBranch(window, messages, hashes)) return true;
        if (!Array.isArray(window?.source_message_hashes) || !window.source_message_hashes.some(hash => Number(hash) > 0xffffffff)) return false;
        numbered ??= distinguishRepeats(messages);
        return inCurrentBranch(window, numbered, numberedHashes);
    };
}

/** Find the newest verified evidence, preserving same-window ties. Most reads
 * only need hashes for the newest window. Sort older candidates only on a mismatch. */
export function newestEvidence(records, current) {
    let newest = null;
    for (const record of records.values()) {
        if (!newest || record.position > newest.position) newest = record;
    }
    if (!newest) return [];
    const matches = [];
    if (current(newest.window)) {
        for (const record of records.values()) {
            if (record.position === newest.position && current(record.window)) matches.push(record);
        }
    } else {
        for (const record of [...records.values()].sort((a, b) => b.position - a.position)) {
            if (matches.length && record.position < matches[0].position) break;
            if (current(record.window)) matches.push(record);
        }
    }
    return matches;
}
