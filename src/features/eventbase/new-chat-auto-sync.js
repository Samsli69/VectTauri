/**
 * Auto-sync for new chats (docs/superpowers/specs/2026-12-10-auto-sync-new-chats-design.md): with the setting on, the
 * user's first message in a chat that has no EventBase collection and at most NEW_CHAT_MAX_MESSAGES story messages
 * makes its collection, as New collection does, and turns auto-sync on for it, reading from message 0 so the greeting
 * is read with the first turn. An older chat with no collection is left alone: reading it all is many model calls.
 */

import { log } from '../../sillytavern/log.js';
import { setCollectionAutoSync, setCollectionMeta } from '../collections/index.js';
import { startNewChatCollection, useChatCollection } from './eventbase-chat-collections.js';
import { writeEventBaseProgress } from './eventbase-store.js';
import { getAutoSyncWindowSize } from './eventbase-workflow.js';
import { toast } from '../../shared/toast.js';

/**
 * Make the open chat's collection and turn auto-sync on for it, reading from message 0.
 *
 * @param {object} settings - VectFox settings
 * @returns {string|null} The collection's registry key, or null when it could not be made (logged)
 */
export function startNewChatAutoSync(settings) {
    let registryKey;
    try {
        ({ registryKey } = startNewChatCollection(settings, { windowSize: getAutoSyncWindowSize(settings), isFirst: true }));
        // No backend lists it before its first insert: discovery and the orphan cleanup keep it for this mark.
        setCollectionMeta(registryKey, { madeForNewChat: true });
        useChatCollection(registryKey);
        setCollectionAutoSync(registryKey, true);
        writeEventBaseProgress(registryKey, { autoSyncStartMarker: 0 });
    } catch (error) {
        const why = error?.message || String(error);
        log.warn('[AutoSync] New chat: auto-sync could not be turned on for it:', why);
        toast.warning(`Auto-sync could not be turned on for this chat: ${why}`, 'VectFox — Auto-sync new chats');
        return null;
    }
    log.lifecycle(`[AutoSync] New chat: auto-sync on for ${registryKey}, reading from message 0`);
    // useChatCollection said so before auto-sync was on: say it again, so the AutoSync page's switch shows it on.
    globalThis.document?.dispatchEvent(new CustomEvent('vectfox:collections-updated'));
    toast.info('Auto-sync is on for this chat.', 'VectFox');
    return registryKey;
}
