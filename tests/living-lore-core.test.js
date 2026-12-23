/**
 * The living lorebook's rules (src/shared/living-lore-core.js, src/features/living-lore/living-lore-core.js and
 * living-lore-prompts.js): which text of an entry a chat sends, which entries are followed, which events are new to one,
 * and which of the model's edits are taken.
 *
 * Names are made up and match no story.
 */
import { describe, expect, it } from 'vitest';
import { anchorsOf, currentTextOf, livingEntryKey, readLivingRecord, textHash } from '../src/shared/living-lore-core.js';
import { isPersonaEntry } from '../src/shared/persona-names-core.js';
import {
    LIVING_STATE, SKIP_REASON, applyEdits, checkEveryOf, entriesToCheck, eventNamer, eventPlacer, livingRow, withChecked, withLocked, withProposal,
    withProposalAccepted, withProposalRejected, withUndone, withVersion,
} from '../src/features/living-lore/living-lore-core.js';
import { editMessages, readEditsAnswer } from '../src/features/living-lore/living-lore-prompts.js';
import { distinguishRepeats, hashSourceMessage, sourceMessageHashes } from '../src/features/eventbase/eventbase-message-hash.js';
import { holdsName } from '../src/features/eventbase/story-arc-entity-core.js';

const BOOK = 'Harbor';
const ORIGINAL = 'King Aldric rules the harbor.\nHe is old and kind.';
const ENTRY = { uid: 3, comment: 'King Aldric', key: ['Aldric', 'the king'], content: ORIGINAL };
const KEY = livingEntryKey(BOOK, 3);
const messages = count => Array.from({ length: count }, (_, index) => ({ send_date: `day ${index}`, mes: 'x' }));
const event = (number, text, extra = {}) => ({ event_id: `e${number}`, text, created_at: number, timeline_sort_key: number, ...extra });
const DEAD = { text: 'King Aldric is dead.\nHe was old and kind.', anchor: 'day 5', readTo: { at: 9, key: 9 }, changes: [] };
const EMPTY = readLivingRecord(undefined);
const EVENTS = Array.from({ length: 12 }, (_, index) => event(index + 1, `Aldric did thing ${index + 1}.`));
const rowOf = (record, options = {}) => livingRow({
    bookName: BOOK, entry: ENTRY, record, anchors: anchorsOf(messages(10)), checkEvery: 10, personaNames: ['Wren'], eventsNaming: eventNamer(EVENTS, holdsName), ...options,
});

