// EventBase calls its own extraction model. The context of the chat model says nothing about this request.
function numberOf(value) {
    if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : null;
}

function tokens(value) {
    const n = numberOf(value);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
}

// Only the OpenRouter catalogue here quotes USD per token. A custom endpoint can use different units.
function price(value) {
    const n = numberOf(value);
    return n === null || !Number.isFinite(n * 1e6) ? null : n * 1e6;
}

/**
 * Interpret an exact catalogue match and the request shape actually used by the extractor.
 * A missing parameter in an advertised list is a hint, never a reason to block a call.
 */
export function extractionModelDetails({ model, api, source, catalogue, style, maxTokens, problem }) {
    const warnings = problem ? [problem] : [];
    const row = model && Array.isArray(catalogue) ? catalogue.find(item => (item?.id || item?.name) === model) : null;
    const context = tokens(row?.context_length) ?? tokens(row?.max_model_len) ?? tokens(row?.top_provider?.context_length);
    const pricing = source === 'openrouter' ? row?.pricing : null;
    const outputLimit = tokens(row?.top_provider?.max_completion_tokens) ?? tokens(row?.max_output_tokens);
    const requested = tokens(maxTokens);
    const supported = Array.isArray(row?.supported_parameters) ? row.supported_parameters : [];
    const effort = style.reasoningEffort;
    if (!problem && model && !row) warnings.push('No catalogue match for this extraction model. Check its limits manually.');
    if (!problem && !model) warnings.push('No extraction model ID available. Check the EventBase model on Core.');
    if (requested && context && requested >= context) warnings.push('The output allowance leaves no room for the extraction prompt.');
    if (requested && outputLimit && requested > outputLimit) warnings.push(`Extraction asks for more than the listed output limit of ${outputLimit} tokens.`);
    if (api === 'text') {
        if (effort) warnings.push('Text Completion profiles omit reasoning_effort. Check reasoning on the server.');
        if (style.tokenLimitParameter === 'max_completion_tokens') warnings.push('Text Completion uses its own token limit fields.');
    } else if (supported.length) {
        if (effort && !supported.includes('reasoning') && !supported.includes('reasoning_effort')) {
            warnings.push('Reasoning control is unlisted. Try Default if the provider rejects reasoning_effort.');
        }
        if (style.sendTemperature && !supported.includes('temperature')) {
            warnings.push('Temperature is unlisted. Turn off Send temperature if rejected.');
        }
        const field = style.tokenLimitParameter;
        const alternate = field === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens';
        if (!supported.includes(field) && supported.includes(alternate)) {
            warnings.push(`The catalogue lists ${alternate}. Check the ${field} setting if extraction fails.`);
        }
    }
    if (/deepseek[-/]v4[.]1-flash/i.test(model) && ['none', 'minimal'].includes(effort)) {
        warnings.push('DeepSeek V4.1 Flash: if the provider ignores or rejects this effort, try Low or Model default.');
    }
    if (requested && requested <= 2048) {
        warnings.push(`Only ${requested} output tokens per extraction. If reasoning uses this allowance, check for truncated events.`);
    }
    return { model, context, effort: api === 'text' ? null : effort, inputPrice: price(pricing?.prompt), outputPrice: price(pricing?.completion), warnings };
}
