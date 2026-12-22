import { eventSummaryFromText } from './eventbase-injection-core.js';
import { parseStoryTime } from './story-time.js';

// The direction comes from an explicit assertion, never from the order of the cast.
// Separate dimensions let "Ana loves Bo" and "Ana distrusts Bo" coexist.
const FEELINGS = [
    ['trust', 'Trust', ['trusts', 'fait confiance à', 'a confiance en']],
    ['trust', 'Distrust', ['distrusts', 'no longer trusts', 'se méfie de', 'ne fait plus confiance à']],
    ['affection', 'Love', ['loves', 'is in love with', 'aime', 'est amoureux de', 'est amoureuse de']],
    ['affection', 'Love ended', ['no longer loves', "n'aime plus"]],
    ['tension', 'Resentment', ['resents', 'en veut à']],
    ['tension', 'Forgiveness', ['forgives', 'pardonne à']],
    ['tension', 'Hostility', ['hates', 'déteste']],
    ['fear', 'Fear', ['fears', 'is afraid of', 'craint', 'a peur de']],
    ['fear', 'Fear subsided', ['no longer fears', "n'a plus peur de", 'ne craint plus']],
    ['attachment', 'Attachment', ['is attached to', 'est attaché à', 'est attachée à']],
    ['attachment', 'Detachment', ['has detached from', "s'est détaché de", "s'est détachée de"]],
    ['gratitude', 'Gratitude', ['is grateful to', 'est reconnaissant envers', 'est reconnaissante envers']],
    ['jealousy', 'Jealousy', ['is jealous of', 'est jaloux de', 'est jalouse de']],
];
const INTERACTIONS = new Map([
    ['betrayal', 'Betrayal'], ['relationship_change', 'Relationship change'], ['promise_or_oath', 'Promise or oath'],
]);
const BASIS = new Map([
    ['observed', 'Observed'], ['belief', 'Belief, unconfirmed'], ['report', 'Reported, unconfirmed'], ['edited', 'Edited, verify'],
]);

function normalized(text) {
    return typeof text === 'string' && text.length <= 512
        ? text.normalize('NFC').trim().replace(/\s+/gu, ' ').replaceAll('’', "'") : '';
}

function names(values) {
    const byName = new Map();
    if (Array.isArray(values)) {
        for (const raw of values.slice(0, 40)) {
            const name = normalized(raw);
            if (name && name.length <= 64 && !/[<>{}]/u.test(name)) byName.set(name.toLowerCase(), name);
        }
    }
    return byName;
}

/** What a statement says before a name, French "d'" before a vowel read as "de"; null when it does not end on the name. */
function verbBefore(statement, name) {
    if (statement.endsWith(" d'" + name)) return statement.slice(0, -name.length - 3) + ' de';
    return statement.endsWith(' ' + name) ? statement.slice(0, -name.length - 1) : null;
}

