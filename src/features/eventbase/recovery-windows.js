// Older sorted fingerprints cannot establish order. Only retry verified ordered spans
// even when auto-sync started between manual windows or the window size changed.
// An ambiguous match cannot safely be assigned a position in the story.
export function matchRecoveryWindows(hashes, unfinished, wasRead) {
    const bySize = new Map();
    const pending = new Set(unfinished);
    for (const fingerprint of pending) {
        if (!/^(?:v2|ov):/u.test(fingerprint)) continue;
        const parts = fingerprint.slice(3).split(',');
        // A greeting window holds one message, so its fingerprint has a single part; turn windows hold more.
        if (parts.length > 64) continue;
        if (!bySize.has(parts.length)) bySize.set(parts.length, new Set());
        for (const part of parts) bySize.get(parts.length).add(part);
    }
    const matches = new Map();
    for (const [size, possible] of bySize) {
        for (let start = 0; start + size <= hashes.length; start++) {
            if (!hashes[start].some(hash => possible.has(hash))) continue;
            const slice = hashes.slice(start, start + size);
            const key = slice.map(variants => variants[0]).join(',');
            const fingerprint = pending.has('ov:' + key) ? 'ov:' + key : 'v2:' + key;
            if (!pending.has(fingerprint) || wasRead(slice)) continue;
            matches.set(fingerprint, matches.has(fingerprint) ? null : { start, end: start + size - 1, fingerprint });
        }
    }
    return [...matches.values()].filter(Boolean).sort((a, b) => a.start - b.start);
}
