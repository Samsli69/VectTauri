import { CORE_FACTS_PROMPT_TAG, EVENTBASE_PROMPT_TAG, EXACT_QUOTES_PROMPT_TAG, STORY_STATE_PROMPT_TAG, SUMMARIZER_PROMPT_TAG } from './constants.js';

import { eventSummaryFromText } from './eventbase-injection-core.js';
import { compressLoreCopies } from './lore-compression.js';
import { loreConflicts } from './lore-conflicts.js';
import { loreOverlap } from './lore-overlap.js';

const encoder = new TextEncoder();
const size = value => typeof value === 'string' ? encoder.encode(value).length : null;
const valid = n => Number.isSafeInteger(n) && n >= 0;
const tokens = bytes => valid(bytes) ? Math.ceil(bytes / 3) : null;
/** The injected memory blocks, in the order the report and its budget use. */
const MEMORY_BLOCKS = ['eventBase', 'recap', 'pins', 'state', 'lore', 'quotes'];
let pending;
let latest;
let sample;
const usage = [];
const observers = new Set();

// Reply content stays separate from the exportable, numeric context report.
export function reviewSample() {
    return sample;
}

export function observeReview(listener) {
    observers.add(listener);
    return () => observers.delete(listener);
}

function changeSample(next) {
    sample = next;
    for (const listener of observers) listener();
}

export function contextUsage() {
    return usage.slice();
}

export function clearContextReport() {
    pending = latest = null;
    usage.length = 0;
    changeSample(null);
}

export function startContextReport(prompts) {
    // A swipe can reuse a message number. Only accept a fresh itemization.
    pending = { previous: new WeakSet((prompts ?? []).filter(p => p && typeof p === 'object')) };
    return pending;
}

/**
 * Record the six block figures and the reply's memory-budget balance. The balance is
 * returned for the caller to log and kept for contextReport().memoryBudget. Every byte it
 * reports is the UTF-8 size of the block's final text (framing included; loreBytes as
 * LoreBase prepared it), compared with the scene/profile caps and total when one applies,
 * the shared 15% total when that is the budget, or the adaptive EventBase target.
 *
 * @param {object} ticket - startContextReport's
 * @param {object} slots - extension_prompts
 * @param {number} context - The interceptor's input allowance
 * @param {number} loreBytes - UTF-8 bytes of the lore prepared for this reply
 * @param {object[]} [selectedEvents]
 * @param {boolean} [compress]
 * @param {object|null} [settings] - The reply's settings (scene budget / shared / adaptive switches)
 * @returns {object|null|undefined} The memory-budget balance, null when no block was sent, undefined on a stale ticket
 */
export function recordMemoryBlocks(ticket, slots, context, loreBytes, selectedEvents, compress = false, settings = null) {
    if (!ticket || ticket !== pending) return;
    const slot = tag => slots?.[tag]?.value ?? '';
    ticket.summaries = selectedEvents?.slice(0, 100).map(event => eventSummaryFromText(event.text));
    if (compress && loreBytes > 0) ticket.block = slots?.[EVENTBASE_PROMPT_TAG]?.value;
    ticket.context = valid(context) && context > 0 ? context : null;
    ticket.texts = {
        eventBase: slot(EVENTBASE_PROMPT_TAG), recap: slot(SUMMARIZER_PROMPT_TAG),
        pins: slot(CORE_FACTS_PROMPT_TAG), state: slot(STORY_STATE_PROMPT_TAG),
        quotes: slot(EXACT_QUOTES_PROMPT_TAG),
    };
    ticket.blocks = Object.fromEntries(Object.entries(ticket.texts).map(([key, text]) => [key, tokens(size(text))]));
    ticket.blocks.lore = tokens(loreBytes);
    const actualBytes = {
        eventBase: size(ticket.texts.eventBase) ?? 0,
        recap: size(ticket.texts.recap) ?? 0,
        pins: size(ticket.texts.pins) ?? 0,
        state: size(ticket.texts.state) ?? 0,
        lore: valid(loreBytes) ? loreBytes : 0,
        quotes: size(ticket.texts.quotes) ?? 0,
    };
    ticket.memoryBudget = _memoryBudgetOf({
        budget: ticket.budget ?? settings?._sceneBudget ?? null,
        settings,
        context: ticket.context,
        actualBytes,
        notes: ticket.budgetNotes ?? {},
    });
    return ticket.memoryBudget;
}

/**
 * Keeps this reply's scene memory budget (scene-budget-core.js) with its report, its figures in tokens.
 * @param {object|null} ticket - startContextReport's
 * @param {object|null} budget - planSceneBudget's
 */
export function recordSceneBudget(ticket, budget) {
    if (!ticket || ticket !== pending || !budget) return;
    const inTokens = bytes => Math.floor(bytes / 3);
    ticket.budget = budget;
    ticket.scene = {
        profile: budget.profile, reasons: [...budget.reasons], factor: budget.factor, fixed: budget.fixed,
        baseTokens: budget.baseTokens, totalTokens: inTokens(budget.totalBytes),
        caps: budget.caps ? Object.fromEntries(Object.entries(budget.caps).map(([block, bytes]) => [block, inTokens(bytes)])) : null,
    };
}

