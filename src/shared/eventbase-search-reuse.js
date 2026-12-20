/**
 * ============================================================================
 * EVENTBASE SEARCH REUSE
 * ============================================================================
 * The last reply's memory search, kept so that a swipe or a regenerate, which SillyTavern sends with the chat as it
 * was before the reply it redoes, reuses it instead of searching again: no embedding, no collection search, no
 * StoryArc router or Agent Mode planner call. It is reused only when everything the search read is the same: the
 * chat's messages, the search text and the user's last message, each searched collection in its role, and the
 * settings. Any write to a collection (every insert, edit, link, removal, purge and import empties the StoryArc events
 * cache, which forgets it), a pin or an unpin, and EventBase's announcements of removals, of a new collection in use
 * and of entity names merged or split forget it; a search that was running then is not kept either. It is kept 5
 * minutes at most, which bounds what a write this page did not make (another device, a restore) can hide.
 * ============================================================================
 */

/** How long a kept search is reused, as the StoryArc events cache. */
export const SEARCH_REUSE_TTL_MS = 5 * 60 * 1000;

/** @type {{key: string, turnSearch: object, at: number}|null} */
let _kept = null;
/** Bumped by each forget, so a search running across one is not kept. */
let _epoch = 0;

/**
 * The settings a search reads, as a string: the top-level values that are not objects. Objects (the collections'
 * records, lorebook books, text cleaning patterns) are left out: they change as the chat goes on without changing the
 * search, and the searched collections and their counters stand for what of them it reads.
 * @param {object} settings
 * @returns {string}
 */
export function scalarSettingsOf(settings) {
    const entries = Object.entries(settings ?? {})
        .filter(([, value]) => value === null || typeof value !== 'object')
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return JSON.stringify(entries);
}

/**
 * A short fingerprint of the chat's messages (FNV-1a over each message's speaker and text): Agent Mode's planner and
 * StoryArc's router read more of the chat than the search text holds.
 * @param {Array<{is_user?: boolean, is_system?: boolean, name?: string, mes?: string}>} chat
 * @returns {string}
 */
function chatFingerprintOf(chat) {
    let hash = 0x811c9dc5;
    let count = 0;
    const mix = text => {
        for (let place = 0; place < text.length; place++) {
            hash ^= text.charCodeAt(place);
            hash = Math.imul(hash, 0x01000193);
        }
    };
    for (const message of chat ?? []) {
        if (message?.is_system) continue;
        count++;
        mix(`\u0001${message.is_user ? 'u' : 'a'}\u0002${message.name ?? ''}\u0002${message.mes ?? ''}`);
    }
    return `${count}:${(hash >>> 0).toString(16)}`;
}

/**
 * The key a search is kept and reused under.
 * @param {object} inputs
 * @param {string|null} inputs.chatUUID
 * @param {object[]} inputs.chat - The chat the reply step received: on a swipe, without the reply it redoes
 * @param {string} inputs.searchText
 * @param {string|null} inputs.keywordQuery
 * @param {Array<[string, string]>} inputs.collections - Each collection searched: its role (own, other, archive),
 *   searched differently, and its registry key
 * @param {object} inputs.settings
 * @returns {string}
 */
export function searchReuseKey({ chatUUID, chat, searchText, keywordQuery, collections, settings }) {
    const searched = collections.map(([role, key]) => `${role}:${key}`).sort();
    return JSON.stringify([chatUUID ?? null, chatFingerprintOf(chat), searchText ?? '', keywordQuery ?? null, searched, scalarSettingsOf(settings)]);
}

/**
 * Where forgets stand, to read before a search and hand to keepSearch after it.
 * @returns {number}
 */
export function reuseEpoch() {
    return _epoch;
}

/**
 * The kept search, when kept under this key less than 5 minutes ago.
 * @param {string} key
 * @param {number} [now]
 * @returns {object|null}
 */
export function reusableSearch(key, now = Date.now()) {
    if (!_kept || _kept.key !== key || now - _kept.at > SEARCH_REUSE_TTL_MS) return null;
    return _kept.turnSearch;
}

/**
 * Keeps a search that ran to its end with nothing failed, in place of the one kept before; not when something was
 * forgotten while it ran, as it may have read what changed.
 * @param {string} key
 * @param {object} turnSearch
 * @param {number} epochAtStart - reuseEpoch() before the search
 * @param {number} [now]
 */
export function keepSearch(key, turnSearch, epochAtStart, now = Date.now()) {
    if (epochAtStart !== _epoch) return;
    _kept = { key, turnSearch, at: now };
}

/** Forgets the kept search, and any search running now. */
export function forgetReusableSearch() {
    _kept = null;
    _epoch++;
}
