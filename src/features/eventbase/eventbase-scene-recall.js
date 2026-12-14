/**
 * Optional last-seat preference. Only use candidates the search already admitted.
 * A label must match the player's own message, not the narrator's last reply.
 */
import { branchCheck } from './eventbase-message-hash.js';
import { withThreadStatus } from './eventbase-subject-index.js';
import { threadKey } from './eventbase-threads-core.js';

export function narrativeDate(query) {
    const dates = new Set(query.match(/(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/g));
    if (dates.size !== 1) return null;
    const [day] = dates;
    const date = new Date(day);
    return Number.isFinite(date.getTime()) && date.toISOString().startsWith(day) ? day : null;
}

export function words(text) {
    return threadKey(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

// An actor's name alone is too common. Require a second matching word and a
// subject supported by the event's extracted keywords or items. A complete
// distinctive label also works for stories without whitespace segmentation.
export function mentionsThread(event, label, query, terms) {
    const key = threadKey(label);
    const parts = words(label);
    const cast = new Set((Array.isArray(event.characters) ? event.characters : []).flatMap(words));
    if (key.length >= 5 && query.includes(key) && parts.some(word => !cast.has(word))
        && (parts.every(word => terms.has(word)) || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Hangul}]/u.test(key))) return true;
    const matches = new Set(parts.filter(word => terms.has(word)));
    if (matches.size < 2) return false;
    return [event.items, event.keywords].some(list => Array.isArray(list) && list.some(item =>
        words(item?.text ?? item).some(word => word.length >= 4 && !cast.has(word) && matches.has(word))));
}

/**
 * A unique, explicit story date takes precedence. Without one, prefer a relevant
 * pending thread. Keep the highest ranked matching hit and the strongest hit
 * overall. Never expand top K, override a private audience or fetch another event.
 */
export function sceneRecall({ candidates, selected, query, settings, ownCollectionKey, collectionId, sourceChat }) {
    if (!ownCollectionKey || !Array.isArray(sourceChat) || !query || selected.length < 2) return null;
    const text = threadKey(query);
    const date = settings.eventbase_date_recall === true ? narrativeDate(text) : null;
    if (!date && settings.eventbase_thread_recall !== true) return null;
    const terms = new Set(words(text));
    const current = branchCheck(sourceChat);
    for (const event of candidates) {
        if (event._sortFrame !== ownCollectionKey || !event.event_id || event.informed_characters?.length) continue;
        if (date) {
            if (typeof event.DateTime !== 'string') continue;
            const source = event.source_datetime;
            const local = typeof source === 'string' && Date.parse(source) === Date.parse(event.DateTime);
            if ((local ? source : event.DateTime).slice(0, 10) !== date) continue;
        } else {
            if (!event.open_threads?.length) continue;
            const [marked] = withThreadStatus([event], collectionId, ownCollectionKey, current);
            if (marked === event || !marked.open_threads.some(label => mentionsThread(event, label, text, terms))) continue;
        }
        if (!current(event)) continue;
        return { event, reason: date ? 'date' : 'thread' };
    }
    return null;
}
