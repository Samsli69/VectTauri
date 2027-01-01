/**
 * The entries a reply sends beside its pick (src/features/lorebase/lorebase-extras-core.js): those pinned in the chat,
 * first, and those carried over from the last replies, last, each whole within the lore budget, the pick's own in
 * between; and the pins kept in a chat's metadata, read back as book and uid.
 */
import { describe, expect, it } from 'vitest';
import { CARRY_DROP_BELOW, SECOND_LOOK_SEATS, carriedFrom, carryRepliesOf, chatFingerprintAt, pinsOf, secondLookBooks, withSecondLook, recentSendsOf, verifiedSends, withSendsRecorded, withExtraPicks } from '../src/features/lorebase/lorebase-extras-core.js';
import { wholeEntryTokens } from '../src/features/lorebase/lorebase-reply-core.js';
import { entryPassages, estimatedTokens } from '../src/features/lorebase/lorebase-splitter.js';

const entry = (uid, comment, words) => ({ uid, comment, content: Array(words).fill('word').join(' ') });
const books = [{ bookName: 'Harbor Atlas', entries: [entry(0, 'Lighthouse', 40), entry(1, 'Orrin', 40), entry(2, 'Bells', 40), entry(3, 'Market', 40)] }];
const size = wholeEntryTokens(books[0].entries[0]);
const pick = (uid, title) => ({ bookName: 'Harbor Atlas', uid, title, yes: 0.9 });
const sent = (uid, title) => ({ bookName: 'Harbor Atlas', uid, title, hasFrame: false });
const lore = { contentCount: 4, picks: [pick(1, 'Orrin')], sentPicks: [sent(1, 'Orrin')], failure: null };

describe('a reply with entries pinned in its chat', () => {
    it('sends each pin first, then the pick\'s own, and shows the pins among the picks', () => {
        const merged = withExtraPicks(lore, { pinned: [{ bookName: 'Harbor Atlas', uid: 0 }] }, books, 10 * size);
        expect(merged.sentPicks.map(item => [item.title, item.via ?? 'pick'])).toEqual([['Lighthouse', 'pin'], ['Orrin', 'pick']]);
        expect(merged.picks.map(item => [item.title, item.via ?? 'pick'])).toEqual([['Lighthouse', 'pin'], ['Orrin', 'pick']]);
    });

    it('leaves out a pick the pins leave no room for, and never sends an entry twice', () => {
        const merged = withExtraPicks(lore, { pinned: [{ bookName: 'Harbor Atlas', uid: 0 }, { bookName: 'Harbor Atlas', uid: 1 }] }, books, size);
        expect(merged.sentPicks.map(item => item.title)).toEqual(['Lighthouse']);
        expect(merged.picks.map(item => item.title)).toEqual(['Lighthouse', 'Orrin']);
    });

    it('skips a pin whose entry takes no part in the reply', () => {
        const merged = withExtraPicks(lore, { pinned: [{ bookName: 'Other Book', uid: 0 }, { bookName: 'Harbor Atlas', uid: 9 }] }, books, 10 * size);
        expect(merged.sentPicks.map(item => item.title)).toEqual(['Orrin']);
    });

    it('sends the first pin even when it alone passes the budget, as the pick does', () => {
        const merged = withExtraPicks(lore, { pinned: [{ bookName: 'Harbor Atlas', uid: 0 }] }, books, size - 1);
        expect(merged.sentPicks.map(item => [item.title, item.via])).toEqual([['Lighthouse', 'pin']]);
    });

    it('still sends the pins when the pick failed, and nothing carried over', () => {
        const failed = { ...lore, picks: [], sentPicks: [], failure: { detail: 'it did not answer' } };
        const merged = withExtraPicks(failed, { pinned: [{ bookName: 'Harbor Atlas', uid: 0 }], carried: [{ bookName: 'Harbor Atlas', uid: 2 }] }, books, 10 * size);
        expect(merged.sentPicks.map(item => item.title)).toEqual(['Lighthouse']);
        expect(merged.failure).toEqual(failed.failure);
    });

    it("stops carrying an entry Jev was asked about this turn and rated clearly no, but keeps one it wasn't asked about or doubted", () => {
        const rated = { ...lore, jevRatings: [
            { bookName: 'Harbor Atlas', uid: 2, title: 'Bells', yes: CARRY_DROP_BELOW - 0.01 },
            { bookName: 'Harbor Atlas', uid: 3, title: 'Market', yes: 0.2 },
        ] };
        const carried = [{ bookName: 'Harbor Atlas', uid: 2 }, { bookName: 'Harbor Atlas', uid: 3 }, { bookName: 'Harbor Atlas', uid: 0 }];
        const merged = withExtraPicks(rated, { carried }, books, 10 * size);
        expect(merged.sentPicks.map(item => [item.title, item.via ?? 'pick'])).toEqual([['Orrin', 'pick'], ['Market', 'carry'], ['Lighthouse', 'carry']]);
        expect(CARRY_DROP_BELOW).toBe(0.1);
    });

    it('gives back the same lore when nothing is pinned or carried', () => {
        expect(withExtraPicks(lore, {}, books, 10 * size)).toBe(lore);
    });
});

