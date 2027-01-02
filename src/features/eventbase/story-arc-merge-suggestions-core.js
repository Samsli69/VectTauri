/**
 * ============================================================================
 * STORY ARC MERGE SUGGESTIONS
 * ============================================================================
 * The pairs of names a popup offers to merge after an EventBase run: a name each of
 * whose parts is a part of exactly one longer name, as "Chisa" of "Chisa Yukizome".
 * A word rule, no LLM: free and instant, and it never finds a nickname. A name that
 * fits two longer names, as a family name two people share, is never offered. The
 * user merges a pair, or refuses it for good (dismissedPairKey).
 *
 * Pure: no host imports.
 * ============================================================================
 */

import { NAME_PART_SEPARATORS, isHiddenEntityName } from './story-arc-entity-core.js';

/** The most pairs one popup offers. */
export const MAX_MERGE_SUGGESTIONS = 5;

const partsOf = (name) => name.split(NAME_PART_SEPARATORS).map(part => part.toLowerCase()).filter(Boolean);
const lower = (name) => String(name).trim().toLowerCase();

/**
 * The key a refused pair is stored under: the same for both orders and any case.
 * @param {string} nameA
 * @param {string} nameB
 * @returns {string}
 */
export function dismissedPairKey(nameA, nameB) {
    return [lower(nameA), lower(nameB)].sort().join('\u0000');
}

/**
 * The pairs to offer, most named first, at most MAX_MERGE_SUGGESTIONS. A short name pairs with the one entity whose
 * names hold a longer name made of its parts; entities count by every name, merged and hidden ones included, so a
 * family name two people share is never offered once one of them is merged or hidden. A pair with a hidden name in
 * it is never offered. The kept name is the one more events use; a tie keeps the longer name.
 *
 * @param {{name: string, otherNames: string[], eventCount: number}[]} rows - From listEntities, hidden rows included
 * @param {Record<string, string[]>} merges
 * @param {string[]} dismissedPairs - dismissedPairKey of each refused pair
 * @param {string[]} [hiddenNames] - The names the Entity tab hides
 * @returns {{keptName: string, otherName: string, keptCount: number, otherCount: number}[]}
 */
export function findMergeSuggestions(rows, merges, dismissedPairs, hiddenNames = []) {
    const entityOf = new Map();
    for (const [kept, others] of Object.entries(merges ?? {})) {
        for (const name of [kept, ...others]) entityOf.set(lower(name), lower(kept));
    }
    const isOneEntity = (a, b) => (entityOf.get(lower(a)) ?? lower(a)) === (entityOf.get(lower(b)) ?? lower(b));
    const refused = new Set(dismissedPairs ?? []);
    const entities = rows
        .map(each => ({ ...each, isHidden: isHiddenEntityName(hiddenNames, each.name), nameParts: [each.name, ...(each.otherNames ?? [])].map(partsOf) }))
        .filter(each => each.nameParts[0].length);
    const pairs = [];
    for (const short of entities) {
        const parts = short.nameParts[0];
        const holders = entities.filter(other => other !== short
            && other.nameParts.some(otherParts => otherParts.length > parts.length && parts.every(part => otherParts.includes(part))));
        if (holders.length !== 1) continue;
        const [long] = holders;
        if (short.isHidden || long.isHidden || short.isEverydayWord || long.isEverydayWord
            || isOneEntity(short.name, long.name) || refused.has(dismissedPairKey(short.name, long.name))) continue;
        const [kept, other] = short.eventCount > long.eventCount || (short.eventCount === long.eventCount && short.name.length > long.name.length)
            ? [short, long] : [long, short];
        pairs.push({ keptName: kept.name, otherName: other.name, keptCount: kept.eventCount, otherCount: other.eventCount });
    }
    return pairs
        .sort((a, b) => (b.keptCount + b.otherCount) - (a.keptCount + a.otherCount))
        .slice(0, MAX_MERGE_SUGGESTIONS);
}
