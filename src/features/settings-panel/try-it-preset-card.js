/**
 * ============================================================================
 * TRY-IT PRESET — THE CORE PAGE'S CARD
 * ============================================================================
 * One button turns on the memory switches TRY_IT_PRESET names, and auto-sync for the
 * open chat when that chat already has a collection. Before anything changes, a dialog
 * lists every switch that will move and what still keeps the memory from running
 * (Qdrant, a model, no collection, LoreBase's selected entries without keys or vectors);
 * it also says that the backend, profiles, keys and models are not touched. A switch
 * whose model cannot run is left at its saved value and
 * the preview names the model to fix, so the preset never turns on LoreBase, StoryArc or
 * Entity-Lore without the model that makes them work. Summarizer Injection and Ghosting
 * are turned off when the chat's auto-sync cannot be on (no chat, no collection in use,
 * enabling failed or the chat changed), as the AutoSync page's checkbox keeps them off
 * beside auto-sync off, and the preview says so; the one-turn auto-sync window is left at
 * its saved value. Undo restores the switches from before the preset, and the chat's auto-sync if the preset turned it on;
 * a changed auto-sync window moves the chat collection's marker on to its first unread message while that collection's
 * auto-sync is on, as the AutoSync page's window slider does. Undo stays available until the page is reloaded.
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
import {
    clearAutoSyncMarker, collectionInUse, describeLlmSetupProblem, getChatAutoSyncStatus, moveAutoSyncMarkerForward,
    resolveStoryLinkLlmConfig, stampAutoSyncMarker,
} from '../eventbase/index.js';
import { setCollectionAutoSync } from '../collections/index.js';
import { embeddingSetupProblem } from '../embedding/index.js';
import { entityLoreBlocker } from '../entity-lore/index.js';
import { NO_READY_SELECTION, loreBaseReplyReadiness, replyModelProblem, unreadyEntriesMessage } from '../lorebase/index.js';
import {
    TRY_IT_PRESET, TRY_IT_PRESET_ELEMENT_ID, TRY_IT_PRESET_LABELS,
    restoreTryItPreset, tryItPresetChanges, tryItPresetSnapshot, tryItPresetSwitches,
} from './try-it-preset-core.js';

const LOG = '[VectFox-TryIt]';
// What undo needs: the whitelisted switches as they were, and the auto-sync change the
// preset made, if any. Session-only: reloading the page forgets it, as the card says.
let lastPreset = null;
// The switches that need the chat's auto-sync on: Summarizer Injection injects "the most
// recent N events" and Ghosting takes read messages out, so without auto-sync they would
// read stale events as if they were fresh (the AutoSync checkbox turns Summarizer Injection
// off for the same reason, settings-panel.js). Summarizer Injection also holds the window
// at one turn.
const AUTO_SYNC_SWITCHES = Object.freeze([
    'summarizer_injection_enabled',
    'eventbase_ghost_enabled',
    'eventbase_autosync_window_turns',
]);
// The auto-sync-only switches that are turned off when they were on: without auto-sync, Summarizer Injection would
// inject old events as the latest and Ghosting would take messages out on that basis, so they cannot stay on. The
// auto-sync window is left at its saved value.
const AUTO_SYNC_OFF = Object.freeze({
    summarizer_injection_enabled: false,
    eventbase_ghost_enabled: false,
});

const elementOf = id => document.getElementById(id);
const formatValue = value => (value === undefined ? 'not set' : typeof value === 'boolean' ? (value ? 'on' : 'off') : String(value));
const windowTurnsOf = settings => settings?.eventbase_autosync_window_turns ?? 1;

/**
 * LoreBase's embedding problem as the memory sees it, or '' when VectFox's embedding
 * model can run: the same sentence lorebase-setup.js's vectorWritingProblem gives.
 *
 * @param {object} settings - VectFox settings
 * @returns {string}
 */
