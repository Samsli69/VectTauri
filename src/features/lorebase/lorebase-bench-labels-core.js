/**
 * ============================================================================
 * LOREBASE BENCH — LABELS FROM THE TESTER
 * ============================================================================
 * A LoreBase tester report's scene as a bench label: the user message its pick answered, the picks that went in
 * checked and the others not, and every entry the pick read to add. The chat keeps one per user message; the bench
 * card loads them as labels to correct (an extra unchecked, a missing entry added), which it runs or exports as a
 * dataset Load dataset takes back.
 *
 * Labels are bounded so a long campaign's chat file stays small: a scene keeps every pick and the first skipped
 * entries up to TESTER_SCENE_ENTRIES_MAX (what is left out is counted in entriesOmitted), and the chat keeps at most
 * TESTER_LABELS_MAX scenes within TESTER_LABELS_BYTES_MAX bytes of metadata, dropping the oldest labels when a new
 * one passes either limit. Labels written before these caps read as they are and are trimmed when next written.
 * ============================================================================
 */
import { LAST_USER_MESSAGE_CHARS } from './lorebase-bench-core.js';
import { formatBytes, utf8ByteLength } from '../../shared/byte-size.js';

/** The most scenes a chat keeps labelled from the tester, as a dataset holds at most 100. */
export const TESTER_LABELS_MAX = 100;
/** The most entries one label keeps: every pick first, then the skipped entries in their order. */
export const TESTER_SCENE_ENTRIES_MAX = 50;
/** The most bytes the open chat's tester labels may take in the chat's metadata. */
export const TESTER_LABELS_BYTES_MAX = 256 * 1024;

const isIndex = value => Number.isInteger(value) && value >= 0;
const entryOf = ({ bookName, uid, title }) => ({ book: bookName, uid, title: String(title ?? '') });
const keyOf = entry => `${entry.book}\u0000${entry.uid}`;
const omittedCountOf = scene => (Number.isInteger(scene?.entriesOmitted) && scene.entriesOmitted > 0 ? scene.entriesOmitted : 0);
/** Skipped entries a stored scene leaves out, counting both what it records and any excess a label written before the cap still holds. */
const effectiveOmittedOf = scene => omittedCountOf(scene) + Math.max(0, (Array.isArray(scene?.entries) ? scene.entries.length : 0) - TESTER_SCENE_ENTRIES_MAX);
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const bytesOf = scenes => utf8ByteLength(JSON.stringify(scenes));

const CAP_TEXT = `Tester labels are capped at ${TESTER_LABELS_MAX} scenes, ${formatBytes(TESTER_LABELS_BYTES_MAX)} and `
    + `${TESTER_SCENE_ENTRIES_MAX} entries a scene`;

function uniqueEntries(entries) {
    const seen = new Set();
    return entries.filter(entry => {
        if (!isIndex(entry.uid) || seen.has(keyOf(entry))) return false;
        seen.add(keyOf(entry));
        return true;
    });
}

/**
 * A label whose entries are within TESTER_SCENE_ENTRIES_MAX, its excess skipped entries counted in entriesOmitted. A
 * label already within the cap is returned as it is, so older labels stay compatible and are not rewritten on read.
 */
function cappedEntries(scene) {
    const entries = Array.isArray(scene.entries) ? scene.entries : [];
    if (entries.length <= TESTER_SCENE_ENTRIES_MAX) return scene;
    const kept = entries.slice(0, TESTER_SCENE_ENTRIES_MAX);
    return { ...scene, entries: kept, entriesOmitted: omittedCountOf(scene) + (entries.length - kept.length) };
}

/**
 * Keep the scenes that fit TESTER_LABELS_BYTES_MAX, dropping the oldest ones; the scene just added is always kept.
 * @param {object[]} scenes - Sorted oldest first
 * @param {{keepScene?: object|null}} [options]
 * @returns {{scenes: object[], dropped: number}}
 */
function cappedByBytes(scenes, { keepScene = null } = {}) {
    const kept = scenes.slice();
    let dropped = 0;
    while (kept.length > 1 && bytesOf(kept) > TESTER_LABELS_BYTES_MAX) {
        const index = keepScene ? kept.findIndex(scene => scene !== keepScene) : 0;
        if (index < 0) break;
        kept.splice(index, 1);
        dropped += 1;
    }
    return { scenes: kept, dropped };
}

/** A clear sentence when the labels reached a cap, or '' while they are within them. */
function capNotice(scenes, { dropped = 0, trimmedEntries = 0 } = {}) {
    const bytes = bytesOf(scenes);
    const isAtScenes = scenes.length >= TESTER_LABELS_MAX;
    const isAtBytes = bytes >= TESTER_LABELS_BYTES_MAX;
    const details = [
        dropped ? `${plural(dropped, 'older label', 'older labels')} dropped` : '',
        trimmedEntries ? `${plural(trimmedEntries, 'skipped entry', 'skipped entries')} left out` : '',
    ].filter(Boolean);
    if (!details.length) {
        if (!isAtScenes && !isAtBytes) return '';
        const which = isAtScenes && isAtBytes ? 'scenes and bytes' : isAtScenes ? 'scenes' : 'bytes';
        return `${CAP_TEXT}. It holds the most ${which} it can; the next label drops the oldest.`;
    }
    return `${CAP_TEXT}: ${details.join(', ')}. Export or clear the labels before adding more.`;
}

// Pins and carried entries the bench never sends, so a label leaves them unchecked for the user to tick if needed.
const BENCH_UNSENT_VIAS = new Set(['pin', 'carry']);

