const whole = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : 0;

export function extractionLimits(settings) {
    const context = whole(settings.eventbase_context_tokens) || whole(settings._extractionContext);
    const output = whole(settings.eventbase_max_tokens) || 4096;
    const available = context ? context - output : Infinity;
    const target = Math.min(available, whole(settings.eventbase_input_tokens) || Infinity);
    return { context, output, available, target };
}

// Only split the model calls. The stored window grid must survive retries, forks and edits.
export async function planPromptParts(length, settings, build, count, signal) {
    const { available, target } = extractionLimits(settings);
    const parts = [];
    let start = 0;
    while (start < length) {
        const measure = async end => {
            signal?.throwIfAborted();
            const prompt = build(start, end);
            let tokens;
            try {
                tokens = await count(prompt);
            } catch {
                // A missing host tokenizer still permits an explicitly marked byte estimate.
            }
            signal?.throwIfAborted();
            const estimated = !Number.isSafeInteger(tokens) || tokens <= 0;
            const inputTokens = estimated ? Math.ceil(new TextEncoder().encode(prompt).length / 3) : tokens;
            return { start, end, inputTokens, estimated, oversize: inputTokens > target, exceedsContext: inputTokens > available };
        };
        let best = await measure(length - 1);
        if (best.oversize && start < length - 1) {
            best = await measure(start);
            let lo = start + 1;
            let hi = length - 2;
            while (!best.oversize && lo <= hi) {
                const mid = Math.floor((lo + hi) / 2);
                const candidate = await measure(mid);
                if (candidate.oversize) hi = mid - 1;
                else {
                    best = candidate;
                    lo = mid + 1;
                }
            }
        }
        parts.push(best);
        start = best.end + 1;
    }
    return parts;
}