function embeddingProblemOf(settings) {
    const problem = embeddingSetupProblem(settings);
    if (!problem) return '';
    const sentence = /[.!?]$/.test(problem) ? problem : `${problem}.`;
    const where = sentence.includes('Core page') ? '' : ' Set it on the Core page.';
    return `VectFox's embedding model writes LoreBase's vectors, and it cannot run yet: ${sentence}${where}`;
}

/**
 * StoryArc's link model problem when it cannot run, or '' when it can: the sentence StoryArc's
 * own setup warning gives, naming it without saying it is on since the preset keeps it off.
 *
 * @param {object} settings - VectFox settings
 * @returns {string}
 */
function storyArcLinkProblemOf(settings) {
    const connection = resolveStoryLinkLlmConfig(settings);
    if (connection.ok) return '';
    return describeLlmSetupProblem('StoryArc', connection.reason, connection.problem, { isOn: false });
}

/**
 * Why LoreBase sends nothing in this chat, as a reply reads its selection, or '' when at least one selected entry is
 * ready and none is left out: no lorebook locked to this chat or its character has selected entries, selected entries
 * without their keys or vectors (all of them or some, in the words of a reply's notice), or a selection that could not
 * be read.
 *
 * @param {object} settings - VectFox settings
 * @returns {Promise<string>}
 */
async function loreBaseSelectionProblemOf(settings) {
    const readiness = await loreBaseReplyReadiness(settings);
    if (readiness.problem) {
        log.warn(`${LOG} the chat's LoreBase selection could not be read:`, readiness.problem);
        return "This chat's LoreBase selection could not be read, so LoreBase may send nothing until its keys and vectors are generated.";
    }
    if (!readiness.decidedCount) return `${NO_READY_SELECTION} Choose entries on the WorldInfo page, then press Generate all to write their keys and vectors.`;
    if (!readiness.readyCount) return `${NO_READY_SELECTION} ${unreadyEntriesMessage(readiness.unreadyBooks)}`;
    if (readiness.unreadyCount) return unreadyEntriesMessage(readiness.unreadyBooks);
    return '';
}

/**
 * Whether the open chat's auto-sync is on, can be turned on by the preset, or cannot: only a
 * chat whose collection is in use has a registry key to turn it on for.
 *
 * @param {{chatId: string|null, status: object|null}|null} chat - From readChatState
 * @returns {'on'|'can-enable'|'none'}
 */
function autoSyncReadiness(chat) {
    if (!chat?.chatId || !chat.status || chat.status.state === 'no-chat' || !chat.status.registryKey) return 'none';
    return chat.status.isAutoSyncOn ? 'on' : 'can-enable';
}

/**
 * The auto-sync-only switches that are on and must be turned off because the chat's auto-sync is not on.
 *
 * @param {object} settings - VectFox settings
 * @returns {Record<string, false>} The switches to write off, empty when both are already off
 */
function autoSyncOffSwitches(settings) {
    return Object.fromEntries(Object.entries(AUTO_SYNC_OFF).filter(([key]) => settings?.[key] === true));
}

/**
 * Move the chat collection's auto-sync marker on to its first unread message when the auto-sync window changed, as the
 * AutoSync page's window slider does (settings-panel.js): with a new window size, auto-sync starts from the current tip
 * instead of mixing messages read at the old size. Only a collection whose auto-sync is on has a marker to move; with
 * auto-sync off nothing is touched. The marker never moves back, so the messages Keep up from here skipped stay skipped.
 *
 * @param {object} settings - VectFox settings as they are now
 * @param {number} previousTurns - The window turns before the change, as the slider remembers it
 * @returns {Promise<string>} Warning to add to the card's status, '' when nothing failed
 */
async function restampForWindowChange(settings, previousTurns) {
    if (windowTurnsOf(settings) === previousTurns) return '';
    try {
        const { collection } = collectionInUse(extension_settings.vecttauri);
        if (collection?.isAutoSyncOn) await moveAutoSyncMarkerForward(collection.registryKey, extension_settings.vecttauri);
        return '';
    } catch (error) {
        log.warn(`${LOG} the auto-sync marker could not be moved on after the window changed:`, error);
        return ` The auto-sync marker was not moved on: ${error?.message || String(error)}`;
    }
}

