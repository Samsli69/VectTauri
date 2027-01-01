/**
 * The living lorebook's text in every World Info scan: SillyTavern hands the entries it loaded to its listeners before
 * it scans them, each a copy, and the text of those the story changed is set there, so they go in as this chat has them
 * whether their keys or LoreBase bring them in. Nothing of the lorebook, its keys or LoreBase's vectors changes.
 */
import { eventSource, event_types } from '../../sillytavern/events.js';
import { log } from '../../sillytavern/log.js';
import { extension_settings } from '../../sillytavern/settings.js';
import { livingTextReader } from '../../shared/living-lore.js';
import { collectionInUse, readEntityMerges } from '../eventbase/index.js';

const LISTS = ['globalLore', 'characterLore', 'chatLore', 'personaLore'];

/** StoryArc's entity merges of the open chat's collection, so a name merged with the persona's reads as theirs too. */
function chatMerges() {
    const collection = collectionInUse(extension_settings.vecttauri).collection;
    return collection ? readEntityMerges([collection.registryKey]) : {};
}

/** A failure leaves the scan as SillyTavern loaded it. */
function setLivingTexts(loaded) {
    try {
        const textOf = livingTextReader({ merges: chatMerges() });
        let count = 0;
        for (const entry of LISTS.flatMap(list => loaded?.[list] ?? [])) {
            const text = textOf(entry.world, entry);
            if (text === entry.content) continue;
            entry.content = text;
            count += 1;
        }
        if (count) log.verbose(`Living lorebook: ${count} entries of this scan carry this chat's text`);
    } catch (error) {
        log.warn("Living lorebook: this scan sends the lorebooks' own text:", error);
    }
}

/**
 * Called once at start-up, after initializeLoreBase: listeners run in the order they were added, so the books LoreBase
 * adds to the chat are in the scan by then, and LoreBase's arming, which is made the last, reads the texts set here.
 */
export function initializeLivingLoreScan() {
    eventSource.on(event_types.WORLDINFO_ENTRIES_LOADED, setLivingTexts);
}
