/**
 * Which collections a persona sees: the Database Browser's collection list and its Size page show the same ones, so
 * the Size Inspector never lists the ID or an entry preview of another account's collection. Every VectFox prefix is
 * persona-scoped (events, archived events and lorebooks, and the retired character and document ones for collections
 * start-up could not delete); a collection without a VectFox prefix is always kept. Ownership comes from the listing
 * getCollectionListing builds (the creatorHandle stamp, or the handle the ID names), so both pages judge with it.
 *
 * UI-only filter — not access control. The server still stores everything; a determined user could load another
 * persona's collection by knowing its ID. Real isolation lives at the plugin / Qdrant layer.
 */

import { COLLECTION_PREFIXES } from './collection-ids.js';

const PERSONA_SCOPED_PREFIXES = [
    COLLECTION_PREFIXES.VECTFOX_EVENTBASE,
    COLLECTION_PREFIXES.VECTFOX_ARCHIVE_EVENT,
    COLLECTION_PREFIXES.VECTFOX_LOREBOOK,
    COLLECTION_PREFIXES.VECTFOX_CHARACTER,
    COLLECTION_PREFIXES.VECTFOX_DOCUMENT,
];

/**
 * The collections the current persona sees: every non-VectFox collection, and each persona-scoped one the listing
 * marks as owned. With superadmin on, every collection is returned as it is.
 *
 * @param {object[]} collections - Entries as loadAllCollections gives them ({id, registryKey, backend, ...})
 * @param {Array<{registryKey: string, collectionId: string, isOwn: boolean}>} listing - getCollectionListing(settings)
 * @param {{superadmin?: boolean}} [options] - superadmin: skip the persona filter, as the Database Browser does
 * @returns {object[]}
 */
export function filterCollectionsByOwnership(collections, listing, { superadmin = false } = {}) {
    if (superadmin) return collections;
    const ownLookup = new Map();
    for (const entry of listing ?? []) {
        ownLookup.set(entry.registryKey, entry.isOwn);
        ownLookup.set(entry.collectionId, entry.isOwn);
    }
    return collections.filter((collection) => {
        const idLower = String(collection.id || '').toLowerCase();
        const isPersonaScoped = PERSONA_SCOPED_PREFIXES.some(prefix => idLower.startsWith(prefix.toLowerCase()));
        if (!isPersonaScoped) return true;
        const key = collection.registryKey || `${collection.backend}:${collection.id}`;
        return ownLookup.get(key) === true || ownLookup.get(collection.id) === true;
    });
}
