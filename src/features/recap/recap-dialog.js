/**
 * "Where were we?", from the wand menu: what the memory holds of the open chat when a roleplay is resumed. It reads the
 * collection in use and the Story State note; it calls no model and writes nothing.
 */
import { noticePopup } from '../../sillytavern/popup.js';
import { extension_settings } from '../../sillytavern/settings.js';
import { storyMessages } from '../../shared/chat-messages.js';
import { getChatUUID } from '../../shared/collection-ids.js';
import { log } from '../../sillytavern/log.js';
import { localizePanel } from '../../shared/rp-locale.js';
import {
    branchCheck, collectionInUse, currentMemory, listWholeStoryEvents, NOT_IN_USE_REASON, openEventSource,
} from '../eventbase/index.js';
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

// Each retained event is a button whose label is the event's own line, so the dialog reads as before and a click opens
// the chat messages it was read from.
function eventList(events, messages, collectionName) {
    const node = document.createElement('ul');
    for (const entry of events) {
        const item = document.createElement('li');
        const text = `${entry.when} — ${entry.summary}`;
        if (!entry.event) {
            item.textContent = text;
            node.append(item);
            continue;
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'vfx-recap-event';
        button.textContent = text;
        button.title = 'Show the chat messages this memory was read from';
        Object.assign(button.style, {
            background: 'none', border: '0', padding: '0', font: 'inherit', color: 'inherit',
            textAlign: 'left', cursor: 'pointer', textDecoration: 'underline',
        });
        button.addEventListener('click', () => {
            void openEventSource({ event: entry.event, messages, collectionName });
        });
        item.append(button);
        node.append(item);
    }
    return node;
}

// Stored events the chat no longer proves, after an old message was deleted or edited, a swipe or a rewind.
function hiddenNotice(count, hasThreads, language) {
    const isOne = count === 1;
    if (language === 'fr') {
        return `${isOne ? '1 souvenir enregistré ne correspond' : `${count} souvenirs enregistrés ne correspondent`} plus aux messages de ce chat et ${isOne ? 'n’est pas affiché' : 'ne sont pas affichés'}.`
            + (hasThreads ? ' Les fils en suspens peuvent être dépassés.' : '');
    }
    return `${isOne ? '1 stored memory no longer matches' : `${count} stored memories no longer match`} this chat’s messages and ${isOne ? 'is' : 'are'} not shown.`
        + (hasThreads ? ' Open threads may be out of date.' : '');
}

// Why the chat has no collection to recap (collectionInUse), each a fixed label. Read when asked, not as the module
// loads: the eventbase barrel is still filling then.
function noCollectionWords(reason) {
    return {
        [NOT_IN_USE_REASON.NO_CHAT]: 'Open a chat first.',
        [NOT_IN_USE_REASON.NO_COLLECTION]: 'No memories yet in this chat.',
        [NOT_IN_USE_REASON.NONE_IN_USE]: 'No collection is in use in this chat. Choose one on the AutoSync page.',
        [NOT_IN_USE_REASON.SEVERAL_IN_USE]: 'Several collections are locked to this chat. Keep one on the AutoSync page.',
        [NOT_IN_USE_REASON.OTHER_BACKEND]: 'The collection of this chat is on another vector backend. Switch back on the Core page.',
    }[reason];
}

/** @returns {Promise<Node[]>} The dialog's content under its title */
async function recapContent(settings, uuid) {
    const inUse = collectionInUse(settings);
    const own = inUse.collection;
    if (!own) return [element('p', noCollectionWords(inUse.reason), true)];
    const records = await listWholeStoryEvents(own.collectionId, settings);
    if (!records) return [element('p', 'The memory could not be read.', true)];

    const messages = storyMessages();
    const isolated = Boolean(settings.eventbase_branch_isolation);
    const current = isolated ? currentMemory(messages, [own.registryKey, own.collectionId]) : branchCheck(messages);
    const { events, threads } = buildRecap(records, current);
    const note = settings.story_state_enabled === true && !isolated ? currentStoryStateText(uuid, messages).trim() : '';

    const hidden = records.filter(record => !current(record)).length;

    const content = [];
    if (own.isPaused) content.push(element('p', 'This collection is paused: replies do not read it.', true));
    if (hidden) content.push(element('p', hiddenNotice(hidden, threads.length > 0, settings.ui_language)));
    if (events.length) content.push(element('h4', 'Latest events', true), eventList(events, messages, own.name || ''));
    if (threads.length) content.push(element('h4', 'Open threads', true), list(threads));
    if (note) {
        const block = element('p', note);
        block.className = 'vfx-recap-note';
        content.push(element('h4', 'Current situation', true), block);
    }
    // A paused collection's line alone would leave an empty memory unsaid.
    if (content.length === (own.isPaused ? 1 : 0)) content.push(element('p', 'No memories yet in this chat.', true));
    return content;
}

// A second click while the dialog is up opens nothing.
let isOpen = false;

/** Show the open chat's recap, the dialog at once and the memory once read. */
export async function openRecap() {
    if (isOpen) return;
    isOpen = true;
    try {
        const settings = extension_settings.vecttauri;
        const uuid = getChatUUID();
        const body = document.createElement('div');
        body.className = 'vfx-recap';
        const show = content => {
            body.replaceChildren(element('h3', 'Where were we?', true), ...content);
            localizePanel(body, settings.ui_language);
        };
        show([element('p', 'Reading the memory…', true)]);
        const closed = noticePopup([], { body });
        let content;
        try {
            content = await recapContent(settings, uuid);
        } catch (error) {
            log.warn('[VectFox] Where were we? could not read the memory:', error);
            content = [element('p', 'The memory could not be read.', true)];
        }
        if (getChatUUID() !== uuid) content = [element('p', 'The chat changed while the memory was read.', true)];
        show(content);
        await closed;
    } finally {
        isOpen = false;
    }
}
