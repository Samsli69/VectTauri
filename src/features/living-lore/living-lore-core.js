/**
 * The living lorebook's rules: which entries of the chat's lorebooks follow the story, which stored events are new to
 * each, which of the model's edits are taken, and what each answer of the user's does to the record
 * (src/shared/living-lore-core.js). Every record function gives a new record and leaves the one it reads as it was.
 * Pure: no SillyTavern, and no other feature.
 */
import { bareTitle } from '../../shared/entry-title-core.js';
import { currentTextOf, currentVersionOf, emptyLivingEntry, livingEntryKey, textHash } from '../../shared/living-lore-core.js';
import { isPersonaEntry } from '../../shared/persona-names-core.js';

/** @typedef {import('../../shared/living-lore-core.js').LivingEntry} LivingEntry */
/** @typedef {import('../../shared/living-lore-core.js').LoreVersion} LoreVersion */

/** How many new events name an entry before it is checked. */
export const CHECK_EVERY_EVENTS = Object.freeze({ default: 10, min: 3, max: 50 });

/** Where an entry stands. */
export const LIVING_STATE = Object.freeze({
    skipped: 'skipped', locked: 'locked', toReview: 'to_review', due: 'due', followed: 'followed',
});
/** Why an entry is not followed. */
export const SKIP_REASON = Object.freeze({ persona: 'persona', code: 'code', empty: 'empty' });

// Five to undo, and the one before them, which the last Undo gives back.
const VERSIONS_KEPT = 6;
const READS_KEPT = 20;
const SHORTEST_NAME = 3;
// A name in a script written without spaces says as much in two characters as a Latin one in more.
const DENSE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const SHORTEST_DENSE_NAME = 2;
const PATTERN_KEY = /^\/.+\/[a-z]*$/s;
// Code a template or a macro engine runs: never edited, and never written. {{user}} and {{char}} are only names.
const CODE = /<%|<script|\{\{(?!\s*(?:user|char)\s*\}\})/i;
const DECORATOR_LINE = /^@@/m;
// How long an entry may grow: twice its author's text, or this much more for a short one.
const GROWTH_FACTOR = 2;
const GROWTH_CHARACTERS = 1500;
const LONGEST_REASON = 300;
const NAME_LISTS = ['characters', 'locations', 'items', 'concepts', 'factions'];

export const checkEveryOf = (value) => {
    const number = Number.parseInt(value, 10);
    return Number.isFinite(number) ? Math.min(CHECK_EVERY_EVENTS.max, Math.max(CHECK_EVERY_EVENTS.min, number)) : CHECK_EVERY_EVENTS.default;
};

/** The longest text an entry's update may leave, from the length its author gave it. */
export const longestTextOf = originalLength => Math.max(originalLength * GROWTH_FACTOR, originalLength + GROWTH_CHARACTERS);

// ---------------------------------------------------------------------------- Events

/** An event's place among those stored: when its extraction ran, then its place in the story. */
export function positionOf(event) {
    const at = typeof event.created_at === 'number' ? event.created_at : Number(/^eb_(\d+)_/.exec(String(event.event_id ?? ''))?.[1] ?? 0);
    return { at, key: Number(event.timeline_sort_key ?? event.source_window_end ?? 0) || 0 };
}

const comparePositions = (a, b) => a.at - b.at || a.key - b.key;

/** A message's hash without the number EventBase puts above its 32 bits when the text repeats: older events lack it. */
const plainHash = hash => (Number(hash) > 0xffffffff ? String(Number(hash) % 0x100000000) : String(hash));

/**
 * Finds the message a stored event was read from last: by its hash, wherever it stands now, the nearest to its number when
 * several read the same; once it was edited, by the others of the event's window; and by the number stored, for an event
 * none of whose messages is found by hash.
 * @param {object[]} messages - In story order
 * @param {(message: object) => string[]} hashesOf - EventBase's hashes of a message
 * @returns {(event: object) => number|null} Its place in the story; null when the chat does not hold it
 */
export function eventPlacer(messages, hashesOf) {
    const placesByHash = new Map();
    messages.forEach((message, place) => {
        for (const hash of new Set(hashesOf(message).map(plainHash))) placesByHash.set(hash, [...placesByHash.get(hash) ?? [], place]);
    });
    return ({ source_window_end: end, source_message_hashes: hashes }) => {
        if (!Number.isInteger(end)) return null;
        const last = Array.isArray(hashes) ? hashes.length - 1 : -1;
        for (let back = 0; back <= last; back += 1) {
            const places = placesByHash.get(plainHash(hashes[last - back])) ?? [];
            const nearest = places.toSorted((a, b) => Math.abs(a + back - end) - Math.abs(b + back - end))[0];
            if (nearest !== undefined) return nearest + back < messages.length ? nearest + back : null;
        }
        return end < messages.length ? end : null;
    };
}

