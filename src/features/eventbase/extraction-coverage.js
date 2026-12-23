import { getCurrentChatId } from '../../sillytavern/chat.js';
import { getChatUUID } from '../../shared/collection-ids.js';
import { storyMessages } from '../../shared/chat-messages.js';
import { wordsOf } from '../../shared/message-words.js';
import { log } from '../../sillytavern/log.js';
import { collectionInUse } from './eventbase-chat-collections.js';
import { sourceMessageHashes, distinguishRepeats } from './eventbase-message-hash.js';
import { countUnreadMessages, isWindowAlreadyExtracted, loadEventWindows, messageReadCheckAsItStands, readEventBaseProgress, readStoredEvents } from './eventbase-store.js';
import { isListingWithPayload, rangesWithoutMemory } from './eventbase-window-record-core.js';
import { matchRecoveryWindows } from './recovery-windows.js';

export function checkCoverageTarget(settings, target) {
    const current = collectionInUse(settings).collection;
    if (settings.enabled === false || !current || current.isPaused || current.registryKey !== target.registryKey
        || target.chatId !== getCurrentChatId() || target.chatUUID !== getChatUUID()) {
        throw new Error('Chat, collection or backend changed or paused. Refresh coverage.');
    }
}

const OPENING_LENGTH = 90;

/**
 * The messages read that gave no memory, each run with how many words it holds and how it opens. The events are listed
 * now: the windows kept in memory (loadEventWindows) don't follow the events written or deleted since.
 * @returns {Promise<Array<{start: number, end: number, wordCount: number, opening: string}>|null>} null when the events
 *   can't be listed, which is no proof that there are none
 */
async function silentRanges(messages, hashes, { registryKey, collectionId }, settings) {
    // Taken before the listing: a run may store and mark a window while it goes.
    const isRead = messageReadCheckAsItStands(registryKey);
    let events;
    try {
        events = await readStoredEvents(collectionId, settings);
    } catch (error) {
        log.warn(`[EventBase] Could not list the events of ${registryKey}, to tell which messages gave none:`, error);
        return null;
    }
    if (!isListingWithPayload(events.map(metadata => ({ metadata })))) return null;
    return rangesWithoutMemory(hashes, isRead, events).map(({ start, end }) => {
        const texts = messages.slice(start, end + 1).map(message => wordsOf(message.mes));
        const opening = [messages[start].name, texts[0]].filter(Boolean).join(': ');
        return {
            start, end,
            wordCount: texts.reduce((sum, text) => sum + (text ? text.split(' ').length : 0), 0),
            opening: opening.length > OPENING_LENGTH ? `${opening.slice(0, OPENING_LENGTH).trimEnd()}…` : opening,
        };
    });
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
    const messages = storyMessages();
    const hashes = distinguishRepeats(messages).map(sourceMessageHashes);
    const silent = await silentRanges(messages, hashes, target, settings);
    checkCoverageTarget(settings, target);
    const unfinished = progress.unfinishedWindows ?? [];
    const windows = matchRecoveryWindows(hashes, unfinished, slice => isWindowAlreadyExtracted(slice, registryKey));
    return {
        ...target, name, windows, silent, total: hashes.length, incomplete: !listing.isRead,
        read: hashes.length - countUnreadMessages(hashes, registryKey),
        unmatched: unfinished.length - windows.length,
    };
}