describe('a reply with entries carried over', () => {
    it('sends them after the pick\'s own while they fit, those already in left as they are', () => {
        const carried = [{ bookName: 'Harbor Atlas', uid: 1 }, { bookName: 'Harbor Atlas', uid: 2 }, { bookName: 'Harbor Atlas', uid: 3 }];
        const merged = withExtraPicks(lore, { carried }, books, 2 * size);
        expect(merged.sentPicks.map(item => [item.title, item.via ?? 'pick'])).toEqual([['Orrin', 'pick'], ['Bells', 'carry']]);
        expect(merged.picks.map(item => [item.title, item.via ?? 'pick'])).toEqual([['Orrin', 'pick'], ['Bells', 'carry'], ['Market', 'carry']]);
    });

    it("leaves a carried entry out when the pick sent nothing and it alone passes the lore budget", () => {
        const empty = { contentCount: 4, picks: [], sentPicks: [], failure: null };
        const carried = [{ bookName: 'Harbor Atlas', uid: 2 }];
        const tooBig = withExtraPicks(empty, { carried }, books, size - 1);
        expect(tooBig.sentPicks).toEqual([]);
        expect(tooBig.picks.map(item => [item.title, item.via])).toEqual([['Bells', 'carry']]);
        expect(withExtraPicks(empty, { carried }, books, size).sentPicks.map(item => [item.title, item.via])).toEqual([['Bells', 'carry']]);
    });
});

