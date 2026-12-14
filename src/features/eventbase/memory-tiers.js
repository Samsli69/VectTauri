import { branchCheck, distinguishRepeats, sourceMessageHashes } from './eventbase-message-hash.js';

export function currentMemory(messages, frames) {
    const current = branchCheck(messages);
    return event => Array.isArray(messages) && !!event?._sortFrame && frames.includes(event._sortFrame) && current(event);
}

// A newer re-read can make deletion order ambiguous. Keep the data in storage,
// but withhold a missing tail even after new turns refill the old positions.
// A shifted window (e.g. after a summary) still has evidence elsewhere.
export function retainedMemory(messages, frames, current) {
    let hashes;
    return event => {
        const { source_window_start: start, source_window_end: end, source_message_hashes: stored } = event;
        if (!event._sortFrame || !frames.includes(event._sortFrame) ||
            !Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(end) ||
            !Array.isArray(stored) || !stored.length || stored.length !== end - start + 1) return true;
        if (end < messages.length && (!Number.isFinite(event.read_started_at) || current(event))) return true;
        hashes ??= new Set(distinguishRepeats(messages).flatMap(sourceMessageHashes));
        if (end >= messages.length) return stored.some((hash, i) => start + i >= messages.length && hashes.has(String(hash)));
        // A missing suffix following an intact prefix also invalidates a split window.
        return hashes.has(String(stored.at(-1)));
    };
}

export function memoryTier(event, length) {
    if (event.should_persist || event.importance >= 9) return 'permanent';
    const age = length - 1 - event.source_window_end;
    if (age <= 12) return 'immediate';
    return age <= 120 ? 'recent' : 'distant';
}

// Only discount weak distant matches. Keep open questions and turning points at full weight.
export function memoryDiscount(event, length, similarity) {
    if (memoryTier(event, length) !== 'distant' || event.open_threads?.length || event.evolution) return 0;
    const age = length - 1 - event.source_window_end - 120;
    const impact = Math.min(1, Math.max(0, (event.importance ?? 5) / 9));
    const relevance = Math.min(1, Math.max(0, similarity / 0.85));
    return 0.25 * (age / (age + 600)) * (1 - impact) * (1 - relevance);
}

export function memoryDetails(event) {
    const fields = {};
    if (event.state_basis !== 'observed' || event.informed_characters?.length) return fields;
    for (const key of ['sensory_detail', 'habit']) {
        const value = event[key];
        if (typeof value !== 'string' || /[<>]/.test(value)) continue;
        const clean = value.replace(/\s+/g, ' ').trim();
        if (clean && [...clean].length <= 160) fields[key] = clean;
    }
    return fields;
}

// Only collapse verbatim, overlapping copies. Keep independent occurrences, private
// knowledge, unresolved obligations, edits and changes of character intact.
function consolidationKey(event) {
    if (typeof (event.summary || event.text) !== 'string' || !(event.summary || event.text).trim() || event.should_persist || event.importance >= 9 ||
        event.informed_characters?.length || event.evolution || event.open_threads?.length ||
        event.resolved_threads?.length || event.story_links?.length || event.edited || event.state_basis !== 'observed') return null;
    return JSON.stringify(['_sortFrame', 'text', 'summary', 'event_type', 'DateTime', 'scene_time', 'characters',
        'locations', 'items', 'cause', 'result', 'concepts', 'keywords', 'sub_tags', 'sensory_detail', 'habit']
        .map(key => event[key]));
}

export function consolidateMemories(events, verified) {
    const seen = new Map();
    return events.filter(event => {
        if (!verified(event)) return true;
        const key = consolidationKey(event);
        if (!key) return true;
        const previous = seen.get(key) ?? [];
        if (previous.some(other => other.source_window_end >= event.source_window_start &&
            other.source_window_start <= event.source_window_end)) return false;
        previous.push(event);
        seen.set(key, previous);
        return true;
    });
}
