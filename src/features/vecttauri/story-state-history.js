// Cache exact speaker/text digests, including edits made in place. Only the
// cumulative digest and covered length are persisted, never the source chat.
const digests = new WeakMap();

function messageDigest(message) {
    const speaker = message?.name || (message?.is_user ? 'User' : 'Assistant');
    const text = String(message?.mes ?? '');
    const cached = digests.get(message);
    if (cached && cached.speaker === speaker && cached.text === text) return cached.hash;
    let hash = 0x811c9dc5;
    for (const part of [speaker, '\u0000', text]) {
        for (let i = 0; i < part.length; i++) hash = Math.imul(hash ^ part.charCodeAt(i), 0x01000193);
    }
    if (message && typeof message === 'object') digests.set(message, { speaker, text, hash });
    return hash;
}

// Capture the original prefix before a paid walk. Its chunks can then checkpoint
// in constant time even if a swipe changes a host message object mid-request.
export function historyOf(messages) {
    if (!Array.isArray(messages)) return () => null;
    const hashes = new Uint32Array(messages.length + 1);
    hashes[0] = 0x811c9dc5;
    for (let i = 0; i < messages.length; i++) {
        hashes[i + 1] = Math.imul(hashes[i] ^ messageDigest(messages[i]), 0x01000193);
    }
    return (end = hashes.length - 1) => ({ end, fingerprint: hashes[end] });
}

export function matches(anchor, messages) {
    if (!anchor || !Number.isSafeInteger(anchor.end) || anchor.end < 0 || anchor.end > messages.length) return false;
    return anchor.fingerprint === historyOf(messages.slice(0, anchor.end))().fingerprint;
}
