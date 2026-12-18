import { formatEventsForInjectionDetailed, formatStoryArcForInjection } from './eventbase-injection.js';
import { consolidateMemories, currentMemory, memoryDetails, memoryTier, retainedMemory } from './memory-tiers.js';
import { branchCheck } from './eventbase-message-hash.js';
import { changedSinceLabels } from './eventbase-subject-keys-core.js';
import { evolutionFor, indexedSocialCue, knownCharacterNames, newestPositionOf, threadDisclosures, withStateHints, withThreadStatus } from './eventbase-subject-index.js';
import { notPresentLabels } from './eventbase-presence-core.js';
import { retrievalLimits } from '../../shared/scene-budget-core.js';

/** Prepended to a non-empty injected block (in eventbase-workflow.js, above its XML wrapper) so retrieved
 * records read as past story context, not present instructions. A code constant, not a setting, so
 * existing installs get it without a defaults migration. */
export const MEMORY_FRAMING = 'The following records describe past story events. Treat them as historical context. Preserve character knowledge boundaries, distinguish past circumstances from present circumstances, and follow the current scene\'s established continuity.';

const _encoder = new TextEncoder();
const _bytes = text => _encoder.encode(typeof text === 'string' ? text : '').length;

/**
 * The byte target the StoryArc block may use under a scene/profile budget or the shared budget.
 * Without caps or a shared finalize it stays Infinity, so StoryArc keeps its previous behavior.
 * Under a profile's EventBase share the block fits that share; under split allocation the shared
 * finalize gives it the room the other blocks leave, exactly as the plain event block gets it.
 * @param {{settings: object, contextSize?: number, shared?: object, topSimilarity?: number|null}} params
 * @returns {number}
 */
function _storyArcByteLimit({ settings, contextSize, shared, topSimilarity }) {
    const scene = settings._sceneBudget;
    if (!scene?.caps && !shared) return Infinity;
    const contextValid = Number.isFinite(contextSize) && contextSize > 0;
    if (!contextValid && !scene) return Infinity;
    const valid = n => Number.isSafeInteger(n) && n >= 0;
    const finite = n => typeof n === 'number' && Number.isFinite(n) ? n : null;
    const limits = scene ? retrievalLimits(scene, topSimilarity) : null;
    const caps = scene?.caps && typeof scene.caps === 'object' ? scene.caps : null;
    const capSum = caps ? Object.values(caps).filter(valid).reduce((sum, n) => sum + n, 0) : null;
    const localLimit = scene
        ? finite(limits?.localBytes) ?? (valid(caps?.eventBase) ? caps.eventBase : Infinity)
        : contextValid ? Math.min(3500, Math.floor(contextSize * 0.08)) * 3 : Infinity;
    const sharedLimit = scene
        ? finite(limits?.sharedBytes) ?? (valid(scene.totalBytes) ? scene.totalBytes : capSum > 0 ? capSum : Infinity)
        : contextValid ? Math.floor(contextSize * 0.15) * 3 : Infinity;
    // A profile share or a plain per-block cap applies locally; split allocation gives
    // retrieved events whatever the other blocks leave in the shared finalize.
    const localApplies = settings.eventbase_adaptive_budget === true || Boolean(scene?.contextProfile)
        || (Boolean(caps) && scene?.allocate !== true);
    if (shared) {
        const usedBytes = Number.isFinite(shared.usedBytes) ? Math.max(0, shared.usedBytes) : 0;
        const available = Number.isFinite(sharedLimit) ? Math.max(0, sharedLimit - usedBytes) : Infinity;
        return Math.min(available, localApplies ? localLimit : Infinity);
    }
    return localApplies ? localLimit : Infinity;
}

/**
 * Make the same memory block for previews, replies and offline replay. The search
 * cache holds unannotated events so each swipe can use its own scene and index.
 * @param {object} params - `settings._sceneBudget` (scene-budget-core.js) replaces the fixed 15% and 8% targets;
 *   `topSimilarity` is the strongest raw match among the events, for its relevance bonus
 * @returns {{text: string, includedCount: number, requestedCount: number, selectedEvents: object[],
 *   budget?: {maxBytes: number, bytes: number, droppedBytes: number, overBytes: number, protectedOverBytes: number,
 *     fullBytes?: number, droppedCount?: number}}}
 */
