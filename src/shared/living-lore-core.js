/**
 * What the living lorebook keeps in a chat, and which text of an entry that chat sends (Doc/formation/
 * conception-lorebook-vivant-2026-12-22.md). A lorebook entry the story changed gets versions: its text with the
 * changes, kept in the chat's metadata under the entry's book and uid. The lorebook itself is never written.
 *
 * A branch copies the chat's metadata whole, and messages can be deleted, so each version names the last message it
 * rests on, its own events' and those of the version it was made on: with that message gone from the chat, the version is not this chat's, and the one before it
 * is sent, or the entry as its author wrote it. An entry its author edited since is sent as edited.
 *
 * In src/shared because LoreBase, which measures what it sends, and the living lorebook, which imports LoreBase, both
 * read it. Pure: no SillyTavern.
 */
import { cyrb53 } from './point-ids.js';

/**
 * @typedef {{at: number, key: number}} ReadPosition - The last event read: when it was stored, then its place in the story
 * @typedef {{before: string, after: string, why: string, events: string[]}} LoreChange
 * @typedef {{text: string, anchor: string, readTo: ReadPosition, changes: LoreChange[], basedOn?: number}} LoreVersion -
 *   anchor: the last message it rests on, as anchorsOf names it; basedOn: the hash of the text its changes were made to
 * A version also names the stored events that prove it: `evidence`, each {id, editedAt}, from the collection
 * `collectionId`. With one deleted or corrected since, it is `isUnfounded`, and is no longer sent.
 *
 * @typedef {{baseHash: number|null, versions: LoreVersion[], reads: Array<{readTo: ReadPosition, anchor: string}>,
 *   proposal: LoreVersion|null, isLocked: boolean, isTrimmed: boolean, retryAtCount: number,
 *   failedAt: ReadPosition|null}} LivingEntry - versions: oldest first; isTrimmed: whether one older than those was dropped;
 *   failedAt: with retryAtCount, the last event new to it when an answer could not be used
 */

/** The settings the living lorebook reads. */
export const LIVING_LORE_SETTING = Object.freeze({
    enabled: 'living_lore_enabled', asksFirst: 'living_lore_asks_first', followPersona: 'living_lore_follow_persona',
    checkEvery: 'living_lore_check_every_events',
});
/** The chat metadata field the record is kept in. */
export const LIVING_LORE_KEY = 'vecttauri_living_lore';

export const textHash = text => cyrb53(String(text ?? ''));

/** An entry's key in the record: its book and uid, which no two entries share. */
export const livingEntryKey = (bookName, uid) => JSON.stringify([String(bookName), String(uid)]);

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isPosition = value => Number.isFinite(value?.at) && Number.isFinite(value?.key);
const isVersion = value => isObject(value) && typeof value.text === 'string' && typeof value.anchor === 'string' && isPosition(value.readTo);
const listOf = (value, isMember) => (Array.isArray(value) ? value.filter(isMember) : []);
const withChanges = version => ({ ...version, changes: listOf(version.changes, isObject) });

/** @returns {LivingEntry} */
export const emptyLivingEntry = () => ({ baseHash: null, versions: [], reads: [], proposal: null, isLocked: false, isTrimmed: false, retryAtCount: 0, failedAt: null });

function readLivingEntry(stored) {
    return {
        baseHash: Number.isFinite(stored.baseHash) ? stored.baseHash : null,
        versions: listOf(stored.versions, isVersion).map(withChanges),
        reads: listOf(stored.reads, read => isPosition(read?.readTo) && typeof read.anchor === 'string'),
        proposal: isVersion(stored.proposal) ? withChanges(stored.proposal) : null,
        isLocked: stored.isLocked === true,
        isTrimmed: stored.isTrimmed === true,
        retryAtCount: Number.isFinite(stored.retryAtCount) ? stored.retryAtCount : 0,
        failedAt: isPosition(stored.failedAt) ? stored.failedAt : null,
    };
}

/**
 * The record as it stands in a chat's metadata, a field of another shape read as empty.
 * @param {unknown} stored
 * @returns {{entries: Record<string, LivingEntry>}}
 */
export function readLivingRecord(stored) {
    const entries = isObject(stored) && isObject(stored.entries) ? stored.entries : {};
    return { entries: Object.fromEntries(Object.entries(entries).filter(([, entry]) => isObject(entry)).map(([key, entry]) => [key, readLivingEntry(entry)])) };
}

/**
 * What the versions are checked against: a name for each of the chat's messages, with its place in the story. It is the
 * message's send date, which a branch and an edit keep; an imported chat can give many messages one date, so those after
 * the first are numbered too.
 * @param {object[]} messages - In story order
 * @returns {Map<string, number>} In story order
 */
export function anchorsOf(messages) {
    const anchors = new Map();
    const countByDate = new Map();
    messages.forEach((message, place) => {
        const date = String(message?.send_date ?? '');
        const earlier = countByDate.get(date) ?? 0;
        countByDate.set(date, earlier + 1);
        anchors.set(earlier ? `${date}#${earlier}` : date, place);
    });
    return anchors;
}

/**
 * The version of an entry this chat sends: the newest whose last message is in the chat and whose events stand, with those
 * of every version it was made on, made from the entry as its author has it now; null when the entry is sent as it is.
 * @param {LivingEntry|undefined} entry
 * @param {string} original - The entry's text in its lorebook
 * @param {Map<string, number>} anchors
 * @returns {LoreVersion|null}
 */
export function currentVersionOf(entry, original, anchors) {
    if (!entry?.versions.length || entry.baseHash !== textHash(original)) return null;
    const unfounded = entry.versions.findIndex(version => version.isUnfounded);
    return entry.versions.slice(0, unfounded < 0 ? undefined : unfounded).findLast(version => anchors.has(version.anchor)) ?? null;
}

/** The text of an entry this chat sends (currentVersionOf), or its author's. */
export const currentTextOf = (entry, original, anchors) => currentVersionOf(entry, original, anchors)?.text ?? original;