/**
 * Note what a block's own formatter or step knows about its degradation (requested and
 * dropped event/line counts, and whether a protected minimum pushed it over its target)
 * for the memory-budget balance of the pending reply. A no-op outside a reply.
 *
 * @param {string} block - eventBase | recap | pins | state | lore | quotes
 * @param {{requested?: number, dropped?: number, protectedOver?: boolean}} info
 */
export function noteMemoryBlockBudget(block, info) {
    try {
        if (!pending || typeof block !== 'string' || !info || typeof info !== 'object') return;
        const next = { ...(pending.budgetNotes?.[block] ?? {}) };
        if (valid(info.requested)) next.requested = info.requested;
        if (valid(info.dropped)) next.dropped = info.dropped;
        if (info.protectedOver === true) next.protectedOver = true;
        pending.budgetNotes = { ...(pending.budgetNotes ?? {}), [block]: next };
    } catch {
        /* never throw into injection */
    }
}

/**
 * The numeric balance of the reply's memory blocks against the budget that applied.
 * @param {{budget: object|null, settings: object|null, context: number|null, actualBytes: object, notes: object}} params
 * @returns {object|null}
 */
function _memoryBudgetOf({ budget, settings, context, actualBytes, notes }) {
    const actual = Object.fromEntries(MEMORY_BLOCKS.map(block => [block, valid(actualBytes?.[block]) ? actualBytes[block] : 0]));
    const actualTotalBytes = MEMORY_BLOCKS.reduce((sum, block) => sum + actual[block], 0);
    if (actualTotalBytes <= 0) return null;
    const scene = budget && typeof budget === 'object' ? budget : null;
    let source, totalBytes, caps, targets;
    if (scene) {
        totalBytes = valid(scene.totalBytes) ? scene.totalBytes : null;
        caps = scene.caps && typeof scene.caps === 'object'
            ? Object.fromEntries(MEMORY_BLOCKS.filter(block => valid(scene.caps[block])).map(block => [block, scene.caps[block]]))
            : null;
        if (caps && !Object.keys(caps).length) caps = null;
        source = scene.contextProfile ? 'scene-profile' : caps ? 'scene-split' : 'scene';
        targets = caps;
    } else if (settings?.eventbase_shared_budget === true) {
        source = 'shared';
        totalBytes = valid(context) && context > 0 ? Math.floor(context * 0.15) * 3 : null;
        caps = null;
        targets = null;
    } else if (settings?.eventbase_adaptive_budget === true) {
        source = 'adaptive';
        totalBytes = null;
        caps = null;
        targets = valid(context) && context > 0 ? { eventBase: Math.min(3500, Math.floor(context * 0.08)) * 3 } : null;
    } else {
        source = 'none';
        totalBytes = null;
        caps = null;
        targets = null;
    }
    const overTargets = {};
    for (const [block, target] of Object.entries(targets ?? {})) {
        if (actual[block] > target) overTargets[block] = actual[block] - target;
    }
    const overCaps = caps
        ? Object.fromEntries(Object.entries(overTargets).filter(([block]) => valid(caps[block])))
        : null;
    const protectedOverTargets = {};
    for (const [block, over] of Object.entries(overTargets)) {
        if (notes?.[block]?.protectedOver === true) protectedOverTargets[block] = over;
    }
    const dropped = {};
    for (const block of MEMORY_BLOCKS) {
        if (valid(notes?.[block]?.dropped)) dropped[block] = notes[block].dropped;
    }
    return {
        source,
        totalBytes,
        caps,
        targets,
        actualBytes: actual,
        actualTotalBytes,
        overCaps,
        overTargets,
        overTotalBytes: totalBytes === null ? 0 : Math.max(0, actualTotalBytes - totalBytes),
        protectedOverTargets,
        dropped,
    };
}

/**
 * Human lines for the reply's memory-budget balance: the real total and every block's
 * bytes against the budget, then every block over its cap/target (marking a protected
 * minimum) and any overage of the total. Returned for the caller to log; pure and
 * testable. Empty for no balance.
 *
 * @param {object|null} budget
 * @returns {string[]}
 */
