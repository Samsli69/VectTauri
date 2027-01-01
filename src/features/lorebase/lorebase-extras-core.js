/**
 * The entries a reply sends beside its pick, the pure rules: those pinned in the open chat, which always go first, and
 * those carried over from the last replies, which go after the pick's own. Each goes within the lore budget, a whole
 * entry or, on Accurate and Fast [Jev], the parts it sends: a chat's first pin and the pick's best go in even when each
 * alone passes the budget, while a carried-over entry goes only while the budget has room; one that would pass the
 * budget is left out while those after it may still fit. A pin
 * goes even when the pick failed; what is carried over needs a pick that ran. An entry goes once, as the first of them
 * that holds it. The pins and the carried entries join the picks too, marked by `via`, so the LoreBase tester shows
 * them. Pure: no SillyTavern, no network.
 */
import { scanKey } from './lorebase-delivery-core.js';
import { entriesNamedInScene } from './lorebase-jev-core.js';
import { textOfSentParts } from './lorebase-jev-parts-core.js';
import { tableOfContents } from './lorebase-pick-core.js';
import { pickedEntryOf, sentPickOf, wholeEntryTokens, withinLoreBudget } from './lorebase-reply-core.js';
import { entryPassages, entryTitle, estimatedTokens } from './lorebase-splitter.js';

// The well-formed entries of a list, each book and uid once, in their order, each as build(item, uid) shapes it.
function uniqueEntriesOf(raw, build) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const entries = [];
    for (const item of raw) {
        const uid = Number(item?.uid);
        if (typeof item?.bookName !== 'string' || !item.bookName || !Number.isInteger(uid)) continue;
        const key = scanKey(item.bookName, uid);
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push(build(item, uid));
    }
    return entries;
}

/**
 * A chat's pins as its metadata holds them: each book and uid once, in their order; what is not one is skipped.
 * @param {unknown} raw
 * @returns {Array<{bookName: string, uid: number}>}
 */
export function pinsOf(raw) {
    return uniqueEntriesOf(raw, (item, uid) => ({ bookName: item.bookName, uid }));
}

/**
 * The parts an entry was sent in, as a carry record keeps them, when that record is one: whole numbers from 0, each
 * once, below the entry's part count, and the tokens of those parts. null otherwise, so a record from before parts, or
 * one that cannot be read, sends the entry whole.
 * @param {unknown} raw
 * @returns {{indexes: number[], count: number, tokens: number}|null}
 */
function sentPartsOf(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const { indexes, count, tokens } = raw;
    if (!Number.isInteger(count) || count < 1) return null;
    if (!Number.isFinite(tokens) || tokens < 0) return null;
    if (!Array.isArray(indexes) || !indexes.length) return null;
    if (!indexes.every(index => Number.isInteger(index) && index >= 0 && index < count)) return null;
    if (new Set(indexes).size !== indexes.length) return null;
    return { indexes: [...indexes].sort((a, b) => a - b), count, tokens };
}

/**
 * The entries of a list as a carry record holds them: each book and uid once, in their order, with the parts it was
 * sent in when it was sent in parts; what is not one is skipped. A record written before parts keeps its entry whole.
 * @param {unknown} raw
 * @returns {Array<{bookName: string, uid: number, sentParts?: {indexes: number[], count: number, tokens: number}}>}
 */
function sentEntriesOf(raw) {
    return uniqueEntriesOf(raw, (item, uid) => {
        const sentParts = sentPartsOf(item?.sentParts);
        return { bookName: item.bookName, uid, ...(sentParts ? { sentParts } : {}) };
    });
}

// The entries of a list that take part in the reply, each as a pick marked by where it came from.
function extraPicksOf(list, books, via) {
    return list
        .filter(({ bookName, uid }) => books.find(book => book.bookName === bookName)?.entries.some(entry => entry.uid === uid))
        .map(({ bookName, uid, sentParts }) => {
            const entry = pickedEntryOf(books, { bookName, uid });
            const parts = sentPartsOf(sentParts);
            return {
                bookName, uid, title: entryTitle(entry), via,
                ...(parts && textOfSentParts(entry, parts) ? { sentParts: parts } : {}),
            };
        });
}

