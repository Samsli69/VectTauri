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
// What a character only thinks or is told: it proves nothing of what is so, so it is neither counted nor shown.
const HEARSAY = new Set(['belief', 'report']);
// One of these makes its entries due at once.
const DECISIVE_TYPES = new Set(['death', 'betrayal', 'faction_change']);
/** Whether an event is one an entry is written for, whatever else is asked. */
export const isDecisive = event => DECISIVE_TYPES.has(event.event_type);
const NAME_LISTS = ['characters', 'locations', 'items', 'concepts', 'factions'];

export const checkEveryOf = (value) => {
    const number = Number.parseInt(value, 10);
    return Number.isFinite(number) ? Math.min(CHECK_EVERY_EVENTS.max, Math.max(CHECK_EVERY_EVENTS.min, number)) : CHECK_EVERY_EVENTS.default;
};

/** The longest text an entry's update may leave, from the length its author gave it. */
export const longestTextOf = originalLength => Math.max(originalLength * GROWTH_FACTOR, originalLength + GROWTH_CHARACTERS);

// ---------------------------------------------------------------------------- Events

/** When the user last corrected an event's text; 0 for one never corrected. */
const editedAtOf = event => Number(event.edited_at) || 0;

/**
 * An event's place among those stored: when its extraction ran, or when the user corrected it since, as it then says
 * something new; then its place in the story.
 */
