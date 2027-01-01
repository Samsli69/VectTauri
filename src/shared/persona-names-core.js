/**
 * Whether a lorebook entry is about the persona, the character the user plays: such an entry is the user's own to write,
 * so nothing VectTauri does on its own touches one. A place or a family that carries the persona's name can be taken for
 * them, which leaves its entry as it is; the other mistake would write over the user's own character. Pure: no SillyTavern.
 */
import { bareTitle } from './entry-title-core.js';

/**
 * This account's persona names from a SillyTavern context: the one in use first, then the saved personas, each once.
 * @param {{name1?: string, powerUserSettings?: {personas?: Record<string, string>}}} [context]
 * @returns {string[]}
 */
export function personaNamesOf(context) {
    const names = [context?.name1, ...Object.values(context?.powerUserSettings?.personas ?? {})];
    return [...new Set(names.filter(name => typeof name === 'string' && name.trim()))];
}

// A title holding one of these beside the persona's name is about something of theirs, or about them and another.
const JOINING_WORDS = new Set(['s', 'and', 'et', 'y', 'und', 'with', 'avec']);
const OF_WORDS = new Set(['d', 'de', 'du', 'des', 'del', 'of', 'von', 'from']);
const isRelation = word => JOINING_WORDS.has(word) || OF_WORDS.has(word);
// "Wren's profile" is about Wren.
const PROFILE_WORDS = new Set([
    'profile', 'profil', 'description', 'sheet', 'fiche', 'bio', 'biography', 'biographie', 'backstory', 'background', 'appearance', 'apparence',
    'personality', 'personnalité', 'persona', 'character', 'personnage', 'player', 'joueur', 'joueuse', 'user',
]);
const USER_MACRO = /\{\{\s*user\s*\}\}/gi;

const bareName = name => bareTitle(String(name ?? '').normalize('NFKC'));
/** A name's words, in one case, accents kept: "[PC] Wren's" gives "wren" and "s". */
const wordsOf = name => bareName(name).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
const holdsAll = (words, others) => others.every(word => words.includes(word));

/**
 * The names StoryArc's Entity tab merged with one of these, a list for each entity.
 * @param {string[]} names
 * @param {Record<string, string[]>} [merges] - Each kept name with the others of its entity
 * @returns {string[][]}
 */
export function mergedGroupsOf(names, merges) {
    const held = new Set(names.map(name => String(name).toLowerCase()));
    return Object.entries(merges ?? {}).map(([kept, others]) => [kept, ...others]).filter(group => group.some(name => held.has(name.toLowerCase())));
}

/** Names with every other name merged with one of them, as mergedGroupsOf reads `merges`. */
export const withMergedNames = (names, merges) => [...new Set([...names, ...mergedGroupsOf(names, merges).flat()])];

/** The persona's name opening a title, then punctuation: "Wren, hero of the harbor". */
const opensAsName = (title, persona) => new RegExp(`^${persona.join('[^\\p{L}\\p{N}]+')}\\s*[,:;–—]`, 'u').test(bareName(title));

function isTitledBy(title, persona, keys) {
    const words = wordsOf(title);
    if (!words.length) return false;
    if (holdsAll(persona, words)) return true;
    if (!holdsAll(words, persona)) return false;
    if (opensAsName(title, persona)) return true;
    const others = words.filter(word => !persona.includes(word));
    if (others.some(isRelation)) {
        const isOpening = persona.every((word, index) => words[index] === word);
        return (isOpening && OF_WORDS.has(words[persona.length])) || others.every(word => isRelation(word) || PROFILE_WORDS.has(word));
    }
    // "Captain Wren" or "Wren Garden": the keys tell which.
    return !keys.length || keys.some(key => holdsAll(key, persona));
}

/** Keyed by the persona first, under a title that is a word for them, such as "The hero". */
function isKeyedBy(title, persona, keys) {
    const words = wordsOf(title);
    if (!keys.length || words.some(isRelation)) return false;
    if (keys.some(key => key.length && key.join(' ') === words.join(' '))) return false;
    const [first] = keys;
    return first.length > 0 && !first.some(isRelation) && (holdsAll(persona, first) || holdsAll(first, persona));
}

/**
 * Whether an entry is about the persona: titled by their name, whole or in part, or by {{user}}; or keyed by it first
 * under a title that is a word for them. An entry of someone else's that lists the persona among its keys is not.
 * @param {{comment?: string, key?: string[]}} entry
 * @param {Array<string|undefined>} personaNames - Every name the user plays under in the chat
 * @returns {boolean}
 */
export function isPersonaEntry(entry, personaNames) {
    return personaNames.some((name) => {
        const persona = wordsOf(name);
        if (!persona.length) return false;
        const named = text => String(text ?? '').replace(USER_MACRO, () => String(name));
        const title = named(entry?.comment);
        const keys = (Array.isArray(entry?.key) ? entry.key : []).map(key => wordsOf(named(key)));
        return isTitledBy(title, persona, keys) || isKeyedBy(title, persona, keys);
    });
}
