/**
 * A window's events are capped at eventbase_max_events_per_window, 3 when the setting is missing, as it defaults to:
 * the prompt asks for at most that many, and a longer reply keeps its most important events.
 *
 * Drives the real extractEvents and schema; only the provider call and ST are stubbed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const sent = vi.hoisted(() => ({ prompts: [], reply: '[]' }));

vi.mock('../src/features/llm-provider/index.js', async () => {
    const parser = await vi.importActual('../src/features/llm-provider/llm-provider-call.js');
    return {
        LLM_CALL_FEATURES: (await vi.importActual('../src/features/llm-provider/llm-call-report.js')).LLM_CALL_FEATURES,
        parseJsonArrayFromLlm: parser.parseJsonArrayFromLlm,
        scanOutsideStrings: parser.scanOutsideStrings,
        withoutThinking: parser.withoutThinking,
        LlmCallError: parser.LlmCallError,
        resolveModelParameterStyle: () => ({}),
        modelCallQueueOf: () => ({ run: call => call() }),
        postChatCompletion: vi.fn(async ({ messages, connectionProfileId }) => {
            sent.profile = connectionProfileId;
            sent.prompts.push(messages[0].content);
            return { content: sent.reply, finishReason: 'stop' };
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

const { extractEvents } = await import('../src/features/eventbase/eventbase-extractor.js');

const messages = [
    { name: 'Narrator', mes: 'Rose finds the harbour map in the old tower.' },
    { name: 'Narrator', mes: 'Tom swears to keep it from the guild.' },
];
const extract = settings => extractEvents({
    messages, windowStart: 0, windowEnd: 1, settings: { chat_provider: 'openrouter', chat_model: 'some-model', ...settings },
});
const eventOf = importance => ({ event_type: 'discovery', importance, summary: `Rose finds a clue worth ${importance}.` });

describe('the per-window event cap', () => {
    beforeEach(() => {
        sent.prompts.length = 0;
        sent.reply = '[]';
    });

    it('routes simple excerpts to the secondary profile and keeps revelations on the main model', async () => {
        const settings = { eventbase_simple_profile_id: 'small', chat_provider: 'openrouter', chat_model: 'big' };
        await extract(settings);
        expect(sent.profile).toBe('small');
        await extractEvents({ messages: [{ name: 'Ana', mes: 'Je lui révèle mon secret.' }], windowStart: 0, windowEnd: 0, settings });
        expect(sent.profile).toBeUndefined();
    });

    it('asks for at most 3 events when the setting is missing', async () => {
        await extract({});
        expect(sent.prompts[0]).toContain('Return AT MOST 3 events.');
    });

    it('asks for at most the set number of events', async () => {
        await extract({ eventbase_max_events_per_window: 8 });
        expect(sent.prompts[0]).toContain('Return AT MOST 8 events.');
    });

    it('keeps the 3 most important events of a longer reply when the setting is missing', async () => {
        sent.reply = JSON.stringify([2, 9, 4, 7, 5].map(eventOf));
        const events = await extract({});
        expect(events.map(event => event.importance).sort((a, b) => b - a)).toEqual([9, 7, 5]);
    });

    it('does not let an invalid high-importance event consume a cap slot', async () => {
        sent.reply = JSON.stringify([
            { event_type: 'combat', importance: 10, summary: '' },
            eventOf(2), eventOf(4), eventOf(7),
        ]);
        const events = await extract({});
        expect(events.map(event => event.importance).sort((a, b) => b - a)).toEqual([7, 4, 2]);
    });

    it('ranks a missing importance at its validated default of 5 when capping', async () => {
        const withoutImportance = { event_type: 'discovery', summary: 'Rose finds a clue with no importance.' };
        sent.reply = JSON.stringify([withoutImportance, eventOf(9), eventOf(3), eventOf(4)]);
        const events = await extract({});
        expect(events.map(event => event.summary)).toContain('Rose finds a clue with no importance.');
        expect(events.map(event => event.importance).sort((a, b) => b - a)).toEqual([9, 5, 4]);
    });

    it('discards a null item instead of throwing the whole window', async () => {
        sent.reply = JSON.stringify([eventOf(9), null, eventOf(7), eventOf(5), eventOf(3)]);
        const events = await extract({});
        expect(events.map(event => event.importance).sort((a, b) => b - a)).toEqual([9, 7, 5]);
    });

    it('orders the kept events by their source position, not by importance rank', async () => {
        const replyEvent = (importance, summary) => ({ event_type: 'discovery', importance, summary });
        sent.reply = JSON.stringify([
            { event_type: 'combat', importance: 10, summary: '' },
            replyEvent(5, 'C first in the chat, least important of the kept.'),
            replyEvent(9, 'B second in the chat, most important.'),
            replyEvent(8, 'D third in the chat.'),
            replyEvent(1, 'A last in the chat, capped out.'),
        ]);
        const events = await extract({});
        expect(events.map(event => event.summary)).toEqual([
            'C first in the chat, least important of the kept.',
            'B second in the chat, most important.',
            'D third in the chat.',
        ]);
        expect(events.map(event => event.window_event_order)).toEqual([1, 2, 3]);
        const sortKeys = events.map(event => event.timeline_sort_key);
        expect(sortKeys).toEqual([...sortKeys].sort((a, b) => a - b));
    });
});
