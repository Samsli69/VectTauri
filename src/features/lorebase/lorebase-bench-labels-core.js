/**
 * ============================================================================
 * LOREBASE BENCH — LABELS FROM THE TESTER
 * ============================================================================
 * A LoreBase tester report's scene as a bench label: the user message its pick answered, the picks that went in
 * checked and the others not, and every entry the pick read to add. The chat keeps one per user message; the bench
 * card loads them as labels to correct (an extra unchecked, a missing entry added), which it runs or exports as a
 * dataset Load dataset takes back.
 * ============================================================================
 */
import { LAST_USER_MESSAGE_CHARS } from './lorebase-bench-core.js';

/** The most scenes a chat keeps labelled from the tester, as a dataset holds at most 100. */
export const TESTER_LABELS_MAX = 100;

const isIndex = value => Number.isInteger(value) && value >= 0;
const entryOf = ({ bookName, uid, title }) => ({ book: bookName, uid, title: String(title ?? '') });
const keyOf = entry => `${entry.book}\u0000${entry.uid}`;

function uniqueEntries(entries) {
    const seen = new Set();
    return entries.filter(entry => {
        if (!isIndex(entry.uid) || seen.has(keyOf(entry))) return false;
        seen.add(keyOf(entry));
        return true;
    });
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
 *   entries: Array<{book: string, uid: number, title: string}>}|null}
 */
export function testerSceneOf(report) {
    if (!report || report.failure || !isIndex(report.sceneIndex)) return null;
    return {
        id: `s${report.sceneIndex}`,
        messageIndex: report.sceneIndex,
        lastUserMessage: String(report.lastUserMessage ?? '').slice(0, LAST_USER_MESSAGE_CHARS),
        candidates: report.picks.filter(pick => isIndex(pick.uid)).map(pick => ({ ...entryOf(pick), isChecked: pick.isSent === true && !BENCH_UNSENT_VIAS.has(pick.via) })),
        entries: uniqueEntries([...report.picks, ...report.skipped].map(entryOf)),
    };
}

const isEntry = value => value !== null && typeof value === 'object' && typeof value.book === 'string' && isIndex(value.uid);

/**
 * The chat's tester labels as its metadata keeps them; what is not one is skipped.
 * @param {unknown} raw
 * @returns {Array<ReturnType<typeof testerSceneOf>>}
 */
export function testerScenesOf(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter(scene => scene !== null && typeof scene === 'object' && typeof scene.id === 'string' && isIndex(scene.messageIndex)
        && typeof scene.lastUserMessage === 'string' && Array.isArray(scene.candidates) && scene.candidates.every(isEntry)
        && Array.isArray(scene.entries) && scene.entries.every(isEntry));
}

/**
 * The scenes with one more, in place of an earlier label of the same user message; ordered by it, the latest
 * TESTER_LABELS_MAX kept.
 * @param {Array<object>} scenes - From testerScenesOf
 * @param {object} scene - From testerSceneOf
 * @returns {Array<object>}
 */
export function withTesterScene(scenes, scene) {
    return [...scenes.filter(other => other.messageIndex !== scene.messageIndex), scene]
        .sort((a, b) => a.messageIndex - b.messageIndex)
        .slice(-TESTER_LABELS_MAX);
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
