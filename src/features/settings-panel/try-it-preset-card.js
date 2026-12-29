/**
 * ============================================================================
 * TRY-IT PRESET — THE CORE PAGE'S CARD
 * ============================================================================
 * One button turns on the memory switches TRY_IT_PRESET names, and auto-sync for the
 * open chat when that chat already has a collection. Before anything changes, a dialog
 * lists every switch that will move and what still keeps the memory from running
 * (Qdrant, a model, no collection); it also says that the backend, profiles, keys and
 * models are not touched. Undo restores the switches from before the preset, and the
 * chat's auto-sync if the preset turned it on; it stays available until the page is
 * reloaded.
 *
 * Auto-sync is per collection, not a setting: the card reads the open chat's status
 * with getChatAutoSyncStatus, turns auto-sync on for the collection in use when it is
 * off, and stamps the start marker at the chat's length so the preset reads the chat
 * from now on instead of backfilling it. A chat with no collection is left alone and
 * the dialog says to vectorize it once, or to start a new chat (Auto-sync new chats
 * then creates its collection at the first message).
 * ============================================================================
 */
import { getCurrentChatId } from '../../sillytavern/chat.js';
import { log } from '../../sillytavern/log.js';
import { confirmPopup } from '../../sillytavern/popup.js';
import { extension_settings, saveSettingsDebounced } from '../../sillytavern/settings.js';
import { toast } from '../../shared/toast.js';
import { setShown } from '../../shared/gui-dna/gene-behaviours.js';
import { clearAutoSyncMarker, getChatAutoSyncStatus, stampAutoSyncMarker } from '../eventbase/index.js';
import { setCollectionAutoSync } from '../collections/index.js';
import { entityLoreBlocker } from '../entity-lore/index.js';
import {
    TRY_IT_PRESET, TRY_IT_PRESET_ELEMENT_ID, TRY_IT_PRESET_LABELS,
    restoreTryItPreset, tryItPresetChanges, tryItPresetSnapshot,
} from './try-it-preset-core.js';

const LOG = '[VectFox-TryIt]';
// What undo needs: the whitelisted switches as they were, and the auto-sync change the
// preset made, if any. Session-only: reloading the page forgets it, as the card says.
let lastPreset = null;

const elementOf = id => document.getElementById(id);
const formatValue = value => (value === undefined ? 'not set' : typeof value === 'boolean' ? (value ? 'on' : 'off') : String(value));

/** Show a line under the card's buttons; the card's only place for an outcome. */
function setStatus(text) {
    const status = elementOf(TRY_IT_PRESET_ELEMENT_ID.status);
    if (status) status.textContent = text;
}

/** Undo is offered only while the preset can be taken back. */
function paintUndo() {
    const undo = elementOf(TRY_IT_PRESET_ELEMENT_ID.undo);
    setShown(undo, Boolean(lastPreset));
}

/**
 * The open chat's auto-sync status, or why it could not be read. Never throws: the
 * preset still applies its switches when the status cannot be read.
 *
 * @param {object} settings - VectFox settings
 * @returns {Promise<{chatId: string|null, status: object|null}>}
 */
async function readChatState(settings) {
    const chatId = getCurrentChatId();
    if (!chatId) return { chatId: null, status: null };
    try {
        return { chatId, status: await getChatAutoSyncStatus(settings) };
    } catch (error) {
        log.warn(`${LOG} the open chat's auto-sync status could not be read:`, error);
        return { chatId, status: null };
    }
}

/**
 * What the confirmation shows: each switch that moves, what still keeps the memory
 * from running, the chat's auto-sync, and what the preset never changes.
 *
 * @param {object} settings - VectFox settings as they are
 * @param {{chatId: string|null, status: object|null}} chat - From readChatState
 * @returns {object[]} Lines for confirmPopup (sillytavern/popup-core.js)
 */