/** The names an entry goes by in the story: its title, bare of tags, and its plain keys, too short ones left out. */
function namesOf(entry) {
    const names = [bareTitle(entry.comment ?? ''), ...(Array.isArray(entry.key) ? entry.key : []).map(key => String(key).trim())];
    return [...new Set(names)].filter(name => !PATTERN_KEY.test(name)
        && [...name].length >= (DENSE_SCRIPT.test(name) ? SHORTEST_DENSE_NAME : SHORTEST_NAME));
}

/** A text's letters without case or accents: any name holdsName finds in a text, its letters are in the text's. */
const lettersOf = text => text.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();

/**
 * Finds the stored events that name an entry, in their text or their tags, in the order they were stored.
 * @param {object[]} events
 * @param {(text: string, name: string) => boolean} holdsName - EventBase's reading of a name in a text
 * @returns {(names: string[]) => object[]}
 */
export function eventNamer(events, holdsName) {
    const readable = events
        .map(event => ({ event, position: positionOf(event), text: [event.text, ...NAME_LISTS.flatMap(list => event[list] ?? [])].filter(Boolean).join('\n') }))
        .map(each => ({ ...each, letters: lettersOf(each.text) }))
        .sort((a, b) => comparePositions(a.position, b.position));
    return (names) => {
        // Letters first: a long story has thousands of events and a lorebook hundreds of names, and few of them meet.
        const wanted = names.map(name => ({ name, letters: lettersOf(name) }));
        return readable
            .filter(({ text, letters }) => wanted.some(each => letters.includes(each.letters) && holdsName(text, each.name)))
            .map(({ event }) => event);
    };
}

// ---------------------------------------------------------------------------- An entry's row

/**
 * What was read for the text this chat sends. A version of a message the chat does not hold took its changes with it, so
 * what was read from it on is read again.
 */
function readsHere(entry, current, anchors) {
    const lost = entry.versions[(current ? entry.versions.indexOf(current) : -1) + 1]?.readTo;
    const reads = entry.reads.filter(read => anchors.has(read.anchor) && (!lost || comparePositions(read.readTo, lost) < 0));
    return current ? [...reads, current] : reads;
}

function skipReasonOf(entry, personaNames) {
    if (!String(entry.content ?? '').trim()) return SKIP_REASON.empty;
    if (isPersonaEntry(entry, personaNames)) return SKIP_REASON.persona;
    return CODE.test(entry.content) || CODE.test(String(entry.comment ?? '')) ? SKIP_REASON.code : null;
}

function stateOf({ skipReason, entry, proposal, newEventCount, checkEvery, isAsked }) {
    if (skipReason) return LIVING_STATE.skipped;
    if (entry.isLocked) return LIVING_STATE.locked;
    if (proposal) return LIVING_STATE.toReview;
    return newEventCount >= (isAsked ? 1 : Math.max(checkEvery, entry.retryAtCount)) ? LIVING_STATE.due : LIVING_STATE.followed;
}

/**
 * @typedef {object} LivingRow
 * @property {string} bookName
 * @property {number|string} uid
 * @property {string} key - In the record
 * @property {string} title
 * @property {string} state - A LIVING_STATE
 * @property {string|null} skipReason - A SKIP_REASON
 * @property {string} original - Its text in its lorebook
 * @property {string} text - Its text in this chat
 * @property {object[]} newEvents - Those naming it since it was last read, in the order they were stored
 * @property {number} newEventCount
 * @property {number} reach - The place in the story of the last message its text was read against; -1 before any
 * @property {boolean} isUpdated
 * @property {boolean} canUndo - Not for the oldest version kept once one before it was dropped
 * @property {LoreVersion|null} version - The version this chat sends
 * @property {LoreVersion|null} proposal - The update waiting for the user's answer
 * @property {number} shown - What an answer of the user's is about: another number once its text or its update changed
 */

const canUndo = (entry, version) => Boolean(version) && !(entry.isTrimmed && version === entry.versions[0]);

/**
 * Where one entry stands in this chat.
 * @param {object} read
 * @param {string} read.bookName
 * @param {{uid: number|string, comment?: string, key?: string[], content?: string}} read.entry - As its lorebook has it
 * @param {{entries: Record<string, LivingEntry>}} read.record
 * @param {Map<string, number>} read.anchors - anchorsOf the chat's messages
 * @param {number} read.checkEvery
 * @param {boolean} [read.isAsked] - The user asked for the check, so one new event is enough
 * @param {string[]} read.personaNames
 * @param {(names: string[]) => object[]} read.eventsNaming - From eventNamer
 * @returns {LivingRow}
 */
