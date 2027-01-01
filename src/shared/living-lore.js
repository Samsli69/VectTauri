/**
 * The living lorebook's record of the open chat (living-lore-core.js), read and saved, and the text of an entry this
 * chat sends: what a World Info scan carries (src/features/living-lore/living-lore-scan.js), and what LoreBase measures
 * its Lore budget by. LoreBase's keys and vectors are every chat's, so they are never made from it.
 */
import { getContext, saveChatMetadataField } from '../sillytavern/chat.js';
import { extension_settings } from '../sillytavern/settings.js';
import { storyMessages } from './chat-messages.js';
import { isVectFoxEnabled } from './feature-gate.js';
import { LIVING_LORE_KEY, LIVING_LORE_SETTING, anchorsOf, currentTextOf, livingEntryKey, readLivingRecord } from './living-lore-core.js';
import { isPersonaEntry } from './persona-names-core.js';
import { chatPersonaNames } from './persona-names.js';

/** Whether the living lorebook is on: its switch, and VectTauri's. Off, every entry is sent as its lorebook has it. */
export const isLivingLoreOn = (settings = extension_settings.vecttauri) => isVectFoxEnabled(settings) && settings?.[LIVING_LORE_SETTING.enabled] === true;

/** The open chat's record. */
export const openChatLivingRecord = () => readLivingRecord(getContext()?.chatMetadata?.[LIVING_LORE_KEY]);

/** Save the open chat's record. The caller makes sure the chat it was read from is still the open one. */
export const saveOpenChatLivingRecord = record => saveChatMetadataField(LIVING_LORE_KEY, record);

/**
 * Reads the text of an entry the open chat sends, against its messages as they are now.
 * @param {{merges?: Record<string, string[]>|null}} [options] - merges: StoryArc's entity merges of the chat's
 *   collection, so a name merged with the persona's reads as the persona's too (chatPersonaNames); none by default, as
 *   shared code reads no feature's merges
 * @returns {(bookName: string, entry: {uid: number|string, content?: string}) => string|undefined}
 */
export function livingTextReader({ merges = null } = {}) {
    const asWritten = (_bookName, entry) => entry.content;
    if (!isLivingLoreOn()) return asWritten;
    const { entries } = openChatLivingRecord();
    if (!Object.values(entries).some(entry => entry.versions.length)) return asWritten;
    const anchors = anchorsOf(storyMessages());
    const followsPersona = extension_settings.vecttauri?.[LIVING_LORE_SETTING.followPersona] === true;
    const personaNames = followsPersona ? [] : chatPersonaNames(merges);
    return (bookName, entry) => {
        const living = entries[livingEntryKey(bookName, entry.uid)];
        if (!living || (!followsPersona && isPersonaEntry(entry, personaNames))) return entry.content;
        return currentTextOf(living, entry.content, anchors);
    };
}

/**
 * A lorebook's entries with the text the open chat sends: a copy of each entry the story changed, the others as given.
 * @template {{uid: number|string, content?: string}} T
 * @param {string} bookName
 * @param {T[]} entries
 * @param {ReturnType<typeof livingTextReader>} [textOf]
 * @returns {T[]}
 */
export function withLivingText(bookName, entries, textOf = livingTextReader()) {
    return entries.map((entry) => {
        const content = textOf(bookName, entry);
        return content === entry.content ? entry : { ...entry, content };
    });
}
