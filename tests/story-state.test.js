/**
 * Story State — parsing / truncation / guards, the incremental update flow with a
 * mocked LLM, undo, lock, per-chat isolation, the extraction hook's window
 * counting, and the injection block.
 *
 * Host modules (script.js, extensions.js, secrets) don't resolve under vitest, so
 * they are mocked, as in the sibling tests. prompts-i18n.js, constants.js,
 * feature-gate.js, text-cleaning.js and string-utils.js stay real.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => {
    class LlmCallError extends Error {
        constructor(message, { kind, status = null, provider = null } = {}) {
            super(message);
            this.name = 'LlmCallError';
            this.kind = kind;
            this.status = status;
            this.provider = provider;
        }
    }
    return {
        LlmCallError,
        extensionSettings: { vecttauri: {} },
        extensionPrompts: {},
        setExtensionPrompt: vi.fn(),
        saveSettingsDebounced: vi.fn(),
        postChatCompletion: vi.fn(),
        queueCalls: [],
        modelCallQueueOf: (connection) => ({
            run: (call, options = {}) => { mocks.queueCalls.push({ connection, options }); return call(); },
        }),
        notifyInvalidModel: vi.fn(),
        live: null,
        chatUUID: { value: 'uuid-1' },
        log: { warn: vi.fn(), error: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), domain: vi.fn(), enabled: () => false, domainEnabled: () => false },
    };
});

vi.mock('../../../../../script.js', () => ({
    setExtensionPrompt: mocks.setExtensionPrompt,
    saveSettingsDebounced: mocks.saveSettingsDebounced,
    extension_prompts: mocks.extensionPrompts,
}));
vi.mock('../../../../extensions.js', () => ({ extension_settings: mocks.extensionSettings }));
vi.mock('../src/sillytavern/prompt-injection.js', () => ({
    extension_prompt_roles: { SYSTEM: 0, USER: 1, ASSISTANT: 2 }, extension_prompt_types: { IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2 },
    setExtensionPrompt: mocks.setExtensionPrompt,
}));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: mocks.extensionSettings, saveSettingsDebounced: mocks.saveSettingsDebounced }));
vi.mock('../../../../utils.js', () => ({ uuidv4: vi.fn(() => 'x') }));
vi.mock('../src/shared/chat-messages.js', () => ({ storyMessages: () => mocks.live }));
vi.mock('../src/shared/collection-ids.js', () => ({ getChatUUID: () => mocks.chatUUID.value }));
vi.mock('../src/shared/api-keys.js', () => ({ captureLegacyEmbeddingKeyCopies: vi.fn(() => []), getOpenRouterApiKey: vi.fn(() => 'key') }));
vi.mock('../src/features/llm-provider/index.js', () => ({
    postChatCompletion: mocks.postChatCompletion,
    modelCallQueueOf: mocks.modelCallQueueOf,
    resolveModelParameterStyle: vi.fn(() => ({})),
    LlmCallError: mocks.LlmCallError,
    LLM_CALL_FEATURES: { eventBase: 'eventbase', storyState: 'storystate' },
}));
vi.mock('../src/shared/model-config-notifier.js', () => ({
    isInvalidModelConfigError: (e) => e?.code === 'invalid_model_config',
    notifyInvalidModel: mocks.notifyInvalidModel,
}));
vi.mock('../src/sillytavern/log.js', () => ({ log: mocks.log }));

import {
    resolveStoryStateConfig, truncateAtLine, parseStoryStateReply, isSuspectShrink, buildStoryStateBlock,
    getStoryStateRecord, getStoryStateText, setStoryStateText, clearStoryState, undoStoryState,
    updateStoryState, onExtractionRun, runStoryStateInjection, rewindStoryState,
    rebuildStoryState, takeBackfillChunk, currentStoryStateText, estimateRebuildCalls, onFullIngestionRun,
} from '../src/features/vecttauri/story-state.js';
import { STORY_STATE_PROMPT_TAG } from '../src/shared/constants.js';
import { clearContextReport, contextReport, finishContextReport, recordMemoryBlocks, startContextReport } from '../src/shared/context-report.js';
import { LLM_CALL_FEATURES as REAL_LLM_CALL_FEATURES, isLlmCallFeature as realIsLlmCallFeature } from '../src/features/llm-provider/llm-call-report.js';

const NOTE_A = 'SITUATION\n- Night, the tavern; Mara is present.\nPLAYER CHARACTER\n- Arrived on Earth about a week ago.';
const NOTE_B = 'SITUATION\n- Morning, the road; Mara and Jon travel.\nPLAYER CHARACTER\n- Arrived on Earth about a week ago.\nGOALS AND OPEN THREADS\n- Find the key.';
const msgs = (n) => Array.from({ length: n }, (_, i) => ({ mes: `message ${i}`, name: i % 2 ? 'AI' : 'User', is_user: i % 2 === 0 }));
const reply = (content) => mocks.postChatCompletion.mockResolvedValueOnce({ content });

const BASE_SETTINGS = (over = {}) => ({
    story_state_enabled: true,
    story_state_update_every: 3,
    story_state_max_chars: 1800,
    chat_provider: 'openrouter',
    chat_model: 'm/model',
    position: 1,
    depth: 4,
    ...over,
});

beforeEach(() => {
    mocks.extensionSettings.vecttauri = {};
    mocks.chatUUID.value = 'uuid-1';
    mocks.live = null;
    vi.clearAllMocks();
    mocks.postChatCompletion.mockReset();
    mocks.queueCalls.length = 0;
});

describe('resolveStoryStateConfig', () => {
    it('is off with the documented defaults when settings are missing', () => {
        expect(resolveStoryStateConfig(undefined)).toEqual({ enabled: false, locked: false, updateEvery: 3, maxTokens: 1000, maxChars: 2000 });
    });
    it('clamps out-of-range values', () => {
        const c = resolveStoryStateConfig({ story_state_enabled: true, story_state_update_every: 99, story_state_max_tokens: 1, story_state_max_chars: 'x' });
        expect(c).toMatchObject({ enabled: true, updateEvery: 20, maxTokens: 100, maxChars: 2000 });
    });
});

describe('truncateAtLine', () => {
    it('leaves short text alone and cuts only on a line boundary', () => {
        expect(truncateAtLine('a\nb', 10)).toBe('a\nb');
        const out = truncateAtLine('aaaa\nbbbb\ncccc', 10);
        expect(out).toBe('aaaa\nbbbb');
        expect('aaaa\nbbbb\ncccc'.split('\n')).toEqual(expect.arrayContaining(out.split('\n')));
    });
    it('returns empty when even the first line does not fit', () => {
        expect(truncateAtLine('x'.repeat(50), 10)).toBe('');
    });
});

describe('parseStoryStateReply', () => {
    it('accepts a well-formed note and drops a preamble before the first header', () => {
        const r = parseStoryStateReply(`Sure, here it is:\n\n${NOTE_A}`);
        expect(r).toEqual({ ok: true, text: NOTE_A });
    });
    it('strips reasoning blocks and code fences', () => {
        const r = parseStoryStateReply(`<think>hmm</think>\n\`\`\`\n${NOTE_A}\n\`\`\``);
        expect(r).toEqual({ ok: true, text: NOTE_A });
    });
    it('accepts markdown-ish headers', () => {
        expect(parseStoryStateReply('## SITUATION:\n- x').ok).toBe(true);
        expect(parseStoryStateReply('**Player Character**\n- x').ok).toBe(true);
    });
    it('rejects empty, JSON and header-less replies', () => {
        expect(parseStoryStateReply('')).toEqual({ ok: false, reason: 'empty' });
        expect(parseStoryStateReply('<think>only thoughts</think>').ok).toBe(false);
        expect(parseStoryStateReply('{"situation": "x"}')).toEqual({ ok: false, reason: 'garbled' });
        expect(parseStoryStateReply('Just some prose about the story.')).toEqual({ ok: false, reason: 'garbled' });
    });
    it('hard-caps on a line boundary', () => {
        const long = 'SITUATION\n' + Array.from({ length: 100 }, (_, i) => `- line number ${i}`).join('\n');
        const r = parseStoryStateReply(long, { maxChars: 200 });
        expect(r.ok).toBe(true);
        expect(r.text.length).toBeLessThanOrEqual(200);
        expect(r.text.split('\n').every(l => l === 'SITUATION' || /^- line number \d+$/.test(l))).toBe(true);
    });
});

describe('isSuspectShrink', () => {
    it('flags a reply under 30% of a previous note longer than 300 chars', () => {
        expect(isSuspectShrink('x'.repeat(400), 'y'.repeat(100))).toBe(true);
        expect(isSuspectShrink('x'.repeat(400), 'y'.repeat(130))).toBe(false);
    });
    it('does not apply to short previous notes', () => {
        expect(isSuspectShrink('x'.repeat(300), 'y')).toBe(false);
        expect(isSuspectShrink('', 'y')).toBe(false);
    });
});

describe('buildStoryStateBlock', () => {
    it('labels the block and is empty for an empty note', () => {
        const block = buildStoryStateBlock(NOTE_A);
        expect(block).toContain('Current story state — treat as true');
        expect(block).toContain(NOTE_A);
        expect(block.startsWith('<VectTauriStoryState>')).toBe(true);
        expect(buildStoryStateBlock('  \n ')).toBe('');
    });
});

describe('storage', () => {
    it('keeps notes per chat and never leaks between chats', () => {
        setStoryStateText('uuid-1', NOTE_A);
        setStoryStateText('uuid-2', NOTE_B);
        expect(getStoryStateText('uuid-1')).toBe(NOTE_A);
        expect(getStoryStateText('uuid-2')).toBe(NOTE_B);
        expect(getStoryStateText('uuid-3')).toBe('');
        clearStoryState('uuid-1');
        expect(getStoryStateText('uuid-1')).toBe('');
        expect(getStoryStateText('uuid-2')).toBe(NOTE_B);
    });
    it('persists through the settings store and saves', () => {
        setStoryStateText('uuid-1', NOTE_A);
        expect(mocks.extensionSettings.vecttauri.story_state_by_chat['uuid-1'].text).toBe(NOTE_A);
        expect(mocks.saveSettingsDebounced).toHaveBeenCalled();
    });
    it('caps hand-edited text on a line boundary', () => {
        const stored = setStoryStateText('uuid-1', 'aaaa\nbbbb\ncccc', 10);
        expect(stored).toBe('aaaa\nbbbb');
    });
    it('undo with nothing to undo is a no-op', () => {
        expect(undoStoryState('uuid-1')).toBe(false);
    });
});

describe('updateStoryState', () => {
    it('writes the new note, keeps one previous version, builds the prompt from state + messages', async () => {
        setStoryStateText('uuid-1', NOTE_A);
        reply(NOTE_B);
        const res = await updateStoryState({ uuid: 'uuid-1', messages: msgs(6), boundary: 6, settings: BASE_SETTINGS() });
        expect(res.status).toBe('updated');
        const rec = getStoryStateRecord('uuid-1');
        expect(rec.text).toBe(NOTE_B);
        expect(rec.prev).toBe(NOTE_A);
        expect(rec.coveredIdx).toBe(6);
        expect(rec.pendingWindows).toBe(0);

        const call = mocks.postChatCompletion.mock.calls[0][0];
        expect(call.contextLabel).toBe('Story State');
        expect(call.provider).toBe('openrouter');
        expect(call.maxTokens).toBe(1000);
        const prompt = call.messages[0].content;
        expect(prompt).toContain(NOTE_A);
        expect(prompt).toContain('User: message 0');
        expect(prompt).toContain('English');
    });

    it('is incremental: the second update only feeds messages after the cursor', async () => {
        reply(NOTE_A);
        await updateStoryState({ uuid: 'uuid-1', messages: msgs(6), boundary: 6, settings: BASE_SETTINGS() });
        reply(NOTE_B);
        await updateStoryState({ uuid: 'uuid-1', messages: msgs(10), boundary: 10, settings: BASE_SETTINGS() });
        const prompt = mocks.postChatCompletion.mock.calls[1][0].messages[0].content;
        expect(prompt).toContain('message 6');
        expect(prompt).toContain('message 9');
        expect(prompt).not.toContain('message 5');
    });

    it('uses the story language of the tokenizer mode', async () => {
        reply(NOTE_A);
        await updateStoryState({ uuid: 'uuid-1', messages: msgs(2), settings: BASE_SETTINGS({ cjk_tokenizer_mode: 'korean' }) });
        expect(mocks.postChatCompletion.mock.calls[0][0].messages[0].content).toContain('Korean');
    });

    it('routes custom/vLLM providers with the base URL', async () => {
        reply(NOTE_A);
        await updateStoryState({ uuid: 'uuid-1', messages: msgs(2), settings: BASE_SETTINGS({ chat_provider: 'vllm', chat_vllm_url: 'http://x:8000' }) });
        expect(mocks.postChatCompletion.mock.calls[0][0]).toMatchObject({ provider: 'vllm', vllmUrl: 'http://x:8000' });
    });

    it('runs on the Core connection profile when EventBase runs on one, never on OpenRouter', async () => {
        reply(NOTE_A);
        const res = await updateStoryState({ uuid: 'uuid-1', messages: msgs(2), settings: BASE_SETTINGS({
            chat_provider: 'connection_profile', chat_connection_profile_id: 'prof-1', chat_api_key: 'sk-nan-dedicated',
        }) });
        expect(res.status).toBe('updated');
        const call = mocks.postChatCompletion.mock.calls[0][0];
        expect(call).toMatchObject({ provider: 'connection_profile', connectionProfileId: 'prof-1', connectionProfilePage: 'Core', feature: 'storystate' });
        expect(call).not.toHaveProperty('apiKey');
        // Through the connection's rate-limit queue, with the chosen route, not a direct bypass.
        expect(mocks.queueCalls).toHaveLength(1);
        expect(mocks.queueCalls[0].connection).toMatchObject({ provider: 'connection_profile', connectionProfileId: 'prof-1' });
    });

    it.each([
        ['an empty reply', ''],
        ['a garbled reply', 'I cannot do that.'],
        ['a JSON reply', '{"a":1}'],
    ])('keeps the old note on %s', async (_label, content) => {
        setStoryStateText('uuid-1', NOTE_A);
        reply(content);
        const res = await updateStoryState({ uuid: 'uuid-1', messages: msgs(4), settings: BASE_SETTINGS() });
        expect(res.status).toBe('failed');
        expect(getStoryStateText('uuid-1')).toBe(NOTE_A);
        expect(getStoryStateRecord('uuid-1').prev).toBe(null);
    });

    it('rejects a suspiciously short reply when the previous note was long', async () => {
        const longNote = 'SITUATION\n' + Array.from({ length: 30 }, (_, i) => `- fact number ${i} about the story`).join('\n');
        setStoryStateText('uuid-1', longNote);
        reply('SITUATION\n- ok');
        const res = await updateStoryState({ uuid: 'uuid-1', messages: msgs(4), settings: BASE_SETTINGS() });
        expect(res).toMatchObject({ status: 'failed', reason: 'suspect' });
        expect(getStoryStateText('uuid-1')).toBe(longNote);
    });

    it.each(['connection', 'http', 'upstream_error', 'empty', 'auth'])('keeps the old note on LlmCallError kind=%s', async (kind) => {
        setStoryStateText('uuid-1', NOTE_A);
        mocks.postChatCompletion.mockRejectedValueOnce(new mocks.LlmCallError('boom', { kind }));
        const res = await updateStoryState({ uuid: 'uuid-1', messages: msgs(4), settings: BASE_SETTINGS() });
        expect(res).toMatchObject({ status: 'failed', reason: kind });
        expect(getStoryStateText('uuid-1')).toBe(NOTE_A);
        expect(mocks.notifyInvalidModel).not.toHaveBeenCalled();
    });

    it('notifies through the shared notifier only for model-config errors', async () => {
        setStoryStateText('uuid-1', NOTE_A);
        mocks.postChatCompletion.mockRejectedValueOnce(new mocks.LlmCallError('model gone', { kind: 'model_config' }));
        const res = await updateStoryState({ uuid: 'uuid-1', messages: msgs(4), settings: BASE_SETTINGS() });
        expect(res).toMatchObject({ status: 'failed', reason: 'model_config' });
        expect(mocks.notifyInvalidModel).toHaveBeenCalledWith('model gone');
        expect(getStoryStateText('uuid-1')).toBe(NOTE_A);
    });

    it('reports a missing model without calling the LLM', async () => {
        const res = await updateStoryState({ uuid: 'uuid-1', messages: msgs(4), settings: BASE_SETTINGS({ chat_model: '' }) });
        expect(res).toMatchObject({ status: 'failed', reason: 'config' });
        expect(mocks.postChatCompletion).not.toHaveBeenCalled();
    });

    it('never throws on an unexpected error', async () => {
        mocks.postChatCompletion.mockRejectedValueOnce(new TypeError('weird'));
        const res = await updateStoryState({ uuid: 'uuid-1', messages: msgs(4), settings: BASE_SETTINGS() });
        expect(res.status).toBe('failed');
    });

    it('does nothing while locked, even for a manual update', async () => {
        setStoryStateText('uuid-1', NOTE_A);
        const res = await updateStoryState({ uuid: 'uuid-1', messages: msgs(4), settings: BASE_SETTINGS({ story_state_locked: true }) });
        expect(res).toMatchObject({ status: 'skipped', reason: 'locked' });
        expect(mocks.postChatCompletion).not.toHaveBeenCalled();
        expect(getStoryStateText('uuid-1')).toBe(NOTE_A);
    });

    it('skips when there are no new messages', async () => {
        reply(NOTE_A);
        await updateStoryState({ uuid: 'uuid-1', messages: msgs(4), boundary: 4, settings: BASE_SETTINGS() });
        const res = await updateStoryState({ uuid: 'uuid-1', messages: msgs(4), boundary: 4, settings: BASE_SETTINGS() });
        expect(res).toMatchObject({ status: 'skipped', reason: 'no_new_messages' });
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(1);
    });

    it('discards the result when the user edited the note during the call', async () => {
        setStoryStateText('uuid-1', NOTE_A);
        mocks.postChatCompletion.mockImplementationOnce(async () => {
            setStoryStateText('uuid-1', 'SITUATION\n- hand edit');
            return { content: NOTE_B };
        });
        const res = await updateStoryState({ uuid: 'uuid-1', messages: msgs(4), settings: BASE_SETTINGS() });
        expect(res).toMatchObject({ status: 'skipped', reason: 'edited_during_update' });
        expect(getStoryStateText('uuid-1')).toBe('SITUATION\n- hand edit');
    });

    it('runs one update per chat at a time but chats do not block each other', async () => {
        let release;
        mocks.postChatCompletion.mockImplementationOnce(() => new Promise((r) => { release = () => r({ content: NOTE_A }); }));
        const first = updateStoryState({ uuid: 'uuid-1', messages: msgs(4), settings: BASE_SETTINGS() });
        // Busy same-chat callers now coalesce into one queued run (last boundary wins)
        // whose promise chains to that run, instead of being dropped as skipped/busy.
        const dup = updateStoryState({ uuid: 'uuid-1', messages: msgs(10), boundary: 10, settings: BASE_SETTINGS() });
        reply(NOTE_B); // uuid-2 (other chat runs in parallel)
        const other = await updateStoryState({ uuid: 'uuid-2', messages: msgs(4), settings: BASE_SETTINGS() });
        expect(other.status).toBe('updated');
        reply(NOTE_B); // the coalesced run for uuid-1
        release();
        expect((await first).status).toBe('updated');
        expect((await dup).status).toBe('updated');
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(3);
        // The coalesced run used the latest boundary: it read message 9, not the first snapshot's end.
        const coalescedPrompt = mocks.postChatCompletion.mock.calls[2][0].messages[0].content;
        expect(coalescedPrompt).toContain('message 9');
        expect(getStoryStateText('uuid-1')).toBe(NOTE_B);
        expect(getStoryStateText('uuid-2')).toBe(NOTE_B);
        expect(getStoryStateRecord('uuid-1').coveredIdx).toBe(10);
    });
});

describe('undo', () => {
    it('restores the version before the last update, once', async () => {
        setStoryStateText('uuid-1', NOTE_A);
        reply(NOTE_B);
        await updateStoryState({ uuid: 'uuid-1', messages: msgs(4), settings: BASE_SETTINGS() });
        expect(undoStoryState('uuid-1')).toBe(true);
        expect(getStoryStateText('uuid-1')).toBe(NOTE_A);
        expect(undoStoryState('uuid-1')).toBe(false);
    });
    it('a hand edit after an auto-update becomes the undo target of the next update', async () => {
        reply(NOTE_A);
        await updateStoryState({ uuid: 'uuid-1', messages: msgs(4), boundary: 4, settings: BASE_SETTINGS() });
        setStoryStateText('uuid-1', NOTE_B);
        reply(NOTE_A);
        await updateStoryState({ uuid: 'uuid-1', messages: msgs(8), boundary: 8, settings: BASE_SETTINGS() });
        expect(mocks.postChatCompletion.mock.calls[1][0].messages[0].content).toContain('Find the key.');
        expect(undoStoryState('uuid-1')).toBe(true);
        expect(getStoryStateText('uuid-1')).toBe(NOTE_B);
    });
});

describe('onExtractionRun (auto-update hook)', () => {
    const run = (windowsProcessed, over = {}, settings = BASE_SETTINGS()) =>
        onExtractionRun({ uuid: 'uuid-1', messages: msgs(10), boundary: 10, windowsProcessed, settings, ...over });

    it('does nothing when disabled or when no window was processed', async () => {
        expect((await run(1, {}, BASE_SETTINGS({ story_state_enabled: false }))).reason).toBe('off');
        expect((await run(0)).reason).toBe('off');
        expect(mocks.postChatCompletion).not.toHaveBeenCalled();
        expect(mocks.extensionSettings.vecttauri.story_state_by_chat).toBeUndefined();
    });

    it('does nothing when the master switch is off', async () => {
        mocks.extensionSettings.vecttauri.enabled = false;
        expect((await run(5, {}, BASE_SETTINGS({ enabled: false }))).reason).toBe('off');
        expect(mocks.postChatCompletion).not.toHaveBeenCalled();
    });

    it('counts windows across runs and updates every N', async () => {
        expect((await run(1)).reason).toBe('not_due');
        expect((await run(1)).reason).toBe('not_due');
        expect(mocks.postChatCompletion).not.toHaveBeenCalled();
        reply(NOTE_A);
        expect((await run(1)).status).toBe('updated');
        expect(getStoryStateRecord('uuid-1').pendingWindows).toBe(0);
        expect((await run(1)).reason).toBe('not_due');
    });

    it('honours story_state_update_every', async () => {
        reply(NOTE_A);
        expect((await run(1, {}, BASE_SETTINGS({ story_state_update_every: 1 }))).status).toBe('updated');
    });

    it('retries after a failed update, but not by paying again on the very next batch (backoff)', async () => {
        mocks.postChatCompletion.mockRejectedValueOnce(new mocks.LlmCallError('x', { kind: 'http' }));
        const t0 = Date.now();
        expect((await run(3)).status).toBe('failed');
        const failedRec = getStoryStateRecord('uuid-1');
        expect(failedRec.pendingWindows).toBe(3);
        expect(failedRec.attempts).toBe(1);
        expect(failedRec.nextRetryAt).toBeGreaterThan(t0);
        expect(failedRec.nextRetryAt).toBeLessThanOrEqual(Date.now() + 60_000);
        // Next batch inside the backoff window: counted, but no paid retry.
        expect((await run(1))).toMatchObject({ status: 'skipped', reason: 'backoff' });
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(1);
        expect(getStoryStateRecord('uuid-1').pendingWindows).toBe(4);
        // Once the backoff has elapsed (simulated by clearing nextRetryAt), the retry runs.
        mocks.extensionSettings.vecttauri.story_state_by_chat['uuid-1'].nextRetryAt = 0;
        reply(NOTE_A);
        expect((await run(1)).status).toBe('updated');
        const rec = getStoryStateRecord('uuid-1');
        expect(rec.pendingWindows).toBe(0);
        expect(rec.attempts).toBe(0);
        expect(rec.nextRetryAt).toBe(0);
    });

    it('grows the backoff on consecutive failures and lets a manual update bypass it', async () => {
        mocks.postChatCompletion.mockRejectedValueOnce(new mocks.LlmCallError('x', { kind: 'http' }));
        await run(3);
        mocks.extensionSettings.vecttauri.story_state_by_chat['uuid-1'].nextRetryAt = 0;
        mocks.postChatCompletion.mockRejectedValueOnce(new mocks.LlmCallError('x', { kind: 'http' }));
        const t1 = Date.now();
        expect((await run(1)).status).toBe('failed');
        const rec = getStoryStateRecord('uuid-1');
        expect(rec.attempts).toBe(2);
        expect(rec.nextRetryAt).toBeGreaterThan(t1 + 60_000);
        expect(rec.nextRetryAt).toBeLessThanOrEqual(Date.now() + 120_000);
        // A manual "Update now" bypasses the auto backoff and resets it on success.
        reply(NOTE_A);
        const manual = await updateStoryState({ uuid: 'uuid-1', messages: msgs(10), boundary: 10, settings: BASE_SETTINGS() });
        expect(manual.status).toBe('updated');
        expect(getStoryStateRecord('uuid-1').attempts).toBe(0);
    });

    // Bug SEC-02: the host reports a request deadline as AbortError; the provider turns it into a TimeoutError, and
    // Story State treats that as a failed update whose backoff is armed, not as a silent cancellation.
    it('treats a timed-out call as a failed update and arms its backoff', async () => {
        const timeout = Object.assign(new Error('The operation was aborted'), { name: 'TimeoutError' });
        mocks.postChatCompletion.mockRejectedValueOnce(timeout);
        const t0 = Date.now();
        const result = await run(3);
        expect(result).toMatchObject({ status: 'failed', reason: 'timeout' });
        expect(result.message).toContain('did not answer in time');
        const rec = getStoryStateRecord('uuid-1');
        expect(rec.attempts).toBe(1);
        expect(rec.nextRetryAt).toBeGreaterThan(t0);
        expect((await run(1))).toMatchObject({ status: 'skipped', reason: 'backoff' });
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(1);
    });

    it('keeps treating a caller abort named AbortError as a cancellation, not a timeout', async () => {
        mocks.postChatCompletion.mockRejectedValueOnce(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' }));
        expect(await run(3)).toMatchObject({ status: 'skipped', reason: 'aborted' });
        expect(getStoryStateRecord('uuid-1').attempts).toBe(0);
    });

    it('settles pending by the successful snapshot delta and coalesces busy extraction runs (last boundary wins)', async () => {
        const held = [];
        mocks.postChatCompletion.mockImplementationOnce(() => new Promise((r) => { held[0] = () => r({ content: NOTE_A }); }));
        mocks.postChatCompletion.mockImplementationOnce(() => new Promise((r) => { held[1] = () => r({ content: NOTE_B }); }));
        const runAt = (boundary, windowsProcessed) => onExtractionRun({
            uuid: 'uuid-1', messages: msgs(10), boundary, windowsProcessed, settings: BASE_SETTINGS(),
        });
        const pA = runAt(6, 3);          // due (3), LLM in flight, snapshot pending = 3
        const pB = runAt(8, 1);          // busy: queued behind A, pending pre-saved = 4
        const pC = runAt(10, 1);         // busy: replaces B in the queue, pending pre-saved = 5
        expect(getStoryStateRecord('uuid-1').pendingWindows).toBe(5);
        held[0]();
        expect((await pA).status).toBe('updated');
        await new Promise((r) => setTimeout(r, 0));
        // A settled ONLY its 3 snapshot windows: B+C's 2 remain, coveredIdx is A's end (6).
        const mid = getStoryStateRecord('uuid-1');
        expect(mid.pendingWindows).toBe(2);
        expect(mid.coveredIdx).toBe(6);
        held[1]();
        expect((await pB).status).toBe('updated'); // chained to the coalesced run
        expect((await pC).status).toBe('updated');
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(2); // B never ran separately
        const prompts = mocks.postChatCompletion.mock.calls.map(c => c[0].messages[0].content);
        expect(prompts[1]).toContain('message 9'); // C's boundary (10) won over B's (8)
        const rec = getStoryStateRecord('uuid-1');
        expect(rec.coveredIdx).toBe(10);
        expect(rec.pendingWindows).toBe(0);
        expect(rec.text).toBe(NOTE_B);
    });

    it('never auto-updates a locked note', async () => {
        setStoryStateText('uuid-1', NOTE_A);
        const res = await run(5, {}, BASE_SETTINGS({ story_state_locked: true }));
        expect(res.reason).toBe('locked');
        expect(mocks.postChatCompletion).not.toHaveBeenCalled();
        expect(getStoryStateText('uuid-1')).toBe(NOTE_A);
    });

    it('only folds settled messages (up to the boundary) into the note', async () => {
        reply(NOTE_A);
        await run(3, { messages: msgs(10), boundary: 8 });
        const prompt = mocks.postChatCompletion.mock.calls[0][0].messages[0].content;
        expect(prompt).toContain('message 7');
        expect(prompt).not.toContain('message 8');
        expect(getStoryStateRecord('uuid-1').coveredIdx).toBe(8);
    });
});

describe('runStoryStateInjection', () => {
    const lastCall = () => mocks.setExtensionPrompt.mock.calls.at(-1);

    it('injects the labelled block at the configured position/depth', () => {
        setStoryStateText('uuid-1', NOTE_A);
        const res = runStoryStateInjection(BASE_SETTINGS());
        expect(res.injected).toBe(true);
        const [tag, value, position, depth, scan, role] = lastCall();
        expect(tag).toBe(STORY_STATE_PROMPT_TAG);
        expect(value).toBe(buildStoryStateBlock(NOTE_A));
        expect([position, depth, scan, role]).toEqual([1, 4, false, 0]);
    });

    it('injects in the role chosen for the chat', () => {
        setStoryStateText('uuid-1', NOTE_A);
        runStoryStateInjection(BASE_SETTINGS({ injection_role: 2 }));
        expect(lastCall().slice(2)).toEqual([1, 4, false, 2]);
    });

    it('is independent of EventBase: needs no retrieval, just the note', () => {
        setStoryStateText('uuid-1', NOTE_A);
        runStoryStateInjection(BASE_SETTINGS());
        expect(lastCall()[1]).toContain('Current story state — treat as true');
    });

    it('cuts the note at a line end within its share of a split scene budget, wrapper included, in UTF-8 bytes', () => {
        const note = Array.from({ length: 50 }, (_, i) => `Line ${String(i).padStart(2, '0')}: Ana keeps the key.`).join('\n');
        setStoryStateText('uuid-1', note, 8000);
        const share = 600;
        const domain = vi.spyOn(mocks.log, 'domain');
        runStoryStateInjection(BASE_SETTINGS({ story_state_max_chars: 2000, _sceneBudget: { caps: { state: share } } }));
        const value = lastCall()[1];
        // The block wrapper (140 bytes) comes out of the share before the note's lines.
        const kept = truncateAtLine(note, share - 140, line => new TextEncoder().encode(line).length);
        expect(value).toBe(buildStoryStateBlock(kept));
        expect(kept.endsWith('Ana keeps the key.')).toBe(true);
        expect(new TextEncoder().encode(value).length).toBeLessThanOrEqual(share);
        expect(domain).toHaveBeenCalledWith('injection', 'trace', expect.stringMatching(/^\[StoryState\] The scene's share \(600 bytes\) trimmed \d+ line\(s\) of the note$/u));
        domain.mockRestore();
        expect(truncateAtLine('é'.repeat(30) + '\nb', 40, line => new TextEncoder().encode(line).length)).toBe('');
    });

    it('leaves the note out when its share cannot hold the block wrapper, and says so', () => {
        setStoryStateText('uuid-1', NOTE_A);
        const domain = vi.spyOn(mocks.log, 'domain');
        const result = runStoryStateInjection(BASE_SETTINGS({ _sceneBudget: { caps: { state: 10 } } }));
        expect(result.injected).toBe(false);
        expect(lastCall()[1]).toBe('');
        expect(domain).toHaveBeenCalledWith('injection', 'trace', expect.stringMatching(/wrapper leaves no room, so the note is left out/u));
        domain.mockRestore();
    });

    it('logs a note trimmed at injection time by the character cap', () => {
        const big = 'SITUATION\n' + Array.from({ length: 60 }, (_, i) => `- fact ${i}`).join('\n');
        mocks.extensionSettings.vecttauri.story_state_by_chat = { 'uuid-1': { text: big } };
        const domain = vi.spyOn(mocks.log, 'domain');
        runStoryStateInjection(BASE_SETTINGS({ story_state_max_chars: 300 }));
        expect(domain).toHaveBeenCalledWith('injection', 'trace', expect.stringMatching(/^\[StoryState\] Max characters \(300\) trimmed \d+ line\(s\) of the note$/u));
        domain.mockRestore();
    });

    it('notes its trimmed lines to the pending reply budget', () => {
        const note = Array.from({ length: 50 }, (_, i) => `Line ${String(i).padStart(2, '0')}: Ana keeps the key.`).join('\n');
        setStoryStateText('uuid-1', note, 8000);
        clearContextReport();
        const ticket = startContextReport([]);
        runStoryStateInjection(BASE_SETTINGS({ story_state_max_chars: 2000, _sceneBudget: { caps: { state: 400 } } }));
        const block = lastCall()[1];
        recordMemoryBlocks(ticket, { [STORY_STATE_PROMPT_TAG]: { value: block } }, 4096, 0, [], false, {
            _sceneBudget: { caps: { state: 400 } },
        });
        finishContextReport(1, []);
        const balance = contextReport().memoryBudget;
        expect(balance.dropped.state).toBeGreaterThan(0);
        expect(balance.caps.state).toBe(400);
        expect(balance.actualBytes.state).toBe(new TextEncoder().encode(block).length);
        expect(balance.actualBytes.state).toBeLessThanOrEqual(400);
    });

    it('clears the slot for an empty note', () => {
        expect(runStoryStateInjection(BASE_SETTINGS()).injected).toBe(false);
        expect(lastCall()[1]).toBe('');
    });

    it('clears the slot when the feature is disabled, even with a stored note', () => {
        setStoryStateText('uuid-1', NOTE_A);
        runStoryStateInjection(BASE_SETTINGS({ story_state_enabled: false }));
        expect(lastCall()[1]).toBe('');
    });

    it('clears the slot when the master switch is off', () => {
        setStoryStateText('uuid-1', NOTE_A);
        runStoryStateInjection(BASE_SETTINGS({ enabled: false }));
        expect(lastCall()[1]).toBe('');
    });

    it('injects only the current chat\'s note', () => {
        setStoryStateText('uuid-1', NOTE_A);
        setStoryStateText('uuid-2', NOTE_B);
        mocks.chatUUID.value = 'uuid-2';
        runStoryStateInjection(BASE_SETTINGS());
        expect(lastCall()[1]).toContain('Find the key.');
        expect(lastCall()[1]).not.toContain('tavern');
    });

    it('applies the character cap at injection time', () => {
        const big = 'SITUATION\n' + Array.from({ length: 200 }, (_, i) => `- fact ${i}`).join('\n');
        mocks.extensionSettings.vecttauri.story_state_by_chat = { 'uuid-1': { text: big } };
        runStoryStateInjection(BASE_SETTINGS({ story_state_max_chars: 300 }));
        expect(lastCall()[1].length).toBeLessThan(300 + 200);
    });

    it('never throws', () => {
        mocks.setExtensionPrompt.mockImplementationOnce(() => { throw new Error('host broke'); });
        expect(() => runStoryStateInjection(BASE_SETTINGS())).not.toThrow();
    });
});


describe('rebuildStoryState (whole-chat backfill)', () => {
    // 70 short messages → 3 steps (30 + 30 + 10), because a step reads at most 30 messages.
    const settings = () => BASE_SETTINGS();

    it('takeBackfillChunk walks FORWARD, so the oldest messages are never dropped', () => {
        const { text, next } = takeBackfillChunk(msgs(70), 0, 70);
        expect(next).toBe(30);
        expect(text).toContain('message 0');
        expect(text).toContain('message 29');
        expect(text).not.toContain('message 30');
    });

    it('estimateRebuildCalls matches the chunking, and skips unreadable messages', () => {
        expect(estimateRebuildCalls(msgs(70))).toBe(3);
        expect(estimateRebuildCalls(msgs(30))).toBe(1);
        expect(estimateRebuildCalls([])).toBe(0);
        expect(estimateRebuildCalls([{ mes: '' }, { mes: '   ' }])).toBe(0);
    });

    it('reads the chat from the first message and feeds the working note back each step', async () => {
        reply(NOTE_A); reply(NOTE_B); reply(NOTE_B);
        const progress = [];
        const res = await rebuildStoryState({
            uuid: 'uuid-1', messages: msgs(70), settings: settings(), onProgress: (d, t) => progress.push([d, t]),
        });
        expect(res.status).toBe('updated');
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(3);
        const prompts = mocks.postChatCompletion.mock.calls.map(c => c[0].messages[0].content);
        expect(prompts[0]).toContain('message 0');                 // the premise end of the chat IS read
        expect(prompts[0]).not.toContain('message 30');
        expect(prompts[1]).toContain(NOTE_A);                      // step 2 starts from step 1's note
        expect(prompts[1]).toContain('message 30');
        expect(prompts[2]).toContain('message 69');
        expect(progress).toEqual([[1, 3], [2, 3], [3, 3]]);
        const rec = getStoryStateRecord('uuid-1');
        expect(rec.text).toBe(NOTE_B);
        expect(rec.coveredIdx).toBe(70);
    });

    it('keeps the previous note as the undo target and starts the rebuild from an EMPTY note', async () => {
        setStoryStateText('uuid-1', NOTE_A);
        reply(NOTE_B);
        await rebuildStoryState({ uuid: 'uuid-1', messages: msgs(10), settings: settings() });
        expect(mocks.postChatCompletion.mock.calls[0][0].messages[0].content).not.toContain(NOTE_A);
        const rec = getStoryStateRecord('uuid-1');
        expect(rec.prev).toBe(NOTE_A);
        expect(undoStoryState('uuid-1')).toBe(true);
        expect(getStoryStateText('uuid-1')).toBe(NOTE_A);
    });

    it('is all-or-nothing: a failed step leaves the existing note untouched', async () => {
        setStoryStateText('uuid-1', NOTE_A);
        reply(NOTE_B);                                              // step 1 ok
        mocks.postChatCompletion.mockRejectedValueOnce(new mocks.LlmCallError('boom', { kind: 'http' }));
        const res = await rebuildStoryState({ uuid: 'uuid-1', messages: msgs(70), settings: settings() });
        expect(res.status).toBe('failed');
        expect(res.message).toMatch(/step 2\/3/);
        expect(res.message).toMatch(/not changed/);
        expect(getStoryStateText('uuid-1')).toBe(NOTE_A);
    });

    it('rejects an unusable reply mid-way without touching the note', async () => {
        setStoryStateText('uuid-1', NOTE_A);
        reply('no headers here at all');
        const res = await rebuildStoryState({ uuid: 'uuid-1', messages: msgs(10), settings: settings() });
        expect(res.status).toBe('failed');
        expect(getStoryStateText('uuid-1')).toBe(NOTE_A);
    });

    it('respects the lock and the empty chat, with no LLM call', async () => {
        const locked = await rebuildStoryState({ uuid: 'uuid-1', messages: msgs(10), settings: BASE_SETTINGS({ story_state_locked: true }) });
        expect(locked).toMatchObject({ status: 'skipped', reason: 'locked' });
        const empty = await rebuildStoryState({ uuid: 'uuid-1', messages: [], settings: settings() });
        expect(empty).toMatchObject({ status: 'skipped', reason: 'no_new_messages' });
        expect(mocks.postChatCompletion).not.toHaveBeenCalled();
    });

    it('coalesces a second rebuild behind the running one instead of dropping it as busy', async () => {
        let release;
        mocks.postChatCompletion.mockImplementationOnce(() => new Promise((r) => { release = () => r({ content: NOTE_A }); }));
        const first = rebuildStoryState({ uuid: 'uuid-1', messages: msgs(10), settings: settings() });
        const second = rebuildStoryState({ uuid: 'uuid-1', messages: msgs(10), settings: settings() });
        reply(NOTE_B); // the coalesced rebuild, once the first finishes
        await new Promise(r => setTimeout(r, 0));
        release();
        expect((await first).status).toBe('updated');
        expect((await second).status).toBe('updated');
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(2);
        expect(getStoryStateText('uuid-1')).toBe(NOTE_B);
    });

    it('later incremental updates continue from the end of the rebuilt chat', async () => {
        reply(NOTE_A);
        await rebuildStoryState({ uuid: 'uuid-1', messages: msgs(10), settings: settings() });
        reply(NOTE_B);
        await updateStoryState({ uuid: 'uuid-1', messages: msgs(14), boundary: 14, settings: settings() });
        const prompt = mocks.postChatCompletion.mock.calls[1][0].messages[0].content;
        expect(prompt).toContain('message 10');
        expect(prompt).not.toContain('message 9');
    });
});


describe('onFullIngestionRun (after a manual / backfill ingestion)', () => {
    it('builds the note from the whole chat when the chat has none', async () => {
        reply(NOTE_A);
        const res = await onFullIngestionRun({ uuid: 'uuid-1', messages: msgs(10), settings: BASE_SETTINGS() });
        expect(res.status).toBe('updated');
        expect(getStoryStateText('uuid-1')).toBe(NOTE_A);
        expect(mocks.postChatCompletion.mock.calls[0][0].messages[0].content).toContain('message 0');
    });

    it('never overwrites an existing note (hand-written or earlier)', async () => {
        setStoryStateText('uuid-1', NOTE_B);
        const res = await onFullIngestionRun({ uuid: 'uuid-1', messages: msgs(10), settings: BASE_SETTINGS() });
        expect(res).toMatchObject({ status: 'skipped', reason: 'has_note' });
        expect(mocks.postChatCompletion).not.toHaveBeenCalled();
        expect(getStoryStateText('uuid-1')).toBe(NOTE_B);
    });

    it('does nothing when the feature is off or the note is locked', async () => {
        expect((await onFullIngestionRun({ uuid: 'uuid-1', messages: msgs(10), settings: BASE_SETTINGS({ story_state_enabled: false }) })).reason).toBe('off');
        expect((await onFullIngestionRun({ uuid: 'uuid-1', messages: msgs(10), settings: BASE_SETTINGS({ story_state_locked: true }) })).reason).toBe('locked');
        expect(mocks.postChatCompletion).not.toHaveBeenCalled();
    });

    it('ignores empty messages and survives a failing LLM (returns failed, never throws)', async () => {
        mocks.postChatCompletion.mockRejectedValueOnce(new mocks.LlmCallError('boom', { kind: 'http' }));
        const res = await onFullIngestionRun({
            uuid: 'uuid-1', messages: [...msgs(4), { mes: '' }, { mes: '   ' }], settings: BASE_SETTINGS(),
        });
        expect(res.status).toBe('failed');
        expect(getStoryStateText('uuid-1')).toBe('');
    });

    it('an empty chat is a no-op, not an error', async () => {
        const res = await onFullIngestionRun({ uuid: 'uuid-1', messages: [], settings: BASE_SETTINGS() });
        expect(res.status).toBe('skipped');
        expect(mocks.postChatCompletion).not.toHaveBeenCalled();
    });
});

describe('gap handling: coveredIdx only ever covers messages actually read', () => {
    it('walks a >30-message update gap forward in chunks, so the middle is never silently skipped', async () => {
        reply(NOTE_A); reply(NOTE_B); reply(NOTE_B);
        const res = await updateStoryState({ uuid: 'uuid-1', messages: msgs(70), boundary: 70, settings: BASE_SETTINGS() });
        expect(res.status).toBe('updated');
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(3);
        const prompts = mocks.postChatCompletion.mock.calls.map(c => c[0].messages[0].content);
        expect(prompts[0]).toContain('message 0');
        expect(prompts[0]).toContain('message 15');
        expect(prompts[0]).not.toContain('message 30');
        expect(prompts[1]).toContain('message 45'); // the middle the newest-30 feed used to drop
        expect(prompts[2]).toContain('message 69');
        expect(getStoryStateRecord('uuid-1').coveredIdx).toBe(70);
    });

    it('bounds one update run: an oversized gap ends partial with a persisted draft, text and cursor untouched', async () => {
        // 300 messages = 10 chunks of 30; one run walks at most 8, then reports partial.
        for (let i = 0; i < 8; i++) reply(NOTE_A);
        const res = await updateStoryState({ uuid: 'uuid-1', messages: msgs(300), boundary: 300, settings: BASE_SETTINGS() });
        expect(res).toMatchObject({ status: 'skipped', reason: 'partial' });
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(8);
        const mid = getStoryStateRecord('uuid-1');
        expect(mid.text).toBe('');
        expect(mid.coveredIdx).toBe(null);
        expect(mid.rebuildDraft).toMatchObject({ kind: 'update', coveredIdx: 240 });
        // The next run resumes the draft instead of re-paying the walked chunks.
        reply(NOTE_B); reply(NOTE_B);
        const res2 = await updateStoryState({ uuid: 'uuid-1', messages: msgs(300), boundary: 300, settings: BASE_SETTINGS() });
        expect(res2.status).toBe('updated');
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(10);
        const resumedPrompt = mocks.postChatCompletion.mock.calls[8][0].messages[0].content;
        expect(resumedPrompt).toContain('message 240');
        expect(resumedPrompt).not.toContain('message 0');
        const rec = getStoryStateRecord('uuid-1');
        expect(rec.coveredIdx).toBe(300);
        expect(rec.rebuildDraft).toBe(null);
    });

    it('a gap past the 14000-char cap is chunked too, not truncated from the start', async () => {
        const big = (n) => Array.from({ length: n }, (_, i) => ({ name: 'A', mes: `m${i} ` + 'x'.repeat(1100) }));
        reply(NOTE_A); reply(NOTE_B);
        const res = await updateStoryState({ uuid: 'uuid-1', messages: big(20), boundary: 20, settings: BASE_SETTINGS() });
        expect(res.status).toBe('updated');
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(2);
        const prompts = mocks.postChatCompletion.mock.calls.map(c => c[0].messages[0].content);
        expect(prompts[0]).toContain('m0 ');
        expect(prompts[1]).toContain('m19 ');
        expect(getStoryStateRecord('uuid-1').coveredIdx).toBe(20);
    });
});

describe('rebuild checkpointing, between-step guards and AbortSignal', () => {
    it('persists a per-step draft and resumes a failed rebuild without re-paying successful steps', async () => {
        setStoryStateText('uuid-1', NOTE_A);
        reply(NOTE_B); // step 1 ok
        mocks.postChatCompletion.mockRejectedValueOnce(new mocks.LlmCallError('boom', { kind: 'http' }));
        const res1 = await rebuildStoryState({ uuid: 'uuid-1', messages: msgs(70), settings: BASE_SETTINGS() });
        expect(res1.status).toBe('failed');
        expect(getStoryStateText('uuid-1')).toBe(NOTE_A); // draft is never injected
        expect(getStoryStateRecord('uuid-1').rebuildDraft).toMatchObject({ kind: 'rebuild', text: NOTE_B, coveredIdx: 30 });
        // Resume: only steps 2 and 3 are paid.
        reply(NOTE_A); reply(NOTE_B);
        const res2 = await rebuildStoryState({ uuid: 'uuid-1', messages: msgs(70), settings: BASE_SETTINGS() });
        expect(res2.status).toBe('updated');
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(4);
        const resumePrompts = mocks.postChatCompletion.mock.calls.slice(2).map(c => c[0].messages[0].content);
        expect(resumePrompts[0]).toContain(NOTE_B); // step 2 starts from the draft note
        expect(resumePrompts[0]).toContain('message 30');
        expect(resumePrompts[0]).not.toContain('message 0');
        const rec = getStoryStateRecord('uuid-1');
        expect(rec.text).toBe(NOTE_B);
        expect(rec.rebuildDraft).toBe(null);
        expect(rec.coveredIdx).toBe(70);
    });

    it('detects a hand edit between rebuild steps and stops before paying for the next step', async () => {
        setStoryStateText('uuid-1', NOTE_A);
        mocks.postChatCompletion.mockImplementationOnce(async () => {
            setStoryStateText('uuid-1', 'SITUATION\n- hand edit');
            return { content: NOTE_B };
        });
        const res = await rebuildStoryState({ uuid: 'uuid-1', messages: msgs(70), settings: BASE_SETTINGS() });
        expect(res).toMatchObject({ status: 'skipped', reason: 'edited_during_update' });
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(1); // steps 2-3 never paid
        expect(getStoryStateText('uuid-1')).toBe('SITUATION\n- hand edit');
        expect(getStoryStateRecord('uuid-1').rebuildDraft).toBe(null);
    });

    it('detects a lock between rebuild steps, keeps the draft, and resumes after unlock', async () => {
        mocks.postChatCompletion.mockImplementationOnce(async () => {
            mocks.extensionSettings.vecttauri.story_state_locked = true;
            return { content: NOTE_A };
        });
        const res = await rebuildStoryState({ uuid: 'uuid-1', messages: msgs(70), settings: BASE_SETTINGS() });
        expect(res).toMatchObject({ status: 'skipped', reason: 'locked' });
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(1);
        expect(getStoryStateRecord('uuid-1').rebuildDraft).toMatchObject({ kind: 'rebuild', coveredIdx: 30 });
        mocks.extensionSettings.vecttauri.story_state_locked = false;
        reply(NOTE_B); reply(NOTE_B);
        const res2 = await rebuildStoryState({ uuid: 'uuid-1', messages: msgs(70), settings: BASE_SETTINGS() });
        expect(res2.status).toBe('updated');
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(3); // resumed at step 2
    });

    it('a pre-aborted signal cancels before any paid call', async () => {
        const controller = new AbortController();
        controller.abort();
        const res = await updateStoryState({ uuid: 'uuid-1', messages: msgs(4), settings: BASE_SETTINGS(), signal: controller.signal });
        expect(res).toMatchObject({ status: 'skipped', reason: 'aborted' });
        expect(mocks.postChatCompletion).not.toHaveBeenCalled();
        expect(mocks.queueCalls).toHaveLength(0);
    });

    it('aborting during a call cancels the update without backoff or overwriting the note', async () => {
        const controller = new AbortController();
        setStoryStateText('uuid-1', NOTE_A);
        mocks.postChatCompletion.mockImplementationOnce((arg) => new Promise((_, reject) => {
            arg.signal.addEventListener('abort', () => reject(arg.signal.reason), { once: true });
        }));
        const pending = updateStoryState({ uuid: 'uuid-1', messages: msgs(4), settings: BASE_SETTINGS(), signal: controller.signal });
        await new Promise((r) => setTimeout(r, 0));
        controller.abort();
        const res = await pending;
        expect(res).toMatchObject({ status: 'skipped', reason: 'aborted' });
        expect(getStoryStateText('uuid-1')).toBe(NOTE_A);
        expect(getStoryStateRecord('uuid-1').attempts).toBe(0);
        // The run's signal went to both the queue wait and the call itself.
        expect(mocks.queueCalls[0].options.signal).toBe(controller.signal);
        expect(mocks.postChatCompletion.mock.calls[0][0].signal).toBe(controller.signal);
    });

    it('aborting between rebuild steps keeps the draft for a later resume', async () => {
        const controller = new AbortController();
        mocks.postChatCompletion.mockImplementationOnce(async () => {
            controller.abort();
            return { content: NOTE_A };
        });
        const res = await rebuildStoryState({ uuid: 'uuid-1', messages: msgs(70), settings: BASE_SETTINGS(), signal: controller.signal });
        expect(res).toMatchObject({ status: 'skipped', reason: 'aborted' });
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(1);
        expect(getStoryStateRecord('uuid-1').rebuildDraft).toMatchObject({ kind: 'rebuild', coveredIdx: 30 });
        reply(NOTE_B); reply(NOTE_B);
        const res2 = await rebuildStoryState({ uuid: 'uuid-1', messages: msgs(70), settings: BASE_SETTINGS() });
        expect(res2.status).toBe('updated');
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(3);
    });
});

describe('record back-compatibility and the dedicated storyState call feature', () => {
    it('legacy records without attempts/nextRetryAt/draft read as 0/0/null', () => {
        mocks.extensionSettings.vecttauri.story_state_by_chat = {
            'uuid-1': { text: NOTE_A, prev: null, updatedAt: 5, coveredIdx: 4, pendingWindows: 3 },
        };
        const rec = getStoryStateRecord('uuid-1');
        expect(rec.text).toBe(NOTE_A);
        expect(rec.pendingWindows).toBe(3);
        expect(rec.attempts).toBe(0);
        expect(rec.nextRetryAt).toBe(0);
        expect(rec.rebuildDraft).toBe(null);
    });

    it('the real llm-call-report enum carries the dedicated storyState feature', () => {
        expect(REAL_LLM_CALL_FEATURES.storyState).toBe('storystate');
        expect(realIsLlmCallFeature('storystate')).toBe(true);
    });

    it('every Story State call is labelled storystate and queued on its route', async () => {
        reply(NOTE_A);
        await updateStoryState({ uuid: 'uuid-1', messages: msgs(4), settings: BASE_SETTINGS() });
        const call = mocks.postChatCompletion.mock.calls[0][0];
        expect(call.feature).toBe('storystate');
        expect(mocks.queueCalls).toHaveLength(1);
        expect(mocks.queueCalls[0].connection).toMatchObject({ provider: 'openrouter', model: 'm/model' });
    });
});

describe('Story State after cutting the end of a chat', () => {
    const uuid = 'uuid-1';
    const settings = BASE_SETTINGS();
    const update = (length, text) => {
        reply(text);
        return updateStoryState({ uuid, messages: msgs(length), settings });
    };

    it('restores a verified previous note and resumes at its own cursor without replaying the deleted future', async () => {
        await update(2, NOTE_A);
        await update(6, NOTE_B);
        mocks.live = msgs(3);
        rewindStoryState(settings);
        expect(getStoryStateRecord(uuid)).toMatchObject({ text: NOTE_A, coveredIdx: 2, prev: null, excludedText: NOTE_B });
        expect(undoStoryState(uuid)).toBe(false);
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(2);
        mocks.live = msgs(4);
        await update(4, NOTE_A);
        const prompt = mocks.postChatCompletion.mock.calls.at(-1)[0].messages[0].content;
        expect(prompt).not.toContain('Find the key');
        expect(prompt).toContain('message 2');
        expect(prompt).not.toContain('message 0');
    });

    it('excludes a locked note even without auto-sync and never restores it just because the chat grows again', async () => {
        await update(6, NOTE_B);
        mocks.live = msgs(2);
        const locked = BASE_SETTINGS({ story_state_locked: true });
        rewindStoryState(locked);
        mocks.live = msgs(8);
        expect(runStoryStateInjection(locked).injected).toBe(false);
        expect(getStoryStateRecord(uuid).excludedText).toBe(NOTE_B);
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(1);
        clearStoryState(uuid);
        expect(getStoryStateRecord(uuid).excludedText).toBeFalsy();
    });

    it('rejects a changed prefix and starts the next scheduled update without stale text', async () => {
        await update(2, NOTE_A);
        await update(6, NOTE_B);
        mocks.live = msgs(4);
        mocks.live[0].mes = 'Different branch';
        expect(runStoryStateInjection(settings).injected).toBe(false);
        reply(NOTE_A);
        await onExtractionRun({ uuid, messages: mocks.live, windowsProcessed: 3, boundary: 4, settings });
        const prompt = mocks.postChatCompletion.mock.calls.at(-1)[0].messages[0].content;
        expect(prompt).toContain('Different branch');
        expect(prompt).not.toContain('Find the key');
        expect(prompt).not.toContain('Night, the tavern');
    });

    it('keeps an unaffected earlier note and drops a draft beyond the cut', async () => {
        await update(2, NOTE_A);
        reply(NOTE_B);
        mocks.postChatCompletion.mockRejectedValueOnce(new Error('interrupted'));
        await rebuildStoryState({ uuid, messages: msgs(42), settings });
        expect(getStoryStateRecord(uuid).rebuildDraft.coveredIdx).toBe(30);
        mocks.live = msgs(8);
        rewindStoryState(settings);
        expect(getStoryStateRecord(uuid)).toMatchObject({ text: NOTE_A, coveredIdx: 2, rebuildDraft: null });
        expect(runStoryStateInjection(settings).injected).toBe(true);
    });

    it('invalidates an old positional note and only affects the chat that was cut', () => {
        const store = mocks.extensionSettings.vecttauri;
        store.story_state_by_chat = { [uuid]: { text: NOTE_B, coveredIdx: 7 }, other: { text: NOTE_A, coveredIdx: 7 } };
        mocks.live = msgs(3);
        rewindStoryState(settings);
        expect(getStoryStateText(uuid)).toBe('');
        expect(getStoryStateText('other')).toBe(NOTE_A);
    });

    it('protects a manually edited note from a swipe even if the message count stays the same', () => {
        mocks.live = msgs(3);
        setStoryStateText(uuid, NOTE_A);
        mocks.live[2].mes = 'Another decision';
        expect(runStoryStateInjection(settings).injected).toBe(false);
        expect(getStoryStateRecord(uuid).excludedText).toBe(NOTE_A);
    });

    it('keeps the note when only the markup of a message it covers changed', () => {
        mocks.live = msgs(3);
        mocks.live[1].mes = 'He waited. <img src="one.png">';
        setStoryStateText(uuid, NOTE_A);
        mocks.live[1].mes = 'He waited.  <img src="two.png" title="again">';
        expect(runStoryStateInjection(settings).injected).toBe(true);
        mocks.live[1].mes = 'He left. <img src="two.png">';
        expect(runStoryStateInjection(settings).injected).toBe(false);
    });

    // An anchor of an earlier version covers the messages' whole text (FNV-1a over speaker, NUL and text).
    it('takes over a note anchored by an earlier version, then keeps it through a markup change', () => {
        const fnv = (parts, seed = 0x811c9dc5) => [...parts.join('')].reduce((hash, c) => Math.imul(hash ^ c.charCodeAt(0), 0x01000193), seed);
        mocks.live = msgs(3);
        mocks.live[1].mes = 'He waited. <img src="one.png">';
        const wholeText = mocks.live.reduce((hash, message) => Math.imul(hash ^ fnv([message.name || (message.is_user ? 'User' : 'Assistant'), '\0', message.mes]), 0x01000193) >>> 0, 0x811c9dc5);
        mocks.extensionSettings.vecttauri.story_state_by_chat = { [uuid]: { text: NOTE_A, coveredIdx: 2, anchor: { end: 3, fingerprint: wholeText } } };
        expect(runStoryStateInjection(settings).injected).toBe(true);
        mocks.live[1].mes = 'He waited. <img src="two.png">';
        expect(runStoryStateInjection(settings).injected).toBe(true);
    });

    it('keeps the note through a rename of the character in the messages it covers', async () => {
        const { setFormerNames } = await import('../src/shared/former-names.js');
        mocks.live = msgs(3).map(message => (message.is_user ? message : { ...message, name: 'Bot' }));
        setStoryStateText(uuid, NOTE_A);
        mocks.live = mocks.live.map(message => (message.is_user ? message : { ...message, name: 'Botty' }));
        setFormerNames({ Botty: ['Bot'] });
        expect(runStoryStateInjection(settings).injected).toBe(true);
        mocks.live[1] = { ...mocks.live[1], mes: 'Another decision' };
        expect(runStoryStateInjection(settings).injected).toBe(false);
        setFormerNames({});
    });

    it('keeps the note when a group chat renames only some of its characters, each at its own depth', async () => {
        const { setFormerNames } = await import('../src/shared/former-names.js');
        const { historyOf, matches } = await import('../src/features/vecttauri/story-state-history.js');
        const cast = () => [
            { mes: 'A1 opens the door.', name: 'A1', is_user: false },
            { mes: 'Who goes there?', name: 'Wren', is_user: true },
            { mes: 'B0 answers from the dark.', name: 'B0', is_user: false },
        ];
        setFormerNames({ A1: ['A0'] });
        mocks.live = cast();
        setStoryStateText(uuid, NOTE_A);
        const anchor = getStoryStateRecord(uuid).anchor;
        const legacy = { end: anchor.end, fingerprint: anchor.fingerprint, version: anchor.version };
        expect(anchor.speakers).toEqual(['A1', 'B0']);

        setFormerNames({ A1: ['A0'], B2: ['B1', 'B0'] });
        mocks.live = cast().map(message => (message.name === 'B0' ? { ...message, name: 'B2' } : message));
        expect(matches(anchor, mocks.live)).toBe(true);
        expect(matches(legacy, mocks.live)).toBe(true);
        expect(historyOf(mocks.live)(3).speakers).toEqual(['A1', 'B2']);
        expect(runStoryStateInjection(settings).injected).toBe(true);

        mocks.live[2] = { ...mocks.live[2], mes: 'B2 says something else.' };
        expect(runStoryStateInjection(settings).injected).toBe(false);
        setFormerNames({});
    });

    it('discards the running and queued walks and rejects late ingestion of the deleted text', async () => {
        let finish;
        mocks.postChatCompletion.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        const first = rebuildStoryState({ uuid, messages: msgs(5), settings });
        const queued = updateStoryState({ uuid, messages: msgs(6), settings });
        mocks.live = msgs(2);
        rewindStoryState(settings);
        expect(mocks.postChatCompletion.mock.calls[0][0].signal.aborted).toBe(true);
        finish({ content: NOTE_B });
        expect((await first).status).toBe('skipped');
        expect((await queued).status).toBe('skipped');
        await onExtractionRun({ uuid, messages: msgs(6), windowsProcessed: 4, boundary: 6, settings });
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(1);
        expect(getStoryStateRecord(uuid)).toMatchObject({ text: '', pendingWindows: 0, rebuildDraft: null });
    });

    it.each([6, 8])('preserves a live note when a snapshot of %i turns has an outdated tail', async length => {
        mocks.live = msgs(8);
        setStoryStateText(uuid, NOTE_A);
        const messages = msgs(length);
        if (length === 8) messages[6].mes = 'old tail';
        await onExtractionRun({ uuid, messages, windowsProcessed: 1, boundary: 4, settings });
        expect(getStoryStateText(uuid)).toBe(NOTE_A);
        expect(getStoryStateRecord(uuid).excludedText).toBeFalsy();
    });

    it('checks a queued update again before spending on an obsolete branch', async () => {
        mocks.live = msgs(6);
        let finish;
        mocks.postChatCompletion.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        const first = rebuildStoryState({ uuid, messages: msgs(3), settings });
        const queued = updateStoryState({ uuid, messages: msgs(6), settings });
        mocks.live[5].mes = 'different ending';
        finish({ content: NOTE_A });
        await first;
        expect((await queued).reason).toBe('rewound');
        expect(mocks.postChatCompletion).toHaveBeenCalledTimes(1);
    });
});

describe('currentStoryStateText', () => {
    const chat = n => Array.from({ length: n }, (_, i) => ({ name: 'Tav', mes: `message ${i}` }));

    it('answers the note while the messages it was written from are there', () => {
        mocks.live = chat(4);
        setStoryStateText('uuid-1', 'At the gate.');
        expect(currentStoryStateText('uuid-1', chat(6))).toBe('At the gate.');
    });

    it('answers nothing for a note from before a rewind, and writes nothing', () => {
        mocks.live = chat(4);
        setStoryStateText('uuid-1', 'At the gate.');
        mocks.saveSettingsDebounced.mockClear();
        expect(currentStoryStateText('uuid-1', chat(2))).toBe('');
        expect(mocks.saveSettingsDebounced).not.toHaveBeenCalled();
        expect(getStoryStateText('uuid-1')).toBe('At the gate.');
    });
});
