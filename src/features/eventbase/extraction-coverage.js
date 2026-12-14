import { getCurrentChatId } from '../../sillytavern/chat.js';
import { getChatUUID } from '../../shared/collection-ids.js';
import { storyMessages } from '../../shared/chat-messages.js';
import { collectionInUse } from './eventbase-chat-collections.js';
import { sourceMessageHashes, distinguishRepeats } from './eventbase-message-hash.js';
import { countUnreadMessages, isWindowAlreadyExtracted, loadEventWindows, readEventBaseProgress } from './eventbase-store.js';
import { matchRecoveryWindows } from './recovery-windows.js';

export function checkCoverageTarget(settings, target) {
    const current = collectionInUse(settings).collection;
    if (settings.enabled === false || !current || current.isPaused || current.registryKey !== target.registryKey
        || target.chatId !== getCurrentChatId() || target.chatUUID !== getChatUUID()) {
        throw new Error('Chat, collection or backend changed or paused. Refresh coverage.');
    }
}

// Read on demand. A tip can skip failed windows, so count actual message hashes.
export async function extractionCoverage(settings) {
    const chatId = getCurrentChatId();
    const chatUUID = getChatUUID();
    const collection = chatId && chatUUID && collectionInUse(settings).collection;
    if (!collection) throw new Error('Open a chat and select its EventBase collection.');
    const { registryKey, collectionId, name } = collection;
    const target = { registryKey, collectionId, chatId, chatUUID };
    checkCoverageTarget(settings, target);
    const listing = await loadEventWindows(registryKey, settings);
    checkCoverageTarget(settings, target);
    const progress = readEventBaseProgress(registryKey);
    if (!listing.isRead && progress.isTrimmed) throw new Error('Could not load EventBase coverage. Check the vector backend.');
    const hashes = distinguishRepeats(storyMessages()).map(sourceMessageHashes);
    const unfinished = progress.unfinishedWindows ?? [];
    const windows = matchRecoveryWindows(hashes, unfinished, slice => isWindowAlreadyExtracted(slice, registryKey));
    return {
        ...target, name, windows, total: hashes.length, incomplete: !listing.isRead,
        read: hashes.length - countUnreadMessages(hashes, registryKey),
        unmatched: unfinished.length - windows.length,
    };
}