function relation(event, cast) {
    const [a, b] = cast.keys();
    const found = new Map();
    for (const field of [event.summary, event.result]) {
        // Extractor summaries normally contain several sentences. Avoid quoted speech.
        if (typeof field !== 'string' || field.length > 2000 || /[“”"«»]/u.test(field)) continue;
        for (const sentence of field.split(/\.\s+/u)) {
            const statement = normalized(sentence).toLowerCase().replace(/\.$/u, '');
            for (const [from, to] of [[a, b], [b, a]]) {
                if (!statement.startsWith(from + ' ')) continue;
                const verb = verbBefore(statement.slice(from.length + 1), to);
                for (const [dimension, feeling, verbs] of FEELINGS) {
                    if (verbs.includes(verb)) found.set(JSON.stringify([from, to, feeling]), { from, to, dimension, feeling });
                }
            }
        }
    }
    return found.size === 1 ? found.values().next().value : null;
}

function changeLabel(history, key, feeling, event) {
    const position = event.source_window_end;
    const time = parseStoryTime(event.DateTime);
    const previous = history.get(key);
    if (previous?.position === position) {
        history.set(key, { position });
        return feeling + ' · same window, order unknown';
    }
    if (time !== null && previous?.time != null && time < previous.time) return feeling + ' · possible flashback';
    history.set(key, { position, feeling, time });
    if (!previous?.feeling || previous.feeling === feeling) return feeling;
    return `${previous.feeling} (msg ${previous.position}) → ${feeling}`;
}

// A participant list alone says nothing about who knew a fact. Attribute only an
// explicit grammatical subject, keeping a reported belief separate from a witness.
function knowledge(event, cast) {
    const found = new Map();
    if (typeof event.summary !== 'string' || /[“”"«»]/u.test(event.summary)) return [];
    for (const sentence of event.summary.slice(0, 2000).split(/(?<=[.!?])\s+/u)) {
        const claim = normalized(sentence).toLowerCase();
        if (claim.includes('?')) continue;
        for (const [key, name] of cast) {
            if (!claim.startsWith(key + ' ')) continue;
            const predicate = claim.slice(key.length + 1);
            let kind;
            if (/^(?:believes|thinks|croit|pense) /u.test(predicate)) kind = 'belief';
            else if (/^(?:witnesses|witnessed|voit|a vu|assiste à) /u.test(predicate)) kind = 'witness';
            else if (/^(?:learns|learned|apprend|a appris) /u.test(predicate)) kind = 'informed';
            if (kind) found.set(JSON.stringify([key, kind]), { name, kind });
        }
    }
    return [...found.values()];
}

function asRecord(point) {
    const event = point?.metadata ?? point;
    if (!Number.isSafeInteger(event?.source_window_end) || event.source_window_end < 0) return null;
    const text = point.text ?? event.text;
    const summary = event.summary || (typeof text === 'string' && text.length <= 16000 ? eventSummaryFromText(text) : '');
    const frame = point._sortFrame ?? event._sortFrame ?? '';
    return typeof frame === 'string' ? { ...event, summary, frame } : null;
}

// Keep co-presence distinct from explicit knowledge and withhold private content.
export function graphEvidence(point) {
    const event = asRecord(point);
    if (!event) return null;
    const cast = names(event.characters);
    const observed = event.state_basis === 'observed';
    if (event.informed_characters?.length) {
        const audience = observed || event.state_basis === 'edited' ? names(event.informed_characters) : new Map();
        const people = [...audience].filter(([key]) => cast.has(key)).map(([, name]) => ({ name, kind: 'informed' }));
        return { people, summary: 'Private disclosure', private: true };
    }
    const feeling = observed && cast.size === 2 ? relation(event, cast) : null;
    const pair = feeling && { from: cast.get(feeling.from), to: cast.get(feeling.to), label: feeling.feeling };
    const people = observed ? knowledge(event, cast) : [];
    for (const name of cast.values()) {
        if (!people.some(person => person.name === name)) people.push({ name, kind: 'mentioned' });
    }
    return { people, pair, summary: normalized(event.summary) || String(event.summary ?? '').slice(0, 2000) };
}

/**
 * Local evidence for diagnostics, bounded to one selection. Supply events from the current branch.
 * Position is conversation order. A private disclosure names only the recorded audience, never the secret.
 * @param {object[]} events
 * @returns {Array<{text:string, name:string}>}
 */
export function socialReport(events) {
    if (!Array.isArray(events)) return [];
    const rows = [];
    const history = new Map();
    const records = events.slice(0, 500).map(asRecord).filter(Boolean)
        .sort((a, b) => a.source_window_end - b.source_window_end);
    for (const event of records) {
        const cast = names(event.characters);
        const label = `Msg ${event.source_window_end}`;
        const basis = BASIS.get(event.state_basis) ?? 'Unverified';
        if (event.informed_characters?.length) {
            const audience = names(event.informed_characters);
            const known = [...cast].filter(([key]) => audience.has(key)).map(([, name]) => name);
            rows.push({ text: label + ' · Private information', name: `${known.length ? 'Informed · ' + known.join(', ') : 'Audience unknown'} · ${basis}` });
            continue;
        }
        const holders = knowledge(event, cast);
        for (const holder of holders) rows.push({ text: label + ' · ' + basis, name: holder.name + ' · ' + holder.kind });
        if (!holders.length && (event.event_type === 'revelation' || ['belief', 'report'].includes(event.state_basis))) {
            rows.push({ text: label + ' · ' + basis, name: 'Knowledge holder uncertain' });
        }
        if (cast.size !== 2 || event.characters.length !== 2) continue;
        const pair = relation(event, cast);
        if (pair) {
            const { from, to, dimension, feeling } = pair;
            const key = JSON.stringify([event.frame, from, to, dimension]);
            const detail = event.state_basis === 'observed' ? changeLabel(history, key, feeling, event) : feeling;
            rows.push({ text: label + ' · ' + cast.get(from) + ' → ' + cast.get(to), name: detail + ' · ' + basis });
        } else if (INTERACTIONS.has(event.event_type)) {
            rows.push({ text: label + ' · ' + [...cast.values()].join(' & '), name: INTERACTIONS.get(event.event_type) + ' · direction unknown · ' + basis });
        }
    }
    return rows.slice(-36);
}

// A cue describes the evidence at that point in the story, never another person's present knowledge.
export function socialCue(point, history, current, disclosed = []) {
    const event = asRecord(point);
    if (!event || (event.state_basis !== 'observed' && !(event.state_basis === 'edited' && event.informed_characters?.length))) return '';
    const cast = names(event.characters);
    if (event.informed_characters?.length) {
        const informed = names(event.informed_characters);
        const known = [...cast].filter(([key]) => informed.has(key)).map(([, name]) => name);
        if (!known.length || known.length !== event.informed_characters.length) return '';
        if (event.state_basis === 'edited') {
            const edited = 'Edited audience: ' + known.join(', ') + '. Verify against the story.';
            return edited.length <= 160 ? edited : '';
        }
        const later = [...names(disclosed)].filter(([key]) => !informed.has(key)).map(([, name]) => name);
        const first = 'Informed then: ' + known.join(', ') + '.';
        const extra = later.length ? ' Informed later: ' + later.join(', ') + '.' : '';
        const cue = first + (first.length + extra.length <= 125 ? extra : '') + ' Others need separate evidence.';
        return cue.length <= 160 ? cue : '';
    }
    const holders = knowledge(event, cast);
    if (holders.length) {
        const cue = holders.map(holder => holder.name + ' · ' + holder.kind).join(', ') + ' at the time; do not assume shared knowledge.';
        return cue.length <= 160 ? cue : 'Multiple knowledge records. Check the event before assuming shared knowledge.';
    }
    if (cast.size !== 2 || event.characters.length !== 2) return '';
    const pair = relation(event, cast);
    if (!pair) return '';
    const later = history?.updateFor(event, pair, current);
    const cue = `${cast.get(pair.from)} → ${cast.get(pair.to)}: ${pair.feeling} then. Reciprocity unknown.`;
    if (later && cue.length + later.length < 160) return cue + ' ' + later;
    return cue.length <= 160 ? cue : '';
}

const emotionalKey = pair => JSON.stringify([pair.from, pair.to, pair.dimension]);

// Only store the explicit direction, feeling and source coordinates. Rechecking
// the branch at injection time makes a swipe reversible without an extra read.
export class EmotionalHistory {
    byPair = new Map();
    keyByEvent = new Map();

    forget(id) {
        const key = this.keyByEvent.get(id);
        if (!key) return;
        this.keyByEvent.delete(id);
        const rows = this.byPair.get(key);
        rows.delete(id);
        if (!rows.size) this.byPair.delete(key);
    }

    add(point, window) {
        if (!point?.event_id) return;
        const id = String(point.event_id);
        this.forget(id);
        if (point.state_basis !== 'observed' || point.informed_characters?.length || point.characters?.length !== 2) return;
        const event = asRecord(point);
        const cast = names(point.characters);
        const pair = event && cast.size === 2 && relation(event, cast);
        if (!pair) return;
        const key = emotionalKey(pair);
        if (!this.byPair.has(key)) this.byPair.set(key, new Map());
        this.keyByEvent.set(id, key);
        this.byPair.get(key).set(id, {
            position: event.source_window_end, feeling: pair.feeling, time: parseStoryTime(event.DateTime), window,
        });
    }

    updateFor(event, pair, current) {
        const rows = this.byPair.get(emotionalKey(pair));
        const source = rows?.get(String(event.event_id));
        if (!source || source.feeling !== pair.feeling || source.position !== event.source_window_end || !current(source.window)) return '';
        // A later message can revisit an earlier date. Walk the verified branch
        // in narration order, keeping the latest known story date as a watermark.
        const evidence = [...rows.values()].filter(row => current(row.window))
            .sort((a, b) => a.position - b.position || (b.time ?? -Infinity) - (a.time ?? -Infinity));
        let previous;
        let last = source;
        let tied = false;
        let latestDate = null;
        for (const other of evidence) {
            if (other.time !== null && latestDate !== null && other.time < latestDate) {
                if (other === source) return 'Possible flashback. Do not infer the present relationship from this memory.';
                continue;
            }
            if (other.time !== null) latestDate = other.time;
            if (other.position < source.position) {
                if (!previous || previous.position < other.position) previous = other;
                else if (previous.feeling !== other.feeling) previous = { position: other.position };
                continue;
            }
            if (other.position === last.position) {
                if (other.feeling !== last.feeling) tied = true;
            } else {
                last = other;
                tied = false;
            }
        }
        if (tied) return `Conflicting feelings at msg ${last.position}. Order unknown.`;
        if (last.feeling !== source.feeling) return `Later evidence at msg ${last.position}: ${last.feeling}.`;
        if (previous?.feeling && previous.feeling !== source.feeling) {
            return `Prior evidence at msg ${previous.position}: ${previous.feeling}.`;
        }
        return '';
    }
}

// One searchable row per character and kind. Never copy a secret or its thread
// title to the review. An absent character is neither a witness nor a denier.
export function characterLedger(events) {
    const ledger = new Map();
    function note(person, kind, position) {
        const key = JSON.stringify([person.toLowerCase(), kind]);
        if (!ledger.has(key)) ledger.set(key, { person, kind, positions: new Set() });
        ledger.get(key).positions.add(position);
    }
    for (const point of Array.isArray(events) ? events.slice(-100) : []) {
        const event = asRecord(point);
        if (!event || (event.state_basis !== 'observed' && !(event.state_basis === 'edited' && event.informed_characters?.length))) continue;
        const cast = names(event.characters);
        const position = event.source_window_end;
        if (event.informed_characters?.length) {
            for (const key of names(event.informed_characters).keys()) {
                if (cast.has(key)) note(cast.get(key), event.state_basis === 'edited' ? 'Edited audience' : 'Private information', position);
            }
            continue;
        }
        const holders = knowledge(event, cast);
        for (const holder of holders) if (holder.kind !== 'belief') note(holder.name, holder.kind, position);
    }
    return [...ledger.values()].sort((a, b) => a.person.localeCompare(b.person))
        .map(({ person, kind, positions }) => ({ text: person, name: kind + ' · msg ' + [...positions].join(', ') }));
}