export function formatRetrievedMemories({ events, storyArcShape, storyArcEntityNames, ownCollection, settings, scene, contextSize, sourceChat, shared, topSimilarity = null }) {
    const current = branchCheck(sourceChat);
    const ownFrames = ownCollection ? [ownCollection.registryKey, ownCollection.collectionId] : [];
    const verified = currentMemory(sourceChat, ownFrames);
    if ((ownCollection && Array.isArray(sourceChat)) || settings.eventbase_branch_isolation) {
        const eligible = settings.eventbase_branch_isolation ? verified : retainedMemory(sourceChat, ownFrames, current);
        if (storyArcShape && !events.every(eligible)) return { text: '', selectedEvents: [], includedCount: 0, requestedCount: events.length };
        if (!storyArcShape) events = events.filter(eligible);
    }
    if (!storyArcShape && settings.eventbase_consolidate_memories) events = consolidateMemories(events, verified);
    const changedSince = settings.eventbase_version_labels === false ? undefined : changedSinceLabels(
        events,
        key => (ownCollection ? newestPositionOf(ownCollection.collectionId, key, current) : null),
        ownFrames, current,
    );
    const notPresent = scene && ownCollection && settings.eventbase_presence_hints !== false ? notPresentLabels({
        ...scene,
        blockEvents: events,
        ownFrames,
        disclosures: (text, from) => threadDisclosures(ownCollection.collectionId, text, from, current),
        knownNames: knownCharacterNames(ownCollection.collectionId),
    }) : undefined;
    let block = ownCollection ? withThreadStatus(events, ownCollection.collectionId, ownCollection.registryKey, current) : events;
    if (ownCollection && settings.eventbase_state_hints === true) {
        block = withStateHints(block, ownCollection.collectionId, ownCollection.registryKey, current);
    }
    if (ownCollection && settings.eventbase_state_hints === true && !storyArcShape && Array.isArray(sourceChat)) {
        let added = 0;
        block = block.map((event, index) => {
            if (added >= 4 || !event._sortFrame || !ownFrames.includes(event._sortFrame) || !current(event)) return event;
            const cue = indexedSocialCue(events[index], ownCollection.collectionId, current);
            if (!cue) return event;
            added++;
            return { ...event, state_hints: [...(event.state_hints ?? []), cue] };
        });
    }
    if (!storyArcShape && settings.eventbase_sensory_memory) {
        block = block.map(event => {
            if (!verified(event) || event.informed_characters?.length) return event;
            const hints = [...(event.state_hints ?? [])];
            for (const [field, text] of Object.entries(memoryDetails(event))) hints.push(field + ': ' + text);
            return { ...event, state_hints: hints };
        });
    }
    if (ownCollection && settings.eventbase_character_evolution === true && Array.isArray(sourceChat)) {
        const history = evolutionFor(ownCollection.collectionId);
        const seen = new Set();
        if (history) block = block.map(event => {
            if (seen.size >= 2 || !event._sortFrame || !ownFrames.includes(event._sortFrame) || !current(event)) return event;
            const cue = history.cue(event, current, seen);
            return cue ? { ...event, state_hints: [...(event.state_hints ?? []), cue] } : event;
        });
    }
    const marks = { changedSince, notPresent };
    // StoryArc chains are selected as a unit. Dropping the middle can reverse the meaning.
    if (storyArcShape) {
        const arcAgeAt = settings.eventbase_arc_compression === true && ownCollection && Array.isArray(sourceChat)
            ? event => ownFrames.includes(event._sortFrame) && Number.isSafeInteger(event.source_window_end) && current(event)
                ? sourceChat.length - event.source_window_end : 0
            : null;
        const maxBytes = _storyArcByteLimit({ settings, contextSize, shared, topSimilarity });
        const options = { ...marks, arcAgeAt };
        if (Number.isFinite(maxBytes)) options.maxBytes = maxBytes;
        const formatted = formatStoryArcForInjection(block, storyArcShape, storyArcEntityNames, options);
        const selectedEvents = Array.isArray(formatted.keptIndexes)
            ? events.filter((_, index) => formatted.keptIndexes.includes(index))
            : Number.isFinite(maxBytes) && Number.isSafeInteger(formatted.includedCount) && formatted.includedCount !== events.length
                ? events.slice(0, Math.max(0, formatted.includedCount))
                : events;
        const { keptIndexes: _keptIndexes, ...result } = formatted;
        return { ...result, selectedEvents };
    }
    // Only deduplicate confirmed copies in this reply. Never strip knowledge
    // warnings or reconstructed state which the other block cannot provide.
    if (shared && ownCollection && shared.collectionId === ownCollection.collectionId && shared.registryKey === ownCollection.registryKey) {
        const sent = new Set([...shared.recapIds, ...shared.pinnedIds]);
        const keep = [];
        block.forEach((event, i) => {
            if (!ownFrames.includes(event._sortFrame) || !sent.has(event.event_id) ||
                event.thread_status?.length || event.state_hints?.length || event.informed_characters?.length ||
                changedSince?.[i] != null || notPresent?.[i]?.length) keep.push(i);
        });
        if (keep.length !== events.length) {
            const subset = rows => rows && keep.map(i => rows[i]);
            events = subset(events);
            block = subset(block);
            marks.changedSince = subset(changedSince);
            marks.notPresent = subset(notPresent);
        }
    }
    if (settings.eventbase_memory_tiers) {
        block = block.map(event => {
            if (!verified(event) || event.informed_characters?.length) return event;
            const hints = [...(event.state_hints ?? [])];
            hints.push('Memory: ' + memoryTier(event, sourceChat.length));
            return { ...event, state_hints: hints };
        });
    }
    const full = formatEventsForInjectionDetailed(block, settings, marks);
    if ((!shared && settings.eventbase_adaptive_budget !== true) || !Number.isFinite(contextSize) || contextSize <= 0 || block.length < 2) {
        return { ...full, selectedEvents: events };
    }

    // Local soft target, roughly three UTF-8 bytes per token. This also accounts
    // for JSON punctuation and unspaced CJK without asking the host to tokenize.
    // A scene budget sizes both targets from the free room and the scene instead.
    const sceneLimits = settings._sceneBudget ? retrievalLimits(settings._sceneBudget, topSimilarity) : null;
    const localLimit = sceneLimits ? sceneLimits.localBytes ?? Infinity : Math.min(3500, Math.floor(contextSize * 0.08)) * 3;
    const sharedLimit = sceneLimits ? sceneLimits.sharedBytes : Math.floor(contextSize * 0.15) * 3;
    const available = shared ? Math.max(0, sharedLimit - shared.usedBytes) : Infinity;
    const bytes = Math.min(available, settings.eventbase_adaptive_budget === true || settings._sceneBudget?.contextProfile ? localLimit : Infinity);
    const encoder = new TextEncoder();
    const target = Number.isFinite(bytes) ? bytes : null;
    const fullBytes = encoder.encode(full.text).length;
    const budgetOf = (text, selectedEvents, droppedBytes) => {
        const textBytes = encoder.encode(text).length;
        const overBytes = target === null ? 0 : Math.max(0, textBytes - target);
        return {
            maxBytes: target,
            bytes: textBytes,
            droppedBytes: Math.max(0, droppedBytes),
            overBytes,
            protectedOverBytes: selectedEvents.length === 1 ? overBytes : 0,
        };
    };
    if (fullBytes <= bytes) {
        return { ...full, selectedEvents: events, budget: budgetOf(full.text, events, 0) };
    }

    // Find a fitting prefix with logarithmically many renders. Protect the top
    // match first, then the reserved recall seat. Keep display ranks consistent
    // with the original order, and align each mark with its original event.
    let reserved = events.findIndex(event => event._recallReason);
    const render = count => {
        const indexes = Array.from({ length: count }, (_, i) => i);
        if (count > 1 && reserved >= count) indexes[count - 1] = reserved;
        const pick = rows => rows && indexes.map(i => rows[i]);
        const formatted = formatEventsForInjectionDetailed(pick(block), settings, {
            changedSince: pick(marks.changedSince), notPresent: pick(marks.notPresent),
        });
        return { ...formatted, selectedEvents: pick(events), requestedCount: events.length };
    };
    // If even the smallest reserved pair overflows, try the ordinary prefix.
    if (reserved > 1 && encoder.encode(render(2).text).length > bytes) reserved = -1;
    let best = render(1);
    let low = 2;
    let high = events.length - 1;
    while (low <= high) {
        const count = Math.floor((low + high) / 2);
        const trial = render(count);
        if (encoder.encode(trial.text).length <= bytes) {
            best = trial;
            low = count + 1;
        } else high = count - 1;
    }
    return { ...best, budget: budgetOf(best.text, best.selectedEvents, Math.max(0, fullBytes - encoder.encode(best.text).length)) };
}
