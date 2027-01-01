/** Every name the user plays under in the open chat: the persona now, and those of the messages they sent. */
import { getContext } from '../sillytavern/chat.js';
import { storyMessages } from './chat-messages.js';
import { withMergedNames } from './persona-names-core.js';

/**
 * Every name the user plays under in the open chat: the persona now, and those of the messages they sent, with every
 * name StoryArc merged with one of them when its entity merges are given, so an entry under a merged name reads as the
 * persona's too. The one reading of the persona's names for the living lorebook's card, answers, reader and scan.
 * @param {Record<string, string[]>|null} [merges] - StoryArc's entity merges of the chat's collection, as
 *   readEntityMerges gives them: { kept name: [other names] }; none by default
 * @returns {string[]}
 */
export function chatPersonaNames(merges = null) {
    const sent = storyMessages().filter(message => message?.is_user).map(message => message.name);
    const names = [...new Set([getContext()?.name1, ...sent].map(name => String(name ?? '').trim()).filter(Boolean))];
    return merges ? withMergedNames(names, merges) : names;
}