describe('a pick sent in parts on Accurate and Fast [Jev]', () => {
    const lighthouse = {
        uid: 0, comment: 'Lighthouse',
        content: '[Cliff]\nThe lighthouse stands on the north cliff.\n[Lamp]\nIts lamp burns through every storm.\n[Keeper]\nThe keeper trims the wick at dusk.',
    };
    const framed = { uid: 3, comment: 'Framed lighthouse', content: `<Wrapper>\n${lighthouse.content}\n</Wrapper>` };
    const partsBooks = [{ bookName: 'Harbor Atlas', entries: [lighthouse, entry(1, 'Tidewardens', 60), entry(2, 'Bells', 40), framed] }];
    const [tidewardens, bells] = [partsBooks[0].entries[1], partsBooks[0].entries[2]];
    const parts = entryPassages(lighthouse).passages;
    const sentParts = { indexes: [0], count: parts.length, tokens: parts[0].tokens };
    const accurateLore = { contentCount: 4, picks: [pick(0, 'Lighthouse')], sentPicks: [{ ...sent(0, 'Lighthouse'), jevChance: 0.7, sentParts }], failure: null };
    const pin = { bookName: 'Harbor Atlas', uid: 1 };
    const titleAndVia = merged => merged.sentPicks.map(item => [item.title, item.via ?? 'pick']);

    it('charges only the parts it sends, not the whole entry, when a pin shares the Lore budget', () => {
        expect(parts).toHaveLength(3);
        expect(wholeEntryTokens(lighthouse)).toBeGreaterThan(sentParts.tokens);
        const budget = wholeEntryTokens(tidewardens) + sentParts.tokens;
        const merged = withExtraPicks(accurateLore, { pinned: [pin] }, partsBooks, budget);
        expect(titleAndVia(merged)).toEqual([['Tidewardens', 'pin'], ['Lighthouse', 'pick']]);
        expect(merged.sentPicks[1].sentParts).toEqual(sentParts);
        expect(merged.sentPicks[1].jevChance).toBe(0.7);
        expect(titleAndVia(withExtraPicks(accurateLore, { pinned: [pin] }, partsBooks, budget - 1))).toEqual([['Tidewardens', 'pin']]);
    });

    it('charges only the parts it sends when a carried entry shares the Lore budget', () => {
        const carried = [{ bookName: 'Harbor Atlas', uid: 2 }];
        const budget = sentParts.tokens + wholeEntryTokens(bells);
        expect(titleAndVia(withExtraPicks(accurateLore, { carried }, partsBooks, budget))).toEqual([['Lighthouse', 'pick'], ['Bells', 'carry']]);
        expect(titleAndVia(withExtraPicks(accurateLore, { carried }, partsBooks, budget - 1))).toEqual([['Lighthouse', 'pick']]);
    });

    it("charges the wrapper tags around an entry sent in parts, as delivery sends them", () => {
        const frame = entryPassages(framed).frame;
        const frameTokens = estimatedTokens(frame.open) + estimatedTokens(frame.close);
        const framedParts = entryPassages(framed).passages;
        const framedLore = {
            contentCount: 4, picks: [pick(3, 'Framed lighthouse')],
            sentPicks: [{ ...sent(3, 'Framed lighthouse'), sentParts: { indexes: [0], count: framedParts.length, tokens: framedParts[0].tokens } }],
            failure: null,
        };
        const budget = wholeEntryTokens(bells) + framedParts[0].tokens + frameTokens;
        const pinBells = { pinned: [{ bookName: 'Harbor Atlas', uid: 2 }], carried: [{ bookName: 'Harbor Atlas', uid: 1 }] };
        expect(titleAndVia(withExtraPicks(framedLore, pinBells, partsBooks, budget))).toEqual([['Bells', 'pin'], ['Framed lighthouse', 'pick']]);
        expect(titleAndVia(withExtraPicks(framedLore, pinBells, partsBooks, budget - 1))).toEqual([['Bells', 'pin']]);
    });
});

describe("a chat's pins as its metadata holds them", () => {
    it('reads each book and uid once, and skips what is not one', () => {
        expect(pinsOf([{ bookName: 'Harbor Atlas', uid: 0 }, { bookName: 'Harbor Atlas', uid: 0 }, { bookName: '', uid: 1 }, 'x', { bookName: 'B', uid: '2' }, null]))
            .toEqual([{ bookName: 'Harbor Atlas', uid: 0 }, { bookName: 'B', uid: 2 }]);
        expect(pinsOf(undefined)).toEqual([]);
    });
});

