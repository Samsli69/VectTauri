/**
 * The one guard over LoreBase's writing: whether a run or an import on the progress panel holds it (setPanelWriting) or
 * keys are still being asked for (lorebase-keys.js's keyCalls, setKeyWritingCheck), and the refusal each writer shares.
 * lorebase-storage.js refuses a run, an import, a delete, a removal, an entry's save or a change of its keys while
 * LoreBase writes, bringing the progress panel to the front; saveEditedKeys (lorebase-keys.js) and the bench's Save
 * (lorebase-bench-rewrite.js) refuse on the same state, so an edit made while a run or an import writes never races it.
 */

/** Why a write is refused while LoreBase writes, as every caller's error says. */
export const WRITING_REFUSAL = 'LoreBase is already writing keys or vectors; the progress panel shows them. Wait for it, or press Stop there.';

// Whether a run or an import writes on the progress panel.
let isPanelWriting = false;
// Whether keys are still being asked for: lorebase-keys.js's answer to setKeyWritingCheck.
let isAskingKeys = () => false;

/**
 * Set whether a run or an import writes on the progress panel.
 * @param {boolean} isWriting
 */
export function setPanelWriting(isWriting) {
    isPanelWriting = isWriting;
}

/**
 * Set what tells whether keys are still being asked for, as lorebase-keys.js's keyCalls knows it.
 * @param {() => boolean} check
 */
export function setKeyWritingCheck(check) {
    isAskingKeys = check;
}

/**
 * Whether LoreBase writes keys or vectors now, a run or an import on the progress panel or keys still being asked for:
 * what every guard refuses on. A caller that can leave its writing to a later time asks here, which raises no panel.
 * @returns {boolean}
 */
export function isLoreBaseWriting() {
    return isPanelWriting || isAskingKeys();
}

/**
 * Refuse a write while LoreBase writes keys or vectors.
 * @throws {Error} While anything is being written
 */
export function refuseWhileWriting() {
    if (isLoreBaseWriting()) throw new Error(WRITING_REFUSAL);
}
