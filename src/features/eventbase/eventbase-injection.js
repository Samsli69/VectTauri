// Re-exports from shared/eventbase-injection-core.js (single source of truth), but for
// formatStoryArcForInjection, which needs StoryArc's everyday-word notes, computed here
// since src/shared/ never imports a feature.
import { formatStoryArcForInjection as formatStoryArcForInjectionCore } from '../../shared/eventbase-injection-core.js';
import { everydayWordNotes } from './story-arc-entity-core.js';

export {
    formatCoreFactsBlock,
    formatEventsForInjectionDetailed,
    formatLabelledStoryLine,
    formatStoryLine,
    isStoryArcBlock,
    storyLinePosition,
} from '../../shared/eventbase-injection-core.js';

/**
 * formatStoryArcForInjection, with who its lines' everyday words mean (everydayWordsOfPeople).
 * Takes the shared formatter's options object, or, as upstream does, the everyday words
 * array as the fourth argument.
 *
 * @param {object[]} events - In time order
 * @param {string} shape - The question shape the router chose
 * @param {{name: string, keptName: string}[]} [entityNames] - Other names the player used
 * @param {object|{word: string, keptName: string}[]} [fourth] - The shared formatter's options, or everydayWords
 * @param {object} [fifth] - The shared formatter's options when fourth is everydayWords
 * @returns {{text: string, includedCount: number, requestedCount: number}}
 */
export function formatStoryArcForInjection(events, shape, entityNames = [], fourth = {}, fifth) {
    const isEverydayWords = Array.isArray(fourth);
    const options = isEverydayWords ? (fifth ?? {}) : (fourth ?? {});
    const everydayWords = isEverydayWords ? fourth : (options.everydayWords ?? []);
    if (!everydayWords.length) return formatStoryArcForInjectionCore(events, shape, entityNames, options);
    return formatStoryArcForInjectionCore(events, shape, entityNames, {
        ...options,
        everydayWordNotesFor: text => everydayWordNotes(text, everydayWords),
    });
}
