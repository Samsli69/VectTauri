/**
 * What the last replies of the open chat sent, so an entry the pick sent keeps going in on the next replies, after the
 * pick's own, even when the pick no longer chooses it (Carry over, lorebase-extras-core.js). LoreBase records only a
 * reply's own pick, never a try, and a swipe or a regenerate replaces the record of the reply it answers again, as
 * each is keyed by the user message it answers, and in a group chat by the member who replied too. The records live
 * in the chat's metadata, so each chat has its own. Each carries a fingerprint of the chat up to the message it answers
 * (chatFingerprintAt), and a record whose message was edited, deleted or moved is dropped when the records are read.
 */
import { getContext, saveChatMetadataField } from '../../sillytavern/chat.js';
import { chatMessages } from '../../shared/chat-messages.js';
import { carriedFrom, chatFingerprintAt, recentSendsOf, verifiedSends, withSendsRecorded } from './lorebase-extras-core.js';
import { lastUserMessageIndex } from './lorebase-scene-core.js';

// The field of a chat's metadata that holds what its last replies sent.
const RECENT_KEY = 'vectfox_lorebase_recent';

/**
 * The index in the open chat of its last user message, the one the next reply answers; null when it has none.
 * @returns {number|null}
 */
export function answeredMessageIndex() {
    const index = lastUserMessageIndex(chatMessages());
    return index >= 0 ? index : null;
}

/** In a group chat, the member whose reply this is; '' in a chat with one character, where replies to one message replace each other. */
function speakerHere() {
    const context = getContext();
    return context?.groupId ? String(context.name2 ?? '').trim() : '';
}

/**
 * The entries a reply to the user message at `at` carries over in the open chat.
 * @param {number} at
 * @param {number} replies - From carryRepliesOf
 * @returns {Array<{bookName: string, uid: number}>}
 */
export function carriedHere(at, replies) {
    const chat = chatMessages();
    return carriedFrom(verifiedSends(recentSendsOf(getContext()?.chatMetadata?.[RECENT_KEY]), chat), at, replies);
}

/**
 * Records what a reply's pick sent, for the next replies to carry over.
 * @param {number} at - The index of the user message the reply answers
 * @param {Array<{bookName: string, uid: number}>} entries
 * @returns {Promise<void>}
 */
export async function recordSendsHere(at, entries) {
    const chat = chatMessages();
    const fingerprint = chatFingerprintAt(chat, at);
    // The message moved or went while the pick ran: nothing is recorded under an index that no longer holds it.
    if (!fingerprint || !chat[at]?.is_user || chat[at].is_system) return;
    const records = verifiedSends(recentSendsOf(getContext()?.chatMetadata?.[RECENT_KEY]), chat);
    const recorded = withSendsRecorded(records, at, entries, speakerHere(), fingerprint);
    await saveChatMetadataField(RECENT_KEY, recorded);
}
