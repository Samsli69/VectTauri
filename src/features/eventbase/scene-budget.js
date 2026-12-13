/**
 * Reads the scene for the memory budget (scene-budget-core.js): which signals say the reply needs the story's past.
 * Every signal comes from the chat and the collection's in-memory index, with no model call.
 * Design: docs/superpowers/specs/2026-12-13-scene-memory-budget-design.md
 */
import { storyMessages } from '../../shared/chat-messages.js';
import { contextReport } from '../../shared/context-report.js';
import { applyContextProfile, baseBudgetTokens, fixedTokens, planCaps, sceneProfile } from '../../shared/scene-budget-core.js';
import { accountPersonaNames } from '../../sillytavern/personas.js';
import { log } from '../../sillytavern/log.js';
import { extension_prompt_types } from '../../sillytavern/prompt-injection.js';
import { collectionInUse } from './eventbase-chat-collections.js';
import { branchCheck } from './eventbase-message-hash.js';
import { mentionsThread, narrativeDate, words } from './eventbase-scene-recall.js';
import { isCollectionIndexed, knownCharacterNames, knownLocationNames, latestLocations, openThreadLabels } from './eventbase-subject-index.js';
import { threadKey } from './eventbase-threads-core.js';
import { escapeRegExp, holdsName } from './story-arc-entity-core.js';
import { readEntityMerges } from './story-arc-entities.js';

/** Messages that count as the scene now. */
const RECENT_MESSAGES = 2;
/** Messages before them a character must be missing from to count as returning. */
const ABSENCE_MESSAGES = 20;
/** Messages that identify the other characters in a dialogue with the player. */
const DIALOGUE_MESSAGES = 6;
/** Messages whose text says which names the story also writes as common words. */
const COMMON_WORD_MESSAGES = 50;

/**
 * This reply's memory budget, or null when both options are off or the window is unknown. Without a plan the
 * reply then runs as it does without one. Reads the open chat in story order, its collection in use and the last
 * reply's context report.
 * @param {object} settings - VectTauri settings
 * @param {number} contextSize - The interceptor's input allowance
 * @returns {import('../../shared/scene-budget-core.js').SceneBudget|null}
 */
export function planSceneBudget(settings, contextSize) {
    if (!Number.isFinite(contextSize) || contextSize <= 0) return null;
    const scene = settings?.eventbase_scene_budget === true ? readSceneBudget(settings, contextSize) : null;
    return settings?.eventbase_context_profile === true ? applyContextProfile(contextSize, scene) : scene;
}

