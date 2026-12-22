import { formerNamesOf } from '../../shared/former-names.js';
import { wordsOf } from '../../shared/message-words.js';

/**
 * What an anchor's fingerprint covers: 2, each message's speaker and words (wordsOf), so a picture re-rolled in an old
 * message leaves the note in place. An anchor without a version, saved before, covers each message's whole text.
 */
const ANCHOR_VERSION = 2;

const SEED = 0x811c9dc5;

// Cache exact speaker/text digests, including edits made in place. Only the
// cumulative digest and covered length are persisted, never the source chat.
const digests = new WeakMap();

function digestOf(speaker, text) {
    let hash = SEED;
    for (const part of [speaker, '\u0000', text]) {
        for (let i = 0; i < part.length; i++) hash = Math.imul(hash ^ part.charCodeAt(i), 0x01000193);
    }
    return hash;
}

const speakerOf = message => message?.name || (message?.is_user ? 'User' : 'Assistant');

/** A message's speaker `renames` names back, or as far back as its former names go; the user's follow no rename. */
function formerSpeakerOf(message, renames) {
    const names = message?.is_user ? [] : formerNamesOf(speakerOf(message));
    return names[Math.min(renames, names.length) - 1] ?? speakerOf(message);
}

function messageDigest(message, version, speaker) {
    const text = String(message?.mes ?? '');
    let cached = digests.get(message);
    if (!cached || cached.speaker !== speaker || cached.text !== text) {
        cached = { speaker, text, byVersion: new Map() };
        if (message && typeof message === 'object') digests.set(message, cached);
    }
    if (!cached.byVersion.has(version)) {
        cached.byVersion.set(version, digestOf(speaker, version === ANCHOR_VERSION ? wordsOf(text) : text));
    }
    return cached.byVersion.get(version);
}

function fingerprintsOf(messages, version, renames = 0) {
    const hashes = new Uint32Array(messages.length + 1);
    hashes[0] = SEED;
    for (let i = 0; i < messages.length; i++) {
        hashes[i + 1] = Math.imul(hashes[i] ^ messageDigest(messages[i], version, formerSpeakerOf(messages[i], renames)), 0x01000193);
    }
    return hashes;
}

// Capture the original prefix before a paid walk. Its chunks can then checkpoint
// in constant time even if a swipe changes a host message object mid-request.
export function historyOf(messages) {
    if (!Array.isArray(messages)) return () => null;
    const hashes = fingerprintsOf(messages, ANCHOR_VERSION);
    return (end = hashes.length - 1) => ({ end, fingerprint: hashes[end], version: ANCHOR_VERSION });
}

/** How many renames ago of its characters an anchor was made, 0 for none; null when it matches under no name. */
function renamesSince(anchor, messages) {
    const covered = messages.slice(0, anchor.end);
    const most = covered.reduce((count, message) => Math.max(count, message?.is_user ? 0 : formerNamesOf(speakerOf(message)).length), 0);
    for (let renames = 0; renames <= most; renames++) {
        if (anchor.fingerprint === fingerprintsOf(covered, anchor.version, renames)[anchor.end]) return renames;
    }
    return null;
}

export function matches(anchor, messages) {
    if (!anchor || !Number.isSafeInteger(anchor.end) || anchor.end < 0 || anchor.end > messages.length) return false;
    return renamesSince(anchor, messages) !== null;
}

/**
 * An anchor that matches the chat, made again over the same messages when it was saved in an earlier version or before
 * a character was renamed, so a later change of their markup alone, or a later rename, does not drop its note.
 * @param {{end: number, fingerprint: number, version?: number}|null|undefined} anchor
 * @param {object[]} messages
 * @returns {object|null|undefined} The anchor itself when it is current, or matches nothing
 */
export function upgradedAnchor(anchor, messages) {
    if (!matches(anchor, messages)) return anchor;
    const current = historyOf(messages.slice(0, anchor.end))();
    return current.fingerprint === anchor.fingerprint && current.version === anchor.version ? anchor : current;
}