/**
 * What a sent pick charges the Lore budget: a pick sent whole its entry (wholeEntryTokens), a pick sent in parts the
 * parts it sends, with the wrapper tags around its entry when it has them, as delivery sends them (textOfSentParts).
 * @param {{bookName: string, uid: number, sentParts?: {indexes: number[], count: number, tokens: number}}} pick
 * @param {Array<{bookName: string, entries: object[]}>} books - The books taking part, as the pick read them
 * @returns {number}
 */
export function sentPickTokens(pick, books) {
    const entry = pickedEntryOf(books, pick);
    if (!pick.sentParts) return wholeEntryTokens(entry);
    const { frame } = entryPassages(entry);
    return pick.sentParts.tokens + (frame ? estimatedTokens(frame.open) + estimatedTokens(frame.close) : 0);
}

/**
 * Below this chance of yes, Jev asked about a carried entry this turn and said it is clearly not in the scene, so its
 * carry stops there: the scene has moved on. Under the 0.25 a pick needs, so a doubt still carries it.
 */
export const CARRY_DROP_BELOW = 0.1;

// The carried entries Jev did not rule out this turn (CARRY_DROP_BELOW); on High Accuracy, which rates none, all.
function stillCarried(carried, lore) {
    const ruledOut = new Set((lore.jevRatings ?? []).filter(rating => rating.yes < CARRY_DROP_BELOW).map(rating => scanKey(rating.bookName, rating.uid)));
    return carried.filter(({ bookName, uid }) => !ruledOut.has(scanKey(bookName, uid)));
}

/**
 * A reply's lore with its pinned and carried-over entries.
 * @param {import('./lorebase-reply-core.js').ReplyLore} lore - The pick's lore
 * @param {{pinned?: Array<{bookName: string, uid: number}>, carried?: Array<{bookName: string, uid: number,
 *   sentParts?: {indexes: number[], count: number, tokens: number}}>}} extras
 * @param {Array<{bookName: string, entries: object[]}>} books - The books taking part, as the pick read them
 * @param {number} loreBudget - In tokens
 * @returns {import('./lorebase-reply-core.js').ReplyLore} The same lore when there is nothing to add
 */
export function withExtraPicks(lore, { pinned = [], carried = [] }, books, loreBudget) {
    const pins = extraPicksOf(pinned, books, 'pin');
    const carriedOver = lore.failure ? [] : extraPicksOf(stillCarried(carried, lore), books, 'carry');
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
    // A pin or the pick's best goes even when it alone passes the budget; carried entries only while the budget has room.
    const keepFirst = Boolean(pins.length || lore.sentPicks.length);
    const kept = withinLoreBudget(candidates, item => sentPickTokens(item, books), loreBudget, { keepFirst });
    const sentPicks = kept.map(item => (item.via
        ? { ...sentPickOf(item, books), via: item.via, ...(item.sentParts ? { sentParts: item.sentParts } : {}) }
        : item));
    return { ...lore, picks: once([...pins, ...lore.picks, ...carriedOver]), sentPicks };
}

/** The most replies a record of what LoreBase sent is kept for, and so the most an entry is carried over. */
export const CARRY_REPLIES_MAX = 5;

/**
 * What the last replies sent, as the chat's metadata keeps it: one record per user message a reply answered, by its
 * index in the chat, with the entries the pick sent (and the parts of one sent in parts), and in a group chat the member
 * whose reply it was; what is not
 * one is skipped. A record keeps a fingerprint of the chat up to that message (chatFingerprintAt), so an edit or a
 * deletion before or at it is found when the records are read (verifiedSends).
 * @param {unknown} raw
 * @returns {Array<{at: number, member?: string, entries: Array<{bookName: string, uid: number,
 *   sentParts?: {indexes: number[], count: number, tokens: number}}>, fingerprint?: string}>}
 */