export function livingRow({ bookName, entry, record, anchors, checkEvery, isAsked = false, personaNames, eventsNaming }) {
    const key = livingEntryKey(bookName, entry.uid);
    const original = String(entry.content ?? '');
    const living = livingEntryFor(record, key, original);
    const version = currentVersionOf(living, original, anchors);
    const text = version?.text ?? original;
    const skipReason = skipReasonOf(entry, personaNames);
    const reads = readsHere(living, version, anchors);
    const readTo = reads.map(read => read.readTo).sort(comparePositions).at(-1);
    const names = namesOf(entry);
    const newEvents = skipReason ? [] : eventsNaming(names).filter(event => !readTo || comparePositions(positionOf(event), readTo) > 0);
    const proposal = living.proposal && anchors.has(living.proposal.anchor) && isMadeFrom(living.proposal, text) ? living.proposal : null;
    return {
        bookName, uid: entry.uid, key, title: String(entry.comment ?? '').trim() || names[0] || `#${entry.uid}`,
        state: stateOf({ skipReason, entry: living, proposal, newEventCount: newEvents.length, checkEvery, isAsked }),
        skipReason, original, text, newEvents, newEventCount: newEvents.length,
        reach: Math.max(-1, ...reads.map(read => anchors.get(read.anchor))),
        isUpdated: Boolean(version), canUndo: canUndo(living, version), version, proposal, shown: textHash(JSON.stringify([text, proposal?.text ?? null])),
    };
}

/**
 * The entries a run checks: those due, the most new events first.
 * @param {LivingRow[]} rows
 * @param {number} limit
 * @returns {LivingRow[]}
 */
export function entriesToCheck(rows, limit) {
    return rows.filter(row => row.state === LIVING_STATE.due).sort((a, b) => b.newEventCount - a.newEventCount).slice(0, limit);
}

// ---------------------------------------------------------------------------- The model's edits

/** The lines an edit's event numbers name, or null when it names none, or one that was not shown. */
function citedLines(numbers, eventLines) {
    if (!Array.isArray(numbers) || !numbers.length) return null;
    const lines = numbers.map(number => (/^\d+$/.test(String(number)) ? eventLines[Number(number) - 1] : undefined));
    return lines.every(line => line !== undefined) ? [...new Set(lines)] : null;
}

/** Where a passage stands in a text, when it stands there once. */
function onlyPlaceOf(text, passage) {
    const start = text.indexOf(passage);
    return start >= 0 && text.indexOf(passage, start + 1) < 0 ? start : -1;
}

/**
 * An entry's text with the model's edits, or why none is taken. One edit that cannot be trusted refuses them all, as
 * the others may rest on it: a passage the entry does not hold exactly once, no event behind it, code, or an entry grown
 * past longestTextOf.
 * @param {string} body - The entry's text, less its decorator lines
 * @param {unknown[]} edits - {find, replace, events, why}; an empty find adds a line at the end
 * @param {{eventLines: string[], originalLength: number}} shown - What the model was shown; events count from 1
 * @returns {{text: string, changes: import('../../shared/living-lore-core.js').LoreChange[]}|{problem: string}}
 */
export function applyEdits(body, edits, { eventLines, originalLength }) {
    const text = body.replace(/\r\n/g, '\n');
    const placed = [];
    for (const edit of edits) {
        if (typeof edit?.find !== 'string' || typeof edit.replace !== 'string') return { problem: 'an edit was not a passage and its replacement' };
        const find = edit.find.replace(/\r\n/g, '\n');
        const replace = edit.replace.replace(/\r\n/g, '\n');
        if (find === replace) continue;
        const events = citedLines(edit.events, eventLines);
        if (!events) return { problem: 'an edit named no event it was shown' };
        if (CODE.test(replace) || DECORATOR_LINE.test(replace)) return { problem: 'an edit held code' };
        const start = find ? onlyPlaceOf(text, find) : text.length;
        if (start < 0) return { problem: 'an edit named a passage the entry does not hold exactly once' };
        placed.push({ start, end: start + find.length, replace, change: { before: find.trim(), after: replace.trim(), why: String(edit.why ?? '').trim().slice(0, LONGEST_REASON), events } });
    }
    if (!placed.length) return { text: body, changes: [] };
    const inOrder = [...placed].sort((a, b) => a.start - b.start);
    if (inOrder.some((edit, index) => index && edit.start < inOrder[index - 1].end)) return { problem: 'two edits changed the same passage' };
    let result = '';
    let from = 0;
    for (const { start, end, replace } of inOrder) {
        const isAddedLine = start === text.length && end === start;
        result += text.slice(from, start);
        result += isAddedLine && result && !result.endsWith('\n') ? `\n${replace.trim()}` : replace;
        from = end;
    }
    result = (result + text.slice(from)).trimEnd();
    if (!result.trim()) return { problem: 'the edits left nothing of the entry' };
    if (CODE.test(result) || DECORATOR_LINE.test(result) && !DECORATOR_LINE.test(text)) return { problem: 'an edit held code' };
    if (result.length > longestTextOf(originalLength)) return { problem: 'the edits made the entry too long' };
    return { text: result, changes: placed.map(({ change }) => change) };
}