function previewLines(settings, chat) {
    const changes = tryItPresetChanges(settings);
    const lines = changes.map(({ key, from, to }) => ({
        icon: 'fa-toggle-on',
        text: TRY_IT_PRESET_LABELS[key],
        name: `${formatValue(from)} → ${formatValue(to)}`,
    }));
    if (!changes.length) lines.push({ text: 'The memory switches are already on.' });

    const preview = { ...settings, ...TRY_IT_PRESET };
    if (preview.enabled === false) {
        lines.push({ icon: 'fa-triangle-exclamation', text: 'VectFox is turned off. Turn it on on the Action page; the switches are saved, but nothing runs until then.' });
    }
    if (preview.vector_backend !== 'qdrant') {
        lines.push({ icon: 'fa-triangle-exclamation', text: 'Qdrant is not the vector backend. StoryArc, LoreBase and Entity-Lore will stay inactive until it is.' });
    } else if (preview.enabled !== false) {
        const blocker = entityLoreBlocker(preview);
        if (blocker) lines.push({ icon: 'fa-triangle-exclamation', text: blocker.fix });
    }

    if (!chat.chatId) {
        lines.push({ icon: 'fa-triangle-exclamation', text: 'No chat is open. Auto-sync is left as it is; open a chat and apply again.' });
    } else if (!chat.status) {
        lines.push({ icon: 'fa-triangle-exclamation', text: "This chat's auto-sync status could not be read; auto-sync is left as it is." });
    } else if (chat.status.state === 'no-collection') {
        lines.push({ icon: 'fa-circle-info', text: 'This chat has no collection yet. Vectorize it once, or start a new chat (Auto-sync new chats creates its collection at the first message), then apply the preset again.' });
    } else if (chat.status.state === 'none-locked') {
        lines.push({ icon: 'fa-circle-info', text: 'This chat has collections but none in use. Pick one on the AutoSync page; auto-sync is left as it is.' });
    } else if (chat.status.registryKey && !chat.status.isAutoSyncOn) {
        lines.push({ icon: 'fa-toggle-on', text: 'Auto-sync this chat', name: 'on' });
        const unread = Number.isFinite(chat.status.chatMessageCount) && Number.isFinite(chat.status.readMessageCount)
            ? Math.max(0, chat.status.chatMessageCount - chat.status.readMessageCount)
            : 0;
        if (unread > 0) {
            lines.push({
                icon: 'fa-triangle-exclamation',
                text: `${unread} message${unread === 1 ? ' is' : 's are'} not read yet. Vectorize ${unread === 1 ? 'it' : 'them'} if you want ${unread === 1 ? 'it' : 'them'} remembered; auto-sync starts from now on.`,
            });
        }
    }

    if (lastPreset) lines.push({ icon: 'fa-rotate-left', text: 'Applying replaces the previous undo.' });
    lines.push({ text: 'Models, profiles, keys and the vector backend are not changed.' });
    return lines;
}

/**
 * Apply the preset after the user confirms its preview. Global switches are saved
 * first; auto-sync is then turned on for the open chat's collection when it is off,
 * with the start marker at the chat's length. Nothing is written when the preview is
 * cancelled, and the chat's auto-sync is left alone when the chat changed meanwhile.
 *
 * @param {object} settings - VectFox settings
 * @param {() => Promise<void>|void} [refresh] - Redraw the panel's controls from the settings
 * @returns {Promise<void>}
 */
async function applyPreset(settings, refresh) {
    const changes = tryItPresetChanges(settings);
    const chat = await readChatState(settings);
    const needsAutoSync = Boolean(chat.chatId && chat.status?.registryKey && !chat.status.isAutoSyncOn);
    if (!changes.length && !needsAutoSync) {
        setStatus('The memory switches are already on. Nothing changed.');
        toast.info('The memory switches are already on.', 'Try-it preset');
        return;
    }
    if (!await confirmPopup(previewLines(settings, chat), { okButton: 'Apply the preset' })) return;

    const snapshot = tryItPresetSnapshot(settings);
    Object.assign(settings, TRY_IT_PRESET);
    Object.assign(extension_settings.vecttauri, settings);
    saveSettingsDebounced();

    let autoSync = null;
    let warning = '';
    if (chat.chatId && getCurrentChatId() !== chat.chatId) {
        warning = ' The chat changed while the preview was open, so auto-sync was left as it is.';
    } else if (chat.status?.registryKey && !chat.status.isAutoSyncOn) {
        try {
            setCollectionAutoSync(chat.status.registryKey, true);
            await stampAutoSyncMarker(chat.status.registryKey, settings, { floor: 'chatLength' });
            autoSync = { registryKey: chat.status.registryKey, wasOn: false };
            globalThis.document?.dispatchEvent(new CustomEvent('vectfox:collections-updated'));
        } catch (error) {
            log.warn(`${LOG} auto-sync could not be turned on for ${chat.status.registryKey}:`, error);
            warning = ` Auto-sync was not turned on: ${error?.message || String(error)}`;
        }
    }

    lastPreset = { snapshot, autoSync };
    await refresh?.();
    setStatus(`The preset is applied.${warning} Undo is available until the page is reloaded.`);
    paintUndo();
    toast.success('The Try-it preset is applied.', 'Try-it preset');
}

