/**
 * Memory budget by scene: how much room VectTauri's memory blocks get on a reply, from the room the prompt's fixed
 * part leaves and from what the scene needs of the past. Pure: no SillyTavern, no index. Token figures are estimates of
 * three UTF-8 bytes per token, as context-report.js and eventbase-memory-block.js count them.
 * Design: docs/superpowers/specs/2026-12-13-scene-memory-budget-design.md
 */

const SHARE_OF_CONTEXT = 0.15;
const SHARE_OF_FREE = 0.40;
const SIGNAL_STEP = 0.25;
const CONTINUITY_FACTOR = 0.6;
const FACTOR_MIN = 0.5;
const FACTOR_MAX = 1.5;
/** A top retrieved event at or above this final score earns the event share a relevance bonus (0 to 1 scale). */
const STRONG_RELEVANCE = 0.75;
const ADAPTIVE_MAX_TOKENS = 3500;
const ADAPTIVE_SHARE = 0.08;
const BYTES_PER_TOKEN = 3;
/** The share of the memory blocks' estimates taken off the prompt total for its fixed part. */
const SUBTRACTED_SHARE = 0.75;
// Token targets, converted to bytes only at the injection boundary.
const PROFILES = [
    [8, 500, 800, 300, 200, 200],
    [16, 1000, 1500, 600, 300, 300],
    [32, 2000, 3000, 1000, 500, 500],
    [64, 3500, 6000, 2000, 800, 800],
    [128, 6000, 12000, 3500, 1500, 1500],
    // Longer chats keep most of the extra room for history. LoreBase's own limit is 12,000.
    [256, 9000, 12000, 5000, 2000, 2000],
    [512, 12000, 12000, 6500, 2500, 2500],
    [1024, 15000, 12000, 8000, 3000, 3000],
];

const profileLabel = size => size === 1024 ? '1M' : `${size}k`;

export function contextProfileOptions() {
    return PROFILES.map(([size]) => ({ value: size * 1024, name: `${profileLabel(size)} · ${size * 1024}` }));
}

export function applyContextProfile(contextSize, scene) {
    const distance = row => Math.abs(row[0] * 1024 - contextSize);
    const [size, eventBase, lore, recap, pins, state] = PROFILES.reduce((a, b) => distance(a) <= distance(b) ? a : b);
    const targets = { eventBase, lore, recap, pins, state };
    const baseTokens = Object.values(targets).reduce((sum, n) => sum + n, 0);
    const scale = Math.min(1, contextSize / 8192);
    const caps = Object.fromEntries(Object.entries(targets).map(([key, tokens]) => [
        key, Math.min(scene?.caps?.[key] ?? Infinity, Math.floor(tokens * scale) * BYTES_PER_TOKEN),
    ]));
    const totalBytes = Math.min(scene?.totalBytes ?? Infinity, Object.values(caps).reduce((sum, n) => sum + n, 0));
    const reasons = [`Automatic context profile · ${profileLabel(size)}`, ...(scene?.reasons ?? [])];
    return {
        contextSize, fixed: null, baseTokens, factor: 1, profile: 'Context', pair: null, ...scene,
        reasons, totalBytes, allocate: true, caps, contextProfile: size,
    };
}

/** Added to the final score of a retrieved event that names both characters of a one-on-one scene. */
const PAIR_BOOST = 0.10;
/** The same, for such an event about what binds them. */
const RELATION_BOOST = 0.20;
const RELATION_TYPES = new Set(['relationship_change', 'promise_or_oath', 'betrayal', 'revelation', 'dialogue_significant']);

