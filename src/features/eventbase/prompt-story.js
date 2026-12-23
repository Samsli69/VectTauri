/**
 * What the prompt SillyTavern is about to send holds of the chat: each of its messages mapped back to the chat's, for
 * ghosting, and to story order, for the exact quotes.
 */
import { getContext } from '../../sillytavern/chat.js';
import { utf8ByteLength } from '../../shared/byte-size.js';
import { chatMessages, openChatStoryOrder } from '../../shared/chat-messages.js';

/** The chat's messages SillyTavern builds a prompt from, as their indices. */
function promptSourcesOf(chat) {
    const isToolCallingOn = getContext()?.isToolCallingSupported?.() === true;
    return [...chat.keys()].filter(index => !chat[index].is_system || (isToolCallingOn && Array.isArray(chat[index].extra?.tool_invocations)));
}

/** The prompt SillyTavern would hand the interceptor now, for a preview: its copies, numbered as it numbers them. */
export function promptOfOpenChat() {
    const chat = chatMessages();
    return promptSourcesOf(chat).map((chatIndex, index) => ({ ...chat[chatIndex], index }));
}

/**
 * The chat message each message of the prompt copies, as its index in the chat, or -1 for one that copies none.
 * SillyTavern builds the prompt from the chat less its hidden messages, keeping a hidden one with tool calls while tool
 * calling is on, and numbers each copy by its place in that list (`index`). The interceptors that run before VectFox's
 * may take copies out or add their own, as Vector Storage and other memory extensions do, so a copy is found by its
 * number, never by its place in the prompt. A copy whose sender, name or date differ from the message its number points
 * to copies none.
 * @param {object[]} prompt - The interceptor's chat array (coreChat)
 * @returns {number[]}
 */
export function chatIndicesOfPrompt(prompt) {
    const chat = chatMessages();
    const promptSources = promptSourcesOf(chat);
    return prompt.map((copy) => {
        const chatIndex = Number.isInteger(copy?.index) ? promptSources[copy.index] : undefined;
        const message = chatIndex === undefined ? undefined : chat[chatIndex];
        const isCopy = message !== undefined && copy.is_user === message.is_user && copy.name === message.name
            && copy.send_date === message.send_date;
        return isCopy ? chatIndex : -1;
    });
}

/**
 * The story as the prompt holds it. SillyTavern drops the oldest messages the context has no room for after VectFox
 * ran, so only the latest ones that fit count as held: an estimate, by three bytes a token as the memory budget counts.
 * @param {object[]} prompt - The interceptor's chat array, once ghosting took its messages out
 * @param {number} roomTokens - What the context leaves the chat; Infinity when unknown
 * @returns {{messages: object[], visible: Set<number>, line: {place: number, text: string}|null}} messages: the story in
 *   order; visible: the places the prompt holds, none for the messages a summary stands for; line: the player's last one
 */
export function storyInPrompt(prompt, roomTokens) {
    const { messages, places } = openChatStoryOrder();
    const chatIndices = chatIndicesOfPrompt(prompt);
    const visible = new Set();
    let line = null;
    let room = roomTokens * 3;
    for (let index = prompt.length - 1; index >= 0; index--) {
        const place = places[chatIndices[index]];
        const text = String(prompt[index].mes ?? '');
        const isHeld = Boolean(place) && !place.isSummary && place.end > place.start;
        if (isHeld && !line && prompt[index].is_user) line = { place: place.start, text };
        room -= utf8ByteLength(text);
        if (isHeld && room >= 0) visible.add(place.start);
        if (line && room < 0) break;
    }
    return { messages, visible, line };
}
