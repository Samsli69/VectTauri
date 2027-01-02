/**
 * ============================================================================
 * STORY ARC MERGE SUGGESTIONS, ASKED
 * ============================================================================
 * After an EventBase run adds events to the chat's collection in use, a popup offers
 * the names that look like one person (findMergeSuggestions): each pair Merge, Not
 * the same person or Decide later. Merge is the Entity tab's merge, saved and
 * announced the same way; a refused pair is stored and never offered again. It asks
 * only with the setting on, one popup at a time, while no reply is being sent and no
 * other popup is open: until then it looks again every few seconds, for 10 minutes
 * at most, and never closes another popup. It opens on Later, as it opens on its own.
 * Never throws.
 * ============================================================================
 */

import { log } from '../../sillytavern/log.js';
import { is_send_press } from '../../sillytavern/generation.js';
import { field, fieldLabel, select, selectOption } from '../../shared/gui-dna/gui-dna-core.js';
import { announceEntityNamesMerged } from './eventbase-announcements.js';
import {
    readDismissedMerges, readEntityMerges, readEntityNameRules, readHiddenEntityNames, saveDismissedMerges, saveEntityMerges,
} from './story-arc-entities.js';
import { listEntities, mergeEntityNames, wordsByKind } from './story-arc-entity-core.js';
import { dismissedPairKey, findMergeSuggestions } from './story-arc-merge-suggestions-core.js';
import { readChatStoryEvents } from './story-arc-links.js';

const CHOICE_ID = 'VectFox_story_arc_merge_suggestion_';
const MERGE = 'merge';
const REFUSE = 'refuse';
const LATER = 'later';
const NOTHING_DONE = Object.freeze({ merged: 0, refused: 0 });
const LOOK_AGAIN_MS = 2000;
const LONGEST_WAIT_MS = 10 * 60 * 1000;
let isAsking = false;
let lookAgainTimer = null;

/** Whether the popup would cover something: a reply being sent, or another popup. */
const isBlocked = isAnotherPopupOpen => is_send_press || isAnotherPopupOpen();

/** Ask again once nothing covers the popup: a later run's offer replaces an earlier one's. */
function askLater(run, settings, options, since = Date.now()) {
    clearTimeout(lookAgainTimer);
    lookAgainTimer = setTimeout(() => {
        if (Date.now() - since >= LONGEST_WAIT_MS) return;
        void suggestEntityMerges(run, settings, { ...options, waitingSince: since });
    }, LOOK_AGAIN_MS);
}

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
 * @param {{rewritesEntityLore?: boolean, waitingSince?: number}} [options] - rewritesEntityLore: Entity-Lore is on, so
 *   a merge rewrites the character's entry, which the popup says; waitingSince: when the offer started waiting (askLater)
 * @returns {Promise<{merged: number, refused: number}>} What the user applied; nothing while the offer waits
 */
export async function suggestEntityMerges(run, settings, options = {}) {
    const { rewritesEntityLore = false, waitingSince } = options;
    if (settings?.story_arc_suggest_merges === false || !(run?.eventsAdded > 0) || isAsking) return NOTHING_DONE;
    isAsking = true;
    try {
        const { formPopup, isAnotherPopupOpen } = await import('../../sillytavern/popup.js');
        if (isBlocked(isAnotherPopupOpen)) {
            askLater(run, settings, options, waitingSince);
            return NOTHING_DONE;
        }
        const chat = await readChatStoryEvents(settings);
        if (chat.problem || chat.collectionId !== run.collectionId) return NOTHING_DONE;
        const { registryKey, events } = chat;
        const nameRules = readEntityNameRules([registryKey]);
        const { merges } = nameRules;
        const pairs = findMergeSuggestions(listEntities(events, nameRules, 'people'), merges, readDismissedMerges(registryKey), readHiddenEntityNames(registryKey));
        if (!pairs.length) return NOTHING_DONE;
        // The read takes a while: look again just before the popup opens.
        if (isBlocked(isAnotherPopupOpen)) {
            askLater(run, settings, options, waitingSince);
            return NOTHING_DONE;
        }
        const form = suggestionsForm(pairs);
        const isApplied = await formPopup([
            { text: 'These names may be the same person' },
            { text: 'Merge makes StoryArc read them as one person. Stored events stay as they are, and Split on the Entity tab undoes it.' },
            ...(rewritesEntityLore ? [{ text: "A merge rewrites that character's Entity-Lore entry: 2 calls to the LoreBase model." }] : []),
        ], form, { okButton: 'Apply', cancelButton: 'Later', isCostly: true });
        if (!isApplied) return NOTHING_DONE;
        return await applyChoices(registryKey, pairs, pairs.map((pair, index) => form.querySelector(`#${CHOICE_ID}${index}`)?.value ?? LATER));
    } catch (error) {
        log.warn('StoryArc: the merge suggestions could not be shown:', error);
        return NOTHING_DONE;
    } finally {
        isAsking = false;
    }
}

async function applyChoices(registryKey, pairs, choices) {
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
        // Announce each kept entity as the Entity tab does: its names apart from its everyday words, so Entity-Lore can
        // write one entry from every name without being handed a word anyone can be called by.
        const nameRules = readEntityNameRules([registryKey]);
        for (const keptName of new Set(merged)) {
            const entityWords = wordsByKind(nameRules, merges[keptName] ?? []);
            announceEntityNamesMerged({ collectionKey: registryKey, keptName, otherNames: entityWords.names, everydayWords: entityWords.everydayWords });
        }
        // The Entity tab may be open behind the popup.
        const { refreshEntityTab } = await import('./story-arc-page.js');
        refreshEntityTab(registryKey);
    }
    if (refused.length) saveDismissedMerges(registryKey, [...readDismissedMerges(registryKey), ...refused]);
    return { merged: merged.length, refused: refused.length };
}
