/**
 * Reads the scene for the memory budget (scene-budget-core.js): which signals say the reply needs the story's past.
 * Every signal comes from the chat and the collection's in-memory index, with no model call.
 * Design: docs/superpowers/specs/2026-12-13-scene-memory-budget-design.md
 */
import { storyMessages } from '../../shared/chat-messages.js';
import { contextReport } from '../../shared/context-report.js';
import { baseBudgetTokens, fixedTokens, planCaps, sceneProfile } from '../../shared/scene-budget-core.js';
import { accountPersonaNames } from '../../sillytavern/personas.js';
import { log } from '../../sillytavern/log.js';
import { extension_prompt_types } from '../../sillytavern/prompt-injection.js';
import { collectionInUse } from './eventbase-chat-collections.js';
import { branchCheck } from './eventbase-message-hash.js';
import { mentionsThread, narrativeDate, words } from './eventbase-scene-recall.js';
import { isCollectionIndexed, knownCharacterNames, knownLocationNames, latestLocations, openThreadLabels } from './eventbase-subject-index.js';
import { threadKey } from './eventbase-threads-core.js';
import { holdsName } from './story-arc-entity-core.js';
import { readEntityMerges } from './story-arc-entities.js';

/** Messages that count as the scene now. */
const RECENT_MESSAGES = 2;
/** Messages before them a character must be missing from to count as returning. */
const ABSENCE_MESSAGES = 20;

/**
 * This reply's memory budget, or null when the scene budget is off, the window unknown or the plan failed (logged): the
 * reply then runs as it does without one. Reads the open chat in story order, its collection in use and the last
 * reply's context report.
 * @param {object} settings - VectTauri settings
 * @param {number} contextSize - The interceptor's input allowance
 * @returns {import('../../shared/scene-budget-core.js').SceneBudget|null}
 */
export function planSceneBudget(settings, contextSize) {
    if (settings?.eventbase_scene_budget !== true || !Number.isFinite(contextSize) || contextSize <= 0) return null;
    try {
        const fixed = fixedTokens(contextReport(), { blocksInHistory: settings.position === extension_prompt_types.IN_CHAT });
        const baseTokens = baseBudgetTokens(contextSize, fixed);
        const own = collectionInUse(settings).collection;
        const signals = readSceneSignals({
            messages: storyMessages(),
            collectionId: own?.collectionId ?? null,
            personaNames: accountPersonaNames(),
            merges: own?.registryKey ? readEntityMerges([own.registryKey]) : {},
        });
        const { profile, factor, reasons } = sceneProfile(signals);
        const totalBytes = Math.floor(baseTokens * factor) * 3;
        const allocate = settings.eventbase_block_allocation === true;
        return { contextSize, fixed, baseTokens, factor, profile, reasons, totalBytes, allocate, caps: allocate ? planCaps(totalBytes, profile) : null };
    } catch (error) {
        log.warn('[EventBase] The scene memory budget could not be planned, so this reply uses the usual budget:', error);
        return null;
    }
}

/**
 * The settings a reply's steps read under a scene budget: a copy carrying it as `_sceneBudget`, never the user's own.
 * @param {object} settings
 * @param {object|null} budget
 * @returns {object}
 */
export function withSceneBudget(settings, budget) {
    if (!budget) return settings;
    // Allocated blocks leave retrieved events the remainder, which the shared budget's finalize gives them.
    if (budget.allocate) return { ...settings, _sceneBudget: budget, eventbase_shared_budget: true };
    // With neither budget on, the scene budget trims retrieved events as the adaptive budget does.
    const trims = settings.eventbase_shared_budget === true || settings.eventbase_adaptive_budget === true;
    return { ...settings, _sceneBudget: budget, ...(trims ? {} : { eventbase_adaptive_budget: true }) };
}

const NO_SIGNAL = Object.freeze({ recall: false, returning: Object.freeze([]), newPlace: null });

/**
 * The scene's signals.
 * @param {{messages: object[], collectionId: string|null, personaNames: string[], merges: Record<string, string[]>}} params
 *   messages: storyMessages(); merges: StoryArc's entity merges { kept name: [other names] }
 * @returns {{recall: boolean, returning: string[], newPlace: string|null}}
 */
export function readSceneSignals({ messages, collectionId, personaNames, merges }) {
    if (!collectionId || !isCollectionIndexed(collectionId) || !Array.isArray(messages)) return { ...NO_SIGNAL, returning: [] };
    const current = branchCheck(messages);
    const story = messages.filter(message => message && !message.is_system);
    return {
        recall: hasRecall(story, collectionId, current),
        returning: returningNames(story, collectionId, personaNames, merges),
        newPlace: newPlace(story, collectionId, current),
    };
}

function hasRecall(story, collectionId, current) {
    const player = story.findLast(message => message.is_user);
    const text = threadKey(String(player?.mes ?? ''));
    if (!text) return false;
    if (narrativeDate(text)) return true;
    // Scene recall's rule: a distinctive label, not a cast name alone. The known names stand in for the cast.
    const cast = { characters: knownCharacterNames(collectionId) };
    const terms = new Set(words(text));
    return openThreadLabels(collectionId, current).some(label => mentionsThread(cast, label, text, terms));
}

function returningNames(story, collectionId, personaNames, merges) {
    if (story.length < RECENT_MESSAGES + ABSENCE_MESSAGES) return [];
    const recent = story.slice(-RECENT_MESSAGES);
    const before = story.slice(-(RECENT_MESSAGES + ABSENCE_MESSAGES), -RECENT_MESSAGES);
    const spellings = new Map();
    const keptOf = new Map();
    for (const [kept, others] of Object.entries(merges ?? {})) {
        for (const name of [kept, ...(others ?? [])]) keptOf.set(String(name).toLowerCase(), kept);
    }
    for (const name of knownCharacterNames(collectionId)) {
        const kept = keptOf.get(name.toLowerCase()) ?? name;
        if (!spellings.has(kept)) spellings.set(kept, new Set([kept]));
        spellings.get(kept).add(name);
    }
    for (const [kept, others] of Object.entries(merges ?? {})) {
        for (const other of others ?? []) spellings.get(kept)?.add(String(other));
    }
    const personas = new Set((personaNames ?? []).map(name => (keptOf.get(String(name).toLowerCase()) ?? String(name)).toLowerCase()));
    const seenIn = (messages, names) => messages.some(message => [...names].some(name =>
        String(message.name ?? '').trim().toLowerCase() === name.toLowerCase() || holdsName(String(message.mes ?? ''), name)));
    return [...spellings].filter(([kept, names]) => !personas.has(kept.toLowerCase()) && seenIn(recent, names) && !seenIn(before, names))
        .map(([kept]) => kept);
}

function newPlace(story, collectionId, current) {
    const last = String(story.at(-1)?.mes ?? '');
    if (!last) return null;
    const there = new Set(latestLocations(collectionId, current).map(place => place.toLowerCase()));
    return knownLocationNames(collectionId).find(place => !there.has(place.toLowerCase()) && holdsName(last, place)) ?? null;
}