describe('the text of an entry a chat sends', () => {
    const record = withVersion(EMPTY, KEY, ORIGINAL, DEAD);
    const textIn = (chat, content = ORIGINAL) => currentTextOf(record.entries[KEY], content, anchorsOf(chat));

    it('is the original without a version, and the newest version with one', () => {
        expect(currentTextOf(undefined, ORIGINAL, anchorsOf(messages(10)))).toBe(ORIGINAL);
        expect(textIn(messages(10))).toBe(DEAD.text);
    });

    it('is the original in a branch cut before the change, even once that branch has grown past it', () => {
        expect(textIn(messages(4))).toBe(ORIGINAL);
        const grown = [...messages(4), ...Array.from({ length: 20 }, (_, index) => ({ send_date: `other ${index}` }))];
        expect(textIn(grown)).toBe(ORIGINAL);
    });

    it('is the version still, once an earlier message is deleted', () => {
        expect(textIn(messages(10).toSpliced(1, 1))).toBe(DEAD.text);
    });

    it('is the version before, once the last messages are deleted', () => {
        const twice = withVersion(record, KEY, ORIGINAL, { ...DEAD, text: 'A queen rules.', anchor: 'day 9' });
        expect(currentTextOf(twice.entries[KEY], ORIGINAL, anchorsOf(messages(10)))).toBe('A queen rules.');
        expect(currentTextOf(twice.entries[KEY], ORIGINAL, anchorsOf(messages(7)))).toBe(DEAD.text);
    });

    it('tells apart messages sent at the same date, as an imported chat has them', () => {
        const imported = count => Array.from({ length: count }, () => ({ send_date: 'day 0' }));
        const anchor = [...anchorsOf(imported(10)).keys()][8];
        const late = withVersion(EMPTY, KEY, ORIGINAL, { ...DEAD, anchor });
        expect(currentTextOf(late.entries[KEY], ORIGINAL, anchorsOf(imported(10)))).toBe(DEAD.text);
        expect(currentTextOf(late.entries[KEY], ORIGINAL, anchorsOf(imported(3)))).toBe(ORIGINAL);
    });

    it("is the user's text once they edit the entry themselves", () => {
        expect(textIn(messages(10), 'King Aldric is a tyrant.')).toBe('King Aldric is a tyrant.');
    });

    it('survives a record that is not one', () => {
        for (const broken of [null, 'x', [], { entries: [] }, { entries: { [KEY]: 'x' } }, { entries: { [KEY]: { baseHash: textHash(ORIGINAL), versions: 'x' } } }]) {
            expect(currentTextOf(readLivingRecord(broken).entries[KEY], ORIGINAL, anchorsOf(messages(3)))).toBe(ORIGINAL);
        }
    });

    it('tells two books, and two entries whose names run together, apart', () => {
        expect(livingEntryKey('A', 12)).not.toBe(livingEntryKey('A1', 2));
        expect(livingEntryKey('A', 1)).not.toBe(livingEntryKey('B', 1));
    });
});

describe('an entry about the persona', () => {
    it.each([
        ['Wren', [], true], ['wren ', [], true], ['Wren Ashdown', [], true], ['Captain Wren', [], true], ['[PC] Wren', [], true], ['The hero', ['Wren'], true],
        ['{{user}}', ['{{user}}', 'Wren'], true], ['Me', ['{{user}}'], true], ['Wren, hero of the harbor', ['Wren'], true], ['Wren of Ashdown', [], true],
        ['Description de Wren', ['Wren'], true], ["Wren's profile", ['Wren'], true], ['Wren Garden', ['garden'], false], ['Wren and Mira', ['Wren'], false],
        ["Wren's sword", ['sword', 'Wren'], false], ['Épée de Wren', ['épée'], false], ['Mira', ['Mira', 'Wren'], false], ['Wrenfield', [], false], ['', [], false],
    ])('%s keyed %j: %s', (title, keys, isPersona) => {
        expect(isPersonaEntry({ comment: title, key: keys }, ['Wren'])).toBe(isPersona);
    });

    it('is found by the first name of a persona with a full name, not by a word they share with a place', () => {
        expect(isPersonaEntry({ comment: 'Wren', key: [] }, ['Wren Ashdown'])).toBe(true);
        expect(isPersonaEntry({ comment: 'Ashdown Manor', key: ['manor'] }, ['Wren Ashdown'])).toBe(false);
    });

    it('is none without a persona name', () => {
        expect(isPersonaEntry(ENTRY, ['', undefined])).toBe(false);
    });
});

