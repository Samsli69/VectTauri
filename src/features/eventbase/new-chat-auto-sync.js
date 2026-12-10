/**
 * Auto-sync for new chats (docs/superpowers/specs/2026-12-10-auto-sync-new-chats-design.md): with the setting on, the
 * user's first message in a chat that has no EventBase collection and at most NEW_CHAT_MAX_MESSAGES story messages
 * makes its collection, as New collection does, and turns auto-sync on for it, reading from message 0 so the greeting
 * is read with the first turn. An older chat with no collection is left alone: reading it all is many model calls.
 */

import { log } from '../../sillytavern/log.js';
import { setCollectionAutoSync } from '../collections/index.js';
import { startNewChatCollection, useChatCollection } from './eventbase-chat-collections.js';
import { writeEventBaseProgress } from './eventbase-store.js';
import { getAutoSyncWindowSize } from './eventbase-workflow.js';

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
 * @returns {boolean}
 */
export function isNewChatForAutoSync({ settings, isUserSend, ownCollectionCount, messageCount }) {
    return settings?.eventbase_auto_sync_new_chats === true
        && isUserSend === true
        && ownCollectionCount === 0
        && messageCount <= NEW_CHAT_MAX_MESSAGES;
}

/**
 * Make the open chat's collection and turn auto-sync on for it, reading from message 0.
 *
 * @param {object} settings - VectFox settings
 * @returns {string|null} The collection's registry key, or null when it could not be made (logged)
 */
export function startNewChatAutoSync(settings) {
    let registryKey;
    try {
        ({ registryKey } = startNewChatCollection(settings, { windowSize: getAutoSyncWindowSize(settings) }));
    } catch (error) {
        log.warn('[AutoSync] New chat: its collection could not be made, so auto-sync stays off:', error?.message || error);
        return null;
    }
    useChatCollection(registryKey);
    setCollectionAutoSync(registryKey, true);
    writeEventBaseProgress(registryKey, { autoSyncStartMarker: 0 });
    log.lifecycle(`[AutoSync] New chat: auto-sync on for ${registryKey}, reading from message 0`);
    globalThis.toastr?.info('Auto-sync is on for this chat.', 'VectFox');
    return registryKey;
}
