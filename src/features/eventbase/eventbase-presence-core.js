/**
 * ============================================================================
 * EVENTBASE PRESENCE HINTS — pure logic
 * ============================================================================
 * An event can name someone who never heard a confidence. Prefer an explicit audience when the extractor
 * supplied one. Otherwise, keep the old cast-based hint. Both are tentative and never hide an event.
 * Recent speakers and mentions are candidates for the current scene. Resolve aliases and exclude personas.
 * ============================================================================
 */
import { holdsName } from './story-arc-entity-core.js';

/**
 * For each event of a block, recent characters who may lack this knowledge, or null.
 *
 * @param {object} params
 * @param {object[]} params.blockEvents
 * @param {string[]} params.knownNames - The characters the chat's stored events name
 * @param {string[]} params.recentTexts - The scene's last messages, as the prompt shows them
 * @param {string[]} [params.speakerNames] - Recent non-user speakers, even if a line never names its speaker
 * @param {string[]} [params.ownFrames] - Bare and registry names of the active collection
 * @param {(text: string, from: number) => Array<{name: string}>} [params.disclosures] - Who is explicitly informed later in this chat
 * @param {string[]} params.personaNames - The user's persona names, never marked
 * @param {Record<string, string[]>} params.merges - StoryArc's entity merges: { kept name: [other names] }
 * @returns {Array<string[]|null>} One entry per block event, in the block's order; names sorted
 */
export function notPresentLabels({ blockEvents, knownNames, recentTexts, personaNames, merges, speakerNames, ownFrames = [], disclosures }) {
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
    const keyOf = name => keptOf(String(name ?? '').trim()).toLowerCase();
    const speakers = new Set((speakerNames ?? []).map(keyOf));
    const texts = (recentTexts ?? []).filter(Boolean);
    const present = [...spellingsOf.entries()]
        .filter(([key, { spellings }]) => !personas.has(key) && (speakers.has(key) || texts.some(text => [...spellings].some(name => holdsName(text, name)))))
        .map(([key, { kept }]) => ({ key, kept }))
        .sort((a, b) => a.kept.localeCompare(b.kept));
    return (blockEvents ?? []).map(event => {
        if (!present.length) return null;
        const cast = Array.isArray(event?.characters) ? event.characters : [];
        const audience = Array.isArray(event?.informed_characters) ? event.informed_characters : [];
        const named = new Set((audience.length ? audience : cast).map(keyOf));
        // A later reference to one of several threads does not establish knowledge of the others.
        // Foreign frames never consult the active chat's index, even when thread text is identical.
        const threads = event?.open_threads;
        if (disclosures && audience.length && Array.isArray(threads) && threads.length === 1 && !event.resolved_threads?.length
            && Number.isSafeInteger(event.source_window_end) && event.source_window_end >= 0 && (event._sortFrame == null || ownFrames.includes(event._sortFrame))) {
            for (const { name } of disclosures(threads[0], event.source_window_end)) named.add(keyOf(name));
        }
        const absent = present.filter(({ key }) => !named.has(key)).map(({ kept }) => kept);
        return absent.length ? absent : null;
    });
}
