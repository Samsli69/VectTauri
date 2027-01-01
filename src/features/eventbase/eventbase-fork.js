/**
 * ============================================================================
 * EVENTBASE FORK
 * ============================================================================
 * Gives a branch or checkpoint chat its own EventBase collection by copying the
 * parent chat's events for the messages both chats share — stored vectors and
 * all, so no LLM extraction and no re-embedding. Auto-sync then extracts only
 * the messages after the split point.
 *
 * Offered from the auto-sync checkbox when the chat has no collection of its
 * own (settings-panel.js). Matching and selection rules live in
 * eventbase-fork-core.js.
 * ============================================================================
 */

import { getCurrentChatId } from '../../sillytavern/chat.js';
import { storyMessages } from '../../shared/chat-messages.js';
import { getChatUUID, buildEventBaseCollectionId, buildRegistryKey, getRegistryBackend, parseCollectionId, parseRegistryKey, COLLECTION_PREFIXES } from '../../shared/collection-ids.js';
import {
    getCollectionListing,
    getCollectionMeta,
    registerCollection,
    isCollectionActiveHere,
    removeCollectionLock,
    setCollectionMeta,
    fetchPortableChunks,
    insertChunksWithVectors,
    getPinnedHashes,
    setEventsPinned,
} from '../collections/index.js';
import { deleteVectorItems, getSavedHashes } from '../vector-backend/index.js';
import { getModelFromSettings } from '../embedding/index.js';
import { branchParentChatId, sharedCollectionsLockedHere, useChatCollection } from './eventbase-chat-collections.js';
import { loadEventWindows, markWindowExtracted, setVectorizationTip, getCollectionWindowSize, setCollectionWindowSize, windowsReadOf, writeEventBaseProgress } from './eventbase-store.js';
import { windowFingerprint } from './eventbase-window-record-core.js';
import { sourceMessageHashes, distinguishRepeats } from './eventbase-message-hash.js';
import {
    measureSharedPrefix,
    rankForkSourcesFromWindowRecords,
    collectSourceMessageHashes,
    selectChunksBeforeSplit,
    toBranchChunk,
    branchChatIdAtActivation,
    findEmbeddingMismatch,
    summarizeCopiedWindows,
    windowsReadBeforeSplit,
    pinsCarriedToBranch,
} from './eventbase-fork-core.js';
import { invalidateCoreFactsCache } from '../../shared/core-facts-cache.js';
import { currentChatIdOf } from '../../shared/renamed-chat.js';
import { progressTracker } from '../../shared/progress-tracker.js';
import { log } from '../../sillytavern/log.js';

/**
 * @typedef {object} EventBaseForkSource
 * @property {'window-record'|'locked-collection'} origin - How the parent was identified
 * @property {string} collectionId - The parent's EventBase collection (bare ID)
 * @property {string} registryKey - Same collection, "backend:id" form
 * @property {number} sharedPrefixLength - Split point: messages shared with the parent
 * @property {number} chatMessageCount - Messages in this chat
 * @property {Array|null} chunks - The parent's chunks when already read (locked-collection origin)
 * @property {{chatId: string, chatUUID: string}} branch - The chat it was looked up for, the only one it may be copied into
 */

/**
 * Find the collection this chat can fork its EventBase from.
 *
 * Only branches and checkpoints qualify (branchParentChatId). First, of the current persona's EventBase collections of
 * other chats on the current backend, each one's events loaded once a page load (loadEventWindows), the one locked to
 * the parent chat whose windows read share the most of this chat's messages; when that finds nothing, each EventBase
 * collection of another chat locked to this chat, read and matched by its events' stored source hashes. A collection
 * holding the shared messages that is not locked to the parent chat is never copied from, and `problem` says so.
 *
 * @param {object} settings - extension_settings.vectfox
 * @returns {Promise<{source: EventBaseForkSource|null, problem: string|null}>} source null when nothing can be forked;
 *   problem: why, when another chat's collections hold the shared messages but none is locked to the parent chat
 */
