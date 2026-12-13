import { CORE_FACTS_PROMPT_TAG, EVENTBASE_PROMPT_TAG, STORY_STATE_PROMPT_TAG, SUMMARIZER_PROMPT_TAG } from './constants.js';

import { eventSummaryFromText } from './eventbase-injection-core.js';
import { compressLoreCopies } from './lore-compression.js';
import { loreConflicts } from './lore-conflicts.js';
import { loreOverlap } from './lore-overlap.js';

const encoder = new TextEncoder();
const size = value => typeof value === 'string' ? encoder.encode(value).length : null;
const valid = n => Number.isSafeInteger(n) && n >= 0;
const tokens = bytes => valid(bytes) ? Math.ceil(bytes / 3) : null;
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

export function recordMemoryBlocks(ticket, slots, context, loreBytes, selectedEvents, compress = false) {
    if (!ticket || ticket !== pending) return;
    const slot = tag => slots?.[tag]?.value ?? '';
    ticket.summaries = selectedEvents?.slice(0, 100).map(event => eventSummaryFromText(event.text));
    if (compress && loreBytes > 0) ticket.block = slots?.[EVENTBASE_PROMPT_TAG]?.value;
    ticket.context = valid(context) && context > 0 ? context : null;
    ticket.texts = {
        eventBase: slot(EVENTBASE_PROMPT_TAG), recap: slot(SUMMARIZER_PROMPT_TAG),
        pins: slot(CORE_FACTS_PROMPT_TAG), state: slot(STORY_STATE_PROMPT_TAG),
    };
    ticket.blocks = Object.fromEntries(Object.entries(ticket.texts).map(([key, text]) => [key, tokens(size(text))]));
    ticket.blocks.lore = tokens(loreBytes);
}

/**
 * Keeps this reply's scene memory budget (scene-budget-core.js) with its report, its figures in tokens.
 * @param {object|null} ticket - startContextReport's
 * @param {object|null} budget - planSceneBudget's
 */
export function recordSceneBudget(ticket, budget) {
    if (!ticket || ticket !== pending || !budget) return;
    const inTokens = bytes => Math.floor(bytes / 3);
    ticket.scene = {
        profile: budget.profile, reasons: [...budget.reasons], factor: budget.factor, fixed: budget.fixed,
        baseTokens: budget.baseTokens, totalTokens: inTokens(budget.totalBytes),
        caps: budget.caps ? Object.fromEntries(Object.entries(budget.caps).map(([block, bytes]) => [block, inTokens(bytes)])) : null,
    };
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
