/**
 * ============================================================================
 * LOREBASE BENCH — REWRITES
 * ============================================================================
 * The entries a bench run's profile A missed in 2 scenes or more, and the ask for new keys and a description for one,
 * naming the scenes that needed it, for the bench card to show before Save keeps them (saveEditedKeys).
 * ============================================================================
 */
import { keysMessages } from './lorebase-keys-core.js';

/** The most entries the bench offers to rewrite. */
export const REWRITE_MOST = 5;
// The fewest scenes an entry must be missed in to be offered.
const FEWEST_MISSES = 2;

/**
 * The entries profile A's picks missed in 2 scenes or more, the most missed first, each with the scenes it was missed
 * in; a scene whose pick failed is not counted.
 * @param {{perScene: Array<{id: string, lastUserMessage: string, A: {missed: object[], failure: object|null}}>}} report
 * @returns {Array<{book: string, uid: number, title: string, scenes: Array<{id: string, lastUserMessage: string}>}>}
 */
export function oftenMissed(report) {
    const byKey = new Map();
    for (const scene of report.perScene ?? []) {
        if (!scene.A || scene.A.failure) continue;
        // A missed group counts once, under its first entry; a report from before missedFacts counts each entry.
        const facts = Array.isArray(scene.A.missedFacts) ? scene.A.missedFacts : (scene.A.missed ?? []).map(entry => [entry]);
        for (const [entry, ...others] of facts.filter(fact => fact.length)) {
            const key = `${entry.book}\u0000${entry.uid}`;
            const missed = byKey.get(key) ?? {
                book: entry.book, uid: entry.uid, title: entry.title, ...(others.length ? { others: others.map(other => other.title) } : {}), scenes: [],
            };
            if (!missed.scenes.some(other => other.id === scene.id)) missed.scenes.push({ id: scene.id, lastUserMessage: scene.lastUserMessage });
            byKey.set(key, missed);
        }
    }
    return [...byKey.values()]
        .filter(entry => entry.scenes.length >= FEWEST_MISSES)
        .sort((a, b) => b.scenes.length - a.scenes.length)
        .slice(0, REWRITE_MOST);
}

/**
 * The ask for one entry's keys and description written anew: the keys writer's ask (keysMessages), told the keys and
 * description it has now and the user messages of the scenes whose picks left it out.
 * @param {{content?: string}} entry - The book's entry
 * @param {{keys: string[], description: string}} current
 * @param {Array<{lastUserMessage: string}>} scenes - From oftenMissed
 * @returns {Array<{role: string, content: string}>}
 */
export function rewriteMessages(entry, current, scenes) {
    const [system, user] = keysMessages(entry);
    // The last such line: the entry's own text comes before it, and may hold one like it.
    const returnedAt = user.content.lastIndexOf('\nReturn {"keys"');
    const [ask, returned] = returnedAt < 0 ? [user.content, ''] : [user.content.slice(0, returnedAt), user.content.slice(returnedAt + 1)];
    const told = `\nIts keys now: ${current.keys.join(', ') || 'none'}\nIts description now: ${current.description || 'none'}\n`
        + "The pick left it out of these scenes, which needed it; each is the user message the reply answered:\n"
        + scenes.map(scene => `- ${scene.lastUserMessage}`).join('\n')
        + '\nWrite the keys and the description so that a scene like these is found by them, keeping the keys that still fit.\n';
    return [system, { role: 'user', content: `${ask}${told}${returned}` }];
}