export function recentSendsOf(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
        .filter(record => Number.isInteger(record?.at) && Array.isArray(record.entries))
        .map(record => ({
            at: record.at,
            ...(typeof record.member === 'string' && record.member ? { member: record.member } : {}),
            entries: sentEntriesOf(record.entries),
            ...(typeof record.fingerprint === 'string' && record.fingerprint ? { fingerprint: record.fingerprint } : {}),
        }));
}

/** The seed of the chat fingerprint: FNV-1a, as EventBase's search reuse fingerprints chats. */
const CHAT_HASH_SEED = 0x811c9dc5;

/** The next value of the chat fingerprint after one message: its role, its hidden mark, its speaker and its text. */
function mixChatMessage(hash, message) {
    const parts = `${message?.is_user ? 'u' : 'a'}\u0002${message?.is_system ? 's' : ''}\u0002${message?.name ?? ''}\u0002${message?.mes ?? ''}`;
    let next = hash;
    for (let place = 0; place < parts.length; place++) next = Math.imul(next ^ parts.charCodeAt(place), 0x01000193);
    return next;
}

/**
 * A fingerprint of the chat up to and including the message at `at`, its messages' roles, speakers and texts chained
 * in order: an edit or a deletion anywhere up to `at` changes it, and a message added after it changes nothing.
 * @param {Array<{is_user?: boolean, is_system?: boolean, name?: string, mes?: string}>} chat - The open chat
 * @param {number} at - The index in the chat of the user message a reply answers
 * @returns {string} '' when the chat has no message at that index
 */
export function chatFingerprintAt(chat, at) {
    if (!Array.isArray(chat) || !Number.isInteger(at) || at < 0 || at >= chat.length) return '';
    let hash = CHAT_HASH_SEED;
    for (let index = 0; index <= at; index++) hash = mixChatMessage(hash, chat[index]);
    return `${at + 1}:${(hash >>> 0).toString(16)}`;
}

/**
 * The carry records that still match the chat: each keyed by a user message still at its index and not hidden, with the
 * chat up to it unchanged since the record was made (chatFingerprintAt). A record without a fingerprint, or one whose
 * message was edited, deleted or moved, is dropped. The records keep their order.
 * @param {Array<{at: number, fingerprint?: string}>} records - From recentSendsOf
 * @param {Array<{is_user?: boolean, is_system?: boolean, name?: string, mes?: string}>} chat - The open chat
 * @returns {Array<object>} The records still matching the chat
 */
export function verifiedSends(records, chat) {
    const fingerprints = new Map();
    return records.filter(record => {
        const message = chat?.[record.at];
        if (!message?.is_user || message.is_system) return false;
        if (!fingerprints.has(record.at)) fingerprints.set(record.at, chatFingerprintAt(chat, record.at));
        return typeof record.fingerprint === 'string' && record.fingerprint === fingerprints.get(record.at);
    });
}

/**
 * The records with what a reply to the user message at `at` sent, in place of what an earlier reply to it sent, as a
 * swipe or a regenerate answers that same message. In a group chat each member's reply to the same message is its own
 * record (`member`), so the other members' sends stay: a swipe replaces that member's record alone. A record with no
 * member is an older one, replaced by the next reply to that message. The latest CARRY_REPLIES_MAX kept, in reply
 * order. A record past `at` is of a reply since deleted, or left out by a branch, so it goes too.
 * @param {Array<{at: number, member?: string, entries: object[]}>} records - From recentSendsOf
 * @param {number} at - The index in the chat of the user message the reply answers
 * @param {Array<{bookName: string, uid: number, sentParts?: {indexes: number[], count: number,
 *   tokens: number}}>} entries - What the pick sent
 * @param {string} [member] - In a group chat, the member whose reply this is
 * @param {string} [fingerprint] - The chat's fingerprint up to this user message (chatFingerprintAt)
 * @returns {Array<{at: number, member?: string, entries: Array<{bookName: string, uid: number,
 *   sentParts?: {indexes: number[], count: number, tokens: number}}>, fingerprint?: string}>}
 */
