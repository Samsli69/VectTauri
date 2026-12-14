import { parseStoryTime } from './story-time.js';

const kinds = new Map([
    ['change', 'Change'], ['redemption', 'Redemption'], ['temporary', 'Temporary reaction'],
    ['deception', 'Deception'], ['coercion', 'Under external control'], ['unexplained', 'Cause unknown'],
]);
const durable = kind => kind === 'change' || kind === 'redemption';
const labels = { trigger: 'Turning point', motivation: 'Motive', conviction: 'Conviction', trauma: 'Trauma', conflict: 'Inner conflict' };
const clean = value => typeof value === 'string' && !/[<>{}]/u.test(value) ? value.trim().replace(/\s+/gu, ' ') : '';

// Treat model output and imported metadata alike. Private evidence must never
// become a general character hint on unrelated memories.
export function evolutionOf(event) {
    const raw = event?.evolution;
    if (!raw || event.state_basis !== 'observed' || event.informed_characters?.length ||
        !Array.isArray(event.characters) || !kinds.has(raw.kind)) return null;
    const name = clean(raw.character);
    const after = clean(raw.after);
    if (!name || name.length > 64 || !event.characters.includes(name) || !after || after.length > 180) return null;
    const row = { character: name, kind: raw.kind, after };
    for (const key of ['before', ...Object.keys(labels)]) {
        const value = clean(raw[key]);
        if (value && value.length <= 180) row[key] = value;
    }
    if (durable(row.kind) && !row.trigger && !row.motivation) row.kind = 'unexplained';
    return row;
}

function chronology(entries) {
    const rows = entries.map(row => ({ ...row })).sort((a, b) => a.position - b.position || a.order - b.order);
    let date = null;
    let latest;
    for (const row of rows) {
        row.flashback = date !== null && row.time !== null && row.time < date;
        if (row.flashback) continue;
        if (row.time !== null) date = row.time;
        if (durable(row.kind)) latest = row;
    }
    return { rows, latest };
}

function details(row) {
    return Object.entries(labels).filter(([key]) => row[key]).map(([key, title]) => title + ': ' + row[key]);
}

export class EvolutionHistory {
    byName = new Map();
    names = new Map();

    forget(id) {
        const key = this.names.get(String(id));
        if (!key) return;
        const rows = this.byName.get(key);
        rows.delete(String(id));
        this.names.delete(String(id));
        if (!rows.size) this.byName.delete(key);
    }

    add(event, window) {
        if (!event?.event_id) return;
        const id = String(event.event_id);
        this.forget(id);
        const row = evolutionOf(event);
        const position = event.source_window_end;
        if (!row || !Number.isSafeInteger(position) || position < 0) return;
        const key = row.character.toLowerCase();
        if (!this.byName.has(key)) this.byName.set(key, new Map());
        this.names.set(id, key);
        this.byName.get(key).set(id, { ...row, id, position, order: event.window_event_order ?? 0,
            time: parseStoryTime(event.DateTime), window });
    }

    cue(event, current, seen) {
        if (event.informed_characters?.length || !Array.isArray(event.characters)) return '';
        for (const name of event.characters) {
            const key = clean(name).toLowerCase();
            const records = this.byName.get(key);
            if (!records || seen.has(key)) continue;
            const valid = [...records.values()].filter(row => current(row.window));
            const { rows, latest } = chronology(valid);
            const own = rows.find(row => row.id === String(event.event_id));
            const row = own && (!durable(own.kind) || own.flashback) ? own : latest;
            if (!row) continue;
            seen.add(key);
            const status = row.flashback ? 'Possible flashback' : durable(row.kind) ? 'Last observed change' : kinds.get(row.kind);
            const parts = [row.character + ' · ' + status + ' (msg ' + row.position + '): ' + row.after,
                durable(row.kind) && !row.flashback ? 'Earlier traits may evolve.' : 'Do not infer a lasting change.'];
            const context = details(row);
            if (row.before) context.splice(1, 0, 'Previously: ' + row.before);
            for (const detail of context) {
                if (parts.join(' ').length + detail.length < 430) parts.push(detail);
            }
            return parts.join(' ');
        }
        return '';
    }

    report() {
        const lines = [];
        for (const entries of this.byName.values()) {
            const { rows, latest } = chronology([...entries.values()]);
            for (const row of rows) {
                const state = row.flashback ? 'Possible flashback' : row === latest
                    ? kinds.get(row.kind) + ' · Last observed change' : kinds.get(row.kind);
                const transition = row.before ? row.before + ' → ' + row.after : row.after;
                lines.push({ text: row.character + ' · msg ' + row.position + ' · ' + state,
                    name: [transition, ...details(row)].join(' · ') });
            }
        }
        return lines;
    }
}
