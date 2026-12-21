/**
 * The entries a reply sends beside its pick, the pure rules: those pinned in the open chat, which always go first, and
 * those carried over from the last replies, which go after the pick's own. Each goes whole, within the lore budget, the
 * first always, and one that would pass the budget left out while those after it may still fit. A pin goes even when
 * the pick failed; what is carried over needs a pick that ran. An entry goes once, as the first of them that holds it.
 * The pins and the carried entries join the picks too, marked by `via`, so the LoreBase tester shows them. Pure: no
 * SillyTavern, no network.
 */
import { scanKey } from './lorebase-delivery-core.js';
import { pickedEntryOf, sentPickOf, wholeEntryTokens, withinLoreBudget } from './lorebase-reply-core.js';
import { entryTitle } from './lorebase-splitter.js';

/**
 * A chat's pins as its metadata holds them: each book and uid once, in their order; what is not one is skipped.
 * @param {unknown} raw
 * @returns {Array<{bookName: string, uid: number}>}
 */
export function pinsOf(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const pins = [];
    for (const item of raw) {
        const uid = Number(item?.uid);
        if (typeof item?.bookName !== 'string' || !item.bookName || !Number.isInteger(uid)) continue;
        const key = scanKey(item.bookName, uid);
        if (seen.has(key)) continue;
        seen.add(key);
        pins.push({ bookName: item.bookName, uid });
    }
    return pins;
}

// The entries of a list that take part in the reply, each as a pick marked by where it came from.
function extraPicksOf(list, books, via) {
    return list
        .filter(({ bookName, uid }) => books.find(book => book.bookName === bookName)?.entries.some(entry => entry.uid === uid))
        .map(({ bookName, uid }) => ({ bookName, uid, title: entryTitle(pickedEntryOf(books, { bookName, uid })), via }));
}

/**
 * A reply's lore with its pinned and carried-over entries.
 * @param {import('./lorebase-reply-core.js').ReplyLore} lore - The pick's lore
 * @param {{pinned?: Array<{bookName: string, uid: number}>, carried?: Array<{bookName: string, uid: number}>}} extras
 * @param {Array<{bookName: string, entries: object[]}>} books - The books taking part, as the pick read them
 * @param {number} loreBudget - In tokens
 * @returns {import('./lorebase-reply-core.js').ReplyLore} The same lore when there is nothing to add
 */
export function withExtraPicks(lore, { pinned = [], carried = [] }, books, loreBudget) {
    const pins = extraPicksOf(pinned, books, 'pin');
    const carriedOver = lore.failure ? [] : extraPicksOf(carried, books, 'carry');
    if (!pins.length && !carriedOver.length) return lore;
    const once = items => {
        const seen = new Set();
        return items.filter(item => {
            const key = scanKey(item.bookName, item.uid);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    };
    const candidates = once([...pins, ...lore.sentPicks, ...carriedOver]);
    const kept = withinLoreBudget(candidates, item => wholeEntryTokens(pickedEntryOf(books, item)), loreBudget);
    const sentPicks = kept.map(item => (item.via ? { ...sentPickOf(item, books), via: item.via } : item));
    return { ...lore, picks: once([...pins, ...lore.picks, ...carriedOver]), sentPicks };
}
