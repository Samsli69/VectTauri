/**
 * ============================================================================
 * EVENTBASE FORK
 * ============================================================================
 * Gives a chat its own EventBase collection by copying the events another chat's collection holds of the same messages:
 * a branch's or a checkpoint's from its parent chat, or those of another chat's collection the user locked to this
 * chat, which replies read and nothing here may write. The stored vectors are copied too, so there is no LLM
 * extraction and no re-embedding. Auto-sync then extracts only the messages after the last one copied.
 *
 * Offered from the auto-sync switch while the chat has no collection of its own in use (settings-panel.js). Which
 * events are this chat's, and the question's words, are eventbase-fork-core.js's.
 * ============================================================================
 */

import { getCurrentChatId } from '../../sillytavern/chat.js';
import { storyMessages } from '../../shared/chat-messages.js';
import { getChatUUID, buildRegistryKey, getRegistryBackend, parseRegistryKey } from '../../shared/collection-ids.js';
import {
    collectionNameOf,
    deleteCollection,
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
import {
    NOT_IN_USE_REASON, branchParentChatId, collectionInUse, isOtherChatsCollection, nextChatCollection, resolveEventBaseRunTarget,
    sharedCollectionsLockedHere, useChatCollection,
} from './eventbase-chat-collections.js';
import {
    loadEventWindows, markWindowExtracted, readEventBaseProgress, readStoredEvents, setVectorizationTip, getCollectionWindowSize,
    setCollectionWindowSize, windowsReadOf, writeEventBaseProgress,
} from './eventbase-store.js';
import {
    branchChatIdAtActivation, findEmbeddingMismatch, hasWindowsOfStory, matchCollectionToChat, pinsCarriedToBranch, toChunkOfChat,
} from './eventbase-fork-core.js';
import { isListingWithPayload } from './eventbase-window-record-core.js';
import { sourceMessageHashes, distinguishRepeats } from './eventbase-message-hash.js';
import { invalidateCoreFactsCache } from '../../shared/core-facts-cache.js';
import { currentChatIdOf } from '../../shared/renamed-chat.js';
import { progressTracker } from '../../shared/progress-tracker.js';
import { log } from '../../sillytavern/log.js';

/**
 * @typedef {object} EventBaseForkSource
 * @property {string} chatId - The chat the events are copied for
 * @property {string} collectionId - The collection they are copied from (bare ID)
 * @property {string} registryKey - Same collection, "backend:id" form
 * @property {string} name - Same collection, by its name
 * @property {boolean} isParentChats - It is in use in the chat this one was branched from
 * @property {boolean} isLockedHere - It is locked to this chat, which a copy undoes
 * @property {boolean} hasOwnCollections - This chat has collections of its own, none in use
 * @property {number} eventCount - Events it holds
 * @property {number} matchedEventCount - Those that are this chat's, which a copy takes
 * @property {number} olderUnreadCount - Messages of this chat before the last one copied that a copy leaves unread
 * @property {number} newerUnreadCount - Messages of this chat after it
 */

/** The windows a collection's record holds. */
const recordWindowsOf = registryKey => readEventBaseProgress(registryKey).extractedWindows ?? [];

/** The branch UUID each source was looked up for, so a source object stays exactly what its fields say. */
const sourceChatUUIDs = new WeakMap();

/**
 * Find the collection of another chat whose events this chat can copy, while it has none of its own in use: of those
 * the user locked to this chat, and, for a branch or a checkpoint with no collection of its own (branchParentChatId),
 * the current persona's in use in its parent chat, the one with the most events that are this chat's too
 * (matchCollectionToChat). All on the current backend, each one's events listed once, without their vectors.
 *
 * With several of its own collections locked to it, the chat has one of those to choose, so nothing is looked for. A
 * branch's history held only by collections neither in use in its parent chat nor locked here is never copied, and
 * `problem` says so.
 *
 * A parent whose read windows hold this chat's story but gave no event is still a source: its read windows are
 * carried over, with nothing to copy.
 *
 * @param {object} settings - extension_settings.vecttauri
 * @returns {Promise<{source: EventBaseForkSource|null, problem: string|null}>} source null when nothing can be copied;
 *   problem: why, when another chat's collection holds a branch's messages but may not be copied from
 * @throws {Error} When nothing that could be read matches and a collection could not be read, so a chat whose events
 *   are there is never sent to read them all again
 */
export async function findEventBaseForkSource(settings) {
    const nothing = { source: null, problem: null };
    const chatUUID = getChatUUID();
    const chatId = getCurrentChatId();
    if (!chatUUID || !chatId) return nothing;
    const inUse = collectionInUse(settings, { chatUUID, chatId });
    if (inUse.collection || inUse.reason === NOT_IN_USE_REASON.SEVERAL_IN_USE) return nothing;
    const hasOwnCollections = inUse.collections.length > 0;

    const messages = distinguishRepeats(storyMessages());
    const backend = getRegistryBackend(settings?.vector_backend);
    const lockedHere = sharedCollectionsLockedHere({ chatUUID, chatId }).otherChats
        .filter(({ registryKey }) => [backend, null, undefined].includes(parseRegistryKey(registryKey).backend))
        .map(({ collectionId }) => ({ collectionId, registryKey: buildRegistryKey(collectionId, backend) }));
    const isLockedHere = registryKey => lockedHere.some(collection => collection.registryKey === registryKey);

    const parentChatId = hasOwnCollections ? null : branchParentChatId();
    const otherChats = parentChatId
        ? getCollectionListing(settings)
            .filter(entry => entry.isOwn && entry.backend === backend && isOtherChatsCollection(entry.collectionId, chatUUID))
            .map(({ collectionId, registryKey }) => ({ collectionId, registryKey }))
        : [];
    const isInUseInParentChat = ({ registryKey }) => isCollectionActiveHere(registryKey, { chatId: parentChatId });
    const parentChats = otherChats.filter(isInUseInParentChat);
    const candidates = [
        ...parentChats.map(collection => ({ ...collection, isParentChats: true })),
        ...lockedHere.filter(({ registryKey }) => !parentChats.some(collection => collection.registryKey === registryKey))
            .map(collection => ({ ...collection, isParentChats: false })),
    ];

    let best = null;
    let bestScore = 0;
    let unread = null;
    for (const candidate of candidates) {
        const { collectionId, registryKey } = candidate;
        let events;
        try {
            events = await readStoredEvents(collectionId, settings);
        } catch (error) {
            log.warn(`[EventBase][fork] ${collectionId}: its events could not be read, so it is not compared with this chat:`, error);
            unread ??= { name: collectionNameOf(registryKey), error };
            continue;
        }
        // A listing without the events' payload (hashes alone) cannot prove which events are this chat's: its record's
        // windows were read from it, but fetching the events back to copy them would fail.
        if (!isListingWithPayload(events.map(metadata => ({ metadata })))) {
            log.verbose(`[EventBase][fork] ${collectionId}: its events came back without their payload, so it is not compared with this chat`);
            continue;
        }
        const match = matchCollectionToChat({ events, recordWindows: recordWindowsOf(registryKey) }, messages);
        const matchedEventCount = match.placeByEvent.size;
        // A story of this chat's: matched events with a message of the user's in one, or, when every window read
        // came back with no event, read windows that hold the user's story and no event to compare.
        const isStory = match.isSameStory || (matchedEventCount === 0 && hasWindowsOfStory(match.windows, messages));
        const score = matchedEventCount > 0 ? matchedEventCount : match.windows.length;
        log.verbose(`[EventBase][fork] ${collectionId}: ${matchedEventCount} of ${events.length} event(s) match this chat's ${messages.length} messages, ${match.movedEventCount} at another place${isStory ? '' : ', none holding a message of the user\'s'}`);
        if (!isStory || score <= bestScore) continue;
        bestScore = score;        best = {
            ...candidate,
            chatId,
            name: collectionNameOf(registryKey),
            isLockedHere: isLockedHere(registryKey),
            hasOwnCollections,
            eventCount: events.length,
            matchedEventCount,
            olderUnreadCount: match.olderUnreadCount,
            newerUnreadCount: match.newerUnreadCount,
        };
    }
    if (best) {
        log.lifecycle(`[EventBase][fork] source: ${best.collectionId}, ${best.matchedEventCount} of ${best.eventCount} event(s) match`);
        sourceChatUUIDs.set(best, chatUUID);
        return { source: best, problem: null };
    }
    if (unread) {
        throw new Error(`The events of "${unread.name}" could not be read, so VectFox can't tell whether they match this chat: ${unread.error?.message ?? unread.error}`, { cause: unread.error });
    }

    log.lifecycle(`[EventBase][fork] no source for chat ${chatUUID} (${candidates.length} collection(s) on ${backend} compared)`);
    // Other collections may hold a branch's history while none is in use in its parent chat: not copied, but said.
    for (const { collectionId, registryKey } of otherChats) {
        if (candidates.some(candidate => candidate.registryKey === registryKey)) continue;
        const eventWindows = await loadEventWindows(registryKey, settings);
        if (!eventWindows.isRead) log.warn(`[EventBase][fork] ${collectionId}: its events could not be read (${eventWindows.problem}), so only its record's windows are compared`);
        if (!hasWindowsOfStory(windowsReadOf(registryKey), messages)) continue;
        return {
            source: null,
            problem: `"${collectionNameOf(registryKey)}" holds messages of this branch, but it isn't in use in the parent chat, so nothing is copied. `
                + 'Open the parent chat and choose it in Collection in use here, on the AutoSync page, or lock it to this chat in the '
                + 'Database Browser. Then turn auto-sync on here again.',
        };
    }
    return nothing;
}

/**
 * Copy the source's events that are this chat's too into a collection of this chat's own: its first, or its next while
 * it has some already. Then put that collection in use here, the source unlocked here, and set its pointer from what
 * was copied: the windows read, the tip after the last message an event holds, and the source collection's window size,
 * so auto-sync goes on from there. An event whose messages stand at another place here takes that place's numbers. The
 * source keeps its events and its other locks. *
 * Which events are copied is worked out again from the events as they are read with their vectors, and the target is
 * proven empty before writing. Shows the progress panel and can be stopped from it. On failure or stop during the
 * copy, the events written are removed and the new collection's registry entry with them.
 *
 * @param {object} settings - extension_settings.vecttauri
 * @param {EventBaseForkSource} source - From findEventBaseForkSource
 * @returns {Promise<{ collectionId: string, registryKey: string, eventCount: number, tip: number }>}
 * @throws {Error} When another chat than the source's branch is open, a collection is in use here by now, nothing can
 *   be copied, vectors are missing, the embedding model differs, the backend write fails, or the user stops it (AbortError).
 */
export async function forkEventBaseFromSource(settings, source) {
    // Another chat opened since would be written into, and lose its whole collection if the copy stops halfway.
    // A branch renamed since the source was looked up keeps its chat UUID: its live ID is the one to lock and unlock.
    const lookedUpChatId = source.chatId;
    const lookedUpChatUUID = sourceChatUUIDs.get(source);
    const openChatId = getCurrentChatId();
    const openChatUUID = getChatUUID();
    const isSameBranch = lookedUpChatUUID ? openChatUUID === lookedUpChatUUID : openChatId === lookedUpChatId;
    if (!openChatId || !isSameBranch) {
        throw new Error(`Another chat was opened, so nothing was forked. Open ${currentChatIdOf(lookedUpChatId)} and turn auto-sync on there again.`);
    }
    const chatId = openChatId;
    const chatUUID = openChatUUID;

    const inUse = collectionInUse(settings, { chatUUID, chatId });
    if (inUse.collection) throw new Error(`"${inUse.collection.name}" is in use in this chat by now, so nothing was copied`);
    const target = inUse.collections.length ? nextChatCollection(settings) : resolveEventBaseRunTarget(settings, chatUUID);
    // The chat as it is now: another one may be opened while the copy runs.
    const messages = distinguishRepeats(storyMessages());

    const abortController = new AbortController();
    const throwIfStopped = () => {
        if (abortController.signal.aborted) {
            throw Object.assign(new Error('Fork stopped by user'), { name: 'AbortError' });
        }
    };
    // The panel handle ties this fork's updates, Stop and verdict to its run: another run that took the panel since
    // keeps its own.
    const panel = progressTracker.show('Forking EventBase', 3, 'Steps', { unitLabel: 'Events' }) ?? progressTracker;
    panel.updateCurrentItem(target.collectionId);
    panel.setCancelHandler(() => abortController.abort('user-stop'));

    let isCopyInProgress = false;
    let copiedChunks = [];
    try {
        panel.updateProgress(1, 'Reading parent events...');
        const sourceChunks = await fetchPortableChunks(source.collectionId, settings);
        const { placeByEvent, movedEventCount, windows, tip: matchedTip } = matchCollectionToChat({
            events: sourceChunks.map(chunk => chunk.metadata),
            recordWindows: recordWindowsOf(source.registryKey),
        }, messages);
        copiedChunks = sourceChunks.filter(chunk => placeByEvent.has(chunk.metadata))
            .map(chunk => toChunkOfChat(chunk, { chatUUID, place: placeByEvent.get(chunk.metadata) }));
        // The windows a copy counts as read: those of the events that match and those read with no event found, whose
        // messages stand in this chat. The tip goes past the last message any of them covers.
        const readHashes = windows.map(fingerprint => String(fingerprint).split(','));
        const placeByHash = new Map();
        messages.forEach((message, place) => {
            for (const hash of sourceMessageHashes(message)) {
                const key = String(hash);
                if (!placeByHash.has(key)) placeByHash.set(key, place);
            }
        });
        const windowsTip = readHashes.reduce((furthest, hashes) => Math.max(furthest, ...hashes.map(hash => (placeByHash.get(String(hash)) ?? -1) + 1)), 0);
        const tip = Math.max(matchedTip, windowsTip);
        // A parent whose shared windows all gave no events has nothing to copy, but those windows are still read: the
        // fork carries their read windows and tip, with an empty target collection. Only a fork with neither events
        // nor read windows has nothing to fork.
        if (copiedChunks.length === 0 && readHashes.length === 0) {
            throw new Error(`"${source.name}" has no events that match this chat and no read windows to carry over, so nothing was forked`);        }
        const missingVectorCount = copiedChunks.filter(c => !Array.isArray(c.vector) || c.vector.length === 0).length;
        if (missingVectorCount > 0) {
            throw new Error(`${missingVectorCount} of ${copiedChunks.length} events came back without vectors — cannot copy them without re-embedding`);
        }
        const embeddingMismatch = findEmbeddingMismatch(copiedChunks, {
            source: settings.embedding_provider,
            model: getModelFromSettings(settings),
        });
        if (embeddingMismatch) {
            throw new Error(`The events were embedded with ${embeddingMismatch.embeddingSource || '?'} / ${embeddingMismatch.embeddingModel || '?'}, but the current embedding is ${settings.embedding_provider} / ${getModelFromSettings(settings)}. Switch the embedding back, or vectorize this chat from scratch.`);
        }
        throwIfStopped();

        // A fork only fills an empty collection. Events already there belong to something else: writing over them, or
        // cleaning up a failed copy by what this fork wrote, would risk them. Prove the target empty before writing.
        let existingEvents;
        try {
            existingEvents = (await getSavedHashes(target.collectionId, settings)).filter(hash => hash !== undefined && hash !== null);
        } catch (error) {
            throw new Error(`Could not check whether collection ${target.collectionId} already holds events (${error.message}), so nothing was forked.`, { cause: error });
        }
        if (existingEvents.length > 0) {
            throw new Error(`Collection ${target.collectionId} already holds ${existingEvents.length} event(s), so nothing was forked: a fork only fills an empty collection. Delete or empty that collection first, or vectorize this chat from scratch.`);
        }

        panel.updateChunks(copiedChunks.length);
        panel.updateProgress(2, copiedChunks.length > 0 ? `Copying ${copiedChunks.length} events...` : 'Marking the read windows...');
        if (copiedChunks.length > 0) {
            isCopyInProgress = true;
            await insertChunksWithVectors(target.collectionId, copiedChunks, settings, (done, total) => {
                panel.updateEmbeddingProgress(done, total);
            }, abortController.signal);
        }
        panel.updateProgress(3, 'Activating for this chat...');
        // A rename that landed while the copy ran moved its locks (followChatRenameOfCollections) and left its old
        // name behind: activate under the branch's current ID, and clear the source's unlock under both names so no
        // lock stays on the old one whichever moment the rename fell in.
        const activeChatId = branchChatIdAtActivation({
            chatId, chatUUID, followedChatId: currentChatIdOf(chatId), openChatId: getCurrentChatId(), openChatUUID: getChatUUID(),
        });
        registerCollection(target.registryKey);
        const { storyEntityMerges, storyEntityHiddenNames, storyEntityDismissedMerges } = getCollectionMeta(source.registryKey);
        setCollectionMeta(target.registryKey, {
            scope: 'chat', storyEntityMerges, storyEntityHiddenNames, storyEntityDismissedMerges,
            ...(target.name ? { displayName: target.name } : {}),
        });
        // The copy does not go through insertEvents, so nothing pins its events: the branch keeps the parent's Core Facts.
        setEventsPinned(target.registryKey, pinsCarriedToBranch(getPinnedHashes(source.registryKey), copiedChunks), true);
        invalidateCoreFactsCache(target.collectionId);
        // In use in the branch, its other own collections unlocked there; the source, a collection of another chat, is
        // unlocked below, as a reply would read each copied event twice.
        useChatCollection(target.registryKey, { chatId: activeChatId });
        const sourceLocks = new Set([
            ...sharedCollectionsLockedHere({ chatUUID, chatId: activeChatId }).otherChats,
            ...(activeChatId !== chatId ? sharedCollectionsLockedHere({ chatUUID, chatId }).otherChats : []),
        ]);
        for (const shared of sourceLocks) {
            if (shared.collectionId !== source.collectionId) continue;
            removeCollectionLock(shared.registryKey, chatId);
            if (activeChatId !== chatId) removeCollectionLock(shared.registryKey, activeChatId);
        }

        const markedFingerprints = new Set();
        for (const hashes of readHashes) {
            const fingerprint = hashes.join(',');
            if (markedFingerprints.has(fingerprint)) continue;
            markedFingerprints.add(fingerprint);
            markWindowExtracted(hashes, target.registryKey);
        }
        setVectorizationTip(target.registryKey, tip);
        const sourceWindowSize = getCollectionWindowSize(source.registryKey);
        if (typeof sourceWindowSize === 'number') setCollectionWindowSize(target.registryKey, sourceWindowSize);
        // An empty target whose windows are read is a record to keep: hasNoEventsYet stops the next run's empty-collection
        // check from clearing the windows and tip the fork carried over, as it would a stale record.
        if (copiedChunks.length === 0) writeEventBaseProgress(target.registryKey, { hasNoEventsYet: true });

        isCopyInProgress = false;
        log.lifecycle(`[EventBase][fork] copied ${copiedChunks.length} of ${sourceChunks.length} event(s) from ${source.collectionId} into ${target.collectionId}, ${movedEventCount} renumbered to this chat's messages; tip=${tip} of ${messages.length} messages`);
        panel.complete(true, copiedChunks.length > 0 ? `Forked ${copiedChunks.length} events from the parent chat` : 'Forked the read windows, with no events to copy');        return { collectionId: target.collectionId, registryKey: target.registryKey, eventCount: copiedChunks.length, tip };
    } catch (error) {
        if (isCopyInProgress) {
            try {
                // Only what this fork wrote: the target was proven empty before the copy, so every hash here is its
                // own, including a batch the host wrote in part before failing. A collection that held events of its
                // own was refused above and never reaches this cleanup.
                await deleteVectorItems(target.collectionId, copiedChunks.map(chunk => chunk.hash), settings);
            } catch (cleanupError) {
                log.warn(`[EventBase][fork] cleanup of partially copied ${target.collectionId} failed:`, cleanupError);
            }
            try {
                // Deleted whole, its registry entry too, which the first batch written may have made: an empty collection
                // left there would count as one of the chat's own and hide the copy the next time.
                const deleted = await deleteCollection(target.collectionId, settings, target.registryKey);
                if (deleted && !deleted.success) log.warn(`[EventBase][fork] the partly copied ${target.collectionId} was not fully deleted: ${deleted.errors?.join('; ')}`);
            } catch (deleteError) {
                log.warn(`[EventBase][fork] deleting the partly copied ${target.collectionId} failed:`, deleteError);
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