export async function findEventBaseForkSource(settings) {
    const nothing = { source: null, problem: null };
    const parentChatId = branchParentChatId();
    if (!parentChatId) return nothing;

    const chatUUID = getChatUUID();
    const chatId = getCurrentChatId();
    if (!chatUUID || !chatId) return nothing;

    const messages = storyMessages();
    const branchHashes = distinguishRepeats(messages).map(sourceMessageHashes);
    const backend = getRegistryBackend(settings?.vector_backend);
    // An EventBase collection of a chat other than this one, its first or a later one.
    const isOtherChatsEventBase = collectionId => collectionId.startsWith(COLLECTION_PREFIXES.VECTFOX_EVENTBASE)
        && parseCollectionId(collectionId).chatUUID !== chatUUID;

    const candidates = getCollectionListing(settings)
        .filter(entry => entry.isOwn && entry.backend === backend && isOtherChatsEventBase(entry.collectionId))
        .map(entry => ({
            registryKey: entry.registryKey,
            collectionId: entry.collectionId,
            isLockedToParentChat: isCollectionActiveHere(entry.registryKey, { chatId: parentChatId }),
        }));
    // Each candidate's windows read: its record's and those its events show, which one it cannot read lacks.
    for (const candidate of candidates) {
        const eventWindows = await loadEventWindows(candidate.registryKey, settings);
        if (!eventWindows.isRead) log.warn(`[EventBase][fork] ${candidate.collectionId}: its events could not be read (${eventWindows.problem}), so only its record's windows rank it`);
        candidate.windowFingerprints = windowsReadOf(candidate.registryKey);
    }
    const [best] = rankForkSourcesFromWindowRecords(candidates.filter(candidate => candidate.isLockedToParentChat), branchHashes);
    if (best) {
        log.lifecycle(`[EventBase][fork] source from window record: ${best.collectionId}, shares ${best.sharedPrefixLength}/${messages.length} messages (${best.coveredWindowCount} windows)`);
        return {
            source: {
                origin: 'window-record',
                collectionId: best.collectionId,
                registryKey: best.registryKey,
                sharedPrefixLength: best.sharedPrefixLength,
                chatMessageCount: messages.length,
                chunks: null,
                branch: { chatId, chatUUID },
            },
            problem: null,
        };
    }

    for (const shared of sharedCollectionsLockedHere({ chatUUID, chatId }).otherChats) {
        const { backend: lockBackend, collectionId } = parseRegistryKey(shared.registryKey);
        if (lockBackend && lockBackend !== backend) continue;
        const chunks = await fetchPortableChunks(collectionId, settings);
        const sharedPrefixLength = measureSharedPrefix(branchHashes, collectSourceMessageHashes(chunks));
        const copyableCount = selectChunksBeforeSplit(chunks, sharedPrefixLength).length;
        log.verbose(`[EventBase][fork] locked collection ${collectionId}: shares ${sharedPrefixLength}/${messages.length} messages, ${copyableCount}/${chunks.length} events before the split`);
        if (copyableCount === 0) continue;
        return {
            source: {
                origin: 'locked-collection',
                collectionId,
                registryKey: buildRegistryKey(collectionId, backend),
                sharedPrefixLength,
                chatMessageCount: messages.length,
                chunks,
                branch: { chatId, chatUUID },
            },
            problem: null,
        };
    }

    log.lifecycle(`[EventBase][fork] no fork source for chat ${chatUUID} (${candidates.length} collection(s) on ${backend} searched by window record)`);
    // The parent's collections may hold this chat's history while none is in use there: that is not read, but said.
    const [notInUse] = rankForkSourcesFromWindowRecords(candidates, branchHashes);
    if (!notInUse) return nothing;
    return {
        source: null,
        problem: `Collections of another chat hold the first ${notInUse.sharedPrefixLength} messages of this branch, but none `
            + 'is in use in its parent chat, so nothing is forked. Open the parent chat and choose one in Collection in use here, '
            + 'on the AutoSync page, then turn auto-sync on here again.',
    };
}

/**
 * Copy the source's events for the shared messages into the branch's own
 * EventBase collection, then make that collection the chat's active one: locked
 * here, the source unlocked here (its later events belong to the parent's story),
 * and its pointer set from what was copied — the copied windows, the parent's windows read before the split (empty
 * ones included), and their tip — with the source collection's window size, so auto-sync resumes at the split point
 * without paying again for windows the parent already read.
 *
 * Shows the progress panel and can be stopped from it. The target must be empty before the copy starts; on failure or
 * stop after writing began, only the events this fork wrote are removed, never events the collection already held.
 *
 * @param {object} settings - extension_settings.vectfox
 * @param {EventBaseForkSource} source - From findEventBaseForkSource
 * @returns {Promise<{ collectionId: string, registryKey: string, eventCount: number, tip: number }>}
 * @throws {Error} When another chat than the source's branch is open, nothing can be copied, vectors are missing, the embedding
 *   model differs, the backend write fails, or the user stops it (AbortError).
 */
