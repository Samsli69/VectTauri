/**
 * ============================================================================
 * EVENTBASE PRESENCE HINTS — pure logic
 * ============================================================================
 * Which characters present in the scene now an event of the memory block does not name, so may not know of: with a
 * narrator card voicing everyone, nothing else keeps a character from acting on a talk they were not part of.
 *
 * Present now: a character the chat's stored events name (knownNames) whose name, or a name merged into it on the
 * StoryArc page, stands as a word in the scene's last messages. The user's persona names never count. An event names a
 * character when its `characters` holds that name or one merged into it, case ignored. `characters` lists those
 * involved, not every witness, so the block only says "may not know": the event is never dropped.
 * ============================================================================
 */
import { holdsName } from './story-arc-entity-core.js';

/**
 * For each event of a block, the characters present now that it does not name, or null when it names them all.
 *
 * @param {object} params
 * @param {object[]} params.blockEvents
 * @param {string[]} params.knownNames - The characters the chat's stored events name
 * @param {string[]} params.recentTexts - The scene's last messages, as the prompt shows them
 * @param {string[]} params.personaNames - The user's persona names, never marked
 * @param {Record<string, string[]>} params.merges - StoryArc's entity merges: { kept name: [other names] }
 * @returns {Array<string[]|null>} One entry per block event, in the block's order; names sorted
 */
export function notPresentLabels({ blockEvents, knownNames, recentTexts, personaNames, merges }) {
    const keptByLowerCase = new Map();
    for (const [kept, others] of Object.entries(merges ?? {})) {
        keptByLowerCase.set(kept.toLowerCase(), kept);
        for (const other of others ?? []) keptByLowerCase.set(String(other).toLowerCase(), kept);
    }
    const keptOf = name => keptByLowerCase.get(name.toLowerCase()) ?? name;
    const spellingsOf = new Map();
    for (const name of knownNames ?? []) {
        const kept = keptOf(name);
        const key = kept.toLowerCase();
        if (!spellingsOf.has(key)) spellingsOf.set(key, { kept, spellings: new Set([kept]) });
        spellingsOf.get(key).spellings.add(name);
    }
    for (const [kept, others] of Object.entries(merges ?? {})) {
        const entry = spellingsOf.get(kept.toLowerCase());
        if (entry) for (const other of others ?? []) entry.spellings.add(String(other));
    }
    const personas = new Set((personaNames ?? []).map(name => keptOf(String(name)).toLowerCase()));
    const texts = (recentTexts ?? []).filter(Boolean);
    const present = [...spellingsOf.entries()]
        .filter(([key, { spellings }]) => !personas.has(key) && texts.some(text => [...spellings].some(name => holdsName(text, name))))
        .map(([key, { kept }]) => ({ key, kept }))
        .sort((a, b) => a.kept.localeCompare(b.kept));
    return (blockEvents ?? []).map(event => {
        if (!present.length) return null;
        const named = new Set((Array.isArray(event?.characters) ? event.characters : []).map(name => keptOf(String(name ?? '').trim()).toLowerCase()));
        const absent = present.filter(({ key }) => !named.has(key)).map(({ kept }) => kept);
        return absent.length ? absent : null;
    });
}
