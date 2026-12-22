/**
 * Following the characters the user renames: SillyTavern then writes the new name in the messages of the past chats
 * when the user agrees, and what was read under the old name stays read, as the settings keep it as a former name
 * (src/shared/former-names.js).
 */
import { addRename, setFormerNames } from '../shared/former-names.js';
import { characters } from '../sillytavern/chat.js';
import { event_types, eventSource } from '../sillytavern/events.js';
import { extension_settings, saveSettingsDebounced } from '../sillytavern/settings.js';

const nameOf = avatar => characters?.find(character => character?.avatar === avatar)?.name;

/** Take the names saved, and follow renames. Called once at start-up, before any chat is read. */
export function followCharacterRenames() {
    setFormerNames(extension_settings.vecttauri.former_character_names);
    // Told before SillyTavern reads its characters again: the old avatar still names the old character.
    const renames = new Map();
    eventSource.on(event_types.CHARACTER_RENAMED, (oldAvatar, newAvatar) => {
        renames.set(newAvatar, nameOf(oldAvatar));
    });
    // Told for each past chat, a group's too, once its messages hold the new name and before it is saved.
    eventSource.on(event_types.CHARACTER_RENAMED_IN_PAST_CHAT, (_messages, _oldAvatar, newAvatar) => {
        const saved = addRename(renames.get(newAvatar), nameOf(newAvatar));
        if (!saved) return;
        extension_settings.vecttauri.former_character_names = saved;
        saveSettingsDebounced();
    });
}
