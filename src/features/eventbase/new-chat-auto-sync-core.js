/**
 * When a chat counts as new for auto-sync (docs/superpowers/specs/2026-12-10-auto-sync-new-chats-design.md). Pure, so
 * the sync can ask without loading what starting a collection needs (new-chat-auto-sync.js).
 */

/** Story messages a chat may hold and still count as new. */
const NEW_CHAT_MAX_MESSAGES = 4;

/**
 * Whether auto-sync should start a collection for the open chat.
 *
 * @param {object} what
 * @param {object} what.settings - VectFox settings
 * @param {boolean} what.isUserSend - The user's own message set the sync off (not a reply or a swipe)
 * @param {number} what.ownCollectionCount - The chat's EventBase collections in the registry, on any backend
 * @param {number} what.messageCount - The chat's story messages
 * @param {boolean} [what.createdHere] - The host identified this new chat by name.
 * @param {boolean} what.isBranch - The chat is a branch or a checkpoint (branchParentChatId): never new here, as its
 *   first read asks first and turning auto-sync on there offers the fork
 * @returns {boolean}
 */
export function isNewChatForAutoSync({ settings, isUserSend, ownCollectionCount, messageCount, isBranch, createdHere = false }) {
    return settings?.eventbase_auto_sync_new_chats === true
        && isUserSend === true
        && isBranch === false
        && ownCollectionCount === 0
        && (createdHere || messageCount <= NEW_CHAT_MAX_MESSAGES);
}
