/** Every name the user plays under in the open chat: the persona now, and those of the messages they sent. */
import { getContext } from '../sillytavern/chat.js';
import { storyMessages } from './chat-messages.js';

/** @returns {string[]} */
export function chatPersonaNames() {
    const sent = storyMessages().filter(message => message?.is_user).map(message => message.name);
    return [...new Set([getContext()?.name1, ...sent].map(name => String(name ?? '').trim()).filter(Boolean))];
}