/** Each block's share of the memory budget, by scene profile. */
export const BLOCK_SHARES = Object.freeze({
    recall: Object.freeze({ eventBase: 0.45, recap: 0.10, pins: 0.15, state: 0.10, lore: 0.20 }),
    reunion: Object.freeze({ eventBase: 0.45, recap: 0.10, pins: 0.15, state: 0.20, lore: 0.10 }),
    group: Object.freeze({ eventBase: 0.25, recap: 0.25, pins: 0.15, state: 0.25, lore: 0.10 }),
    continuity: Object.freeze({ eventBase: 0.20, recap: 0.35, pins: 0.15, state: 0.15, lore: 0.15 }),
    place: Object.freeze({ eventBase: 0.30, recap: 0.15, pins: 0.10, state: 0.10, lore: 0.35 }),
    dialogue: Object.freeze({ eventBase: 0.40, recap: 0.20, pins: 0.15, state: 0.15, lore: 0.10 }),
});

/**
 * The two characters of a one-on-one scene: the player's name and the other speaker's, as kept after StoryArc merges,
 * and every spelling each goes by.
 * @typedef {{names: [string, string], spellings: [string[], string[]]}} ScenePair
 */

/**
 * @typedef {{contextSize: number, contextProfile?: number, fixed: number|null, baseTokens: number, factor: number, profile: string,
 *   reasons: string[], totalBytes: number, allocate: boolean, caps: object|null, pair: ScenePair|null}} SceneBudget
 */

const count = n => Number.isSafeInteger(n) && n >= 0;

/**
 * The prompt's fixed part (preset, card, persona, World Info) on the last reply: its total less its chat history and,
 * unless the history already counts them, VectTauri's memory blocks other than lore. Errors lean towards a larger
 * fixed part, so a smaller memory budget.
 * @param {object|null} report - contextReport()
 * @param {{blocksInHistory: boolean}} options
 * @returns {number|null} null when the host gave no total or history
 */
export function fixedTokens(report, { blocksInHistory }) {
    if (!count(report?.total) || !count(report?.history)) return null;
    // Lore goes through the World Info scan, whose entries can sit in the history: in doubt, it is not subtracted.
    const outside = Object.entries(report.blocks ?? {}).filter(([block]) => block !== 'lore').map(([, n]) => n);
    // The blocks' estimates (three bytes a token) run high on English: only three quarters of them are subtracted.
    const blocks = blocksInHistory ? 0 : Math.floor(SUBTRACTED_SHARE * outside.reduce((sum, n) => sum + (count(n) ? n : 0), 0));
    return Math.max(0, report.total - report.history - blocks);
}

/**
 * The memory budget before the scene: 15% of the window, or 40% of the room the fixed part leaves when that is less.
 * @param {number} contextSize - The interceptor's input allowance
 * @param {number|null} fixed
 * @returns {number} tokens
 */
export function baseBudgetTokens(contextSize, fixed) {
    const ofContext = SHARE_OF_CONTEXT * contextSize;
    if (fixed === null) return Math.floor(ofContext);
    return Math.max(0, Math.floor(Math.min(ofContext, SHARE_OF_FREE * (contextSize - fixed))));
}

/**
 * An explicit recall takes priority over a reunion. A known character without a previous appearance
 * in this chat keeps the general recall budget. A new place takes priority over the dialogue cast.
 * @param {{recall: boolean, recallOf?: string|null, returning: string[], away?: Record<string, number>,
 *   newPlace: string|null, pair?: ScenePair|null, group?: string[]}} signals - readSceneSignals'
 * @returns {{profile: 'recall'|'reunion'|'place'|'group'|'dialogue'|'continuity', factor: number, reasons: string[]}}
 */
export function sceneProfile({ recall, recallOf = null, returning, away = {}, newPlace, pair = null, group = [] }) {
    const reasons = [];
    if (recall) reasons.push(`Recall: ${recallOf ?? 'the player names a past thread or date'}`);
    const gone = name => (Number.isSafeInteger(away?.[name]) ? `${name} (away ${away[name]} messages)` : name);
    if (returning?.length) reasons.push(`Returning: ${returning.map(gone).join(', ')}`);
    if (newPlace) reasons.push(`New place: ${newPlace}`);
    if (pair) reasons.push(`One-on-one: ${pair.names[0]} and ${pair.names[1]}`);
    if (group.length >= 2) reasons.push(`Group: ${group.join(', ')}`);
    if (!reasons.length) return { profile: 'continuity', factor: CONTINUITY_FACTOR, reasons: ['Continuity: no signal'] };
    const factor = Math.min(FACTOR_MAX, Math.max(FACTOR_MIN, 1 + SIGNAL_STEP * reasons.length));
    let profile = group.length >= 2 ? 'group' : 'dialogue';
    if (newPlace) profile = 'place';
    if (returning?.length) profile = returning.some(name => Number.isSafeInteger(away?.[name])) ? 'reunion' : 'recall';
    if (recall) profile = 'recall';
    return { profile, factor, reasons };
}

