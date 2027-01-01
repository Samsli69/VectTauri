/**
 * ============================================================================
 * EVENTBASE FORK — pure logic
 * ============================================================================
 * A SillyTavern branch or checkpoint starts as a copy of its parent chat's first
 * messages but gets its own chat UUID, so it has no EventBase collection of its
 * own. Forking copies the parent's events for the shared messages into one.
 *
 * The parent is found by message content, not by chat file: every extracted
 * window is recorded as the hashes of its source messages (the window record in
 * each collection's pointer, and `source_message_hashes` on every stored event).
 * The parent is the collection whose recorded hashes match the longest run of this
 * chat's opening messages; that run's length is the split point. Only events whose source
 * window ends before the split point are copied — everything after it belongs to
 * the parent's own continuation.
 *
 * A branch message's hashes come from sourceMessageHashes (eventbase-message-hash.js): it matches the parent's under
 * any of them, so a parent read before messages were hashed by their words alone is found too. Chunks use the portable
 * shape from fetchPortableChunks (collection-export.js).
 * ============================================================================
 */

import { asMessageHashes, isMessageKnown } from './eventbase-message-hash.js';

/**
 * Length of the run of leading messages known under any of their hashes.
 *
 * @param {Array<number|string|string[]>} branchHashes - This chat's messages' hashes (sourceMessageHashes), in order
 * @param {Set<string>} knownHashes - Hashes recorded for the candidate parent (as strings)
 * @returns {number}
 */
export function measureSharedPrefix(branchHashes, knownHashes) {
    let length = 0;
    while (length < branchHashes.length && isMessageKnown(branchHashes[length], hash => knownHashes.has(hash))) length++;
    return length;
}

/**
 * Rank collections as fork sources for this chat by their window records: the windows
 * each has read, kept in its pointer.
 *
 * A candidate needs at least one recorded window made entirely of shared
 * messages — otherwise nothing before the split point was ever extracted. This
 * also rules out unrelated chats of the same character, which typically share
 * only the greeting.
 *
 * @param {Array<{ registryKey: string, collectionId: string, windowFingerprints: string[], isLockedToParentChat: boolean }>} candidates -
 *   Collections of other chats, each with its window record (each fingerprint the window's source hashes, sorted,
 *   comma-joined) and whether it is locked to the branch's parent chat
 * @param {Array<number|string|string[]>} branchHashes - This chat's messages' hashes (sourceMessageHashes), in order
 * @returns {Array<{ registryKey: string, collectionId: string, sharedPrefixLength: number, coveredWindowCount: number }>}
 *   Longest shared prefix first; of two that share as many messages, the one locked to the parent chat, then the one
 *   with more covered windows.
 */
export function rankForkSourcesFromWindowRecords(candidates, branchHashes) {
    const ranked = [];
    for (const { registryKey, collectionId, windowFingerprints, isLockedToParentChat } of candidates) {
        if (!Array.isArray(windowFingerprints)) continue;
        const windows = windowFingerprints.map(fingerprint => String(fingerprint).split(','));
        const sharedPrefixLength = measureSharedPrefix(branchHashes, new Set(windows.flat()));
        if (sharedPrefixLength === 0) continue;
        const prefixHashes = new Set(branchHashes.slice(0, sharedPrefixLength).flatMap(asMessageHashes));
        const coveredWindowCount = windows.filter(window => window.every(hash => prefixHashes.has(hash))).length;
        if (coveredWindowCount === 0) continue;
        ranked.push({ registryKey, collectionId, sharedPrefixLength, coveredWindowCount, isLockedToParentChat: Boolean(isLockedToParentChat) });
    }
    ranked.sort((a, b) => (b.sharedPrefixLength - a.sharedPrefixLength)
        || (Number(b.isLockedToParentChat) - Number(a.isLockedToParentChat))
        || (b.coveredWindowCount - a.coveredWindowCount));
    return ranked.map(({ registryKey, collectionId, sharedPrefixLength, coveredWindowCount }) =>
        ({ registryKey, collectionId, sharedPrefixLength, coveredWindowCount }));
}

/**
 * Every source message hash stored on a collection's events, as strings — the
 * known-hash set when the parent is identified from a collection rather than the
 * local window record.
 *
 * @param {Array<{ metadata?: object }>} chunks
 * @returns {Set<string>}
 */
export function collectSourceMessageHashes(chunks) {
    const hashes = new Set();
    for (const chunk of chunks) {
        const sourceHashes = chunk.metadata?.source_message_hashes;
        if (!Array.isArray(sourceHashes)) continue;
        for (const hash of sourceHashes) hashes.add(String(hash));
    }
    return hashes;
}

/**
 * Events whose source window ends before the split point. Events edited in the
 * parent after extraction are kept: the parent still uses them for the same
 * messages. Chunks without a numeric `source_window_end` are not events of a
 * chat window and are dropped.
 *
 * @param {Array<{ metadata?: object }>} chunks
 * @param {number} splitPoint - First message index NOT shared with the parent
 * @returns {Array}
 */
export function selectChunksBeforeSplit(chunks, splitPoint) {
    return chunks.filter(chunk => {
        const windowEnd = chunk.metadata?.source_window_end;
        return typeof windowEnd === 'number' && windowEnd < splitPoint;
    });
}

/**
 * The copy of a parent event stored in the branch's collection: the same point
 * (hash, text, vector) with `chat_uuid` set to the branch.
 *
 * @param {{ metadata?: object }} chunk
 * @param {string} branchChatUUID
 * @returns {object}
 */