/**
 * What the preset would do to the switches, and what keeps its features from running. LoreBase
 * stays off without the model that picks each reply's entries (replyModelProblem), VectFox's
 * embedding model or LoreBase's own model; StoryArc mode stays off without its link model; and
 * Entity-Lore stays off without both features. When the chat's auto-sync cannot be on, Summarizer Injection and
 * Ghosting are turned off if they were on (`off`) and the one-turn window stays at its saved value. A held switch keeps
 * its saved value.
 *
 * @param {object} settings - VectFox settings as they are
 * @param {{chatId: string|null, status: object|null}|null} [chat] - From readChatState
 * @returns {{preview: object, entityBlocker: object|null, embedding: string, replyModel: string,
 *   storyArc: string, readiness: 'on'|'can-enable'|'none', switches: object, held: {key: string, why: string}[],
 *   off: Record<string, false>}}
 */
function presetPlan(settings, chat = null) {
    const preview = { ...settings, ...TRY_IT_PRESET };
    const entityBlocker = preview.enabled !== false && preview.vector_backend === 'qdrant' ? entityLoreBlocker(preview) : null;
    const embedding = embeddingProblemOf(settings);
    const replyModel = replyModelProblem(settings);
    const loreBaseProblem = replyModel || embedding || (entityBlocker?.need === 'lorebase_model' ? entityBlocker.fix : '');
    const storyArc = storyArcLinkProblemOf(settings);
    const readiness = autoSyncReadiness(chat);
    const off = readiness === 'none' ? autoSyncOffSwitches(settings) : {};
    const held = [];
    if (loreBaseProblem) {
        held.push({ key: 'lorebase_enabled', why: loreBaseProblem });
        held.push({ key: 'entity_lore_enabled', why: "Entity-Lore's entries go through LoreBase." });
    }
    if (storyArc) {
        held.push({ key: 'story_arc_mode_enabled', why: storyArc });
        if (!loreBaseProblem) held.push({ key: 'entity_lore_enabled', why: 'Entity-Lore counts characters in StoryArc events.' });
    }
    if (readiness === 'none') {
        for (const key of AUTO_SYNC_SWITCHES) held.push({ key, why: "It needs the chat's auto-sync." });
    }
    return {
        preview, entityBlocker, embedding, replyModel, storyArc, readiness, off,
        switches: { ...tryItPresetSwitches(held.map(entry => entry.key)), ...off },
        held,
    };
}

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
 * from running, the switches left off until their model can run, the chat's auto-sync,
 * and what the preset never changes.
 *
 * @param {object} settings - VectFox settings as they are
 * @param {{chatId: string|null, status: object|null}} chat - From readChatState
 * @param {ReturnType<typeof presetPlan>} [plan] - From presetPlan, for the settings and chat as they are
 * @param {string} [loreBaseSelection] - Why LoreBase sends nothing in this chat, from loreBaseSelectionProblemOf
 * @returns {object[]} Lines for confirmPopup (sillytavern/popup-core.js)
 */