describe('where an entry stands', () => {
    it('is due once Check every new events name it, by its title or a plain key, tags included', () => {
        expect(rowOf(EMPTY)).toMatchObject({ state: LIVING_STATE.due, newEventCount: 12, title: 'King Aldric' });
        expect(rowOf(EMPTY, { checkEvery: 13 })).toMatchObject({ state: LIVING_STATE.followed, newEventCount: 12 });
        const tagged = eventNamer([event(1, 'They met.', { locations: ['Aldric'] })], holdsName);
        expect(rowOf(EMPTY, { eventsNaming: tagged })).toMatchObject({ newEventCount: 1 });
    });

    it('reads no pattern key, no key of one or two letters, and no name inside a longer word', () => {
        const entry = { uid: 1, comment: '', key: ['/ald.*/i', 'al', 'Ald'], content: 'x' };
        expect(rowOf(EMPTY, { entry })).toMatchObject({ newEventCount: 0 });
    });

    it('counts a name of two characters in a script written without spaces', () => {
        const entry = { uid: 1, comment: '王都', key: [], content: 'x' };
        expect(rowOf(EMPTY, { entry, eventsNaming: eventNamer([event(1, '王都が燃えた。')], holdsName) })).toMatchObject({ newEventCount: 1 });
    });

    it.each([['Élan', 'ÉLAN arrive.', 1], ['Ρόζα', 'Η ΡΟΖΑ ήρθε.', 1], ['Νίκοσ', 'Ο ΝΙΚΟΣ ήρθε.', 1], ['바다', '바다가 운다.', 1], ['がく', 'がくが来た。', 1], ['Élan', 'Elan arrive.', 0]])('finds %s in "%s" as EventBase does', (name, text, count) => {
        const entry = { uid: 1, comment: name, key: [], content: 'x' };
        expect(holdsName(text, name)).toBe(count === 1);
        expect(rowOf(EMPTY, { entry, eventsNaming: eventNamer([event(1, text)], holdsName) }).newEventCount).toBe(count);
    });

    it.each([
        ['the persona', { entry: { ...ENTRY, comment: 'Wren' } }, SKIP_REASON.persona],
        ['template code', { entry: { ...ENTRY, content: '<% if (x) %> a' } }, SKIP_REASON.code],
        ['a macro that runs', { entry: { ...ENTRY, content: 'Roll {{random::a::b}}' } }, SKIP_REASON.code],
        ['no text', { entry: { ...ENTRY, content: '  ' } }, SKIP_REASON.empty],
    ])('skips %s', (_, options, reason) => {
        expect(rowOf(EMPTY, options)).toMatchObject({ state: LIVING_STATE.skipped, skipReason: reason });
    });

    it('follows an entry holding {{user}} and {{char}}, which are only names', () => {
        expect(rowOf(EMPTY, { entry: { ...ENTRY, content: '{{char}} serves {{user}}.' } }).state).toBe(LIVING_STATE.due);
    });

    it('is not due while locked or while an update waits for an answer', () => {
        expect(rowOf(withLocked(EMPTY, KEY, ORIGINAL, true)).state).toBe(LIVING_STATE.locked);
        expect(rowOf(withLocked(withLocked(EMPTY, KEY, ORIGINAL, true), KEY, ORIGINAL, false)).state).toBe(LIVING_STATE.due);
        expect(rowOf(withProposal(EMPTY, KEY, ORIGINAL, DEAD)).state).toBe(LIVING_STATE.toReview);
    });

    it('has read what it was checked on, and starts over once the user edits the original', () => {
        const checked = withChecked(EMPTY, KEY, ORIGINAL, { readTo: { at: 12, key: 12 }, anchor: 'day 9' });
        expect(rowOf(checked)).toMatchObject({ state: LIVING_STATE.followed, newEventCount: 0 });
        expect(rowOf(checked, { entry: { ...ENTRY, content: 'Rewritten by hand.' } })).toMatchObject({ state: LIVING_STATE.due, newEventCount: 12 });
    });

    it('counts again, in a branch, the events read after it was cut, and drops the update that waited', () => {
        const record = withChecked(withVersion(EMPTY, KEY, ORIGINAL, DEAD), KEY, ORIGINAL, { readTo: { at: 12, key: 12 }, anchor: 'day 9' });
        expect(rowOf(record)).toMatchObject({ newEventCount: 0, isUpdated: true });
        expect(rowOf(record, { anchors: anchorsOf(messages(7)) })).toMatchObject({ newEventCount: 3, isUpdated: true });
        expect(rowOf(record, { anchors: anchorsOf(messages(2)) })).toMatchObject({ newEventCount: 12, isUpdated: false });
        const waiting = withProposal(EMPTY, KEY, ORIGINAL, DEAD);
        expect(rowOf(waiting, { anchors: anchorsOf(messages(2)) })).toMatchObject({ state: LIVING_STATE.due, proposal: null });
    });

    it('waits for Check every more events after an answer that could not be used', () => {
        const failed = withChecked(EMPTY, KEY, ORIGINAL, { retryAtCount: 22 });
        expect(rowOf(failed)).toMatchObject({ state: LIVING_STATE.followed, newEventCount: 12 });
        expect(rowOf(failed, { isAsked: true })).toMatchObject({ state: LIVING_STATE.due });
    });
});