export function toBranchChunk(chunk, branchChatUUID) {
    return { ...chunk, metadata: { ...chunk.metadata, chat_uuid: branchChatUUID } };
}

/**
 * The parent's Core Facts pins a branch keeps: those of the events it copied. A copied event keeps its hash, which
 * is what a pin names.
 *
 * @param {(number|string)[]} parentPins - The parent collection's pinned hashes
 * @param {Array<{ hash: number|string }>} copiedChunks
 * @returns {number[]}
 */
export function pinsCarriedToBranch(parentPins, copiedChunks) {
    const copied = new Set(copiedChunks.map(chunk => String(chunk.hash)));
    return (parentPins ?? []).filter(hash => copied.has(String(hash))).map(Number);
}

/**
 * The chat ID a fork's locks and parent unlock belong to when it activates its collection. A branch renamed while the
 * copy ran has a new chat ID (CHAT_RENAMED): while the branch is still the open chat, that live ID is the name it has
 * now; when another chat is open by then, the rename the page load followed gives it; else the ID it started with.
 *
 * @param {{chatId: string, chatUUID: string, followedChatId?: string, openChatId?: string|null, openChatUUID?: string|null}} names -
 *   chatId: the branch's ID when the fork started; chatUUID: the branch's UUID; followedChatId: currentChatIdOf(chatId);
 *   openChatId/openChatUUID: the chat open now
 * @returns {string}
 */
export function branchChatIdAtActivation({ chatId, chatUUID, followedChatId = chatId, openChatId = null, openChatUUID = null }) {
    if (openChatUUID && openChatUUID === chatUUID && openChatId) return String(openChatId);
    return String(followedChatId || chatId);
}

/**
 * First chunk embedded with a different provider or model than the current
 * settings, or null. Fields absent from a chunk's payload are not compared.
 *
 * @param {Array<{ metadata?: object }>} chunks
 * @param {{ source?: string, model?: string }} current
 * @returns {{ embeddingSource?: string, embeddingModel?: string } | null}
 */
export function findEmbeddingMismatch(chunks, { source, model }) {
    for (const chunk of chunks) {
        const { embeddingSource, embeddingModel } = chunk.metadata || {};
        const isSourceDifferent = Boolean(embeddingSource && source && embeddingSource !== source);
        const isModelDifferent = Boolean(embeddingModel && model && embeddingModel !== model);
        if (isSourceDifferent || isModelDifferent) return { embeddingSource, embeddingModel };
    }
    return null;
}

/**
 * Extraction bookkeeping the branch inherits from the copied events: the
 * vectorization tip (one past the last covered message) and each copied
 * window's source hashes, for the branch's window record.
 *
 * @param {Array<{ metadata?: object }>} chunks
 * @returns {{ tip: number, sourceHashLists: Array<Array<number|string>> }}
 */
export function summarizeCopiedWindows(chunks) {
    let maxWindowEnd = -1;
    const sourceHashLists = [];
    for (const chunk of chunks) {
        const { source_window_end: windowEnd, source_message_hashes: sourceHashes } = chunk.metadata || {};
        if (typeof windowEnd === 'number' && windowEnd > maxWindowEnd) maxWindowEnd = windowEnd;
        if (Array.isArray(sourceHashes) && sourceHashes.length > 0) sourceHashLists.push(sourceHashes);
    }
    return { tip: maxWindowEnd + 1, sourceHashLists };
}

/**
 * The parent's read windows that lie wholly inside the shared prefix of the branch, as hash lists to mark read in the
 * branch, and the first message after the last of them.
 *
 * A parent window whose messages all appear among the branch's first `splitPoint` messages was read in the parent and
 * ends before the split, so the branch need not read it again even when it gave no event (or its events are not
 * copied): its messages are known and no event is missing. A window holding any message past the split is the parent's
 * own continuation or straddles the split, and the branch reads it itself. Windows the copied events already show are
 * returned too; marking a window twice is a no-op, and the caller cannot know which of the parent's record windows
 * gave events.
 *
 * @param {string[]} parentWindows - The parent's window record fingerprints (windowsReadOf)
 * @param {Array<number|string|Array<number|string>>} branchMessageHashes - Each branch message's hashes, in story order
 * @param {number} splitPoint - First message index not shared with the parent
 * @returns {{windows: string[][], tip: number}} windows: each parent window's hashes; tip: one past the last message
 *   the copied windows cover, 0 with none
 */
export function windowsReadBeforeSplit(parentWindows, branchMessageHashes, splitPoint) {
    const hashesList = Array.isArray(branchMessageHashes) ? branchMessageHashes : [];
    const shared = Math.max(0, Math.min(Number.isInteger(splitPoint) ? splitPoint : 0, hashesList.length));
    const placeByHash = new Map();
    for (let place = 0; place < shared; place++) {
        for (const hash of asMessageHashes(hashesList[place])) {
            if (!placeByHash.has(hash)) placeByHash.set(hash, place);
        }
    }
    const windows = [];
    let tip = 0;
    for (const fingerprint of new Set(parentWindows ?? [])) {
        const hashes = String(fingerprint ?? '').split(',').filter(Boolean).sort();
        if (!hashes.length) continue;
        const places = hashes.map(hash => placeByHash.get(hash));
        if (places.some(place => place === undefined)) continue;
        windows.push(hashes);
        tip = Math.max(tip, Math.max(...places) + 1);
    }
    return { windows, tip };
}