describe('a carried entry sent in parts on Accurate and Fast [Jev]', () => {
    const lighthouse = {
        uid: 0, comment: 'Lighthouse',
        content: '[Cliff]\nThe lighthouse stands on the north cliff.\n[Lamp]\nIts lamp burns through every storm.\n[Keeper]\nThe keeper trims the wick at dusk.',
    };
    const partBooks = [{ bookName: 'Harbor Atlas', entries: [lighthouse] }];
    const parts = entryPassages(lighthouse).passages;
    const sentParts = { indexes: [0], count: parts.length, tokens: parts[0].tokens };
    const sentEntry = { bookName: 'Harbor Atlas', uid: 0, sentParts };
    const recordWith = entry => withSendsRecorded([], 1, [entry], '', '2:abc');

    it('keeps the parts a record holds, and reads a record from before parts whole', () => {
        expect(recordWith(sentEntry)).toEqual([{ at: 1, entries: [sentEntry], fingerprint: '2:abc' }]);
        expect(carriedFrom(recentSendsOf(recordWith(sentEntry)), 3, 1)).toEqual([sentEntry]);
        expect(recordWith({ bookName: 'Harbor Atlas', uid: 0 })[0].entries).toEqual([{ bookName: 'Harbor Atlas', uid: 0 }]);
        expect(carriedFrom(recentSendsOf(recordWith(sentEntry)), 3, 1)[0].sentParts).toEqual(sentParts);
    });

    it('drops parts a record cannot hold, so its entry goes whole', () => {
        for (const bad of [
            { ...sentParts, indexes: [parts.length] }, { ...sentParts, indexes: [] }, { ...sentParts, indexes: [0, 0] },
            { ...sentParts, count: 0 }, { ...sentParts, tokens: -1 }, { ...sentParts, tokens: 'many' }, 'parts',
        ]) {
            expect(recordWith({ bookName: 'Harbor Atlas', uid: 0, sentParts: bad })[0].entries).toEqual([{ bookName: 'Harbor Atlas', uid: 0 }]);
        }
    });

    it('carries the parts through recording and carriedFrom, and charges them within the Lore budget', () => {
        const empty = { contentCount: 1, picks: [], sentPicks: [], failure: null };
        const carried = carriedFrom(recentSendsOf(recordWith(sentEntry)), 3, 1);
        expect(wholeEntryTokens(lighthouse)).toBeGreaterThan(sentParts.tokens);
        const merged = withExtraPicks(empty, { carried }, partBooks, sentParts.tokens);
        expect(merged.sentPicks).toEqual([{ bookName: 'Harbor Atlas', uid: 0, title: 'Lighthouse', hasFrame: false, via: 'carry', sentParts }]);
        expect(merged.picks).toEqual([{ bookName: 'Harbor Atlas', uid: 0, title: 'Lighthouse', via: 'carry', sentParts }]);
        expect(withExtraPicks(empty, { carried }, partBooks, sentParts.tokens - 1).sentPicks).toEqual([]);
        expect(withExtraPicks(empty, { carried }, partBooks, wholeEntryTokens(lighthouse)).sentPicks[0].sentParts).toEqual(sentParts);
    });

    it('sends the entry whole when it no longer cuts into the number of parts the record holds', () => {
        const cut = { ...lighthouse, content: '[Cliff]\nThe lighthouse stands on the north cliff.\n[Lamp]\nIts lamp burns through every storm.' };
        const cutBooks = [{ bookName: 'Harbor Atlas', entries: [cut] }];
        const carried = carriedFrom(recentSendsOf(recordWith(sentEntry)), 3, 1);
        expect(entryPassages(cut).passages).toHaveLength(2);
        const whole = wholeEntryTokens(cut);
        const merged = withExtraPicks({ contentCount: 1, picks: [], sentPicks: [], failure: null }, { carried }, cutBooks, whole);
        expect(merged.sentPicks).toEqual([{ bookName: 'Harbor Atlas', uid: 0, title: 'Lighthouse', hasFrame: false, via: 'carry' }]);
        expect(withExtraPicks({ contentCount: 1, picks: [], sentPicks: [], failure: null }, { carried }, cutBooks, whole - 1).sentPicks).toEqual([]);
    });
});

