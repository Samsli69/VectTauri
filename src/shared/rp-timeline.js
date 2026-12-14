import { eventSummaryFromText } from './eventbase-injection-core.js';
import { loreConflicts } from './lore-conflicts.js';
import { parseStoryTime } from './story-time.js';

const clean = value => typeof value === 'string' ? value.normalize('NFC').trim().replace(/\s+/gu, ' ') : '';
const short = (value, limit = 140) => typeof value === 'string' && value.length <= limit ? clean(value) : '';
const single = values => Array.isArray(values) && values.length === 1 ? short(values[0], 64) : '';
const properName = /^(?!She$|He$|They$|Il$|Elle$|Ils$|Elles$)\p{Lu}[\p{L}’'-]*(?: \p{Lu}[\p{L}’'-]*){0,3}$/u;
const key = label => label.toLowerCase();
const earlier = (current, prior) => current.time !== null && prior.time !== null && current.time < prior.time;
const subject = (family, label) => family + '/' + key(label);

// A lorebook can describe the initial state. Never treat its undated claims as later than play.
function canonOf(world) {
    const canon = new Map();
    const lines = world.slice(0, 200000).split(/[.\n!]/u);
    if (world.length > 200000) lines.pop();
    for (const line of lines) {
        const match = /^(\p{Lu}[\p{L}’' -]*) (owns|possède|is in|est à) (\p{Lu}[\p{L}’' -]*)$/u.exec(short(line));
        if (!match) continue;
        const [, person, verb, object] = match;
        if (!properName.test(person) || !properName.test(object)) continue;
        const item = verb === 'owns' || verb === 'possède';
        const id = item ? subject('item', object) : subject('place', person);
        const value = item ? person : object;
        canon.set(id, canon.has(id) && canon.get(id) !== value ? null : value);
    }
    return canon;
}

function changeOf(event, summary) {
    if (event.informed_characters?.length) return null;
    const person = single(event.characters);
    if (!person) return null;
    const item = single(event.items);
    const place = single(event.locations);
    switch (event.event_type) {
        case 'item_acquired':
        case 'item_lost': {
            if (!item) return null;
            const verb = event.event_type === 'item_acquired' ? 'acquired' : 'lost';
            return { id: subject('item', item), detail: `${person} ${verb} ${item}` };
        }
        case 'travel':
        case 'location_change':
            return place && { id: subject('place', person), detail: `${person} · ${place}` };
        case 'death':
            return { id: subject('status', person), detail: person + ' died', claim: person + ' is dead.' };
        case 'character_state_change': {
            const detail = short(event.result) || summary;
            return detail && { id: subject('status', person), detail, claim: detail };
        }
        default:
            return null;
    }
}

function stateLine(row, previous, canon, changed) {
    const { change, event, msg } = row;
    const prior = previous.get(change.id);
    const notes = [change.detail];
    const tied = prior?.msg === msg;
    const flashback = prior && earlier(row, prior);
    if (tied) notes.push('same window, order unknown');
    else if (flashback) notes.push(`possible flashback before msg ${prior.msg}`);
    else if (prior) notes.push(`previous record at msg ${prior.msg}`);
    else if (canon.get(change.id)) notes.push('canon · ' + canon.get(change.id));
    if (changed) notes.push('differs from canon, check for a change');
    if (event.state_basis !== 'observed') notes.push('unverified');
    else if (!flashback && !tied) previous.set(change.id, row);
    return { text: row.when, name: notes.join(' · ') };
}

function threadLabels(values) {
    const entries = new Map();
    if (Array.isArray(values)) for (const value of values.slice(0, 12)) {
        const text = short(value, 200);
        if (text) entries.set(key(text), text);
    }
    return entries;
}

function suggestion(type) {
    if (type === 'promise_or_oath') return 'Check the promise';
    if (type === 'main_quest_update' || type === 'side_quest_update') return 'Revisit the quest';
    if (type === 'discovery' || type === 'revelation') return 'Investigate the clue';
    return 'Follow up';
}

