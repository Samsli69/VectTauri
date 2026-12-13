/**
 * Reads the scene for the memory budget (scene-budget-core.js): which signals say the reply needs the story's past.
 * Every signal comes from the chat and the collection's in-memory index, with no model call.
 * Design: docs/superpowers/specs/2026-12-13-scene-memory-budget-design.md
 */
import { branchCheck } from './eventbase-message-hash.js';
import { narrativeDate } from './eventbase-scene-recall.js';
import { isCollectionIndexed, knownCharacterNames, knownLocationNames, latestLocations, openThreadLabels } from './eventbase-subject-index.js';
import { threadKey } from './eventbase-threads-core.js';
import { holdsName } from './story-arc-entity-core.js';

/** Messages that count as the scene now. */
const RECENT_MESSAGES = 2;
/** Messages before them a character must be missing from to count as returning. */
const ABSENCE_MESSAGES = 20;

const NO_SIGNAL = Object.freeze({ recall: false, returning: Object.freeze([]), newPlace: null });

/**
 * The scene's signals.
 * @param {{messages: object[], collectionId: string|null, personaNames: string[], merges: Record<string, string[]>}} params
 *   messages: storyMessages(); merges: StoryArc's entity merges { kept name: [other names] }
 * @returns {{recall: boolean, returning: string[], newPlace: string|null}}
 */
export function readSceneSignals({ messages, collectionId, personaNames, merges }) {
    if (!collectionId || !isCollectionIndexed(collectionId) || !Array.isArray(messages)) return { ...NO_SIGNAL, returning: [] };
    const current = branchCheck(messages);
    const story = messages.filter(message => message && !message.is_system);
    return {
        recall: hasRecall(story, collectionId, current),
        returning: returningNames(story, collectionId, personaNames, merges),
        newPlace: newPlace(story, collectionId, current),
    };
}

function hasRecall(story, collectionId, current) {
    const player = story.findLast(message => message.is_user);
    const text = threadKey(String(player?.mes ?? ''));
    if (!text) return false;
    if (narrativeDate(text)) return true;
    return openThreadLabels(collectionId, current).some(label => {
        const key = threadKey(label);
        return key.length > 0 && text.includes(key);
    });
}

function returningNames(story, collectionId, personaNames, merges) {
    if (story.length < RECENT_MESSAGES + ABSENCE_MESSAGES) return [];
    const recent = story.slice(-RECENT_MESSAGES);
    const before = story.slice(-(RECENT_MESSAGES + ABSENCE_MESSAGES), -RECENT_MESSAGES);
    const spellings = new Map();
    const keptOf = new Map();
    for (const [kept, others] of Object.entries(merges ?? {})) {
        for (const name of [kept, ...(others ?? [])]) keptOf.set(String(name).toLowerCase(), kept);
    }
    for (const name of knownCharacterNames(collectionId)) {
        const kept = keptOf.get(name.toLowerCase()) ?? name;
        if (!spellings.has(kept)) spellings.set(kept, new Set([kept]));
        spellings.get(kept).add(name);
    }
    for (const [kept, others] of Object.entries(merges ?? {})) {
        for (const other of others ?? []) spellings.get(kept)?.add(String(other));
    }
    const personas = new Set((personaNames ?? []).map(name => (keptOf.get(String(name).toLowerCase()) ?? String(name)).toLowerCase()));
    const seenIn = (messages, names) => messages.some(message => [...names].some(name =>
        String(message.name ?? '').trim().toLowerCase() === name.toLowerCase() || holdsName(String(message.mes ?? ''), name)));
    return [...spellings].filter(([kept, names]) => !personas.has(kept.toLowerCase()) && seenIn(recent, names) && !seenIn(before, names))
        .map(([kept]) => kept);
}

function newPlace(story, collectionId, current) {
    const last = String(story.at(-1)?.mes ?? '');
    if (!last) return null;
    const there = new Set(latestLocations(collectionId, current).map(place => place.toLowerCase()));
    return knownLocationNames(collectionId).find(place => !there.has(place.toLowerCase()) && holdsName(last, place)) ?? null;
}