function previewLines(settings, chat, plan = presetPlan(settings, chat), loreBaseSelection = '') {
    const changes = tryItPresetChanges(settings, plan.switches);
    const lines = changes.map(({ key, from, to }) => ({
        icon: 'fa-toggle-on',
        text: TRY_IT_PRESET_LABELS[key],
        name: `${formatValue(from)} → ${formatValue(to)}`,
    }));
    if (!changes.length) {
        lines.push({ text: tryItPresetChanges(settings).length ? 'No memory switch can be turned on yet.' : 'The memory switches are already on.' });
    }

    const preview = plan.preview;
    if (preview.enabled === false) {
        lines.push({ icon: 'fa-triangle-exclamation', text: 'VectFox is turned off. Turn it on on the Action page; the switches are saved, but nothing runs until then.' });
    }
    if (preview.vector_backend !== 'qdrant') {
        lines.push({ icon: 'fa-triangle-exclamation', text: 'Qdrant is not the vector backend. StoryArc, LoreBase and Entity-Lore will stay inactive until it is.' });
    } else if (preview.enabled !== false && plan.entityBlocker) {
        lines.push({ icon: 'fa-triangle-exclamation', text: plan.entityBlocker.fix });
    }
    if (plan.replyModel) lines.push({ icon: 'fa-triangle-exclamation', text: plan.replyModel });
    if (plan.embedding) lines.push({ icon: 'fa-triangle-exclamation', text: plan.embedding });
    if (plan.storyArc) lines.push({ icon: 'fa-triangle-exclamation', text: plan.storyArc });
    if (loreBaseSelection) lines.push({ icon: 'fa-triangle-exclamation', text: loreBaseSelection });

    if (!chat.chatId || chat.status?.state === 'no-chat') {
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

    const offLabels = Object.keys(plan.off).map(key => TRY_IT_PRESET_LABELS[key]);
    if (offLabels.length) {
        lines.push({
            icon: 'fa-triangle-exclamation',
            text: `${offLabels.join(' and ')} ${offLabels.length === 1 ? 'is' : 'are'} turned off: ${offLabels.length === 1 ? 'it needs' : 'they need'} the chat's auto-sync, which cannot be on here.`,
        });
    }
    for (const { key } of plan.held) {
        if (settings?.[key] === TRY_IT_PRESET[key]) continue;
        // The auto-sync window is a number, not a switch: when it is held it keeps its saved value and is never off.
        const isNumber = typeof TRY_IT_PRESET[key] === 'number';
        const saved = key === 'eventbase_autosync_window_turns' ? windowTurnsOf(settings) : settings?.[key];
        lines.push({
            icon: 'fa-triangle-exclamation',
            text: `${TRY_IT_PRESET_LABELS[key]} is ${isNumber ? `left at its saved value (${formatValue(saved)})` : 'left off'}.`,
        });
    }
    if (lastPreset) lines.push({ icon: 'fa-rotate-left', text: 'Applying replaces the previous undo.' });
    lines.push({ text: 'Models, profiles, keys and the vector backend are not changed.' });
    return lines;
}

/**
 * Apply the preset after the user confirms its preview. Auto-sync is turned on for the open
 * chat's collection when it is off, with the start marker at the chat's length, and the
 * switches are saved; when auto-sync is not on (no collection in use, enabling failed, or the chat
 * changed meanwhile), Summarizer Injection and Ghosting are turned off if they were on and the
 * one-turn window is left at its saved value. A changed window moves the chat collection's marker on to its first unread
 * message when auto-sync was already on. Nothing is written when the preview is cancelled.
 *
 * @param {object} settings - VectFox settings
 * @param {() => Promise<void>|void} [refresh] - Redraw the panel's controls from the settings
 * @returns {Promise<void>}
 */
async function applyPreset(settings, refresh) {
    const chat = await readChatState(settings);
    const plan = presetPlan(settings, chat);
    const changes = tryItPresetChanges(settings, plan.switches);
    const needsAutoSync = plan.readiness === 'can-enable';
    if (!changes.length && !needsAutoSync) {
        const blocked = tryItPresetChanges(settings).length > 0;
        if (blocked) {
            const why = plan.held.find(({ key }) => settings?.[key] !== TRY_IT_PRESET[key])?.why ?? '';
            setStatus(`No memory switch can be turned on yet.${why ? ` ${why}` : ''}`);
            toast.info('No memory switch can be turned on yet.', 'Try-it preset');
        } else {
            setStatus('The memory switches are already on. Nothing changed.');
            toast.info('The memory switches are already on.', 'Try-it preset');
        }
        return;
    }
    const willLoreBaseRun = plan.preview.enabled !== false && plan.preview.vector_backend === 'qdrant'
        && Boolean(chat.chatId) && chat.status?.state !== 'no-chat'
        && (settings?.lorebase_enabled === true || !plan.held.some(({ key }) => key === 'lorebase_enabled'));
    const loreBaseSelection = willLoreBaseRun ? await loreBaseSelectionProblemOf(settings) : '';
    if (!await confirmPopup(previewLines(settings, chat, plan, loreBaseSelection), { okButton: 'Apply the preset' })) return;

    const windowBefore = windowTurnsOf(settings);
    const snapshot = tryItPresetSnapshot(settings);

    let autoSync = null;
    let warning = '';
    let isAutoSyncOn = plan.readiness === 'on';
    if (chat.chatId && getCurrentChatId() !== chat.chatId) {
        isAutoSyncOn = false;
        warning = ' The chat changed while the preview was open, so auto-sync was left as it is.';
    } else if (needsAutoSync) {
        try {
            setCollectionAutoSync(chat.status.registryKey, true);
            await stampAutoSyncMarker(chat.status.registryKey, settings, { floor: 'chatLength' });
            autoSync = { registryKey: chat.status.registryKey, wasOn: false };
            isAutoSyncOn = true;
            globalThis.document?.dispatchEvent(new CustomEvent('vectfox:collections-updated'));
        } catch (error) {
            log.warn(`${LOG} auto-sync could not be turned on for ${chat.status.registryKey}:`, error);
            warning = ` Auto-sync was not turned on: ${error?.message || String(error)}`;
        }
    }

    // Summarizer Injection and Ghosting need the chat's auto-sync: when it is not on, they are turned
    // off if they were on, like the AutoSync checkbox turns Summarizer off; the window keeps its saved value.
    const held = [...plan.held];
    const off = { ...plan.off };
    if (!isAutoSyncOn) {
        for (const key of AUTO_SYNC_SWITCHES) {
            if (!held.some(entry => entry.key === key)) held.push({ key, why: "It needs the chat's auto-sync." });
        }
        Object.assign(off, autoSyncOffSwitches(settings));
    }
    const switches = { ...tryItPresetSwitches(held.map(entry => entry.key)), ...off };
    Object.assign(settings, switches);
    Object.assign(extension_settings.vecttauri, settings);
    saveSettingsDebounced();
    // When the preset turned auto-sync on above, its floor stamp at the chat's length already
    // marks the new start; an auto-sync that was already on needs its marker moved on here.
    if (plan.readiness === 'on' && isAutoSyncOn) warning += await restampForWindowChange(settings, windowBefore);

    lastPreset = { snapshot, autoSync };
    await refresh?.();
    const turnedOff = Object.keys(off).map(key => TRY_IT_PRESET_LABELS[key]);
    const isHeldOff = key => typeof TRY_IT_PRESET[key] === 'boolean' && !(key in off) && settings?.[key] !== TRY_IT_PRESET[key];
    const leftOff = held.filter(({ key }) => isHeldOff(key)).map(({ key }) => TRY_IT_PRESET_LABELS[key]);
    const atSavedValue = held.filter(({ key }) => typeof TRY_IT_PRESET[key] === 'number' && settings?.[key] !== TRY_IT_PRESET[key])
        .map(({ key }) => `${TRY_IT_PRESET_LABELS[key]} (${formatValue(key === 'eventbase_autosync_window_turns' ? windowTurnsOf(settings) : settings?.[key])})`);
    setStatus(`The preset is applied.${warning}${turnedOff.length ? ` Turned off: ${turnedOff.join(', ')}.` : ''}${leftOff.length ? ` Left off: ${leftOff.join(', ')}.` : ''}${atSavedValue.length ? ` Left at saved value: ${atSavedValue.join(', ')}.` : ''} Undo is available until the page is reloaded.`);
    paintUndo();
    toast.success('The Try-it preset is applied.', 'Try-it preset');
}

/**
 * Restore the switches from before the preset and turn the chat's auto-sync back off
 * if the preset turned it on, moving the collection's marker on when the window changed
 * while auto-sync stays on. The dialog lists what moves back; cancelling changes nothing.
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

    const windowBefore = windowTurnsOf(settings);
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
    if (!lastPreset.autoSync) warning += await restampForWindowChange(settings, windowBefore);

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
