import { semanticConflictCheck } from './lore-conflicts.js';
import { utf8ByteLength } from './byte-size.js';
import { waitUnlessAborted } from './abortable-wait.js';
import { resolveRetrievalTimeoutMs } from './retrieval-budget.js';

const MIN_COSINE = 0.88;
const status = name => [{ text: 'Semantic comparison', name }];

// Keep whole passages. Cutting off a qualifier can change the meaning of a memory.
function passage(value) {
    if (typeof value !== 'string' || value.length > 512) return '';
    const text = value.trim().replace(/\s+/gu, ' ');
    if (text.length < 10 || utf8ByteLength(text) > 512 || /[<>{}]|^@@/u.test(text)) return '';
    return text;
}

function worldPassages(world) {
    const found = new Map();
    const lines = world.slice(0, 100000).split('\n');
    if (world.length > 100000) lines.pop();
    for (const [index, line] of lines.entries()) {
        for (const part of line.split(/(?<=[.!?。！？])\s+/u)) {
            const text = passage(part);
            if (text && !found.has(text)) found.set(text, index + 1);
            if (found.size === 16) return found;
        }
    }
    return found;
}

function norm(vector, dimension) {
    if (!Array.isArray(vector) || vector.length !== dimension || dimension > 16384) return 0;
    let sum = 0;
    for (const value of vector) {
        if (!Number.isFinite(value)) return 0;
        sum += value * value;
    }
    return Number.isFinite(sum) ? Math.sqrt(sum) : 0;
}

// A cancelled dialog or a timeout stops the wait even if a transport ignores cancellation.
async function embedBatch(texts, settings, embed, signal) {
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal?.addEventListener('abort', stop, { once: true });
    try {
        return await Promise.race([
            embed(texts, settings, { signal: controller.signal }),
            waitUnlessAborted(resolveRetrievalTimeoutMs(settings), controller.signal),
        ]);
    } finally {
        signal?.removeEventListener('abort', stop);
        stop();
    }
}

/**
 * Called only on an explicit diagnostic action. Pass getQueryVectors from the feature layer.
 * Cosine proximity can include opposed claims. Never remove prompt content on this evidence.
 */
export async function semanticReport(summaries, world, settings, embed, { signal } = {}) {
    if (signal?.aborted) return [];
    if (!Array.isArray(summaries) || typeof world !== 'string') return status('No reply to compare.');
    const lore = worldPassages(world);
    const events = summaries.slice(0, 8).map(passage);
    if (!lore.size || !events.some(Boolean)) return status('No eligible memories or World Info passages.');
    const texts = [...new Set([...events.filter(Boolean), ...lore.keys()])];
    if (texts.length === 1) return status('Only identical text. No embedding needed.');
    try {
        const vectors = await embedBatch(texts, settings, embed, signal);
        if (signal?.aborted) return [];
        if (!vectors) return status('Time limit reached. Check the retrieval timeout.');
        if (!Array.isArray(vectors) || vectors.length !== texts.length) return status('Incomplete embedding response.');
        const norms = texts.map((_, i) => norm(vectors[i], vectors[0]?.length));
        if (norms.some(n => !n)) return status('Incompatible embedding vectors.');
        const rows = [];
        const check = semanticConflictCheck(world);
        for (const [rank, event] of events.entries()) {
            if (!event) continue;
            const i = texts.indexOf(event);
            let best = MIN_COSINE;
            let line;
            let conflict;
            // Semantic proximity is not agreement. Keep an opposing assertion
            // visible even when an unrelated paraphrase scores higher.
            const possible = check(event);
            for (const [text, number] of lore) {
                if (text === event) continue;
                const j = texts.indexOf(text);
                let score = 0;
                for (let k = 0; k < vectors[i].length; k++) {
                    score += (vectors[i][k] / norms[i]) * (vectors[j][k] / norms[j]);
                }
                if (possible && score >= MIN_COSINE && score > (conflict?.score ?? 0)) {
                    const kind = possible(text);
                    if (kind) conflict = { number, score, kind };
                }
                if (score >= best) {
                    best = score;
                    line = number;
                }
            }
            if (conflict) rows.push({
                text: `Event #${rank + 1} · World Info line ${conflict.number}`,
                name: `Possible canon change · ${conflict.kind} · Cosine ${conflict.score.toFixed(3)} · review`,
            });
            if (line && line !== conflict?.number) rows.push({ text: `Event #${rank + 1} · World Info line ${line}`, name: `Cosine ${best.toFixed(3)} · review` });
        }
        return rows.length ? rows : status(`No other passage reached cosine ${MIN_COSINE} in this sample.`);
    } catch {
        // Provider errors can contain the submitted text.
        return signal?.aborted ? [] : status('Embedding failed. Check the embedding connection.');
    }
}
