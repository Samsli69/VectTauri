/**
 * ============================================================================
 * EVENTBASE SEARCH REUSE
 * ============================================================================
 * The last reply's memory search, kept so that a swipe or a regenerate, which SillyTavern sends with the chat as it
 * was before the reply it redoes, reuses it instead of searching again: no embedding, no collection search, no
 * StoryArc router or Agent Mode planner call. It is reused only when everything the search read is the same: the
 * chat, the search text and the user's last message, the story's length, each searched collection and its change
 * counter (getStoryEventsGeneration, bumped by every insert, edit and link), and the settings. It is kept 5 minutes at
 * most, which bounds what a write this page did not make (another device, a restore) can hide, and EventBase's
 * announcements of removals and of a new collection in use or entity names empty it.
 * ============================================================================
 */

/** How long a kept search is reused, as the StoryArc events cache. */
export const SEARCH_REUSE_TTL_MS = 5 * 60 * 1000;

/** @type {{key: string, turnSearch: object, at: number}|null} */
let _kept = null;

/**
 * The settings a search reads, as a string: the top-level values that are not objects. Objects (the collections'
 * records, lorebook books, text cleaning patterns) are left out: they change as the chat goes on without changing the
 * search, and the searched collections and their counters stand for what of them it reads.
 * @param {object} settings
 * @returns {string}
 */
function scalarSettingsOf(settings) {
    const entries = Object.entries(settings ?? {})
        .filter(([, value]) => value === null || typeof value !== 'object')
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return JSON.stringify(entries);
}

/**
 * The key a search is kept and reused under.
 * @param {object} inputs
 * @param {string|null} inputs.chatUUID
 * @param {string} inputs.searchText
 * @param {string|null} inputs.keywordQuery
 * @param {number} inputs.chatLength
 * @param {string[]} inputs.collectionKeys - Registry keys of every collection searched
 * @param {(registryKey: string) => number} inputs.generationOf - A collection's change counter
 * @param {object} inputs.settings
 * @returns {string}
 */
export function searchReuseKey({ chatUUID, searchText, keywordQuery, chatLength, collectionKeys, generationOf, settings }) {
    const collections = [...collectionKeys].sort().map(key => [key, generationOf(key)]);
    return JSON.stringify([chatUUID ?? null, searchText ?? '', keywordQuery ?? null, chatLength, collections, scalarSettingsOf(settings)]);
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
 * Keeps a search that ran to its end with nothing failed, in place of the one kept before.
 * @param {string} key
 * @param {object} turnSearch
 * @param {number} [now]
 */
export function keepSearch(key, turnSearch, now = Date.now()) {
    _kept = { key, turnSearch, at: now };
}

/** Forgets the kept search. */
export function forgetReusableSearch() {
    _kept = null;
}