describe('the entries a run checks', () => {
    const row = (title, state, newEventCount) => ({ title, state, newEventCount });
    it('takes those due, the most new events first, up to its limit', () => {
        const rows = [row('a', LIVING_STATE.due, 10), row('b', LIVING_STATE.followed, 90), row('c', LIVING_STATE.due, 40), row('d', LIVING_STATE.locked, 99)];
        expect(entriesToCheck(rows, 5).map(each => each.title)).toEqual(['c', 'a']);
        expect(entriesToCheck(rows, 1).map(each => each.title)).toEqual(['c']);
    });

    it('keeps Check every within its range', () => {
        expect([undefined, 'x', 1, 25, 900].map(checkEveryOf)).toEqual([10, 10, 3, 25, 50]);
    });
});

describe("the model's edits", () => {
    const LINES = ['Aldric died.', 'Queen Ysolde was crowned.'];
    const edit = (find, replace, events = [1], why = 'He died.') => ({ find, replace, events, why });
    const apply = (edits, body = ORIGINAL) => applyEdits(body, edits, { eventLines: LINES, originalLength: ORIGINAL.length });

    it('change only the passage they name, and keep why and by which events', () => {
        expect(apply([edit('King Aldric rules the harbor.', 'King Aldric is dead.')])).toEqual({
            text: 'King Aldric is dead.\nHe is old and kind.',
            changes: [{ before: 'King Aldric rules the harbor.', after: 'King Aldric is dead.', why: 'He died.', events: ['Aldric died.'] }],
        });
    });

    it('add a line at the end for a passage left empty, and remove one replaced by nothing', () => {
        expect(apply([edit('', 'Queen Ysolde rules now.', [2])]).text).toBe(`${ORIGINAL}\nQueen Ysolde rules now.`);
        expect(apply([edit('\nHe is old and kind.', '')]).text).toBe('King Aldric rules the harbor.');
    });

    it('take an event number written as text', () => {
        expect(apply([edit('old', 'dead', ['2'])]).changes[0].events).toEqual(['Queen Ysolde was crowned.']);
    });

    it('come to nothing when none is given or none changes a word', () => {
        expect(apply([])).toEqual({ text: ORIGINAL, changes: [] });
        expect(apply([edit('old and kind', 'old and kind')])).toEqual({ text: ORIGINAL, changes: [] });
    });

    it('are read whatever the line endings the entry has', () => {
        expect(apply([edit('harbor.\nHe is', 'harbor no more.\nHe was')], ORIGINAL.replace('\n', '\r\n')).text).toBe('King Aldric rules the harbor no more.\nHe was old and kind.');
    });

    it.each([
        ['a passage the entry does not hold', [edit('Queen Mab', 'x')]],
        ['a passage it holds twice', [edit('i', 'x')]],
        ['no event', [edit('old', 'dead', [])]],
        ['an event that was not shown', [edit('old', 'dead', [3])]],
        ['an event that is no number', [edit('old', 'dead', ['one'])]],
        ['an event numbered 0', [edit('old', 'dead', ['0'])]],
        ['template code', [edit('old', '<%= x %>')]],
        ['a macro that runs', [edit('old', '{{setvar::a::b}}')]],
        ['a script', [edit('old', '<script>x</script>')]],
        ['a decorator line', [edit('', '@@activate')]],
        ['a text that is not one', [{ find: 'old', replace: 4, events: [1] }]],
        ['nothing left', [edit(ORIGINAL, ' ')]],
        ['a text grown past what the entry was', [edit('', 'long '.repeat(500))]],
        ['one good edit beside a bad one', [edit('old', 'dead'), edit('Queen Mab', 'x')]],
        ['a passage only another edit wrote', [edit('old', 'a dead man'), edit('a dead man', 'x')]],
    ])('are all refused for %s', (_, edits) => {
        expect(apply(edits)).toEqual({ problem: expect.any(String) });
    });
});

