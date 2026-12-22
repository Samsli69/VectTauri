/**
 * The memory receipt: "N memories used" under the latest reply, the count of events in the block that reply's retrieval
 * injected (retrieval-trace.js). A click opens Last retrieval on that retrieval, whatever searched since. It lives in
 * the DOM alone, so nothing is written to the chat or the prompt, and a reload, a chat change or a swipe removes it.
 */
import { getCurrentChatId } from '../../sillytavern/chat.js';
import { eventSource, event_types } from '../../sillytavern/events.js';
import { extension_settings } from '../../sillytavern/settings.js';
import { getChatUUID } from '../../shared/collection-ids.js';
import { generationPastCommands } from '../../shared/last-generation-core.js';
import { getReplyRetrievalTrace } from '../../shared/retrieval-trace.js';
import { isReplyGeneration } from '../lorebase/index.js';
import { openRetrievalInspector } from '../vecttauri/index.js';

const RECEIPT_CLASS = 'vfx-memory-receipt';
// Messages SillyTavern renders that no reply generated: /sendas and its kind, and a chat's greeting.
const NOT_A_REPLY = new Set(['command', 'first_message']);

// When the reply under way began, or null: a trace decided before it belongs to an earlier reply.
let startedAt = null;

function removeReceipt() {
    document.querySelectorAll(`.${RECEIPT_CLASS}`).forEach(node => node.remove());
}

function labelOf(count) {
    if (extension_settings.vecttauri?.ui_language === 'fr') return count === 1 ? '1 souvenir utilisé' : `${count} souvenirs utilisés`;
    return count === 1 ? '1 memory used' : `${count} memories used`;
}

function showReceipt(messageId, type) {
    if (startedAt === null || NOT_A_REPLY.has(type)) return;
    const since = startedAt;
    startedAt = null;
    removeReceipt();
    const trace = getReplyRetrievalTrace(getChatUUID() || getCurrentChatId() || '');
    if (!(trace?.finalizedAt >= since) || !(trace.injectedCount > 0)) return;
    const block = document.querySelector(`#chat .mes[mesid="${Number(messageId)}"][is_user="false"] .mes_block`);
    if (!block) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = RECEIPT_CLASS;
    button.textContent = labelOf(trace.injectedCount);
    button.addEventListener('click', () => void openRetrievalInspector(trace));
    block.append(button);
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
