/**
 * A lorebook entry's title as a name to compare: bare of what a book's author puts around it. Pure: no SillyTavern.
 */

// A title bare (E1 of entity-lore-names-across-languages.md): its leading bracketed tags and a trailing note in
// parentheses taken off, in any case, as a book's titles carry tags and notes a model leaves off: "Orla" for
// "[👤] Orla". LoreBase's entryTitle takes off one category prefix only, so "[DLC][角色][Orla]" keeps "[角色][Orla]".
const LEADING_TAGS = /^(?:\s*(?:\[[^\]]*\]|【[^】]*】))+/u;
const TRAILING_NOTE = /[(（][^()（）]*[)）]\s*$/u;
export const bareTitle = title => String(title).replace(LEADING_TAGS, '').replace(TRAILING_NOTE, '').trim().toLowerCase();
