/**
 * ============================================================================
 * VECTFOX SETTINGS MIGRATION — EventBase's pointer into each collection's record
 * ============================================================================
 * SETTINGS MIGRATION CONVENTION: see settings-migration-connection-setting-names.js.
 *
 * THIS MIGRATION copies how far EventBase has read each chat, kept until now in
 * five stores keyed by the chat's UUID, into the record of each of the chat's
 * collections (`collections[<registry key>].eventbaseProgress`), so every
 * collection carries on where it was (§2.4 of InternalProject/Vectfox/plans/
 * executed/vectfox-multi-collection-per-chat.md):
 *   eventbase_vectorization_tip      → vectorizationTip
 *   eventbase_extracted_windows      → extractedWindows
 *   eventbase_unfinished_windows     → unfinishedWindows
 *   eventbase_autosync_start_marker  → autoSyncStartMarker
 *   eventbase_last_used_window_size  → windowSize
 * Each chat's entries go onto every EventBase and archive collection of this
 * account in the registry whose chat UUID, as parseCollectionId reads it, is
 * the entry's key, and whose record has no pointer yet. Of this account, as
 * isAccountCollection says (isCollectionOfAccount): discovery registers other
 * accounts' collections too, and a chat imported from another account shares
 * its chat UUID with that account's collections, whose reading the entries do
 * not tell. The
 * window size is the number of messages in the first window on the chat's record,
 * the size Vectorize read it with; the stored size only when the record holds no
 * window, and the Vectorize dialog's Window size when there is neither. An entry
 * whose UUID no collection of this account lists yet stays in its store: the registry can be incomplete
 * before discovery or while a backend is unreachable, so only a chat whose collection is found loses its old
 * record, and an emptied store is deleted. An empty registry leaves everything for the next start. A later
 * migration pass, once discovery has filled the registry, migrates the entries it kept; re-running once the
 * stores are gone does nothing. Covered by tests/settings-migration-eventbase-progress.test.js.
 * ============================================================================
 */

import { parseCollectionId, parseRegistryKey } from '../shared/collection-ids.js';

/** Each store of a chat's pointer, keyed by the chat's UUID, and the part of the pointer it becomes. */
export const EVENTBASE_PROGRESS_STORES = Object.freeze({
    eventbase_vectorization_tip: 'vectorizationTip',
    eventbase_extracted_windows: 'extractedWindows',
    eventbase_unfinished_windows: 'unfinishedWindows',
    eventbase_autosync_start_marker: 'autoSyncStartMarker',
    eventbase_last_used_window_size: 'windowSize',
});

/**
 * The chat UUID an EventBase or archive collection's ID holds, a registry entry being "backend:id" or a bare ID from
 * older versions; null for any other collection.
 */
const chatUUIDOf = registryKey => parseCollectionId(parseRegistryKey(registryKey).collectionId).chatUUID;

/** Whether a record holds any part of a pointer. */
const hasPointer = record => Boolean(record?.eventbaseProgress) && Object.keys(record.eventbaseProgress).length > 0;

/**
 * The pointer one chat's entries make: each store's entry under its part, the window size as the header says.
 *
 * @param {object} settings - extension_settings.vectfox
 * @param {string} chatUUID
 * @returns {object} The parts the chat's entries hold
 */
function pointerOfChat(settings, chatUUID) {
    const pointer = {};
    for (const [store, part] of Object.entries(EVENTBASE_PROGRESS_STORES)) {
        const value = settings[store]?.[chatUUID];
        if (value === undefined || value === null) continue;
        pointer[part] = Array.isArray(value) ? [...value] : value;
    }
    const [firstWindow] = Array.isArray(pointer.extractedWindows) ? pointer.extractedWindows : [];
    if (typeof firstWindow === 'string' && firstWindow) {
        pointer.windowSize = firstWindow.split(',').length;
    } else if (typeof pointer.windowSize !== 'number' && Number.isFinite(settings.eventbase_window_size)) {
        pointer.windowSize = settings.eventbase_window_size;
    }
    for (const part of ['extractedWindows', 'unfinishedWindows']) {
        if (Array.isArray(pointer[part]) && pointer[part].length === 0) delete pointer[part];
    }
    return pointer;
}

