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

/** A message's speaker `depth` renames back: 0 its name now, 1 its latest former name, and so on; the user's follow no rename. */
function formerSpeakerOf(message, depth) {
    const names = message?.is_user ? [] : formerNamesOf(speakerOf(message));
    return names[Math.min(depth, names.length) - 1] ?? speakerOf(message);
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

function fingerprintsOf(messages, version, depths = 0) {
    const hashes = new Uint32Array(messages.length + 1);
    hashes[0] = SEED;
    for (let i = 0; i < messages.length; i++) {
        const message = messages[i];
        const depth = typeof depths === 'number' ? depths : depths?.get(speakerOf(message)) ?? 0;
        hashes[i + 1] = Math.imul(hashes[i] ^ messageDigest(message, version, formerSpeakerOf(message, depth)), 0x01000193);
    }
    return hashes;
}

const fingerprintOf = (messages, version, depths = 0) => fingerprintsOf(messages, version, depths)[messages.length];

// Capture the original prefix before a paid walk. Its chunks can then checkpoint
// in constant time even if a swipe changes a host message object mid-request.
export function historyOf(messages) {
    if (!Array.isArray(messages)) return () => null;
    const hashes = fingerprintsOf(messages, ANCHOR_VERSION);
    // The speakers each anchor was taken with: a rename later maps each of them to its own former depth.
    const speakerAt = new Map();
    messages.forEach((message, index) => {
        if (message?.is_user) return;
        const name = speakerOf(message);
        if (!speakerAt.has(name)) speakerAt.set(name, index);
    });
    return (end = hashes.length - 1) => {
        const speakers = [...speakerAt].filter(([, at]) => at < end).map(([name]) => name);
        return { end, fingerprint: hashes[end], version: ANCHOR_VERSION, ...(speakers.length ? { speakers } : {}) };
    };
}

// One speaker alone renamed apart from the others is a handful of depths; beyond this the older search is skipped.
const MAX_RENAME_COMBINATIONS = 4096;

/** The non-user speakers of a list of messages, each once. */
function speakersIn(messages) {
    const names = [];
    for (const message of messages) {
        if (message?.is_user) continue;
        const name = speakerOf(message);
        if (!names.includes(name)) names.push(name);
    }
    return names;
}

/** The rename depth of each current speaker, when each has its anchor's name among its own and its former names. */
function depthsFromSpeakers(anchorSpeakers, currentSpeakers) {
    const known = new Set(anchorSpeakers.filter(name => typeof name === 'string'));
    const depths = new Map();
    const claimed = new Set();
    for (const current of currentSpeakers) {
        const names = [current, ...formerNamesOf(current)];
        const depth = names.findIndex(name => known.has(name) && !claimed.has(name));
        if (depth < 0) return null;
        depths.set(current, depth);
        claimed.add(names[depth]);
    }
    return depths;
}

/** Each speaker's own rename depth tried apart, for an anchor saved before the speakers it was taken with were kept. */
function searchDepths(covered, currentSpeakers, anchor) {
    const withFormer = currentSpeakers
        .map(name => [name, Array.from({ length: formerNamesOf(name).length + 1 }, (_, depth) => depth)])
        .filter(([, options]) => options.length > 1);
    if (!withFormer.length) return null;
    const combinations = withFormer.reduce((count, [, options]) => count * options.length, 1);
    if (combinations > MAX_RENAME_COMBINATIONS) return null;
    const depths = new Map(currentSpeakers.map(name => [name, 0]));
    const tryFrom = (index) => {
        if (index === withFormer.length) return fingerprintOf(covered, anchor.version, depths) === anchor.fingerprint;
        const [name, options] = withFormer[index];
        for (const depth of options) {
            depths.set(name, depth);
            if (tryFrom(index + 1)) return true;
        }
        depths.set(name, 0);
        return false;
    };
    return tryFrom(0) ? depths : null;
}

/**
 * The rename depth of each speaker under which an anchor matches the chat, or null when it matches under none. Each
 * character is mapped on its own from the names it had when the anchor was taken, so renaming one character does not
 * shift another's. An anchor saved before its speakers were kept tries a count of renames for all, then each apart.
 */
function depthsSince(anchor, messages) {
    const covered = messages.slice(0, anchor.end);
    const currentSpeakers = speakersIn(covered);
    const current = new Map();
    if (fingerprintOf(covered, anchor.version, current) === anchor.fingerprint) return current;
    if (Array.isArray(anchor.speakers)) {
        const depths = depthsFromSpeakers(anchor.speakers, currentSpeakers);
        if (depths && fingerprintOf(covered, anchor.version, depths) === anchor.fingerprint) return depths;
    }
    const most = currentSpeakers.reduce((count, name) => Math.max(count, formerNamesOf(name).length), 0);
    for (let renames = 1; renames <= most; renames++) {
        if (fingerprintOf(covered, anchor.version, renames) === anchor.fingerprint) return renames;
    }
    return searchDepths(covered, currentSpeakers, anchor);
}

export function matches(anchor, messages) {
    if (!anchor || !Number.isSafeInteger(anchor.end) || anchor.end < 0 || anchor.end > messages.length) return false;
    return depthsSince(anchor, messages) !== null;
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
