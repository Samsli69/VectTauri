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

function messageDigest(message, version) {
    const speaker = message?.name || (message?.is_user ? 'User' : 'Assistant');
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

function fingerprintsOf(messages, version) {
    const hashes = new Uint32Array(messages.length + 1);
    hashes[0] = SEED;
    for (let i = 0; i < messages.length; i++) {
        hashes[i + 1] = Math.imul(hashes[i] ^ messageDigest(messages[i], version), 0x01000193);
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

export function matches(anchor, messages) {
    if (!anchor || !Number.isSafeInteger(anchor.end) || anchor.end < 0 || anchor.end > messages.length) return false;
    return anchor.fingerprint === fingerprintsOf(messages.slice(0, anchor.end), anchor.version)[anchor.end];
}

/**
 * An anchor that matches the chat, in the current version: one saved before is made again over the same messages, so
 * a later change of their markup alone does not drop its note.
 * @param {{end: number, fingerprint: number, version?: number}|null|undefined} anchor
 * @param {object[]} messages
 * @returns {object|null|undefined} The anchor itself when it is current, or matches nothing
 */
export function upgradedAnchor(anchor, messages) {
    if (!anchor || anchor.version === ANCHOR_VERSION || !matches(anchor, messages)) return anchor;
    return historyOf(messages.slice(0, anchor.end))();
}