describe('the answer to an update', () => {
    const waiting = withProposal(EMPTY, KEY, ORIGINAL, DEAD);
    const anchors = anchorsOf(messages(10));

    it('accepted is the text sent, and undone gives the original back without offering it again', () => {
        const accepted = withProposalAccepted(waiting, KEY, ORIGINAL, anchors);
        expect(currentTextOf(accepted.entries[KEY], ORIGINAL, anchors)).toBe(DEAD.text);
        expect(accepted.entries[KEY].proposal).toBeNull();
        const undone = withUndone(accepted, KEY, ORIGINAL, anchors);
        expect(currentTextOf(undone.entries[KEY], ORIGINAL, anchors)).toBe(ORIGINAL);
        expect(rowOf(undone)).toMatchObject({ newEventCount: 3 });
    });

    it('rejected changes nothing, and the events it was made from stay read', () => {
        const rejected = withProposalRejected(waiting, KEY);
        expect(currentTextOf(rejected.entries[KEY], ORIGINAL, anchors)).toBe(ORIGINAL);
        expect(rowOf(rejected)).toMatchObject({ newEventCount: 3, proposal: null });
    });

    it('is refused once the text it was made from is no longer the one sent', () => {
        expect(withProposalAccepted(waiting, KEY, 'Rewritten by hand.', anchors)).toBeNull();
        expect(withProposalAccepted(withVersion(waiting, KEY, ORIGINAL, { ...DEAD, text: 'Another.' }), KEY, ORIGINAL, anchors)).toBeNull();
        expect(withProposalAccepted(EMPTY, KEY, ORIGINAL, anchors)).toBeNull();
        expect(withUndone(EMPTY, KEY, ORIGINAL, anchors)).toBeNull();
    });

    it('keeps five versions to undo, and never skips one', () => {
        let record = EMPTY;
        for (let number = 1; number <= 7; number += 1) record = withVersion(record, KEY, ORIGINAL, { ...DEAD, text: `Version ${number}` });
        const texts = [];
        for (let next = record; next; next = withUndone(record, KEY, ORIGINAL, anchors)) {
            record = next;
            texts.push(currentTextOf(record.entries[KEY], ORIGINAL, anchors));
        }
        expect(texts).toEqual(['Version 7', 'Version 6', 'Version 5', 'Version 4', 'Version 3', 'Version 2']);
        expect(rowOf(record)).toMatchObject({ isUpdated: true, canUndo: false });
    });
});

describe('the prompt', () => {
    it('shows the entry and the numbered events, and asks for edits alone', () => {
        const [system, user] = editMessages({ title: 'King Aldric', body: ORIGINAL, eventLines: ['Aldric died.', 'Ysolde was crowned.'] });
        expect(system.role).toBe('system');
        expect(user.content).toContain(ORIGINAL);
        expect(user.content).toContain('1. Aldric died.\n2. Ysolde was crowned.');
        expect(user.content).toContain('{"edits": []}');
        expect(user.content).not.toContain('Earlier events');
    });

    it('sets apart the events that come before what the entry already tells, numbered on', () => {
        const [, user] = editMessages({ title: 'King Aldric', body: ORIGINAL, eventLines: ['Aldric ruled.', 'Ysolde was crowned.'], earlierCount: 1 });
        expect(user.content).toMatch(/Earlier events[^\n]*:\n1\. Aldric ruled\.\n\nNew events[^\n]*:\n2\. Ysolde was crowned\./);
        const [, onlyEarlier] = editMessages({ title: 'King Aldric', body: ORIGINAL, eventLines: ['Aldric ruled.'], earlierCount: 1 });
        expect(onlyEarlier.content).not.toContain('New events');
    });
});