function followUps(rows) {
    const open = new Map();
    const closed = new Map();
    const results = new Map();
    const links = [];
    const byId = new Map();
    for (const row of rows) {
        const { event, msg, when, summary } = row;
        if (event.informed_characters?.length) continue;
        const labels = threadLabels(event.open_threads);
        for (const id of threadLabels(event.resolved_threads).keys()) {
            const prior = open.get(id);
            if (labels.has(id) || (prior && (msg === prior.msg || earlier(row, prior)))) continue;
            open.delete(id);
            if (!closed.has(id) || !earlier(row, closed.get(id))) closed.set(id, row);
        }
        for (const [id, label] of labels) {
            const prior = open.get(id);
            const closure = closed.get(id);
            if (closure && closure.msg < msg && earlier(row, closure)) continue;
            if (prior && earlier(row, prior)) continue;
            const action = prior?.action ?? suggestion(event.event_type);
            open.set(id, { event, msg, time: row.time, action, line: { text: action + ' · ' + when, name: label } });
        }
        // Unlabelled old oaths have no verifiable closure status.
        if (event.event_type === 'promise_or_oath' && summary && !labels.size && !event.resolved_threads?.length) {
            links.push({ event, line: { text: 'Verify promise · ' + when, name: summary } });
        }
        const cause = short(event.cause);
        const result = short(event.result);
        const source = results.get(key(cause));
        const linked = new Set();
        for (const link of Array.isArray(event.story_links) ? event.story_links : []) {
            const prior = byId.get(link?.event_id);
            if (link?.type !== 'caused_by' || !prior || linked.has(prior) || prior.msg >= msg || earlier(row, prior)) continue;
            linked.add(prior);
            links.push({ event, source: prior.event, line: {
                text: `StoryArc · msg ${prior.msg} → msg ${msg}`, name: result || summary || 'Linked consequence',
            } });
        }
        if (source && !linked.has(source) && source.msg < msg && !earlier(row, source) && (result || summary)) {
            links.push({ event, source: source.event, line: {
                text: `Possible consequence · msg ${source.msg} → msg ${msg}`, name: cause + ' → ' + (result || summary),
            } });
        }
        if (event.event_id) byId.set(event.event_id, row);
        if (result.length >= 16) results.set(key(result), row);
    }
    const pending = [...open.values()].sort((a, b) => a.msg - b.msg);
    return { pending, links };
}

function timelineRows(events) {
    const rows = [];
    for (const event of events) {
        const msg = event?.source_window_end;
        if (!Number.isSafeInteger(msg) || msg < 0 || ['belief', 'report', 'edited'].includes(event.state_basis)) continue;
        const date = short(event.DateTime, 40);
        const time = /^\d{4}-\d{2}-\d{2}(?:T|$)/u.test(date) ? parseStoryTime(date) : null;
        const label = time === null ? short(event.scene_time, 40) : date;
        const when = label ? `msg ${msg} · ${label}` : `msg ${msg}`;
        const summary = short(event.summary) || (typeof event.text === 'string' ? short(eventSummaryFromText(event.text.slice(0, 4000))) : '');
        rows.push({ msg, time, when, event, summary, change: changeOf(event, summary) });
    }
    return rows.sort((a, b) => a.msg - b.msg);
}

// Dashboard callers supply the entire verified branch.
export function branchFollowUps(events) {
    return followUps(timelineRows(events.filter(event => event.state_basis === 'observed')));
}

export function timelineReport(events, world = '') {
    const rows = timelineRows(Array.isArray(events) ? events.slice(-100) : []);
    const changes = rows.filter(row => row.change);
    const lore = typeof world === 'string' ? world : '';
    const canon = changes.length ? canonOf(lore) : new Map();
    const conflicts = new Set(loreConflicts(changes.map(row => row.change.claim), lore).map(hit => hit.rank));
    const previous = new Map();
    const timeline = changes.map((row, i) => stateLine(row, previous, canon, conflicts.has(i + 1))).slice(-16);
    const { pending, links } = followUps(rows);
    return { timeline, threads: [...pending.slice(0, 12), ...links.slice(-6)].map(record => record.line) };
}
