/**
 * ============================================================================
 * STORY ARC MERGE SUGGESTIONS, ASKED
 * ============================================================================
 * After an EventBase run adds events to the chat's collection in use, a popup offers
 * the names that look like one person (findMergeSuggestions): each pair Merge, Not
 * the same person or Decide later. Merge is the Entity tab's merge, saved and
 * announced the same way; a refused pair is stored and never offered again. It asks
 * only with the setting on, while no reply is being sent and no other popup is open,
 * one popup at a time; otherwise it waits for the next run. Never throws.
 * ============================================================================
 */

import { log } from '../../sillytavern/log.js';
import { is_send_press } from '../../sillytavern/generation.js';
import { field, fieldLabel, select, selectOption } from '../../shared/gui-dna/gui-dna-core.js';
import { announceEntityNamesMerged } from './eventbase-announcements.js';
import {
    readDismissedMerges, readEntityMerges, saveDismissedMerges, saveEntityMerges, shownEntityRows,
} from './story-arc-entities.js';
import { listEntities, mergeEntityNames } from './story-arc-entity-core.js';
import { dismissedPairKey, findMergeSuggestions } from './story-arc-merge-suggestions-core.js';
import { readChatStoryEvents } from './story-arc-links.js';

const CHOICE_ID = 'VectFox_story_arc_merge_suggestion_';
const MERGE = 'merge';
const REFUSE = 'refuse';
const LATER = 'later';
const NOTHING_DONE = Object.freeze({ merged: 0, refused: 0 });
let isAsking = false;

const eventsText = count => `${count} ${count === 1 ? 'event' : 'events'}`;

function suggestionsForm(pairs) {
    const form = document.createElement('div');
    form.className = 'vfx-stack';
    form.innerHTML = pairs.map((pair, index) => field([
        fieldLabel({ text: `${pair.otherName} (${eventsText(pair.otherCount)}) → ${pair.keptName} (${eventsText(pair.keptCount)})`, forId: `${CHOICE_ID}${index}` }),
        select({
            id: `${CHOICE_ID}${index}`,
            title: `What to do with ${pair.otherName} and ${pair.keptName}`,
            options: [
                selectOption({ value: MERGE, text: 'Merge', isSelected: true }),
                selectOption({ value: REFUSE, text: 'Not the same person' }),
                selectOption({ value: LATER, text: 'Decide later' }),
            ],
        }),
    ])).join('');
    return form;
}

/**
 * Offer the chat's likely same-person names after an EventBase run, and apply what the user chose.
 *
 * @param {{collectionId: string, eventsAdded: number}} run - What EventBase announces as a run ends
 * @param {object} settings - VectFox settings
 * @param {{rewritesEntityLore?: boolean}} [options] - rewritesEntityLore: Entity-Lore is on, so a merge rewrites the
 *   character's entry, which the popup says
 * @returns {Promise<{merged: number, refused: number}>}
 */
export async function suggestEntityMerges(run, settings, { rewritesEntityLore = false } = {}) {
    if (settings?.story_arc_suggest_merges === false || !(run?.eventsAdded > 0) || isAsking || is_send_press) return NOTHING_DONE;
    isAsking = true;
    try {
        const popup = await import('../../sillytavern/popup.js');
        if (popup.isAnotherPopupOpen()) return NOTHING_DONE;
        const chat = await readChatStoryEvents(settings);
        if (chat.problem || chat.collectionId !== run.collectionId) return NOTHING_DONE;
        const { registryKey, events } = chat;
        const rows = shownEntityRows(registryKey, listEntities(events, readEntityMerges([registryKey]), 'people'));
        const pairs = findMergeSuggestions(rows, readEntityMerges([registryKey]), readDismissedMerges(registryKey));
        if (!pairs.length) return NOTHING_DONE;
        const form = suggestionsForm(pairs);
        const isApplied = await popup.formPopup([
            { text: 'These names may be the same person' },
            { text: 'Merge makes StoryArc read them as one person. Stored events stay as they are, and Split on the Entity tab undoes it.' },
            ...(rewritesEntityLore ? [{ text: "A merge rewrites that character's Entity-Lore entry: 2 calls to the LoreBase model." }] : []),
        ], form, { okButton: 'Apply', cancelButton: 'Later' });
        if (!isApplied) return NOTHING_DONE;
        return applyChoices(registryKey, pairs, pairs.map((pair, index) => form.querySelector(`#${CHOICE_ID}${index}`)?.value ?? LATER));
    } catch (error) {
        log.warn('StoryArc: the merge suggestions could not be shown:', error);
        return NOTHING_DONE;
    } finally {
        isAsking = false;
    }
}

function applyChoices(registryKey, pairs, choices) {
    // Read again: the Entity tab may have merged or split while the popup was open.
    let merges = readEntityMerges([registryKey]);
    const merged = [];
    const refused = [];
    pairs.forEach((pair, index) => {
        if (choices[index] === MERGE) {
            const result = mergeEntityNames(merges, pair.otherName, pair.keptName);
            if (!result.isMerged) return;
            merges = result.merges;
            merged.push(result.keptName);
        } else if (choices[index] === REFUSE) {
            refused.push(dismissedPairKey(pair.otherName, pair.keptName));
        }
    });
    if (merged.length) {
        saveEntityMerges(registryKey, merges);
        for (const keptName of new Set(merged)) announceEntityNamesMerged({ collectionKey: registryKey, keptName, otherNames: merges[keptName] ?? [] });
    }
    if (refused.length) saveDismissedMerges(registryKey, [...readDismissedMerges(registryKey), ...refused]);
    return { merged: merged.length, refused: refused.length };
}
