// Compare whole sentences, keeping only positions in the diagnostic. Bound work on unusually large prompts.
function words(text) {
    return text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

function sentences(text) {
    return text.split(/[.!?。！？\n]+/u).map(words).filter(row => row.length >= 5 && row.join(' ').length >= 24);
}

export function loreOverlap(summaries, world) {
    if (!summaries?.length || typeof world !== 'string' || !world.trim()) return null;
    const exact = new Set();
    const candidates = [];
    for (const row of sentences(world.slice(0, 200000))) {
        exact.add(row.join(' '));
        if (row.length >= 8 && row.length <= 100) candidates.push(new Set(row));
    }
    const matches = [];
    for (const [index, summary] of summaries.slice(0, 100).entries()) {
        const rows = sentences(summary.slice(0, 2000));
        if (rows.some(row => exact.has(row.join(' ')))) {
            matches.push({ rank: index + 1, kind: 'exact' });
            continue;
        }
        // High lexical overlap can include a negation or a changed name. Never use it to discard an event.
        const similar = rows.some(row => {
            const terms = new Set(row);
            if (terms.size < 8 || terms.size > 100) return false;
            return candidates.some(other => {
                if (Math.min(terms.size, other.size) < 0.8 * Math.max(terms.size, other.size)) return false;
                let shared = 0;
                for (const term of terms) if (other.has(term)) shared++;
                return shared >= 0.8 * Math.max(terms.size, other.size);
            });
        });
        if (similar) matches.push({ rank: index + 1, kind: 'similar' });
    }
    return matches;
}
