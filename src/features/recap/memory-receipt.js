/**
 * The memory receipt: "N memories used" under the latest reply, the count of events in the block that reply's retrieval
 * injected (retrieval-trace.js). A click opens Last retrieval on that retrieval, whatever searched since. It lives in
 * the DOM alone, so nothing is written to the chat or the prompt, and a reload, a chat change or a swipe removes it.
 */
import { getCurrentChatId } from '../../sillytavern/chat.js';
import { eventSource, event_types } from '../../sillytavern/events.js';
import { extension_settings } from '../../sillytavern/settings.js';
import { getChatUUID } from '../../shared/collection-ids.js';
import { chatMessages } from '../../shared/chat-messages.js';
import { generationPastCommands } from '../../shared/last-generation-core.js';
import { getReplyRetrievalTrace } from '../../shared/retrieval-trace.js';
import { isReplyGeneration } from '../lorebase/index.js';
import { openRetrievalInspector } from '../vecttauri/index.js';

const RECEIPT_CLASS = 'vfx-memory-receipt';
// Messages SillyTavern renders that no reply generated: /sendas and its kind, and a chat's greeting.
const NOT_A_REPLY = new Set(['command', 'first_message', 'media']);

// Markup that carries a picture in a stored reply's text: an HTML image, an embedded data-URL image, or Markdown.
const MEDIA_MARKUP = /<img\b|data:image\/|!\[[^\]]*\]\([^)]+\)/i;
// Media elements a rendered message shows in its reply: outside the buttons row, so a control's icon is not a picture.
const MEDIA_TAGS = 'img, video, audio, canvas, iframe';
const MEDIA_CONTAINERS = '.mes_img_container, .mes_media, .mes_media_container, .mes_video_container, .mes_audio_container';

// When the reply under way began, or null: a trace decided before it belongs to an earlier reply.
let startedAt = null;

function removeReceipt() {
    document.querySelectorAll(`.${RECEIPT_CLASS}`).forEach(node => node.remove());
}

function labelOf(count) {
    if (extension_settings.vecttauri?.ui_language === 'fr') return count === 1 ? '1 souvenir utilisé' : `${count} souvenirs utilisés`;
    return count === 1 ? '1 memory used' : `${count} memories used`;
}

/** The rendered text a stored reply's active swipe holds, or null when the message carries no text field at all. */
function replyTextOfMessage(message) {
    if (!message || typeof message !== 'object') return null;
    const swipe = Array.isArray(message.swipes) && Number.isInteger(message.swipe_id) ? message.swipes[message.swipe_id] : undefined;
    if (typeof swipe === 'string') return swipe;
    return typeof message.mes === 'string' ? message.mes : null;
}

/**
 * Whether a stored chat message carries an image or other media rather than a text reply: SillyTavern's current
 * `extra.media` attachments, the older single-image fields (`extra.image`, `extra.image_swipes`), a media type, or
 * image markup in the reply text. A reply with no text at all is no text reply either.
 *
 * @param {object|null} message - The chat's message at the rendered message ID, when the chat is available
 * @returns {boolean}
 */
function messageIsMediaOrEmpty(message) {
    if (!message || typeof message !== 'object') return false;
    if (message.is_system === true || message.is_user === true) return true;
    const extra = message.extra && typeof message.extra === 'object' ? message.extra : {};
    const hasItems = value => (Array.isArray(value) ? value.length > 0 : Boolean(value));
    if (hasItems(extra.image) || hasItems(extra.image_swipes) || hasItems(extra.media)
        || hasItems(extra.video) || hasItems(extra.video_swipes) || hasItems(message.media) || hasItems(message.image_swipes)) {
        return true;
    }
    if (message.media_type || extra.type === 'media' || extra.type === 'image' || extra.type === 'video') return true;
    const reply = replyTextOfMessage(message);
    if (reply !== null && !reply.trim()) return true;
    return typeof reply === 'string' && MEDIA_MARKUP.test(reply);
}

/** The chat's message at a rendered ID, when the open chat and its stored message are available; null otherwise. */
function storedMessageAt(messageId) {
    try {
        const message = chatMessages()[messageId];
        return message && typeof message === 'object' ? message : null;
    } catch {
        // EXPECTED: the receipt is decoration; a chat it cannot read must not break the reply's rendering.
        return null;
    }
}

/**
 * The rendered reply message a receipt may go under, or null when the rendered message is no text reply: an image or
 * other media message (in the DOM or in the stored message), a system/user message, or one with no reply text.
 *
 * @param {number} messageId
 * @returns {{element: Element, block: Element}|null}
 */
function textReplyMessageAt(messageId) {
    const element = document.querySelector(`#chat .mes[mesid="${messageId}"][is_user="false"]`);
    if (!element || element.classList.contains('is_system') || element.getAttribute('is_system') === 'true') return null;
    const block = element.querySelector('.mes_block');
    if (!block) return null;
    if (element.querySelector('.mes_img, .mes_img_container, .mes_video, .mes_audio, .mes_file')) return null;
    const mediaScopes = [block.querySelector('.mes_text'), ...block.querySelectorAll(MEDIA_CONTAINERS)].filter(Boolean);
    if (mediaScopes.some(scope => scope.querySelector(MEDIA_TAGS))) return null;
    if ([...block.children].some(child => child.matches(MEDIA_TAGS))) return null;
    const text = (element.querySelector('.mes_text') ?? block).textContent?.trim() ?? '';
    if (!text) return null;
    const message = storedMessageAt(messageId);
    if (message && messageIsMediaOrEmpty(message)) return null;
    return { element, block };
}

function showReceipt(messageId, type) {
    if (startedAt === null || NOT_A_REPLY.has(type)) return;
    const since = startedAt;
    const trace = getReplyRetrievalTrace(getChatUUID() || getCurrentChatId() || '');
    if (!(trace?.finalizedAt >= since) || !(trace.injectedCount > 0)) {
        startedAt = null;
        removeReceipt();
        return;
    }
    // A media message rendered while this reply is under way is not its text reply: the start stays for the message
    // that is, so an image SillyTavern renders first neither takes the receipt nor steals its place.
    const target = textReplyMessageAt(Number(messageId));
    if (!target) return;
    startedAt = null;
    removeReceipt();
    const button = document.createElement('button');
    button.type = 'button';
    button.className = RECEIPT_CLASS;
    button.textContent = labelOf(trace.injectedCount);
    button.addEventListener('click', () => void openRetrievalInspector(trace));
    target.block.append(button);
}

/** Follow each reply, from the start. */
export function initializeMemoryReceipt() {
    eventSource.on(event_types.GENERATION_AFTER_COMMANDS, (type, options, isDryRun) => {
        // A quiet generation beside a reply is not one, and leaves that reply's start alone.
        if (isDryRun || !isReplyGeneration(type, generationPastCommands(type, options))) return;
        startedAt = Date.now();
    });
    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, showReceipt);
    eventSource.on(event_types.MESSAGE_SWIPED, removeReceipt);
    eventSource.on(event_types.CHAT_CHANGED, () => {
        startedAt = null;
        removeReceipt();
    });
}