export function withSendsRecorded(records, at, entries, member = '', fingerprint = '') {
    const recorded = { at, ...(member ? { member } : {}), entries: sentEntriesOf(entries), ...(fingerprint ? { fingerprint } : {}) };
    const memberOf = record => (typeof record.member === 'string' ? record.member : '');
    const isReplyReplaced = record => record.at === at && (memberOf(record) === member || !memberOf(record));
    const kept = [];
    let isReplaced = false;
    for (const record of records) {
        if (record.at > at) continue;
        if (record.at === at && isReplyReplaced(record)) {
            if (!isReplaced) kept.push(recorded);
            isReplaced = true;
            continue;
        }
        kept.push(record);
    }
    if (!isReplaced) kept.push(recorded);
    return kept.sort((a, b) => a.at - b.at).slice(-CARRY_REPLIES_MAX);
}

/**
 * The entries a reply to the user message at `at` carries over: those the picks of the last `replies` replies before it
 * sent, the latest first, each once. The replies of a group chat to one user message count one by one, the last
 * member's first.
 * @param {Array<{at: number, member?: string, entries: object[]}>} records - From recentSendsOf
 * @param {number} at
 * @param {number} replies - 0 carries nothing
 * @returns {Array<{bookName: string, uid: number, sentParts?: {indexes: number[], count: number, tokens: number}}>}
 */
export function carriedFrom(records, at, replies) {
    const before = records
        .map((record, order) => ({ record, order }))
        .filter(({ record }) => record.at < at)
        .sort((left, right) => right.record.at - left.record.at || right.order - left.order)
        .slice(0, Math.max(0, replies))
        .flatMap(({ record }) => record.entries);
    return sentEntriesOf(before);
}

/**
 * The Carry over setting: how many replies an entry the pick sent keeps going in after it, 0 to CARRY_REPLIES_MAX.
 * @param {unknown} value
 * @returns {number}
 */
export function carryRepliesOf(value) {
    const replies = Math.round(Number(value));
    return Number.isFinite(replies) ? Math.min(CARRY_REPLIES_MAX, Math.max(0, replies)) : 0;
}

/** On Second look, the most entries the last messages name that the second look reads. */
export const SECOND_LOOK_SEATS = 8;
/** On Second look, the most entries the second look picks. */
export const SECOND_LOOK_PICKS = 3;
// The messages a second look reads names in: the last 2, the user's and the one before it, as the search reads them.
const SECOND_LOOK_MESSAGES = 2;

/**
 * The books a second look reads (Second look, High Accuracy): each with only the entries the last 2 messages name by
 * one of their keys, as a whole word (entriesNamedInScene), that the first pick did not pick; at most SECOND_LOOK_SEATS
 * in all. A crowded scene names more than a Pick limit holds, and these are what the first pick may have dropped.
 * @param {Array<{bookName: string, entries: object[], keysByUid?: object, descriptionsByUid?: object}>} books
 * @param {{picks: Array<{bookName: string, uid: number}>}} lore - The first pick's
 * @param {Array<{name: string, text: string}>} messages - The scene's messages
 * @returns {Array<object>} The books with entries left to look at, none when there are none
 */
export function secondLookBooks(books, lore, messages) {
    const contents = tableOfContents(books);
    const picked = new Set(lore.picks.map(pick => scanKey(pick.bookName, pick.uid)));
    const pickedNumbers = new Set(contents.filter(item => picked.has(scanKey(item.bookName, item.uid))).map(item => item.number));
    const text = messages.slice(-SECOND_LOOK_MESSAGES).map(({ name, text: said }) => `${name}: ${said}`).join('\n');
    const named = new Set(entriesNamedInScene(contents, text, pickedNumbers, SECOND_LOOK_SEATS).map(item => scanKey(item.bookName, item.uid)));
    return books
        .map(book => ({ ...book, entries: book.entries.filter(entry => named.has(scanKey(book.bookName, entry.uid))) }))
        .filter(book => book.entries.length);
}

