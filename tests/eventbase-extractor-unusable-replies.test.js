/**
 * A reply that cannot give a window its events is a failed window, never an empty one:
 * the workflow marks an empty window extracted and does not send it again.
 *
 * Drives the real extractEvents and schema; only the provider call and ST are stubbed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const provider = vi.hoisted(() => ({ reply: { content: '[]', finishReason: 'stop' }, error: null }));

vi.mock('../src/features/llm-provider/index.js', async () => {
    const parser = await vi.importActual('../src/features/llm-provider/llm-provider-call.js');
    return {
        LLM_CALL_FEATURES: (await vi.importActual('../src/features/llm-provider/llm-call-report.js')).LLM_CALL_FEATURES,
        parseJsonArrayFromLlm: parser.parseJsonArrayFromLlm,
        scanOutsideStrings: parser.scanOutsideStrings,
        withoutThinking: parser.withoutThinking,
        LlmCallError: parser.LlmCallError,
        recentLlmCalls: vi.fn(() => []),
        describeChatConnectionProfile: () => ({ model: 'profile-model', api: 'custom' }),
        llmConnectionLabel: parser.llmConnectionLabel,
        // As resolveLlmConnection answers a manual connection: filled in with a model, or not.
        resolveLlmConnection: vi.fn(({ provider: providerName, model }) => (model ? { ok: true, provider: providerName, model } : { ok: false, reason: 'missing_model' })),
        resolveModelParameterStyle: () => ({}),
        postChatCompletion: vi.fn(async () => {
            if (provider.error) throw provider.error;
            return provider.reply;
        }),
    };
});
vi.mock('../../../../../script.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../src/shared/api-keys.js', () => ({ captureLegacyEmbeddingKeyCopies: vi.fn(() => []), getOpenRouterApiKey: () => 'key', getCustomApiKey: () => 'key' }));
vi.mock('../src/shared/model-http-errors.js', () => ({ getModelConfigErrorMessage: () => null }));
vi.mock('../src/shared/model-config-notifier.js', () => ({
    isConnectionError: () => false, notifyConnectionError: vi.fn(), notifyUpstreamRejection: vi.fn(),
}));
vi.mock('../src/features/text-cleaning/index.js', () => ({ cleanText: text => text, stripGameSystemBlocks: text => text, stripReasoningBlocks: text => text }));
vi.mock('../src/features/eventbase/eventbase-message-hash.js', () => ({ hashSourceMessage: (message) => message.mes.length }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), domain: vi.fn(), enabled: () => false },
}));

const { extractEvents, extractionConnectionLabel } = await import('../src/features/eventbase/eventbase-extractor.js');
const { EventBaseExtractionError, EventBaseFatalError } = await import('../src/features/eventbase/eventbase-schema.js');
const { postChatCompletion, LlmCallError, recentLlmCalls } = await import('../src/features/llm-provider/index.js');

const WINDOW = {
    messages: [{ name: 'User', mes: 'hello' }, { name: 'Bot', mes: 'hi there' }],
    windowStart: 4,
    windowEnd: 5,
    windowIndex: 2,
};

const extract = (provider_name) => extractEvents({
    ...WINDOW,
    settings: { chat_provider: provider_name, chat_model: 'some-model', chat_vllm_url: 'http://localhost/v1', eventbase_max_tokens: 2048 },
});

const usableEvent = JSON.stringify({ event_type: 'combat', importance: 5, summary: 'A fight breaks out.' });

describe.each(['openrouter', 'vllm'])('extractEvents through %s', (providerName) => {
    beforeEach(() => {
        provider.reply = { content: '[]', finishReason: 'stop' };
        provider.error = null;
    });

    // The run sends a rejected window again and names what still fails at its end (eventbase-window-resend.test.js).
    it('asks for no rejection toast, and keeps a rejection\'s causes on the failed window', async () => {
        provider.error = new LlmCallError('EventBase: profile "Harbor" rejected the request — Bad Request', { kind: 'upstream_error', rejectionCauses: 'Common causes: a parameter.' });

        await expect(extract(providerName)).rejects.toMatchObject({
            name: 'EventBaseExtractionError',
            message: 'EventBase: profile "Harbor" rejected the request — Bad Request',
            rejectionCauses: 'Common causes: a parameter.',
        });
        expect(postChatCompletion).toHaveBeenLastCalledWith(expect.objectContaining({ shouldNotifyUpstreamRejection: false }));
    });

    it('keeps how long the circuit breaker holds calls back on a window it refused', async () => {
        provider.error = new LlmCallError('EventBase: the circuit breaker is open', { kind: 'circuit_open', retryAfterMs: 42000 });
        await expect(extract(providerName)).rejects.toMatchObject({ name: 'EventBaseExtractionError', refusedForMs: 42000 });
    });

    // A generic error that names a refused key or an exhausted budget fails on every window retry: it stops the run.
    it('stops the run on an error that names a refused key or one that names a spending limit', async () => {
        provider.error = new LlmCallError('Embedding: the provider refused the API key', { kind: 'http', status: 400 });
        const refusal = await extract(providerName).catch((error) => error);
        expect(refusal).toBeInstanceOf(EventBaseFatalError);
        expect(refusal).toMatchObject({ code: 'invalid_api_key', message: 'Embedding: the provider refused the API key' });

        provider.error = new LlmCallError('Model spending limit: daily budget insufficient. No call sent.', { kind: 'http', status: 400 });
        const spent = await extract(providerName).catch((error) => error);
        expect(spent).toBeInstanceOf(EventBaseFatalError);
        expect(spent).toMatchObject({ code: 'spending_limit' });
    });

    // Auto-sync before a reply cancels a call still running when its run ends (§3.7 of reply-search-steps-and-cancel.md).
    it('hands the call its signal, and a call that signal cancelled throws its reason, unmapped', async () => {
        const controller = new AbortController();
        const reason = Object.assign(new Error('Auto-sync has ended (time-limit)'), { name: 'RunEndedError' });
        provider.error = reason;

        await expect(extractEvents({
            ...WINDOW,
            settings: { chat_provider: providerName, chat_model: 'some-model', chat_vllm_url: 'http://localhost/v1' },
            signal: controller.signal,
        })).rejects.toBe(reason);
        expect(postChatCompletion).toHaveBeenLastCalledWith(expect.objectContaining({ signal: controller.signal }));
    });

    it('keeps every event of a reply that says a sentence first, or thinks aloud with a bracket left open', async () => {
        const events = ['A fight breaks out.', 'Ana flees.', 'Bo is wounded.'].map(summary => JSON.stringify({ event_type: 'combat', importance: 5, summary }));
        const list = `[\n${events.join(',\n')}\n]`;
        for (const content of [`Here are the events:\n\`\`\`json\n${list}\n\`\`\``, `<think>Maybe [${events[0]}, or {</think>${list}`]) {
            provider.reply = { content, finishReason: 'stop' };
            expect((await extract(providerName)).map(({ summary }) => summary)).toEqual(['A fight breaks out.', 'Ana flees.', 'Bo is wounded.']);
        }
    });

    it('fails the window when the provider cut the reply, even if the parser could read part of it', async () => {
        provider.reply = { content: `[${usableEvent},{"event_type":"combat","summ`, finishReason: 'length', cutReason: 'length' };

        await expect(extract(providerName)).rejects.toBeInstanceOf(EventBaseExtractionError);
        await expect(extract(providerName)).rejects.toThrow('cut at the 2048-token limit');
    });

    it('fails the window when the provider\'s filter cut the reply, naming the reason', async () => {
        provider.reply = { content: `[${usableEvent},{"event_type":"combat","summ`, finishReason: 'content_filter', cutReason: 'content_filter (native: SAFETY)' };

        await expect(extract(providerName)).rejects.toBeInstanceOf(EventBaseExtractionError);
        await expect(extract(providerName)).rejects.toThrow('the provider cut the reply for window 2 short, with finish reason content_filter (native: SAFETY), so its last events are missing');
    });

    // Claude/Google replies reach VectFox through ST with their text alone, so no
    // cutReason/finishReason ever arrives (completion-finish.js); the cut is then
    // only visible in the JSON itself.
    it('fails the window when the reply ends mid-array and the provider gave no cut reason', async () => {
        provider.reply = { content: `[${usableEvent},{"event_type":"combat","summ`, finishReason: null };

        await expect(extract(providerName)).rejects.toBeInstanceOf(EventBaseExtractionError);
        await expect(extract(providerName)).rejects.toThrow(/truncated/);
    });

    it('fails the window when complete objects precede the cut but the array never closes', async () => {
        provider.reply = { content: `[${usableEvent},${usableEvent}`, finishReason: null };

        await expect(extract(providerName)).rejects.toBeInstanceOf(EventBaseExtractionError);
    });

    it('fails the window when an NDJSON reply ends mid-object and no cut reason was given', async () => {
        provider.reply = { content: `${usableEvent}\n{"event_type":"combat","summ`, finishReason: null };

        await expect(extract(providerName)).rejects.toBeInstanceOf(EventBaseExtractionError);
    });

    it('accepts a complete reply whose strings hold brackets and braces', async () => {
        provider.reply = {
            content: JSON.stringify([{ event_type: 'combat', importance: 5, summary: 'The gate ]} opens.' }]),
            finishReason: 'stop',
        };

        const events = await extract(providerName);

        expect(events).toHaveLength(1);
        expect(events[0].summary).toBe('The gate ]} opens.');
    });

    it('keeps the valid event when the first item is not a recognisable event', async () => {
        provider.reply = { content: `[{"foo":1},${usableEvent}]`, finishReason: 'stop' };

        const events = await extract(providerName);

        expect(events).toHaveLength(1);
        expect(events[0].summary).toBe('A fight breaks out.');
    });

    it('fails the window when no event in the reply is valid', async () => {
        provider.reply = { content: '[{"event_type":"combat","importance":5,"summary":""}]', finishReason: 'stop' };

        await expect(extract(providerName)).rejects.toBeInstanceOf(EventBaseExtractionError);
    });

    it('accepts an empty array as a window with no events', async () => {
        await expect(extract(providerName)).resolves.toEqual([]);
    });

    it('keeps the valid events when only some are invalid', async () => {
        provider.reply = { content: `[${usableEvent},{"event_type":"combat","importance":5,"summary":""}]`, finishReason: 'stop' };

        const events = await extract(providerName);

        expect(events).toHaveLength(1);
        expect(events[0].summary).toBe('A fight breaks out.');
    });
});

describe("the EventBase model as an extraction call's step names it", () => {
    it('names its provider and model, and its provider alone when the connection is not filled in', () => {
        expect(extractionConnectionLabel({ chat_provider: 'OpenRouter', chat_model: 'deepseek/deepseek-v4-flash' })).toBe('openrouter (deepseek/deepseek-v4-flash)');
        expect(extractionConnectionLabel({ chat_model: 'deepseek/deepseek-v4-flash' })).toBe('openrouter (deepseek/deepseek-v4-flash)');
        expect(extractionConnectionLabel({ chat_provider: 'vllm' })).toBe('vllm');
    });
});

vi.mock('../src/sillytavern/tokenizers.js', () => ({
    getTokenCountAsync: async prompt => prompt.match(/part-marker-/g)?.length
        ?? (prompt.includes('aaa111') && prompt.includes('bbb222') ? 6000 : 3000),
}));

describe('token-sized extraction calls', () => {
    const params = {
        messages: [{ mes: 'aaa111' }, { mes: 'bbb222' }], windowStart: 8, windowEnd: 9,
        settings: { chat_provider: 'openrouter', chat_model: 'test', eventbase_input_tokens: 4000, eventbase_max_tokens: 2048 },
    };
    beforeEach(() => {
        postChatCompletion.mockClear();
        provider.error = null;
        provider.reply = { content: '[' + usableEvent + ']', finishReason: 'stop' };
    });
    it('sends two entire messages in two calls and keeps the original commit grid', async () => {
        const events = await extractEvents(params);
        expect(postChatCompletion).toHaveBeenCalledTimes(2);
        expect(events.map(e => e.window_event_order)).toEqual([0, 1]);
        expect(events.every(e => e.source_window_start === 8 && e.source_window_end === 9)).toBe(true);
        expect(events[1].source_message_ids).toEqual([8, 9]);
        expect(new Set(events.map(e => e.event_id)).size).toBe(2);
    });
    it('rejects a hard overflow before making any request', async () => {
        await expect(extractEvents({ ...params, settings: { ...params.settings, eventbase_context_tokens: 4800 } })).rejects.toThrow('exceeds');
        expect(postChatCompletion).not.toHaveBeenCalled();
    });
    it('never returns partial results when the second call fails', async () => {
        postChatCompletion.mockResolvedValueOnce(provider.reply).mockResolvedValueOnce({ content: '', cutReason: 'length', finishReason: 'length' });
        await expect(extractEvents(params)).rejects.toThrow();
        expect(postChatCompletion).toHaveBeenCalledTimes(2);
    });
});

describe('adaptive extraction and bounded timeout splitting', () => {
    const settings = { chat_provider: 'openrouter', chat_model: 'test-model', eventbase_adaptive_timeout_cap_ms: 180000 };
    const timeout = Object.assign(new Error('request took too long'), { name: 'TimeoutError' });
    const successfulReply = { content: `[${usableEvent}]`, finishReason: 'stop' };

    beforeEach(() => {
        provider.error = null;
        provider.reply = successfulReply;
        postChatCompletion.mockClear();
    });

    it('extends the next request on a slow model, including on a TauriTavern profile', async () => {
        recentLlmCalls.mockReturnValueOnce([{ feature: 'eventbase', provider: 'openrouter', model: 'test-model', outcome: 'timed-out', durationMs: 60000 }]);
        await extractEvents({ ...WINDOW, settings });
        expect(postChatCompletion.mock.calls[0][0].timeoutMs).toBe(90000);

        vi.stubGlobal('SillyTavern', { getContext: () => ({ CONNECT_API_MAP: { custom: { source: 'custom' } } }) });
        try {
            recentLlmCalls.mockReturnValueOnce([{ feature: 'eventbase', provider: 'custom', model: 'profile-model', outcome: 'ok', durationMs: 170000 }]);
            await extractEvents({ ...WINDOW, settings: { ...settings, chat_provider: 'connection_profile', chat_connection_profile_id: 'p' } });
            expect(postChatCompletion.mock.calls[1][0].timeoutMs).toBe(180000);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('queues each half and retains one logical source window and event cap', async () => {
        const queuePart = vi.fn(call => call());
        const reserveSplit = vi.fn(() => true);
        postChatCompletion.mockRejectedValueOnce(timeout)
            .mockResolvedValueOnce(successfulReply)
            .mockResolvedValueOnce({ content: '[{"event_type":"combat","importance":9,"summary":"A duel ends."}]' });
        const result = await extractEvents({ ...WINDOW, settings: { ...settings, eventbase_max_events_per_window: 1 }, queuePart, reserveSplit });
        expect(queuePart).toHaveBeenCalledTimes(3);
        expect(reserveSplit).toHaveBeenCalledTimes(1);
        expect(result).toHaveLength(1);
        expect(result[0]).toMatchObject({
            summary: 'A duel ends.', source_message_ids: [4, 5], source_message_hashes: [5, 8],
            source_window_start: 4, source_window_end: 5, window_event_order: 0,
        });
        expect(postChatCompletion.mock.calls[1][0].messages[0].content).not.toContain('Bot: hi there');
        expect(postChatCompletion.mock.calls[2][0].messages[0].content).not.toContain('User: hello');
    });

    it('splits only the timed-out part of a token-planned window', async () => {
        postChatCompletion.mockResolvedValueOnce(successfulReply).mockRejectedValueOnce(timeout);
        const messages = Array.from({ length: 6 }, (_, index) => ({ mes: `part-marker-${index}` }));
        const events = await extractEvents({
            ...WINDOW, messages, windowEnd: 9, settings: { ...settings, eventbase_input_tokens: 2 },
            reserveSplit: () => true,
        });
        expect(postChatCompletion.mock.calls.map(([payload]) => payload.messages[0].content.match(/part-marker-\d/g))).toEqual([
            ['part-marker-0', 'part-marker-1'], ['part-marker-2', 'part-marker-3'],
            ['part-marker-2'], ['part-marker-3'], ['part-marker-4', 'part-marker-5'],
        ]);
        expect(events).toHaveLength(3);
        expect(events.every(event => event.source_window_start === 4 && event.source_window_end === 9)).toBe(true);
    });

    it('rejects both halves on failure without recursively splitting', async () => {
        postChatCompletion.mockRejectedValueOnce(timeout).mockResolvedValueOnce(successfulReply).mockRejectedValueOnce(timeout);
        const reserveSplit = vi.fn(() => true);
        await expect(extractEvents({ ...WINDOW, messages: [...WINDOW.messages, ...WINDOW.messages], windowEnd: 7, settings, reserveSplit })).rejects.toBe(timeout);
        expect(reserveSplit).toHaveBeenCalledTimes(1);
        expect(postChatCompletion).toHaveBeenCalledTimes(3);
    });

    it('respects Stop between halves', async () => {
        const controller = new AbortController();
        postChatCompletion.mockRejectedValueOnce(timeout).mockImplementationOnce(async () => {
            controller.abort();
            return successfulReply;
        });
        await expect(extractEvents({ ...WINDOW, settings, reserveSplit: () => true, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
        expect(postChatCompletion).toHaveBeenCalledTimes(2);
    });

    it('leaves single messages, exhausted budgets and parse errors unsplit', async () => {
        const reserveSplit = vi.fn(() => false);
        postChatCompletion.mockRejectedValueOnce(timeout).mockRejectedValueOnce(timeout).mockResolvedValueOnce({ content: 'broken' });
        await expect(extractEvents({ ...WINDOW, settings, messages: WINDOW.messages.slice(0, 1), windowEnd: 4, reserveSplit })).rejects.toBe(timeout);
        await expect(extractEvents({ ...WINDOW, settings, reserveSplit })).rejects.toBe(timeout);
        await expect(extractEvents({ ...WINDOW, settings, reserveSplit })).rejects.toBeInstanceOf(EventBaseExtractionError);
        expect(reserveSplit).toHaveBeenCalledTimes(1);
        expect(postChatCompletion).toHaveBeenCalledTimes(3);
    });
});
