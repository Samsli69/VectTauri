import { extractionLimits } from '../../shared/extraction-budget.js';
import { contextReport } from '../../shared/context-report.js';
import { planExtractionCalls } from './eventbase-extractor.js';
import { extractionModelInfo } from './extraction-model-info.js';
import { stretchWindowsOf } from './eventbase-window-grid-core.js';
import { readStoryLanguage } from './story-language.js';

const number = n => n == null ? 'unknown' : n.toLocaleString('en-US');
const usd = value => '$' + value.toFixed(6);

/** A fresh read at this grid size. No generation, insertion, progress reset or skipped-window lookup. */
export async function estimateExtraction({ messages, settings, windowSize, startFromMessage, endAtMessage, inputPrice, outputPrice, signal, progress }) {
    const info = await extractionModelInfo(settings);
    signal.throwIfAborted();
    const rp = contextReport()?.context;
    const run = { ...settings, _extractionContext: info.context };
    const limits = extractionLimits(run);
    const planning = settings.eventbase_input_tokens || settings.eventbase_context_tokens ? run : settings;
    const windows = stretchWindowsOf({ messageCount: messages.length, windowSize, overlap: settings.eventbase_window_overlap, startFromMessage, endAtMessage });
    const storyLanguage = readStoryLanguage(messages, settings);
    let inputs = 0, calls = 0, estimated = 0, oversized = 0, blocked = 0;
    for (const [index, { start, end }] of windows.entries()) {
        signal.throwIfAborted();
        if (index % 10 === 0) {
            progress(index, windows.length);
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        const parts = await planExtractionCalls({ messages: messages.slice(start, end + 1), settings: planning, storyLanguage, signal });
        for (const part of parts) {
            calls++;
            inputs += part.inputTokens;
            if (part.estimated) estimated++;
            if (part.inputTokens > limits.available) blocked++;
            else if (part.oversize) oversized++;
        }
    }
    const outputs = limits.output * calls;
    const promptRate = inputPrice ?? info.inputPrice;
    const completionRate = outputPrice ?? info.outputPrice;
    const cost = promptRate == null || completionRate == null ? null : (inputs * promptRate + outputs * completionRate) / 1e6;
    return [
        `RP input allowance (last reply): ${number(rp)} · EventBase: ${info.model || 'unknown'} · context: ${number(limits.context || null)}${settings.eventbase_context_tokens ? ' (manual)' : ''}`,
        `Reasoning effort: ${info.effort ?? 'omitted'} · output cap per call: ${number(limits.output)}`,
        `Fresh read: ${number(windows.length)} full windows · ${number(calls)} calls · ${number(inputs)} input tokens · up to ${number(outputs)} output tokens`,
        estimated ? `${estimated} calls used a byte estimate. Other counts use the host tokenizer.` : 'Host tokenizer. The extraction provider may count differently.',
        cost == null ? 'Cost unavailable. Fill in the missing USD rates per million tokens.' :
            `Extraction at full output: ≈ ${usd(cost)} USD (input ${promptRate}, output ${completionRate} USD/M).`,
        'Excludes embeddings, retries, discounts and request overhead. Catch-up may skip windows.',
        settings.eventbase_simple_profile_id &&
            'Simple routing enabled. Estimates assume the main model’s rates and context for every call. The alternate profile must support the same prompt and output budget.',
        settings.eventbase_timeout_split_limit > 0 && windows.length > 0 &&
            `Timeout splits may add up to ${2 * Math.min(10, windows.length, settings.eventbase_timeout_split_limit)} paid calls outside this estimate.`,
        !windows.length && 'No full windows in this range. Check the message count and window size.',
        oversized && `${oversized} single messages exceed the soft target and will stay whole.`,
        blocked && `${blocked} calls exceed the extraction context. Change the limit or shorten the messages before running.`,
        ...info.warnings,
    ].filter(Boolean).join('\n');
}