export function memoryBudgetLogLines(budget) {
    if (!budget || typeof budget !== 'object' || !valid(budget.actualTotalBytes)) return [];
    const blocks = MEMORY_BLOCKS.map(block => `${block} ${budget.actualBytes?.[block] ?? 0} B`).join(', ');
    const total = budget.totalBytes === null || budget.totalBytes === undefined
        ? 'no total budget'
        : `total budget ${budget.totalBytes} B${budget.overTotalBytes > 0 ? ` (+${budget.overTotalBytes} B over)` : ''}`;
    const lines = [`[MemoryBudget] actual total ${budget.actualTotalBytes} B (${blocks}) vs ${total} (${budget.source})`];
    const dropped = Object.entries(budget.dropped ?? {});
    if (dropped.length) lines.push(`[MemoryBudget] dropped: ${dropped.map(([block, count]) => `${block} ${count}`).join(', ')}`);
    for (const [block, over] of Object.entries(budget.overTargets ?? {})) {
        const target = budget.targets?.[block];
        const isCap = budget.caps?.[block] !== undefined && budget.caps?.[block] !== null;
        const protectedOver = budget.protectedOverTargets?.[block] === over;
        const loreNote = block === 'lore' && isCap ? ' (token-derived cap; the first pick is kept whole)' : '';
        lines.push(`[MemoryBudget] ${block} ${budget.actualBytes?.[block] ?? 0} B is ${over} B over its ${target} B ${isCap ? 'cap' : 'target'}${protectedOver ? ' (protected minimum kept whole)' : ''}${loreNote}`);
    }
    if (budget.overTotalBytes > 0) {
        const keptWhole = Object.keys(budget.protectedOverTargets ?? {}).length > 0;
        lines.push(`[MemoryBudget] total ${budget.actualTotalBytes} B is ${budget.overTotalBytes} B over the ${budget.totalBytes} B budget${keptWhole ? ' (protected minima kept whole)' : ''}`);
    }
    return lines;
}

export function compressPendingLore(data, tag) {
    if (!pending?.block || !Array.isArray(data?.prompt) || !Object.getOwnPropertyDescriptor(data, 'prompt')?.writable) return;
    const result = compressLoreCopies(data.prompt, pending.block, pending.summaries, tag);
    if (!result) return;
    data.prompt = result.messages;
    pending.compressed = { count: result.count, saved: tokens(size(pending.block) - size(result.shorter)) };
    pending.texts.eventBase = result.shorter;
    pending.block = null;
}

export function finishContextReport(chatLength, prompts) {
    const ticket = pending;
    pending = null;
    if (!ticket?.blocks) return;
    const index = Number(chatLength) - 1;
    const prompt = prompts?.find(p => p?.mesId === index && !ticket.previous.has(p));
    const host = key => valid(prompt?.[key]) ? prompt[key] : null;
    const estimate = key => tokens(size(prompt?.[key]));
    const text = typeof prompt?.rawPrompt === 'string' ? prompt.rawPrompt : prompt?.finalPrompt;
    const repeated = [];
    const conflicts = loreConflicts(ticket.summaries, prompt?.worldInfoString, repeated);
    const overlaps = loreOverlap(ticket.summaries, prompt?.worldInfoString);
    for (const fact of repeated) {
        if (!overlaps?.some(match => match.rank === fact.rank)) overlaps?.push(fact);
    }
    latest = {
        compressed: ticket.compressed, conflicts, overlaps,
        context: ticket.context, blocks: ticket.blocks, index: prompt ? index : null,
        total: host('oaiTotalTokens') || tokens(size(text)) || null,
        estimated: !host('oaiTotalTokens'),
        history: host('oaiConversationTokens'), main: host('oaiMainTokens'),
        character: estimate('charDescription'), persona: estimate('userPersona'),
        world: estimate('worldInfoString'), examples: host('oaiExamplesTokens'),
        // A reply that sent no memory (it stopped early, or found nothing) shows no budget.
        scene: Object.values(ticket.blocks).some(n => n > 0) ? ticket.scene ?? null : null,
        // The real UTF-8 bytes of every memory block against the budget that applied.
        memoryBudget: ticket.memoryBudget ?? null,
    };
    const summaries = ticket.summaries ?? [];
    const previous = new Set(sample?.summaries ?? []);
    const repeatedCount = summaries.filter(value => value && previous.has(value)).length;
    usage.push({ index, total: latest.total, estimated: latest.estimated, limit: latest.context,
        saved: latest.compressed?.saved ?? 0, repeatedCount, events: summaries.length });
    if (usage.length > 20) usage.shift();
    changeSample({ summaries, world: typeof prompt?.worldInfoString === 'string' ? prompt.worldInfoString : '', texts: ticket.texts });
}

export function contextReport() {
    return latest;
}

// The interceptor receives an input allowance. A simulated model window
// includes the output reserve, which must be subtracted only in manual mode.
export function contextPlan(report, profile, reserve) {
    const limit = profile ? Math.max(0, profile - reserve) : report?.context ?? null;
    const remaining = limit === null || report?.total == null ? null : limit - report.total;
    const blocks = Object.values(report?.blocks ?? {});
    const subtotal = blocks.reduce((sum, n) => sum + (n ?? 0), 0);
    return { limit, remaining, subtotal, partial: blocks.some(n => n === null),
        shared: limit === null ? null : Math.floor(limit * 0.15),
        adaptive: limit === null ? null : Math.min(3500, Math.floor(limit * 0.08)) };
}
