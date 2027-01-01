/**
 * How postChatCompletion reads TauriTavern's answers to a failed generation, on a manual connection. The bodies are
 * the ones its source builds (src/tauri/main/services/ai/generation-sessions.js, ai-error-presenter.js and
 * routes/ai-routes.js): a `quiet` request fails with HTTP 502 and the provider's text, whatever status the provider
 * gave; any other request succeeds with HTTP 200 and an assistant reply that holds the error. The classifiers are the
 * real ones; only the host, the log and the toasts are stubbed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../script.js', () => ({ getRequestHeaders: () => ({ 'Content-Type': 'application/json' }) }));
vi.mock('../src/sillytavern/log.js', () => ({ log: new Proxy({}, { get: (_, key) => (key === 'then' ? undefined : () => {}) }) }));
vi.mock('../src/shared/model-config-notifier.js', async original => ({
    ...await original(), notifyConnectionError: vi.fn(), notifyUpstreamRejection: vi.fn(),
}));

import { postChatCompletion, resetLlmCallCircuitBreakers } from '../src/features/llm-provider/llm-provider-call.js';
import { recentLlmCalls, resetLlmUsage } from '../src/features/llm-provider/llm-call-report.js';
import { notifyConnectionError } from '../src/shared/model-config-notifier.js';

const quietFailure = error => new Response(JSON.stringify({ error }), { status: 502 });
const errorAsReply = message => new Response(JSON.stringify({
    id: 'tauritavern-error-1766400000', object: 'chat.completion', created: 1766400000, model: 'test/model',
    choices: [{ index: 0, message: { role: 'assistant', content: `[API Error]\n${message}` }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
}), { status: 200 });

const answerWith = (response) => {
    const fetchMock = vi.fn(async () => response());
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
};
const call = (overrides = {}) => postChatCompletion({
    feature: 'eventbase', messages: [{ role: 'user', content: 'hello' }], model: 'test/model', provider: 'openrouter',
    maxTokens: 100, temperature: 0.3, timeoutMs: 5000, contextLabel: 'TestFeature', ...overrides,
});

beforeEach(() => {
    vi.clearAllMocks();
    resetLlmCallCircuitBreakers();
    resetLlmUsage();
});

describe('postChatCompletion on TauriTavern', () => {
    it.each([['openrouter', {}], ['vllm', { vllmUrl: 'http://x' }], ['custom', { vllmUrl: 'http://x' }]])(
        'asks for a real error instead of an error written as a reply, on %s', async (provider, rest) => {
            const fetchMock = answerWith(() => new Response(JSON.stringify({ choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }] })));
            await call({ provider, ...rest });
            expect(JSON.parse(fetchMock.mock.calls[0][1].body).type).toBe('quiet');
        });

    describe.each([
        ['a quiet failure', message => quietFailure({ message })],
        ['an error written as a reply', errorAsReply],
    ])('%s', (_, failWith) => {
        // model_config, as on a connection profile: the kind that shows the sticky toast and pauses auto-sync.
        it.each([
            ['Incorrect API key provided: sk-made-up-key-1234. You can find your API key in your account.'],
            ['No auth credentials found'],
            ['User not found.'],
        ])('that refuses the key says so, and stops the run: %s', async (message) => {
            for (const authBranch of [true, false]) {
                resetLlmCallCircuitBreakers();
                answerWith(() => failWith(message));
                const failure = await call({ authBranch }).catch(error => error);
                expect(failure).toMatchObject({ name: 'LlmCallError', kind: 'model_config' });
                expect(failure.message).toMatch(/refused the API key/);
            }
        });

        it.each([
            ['made/up is not a valid model ID'],
            ['OpenRouter endpoint failed with status 404: No endpoints found for made/up.'],
        ])('that names a wrong model is a model error: %s', async (message) => {
            answerWith(() => failWith(message));
            await expect(call()).rejects.toMatchObject({ kind: 'model_config' });
        });

        it.each([
            ['OpenRouter endpoint failed with status 503: Overloaded'],
            ['OpenRouter endpoint failed with status 503: No endpoints available, authentication backend down'],
            ['OpenRouter endpoint failed with status 402: API key USD spend limit exceeded.'],
            ['OpenRouter endpoint failed with status 503: upstream connect error, transport failure reason: delayed connect error: Connection refused'],
            ['Custom OpenAI endpoint failed with status 500: OpenAIException - Connection error.'],
            ["This model's maximum context length is 131072 tokens. However, you requested 140000 tokens"],
        ])('that another try or window can get past is an http failure: %s', async (message) => {
            answerWith(() => failWith(message));
            await expect(call()).rejects.toMatchObject({ kind: 'http' });
        });

        it('never repeats a key the provider quoted', async () => {
            answerWith(() => failWith('Something about sk-made-up-key-1234 went wrong'));
            const failure = await call().catch(error => error);
            expect(failure.message).toContain('went wrong');
            expect(failure.message).not.toContain('sk-made-up-key-1234');
        });

        it('is reported as a failed call', async () => {
            answerWith(() => failWith('OpenRouter endpoint failed with status 503: Overloaded'));
            await call().catch(() => {});
            expect(recentLlmCalls().map(({ outcome }) => outcome)).not.toContain('ok');
            expect(recentLlmCalls()).toHaveLength(1);
        });
    });

    it.each(['connect_failed', 'dns_failed', 'tls_failed', 'proxy_failed', 'redirect_rejected'])(
        'reads network.%s as an unreachable server, whatever language the text is in', async (code) => {
            answerWith(() => quietFailure({
                message: 'Impossible de joindre le service.', code: `network.${code}`, category: 'network',
                message_key: `tauritavern.error.network.${code}`, endpoint: 'http://x',
            }));
            await expect(call({ provider: 'vllm', vllmUrl: 'http://x' })).rejects.toMatchObject({ kind: 'connection' });
            expect(notifyConnectionError).toHaveBeenCalledOnce();
        });

    it("reads SillyTavern's own 502 for a server it could not reach, even one named after an API key", async () => {
        answerWith(() => quietFailure({
            message: 'request to https://api.apikey.example/v1/chat/completions failed, reason: getaddrinfo ENOTFOUND api.apikey.example',
            code: 'ENOTFOUND',
        }));
        await expect(call({ provider: 'custom', vllmUrl: 'https://api.apikey.example/v1' })).rejects.toMatchObject({ kind: 'connection' });
    });

    it('leaves a network timeout to another try', async () => {
        answerWith(() => quietFailure({ message: 'Trop long.', code: 'network.timeout', category: 'network', message_key: 'k' }));
        await expect(call()).rejects.toMatchObject({ kind: 'http' });
    });

    it('returns a real reply that quotes "[API Error]"', async () => {
        answerWith(() => new Response(JSON.stringify({
            id: 'gen-1', choices: [{ message: { content: '[API Error]\nsaid the robot.' }, finish_reason: 'stop' }],
        })));
        expect((await call()).content).toBe('[API Error]\nsaid the robot.');
    });

    // Bug SEC-03: a 200 reply whose body names a model error read "HTTP 200". The body alone names the failure.
    it('names a model error written in a 200 body by its body alone, never "HTTP 200"', async () => {
        answerWith(() => new Response(JSON.stringify({ message: 'Not Found' }), { status: 200 }));
        const failure = await call().catch(error => error);
        expect(failure).toMatchObject({ kind: 'model_config' });
        expect(failure.message).toContain('TestFeature: OpenRouter model/configuration error for model "test/model".');
        expect(failure.message).toContain('{"message":"Not Found"}');
        expect(failure.message).not.toMatch(/HTTP\s*(?:null|200)/i);
        expect(failure.message).not.toContain('HTTP');
    });
});