function readSceneBudget(settings, contextSize) {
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
        const caps = allocate ? planCaps(totalBytes, profile) : null;
        return { contextSize, fixed, baseTokens, factor, profile, reasons, totalBytes, allocate, caps, pair: signals.pair };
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

const NO_SIGNAL = Object.freeze({ recall: false, recallOf: null, returning: Object.freeze([]), away: Object.freeze({}), newPlace: null, pair: null });

/**
 * The scene's signals.
 * @param {{messages: object[], collectionId: string|null, personaNames: string[], merges: Record<string, string[]>}} params
 *   messages: storyMessages(); merges: StoryArc's entity merges { kept name: [other names] }
 * @returns {{recall: boolean, recallOf: string|null, returning: string[], away: Record<string, number>, newPlace: string|null,
 *   pair: import('../../shared/scene-budget-core.js').ScenePair|null, group?: string[]}}
 *   recallOf: the date or thread recalled; away: the messages between a returning character's last mention and now,
 *   for those mentioned earlier in the chat; pair: the player and the one known character in the last messages
 */
export function readSceneSignals({ messages, collectionId, personaNames, merges }) {
    if (!collectionId || !isCollectionIndexed(collectionId) || !Array.isArray(messages)) return { ...NO_SIGNAL, returning: [], away: {} };
    const current = branchCheck(messages);
    const story = messages.filter(message => message && !message.is_system);
    const recallOf = recalled(story, collectionId, current);
    const cast = { ...knownCast(collectionId, personaNames, merges), seen: seenIn(story) };
    const { returning, away } = returningNames(story, cast);
    return { recall: recallOf !== null, recallOf, returning, away, newPlace: newPlace(story, collectionId, current), ...dialogueCast(story, cast, { merges, personaNames }) };
}

/**
 * The characters the collection knows, the player's personas aside: each kept name after StoryArc merges with every
 * spelling it goes by, and the kept name of any spelling.
 * @returns {{characters: Array<[string, Set<string>]>, keptOf: Map<string, string>}}
 */
function knownCast(collectionId, personaNames, merges) {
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
    return { characters: [...spellings].filter(([kept]) => !personas.has(kept.toLowerCase())), keptOf };
}

/** A one-word name with a capital: Will, Hope, Mark, which the text may also write as common words. */
const CAPITALIZED_WORD = /^\p{Lu}[\p{L}\p{M}'’-]*$/u;
/** Words that start in lower case, blanked out. */
const LOWER_CASE_WORD = /(?<![\p{L}\p{M}\p{N}])\p{Ll}[\p{L}\p{M}\p{N}'’-]*/gu;
/** What may stand between a sentence's end and its first word: spaces, opening quotes and brackets, emphasis marks. */
const OPENING = /[\s"'«“‘„([*_]/u;
const SENTENCE_END = /[.!?…\n]/u;
const LETTER = /[\p{L}\p{M}\p{N}]/u;
/** A word as written, not inside another. */
const wordPattern = (word, flags) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escapeRegExp(word)}(?![\\p{L}\\p{M}\\p{N}])`, flags);

/** Whether the word at index opens the text, a sentence or a quote. */
function opensSentence(text, index) {
    let at = index - 1;
    while (at >= 0 && OPENING.test(text[at]) && text[at] !== '\n') at--;
    return at < 0 || SENTENCE_END.test(text[at]);
}

/**
 * Whether a text names a character. A one-word name with a capital counts only where the text writes it with one. When
 * the story also writes it as a common word (will, hope), its capital at a sentence's start says nothing: it counts
 * there only followed by punctuation, as a name called (Will, wait), not by a word (Will you come?).
 * @param {string} text
 * @param {string} name
 * @param {(name: string) => boolean} isCommonWord
 */
function names(text, name, isCommonWord) {
    const wanted = name.trim();
    if (!CAPITALIZED_WORD.test(wanted)) return holdsName(text, name);
    if (!isCommonWord(wanted)) return holdsName(text.replace(LOWER_CASE_WORD, ' '), name);
    const written = wordPattern(wanted, 'gu');
    for (const { index } of text.matchAll(written)) {
        if (!opensSentence(text, index)) return true;
        const next = text.slice(index + wanted.length).trimStart()[0];
        if (next === undefined || !LETTER.test(next)) return true;
    }
    return false;
}

/**
 * Whether a message comes from, or names, a character by any of their spellings, against the story's last messages
 * for the names it also writes as common words.
 * @param {object[]} story
 * @returns {(message: object, spelled: Set<string>) => boolean}
 */
function seenIn(story) {
    const recent = story.slice(-COMMON_WORD_MESSAGES).map(message => String(message.mes ?? '')).join('\n');
    const common = new Map();
    const isCommonWord = name => {
        const word = name.toLowerCase();
        if (!common.has(word)) common.set(word, wordPattern(word, 'u').test(recent));
        return common.get(word);
    };
    return (message, spelled) => [...spelled].some(name =>
        String(message.name ?? '').trim().toLowerCase() === name.toLowerCase() || names(String(message.mes ?? ''), name, isCommonWord));
}

/**
 * Count distinct known characters who speak or are named alongside the player. A group has at least two
 * such characters. The player goes by every persona of the account for the one-on-one boost.
 * @returns {{pair: import('../../shared/scene-budget-core.js').ScenePair|null, group?: string[]}}
 */
function dialogueCast(story, { characters, keptOf, seen }, { merges, personaNames }) {
    const scene = story.slice(-DIALOGUE_MESSAGES);
    const player = String(scene.findLast(message => message.is_user)?.name ?? '').trim();
    if (!player) return { pair: null };
    const isPlayer = spelled => [...spelled].some(name => name.toLowerCase() === player.toLowerCase());
    const present = characters.filter(([, spelled]) => !isPlayer(spelled) && scene.some(message => seen(message, spelled)));
    if (!present.length) return { pair: null };
    if (present.length > 1) return { pair: null, group: present.map(([name]) => name) };
    const [[other, otherSpellings]] = present;
    const playerKept = keptOf.get(player.toLowerCase()) ?? player;
    const playerSpellings = new Set([playerKept, ...(merges?.[playerKept] ?? []).map(String), player, ...(personaNames ?? []).map(String)]);
    return { pair: { names: [playerKept, other], spellings: [[...playerSpellings], [...otherSpellings]] } };
}

function recalled(story, collectionId, current) {
    const player = story.findLast(message => message.is_user);
    const text = threadKey(String(player?.mes ?? ''));
    if (!text) return null;
    const date = narrativeDate(text);
    if (date) return `date ${date}`;
    // Scene recall's rule: a distinctive label, not a cast name alone. The known names stand in for the cast.
    const cast = { characters: knownCharacterNames(collectionId) };
    const terms = new Set(words(text));
    const thread = openThreadLabels(collectionId, current).find(label => mentionsThread(cast, label, text, terms));
    return thread === undefined ? null : `thread “${thread}”`;
}

function returningNames(story, { characters, seen }) {
    if (story.length < RECENT_MESSAGES + ABSENCE_MESSAGES) return { returning: [], away: {} };
    const recentStart = story.length - RECENT_MESSAGES;
    const lastSeen = (spelled, from, to) => {
        for (let index = to - 1; index >= from; index--) if (seen(story[index], spelled)) return index;
        return -1;
    };
    const returning = [];
    const away = {};
    for (const [kept, spelled] of characters) {
        const back = lastSeen(spelled, recentStart, story.length);
        if (back < 0 || lastSeen(spelled, recentStart - ABSENCE_MESSAGES, recentStart) >= 0) continue;
        returning.push(kept);
        // How long they were gone: back to their last mention before the absence, when the chat has one.
        const before = lastSeen(spelled, 0, recentStart - ABSENCE_MESSAGES);
        if (before >= 0) away[kept] = back - before - 1;
    }
    return { returning, away };
}

function newPlace(story, collectionId, current) {
    const last = String(story.at(-1)?.mes ?? '');
    if (!last) return null;
    const there = new Set(latestLocations(collectionId, current).map(place => place.toLowerCase()));
    return knownLocationNames(collectionId).find(place => !there.has(place.toLowerCase()) && holdsName(last, place)) ?? null;
}
