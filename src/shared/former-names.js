/**
 * The names characters had before SillyTavern renamed them in their past chats (src/app/character-renames.js keeps them
 * in the settings). A message's hash and Story State's anchor hold its speaker's name, so what was read under the old
 * name is looked for under each former name too: a rename alone never makes a chat read, or paid for, again.
 */

/** @type {Map<string, string[]>} Name -> the names it replaced, latest first. */
let formerNames = new Map();
let revision = 0;
const NONE = Object.freeze([]);

/**
 * Take the former names the settings hold; what is no list of names is left out.
 * @param {unknown} saved - Name -> its former names
 */
export function setFormerNames(saved) {
    formerNames = new Map(Object.entries(saved && typeof saved === 'object' ? saved : {})
        .map(([name, names]) => [name, Array.isArray(names) ? names.filter(former => typeof former === 'string' && former !== name) : []]));
    revision += 1;
}

/** Changes with every change of the former names, for what is worked out from them and kept. */
export const formerNamesRevision = () => revision;

/**
 * @param {string} name
 * @returns {readonly string[]} The names a character had before this one, latest first
 */
export function formerNamesOf(name) {
    return formerNames.get(name) ?? NONE;
}

/**
 * Add a rename: the new name replaces the old one and every name that one had replaced. The old name keeps its own, as
 * a chat may still hold it.
 * @param {string} from
 * @param {string} to
 * @returns {Record<string, string[]>|null} Every former name, to save; null when nothing changed
 */
export function addRename(from, to) {
    if (!from || !to || from === to) return null;
    const known = formerNamesOf(to);
    const names = [...new Set([from, ...formerNamesOf(from), ...known])].filter(name => name !== to);
    if (names.length === known.length && names.every((name, i) => name === known[i])) return null;
    formerNames.set(to, names);
    revision += 1;
    return Object.fromEntries(formerNames);
}
