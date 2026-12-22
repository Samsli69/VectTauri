/**
 * "Where were we?", from the wand menu: what the memory holds of the open chat when a roleplay is resumed. It reads the
 * collection in use and the Story State note; it calls no model and writes nothing.
 */
import { noticePopup } from '../../sillytavern/popup.js';
import { extension_settings } from '../../sillytavern/settings.js';
import { storyMessages } from '../../shared/chat-messages.js';
import { getChatUUID } from '../../shared/collection-ids.js';
import { localizePanel } from '../../shared/rp-locale.js';
import { branchCheck, collectionInUse, currentMemory, listStoryEvents } from '../eventbase/index.js';
import { currentStoryStateText } from '../vecttauri/index.js';
import { buildRecap } from './recap-core.js';

function element(tag, text, isLabel = false) {
    const node = document.createElement(tag);
    node.textContent = text;
    // A fixed label, which localizePanel translates; stored text never gets the mark.
    if (isLabel) node.dataset.i18n = '';
    return node;
}

function list(lines) {
    const node = document.createElement('ul');
    node.append(...lines.map(line => element('li', line)));
    return node;
}

/** @returns {Promise<Node[]>} The dialog's content under its title */
async function recapContent(settings, uuid) {
    const own = collectionInUse(settings).collection;
    if (!own) return [element('p', 'Select an EventBase collection for this chat.', true)];
    const records = await listStoryEvents(own.collectionId, settings);
    if (!records) return [element('p', 'The memory could not be read.', true)];

    const messages = storyMessages();
    const isolated = Boolean(settings.eventbase_branch_isolation);
    const current = isolated ? currentMemory(messages, [own.registryKey, own.collectionId]) : branchCheck(messages);
    const { events, threads } = buildRecap(records, current);
    const note = settings.story_state_enabled === true && !isolated ? currentStoryStateText(uuid, messages).trim() : '';

    const content = [];
    if (events.length) content.push(element('h4', 'Latest events', true), list(events.map(e => `${e.when} — ${e.summary}`)));
    if (threads.length) content.push(element('h4', 'Open threads', true), list(threads));
    if (note) {
        const block = element('p', note);
        block.className = 'vfx-recap-note';
        content.push(element('h4', 'Current situation', true), block);
    }
    return content.length ? content : [element('p', 'No memories yet in this chat.', true)];
}

/** Show the open chat's recap; nothing when the chat changes while it is read. */
export async function openRecap() {
    const settings = extension_settings.vecttauri;
    const uuid = getChatUUID();
    const content = await recapContent(settings, uuid);
    if (getChatUUID() !== uuid) return;
    const body = document.createElement('div');
    body.className = 'vfx-recap';
    body.append(element('h3', 'Where were we?', true), ...content);
    localizePanel(body, settings.ui_language);
    await noticePopup([], { body });
}