/**
 * Each block's cap for this reply, in bytes.
 * @param {number} totalBytes
 * @param {string} profile
 * @returns {{eventBase: number, recap: number, pins: number, state: number, lore: number}}
 */
export function planCaps(totalBytes, profile) {
    const shares = BLOCK_SHARES[profile] ?? BLOCK_SHARES.continuity;
    return Object.fromEntries(Object.entries(shares).map(([block, share]) => [block, Math.floor(totalBytes * share)]));
}

/**
 * The byte limits formatRetrievedMemories applies under a scene budget: the memory budget the shared trim spends, and
 * the adaptive trim's own limit (null when blocks are allocated, as finalize gives events the remainder). A strong top
 * match adds one signal step to the event share, never past the factor's ceiling.
 * @param {SceneBudget} budget
 * @param {number|null} topScore - The top retrieved event's final score, 0 to 1
 * @returns {{sharedBytes: number|null, localBytes: number|null}}
 */
export function retrievalLimits(budget, topScore) {
    if (budget.contextProfile) return { sharedBytes: budget.totalBytes, localBytes: budget.caps.eventBase };
    const bonus = Number.isFinite(topScore) && topScore >= STRONG_RELEVANCE && budget.factor < FACTOR_MAX;
    const sharedBytes = budget.totalBytes + (bonus ? Math.floor(budget.baseTokens * BYTES_PER_TOKEN * SIGNAL_STEP) : 0);
    if (budget.allocate) return { sharedBytes, localBytes: null };
    const free = budget.fixed === null ? Infinity : SHARE_OF_FREE * (budget.contextSize - budget.fixed);
    const adaptive = Math.max(0, Math.min(ADAPTIVE_MAX_TOKENS, ADAPTIVE_SHARE * budget.contextSize, free));
    const localTokens = Math.floor(adaptive * budget.factor) * BYTES_PER_TOKEN;
    const localBytes = bonus ? Math.floor(localTokens * (budget.factor + SIGNAL_STEP) / budget.factor) : localTokens;
    return { sharedBytes, localBytes };
}

/**
 * The lore budget for this reply: the saved one, or the lore's share of a split scene budget when that is less. No
 * floor: a share of nothing asks for no pick, and a small one still sends the first pick whole, as the pick always does.
 * @param {number} tokens - loreBudgetOf(the saved budget)
 * @param {SceneBudget|null|undefined} budget
 * @returns {number} tokens
 */
export function capLoreTokens(tokens, budget) {
    return budget?.caps ? Math.min(tokens, Math.floor(budget.caps.lore / BYTES_PER_TOKEN)) : tokens;
}

/**
 * What a one-on-one adds to a retrieved event's final score: nothing unless its characters name both of the pair,
 * case aside; more when it is about what binds them.
 * @param {{characters?: string[], event_type?: string}} event
 * @param {ScenePair|null} pair
 * @returns {number}
 */
export function pairBoost(event, pair) {
    if (!pair || !Array.isArray(event?.characters)) return 0;
    const named = new Set(event.characters.map(name => String(name).trim().toLowerCase()));
    const both = pair.spellings.every(spellings => spellings.some(name => named.has(name.trim().toLowerCase())));
    if (!both) return 0;
    return RELATION_TYPES.has(event.event_type) ? RELATION_BOOST : PAIR_BOOST;
}