/**
 * Restore the switches from before the preset and turn the chat's auto-sync back off
 * if the preset turned it on. The dialog lists what moves back; cancelling changes
 * nothing.
 *
 * @param {object} settings - VectFox settings
 * @param {() => Promise<void>|void} [refresh] - Redraw the panel's controls from the settings
 * @returns {Promise<void>}
 */
async function undoPreset(settings, refresh) {
    if (!lastPreset) return;
    const lines = [{ text: 'Restores the settings from before the Try-it preset. Changes made after it to these switches are undone too.' }];
    for (const key of Object.keys(TRY_IT_PRESET)) {
        const hadKey = Object.prototype.hasOwnProperty.call(lastPreset.snapshot, key);
        if (hadKey ? settings[key] !== lastPreset.snapshot[key] : Object.prototype.hasOwnProperty.call(settings, key)) {
            lines.push({
                icon: 'fa-rotate-left',
                text: TRY_IT_PRESET_LABELS[key],
                name: hadKey ? `${formatValue(settings[key])} → ${formatValue(lastPreset.snapshot[key])}` : `${formatValue(settings[key])} → not set`,
            });
        }
    }
    if (lastPreset.autoSync) lines.push({ icon: 'fa-toggle-off', text: 'Auto-sync this chat', name: 'off' });
    if (!await confirmPopup(lines, { okButton: 'Undo the preset' })) return;

    restoreTryItPreset(settings, lastPreset.snapshot);
    Object.assign(extension_settings.vecttauri, settings);
    saveSettingsDebounced();

    let warning = '';
    if (lastPreset.autoSync) {
        try {
            setCollectionAutoSync(lastPreset.autoSync.registryKey, lastPreset.autoSync.wasOn);
            if (!lastPreset.autoSync.wasOn) clearAutoSyncMarker(lastPreset.autoSync.registryKey);
            globalThis.document?.dispatchEvent(new CustomEvent('vectfox:collections-updated'));
        } catch (error) {
            log.warn(`${LOG} auto-sync could not be restored for ${lastPreset.autoSync.registryKey}:`, error);
            warning = ` Auto-sync was not restored: ${error?.message || String(error)}`;
        }
    }

    lastPreset = null;
    await refresh?.();
    setStatus(`The preset is undone.${warning}`);
    paintUndo();
    toast.info('The Try-it preset is undone.', 'Try-it preset');
}

/**
 * Wire the card's two buttons. Called once, when the settings panel is mounted.
 *
 * @param {object} settings - VectFox settings
 * @param {object} [actions]
 * @param {() => Promise<void>|void} [actions.refresh] - Redraws the panel's controls from the settings
 */
export function bindTryItPreset(settings, { refresh } = {}) {
    const onError = (what) => (error) => {
        log.error(`${LOG} the preset could not be ${what}:`, error);
        toast.error(error?.message || String(error), 'Try-it preset');
    };
    elementOf(TRY_IT_PRESET_ELEMENT_ID.apply)?.addEventListener('click', () => {
        void applyPreset(settings, refresh).catch(onError('applied'));
    });
    elementOf(TRY_IT_PRESET_ELEMENT_ID.undo)?.addEventListener('click', () => {
        void undoPreset(settings, refresh).catch(onError('undone'));
    });
    paintUndo();
}