/**
 * The first pick's lore with the second look's picks after its own, marked `via: 'second'`, each whole within what the
 * lore budget leaves: the first pick always, and the second look's only while the budget has room, even when the first
 * pick sent nothing. The second look's own budget is respected: only its sentPicks go in, never a pick it passed over as
 * big as SillyTavern's whole World Info budget (oversizedPicks, unless SillyTavern's Ignore budget is on), and those join
 * the lore's oversizedPicks. The first pick as it was when the second look failed.
 * The second look's call counts too: its seconds add to the pick's, and its prompt and cached tokens add to the pick's
 * counts, each side kept where the other reported none.
 * @param {import('./lorebase-reply-core.js').ReplyLore} lore - The first pick's
 * @param {import('./lorebase-reply-core.js').ReplyLore} second - The second look's, over secondLookBooks
 * @param {Array<{bookName: string, entries: object[]}>} books - The books taking part, whole
 * @param {number} loreBudget
 * @returns {import('./lorebase-reply-core.js').ReplyLore}
 */
export function withSecondLook(lore, second, books, loreBudget) {
    if (second.failure) return lore;
    const looked = second.picks.map(pick => ({ ...pick, via: 'second' }));
    const known = new Set(lore.picks.map(pick => scanKey(pick.bookName, pick.uid)));
    const added = looked.filter(pick => !known.has(scanKey(pick.bookName, pick.uid)));
    const oversized = second.oversizedPicks ?? [];
    const oversizedKeys = new Set(oversized.map(pick => scanKey(pick.bookName, pick.uid)));
    const sentKeys = second.sentPicks ? new Set(second.sentPicks.map(pick => scanKey(pick.bookName, pick.uid))) : null;
    const sendable = added.filter(pick => {
        const key = scanKey(pick.bookName, pick.uid);
        return sentKeys ? sentKeys.has(key) : !oversizedKeys.has(key);
    });
    const kept = withinLoreBudget([...lore.sentPicks, ...sendable], item => sentPickTokens(item, books), loreBudget, { keepFirst: lore.sentPicks.length > 0 });
    const knownOversized = new Set((lore.oversizedPicks ?? []).map(pick => scanKey(pick.bookName, pick.uid)));
    const addedOversized = oversized
        .filter(pick => !known.has(scanKey(pick.bookName, pick.uid)) && !knownOversized.has(scanKey(pick.bookName, pick.uid)))
        .map(({ bookName, uid, title }) => ({ bookName, uid, title }));
    const pickTokens = combinedPickTokens(lore.pickTokens, second.pickTokens);
    return {
        ...lore,
        picks: [...lore.picks, ...added],
        sentPicks: kept.map(item => (item.via ? { ...sentPickOf(item, books), via: item.via } : item)),
        oversizedPicks: [...(lore.oversizedPicks ?? []), ...addedOversized],
        ...(pickTokens ? { pickTokens } : {}),
        pickSeconds: (lore.pickSeconds ?? 0) + (second.pickSeconds ?? 0),
    };
}

/** A pick's token count for one side (prompt or cached): both reported, or the one that was; null when neither was. */
function addedTokenCount(first, second) {
    const left = Number.isFinite(first) ? first : null;
    const right = Number.isFinite(second) ? second : null;
    if (left === null && right === null) return null;
    return (left ?? 0) + (right ?? 0);
}

/** The first pick's prompt and cached tokens plus the second look's, or the first's or second's alone when only one reported them. */
function combinedPickTokens(first, second) {
    const firstTokens = first ?? null;
    const secondTokens = second ?? null;
    if (!firstTokens) return secondTokens;
    if (!secondTokens) return firstTokens;
    return {
        prompt: addedTokenCount(firstTokens.prompt, secondTokens.prompt),
        cached: addedTokenCount(firstTokens.cached, secondTokens.cached),
    };
}
