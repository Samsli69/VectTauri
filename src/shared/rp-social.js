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
        for (const raw of values.slice(0, 20)) {
            const name = normalized(raw);
            if (name && name.length <= 64 && !/[<>{}]/u.test(name)) byName.set(name.toLowerCase(), name);
        }
    }
    return byName;
}

function relation(event, cast) {
    const [a, b] = cast.keys();
    const found = new Map();
    for (const field of [event.summary, event.result]) {
        const statement = normalized(field).toLowerCase().replace(/\.$/u, '');
        for (const [from, to] of [[a, b], [b, a]]) {
            if (!statement.startsWith(from + ' ') || !statement.endsWith(' ' + to)) continue;
            const verb = statement.slice(from.length + 1, -to.length - 1);
            for (const [dimension, feeling, verbs] of FEELINGS) {
                if (verbs.includes(verb)) found.set(JSON.stringify([from, to, feeling]), { from, to, dimension, feeling });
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
    const claim = normalized(event.summary).toLowerCase();
    if (claim.includes('?')) return null;
    for (const [key, name] of cast) {
        if (!claim.startsWith(key + ' ')) continue;
        const predicate = claim.slice(key.length + 1);
        if (/^(?:believes|thinks|croit|pense) /u.test(predicate)) return name + ' · belief';
        if (/^(?:witnesses|witnessed|voit|a vu|assiste à) /u.test(predicate)) return name + ' · witness';
        if (/^(?:learns|learned|apprend|a appris) /u.test(predicate)) return name + ' · informed';
    }
    return null;
}

function asRecord(point) {
    const event = point?.metadata ?? point;
    if (!Number.isSafeInteger(event?.source_window_end) || event.source_window_end < 0) return null;
    const text = point.text ?? event.text;
    const summary = event.summary || (typeof text === 'string' && text.length <= 16000 ? eventSummaryFromText(text) : '');
    const frame = point._sortFrame ?? event._sortFrame ?? '';
    return typeof frame === 'string' ? { ...event, summary, frame } : null;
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
        const holder = knowledge(event, cast);
        if (holder || event.event_type === 'revelation' || ['belief', 'report'].includes(event.state_basis)) {
            rows.push({ text: label + ' · ' + basis, name: holder ?? 'Knowledge holder uncertain' });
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
export function socialCue(point) {
    const event = asRecord(point);
    if (!event || event.state_basis !== 'observed') return '';
    const cast = names(event.characters);
    if (event.informed_characters?.length) {
        const informed = names(event.informed_characters);
        const known = [...cast].filter(([key]) => informed.has(key)).map(([, name]) => name);
        if (!known.length || known.length !== event.informed_characters.length) return '';
        const cue = 'Informed then: ' + known.join(', ') + '. Others need separate evidence.';
        return cue.length <= 160 ? cue : '';
    }
    const holder = knowledge(event, cast);
    if (holder) return holder + ' at the time; do not assume shared knowledge.';
    if (cast.size !== 2 || event.characters.length !== 2) return '';
    const pair = relation(event, cast);
    if (!pair) return '';
    const cue = `${cast.get(pair.from)} → ${cast.get(pair.to)}: ${pair.feeling} then. Reciprocity unknown.`;
    return cue.length <= 160 ? cue : '';
}