export async function forkEventBaseFromSource(settings, source) {
    // Another chat opened since would be written into, and lose its whole collection if the copy stops halfway.
    // A branch renamed since the source was looked up keeps its chat UUID: its live ID is the one to lock and unlock.
    const { chatId: lookedUpChatId, chatUUID } = source.branch;
    const openChatId = getCurrentChatId();
    if (!openChatId || getChatUUID() !== chatUUID) {
        throw new Error(`Another chat was opened, so nothing was forked. Open ${currentChatIdOf(lookedUpChatId)} and turn auto-sync on there again.`);
    }
    let chatId = openChatId;

    const targetCollectionId = buildEventBaseCollectionId(chatUUID, settings?.vector_backend);
    const targetRegistryKey = buildRegistryKey(targetCollectionId, settings);

    const abortController = new AbortController();
    const throwIfStopped = () => {
        if (abortController.signal.aborted) {
            throw Object.assign(new Error('Fork stopped by user'), { name: 'AbortError' });
        }
    };
    // The panel handle ties this fork's updates, Stop and verdict to its run: another run that took the panel since
    // keeps its own.
    const panel = progressTracker.show('Forking EventBase', 3, 'Steps', { unitLabel: 'Events' }) ?? progressTracker;
    panel.updateCurrentItem(targetCollectionId);
    panel.setCancelHandler(() => abortController.abort('user-stop'));

    let isCopyInProgress = false;
    let copiedChunks = [];
    try {
        panel.updateProgress(1, 'Reading parent events...');
        const sourceChunks = source.chunks ?? await fetchPortableChunks(source.collectionId, settings);
        copiedChunks = selectChunksBeforeSplit(sourceChunks, source.sharedPrefixLength)
            .map(chunk => toBranchChunk(chunk, chatUUID));
        // The parent's windows that ended before the split stay read in the branch, those that gave no event included:
        // the branch must not pay for reading them again, and the count of what is left to read starts after them. A
        // window straddling the split, or after it, is the parent's own story and is read in the branch.
        const parentWindows = windowsReadOf(source.registryKey);
        const branchMessageHashes = distinguishRepeats(storyMessages()).map(sourceMessageHashes);
        const { windows: readBeforeSplit, tip: windowsTip } = windowsReadBeforeSplit(parentWindows, branchMessageHashes, source.sharedPrefixLength);
        // A parent whose windows before the split all gave no events has nothing to copy, but those windows are still read:
        // the branch forks their read windows and tip, with an empty target collection. Only a split with neither events
        // nor read windows has nothing to fork.
        if (copiedChunks.length === 0 && readBeforeSplit.length === 0) {
            throw new Error(`${source.collectionId} has no events and no read windows before message ${source.sharedPrefixLength}, so nothing was forked`);
        }
        const missingVectorCount = copiedChunks.filter(c => !Array.isArray(c.vector) || c.vector.length === 0).length;
        if (missingVectorCount > 0) {
            throw new Error(`${missingVectorCount} of ${copiedChunks.length} parent events came back without vectors — cannot copy them without re-embedding`);
        }
        const embeddingMismatch = findEmbeddingMismatch(copiedChunks, {
            source: settings.embedding_provider,
            model: getModelFromSettings(settings),
        });
        if (embeddingMismatch) {
            throw new Error(`Parent events were embedded with ${embeddingMismatch.embeddingSource || '?'} / ${embeddingMismatch.embeddingModel || '?'}, but the current embedding is ${settings.embedding_provider} / ${getModelFromSettings(settings)}. Switch the embedding back, or vectorize this chat from scratch.`);
        }
        throwIfStopped();

        // A fork only fills an empty collection. Events already there belong to something else: writing over them, or
        // cleaning up a failed copy by what this fork wrote, would risk them. Prove the target empty before writing.
        let existingEvents;
        try {
            existingEvents = (await getSavedHashes(targetCollectionId, settings)).filter(hash => hash !== undefined && hash !== null);
        } catch (error) {
            throw new Error(`Could not check whether collection ${targetCollectionId} already holds events (${error.message}), so nothing was forked.`, { cause: error });
        }
        if (existingEvents.length > 0) {
            throw new Error(`Collection ${targetCollectionId} already holds ${existingEvents.length} event(s), so nothing was forked: a fork only fills an empty collection. Delete or empty that collection first, or vectorize this chat from scratch.`);
        }

        panel.updateChunks(copiedChunks.length);
        panel.updateProgress(2, copiedChunks.length > 0 ? `Copying ${copiedChunks.length} events...` : 'Marking the parent\'s read windows...');
        if (copiedChunks.length > 0) {
            isCopyInProgress = true;
            await insertChunksWithVectors(targetCollectionId, copiedChunks, settings, (done, total) => {
                panel.updateEmbeddingProgress(done, total);
            }, abortController.signal);
        }
        panel.updateProgress(3, 'Activating for this chat...');
        // A rename that landed while the copy ran moved its locks (followChatRenameOfCollections) and left its old
        // name behind: activate under the branch's current ID, and clear the parent's unlock under both names so no
        // lock stays on the old one whichever moment the rename fell in.
        const activeChatId = branchChatIdAtActivation({
            chatId, chatUUID, followedChatId: currentChatIdOf(chatId), openChatId: getCurrentChatId(), openChatUUID: getChatUUID(),
        });
        registerCollection(targetRegistryKey);
        const { storyEntityMerges, storyEntityHiddenNames, storyEntityDismissedMerges } = getCollectionMeta(source.registryKey);
        setCollectionMeta(targetRegistryKey, { scope: 'chat', storyEntityMerges, storyEntityHiddenNames, storyEntityDismissedMerges });
        // The copy does not go through insertEvents, so nothing pins its events: the branch keeps the parent's Core Facts.
        setEventsPinned(targetRegistryKey, pinsCarriedToBranch(getPinnedHashes(source.registryKey), copiedChunks), true);
        invalidateCoreFactsCache(targetCollectionId);
        // In use in the branch, its other own collections unlocked there; the parent's collection it copied is a
        // collection of another chat, unlocked below.
        useChatCollection(targetRegistryKey, { chatId: activeChatId });
        const parentLocks = new Set([
            ...sharedCollectionsLockedHere({ chatUUID, chatId: activeChatId }).otherChats,
            ...(activeChatId !== chatId ? sharedCollectionsLockedHere({ chatUUID, chatId }).otherChats : []),
        ]);
        for (const shared of parentLocks) {
            if (shared.collectionId !== source.collectionId) continue;
            removeCollectionLock(shared.registryKey, chatId);
            if (activeChatId !== chatId) removeCollectionLock(shared.registryKey, activeChatId);
        }

        const { tip: eventTip, sourceHashLists } = summarizeCopiedWindows(copiedChunks);
        const tip = Math.max(eventTip, windowsTip);
        const markedFingerprints = new Set();
        for (const sourceHashes of [...sourceHashLists, ...readBeforeSplit]) {
            const fingerprint = windowFingerprint(sourceHashes);
            if (markedFingerprints.has(fingerprint)) continue;
            markedFingerprints.add(fingerprint);
            markWindowExtracted(sourceHashes, targetRegistryKey);
        }
        setVectorizationTip(targetRegistryKey, tip);
        const sourceWindowSize = getCollectionWindowSize(source.registryKey);
        if (typeof sourceWindowSize === 'number') setCollectionWindowSize(targetRegistryKey, sourceWindowSize);
        // An empty target whose windows are read is a record to keep: hasNoEventsYet stops the next run's empty-collection
        // check from clearing the windows and tip the fork carried over, as it would a stale record.
        if (copiedChunks.length === 0) writeEventBaseProgress(targetRegistryKey, { hasNoEventsYet: true });

        isCopyInProgress = false;
        log.lifecycle(`[EventBase][fork] copied ${copiedChunks.length} event(s) from ${source.collectionId} into ${targetCollectionId}; tip=${tip}, split=${source.sharedPrefixLength}`);
        panel.complete(true, copiedChunks.length > 0 ? `Forked ${copiedChunks.length} events from the parent chat` : 'Forked the parent\'s read windows, with no events to copy');
        return { collectionId: targetCollectionId, registryKey: targetRegistryKey, eventCount: copiedChunks.length, tip };
    } catch (error) {
        if (isCopyInProgress) {
            try {
                // Only what this fork wrote: the target was proven empty before the copy, so every hash here is its
                // own, including a batch the host wrote in part before failing. A collection that held events of its
                // own was refused above and never reaches this cleanup.
                await deleteVectorItems(targetCollectionId, copiedChunks.map(chunk => chunk.hash), settings);
            } catch (cleanupError) {
                log.warn(`[EventBase][fork] cleanup of partially copied ${targetCollectionId} failed:`, cleanupError);
            }
        }
        const isStopped = error?.name === 'AbortError';
        if (!isStopped) panel.addError(error.message);
        panel.complete(false, isStopped ? 'Fork stopped' : 'Fork failed');
        throw error;
    } finally {
        panel.clearCancelHandler();
    }
}
