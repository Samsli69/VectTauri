import { windowFingerprintsOf } from './eventbase-window-record-core.js';

// The pointer stores sorted fingerprints, not positions. Find exact contiguous matches
// even when auto-sync started between manual windows or the window size changed.
// An ambiguous match cannot safely be assigned a position in the story.
export function matchRecoveryWindows(hashes, unfinished, wasRead) {
    const bySize = new Map();
    const pending = new Set(unfinished);
    for (const fingerprint of pending) {
        const parts = fingerprint.split(',');
        if (parts.length < 2 || parts.length > 64) continue;
        if (!bySize.has(parts.length)) bySize.set(parts.length, new Set());
        for (const part of parts) bySize.get(parts.length).add(part);
    }
    const matches = new Map();
    for (const [size, possible] of bySize) {
        for (let start = 0; start + size <= hashes.length; start++) {
            if (!hashes[start].some(hash => possible.has(hash))) continue;
            const slice = hashes.slice(start, start + size);
            const fingerprint = windowFingerprintsOf(slice).find(value => pending.has(value));
            if (!fingerprint || wasRead(slice)) continue;
            matches.set(fingerprint, matches.has(fingerprint) ? null : { start, end: start + size - 1, fingerprint });
        }
    }
    return [...matches.values()].filter(Boolean).sort((a, b) => a.start - b.start);
}
