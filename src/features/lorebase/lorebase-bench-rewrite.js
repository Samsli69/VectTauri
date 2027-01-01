/**
 * The bench card's Propose keys: for an entry a run's picks often missed (oftenMissed), the keys and the description
 * LoreBase's model writes anew from those scenes, beside what the entry has now; and Save, which stores them as the
 * entry's edit dialog does (saveEditedKeys).
 */
import { loadWorldInfo } from '../../sillytavern/world-info.js';
import { readBookKeyRecords, rewriteKeys, saveEditedKeys } from './lorebase-keys.js';
import { refuseWhileWriting } from './lorebase-writing.js';

/**
 * Ask for an often-missed entry's new keys and description. One call to LoreBase's model, asked again when its answer
 * cannot be read, as Regenerate is; nothing is stored.
 * @param {{book: string, uid: number, scenes: Array<{lastUserMessage: string}>}} missed - From oftenMissed
 * @param {object} settings - VectFox settings
 * @param {{signal?: AbortSignal|null}} [options] - The bench's Stop
 * @returns {Promise<{entry: object, current: {keys: string[], description: string}, proposed: {keys: string[], description: string}}>}
 * @throws {Error} When the entry is gone from its book, or the keys cannot be read or written now, and an AbortError on Stop
 */
export async function proposeRewrite({ book, uid, scenes }, settings, { signal = null } = {}) {
    const entry = Object.values((await loadWorldInfo(book))?.entries ?? {}).find(candidate => candidate.uid === uid);
    if (!entry) throw new Error(`Entry ${uid} is no longer in lorebook "${book}".`);
    const records = await readBookKeyRecords(book);
    const current = { keys: records.keys[String(uid)] ?? [], description: records.descriptions[String(uid)] ?? '' };
    const proposed = await rewriteKeys(entry, current, scenes, settings, { signal });
    signal?.throwIfAborted();
    return { entry, current, proposed };
}

/**
 * Store a proposal's keys and description as the entry's.
 * @param {string} book
 * @param {object} entry - From proposeRewrite
 * @param {{keys: string[], description: string}} proposed
 * @returns {Promise<void>}
 * @throws {Error} While LoreBase writes, when the proposal holds no key, or Similharity cannot store it
 */
export async function keepRewrite(book, entry, proposed) {
    refuseWhileWriting();
    if (!proposed.keys.length) throw new Error("The model wrote no key for this entry, so there is nothing to save.");
    await saveEditedKeys(book, entry, proposed.keys, proposed.description);
}