describe("what the last replies sent, as the chat's metadata keeps it", () => {
    const a = { bookName: 'Harbor Atlas', uid: 0 };
    const b = { bookName: 'Harbor Atlas', uid: 1 };
    const c = { bookName: 'Harbor Atlas', uid: 2 };

    it('keeps one record for each user message a reply answered, a swipe of it replacing it, and the 5 latest only', () => {
        let records = [];
        for (const at of [1, 3, 5, 7, 9, 11]) records = withSendsRecorded(records, at, [a]);
        expect(records.map(record => record.at)).toEqual([3, 5, 7, 9, 11]);
        records = withSendsRecorded(records, 11, [b]);
        expect(records.map(record => [record.at, record.entries])).toEqual([[3, [a]], [5, [a]], [7, [a]], [9, [a]], [11, [b]]]);
    });

    it('drops the records of replies deleted or branched away, past the reply being recorded', () => {
        const records = [{ at: 1, entries: [a] }, { at: 9, entries: [b] }, { at: 11, entries: [b] }];
        expect(withSendsRecorded(records, 3, [a]).map(record => record.at)).toEqual([1, 3]);
    });

    it("keeps what each member of a group chat sent to the same user message, a swipe replacing its own member's record only", () => {
        let records = withSendsRecorded([], 3, [c]);
        records = withSendsRecorded(records, 5, [a], 'Orrin');
        records = withSendsRecorded(records, 5, [b], 'Wren');
        expect(records).toEqual([
            { at: 3, entries: [c] },
            { at: 5, member: 'Orrin', entries: [a] },
            { at: 5, member: 'Wren', entries: [b] },
        ]);
        expect(carriedFrom(records, 7, 3)).toEqual([b, a, c]);
        expect(carriedFrom(records, 7, 2)).toEqual([b, a]);
        expect(carriedFrom(records, 7, 1)).toEqual([b]);

        records = withSendsRecorded(records, 5, [c], 'Orrin');
        expect(records).toEqual([
            { at: 3, entries: [c] },
            { at: 5, member: 'Orrin', entries: [c] },
            { at: 5, member: 'Wren', entries: [b] },
        ]);
        expect(carriedFrom(records, 7, 3)).toEqual([b, c]);
    });

    it('carries what the last replies before this user message sent, the latest first, never the reply it answers again', () => {
        const records = [{ at: 1, entries: [a] }, { at: 3, entries: [b, a] }, { at: 5, entries: [c] }];
        expect(carriedFrom(records, 5, 2)).toEqual([b, a]);
        expect(carriedFrom(records, 7, 1)).toEqual([c]);
        expect(carriedFrom(records, 7, 2)).toEqual([c, b, a]);
        expect(carriedFrom(records, 7, 0)).toEqual([]);
    });

    it('reads back only well-formed records', () => {
        expect(recentSendsOf([{ at: 2, entries: [a, 'x'] }, { at: 'x', entries: [] }, null])).toEqual([{ at: 2, entries: [a] }]);
        expect(recentSendsOf([{ at: 2, member: 'Orrin', entries: [a] }])).toEqual([{ at: 2, member: 'Orrin', entries: [a] }]);
        expect(recentSendsOf(undefined)).toEqual([]);
    });

    it('keeps a record\'s chat fingerprint when it is one, and drops what is not', () => {
        expect(recentSendsOf([{ at: 2, entries: [a], fingerprint: '3:abc' }])).toEqual([{ at: 2, entries: [a], fingerprint: '3:abc' }]);
        expect(recentSendsOf([{ at: 2, entries: [a], fingerprint: 12 }])).toEqual([{ at: 2, entries: [a] }]);
        const recorded = withSendsRecorded([], 2, [a], '', '3:abc');
        expect(recorded).toEqual([{ at: 2, entries: [a], fingerprint: '3:abc' }]);
    });

    it('fingerprints the chat up to each answered message, so an edit or a deletion up to it changes it and a later message does not', () => {
        const chat = [
            { name: 'Keeper Orrin', mes: 'The lamp is lit.', is_user: false },
            { name: 'Wren', mes: 'Who keeps it tonight?', is_user: true },
        ];
        const atOne = chatFingerprintAt(chat, 1);
        expect(atOne).toMatch(/^2:/);
        expect(chatFingerprintAt(chat, 0)).not.toBe(atOne);
        expect(chatFingerprintAt(chat, 2)).toBe('');
        const extended = [...chat, { name: "Keeper Orrin", mes: "I do.", is_user: false }];
        expect(chatFingerprintAt(extended, 1)).toBe(atOne);
        const edited = [chat[0], { ...chat[1], mes: "Who keeps the lamp?" }];
        expect(chatFingerprintAt(edited, 1)).not.toBe(atOne);
        const editedEarlier = [{ ...chat[0], mes: "The lamp is dark." }, chat[1]];
        expect(chatFingerprintAt(editedEarlier, 1)).not.toBe(atOne);
    });

    it('drops carry records whose message was edited, deleted, moved or hidden, and keeps those still matching', () => {
        const chat = [
            { name: 'Keeper Orrin', mes: 'The lamp is lit.', is_user: false },
            { name: 'Wren', mes: 'Who keeps it tonight?', is_user: true },
            { name: 'Keeper Orrin', mes: 'I do.', is_user: false },
            { name: 'Wren', mes: 'And the bells?', is_user: true },
        ];
        const recorded = withSendsRecorded(withSendsRecorded([], 1, [a], '', chatFingerprintAt(chat, 1)), 3, [b], '', chatFingerprintAt(chat, 3));
        expect(verifiedSends(recorded, chat)).toEqual(recorded);
        expect(verifiedSends(withSendsRecorded([], 1, [a]), chat)).toEqual([]);
        const edited = [chat[0], { ...chat[1], mes: 'Who keeps the lamp?' }, chat[2], chat[3]];
        expect(verifiedSends(recorded, edited).map(record => record.at)).toEqual([]);
        const hidden = [chat[0], { ...chat[1], is_system: true }, chat[2], chat[3]];
        expect(verifiedSends(recorded, hidden)).toEqual([]);
        const deleted = [chat[0], chat[2], chat[3]];
        expect(verifiedSends(recorded, deleted)).toEqual([]);
        const moved = [chat[1], chat[2], chat[3]];
        expect(verifiedSends([{ at: 0, entries: [a], fingerprint: chatFingerprintAt(moved, 0) }], moved).map(record => record.at)).toEqual([0]);
    });
});

