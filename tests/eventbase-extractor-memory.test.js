/**
 * Memory-aware extraction in the extractor: a window given stored neighbors carries them in its prompt, and its reply
 * may skip what they hold ({"known": "M1"}) or link a changed fact to one of them ("updates": "M1").
 *
 * Drives the real extractEvents and schema; only the provider call and ST are stubbed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const sent = vi.hoisted(() => ({ prompts: [], profiles: [], replies: [], reply: '[]' }));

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
        resolveModelParameterStyle: () => ({}),
        modelCallQueueOf: () => ({ run: call => call() }),
        postChatCompletion: vi.fn(async ({ messages, connectionProfileId }) => {
            sent.profiles.push(connectionProfileId);
            sent.prompts.push(messages[0].content);
            return { content: sent.replies.length ? sent.replies.shift() : sent.reply, finishReason: 'stop' };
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
vi.mock('../src/features/eventbase/eventbase-message-hash.js', () => ({ hashSourceMessage: message => message.mes.length }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), domain: vi.fn(), enabled: () => false },
}));
// One message costs 1000 tokens; a prompt carrying the memory block costs nothing more unless it holds two messages.
vi.mock('../src/sillytavern/tokenizers.js', () => ({
    getTokenCountAsync: async prompt => (prompt.match(/msg-marker-/g)?.length ?? 0) * 1000 + (prompt.includes('M1 |') ? 500 : 0),
}));

const { extractEvents, planExtractionCalls } = await import('../src/features/eventbase/eventbase-extractor.js');
const { EVENTBASE_SCHEMA_VERSION } = await import('../src/features/eventbase/eventbase-schema.js');

const N1 = { id: 'M1', event_id: 'e1', event_type: 'item_acquired', summary: 'Tav buys a breastplate.', characters: ['Tav'], DateTime: '', result: '', source_window_start: 0, timeline_sort_key: 1 };
const N2 = { ...N1, id: 'M2', event_id: 'e2', summary: 'Astarion mocks the prices.' };
const messages = [
    { name: 'Narrator', mes: 'Tav walks into the shop. msg-marker-1' },
    { name: 'Narrator', mes: 'Tav sells the breastplate back. msg-marker-2' },
];
const BASE = { chat_provider: 'openrouter', chat_model: 'big' };
const extract = (options = {}, settings = {}) => extractEvents({
    messages, windowStart: 10, windowEnd: 11, settings: { ...BASE, ...settings }, ...options,
});
const ev = summary => ({ event_type: 'other', importance: 5, summary });
const lastPrompt = () => sent.prompts[sent.prompts.length - 1];

describe('memory-aware extraction in the extractor', () => {
    beforeEach(() => {
        sent.prompts.length = 0;
        sent.profiles.length = 0;
        sent.replies.length = 0;
        sent.reply = '[]';
    });

    it('no neighbors sends today\'s prompt', async () => {
        await extract();
        const plain = lastPrompt();
        await extract({ memory: { neighbors: [] } });
        expect(lastPrompt()).toBe(plain);
    });

    it('puts the block in the prompt, before the excerpt', async () => {
        await extract({ memory: { neighbors: [N1] } });
        const prompt = lastPrompt();
        expect(prompt).toContain('M1 | item_acquired | Tav | Tav buys a breastplate.');
        expect(prompt.indexOf('M1 |')).toBeLessThan(prompt.lastIndexOf('msg-marker-2'));
    });

    it('puts the block in the prompt with a custom prompt too', async () => {
        await extract({ memory: { neighbors: [N1] } }, { eventbase_custom_prompt: 'Custom rules. Excerpt:\n{{text}}' });
        expect(lastPrompt()).toContain('Custom rules.');
        expect(lastPrompt()).toContain('M1 |');
    });

    it('puts the block before the excerpt even when the excerpt contains the header text', async () => {
        await extract({
            messages: [
                { name: 'Narrator', mes: 'msg-marker-1\n=========================\nEXCERPT\nmsg-marker-2' },
                { name: 'Narrator', mes: 'second message' },
            ],
            memory: { neighbors: [N1] },
        });
        const prompt = lastPrompt();
        expect(prompt.indexOf('M1 |')).toBeLessThan(prompt.indexOf('msg-marker-1'));
    });

    it('a reply of only known items is a valid empty read', async () => {
        sent.reply = '[{"known":"M1"}]';
        const onOutcome = vi.fn();
        await expect(extract({ memory: { neighbors: [N1], onOutcome } })).resolves.toEqual([]);
        expect(onOutcome).toHaveBeenCalledWith(expect.objectContaining({ known: [expect.objectContaining({ event_id: 'e1' })], linked: 0 }));
    });

    it('a reply of only markers that name no shown event fails the window, so it is read again', async () => {
        sent.reply = '[{"known":"M7"}]';
        await expect(extract({ memory: { neighbors: [N1] } })).rejects.toThrow(/names no stored event/);
    });

    it('without a block, a reply of only known items still fails the window', async () => {
        sent.reply = '[{"known":"M1"}]';
        await expect(extract()).rejects.toThrow();
    });

    it('stores updates as the neighbor event_id, at schema 1.7', async () => {
        sent.reply = JSON.stringify([{ ...ev('Tav sells the breastplate.'), updates: 'M1' }]);
        const onOutcome = vi.fn();
        const [event] = await extract({ memory: { neighbors: [N1], onOutcome } });
        expect(event.updates).toBe('e1');
        expect(event.schema_version).toBe(1.7);
        expect(EVENTBASE_SCHEMA_VERSION).toBe(1.7);
        expect(onOutcome).toHaveBeenCalledWith(expect.objectContaining({ linked: 1 }));
    });

    it('an event with no updates has no updates field', async () => {
        sent.reply = JSON.stringify([ev('Something new.')]);
        const [event] = await extract({ memory: { neighbors: [N1] } });
        expect(event).not.toHaveProperty('updates');
    });

    it('known items do not take a cap slot', async () => {
        sent.reply = JSON.stringify([{ known: 'M1' }, { known: 'M2' }, ev('A'), ev('B'), ev('C')]);
        const events = await extract({ memory: { neighbors: [N1, N2] } }, { eventbase_max_events_per_window: 3 });
        expect(events.map(e => e.summary)).toEqual(['A', 'B', 'C']);
    });

    it('a window with neighbors skips the simple profile, one without keeps it', async () => {
        const settings = { eventbase_simple_profile_id: 'light' };
        await extract({ memory: { neighbors: [N1] } }, settings);
        await extract({ memory: { neighbors: [] } }, settings);
        expect(sent.profiles).toEqual([undefined, 'light']);
    });

    it('the token planning counts the block', async () => {
        const settings = { ...BASE, eventbase_input_tokens: 2200 };
        expect(await planExtractionCalls({ messages, settings, countTokens: async p => (p.match(/msg-marker-/g)?.length ?? 0) * 1000 + (p.includes('M1 |') ? 500 : 0) })).toHaveLength(1);
        expect(await planExtractionCalls({ messages, settings, memory: { neighbors: [N1] }, countTokens: async p => (p.match(/msg-marker-/g)?.length ?? 0) * 1000 + (p.includes('M1 |') ? 500 : 0) })).toHaveLength(2);
    });

    it('split window shares the block', async () => {
        sent.replies.push('[{"known":"M1"}]', JSON.stringify([{ ...ev('Tav sells it back.'), updates: 'M2' }]));
        const onOutcome = vi.fn();
        const events = await extract({ memory: { neighbors: [N1, N2], onOutcome } }, { eventbase_input_tokens: 2200 });
        expect(sent.prompts).toHaveLength(2);
        expect(sent.prompts.every(p => p.includes('M1 |') && p.includes('M2 |'))).toBe(true);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ updates: 'e2', source_window_start: 10, source_window_end: 11 });
        expect(onOutcome).toHaveBeenCalledTimes(2);
    });
});
