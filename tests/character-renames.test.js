/**
 * Characters renamed in SillyTavern (src/app/character-renames.js): once the host has written a character's new name in
 * its past chats, the old name is kept in the settings as a former name of the new one, so EventBase and Story State
 * know the messages they read under it (src/shared/former-names.js). A rename whose past chats keep the old name
 * records nothing, and a name takes over the former names of the one it replaces.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ listeners: {}, characters: [], extensionSettings: { vecttauri: {} }, saveSettingsDebounced: vi.fn() }));
vi.mock('../src/sillytavern/events.js', () => ({
    eventSource: { on: (name, listener) => { host.listeners[name] = listener; } },
    event_types: { CHARACTER_RENAMED: 'renamed', CHARACTER_RENAMED_IN_PAST_CHAT: 'renamed_in_chat' },
}));
vi.mock('../src/sillytavern/chat.js', () => ({ get characters() { return host.characters; } }));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: host.extensionSettings, saveSettingsDebounced: host.saveSettingsDebounced }));

const { followCharacterRenames } = await import('../src/app/character-renames.js');
const { formerNamesOf } = await import('../src/shared/former-names.js');

/** Rename as the host does: the event under the old name, the new list, then one event for each past chat. */
function rename(from, to, { pastChats = 2 } = {}) {
    host.listeners.renamed(`${from}.png`, `${to}.png`);
    host.characters = host.characters.map(character => (character.avatar === `${from}.png` ? { name: to, avatar: `${to}.png` } : character));
    for (let i = 0; i < pastChats; i++) host.listeners.renamed_in_chat([], `${from}.png`, `${to}.png`);
}

beforeEach(() => {
    vi.clearAllMocks();
    host.characters = [{ name: 'Bot', avatar: 'Bot.png' }, { name: 'Mira', avatar: 'Mira.png' }];
    host.extensionSettings.vecttauri = {};
    followCharacterRenames();
});

describe('a character renamed', () => {
    it('keeps the old name as a former name of the new one, saved once', () => {
        rename('Bot', 'Botty');
        expect(formerNamesOf('Botty')).toEqual(['Bot']);
        expect(formerNamesOf('Mira')).toEqual([]);
        expect(host.extensionSettings.vecttauri.former_character_names).toEqual({ Botty: ['Bot'] });
        expect(host.saveSettingsDebounced).toHaveBeenCalledTimes(1);
    });

    it('takes over the former names of the name it replaces, and never holds its own', () => {
        rename('Bot', 'Botty');
        rename('Botty', 'Robot');
        expect(formerNamesOf('Robot')).toEqual(['Botty', 'Bot']);
        rename('Robot', 'Bot');
        expect(formerNamesOf('Bot')).toEqual(['Robot', 'Botty']);
    });

    it('records nothing when the past chats keep the old name', () => {
        rename('Bot', 'Botty', { pastChats: 0 });
        expect(formerNamesOf('Botty')).toEqual([]);
        expect(host.saveSettingsDebounced).not.toHaveBeenCalled();
    });

    it('reads the names saved in an earlier session, leaving out what is no list of names', () => {
        host.extensionSettings.vecttauri.former_character_names = { Botty: ['Bot', 7], Mira: 'x' };
        followCharacterRenames();
        expect(formerNamesOf('Botty')).toEqual(['Bot']);
        expect(formerNamesOf('Mira')).toEqual([]);
    });
});