/**
 * A report's scene as a bench label, or null when its pick failed or no user message ties it to the chat.
 * @param {{sceneIndex?: number|null, lastUserMessage?: string, failure: object|null,
 *   picks: Array<{bookName: string, uid: number, title: string, isSent: boolean}>,
 *   skipped: Array<{bookName: string, uid: number, title: string}>}} report
 * @returns {{id: string, messageIndex: number, lastUserMessage: string,
 *   candidates: Array<{book: string, uid: number, title: string, isChecked: boolean}>,
 *   entries: Array<{book: string, uid: number, title: string}>, entriesOmitted?: number}|null}
 *   entries: every pick first, then the skipped entries, within TESTER_SCENE_ENTRIES_MAX; entriesOmitted: skipped
 *   entries left out, present only when there are some
 */
export function testerSceneOf(report) {
    if (!report || report.failure || !isIndex(report.sceneIndex)) return null;
    const picks = report.picks.filter(pick => isIndex(pick.uid));
    const allEntries = uniqueEntries([...report.picks, ...report.skipped].map(entryOf));
    const entries = allEntries.slice(0, TESTER_SCENE_ENTRIES_MAX);
    const entriesOmitted = allEntries.length - entries.length;
    return {
        id: `s${report.sceneIndex}`,
        messageIndex: report.sceneIndex,
        lastUserMessage: String(report.lastUserMessage ?? '').slice(0, LAST_USER_MESSAGE_CHARS),
        candidates: picks.map(pick => ({ ...entryOf(pick), isChecked: pick.isSent === true && !BENCH_UNSENT_VIAS.has(pick.via) })),
        entries,
        ...(entriesOmitted > 0 ? { entriesOmitted } : {}),
    };
}

const isEntry = value => value !== null && typeof value === 'object' && typeof value.book === 'string' && isIndex(value.uid);

/**
 * The chat's tester labels as its metadata keeps them; what is not one is skipped, and a scene written before the
 * entries cap is trimmed (its excess counted in entriesOmitted). Labels are not rewritten here: the next label added
 * saves them trimmed.
 * @param {unknown} raw
 * @returns {Array<ReturnType<typeof testerSceneOf>>}
 */
export function testerScenesOf(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
        .filter(scene => scene !== null && typeof scene === 'object' && typeof scene.id === 'string' && isIndex(scene.messageIndex)
            && typeof scene.lastUserMessage === 'string' && Array.isArray(scene.candidates) && scene.candidates.every(isEntry)
            && Array.isArray(scene.entries) && scene.entries.every(isEntry))
        .map(cappedEntries);
}

/**
 * The scenes with one more, in place of an earlier label of the same user message; ordered by it, the latest
 * TESTER_LABELS_MAX kept, and the oldest dropped when the labels pass TESTER_LABELS_BYTES_MAX. The newly added label is
 * kept even when it alone is larger than that cap (its entries are already within TESTER_SCENE_ENTRIES_MAX).
 * @param {Array<object>} scenes - From testerScenesOf
 * @param {object} scene - From testerSceneOf
 * @returns {Array<object>}
 */
export function withTesterScene(scenes, scene) {
    return withTesterSceneAndNotice(scenes, scene).scenes;
}

/**
 * withTesterScene, with the sentence to show when the labels reached a cap: what was dropped or left out, or that
 * the labels now hold the most they can. Empty while nothing was capped.
 * @param {Array<object>} scenes - From testerScenesOf
 * @param {object} scene - From testerSceneOf
 * @returns {{scenes: object[], notice: string}}
 */
export function withTesterSceneAndNotice(scenes, scene) {
    const incoming = cappedEntries(scene);
    let kept = [...scenes.map(cappedEntries).filter(other => other.messageIndex !== incoming.messageIndex), incoming]
        .sort((a, b) => a.messageIndex - b.messageIndex);
    let dropped = 0;
    while (kept.length > TESTER_LABELS_MAX) {
        kept.shift();
        dropped += 1;
    }
    const byBytes = cappedByBytes(kept, { keepScene: incoming });
    kept = byBytes.scenes;
    dropped += byBytes.dropped;
    const trimmedEntries = kept.reduce((sum, each) => sum + omittedCountOf(each), 0);
    return { scenes: kept, notice: dropped ? capNotice(kept, { dropped, trimmedEntries }) : testerLabelsCapNotice(kept) };
}

/**
 * What to tell the user about the tester labels the chat holds: '' while they are within every cap, else a sentence
 * naming what was left out or that the cap is reached. The caller shows it beside the bench's Tester labels.
 * @param {Array<object>} scenes - From testerScenesOf, or the raw chat metadata field
 * @returns {string}
 */
export function testerLabelsCapNotice(scenes) {
    const list = Array.isArray(scenes) ? scenes : [];
    const trimmedEntries = list.reduce((sum, scene) => sum + effectiveOmittedOf(scene), 0);
    return capNotice(list, { trimmedEntries });
}

/**
 * The tester's scenes as the bench card's labels: each candidate as a proposal's, from the tester, and every entry
 * the scenes' picks read to add.
 * @param {Array<object>} scenes - From testerScenesOf
 * @param {string|null} chatId
 * @returns {object} The bench card's labels
 */
export function labelsOfTesterScenes(scenes, chatId) {
    return {
        chatId,
        name: null,
        notes: [],
        entries: uniqueEntries(scenes.flatMap(scene => scene.entries)),
        scenes: scenes.map(scene => ({
            id: scene.id,
            messageIndex: scene.messageIndex,
            lastUserMessage: scene.lastUserMessage,
            note: null,
            isCapped: false,
            isSkipped: false,
            candidates: scene.candidates.map(candidate => ({ ...candidate, sources: ['tester'], why: '', judged: null })),
        })),
    };
}
