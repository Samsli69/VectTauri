import { beforeEach, expect, it, vi } from 'vitest';
import { estimateExtraction } from '../src/features/eventbase/extraction-preview.js';
import { extractionModelInfo } from '../src/features/eventbase/extraction-model-info.js';

const host = vi.hoisted(() => ({ catalogue: vi.fn(), profile: vi.fn(), plan: vi.fn() }));
vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../src/sillytavern/connection-profiles.js', () => ({
    connectionProfileApi: () => 'chat', connectionProfileSource: p => p.api,
}));
vi.mock('../src/features/llm-provider/index.js', () => ({
    readOpenRouterCatalogue: host.catalogue, describeChatConnectionProfile: host.profile,
    resolveModelParameterStyle: () => ({ reasoningEffort: 'none' }),
}));
vi.mock('../src/features/eventbase/eventbase-extractor.js', () => ({ planExtractionCalls: host.plan }));
vi.mock('../src/features/eventbase/story-language.js', () => ({ readStoryLanguage: () => ({}) }));
vi.mock('../src/shared/context-report.js', () => ({ contextReport: () => ({ context: 61440 }) }));

const trial = overrides => estimateExtraction({
    messages: Array.from({ length: 5 }, (_, i) => ({ mes: String(i) })), windowSize: 3,
    settings: { chat_model: 'big', eventbase_max_tokens: 8192, eventbase_window_overlap: 1, eventbase_input_tokens: 10000 },
    progress: vi.fn(), signal: new AbortController().signal, ...overrides,
});
beforeEach(() => {
    vi.clearAllMocks();
    host.catalogue.mockResolvedValue([{ id: 'big', context_length: 1000000, pricing: { prompt: '0.000002', completion: '0.000004' } }]);
    host.plan.mockResolvedValue([{ inputTokens: 2000 }, { inputTokens: 1000 }]);
});

it('prices every planned prompt including overlap and reserves reasoning within the output cap', async () => {
    const text = await trial();
    expect(host.plan.mock.calls.map(([arg]) => arg.messages.map(m => m.mes))).toEqual([['0', '1', '2'], ['2', '3', '4']]);
    expect(host.plan.mock.calls[0][0].settings._extractionContext).toBe(1000000);
    expect(text).toContain('61,440');
    expect(text).toContain('4 calls · 6,000 input tokens · up to 32,768 output tokens');
    expect(text).toContain('$0.143072');
});

it('does not borrow RP capacity or public prices for a custom profile', async () => {
    host.profile.mockReturnValue({ api: 'custom', model: 'deepseek/deepseek-v4.1-flash-1017' });
    const settings = { chat_provider: 'connection_profile', chat_connection_profile_id: 'p', eventbase_max_tokens: 2048 };
    const info = await extractionModelInfo(settings);
    expect(info).toMatchObject({ context: null, inputPrice: null, outputPrice: null, effort: 'none' });
    expect(info.warnings.join(' ')).toContain('Low');
    expect(await trial({ settings })).toContain('Cost unavailable');
    expect(await trial({ settings: { ...settings, eventbase_context_tokens: 1000000 }, inputPrice: 1, outputPrice: 0 })).toContain('$0.003000');
    expect(host.catalogue).not.toHaveBeenCalled();
});

it('separates optional timeout calls from the fresh read price and caps them by available windows', async () => {
    const settings = { chat_model: 'big', eventbase_max_tokens: 8192, eventbase_window_overlap: 1 };
    expect(await trial({ settings })).not.toContain('Timeout splits');
    expect(await trial({ settings: { ...settings, eventbase_timeout_split_limit: 10 } })).toContain('up to 4 paid calls outside this estimate');
    expect(await trial({ settings: { ...settings, eventbase_timeout_split_limit: 1 } })).toContain('up to 2 paid calls outside this estimate');
});