describe('Carry over, in replies', () => {
    it('is a whole number from 0 to 5, 0 when unset or unreadable', () => {
        expect([undefined, null, 'x', -1, 0, 2, '3', 2.6, 9].map(carryRepliesOf)).toEqual([0, 0, 0, 0, 0, 2, 3, 3, 5]);
    });
});

describe('Second look, on High Accuracy', () => {
    const keyed = [{ ...books[0], keysByUid: { 0: ['lighthouse'], 1: ['Orrin'], 2: ['bells'], 3: ['market'] } }];
    const messages = [{ name: 'Wren', text: 'Old talk of the market.' }, { name: 'Keeper Orrin', text: 'The lighthouse.' }, { name: 'Wren', text: 'Ring the bells!' }];

    it("looks again at the entries the last 2 messages name by their keys that the pick didn't pick, and nothing else", () => {
        const looked = secondLookBooks(keyed, lore, messages);
        expect(looked.map(book => [book.bookName, book.entries.map(item => item.comment)])).toEqual([['Harbor Atlas', ['Lighthouse', 'Bells']]]);
        expect(looked[0].keysByUid).toBe(keyed[0].keysByUid);
    });

    it('has nothing to look at when the last messages name nothing new', () => {
        expect(secondLookBooks(keyed, lore, [{ name: 'Wren', text: 'Orrin?' }])).toEqual([]);
        expect(SECOND_LOOK_SEATS).toBe(8);
    });

    it("sends the second look's picks after the first's, within what the budget leaves, marked as such", () => {
        const second = { contentCount: 2, picks: [pick(2, 'Bells'), pick(0, 'Lighthouse')], sentPicks: [sent(2, 'Bells'), sent(0, 'Lighthouse')], failure: null, pickSeconds: 1 };
        const merged = withSecondLook({ ...lore, pickSeconds: 2 }, second, books, 2 * size);
        expect(merged.sentPicks.map(item => [item.title, item.via ?? 'pick'])).toEqual([['Orrin', 'pick'], ['Bells', 'second']]);
        expect(merged.picks.map(item => [item.title, item.via ?? 'pick'])).toEqual([['Orrin', 'pick'], ['Bells', 'second'], ['Lighthouse', 'second']]);
        expect(merged.pickSeconds).toBe(3);
    });

    it("keeps the first pick as it was when the second look fails", () => {
        expect(withSecondLook(lore, { picks: [], sentPicks: [], failure: { detail: 'no answer' } }, books, 2 * size)).toBe(lore);
    });

    it("adds the second look's prompt and cached tokens to the first pick's, either side kept where the other reported none", () => {
        const first = { ...lore, pickTokens: { prompt: 1000, cached: 800 } };
        const second = { contentCount: 2, picks: [], sentPicks: [], failure: null, pickSeconds: 1, pickTokens: { prompt: 400, cached: 100 } };
        expect(withSecondLook(first, second, books, 2 * size).pickTokens).toEqual({ prompt: 1400, cached: 900 });
        expect(withSecondLook({ ...first, pickTokens: { prompt: 1000, cached: null } }, { ...second, pickTokens: { prompt: 400, cached: null } }, books, 2 * size).pickTokens)
            .toEqual({ prompt: 1400, cached: null });
        expect(withSecondLook({ ...first, pickTokens: { prompt: 1000, cached: 500 } }, { ...second, pickTokens: null }, books, 2 * size).pickTokens)
            .toEqual({ prompt: 1000, cached: 500 });
        expect(withSecondLook({ ...lore, pickTokens: null }, second, books, 2 * size).pickTokens).toEqual({ prompt: 400, cached: 100 });
    });

    it("leaves the second look's pick out when the first pick sent nothing and it alone passes the lore budget", () => {
        const empty = { contentCount: 4, picks: [], sentPicks: [], failure: null };
        const second = { contentCount: 2, picks: [pick(2, 'Bells')], sentPicks: [sent(2, 'Bells')], failure: null, pickSeconds: 1 };
        expect(withSecondLook(empty, second, books, size - 1).sentPicks).toEqual([]);
        expect(withSecondLook(empty, second, books, size).sentPicks.map(item => [item.title, item.via])).toEqual([['Bells', 'second']]);
    });

    it("sends nothing of the second look's pick it passed over as big as SillyTavern's World Info budget, and lists it as oversized", () => {
        const oversized = [{ bookName: 'Harbor Atlas', uid: 2, title: 'Bells' }];
        const second = { contentCount: 2, picks: [pick(2, 'Bells')], sentPicks: [], oversizedPicks: oversized, failure: null, pickSeconds: 1 };
        const merged = withSecondLook(lore, second, books, 10 * size);
        expect(merged.sentPicks.map(item => item.title)).toEqual(['Orrin']);
        expect(merged.picks.map(item => [item.title, item.via ?? 'pick'])).toEqual([['Orrin', 'pick'], ['Bells', 'second']]);
        expect(merged.oversizedPicks).toEqual(oversized);
        const empty = { contentCount: 4, picks: [], sentPicks: [], failure: null };
        const alone = withSecondLook(empty, second, books, 10 * size);
        expect(alone.sentPicks).toEqual([]);
        expect(alone.oversizedPicks).toEqual(oversized);
    });

    it("sends nothing of a second-look pick its own budget left out, though the combined budget has room", () => {
        const empty = { contentCount: 4, picks: [], sentPicks: [], failure: null };
        const second = {
            contentCount: 2, picks: [pick(2, 'Bells'), pick(0, 'Lighthouse')], sentPicks: [sent(2, 'Bells')], oversizedPicks: [], failure: null, pickSeconds: 1,
        };
        const merged = withSecondLook(empty, second, books, 10 * size);
        expect(merged.sentPicks.map(item => [item.title, item.via])).toEqual([['Bells', 'second']]);
        expect(merged.picks.map(item => [item.title, item.via])).toEqual([['Bells', 'second'], ['Lighthouse', 'second']]);
    });

    it("still sends a second-look pick its entry sends past SillyTavern's budget with Ignore budget", () => {
        const second = { contentCount: 2, picks: [pick(2, 'Bells')], sentPicks: [sent(2, 'Bells')], oversizedPicks: [], failure: null, pickSeconds: 1 };
        const empty = { contentCount: 4, picks: [], sentPicks: [], failure: null };
        expect(withSecondLook(empty, second, books, size).sentPicks.map(item => [item.title, item.via])).toEqual([['Bells', 'second']]);
    });
});