// ---------------------------------------------------------------------------- The record

const isMadeFrom = (version, text) => version.basedOn === undefined || version.basedOn === textHash(text);

/** An entry's record for its author's text now: started over, its lock kept, when they edited it since. */
function livingEntryFor(record, key, original) {
    const entry = record.entries[key] ?? emptyLivingEntry();
    const baseHash = textHash(original);
    return entry.baseHash === null || entry.baseHash === baseHash ? { ...entry, baseHash } : { ...emptyLivingEntry(), baseHash, isLocked: entry.isLocked };
}

const withEntry = (record, key, entry) => ({ ...record, entries: { ...record.entries, [key]: entry } });
const withRead = (reads, { readTo, anchor }) => [...reads, { readTo, anchor }].slice(-READS_KEPT);

/** Lock or unlock an entry: locked, it is neither checked nor updated, and this chat keeps sending the text it has. */
export const withLocked = (record, key, original, isLocked) => withEntry(record, key, { ...livingEntryFor(record, key, original), isLocked });

/** An update that waits for the user's answer. */
export const withProposal = (record, key, original, proposal) => withEntry(record, key, { ...livingEntryFor(record, key, original), proposal, retryAtCount: 0 });

/**
 * A new version of an entry, sent from now on. Past the versions kept, the oldest goes with what was read before the
 * one after it, so a branch cut that far back reads the story again rather than missing what the lost version said.
 */
export function withVersion(record, key, original, version) {
    const entry = livingEntryFor(record, key, original);
    const versions = [...entry.versions, version].slice(-VERSIONS_KEPT);
    const isAnyDropped = versions.length <= entry.versions.length;
    const reads = isAnyDropped ? entry.reads.filter(read => comparePositions(read.readTo, versions[0].readTo) >= 0) : entry.reads;
    return withEntry(record, key, { ...entry, versions, reads, isTrimmed: entry.isTrimmed || isAnyDropped, proposal: null, retryAtCount: 0 });
}

/**
 * An entry checked with nothing to change, read up to `readTo`; or, with `retryAtCount`, an answer that could not be
 * used: it is due again once that many new events name it.
 */
export function withChecked(record, key, original, { readTo = null, anchor = '', retryAtCount = 0 }) {
    const entry = livingEntryFor(record, key, original);
    return withEntry(record, key, { ...entry, reads: readTo ? withRead(entry.reads, { readTo, anchor }) : entry.reads, retryAtCount });
}

/**
 * The waiting update taken as the entry's text; null when there is none, or the text it was made from is not the one
 * this chat sends any more.
 */
export function withProposalAccepted(record, key, original, anchors) {
    const stored = record.entries[key];
    if (!stored?.proposal || stored.baseHash !== textHash(original)) return null;
    if (!anchors.has(stored.proposal.anchor) || !isMadeFrom(stored.proposal, currentTextOf(stored, original, anchors))) return null;
    return withVersion(record, key, original, stored.proposal);
}

/** The waiting update turned down: the events it was made from stay read, so it is not offered again. */
export function withProposalRejected(record, key) {
    const entry = record.entries[key];
    if (!entry?.proposal) return record;
    return withEntry(record, key, { ...entry, proposal: null, reads: withRead(entry.reads, entry.proposal) });
}

/** The version this chat sends taken back, for the one before it; its events stay read. null when it cannot be. */
export function withUndone(record, key, original, anchors) {
    const entry = record.entries[key];
    const version = currentVersionOf(entry, original, anchors);
    if (!canUndo(entry, version)) return null;
    return withEntry(record, key, { ...entry, versions: entry.versions.filter(each => each !== version), reads: withRead(entry.reads, version), proposal: null });
}
