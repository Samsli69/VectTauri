/**
 * LoreBase's model connection (src/features/lorebase/lorebase-connection.js, plan §5.6 of InternalProject/Vectfox/
 * plans/executed/lorebook-semantic-overhaul-passage-index.md): its own row on the WorldInfo page runs on a SillyTavern profile,
 * OpenRouter or vLLM through the llm-provider feature's one connection check, never sends a temperature, says what is
 * wrong, where to fix it and what that costs as LoreBase stands (connectionConsequence, for Jev's sentences too), and
 * its Test connection sends the fixed test message on that connection. Its calls wait their turn on the connection with
 * the signal of the run they belong to, urgent only when the caller says the reply waits on them, and none is sent once
 * that run has ended. A text answer the token limit cut is refused, as one its model never began is; the pick and the
 * keys read what arrived of theirs.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const checkConnectionProfileMock = vi.fn();
const sendConnectionTestMock = vi.fn();
const postChatCompletionMock = vi.fn();
const keys = vi.hoisted(() => ({ openRouter: 'key', custom: 'key' }));
// The connection's queue, a real one, and the options each call waits its turn with.
const connectionQueue = vi.hoisted(() => ({ queue: null, waits: [] }));

// The real connection check reads the profile and the saved keys through these mocks.
vi.mock('../src/features/llm-provider/llm-provider-call.js', () => ({ checkConnectionProfile: (...args) => checkConnectionProfileMock(...args) }));
vi.mock('../src/shared/api-keys.js', () => ({ captureLegacyEmbeddingKeyCopies: vi.fn(() => []), getOpenRouterApiKey: () => keys.openRouter, getCustomApiKey: () => keys.custom }));
vi.mock('../src/features/llm-provider/index.js', async () => {
    const connection = await import('../src/features/llm-provider/llm-connection.js');
    const { LlmCallError } = await vi.importActual('../src/features/llm-provider/llm-provider-call.js');
    return {
        LlmCallError,
        llmConnectionLabel: ({ provider, model }) => `${provider} (${model})`,
        describeConnectionProblem: connection.describeConnectionProblem,
        LLM_CALL_FEATURES: (await vi.importActual('../src/features/llm-provider/llm-call-report.js')).LLM_CALL_FEATURES,
        resolveLlmConnection: connection.resolveLlmConnection,
        shownVllmUrl: connection.shownVllmUrl,
        resolveConnectionProfileId: (await import('../src/features/llm-provider/connection-profile-core.js')).resolveConnectionProfileId,
        resolveModelParameterStyle: () => ({ sendTemperature: true, reasoningEffort: 'none', tokenLimitParameter: 'max_completion_tokens' }),
        sendConnectionTest: (...args) => sendConnectionTestMock(...args),
        postChatCompletion: (...args) => postChatCompletionMock(...args),
        parseJsonArrayFromLlm: text => JSON.parse(text),
        modelCallQueueOf: () => ({
            run: (call, options) => {
                connectionQueue.waits.push(options);
                return connectionQueue.queue.run(call, options);
            },
        }),
    };
});
// What the real error class of an LLM call loads.
vi.mock('../../../../../script.js', () => ({ getRequestHeaders: () => ({}) }));
// LoreBase's calls, which this file does not send, read their answers through these.
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: vi.fn(), error: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn() } }));
vi.mock('../src/features/text-cleaning/index.js', () => ({ stripReasoningBlocks: text => text }));
// LoreBase's switch reads the settings it is handed; these are the live ones it would read without them.
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: { vecttauri: {} }, saveSettingsDebounced: vi.fn() }));

const {
    askOnLoreBase, askTextOnLoreBase, connectionConsequence, describeLoreBaseConnectionProblem, resolveLoreBaseLlmConfig, testLoreBaseConnection,
} = await import('../src/features/lorebase/lorebase-connection.js');
const { callFailureDetail } = await import('../src/features/lorebase/lorebase-reply-core.js');
const { CallQueue, StoppedWaitingError } = await import('../src/shared/call-queue.js');
const { isInvalidModelConfigError } = await import('../src/shared/model-config-notifier.js');
const { log } = await import('../src/sillytavern/log.js');

const CONSEQUENCE = 'Until then the entries selected for LoreBase stay out of replies.';
const NO_KEYS = 'Until then no keys are written for the entries selected for LoreBase.';
// LoreBase running, VectFox and LoreBase on, on Qdrant, on each Accuracy choice.
const RUNNING_HIGH = { enabled: true, lorebase_enabled: true, vector_backend: 'qdrant', lorebase_accuracy: 'high' };
const RUNNING_FAST = { ...RUNNING_HIGH, lorebase_accuracy: 'fast' };
const RUNNING_ACCURATE = { ...RUNNING_HIGH, lorebase_accuracy: 'accurate' };

beforeEach(() => {
    checkConnectionProfileMock.mockReset();
    sendConnectionTestMock.mockReset();
    postChatCompletionMock.mockReset();
    keys.openRouter = 'key';
    keys.custom = 'key';
    connectionQueue.queue = new CallQueue();
    connectionQueue.waits = [];
});

describe("LoreBase's connection", () => {
    it('runs on the profile chosen on the WorldInfo page, checked for LoreBase, and never sends a temperature', () => {
        checkConnectionProfileMock.mockReturnValue({ ok: true, profile: { model: 'profile-model' } });
        const connection = resolveLoreBaseLlmConfig({ lorebase_provider: 'connection_profile', lorebase_connection_profile_id: 'p-harbor', lorebase_model: 'unused' });
        expect(checkConnectionProfileMock).toHaveBeenCalledWith('p-harbor', { feature: 'LoreBase', page: 'WorldInfo' });
        expect(connection).toEqual({
            ok: true, provider: 'connection_profile', model: 'profile-model', connectionProfileId: 'p-harbor', connectionProfilePage: 'WorldInfo',
            parameterStyle: { sendTemperature: false, reasoningEffort: null, tokenLimitParameter: 'max_completion_tokens' },
        });
    });

    it('runs on OpenRouter with its own model, and on vLLM with the URL the AgentMode or Core page shows', () => {
        expect(resolveLoreBaseLlmConfig({ lorebase_provider: 'openrouter', lorebase_model: 'openai/gpt-6-luna' })).toMatchObject({ ok: true, provider: 'openrouter', model: 'openai/gpt-6-luna' });
        const onVllm = { lorebase_provider: 'vllm', lorebase_model: 'served-model', chat_provider: 'vllm', chat_vllm_url: 'http://harbor.test/v1', agent_provider: 'openrouter', agent_vllm_url: 'http://hidden.test/v1' };
        expect(resolveLoreBaseLlmConfig(onVllm)).toMatchObject({ ok: true, provider: 'vllm', model: 'served-model', vllmUrl: 'http://harbor.test/v1' });
    });

    it("says what is wrong, where to fix it, and, while it picks each reply's entries, that the selected entries stay out until then", () => {
        expect(resolveLoreBaseLlmConfig({ lorebase_provider: 'openrouter', lorebase_model: ' ' })).toEqual({ ok: false, reason: 'missing_model' });
        expect(describeLoreBaseConnectionProblem('missing_model', undefined, RUNNING_HIGH)).toBe(
            `LoreBase is on, but it has no model. Set Model under LoreBase model on the WorldInfo page. ${CONSEQUENCE}`);

        keys.openRouter = '';
        const noKey = resolveLoreBaseLlmConfig({ lorebase_provider: 'openrouter', lorebase_model: 'openai/gpt-6-luna' });
        expect(describeLoreBaseConnectionProblem(noKey.reason, undefined, RUNNING_HIGH)).toBe(
            `LoreBase is on, but it runs on OpenRouter and no OpenRouter key is saved. Enter the key on the AgentMode or Core page. ${CONSEQUENCE}`);

        checkConnectionProfileMock.mockReturnValue({ ok: false, reason: 'LoreBase: its connection profile was deleted in SillyTavern. Choose another on the WorldInfo page.' });
        const deleted = resolveLoreBaseLlmConfig({ lorebase_provider: 'connection_profile', lorebase_connection_profile_id: 'p-gone' });
        expect(describeLoreBaseConnectionProblem(deleted.reason, deleted.problem, RUNNING_HIGH)).toBe(
            `LoreBase: its connection profile was deleted in SillyTavern. Choose another on the WorldInfo page. ${CONSEQUENCE}`);
    });

    it('says no keys are written on a Jev choice, where Jev picks, and while LoreBase is off says neither that it is on nor that entries stay out', () => {
        for (const runningOnJev of [RUNNING_FAST, RUNNING_ACCURATE]) {
            expect(describeLoreBaseConnectionProblem('missing_model', undefined, runningOnJev)).toBe(
                `LoreBase is on, but it has no model. Set Model under LoreBase model on the WorldInfo page. ${NO_KEYS}`);
        }
        const off = { ...RUNNING_HIGH, lorebase_enabled: false };
        expect(describeLoreBaseConnectionProblem('missing_model', undefined, off)).toBe(
            `LoreBase: it has no model. Set Model under LoreBase model on the WorldInfo page. ${NO_KEYS}`);
        const profileProblem = 'LoreBase: no connection profile is chosen. Choose one on the WorldInfo page.';
        expect(describeLoreBaseConnectionProblem('connection_profile', profileProblem, off)).toBe(`${profileProblem} ${NO_KEYS}`);
    });

    it("sends Test connection's fixed message on LoreBase's connection, or says why it cannot run", async () => {
        sendConnectionTestMock.mockResolvedValue({ content: 'OK', cutReason: null });
        const settings = { lorebase_provider: 'openrouter', lorebase_model: 'openai/gpt-6-luna' };
        await expect(testLoreBaseConnection(settings)).resolves.toEqual({ content: 'OK', cutReason: null });
        const connection = resolveLoreBaseLlmConfig(settings);
        expect(sendConnectionTestMock).toHaveBeenCalledWith(connection, { contextLabel: 'LoreBase', feature: 'lorebase', parameterStyle: connection.parameterStyle });

        sendConnectionTestMock.mockClear();
        await expect(testLoreBaseConnection({ ...RUNNING_HIGH, lorebase_provider: 'vllm', lorebase_model: 'served-model' }))
            .rejects.toThrow(`LoreBase is on, but it runs on vLLM with no URL. Set Base URL on the AgentMode page, or under EventBase model on the Core page. ${CONSEQUENCE}`);
        expect(sendConnectionTestMock).not.toHaveBeenCalled();
    });
});

describe('what a LoreBase model that cannot run costs', () => {
    const jev = { isJev: true };
    const loreBaseModel = { isJev: false };

    it('keeps the selected entries out of replies while LoreBase runs, for the model that picks them on the choice', () => {
        expect(connectionConsequence(RUNNING_HIGH, loreBaseModel)).toBe(CONSEQUENCE);
        expect(connectionConsequence(RUNNING_FAST, jev)).toBe(CONSEQUENCE);
        expect(connectionConsequence(RUNNING_ACCURATE, jev)).toBe(CONSEQUENCE);
        expect(connectionConsequence({ ...RUNNING_HIGH, lorebase_accuracy: 'default' }, loreBaseModel)).toBe(CONSEQUENCE);
    });

    it("writes no keys for LoreBase's own model otherwise, and costs nothing for Jev otherwise", () => {
        expect(connectionConsequence(RUNNING_FAST, loreBaseModel)).toBe(NO_KEYS);
        expect(connectionConsequence(RUNNING_ACCURATE, loreBaseModel)).toBe(NO_KEYS);
        expect(connectionConsequence(RUNNING_HIGH, jev)).toBe('');
    });

    it('keeps nothing out of replies while LoreBase does not run: its switch off, VectFox off, or off Qdrant', () => {
        for (const notRunning of [
            { ...RUNNING_FAST, lorebase_enabled: false },
            { ...RUNNING_FAST, enabled: false },
            { ...RUNNING_FAST, vector_backend: 'vectra' },
        ]) {
            expect(connectionConsequence(notRunning, jev)).toBe('');
            expect(connectionConsequence({ ...notRunning, lorebase_accuracy: 'high' }, loreBaseModel)).toBe(NO_KEYS);
        }
    });
});

describe("a call on LoreBase's connection", () => {
    it("reads its answer's entries, and hands the caller the call's token counts once it answers, as the tester reads the pick's", async () => {
        postChatCompletionMock.mockResolvedValue({ content: '[{"number": 3}]', cutReason: null, usage: { prompt_tokens: 15070, cached_tokens: 10141 } });
        const ask = askOnLoreBase({ provider: 'openrouter', model: 'openai/gpt-6-luna', parameterStyle: {} });
        const onUsage = vi.fn();
        await expect(ask([{ role: 'user', content: 'pick' }], { maxTokens: 10, reasoningEffort: 'low', identKeys: ['number'], onUsage })).resolves.toEqual([{ number: 3 }]);
        expect(onUsage).toHaveBeenCalledWith({ prompt_tokens: 15070, cached_tokens: 10141 });
        await expect(ask([{ role: 'user', content: 'keys' }], { maxTokens: 10, reasoningEffort: 'low', identKeys: ['keys'] })).resolves.toEqual([{ number: 3 }]);
        expect(postChatCompletionMock.mock.calls[0][0]).toMatchObject({ model: 'openai/gpt-6-luna', provider: 'openrouter', maxTokens: 10, reasoningEffort: 'low' });
    });

    const CONNECTION = { provider: 'openrouter', model: 'openai/gpt-6-luna', parameterStyle: {} };

    it("gives a call a reply's 30 seconds, or the time limit its caller names, as key writing does", async () => {
        postChatCompletionMock.mockResolvedValue({ content: '[{"keys": []}]', cutReason: null, usage: null });
        await askOnLoreBase(CONNECTION)([{ role: 'user', content: 'pick' }], { maxTokens: 10, reasoningEffort: null, identKeys: ['keys'] });
        await askOnLoreBase(CONNECTION, { timeoutMs: 90000 })([{ role: 'user', content: 'keys' }], { maxTokens: 10, reasoningEffort: null, identKeys: ['keys'] });
        expect(postChatCompletionMock.mock.calls.map(call => call[0].timeoutMs)).toEqual([30000, 90000]);
    });

    it("marks a timed-out call with the limit it was given, so the toast names that limit and not a fixed 30 s", async () => {
        const timedOut = Object.assign(new Error('signal timed out'), { name: 'TimeoutError' });
        postChatCompletionMock.mockRejectedValueOnce(timedOut);
        const error = await askOnLoreBase(CONNECTION, { timeoutMs: 120000 })([{ role: 'user', content: 'pick' }], { maxTokens: 10, reasoningEffort: null, identKeys: ['keys'] })
            .catch(caught => caught);
        expect(error).toBe(timedOut);
        expect(callFailureDetail(error)).toBe('it did not answer within 120 seconds');
    });

    const KEYS_REQUEST = { maxTokens: 10, reasoningEffort: 'low', identKeys: ['keys'] };
    const ENTRY_REQUEST = { maxTokens: 10, reasoningEffort: null };

    // A key run's or Entity-Lore's Stop ends its calls' waits, but no one waits on them under a time limit.
    it('waits its turn with the signal of the run it belongs to, urgent only when the caller says the reply waits on it', async () => {
        postChatCompletionMock.mockResolvedValue({ content: '[{"keys": []}]', cutReason: null, usage: null });
        const keyRun = new AbortController();
        const pickRun = new AbortController();
        await askOnLoreBase(CONNECTION, { signal: keyRun.signal })([{ role: 'user', content: 'keys' }], KEYS_REQUEST);
        await askOnLoreBase(CONNECTION, { signal: pickRun.signal, isUrgent: true })([{ role: 'user', content: 'pick' }], KEYS_REQUEST);
        await askTextOnLoreBase(CONNECTION, { timeoutMs: 1000, contextLabel: 'Entity-Lore', signal: keyRun.signal })([{ role: 'user', content: 'entry' }], ENTRY_REQUEST);
        await askOnLoreBase(CONNECTION)([{ role: 'user', content: 'keys' }], KEYS_REQUEST);
        expect(connectionQueue.waits).toEqual([
            { signal: keyRun.signal, isUrgent: false },
            { signal: pickRun.signal, isUrgent: true },
            { signal: keyRun.signal },
            { signal: null, isUrgent: false },
        ]);
    });

    // A key run's Stop must cancel the call in flight, not only its wait for a turn: with no asStep of its own, the
    // call is sent with the run's signal, as a pick's step hands it its step signal.
    it("cancels a keys call in flight when its run ends: the call is sent with the run's signal, not null", async () => {
        postChatCompletionMock.mockImplementation(({ signal }) => new Promise((_, reject) => {
            signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        }));
        const run = new AbortController();
        const asking = askOnLoreBase(CONNECTION, { signal: run.signal })([{ role: 'user', content: 'keys' }], KEYS_REQUEST);
        await vi.waitFor(() => expect(postChatCompletionMock).toHaveBeenCalled());
        expect(postChatCompletionMock.mock.calls[0][0].signal).toBe(run.signal);
        run.abort();
        await expect(asking).rejects.toMatchObject({ name: 'AbortError' });
    });

    it("cancels an Entity-Lore call in flight when its run ends: the call is sent with the run's signal", async () => {
        postChatCompletionMock.mockImplementation(({ signal }) => new Promise((_, reject) => {
            signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        }));
        const run = new AbortController();
        const asking = askTextOnLoreBase(CONNECTION, { timeoutMs: 1000, contextLabel: 'Entity-Lore', signal: run.signal })([{ role: 'user', content: 'entry' }], ENTRY_REQUEST);
        await vi.waitFor(() => expect(postChatCompletionMock).toHaveBeenCalled());
        expect(postChatCompletionMock.mock.calls[0][0].signal).toBe(run.signal);
        run.abort();
        await expect(asking).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('sends no call once the run it belongs to has ended, refusing it with a StoppedWaitingError', async () => {
        const ended = new AbortController();
        ended.abort();
        await expect(askOnLoreBase(CONNECTION, { signal: ended.signal })([{ role: 'user', content: 'keys' }], KEYS_REQUEST))
            .rejects.toBeInstanceOf(StoppedWaitingError);
        await expect(askTextOnLoreBase(CONNECTION, { timeoutMs: 1000, contextLabel: 'Entity-Lore', signal: ended.signal })([{ role: 'user', content: 'entry' }], ENTRY_REQUEST))
            .rejects.toBeInstanceOf(StoppedWaitingError);
        expect(postChatCompletionMock).not.toHaveBeenCalled();
    });

    describe('whose answer the provider cut', () => {
        const askEntry = () => askTextOnLoreBase(CONNECTION, { timeoutMs: 1000, contextLabel: 'Entity-Lore' })([{ role: 'user', content: 'entry' }], ENTRY_REQUEST);
        beforeEach(() => { log.warn.mockClear(); });

        it('refuses a text answer cut at the token limit, though its text would read as an entry, as one with its tokens spent', async () => {
            postChatCompletionMock.mockResolvedValue({ content: '[Identity]\nA harbor hand.\n[Personality]\nPatient.\n[Background]\nGrew up by the d', finishReason: 'length', cutReason: 'length' });
            const failure = await askEntry().catch(error => error);
            expect(failure).toMatchObject({
                name: 'LlmCallError', kind: 'model_config', isTokenLimitSpent: true,
                message: 'Entity-Lore: openrouter (openai/gpt-6-luna) was cut at the 10-token limit before its answer ended',
            });
            expect(isInvalidModelConfigError(failure)).toBe(true);
        });

        it('returns a whole text answer, and what arrived of one the provider cut for another reason, saying so', async () => {
            postChatCompletionMock.mockResolvedValue({ content: 'A whole answer.', finishReason: 'stop', cutReason: null });
            await expect(askEntry()).resolves.toBe('A whole answer.');
            expect(log.warn).not.toHaveBeenCalled();
            postChatCompletionMock.mockResolvedValue({ content: 'Half an ans', finishReason: 'content_filter', cutReason: 'content_filter' });
            await expect(askEntry()).resolves.toBe('Half an ans');
            expect(log.warn).toHaveBeenCalledWith('Entity-Lore: the provider cut an answer short (content_filter); reading what arrived');
        });

        it("still reads what arrived of a pick's or the keys' answer cut at the token limit", async () => {
            postChatCompletionMock.mockResolvedValue({ content: '[{"keys": ["harbor"]}]', finishReason: 'length', cutReason: 'length' });
            await expect(askOnLoreBase(CONNECTION)([{ role: 'user', content: 'keys' }], KEYS_REQUEST)).resolves.toEqual([{ keys: ['harbor'] }]);
        });
    });
});