/**
 * Copy each chat's pointer from the five per-chat stores onto its collections' records, then delete the stores.
 * An entry whose chat has no collection in the registry yet is kept for a later pass, so an incomplete registry
 * never loses a chat's progress; only a store left empty by the migration is deleted. Idempotent: once the stores
 * are gone, a no-op.
 *
 * @param {object} settings - extension_settings.vectfox
 * @param {(registryKey: string) => boolean} isAccountCollection - Whether a registry entry is this account's collection
 * @returns {{migrated: number, chatCount: number, keptChatCount: number, storeCount: number, changed: boolean}} how many
 *   collections got a pointer, from how many chats' entries, how many chats' entries no collection of this account
 *   lists yet (kept in their stores), how many stores were deleted, and whether any store entry was removed
 */
export function migration_eventbase_progress_into_collections(settings, isAccountCollection) {
    const none = { migrated: 0, chatCount: 0, keptChatCount: 0, storeCount: 0, changed: false };
    if (!settings || typeof settings !== 'object') return none;
    const stores = Object.keys(EVENTBASE_PROGRESS_STORES).filter(store => Object.prototype.hasOwnProperty.call(settings, store));
    if (!stores.length) return none;

    const registry = Array.isArray(settings.vecttauri_collection_registry) ? settings.vecttauri_collection_registry : [];
    if (!registry.length) return none;

    const chatUUIDs = new Set();
    for (const store of stores) {
        const entries = settings[store];
        if (entries && typeof entries === 'object') for (const chatUUID of Object.keys(entries)) chatUUIDs.add(chatUUID);
    }

    const collectionsByChat = new Map();
    for (const registryKey of registry) {
        if (typeof registryKey !== 'string') continue;
        const chatUUID = chatUUIDOf(registryKey);
        if (!chatUUID || !chatUUIDs.has(chatUUID) || !isAccountCollection(registryKey)) continue;
        collectionsByChat.set(chatUUID, [...(collectionsByChat.get(chatUUID) ?? []), registryKey]);
    }

    if (!settings.collections || typeof settings.collections !== 'object') settings.collections = {};
    let migrated = 0;
    for (const [chatUUID, registryKeys] of collectionsByChat) {
        const pointer = pointerOfChat(settings, chatUUID);
        if (!Object.keys(pointer).length) continue;
        for (const registryKey of registryKeys) {
            const record = settings.collections[registryKey];
            if (hasPointer(record)) continue;
            settings.collections[registryKey] = { ...(record ?? {}), eventbaseProgress: structuredClone(pointer) };
            migrated += 1;
        }
    }

    // Remove only the entries of chats the registry matched; keep the others for a later pass, when discovery has
    // filled the registry. A store left empty is deleted.
    let storeCount = 0;
    let changed = false;
    const matchedChatUUIDs = new Set(collectionsByChat.keys());
    for (const store of stores) {
        const entries = settings[store];
        if (!entries || typeof entries !== 'object') {
            delete settings[store];
            storeCount += 1;
            changed = true;
            continue;
        }
        const kept = {};
        for (const [chatUUID, value] of Object.entries(entries)) {
            if (matchedChatUUIDs.has(chatUUID)) {
                changed = true;
                continue;
            }
            kept[chatUUID] = value;
        }
        if (Object.keys(kept).length === 0) {
            delete settings[store];
            storeCount += 1;
            changed = true;
        } else if (Object.keys(kept).length !== Object.keys(entries).length) {
            settings[store] = kept;
        }
    }
    return {
        migrated,
        chatCount: collectionsByChat.size,
        keptChatCount: chatUUIDs.size - matchedChatUUIDs.size,
        storeCount,
        changed,
    };
}
