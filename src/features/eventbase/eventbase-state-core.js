/**
 * A compact, reversible view of state events. Only attach evidence to a retrieved
 * event in its own chat. Message order need not be the story's chronological
 * order. A later note never erases a memory, proves a cure or transfers an item.
 */
import { unprovenNoteOf } from '../../shared/eventbase-injection-core.js';
import { newestEvidence } from './eventbase-message-hash.js';
import { parseStoryTime } from '../../shared/story-time.js';
import { subjectKeysOf } from './eventbase-subject-keys-core.js';

const MAX_HINTS = 4;
const MAX_DETAIL = 110;

function field(text) {
    return typeof text === 'string' ? text.trim().replace(/\s+/gu, ' ') : '';
}

function stateOf(event, keys) {
    const position = event.source_window_end;
    if (!Number.isSafeInteger(position) || position < 0) return null;
    if (event.informed_characters?.length) return null;
    const type = event.event_type;
    const basis = event.state_basis;
    if (basis === 'belief' || basis === 'report' || basis === 'edited') {
        return { position, type, basis };
    }
    if (keys.length !== 1) return null;
    const [key] = keys;
    const cast = Array.isArray(event.characters) ? event.characters.map(field).filter(Boolean) : [];
    // No reliable way to assign a wound or a possession to one member of a group.
    if (cast.length !== (key.startsWith('link:') ? 2 : 1) || cast.some(name => name.includes('|'))) return null;
    const item = key.startsWith('item:');
    const who = cast.join(' & ');
    const result = field(event.result);
    let detail = '';
    if (item && (event.items.length !== 1 || !field(event.items[0]))) return null;
    if (item) detail = `${who} ${event.event_type === 'item_lost' ? 'lost' : 'acquired'} ${field(event.items[0])}`;
    else if (event.event_type === 'death') detail = `${who} died`;
    else if (result) detail = `${who} — ${result}`;
    // Avoid truncating a negation, extending a prompt with markup, or copying unrelated prose.
    if (detail.length > MAX_DETAIL || /[<>{}]/u.test(detail)) detail = '';
    return { key, position, detail, basis, item, type, time: parseStoryTime(event.DateTime) };
}

function note(source, records, current) {
    if (!source.key) {
        if (source.basis === 'edited') return 'Edited record. Verify against the story.';
        return unprovenNoteOf({ state_basis: source.basis });
    }
    const evidence = newestEvidence(records, current);
    // Do not let listing order promote a mixed-evidence tie to observed.
    const latest = evidence.find(record => record.basis !== 'observed') ?? evidence[0];
    if (!latest || latest.position < source.position) return '';
    const tied = evidence.some(record => record.detail !== latest.detail);
    if (tied) {
        return source.item
            ? `Possible possession conflict at msg ${latest.position}. Order within the window is unknown.`
            : `Multiple state records at msg ${latest.position}. Order within the window is unknown.`;
    }
    if (latest.position === source.position || !latest.detail) return '';
    if (source.time !== null && latest.time !== null && latest.time < source.time) {
        return `Msg ${latest.position} depicts an earlier story date. Check for a flashback.`;
    }
    const basis = latest.basis === 'observed' ? 'Shown in scene' : 'Unverified record';
    return `${basis} at msg ${latest.position}: ${latest.detail}`;
}

export class StateIndex {
    byKey = new Map();
    byEvent = new Map();

    forget(id) {
        const record = this.byEvent.get(id);
        if (!record) return;
        this.byEvent.delete(id);
        if (!record.key) return;
        const records = this.byKey.get(record.key);
        records.delete(id);
        if (!records.size) this.byKey.delete(record.key);
    }

    add(event, keys = subjectKeysOf(event), window) {
        if (!event?.event_id) return;
        const id = String(event.event_id);
        this.forget(id);
        const record = stateOf(event, keys);
        if (!record) return;
        record.window = window;
        this.byEvent.set(id, record);
        if (!record.key) return;
        if (!this.byKey.has(record.key)) this.byKey.set(record.key, new Map());
        this.byKey.get(record.key).set(id, record);
    }

    annotate(events, collectionId, registryKey, current = () => true) {
        // Recheck the recalled and later windows before copying any later result.
        // Auto-sync may still be catching up with a swipe or a deletion.
        const seen = new Set();
        return events.map(event => {
            if (event.informed_characters?.length || (event._sortFrame && event._sortFrame !== collectionId && event._sortFrame !== registryKey)) return event;
            const source = this.byEvent.get(String(event.event_id));
            if (!source || source.position !== event.source_window_end || source.type !== event.event_type) return event;
            if (source.key && (seen.size >= MAX_HINTS || seen.has(source.key) || !subjectKeysOf(event).includes(source.key))) return event;
            if (source.key && !current(source.window)) return event;
            const hint = note(source, this.byKey.get(source.key), current);
            if (!hint) return event;
            if (source.key) seen.add(source.key);
            return { ...event, state_hints: [hint] };
        });
    }
}