describe("the model's answer", () => {
    const one = '{"find": "a", "replace": "b", "events": [1], "why": "x"}';
    const two = '{"events": [2], "find": "c", "replace": "d }] {", "why": "y"}';
    const finds = raw => readEditsAnswer(raw)?.map(each => each.find);
    it.each([
        ['bare', `{"edits": [${one}, ${two}]}`],
        ['fenced after a sentence', `Here you go:\n\`\`\`json\n{"edits": [\n${one},\n${two}\n]}\n\`\`\``],
        ['one edit a line, between sentences', `The king {died}.\n{"edits": [\n${one},\n${two}\n]}\nThat is all.`],
        ['after a draft it dropped', `First: {"edits": [${one}]}. No, rather:\n{"edits": [${one}, ${two}]}`],
        ['as a list', `[\n${one},\n${two}\n]`],
    ])('is read whole, %s', (_, raw) => {
        expect(finds(raw)).toEqual(['a', 'c']);
    });

    it('is no edit for an empty list, beside a sentence too', () => {
        for (const raw of ['{"edits": []}', 'Nothing lasting changed.\n\n{"edits": []}', '```json\n{"edits": []}\n```\nDone.', `Draft {"edits": [${one}]} but no: {"edits": []}`, '[]']) {
            expect(readEditsAnswer(raw), raw).toEqual([]);
        }
    });

    it('is read as one edit when it is one, and as nothing when cut short or no JSON', () => {
        expect(finds(one)).toEqual(['a']);
        for (const raw of [`{"edits": [${one}, {"find": "c`, 'Draft: {"edits": []}. Rather: {"edits": [{"find": "c', `[${one}, {"find": "c`, 'The king is dead.', '', null, '{"answer": 1}']) expect(readEditsAnswer(raw), String(raw)).toBeNull();
    });
});

describe('the message an event was read from', () => {
    const story = ['a', 'b', 'c', 'd', 'e'].map(mes => ({ mes }));
    const placeIn = (messages, stored) => eventPlacer(messages, message => [message.mes])(stored);
    const stored = { source_window_start: 1, source_window_end: 2, source_message_hashes: ['b', 'c'] };
    it('is found by its hash wherever it stands now', () => {
        expect(placeIn(story, stored)).toBe(2);
        expect(placeIn([{ mes: 'new' }, ...story], stored)).toBe(3);
        expect(placeIn(story.slice(1), stored)).toBe(1);
        // A line said over and over: an event keeps its place, stored with the line's plain hash or its numbered one.
        const chat = Array.from({ length: 40 }, (_, index) => ({ name: 'Wren', mes: index % 4 ? `line ${index}` : 'Continue.' }));
        const placeOf = eventPlacer([{ name: 'Wren', mes: 'added since' }, ...chat], sourceMessageHashes);
        for (const message of [chat[36], distinguishRepeats(chat)[36]]) {
            expect(placeOf({ source_window_end: 36, source_message_hashes: [hashSourceMessage(message)] })).toBe(37);
        }
    });

    it('is found by the messages beside it once it was edited, and by its number without any hash', () => {
        expect(placeIn([{ mes: 'new' }, ...story.with(2, { mes: 'edited' })], stored)).toBe(3);
        expect(placeIn(story, { source_window_end: 2 })).toBe(2);
    });

    it('is none once the chat no longer holds it', () => {
        expect(placeIn(story.slice(0, 1), stored)).toBeNull();
        expect(placeIn(story.slice(0, 2), stored)).toBeNull();
        expect(placeIn(story, { source_window_end: 9 })).toBeNull();
        expect(placeIn(story, {})).toBeNull();
    });
});
