/**
 * ============================================================================
 * TRY-IT PRESET — CORE
 * ============================================================================
 * The whitelist of memory switches the Core page's Try-it preset turns on, and the
 * pure reads and restores it needs. The card (try-it-preset-card.js) reads the chat
 * and applies the preset; this module never touches SillyTavern or a feature.
 *
 * The whitelist is the contract: it holds memory switches only. The vector backend,
 * the embedding and model providers, their connection profiles and every key stay
 * out, so applying or undoing the preset can never move data or spend a call by
 * itself. A test pins that contract.
 * ============================================================================
 */

/** The memory switches the preset turns on. Values are the ones it sets. */
export const TRY_IT_PRESET = Object.freeze({
    // EventBase and its two companions: retrieve on each reply, inject the recent events,
    // and take old vectorized messages out of the prompt. Ghosting needs the Summarizer,
    // which in turn holds the auto-sync window at one turn.
    should_search_eventbase_on_reply: true,
    summarizer_injection_enabled: true,
    eventbase_ghost_enabled: true,
    eventbase_autosync_window_turns: 1,
    // A new chat gets its collection and auto-sync at the first message, so a test chat
    // needs no manual Vectorize.
    eventbase_auto_sync_new_chats: true,
    // StoryArc, LoreBase and Entity-Lore, the three Qdrant features, plus the persona's
    // own Entity-Lore entry and a short Write at so the first entry is due quickly.
    story_arc_mode_enabled: true,
    lorebase_enabled: true,
    entity_lore_enabled: true,
    entity_lore_write_persona: true,
    entity_lore_write_at_events: 3,
});

/** How each whitelisted switch is named in the preview and the undo dialog. */
export const TRY_IT_PRESET_LABELS = Object.freeze({
    should_search_eventbase_on_reply: 'Search memory on each reply',
    summarizer_injection_enabled: 'Summarizer Injection',
    eventbase_ghost_enabled: 'Ghosting',
    eventbase_autosync_window_turns: 'Auto-sync window (turns)',
    eventbase_auto_sync_new_chats: 'Auto-sync new chats',
    story_arc_mode_enabled: 'StoryArc mode',
    lorebase_enabled: 'Use LoreBase',
    entity_lore_enabled: 'Use Entity-Lore',
    entity_lore_write_persona: 'Write an entry for your persona',
    entity_lore_write_at_events: 'Write at (events)',
});

/** The ids the card's markup and its wiring share. */
export const TRY_IT_PRESET_ELEMENT_ID = Object.freeze({
    card: 'VectFox_try_it_preset_card',
    apply: 'VectFox_try_it_preset_apply',
    undo: 'VectFox_try_it_preset_undo',
    status: 'VectFox_try_it_preset_status',
});

/**
 * The switches to write for the preset, without the keys in `held`: a held switch keeps its
 * saved value, so applying never turns on a feature whose model cannot run.
 *
 * @param {readonly string[]} [held=[]] - Keys of TRY_IT_PRESET to leave at their saved value
 * @returns {object} The switches to write, in the preset's order
 */
export function tryItPresetSwitches(held = []) {
    const isHeld = new Set(held);
    return Object.fromEntries(Object.entries(TRY_IT_PRESET).filter(([key]) => !isHeld.has(key)));
}

/**
 * The switches whose saved value differs from the preset's, in the order the preset
 * names them. A value absent from the settings counts as different.
 *
 * @param {object} settings - VectFox settings
 * @param {object} [switches=TRY_IT_PRESET] - The switches the preset would set
 * @returns {{key: string, from: *, to: *}[]}
 */
export function tryItPresetChanges(settings, switches = TRY_IT_PRESET) {
    return Object.entries(switches)
        .filter(([key, to]) => settings?.[key] !== to)
        .map(([key, to]) => ({ key, from: settings?.[key], to }));
}

/**
 * The whitelisted switches' saved values, for undo. A key absent from the settings is
 * absent from the snapshot too, so restoring deletes it rather than writing undefined.
 *
 * @param {object} settings - VectFox settings
 * @returns {object}
 */
export function tryItPresetSnapshot(settings) {
    const snapshot = {};
    for (const key of Object.keys(TRY_IT_PRESET)) {
        if (Object.prototype.hasOwnProperty.call(settings ?? {}, key)) snapshot[key] = settings[key];
    }
    return snapshot;
}

/**
 * Put the whitelisted switches back as the snapshot had them, deleting the ones the
 * settings did not hold before the preset. Nothing outside the whitelist is read or
 * written.
 *
 * @param {object} settings - VectFox settings, changed in place
 * @param {object} snapshot - From tryItPresetSnapshot
 */
export function restoreTryItPreset(settings, snapshot) {
    for (const key of Object.keys(TRY_IT_PRESET)) {
        if (Object.prototype.hasOwnProperty.call(snapshot ?? {}, key)) settings[key] = snapshot[key];
        else delete settings[key];
    }
}
