/**
 * The entries pinned in the open chat: LoreBase sends each one on every reply of that chat, first and whole, within the
 * lore budget, whatever the pick chose (lorebase-extras-core.js). They're kept in the chat's metadata, so each chat, a
 * group chat too, has its own, a branch copies its chat's, and the book file is never changed. A pin counts only while
 * its entry is one LoreBase decides here and is ready.
 */
import { getContext, saveChatMetadataField } from '../../sillytavern/chat.js';
import { scanKey } from './lorebase-delivery-core.js';
import { pinsOf } from './lorebase-extras-core.js';

// The field of a chat's metadata that holds its pins.
const PINS_KEY = 'vectfox_lorebase_pins';

/**
 * The open chat's pins, in the order they were pinned.
 * @returns {Array<{bookName: string, uid: number}>}
 */
export function pinnedHere() {
    return pinsOf(getContext()?.chatMetadata?.[PINS_KEY]);
}

/**
 * Whether an entry is pinned in the open chat.
 * @param {string} bookName
 * @param {number|string} uid
 * @returns {boolean}
 */
export function isPinnedHere(bookName, uid) {
    const key = scanKey(bookName, Number(uid));
    return pinnedHere().some(pin => scanKey(pin.bookName, pin.uid) === key);
}

/**
 * Pins an entry in the open chat, or takes its pin out, and saves the chat's metadata; the field goes with its last pin.
 * @param {string} bookName
 * @param {number|string} uid
 * @param {boolean} isPinned
 * @returns {Promise<void>}
 */
export async function setPinnedHere(bookName, uid, isPinned) {
    const key = scanKey(bookName, Number(uid));
    const others = pinnedHere().filter(pin => scanKey(pin.bookName, pin.uid) !== key);
    const pins = isPinned ? [...others, { bookName, uid: Number(uid) }] : others;
    await saveChatMetadataField(PINS_KEY, pins.length ? pins : undefined);
}
