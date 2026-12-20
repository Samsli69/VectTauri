/**
 * ============================================================================
 * LOREBASE PICK REUSE
 * ============================================================================
 * The last reply's pick, kept so that a swipe, a regenerate or a continue, whose scene ends at the same user message,
 * reuses it instead of asking again: no embedding, no search, no Jev or LoreBase model call. It is reused only when
 * everything the pick read is the same: the chat, the scene's messages, the books taking part with each ready entry,
 * its keys and its description, the Accuracy choice, the lore budget as the scene budget leaves it, the Pick limit, the
 * models, and the settings. A failed pick is never kept, so regenerating after one asks again. It is kept 5 minutes at
 * most, as EventBase's search reuse (eventbase-search-reuse.js), which bounds what a change this page did not see (a
 * vector rewritten for the same text, another device) can hide.
 * ============================================================================
 */
import { scalarSettingsOf } from '../../shared/eventbase-search-reuse.js';

/** How long a kept pick is reused, as EventBase's kept search. */
export const PICK_REUSE_TTL_MS = 5 * 60 * 1000;

/** @type {{key: string, lore: object, at: number}|null} */
let _kept = null;

/**
 * A fingerprint of a text: its length and two 32-bit hashes, FNV-1a and djb2, so two different books share one only by
 * a 64-bit chance.
 * @param {string} text
 * @returns {string}
 */
function fingerprintOf(text) {
    let fnv = 0x811c9dc5;
    let djb = 5381;
    for (let place = 0; place < text.length; place++) {
        const code = text.charCodeAt(place);
        fnv = Math.imul(fnv ^ code, 0x01000193);
        djb = (Math.imul(djb, 33) + code) | 0;
    }
    return `${text.length}:${(fnv >>> 0).toString(16)}:${(djb >>> 0).toString(16)}`;
}

/**
 * The key a pick is kept and reused under.
 * @param {object} inputs
 * @param {string|null} inputs.chatId
 * @param {Array<{name: string, text: string}>} inputs.messages - The scene's messages, which end at the user's last
 * @param {Array<{bookName: string, entries: object[], keysByUid?: object, descriptionsByUid?: object}>} inputs.books -
 *   The books taking part, each with its ready entries, as the pick reads them
 * @param {string} inputs.accuracy - The Accuracy choice as it runs (loreBaseAccuracyOf)
 * @param {number} inputs.loreBudget - The lore budget as the scene budget leaves it
 * @param {number} inputs.pickLimit
 * @param {string} inputs.models - The models the pick calls, as their labels name them
 * @param {object} inputs.settings - VectFox settings, of which the top-level values that are not objects count
 * @returns {string}
 */
export function pickReuseKey({ chatId, messages, books, accuracy, loreBudget, pickLimit, models, settings }) {
    const bookText = JSON.stringify(books.map(({ bookName, entries, keysByUid = {}, descriptionsByUid = {} }) => [bookName, entries, keysByUid, descriptionsByUid]));
    return JSON.stringify([chatId ?? null, messages, fingerprintOf(bookText), accuracy, loreBudget, pickLimit, models, scalarSettingsOf(settings)]);
}

/**
 * The kept pick, when kept under this key less than 5 minutes ago.
 * @param {string} key
 * @param {number} [now]
 * @returns {object|null}
 */
export function reusablePick(key, now = Date.now()) {
    if (!_kept || _kept.key !== key || now - _kept.at > PICK_REUSE_TTL_MS) return null;
    return _kept.lore;
}

/**
 * Keeps a pick that ran to its end, in place of the one kept before; never a failed one.
 * @param {string} key
 * @param {object} lore - The pick's lore (ReplyLore)
 * @param {number} [now]
 */
export function keepPick(key, lore, now = Date.now()) {
    if (lore?.failure) return;
    _kept = { key, lore, at: now };
}

/**
 * Forgets the kept pick.
 * @internal Resets module state between tests; a reply's key already holds everything a kept pick read.
 */
export function forgetReusablePick() {
    _kept = null;
}

/**
 * A kept pick's lore as a reply that reuses it tells it: marked as reused, with no time of its own for the search or
 * the pick, and no prompt tokens, as it called nothing.
 * @param {object} lore - The kept pick's lore (ReplyLore)
 * @returns {object}
 */
export function reusedLore(lore) {
    return {
        ...lore,
        isReused: true,
        pickSeconds: null,
        pickTokens: null,
        ...(lore.search ? { search: { ...lore.search, seconds: null } } : {}),
    };
}
