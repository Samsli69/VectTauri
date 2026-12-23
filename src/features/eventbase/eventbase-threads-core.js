/**
 * A thread is the story's own named commitment, debt, secret or question.
 * Never infer closure from a shared cast, a topic, elapsed time or missing text.
 * Canonically equivalent accents match, different words or accents do not.
 */
export function threadKey(text) {
    return typeof text === 'string' ? text.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase() : '';
}

function labels(values) {
    const byKey = new Map();
    for (const text of Array.isArray(values) ? values : []) {
        const key = threadKey(text);
        if (key && !byKey.has(key)) byKey.set(key, text.trim().replace(/\s+/gu, ' '));
    }
    return byKey;
}

/**
 * In-memory projection of one collection's persistent events. The subject index
 * feeds it the same listing, journal and deletion notifications as cast changes.
 * Keep every source, including past resolutions, so deleting a swipe's ending
 * restores the earlier status without writing a separate copy of the story.
 */
/** An edit replaces the basis the event had, so an edited record may have been a rumour. */
const UNSURE_BASES = new Set(['belief', 'report', 'edited']);

export class ThreadIndex {
    byKey = new Map();
    byEvent = new Map();

    forget(id) {
        for (const key of this.byEvent.get(id) ?? []) {
            const sources = this.byKey.get(key);
            sources.delete(id);
            if (!sources.size) this.byKey.delete(key);
        }
        this.byEvent.delete(id);
    }

    add(event, window) {
        if (!event?.event_id) return;
        const id = String(event.event_id);
        this.forget(id);
        const position = event.source_window_end;
        if (!Number.isSafeInteger(position) || position < 0) return;
        if (!event.open_threads?.length && !event.resolved_threads?.length) return;
        const opened = labels(event.open_threads);
        const resolved = labels(event.resolved_threads);
        const keys = new Set([...opened.keys(), ...resolved.keys()]);
        // With several subjects we cannot tell which was disclosed.
        const informed = keys.size === 1 && Array.isArray(event.informed_characters)
            ? event.informed_characters.filter(name => typeof name === 'string' && name.trim()) : [];
        if (keys.size) this.byEvent.set(id, keys);
        for (const key of keys) {
            if (!this.byKey.has(key)) this.byKey.set(key, new Map());
            this.byKey.get(key).set(id, { window, position, closed: resolved.has(key) && !opened.has(key), informed,
                isSure: !UNSURE_BASES.has(event.state_basis) && Array.isArray(event.characters)
                    && informed.every(name => event.characters.includes(name)),
                text: opened.get(key) ?? resolved.get(key) });
        }
    }

    // Stop at the first explicit later closure. Reusing the label after that
    // starts a new episode. Events within one window are unordered.
    closure(key, from, current) {
        let until = Infinity;
        for (const { position, closed, window } of this.byKey.get(key)?.values() ?? []) {
            if (closed && position > from && position < until && current(window)) until = position;
        }
        return until;
    }

    /**
     * The threads opened on the current branch with no recorded closure after their opening, in their own words.
     * @param {(window: object) => boolean} current
     * @returns {string[]}
     */
    openLabels(current = () => true) {
        const open = [];
        for (const [key, sources] of this.byKey) {
            for (const { position, closed, window, text } of sources.values()) {
                if (!closed && current(window) && this.closure(key, position, current) === Infinity) {
                    open.push(text);
                    break;
                }
            }
        }
        return open;
    }

    /**
     * Who later events of a thread tell its secret, through its first closure.
     * @param {string} text - The thread's label
     * @param {number} from - The position it is known from
     * @param {(window: object) => boolean} current
     * @returns {Array<{name: string, position: number, isSure: boolean}>} Each name once, case ignored, by the first event
     *   telling it, a sure one before any other: told in the scene, not in a belief, a report or an edited record; in the order told
     */
    disclosures(text, from, current = () => true) {
        if (!Number.isSafeInteger(from) || from < 0) return [];
        const key = threadKey(text);
        const until = this.closure(key, from, current);
        const told = new Map();
        for (const { position, informed, window, isSure } of this.byKey.get(key)?.values() ?? []) {
            if (position <= from || position > until || !current(window)) continue;
            for (const name of informed) {
                const known = told.get(threadKey(name));
                if (!known || (isSure && !known.isSure) || (isSure === known.isSure && position < known.position)) told.set(threadKey(name), { name, position, isSure });
            }
        }
        return [...told.values()].sort((a, b) => a.position - b.position);
    }

    annotate(event, current = () => true) {
        const from = event.source_window_end;
        const id = String(event.event_id);
        if (!this.byEvent.has(id) || !current(event)) return event;
        const opened = labels(event.open_threads);
        const statuses = [];
        const pending = [];
        for (const [key, text] of opened) {
            const source = this.byKey.get(key)?.get(id);
            if (!source || source.position !== from || source.closed) return event;
            const until = this.closure(key, from, current);
            if (until === Infinity) {
                pending.push(text);
                statuses.push(`Pending at msg ${from}, no recorded closure: ${text}`);
            } else {
                statuses.push(`Resolved at msg ${until}: ${text}`);
            }
        }
        for (const [key, text] of labels(event.resolved_threads)) {
            const source = this.byKey.get(key)?.get(id);
            if (source?.closed && source.position === from) statuses.push(`Resolved at msg ${from}: ${text}`);
        }
        return statuses.length ? { ...event, open_threads: pending, thread_status: statuses } : event;
    }
}