export function positionOf(event) {
    const at = typeof event.created_at === 'number' ? event.created_at : Number(/^eb_(\d+)_/.exec(String(event.event_id ?? ''))?.[1] ?? 0);
    return { at: Math.max(at, editedAtOf(event)), key: Number(event.timeline_sort_key ?? event.source_window_end ?? 0) || 0 };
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

/**
 * The names StoryArc's Entity tab merged with one of these, a list for each entity.
 * @param {string[]} names
 * @param {Record<string, string[]>} [merges] - Each kept name with the others of its entity
 * @returns {string[][]}
 */
function mergedGroupsOf(names, merges) {
    const held = new Set(names.map(name => String(name).toLowerCase()));
    return Object.entries(merges ?? {}).map(([kept, others]) => [kept, ...others]).filter(group => group.some(name => held.has(name.toLowerCase())));
}

/** Names with every other name merged with one of them, as mergedGroupsOf reads `merges`. */
export const withMergedNames = (names, merges) => [...new Set([...names, ...mergedGroupsOf(names, merges).flat()])];

/** What a secret's line ends with for the model: who knows it. */
export const audienceNote = ({ informed_characters: people }) => (Array.isArray(people) && people.length ? ` [known only to ${people.join(', ')}]` : '');

/** A text's letters without case or accents: any name holdsName finds in a text, its letters are in the text's. */
const lettersOf = text => text.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();

/**
 * Finds the stored events that name an entry, in their text or their tags, in the order they were stored, hearsay left out.
 * @param {object[]} events
 * @param {(text: string, name: string) => boolean} holdsName - EventBase's reading of a name in a text
 * @returns {(names: string[]) => object[]}
 */
export function eventNamer(events, holdsName) {
    const readable = events
        .filter(event => !HEARSAY.has(event.state_basis))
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

function skipReasonOf(entry, personaNames, followPersona = false) {
    if (!String(entry.content ?? '').trim()) return SKIP_REASON.empty;
    if (!followPersona && isPersonaEntry(entry, personaNames)) return SKIP_REASON.persona;
    return CODE.test(entry.content) || CODE.test(String(entry.comment ?? '')) ? SKIP_REASON.code : null;
}

/**
 * Whether an entry waits for no count: an update of its lost what proved it, or a decisive event is new to it, one that
 * came after the last answer that could not be used.
 */
function isPressing(entry, newEvents) {
    if ([...entry.versions, entry.proposal].some(version => version?.isUnfounded)) return true;
    const failedAt = entry.retryAtCount ? entry.failedAt : null;
    return newEvents.some(event => isDecisive(event) && (!failedAt || comparePositions(positionOf(event), failedAt) > 0));
}

function stateOf({ skipReason, entry, proposal, newEventCount, checkEvery, needsOneOnly }) {
    if (skipReason) return LIVING_STATE.skipped;
    if (entry.isLocked) return LIVING_STATE.locked;
    if (proposal) return LIVING_STATE.toReview;
    return newEventCount >= (needsOneOnly ? 1 : Math.max(checkEvery, entry.retryAtCount)) ? LIVING_STATE.due : LIVING_STATE.followed;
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
 * @property {string[][]} sameNames - The names merged with one of its own, a list for each entity
 * @property {object[]} newEvents - Those naming it since it was last read, in the order they were stored
 * @property {number} newEventCount
 * @property {boolean} isPressing - Checked first, and as soon as one event is new to it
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
 * @param {boolean} [read.followPersona] - Whether entries about the persona are followed too
 * @param {(names: string[]) => object[]} read.eventsNaming - From eventNamer
 * @param {Record<string, string[]>} [read.merges] - As mergedGroupsOf reads it
 * @returns {LivingRow}
 */
export function livingRow({ bookName, entry, record, anchors, checkEvery, isAsked = false, personaNames, followPersona = false, eventsNaming, merges }) {
    const key = livingEntryKey(bookName, entry.uid);
    const original = String(entry.content ?? '');
    const living = livingEntryFor(record, key, original);
    const skipReason = skipReasonOf(entry, personaNames, followPersona);
    const version = currentVersionOf(living, original, anchors);
    const text = skipReason ? original : version?.text ?? original;
    const reads = readsHere(living, version, anchors);
    const readTo = reads.map(read => read.readTo).sort(comparePositions).at(-1);
    const names = namesOf(entry);
    const newEvents = skipReason ? [] : eventsNaming(withMergedNames(names, merges)).filter(event => !readTo || comparePositions(positionOf(event), readTo) > 0);
    const isUrgent = isPressing(living, newEvents);
    const proposal = living.proposal && !living.proposal.isUnfounded && anchors.has(living.proposal.anchor) && isMadeFrom(living.proposal, text) ? living.proposal : null;
    return {
        bookName, uid: entry.uid, key, title: String(entry.comment ?? '').trim() || names[0] || `#${entry.uid}`,
        state: stateOf({ skipReason, entry: living, proposal, newEventCount: newEvents.length, checkEvery, needsOneOnly: isAsked || isUrgent }),
        skipReason, original, text, sameNames: mergedGroupsOf(names, merges), newEvents, newEventCount: newEvents.length, isPressing: isUrgent,
        reach: Math.max(-1, ...reads.map(read => anchors.get(read.anchor))),
        isUpdated: Boolean(version) && !skipReason, canUndo: !skipReason && canUndo(living, version), version, proposal,
        shown: textHash(JSON.stringify([text, proposal?.text ?? null])),
    };
}

/**
 * The entries a run checks: those due, the pressing ones first, then the most new events first.
 * @param {LivingRow[]} rows
 * @param {number} limit
 * @returns {LivingRow[]}
 */
export function entriesToCheck(rows, limit) {
    return rows.filter(row => row.state === LIVING_STATE.due)
        .sort((a, b) => Number(b.isPressing) - Number(a.isPressing) || b.newEventCount - a.newEventCount).slice(0, limit);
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
 * the others may rest on it (provenEdits does the same for one Jev finds unproven): a passage the entry does not hold exactly once, no event behind it, code, or an entry grown
 * past longestTextOf.
 * @param {string} body - The entry's text, less its decorator lines
 * @param {unknown[]} edits - {find, replace, events, why}; an empty find adds a line at the end
 * @param {{eventLines: string[], originalLength: number}} shown - What the model was shown; events count from 1
 * @returns {{text: string, changes: import('../../shared/living-lore-core.js').LoreChange[], edits: unknown[]}|{problem: string}}
 *   edits: the edit each change comes from, so some can be applied without the others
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
        placed.push({ edit, start, end: start + find.length, replace, change: { before: find.trim(), after: replace.trim(), why: String(edit.why ?? '').trim().slice(0, LONGEST_REASON), events } });
    }
    if (!placed.length) return { text: body, changes: [], edits: [] };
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
    return { text: result, changes: placed.map(({ change }) => change), edits: placed.map(({ edit }) => edit) };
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

/**
 * What proves an update: the events its edits cite, for withEvidenceJudged.
 * @param {string} collectionId - Theirs
 * @param {object[]} events
 */
export const evidenceOf = (collectionId, events) => ({ collectionId, evidence: events.map(event => ({ id: event.event_id, editedAt: editedAtOf(event) })) });

/**
 * The record with each update marked by whether the events that prove it still stand, neither deleted nor corrected. A
 * mark goes both ways, until the entry's next change drops what is marked (withoutLost). An update
 * that names no event, of a locked entry, or proved in another collection than the one the chat uses now, is left as it
 * is: a branch's collection holds its parent's events, so one of them found there is enough to judge by.
 * @param {{entries: Record<string, LivingEntry>}} record
 * @param {object[]} events - All the collection holds
 * @param {string} collectionId
 * @returns {{entries: Record<string, LivingEntry>}} The same record when no mark changes
 */
export function withEvidenceJudged(record, events, collectionId) {
    const editedAtById = new Map(events.map(event => [event.event_id, editedAtOf(event)]));
    const updatesOf = entry => [...entry.versions, entry.proposal].filter(version => version?.evidence?.length);
    const isShared = Object.values(record.entries).some(entry => updatesOf(entry).some(({ evidence }) => evidence.some(({ id }) => editedAtById.has(id))));
    let isAnyChanged = false;
    const judged = (version) => {
        if (!version?.evidence?.length || (version.collectionId !== collectionId && !isShared)) return version;
        const isUnfounded = version.evidence.some(({ id, editedAt }) => editedAtById.get(id) !== editedAt);
        if (isUnfounded === Boolean(version.isUnfounded)) return version;
        isAnyChanged = true;
        return { ...version, isUnfounded };
    };
    const entries = Object.fromEntries(Object.entries(record.entries)
        .map(([key, entry]) => [key, entry.isLocked ? entry : { ...entry, versions: entry.versions.map(judged), proposal: judged(entry.proposal) }]));
    return isAnyChanged ? { ...record, entries } : record;
}

/**
 * The record without what this chat no longer sends of an entry: the versions after its current one, whose message or
 * events are gone, with what was read from them on, and an update no longer offered. Done before each change, as what is
 * read next would otherwise be taken for a part of what was lost, and read again at every run.
 */
export function withoutLost(record, key, original, anchors) {
    const entry = record.entries[key];
    if (!entry || entry.baseHash !== textHash(original)) return record;
    const current = currentVersionOf(entry, original, anchors);
    const versions = entry.versions.slice(0, entry.versions.indexOf(current) + 1);
    const isOffered = !entry.proposal || (!entry.proposal.isUnfounded && anchors.has(entry.proposal.anchor));
    if (versions.length === entry.versions.length && isOffered) return record;
    const reads = readsHere(entry, current, anchors).filter(read => read !== current);
    return withEntry(record, key, { ...entry, versions, reads, isTrimmed: entry.isTrimmed && versions.length > 0, proposal: isOffered ? entry.proposal : null });
}

/** Lock or unlock an entry: locked, it is neither checked nor updated, and this chat keeps sending the text it has. */
export const withLocked = (record, key, original, isLocked) => withEntry(record, key, { ...livingEntryFor(record, key, original), isLocked });

/** An update that waits for the user's answer. */
export const withProposal = (record, key, original, proposal) => withEntry(record, key, { ...livingEntryFor(record, key, original), proposal, retryAtCount: 0, failedAt: null });

/**
 * A new version of an entry, sent from now on. Past the versions kept, the oldest goes with what was read before the
 * one after it, so a branch cut that far back reads the story again rather than missing what the lost version said. The
 * events that prove it stay, on the one after it, whose text was made from its own.
 */
export function withVersion(record, key, original, version) {
    const entry = livingEntryFor(record, key, original);
    const all = [...entry.versions, version];
    const [dropped, versions] = [all.slice(0, -VERSIONS_KEPT), all.slice(-VERSIONS_KEPT)];
    const isAnyDropped = dropped.length > 0;
    const evidence = [...dropped, versions[0]].flatMap(each => each.evidence ?? []);
    if (isAnyDropped && evidence.length) versions[0] = { ...versions[0], evidence, collectionId: versions[0].collectionId ?? dropped.at(-1).collectionId };
    const reads = isAnyDropped ? entry.reads.filter(read => comparePositions(read.readTo, versions[0].readTo) >= 0) : entry.reads;
    return withEntry(record, key, { ...entry, versions, reads, isTrimmed: entry.isTrimmed || isAnyDropped, proposal: null, retryAtCount: 0, failedAt: null });
}

/**
 * An entry checked with nothing to change, read up to `readTo`; or, with `retryAtCount`, an answer that could not be
 * used: it is due again once that many new events name it, or a decisive one comes after `failedAt`.
 */
export function withChecked(record, key, original, { readTo = null, anchor = '', retryAtCount = 0, failedAt = null }) {
    const entry = livingEntryFor(record, key, original);
    return withEntry(record, key, { ...entry, reads: readTo ? withRead(entry.reads, { readTo, anchor }) : entry.reads, retryAtCount, failedAt });
}

/**
 * The waiting update taken as the entry's text; null when there is none, or the text it was made from is not the one
 * this chat sends any more.
 */
export function withProposalAccepted(record, key, original, anchors) {
    const stored = record.entries[key];
    if (!stored?.proposal || stored.baseHash !== textHash(original)) return null;
    if (stored.proposal.isUnfounded || !anchors.has(stored.proposal.anchor) || !isMadeFrom(stored.proposal, currentTextOf(stored, original, anchors))) return null;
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
