/**
 * A window whose extraction fails is sent again: it stays on record until it succeeds, and a manual run reads it even
 * when no record holds it.
 *
 * Drives the real runEventBaseIngestion with the real fingerprint cache, tip and
 * start-marker; only ST, the LLM extractor and the vector insert are stubbed.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const state = vi.hoisted(() => ({
    extensionSettings: { vecttauri: {} },
    points: [],
    sends: [],
    failureFor: () => null,
    showProgress: vi.fn(),
}));

vi.mock('../../../../../script.js', () => ({
    setExtensionPrompt: vi.fn(), extension_prompts: {}, getCurrentChatId: () => 'resend-chat', substituteParams: (s) => s,
    saveSettingsDebounced: vi.fn(), getRequestHeaders: () => ({}),
}));
vi.mock('../../../../extensions.js', () => ({ extension_settings: state.extensionSettings, getContext: () => ({ chat: [] }) }));
vi.mock('../src/shared/collection-ids.js', () => ({
    getChatUUID: () => 'resend-uuid', parseRegistryKey: (k) => ({ collectionId: k }),
    COLLECTION_PREFIXES: { VECTFOX_ARCHIVE_EVENT: 'vf_archiveevent_', VECTFOX_EVENTBASE: 'vf_eventbase_' },
    buildRegistryKey: (id) => `qdrant:${id}`, buildEventBaseCollectionId: () => 'vf_eventbase_resend', getRegistryBackend: () => 'qdrant',
}));
vi.mock('../src/features/collections/collection-loader.js', () => ({ getCollectionRegistry: () => [], registerCollection: vi.fn(), getCollectionListing: vi.fn() }));
vi.mock('../src/features/vector-backend/vector-api.js', () => ({
    queryCollection: vi.fn(), insertVectorItems: vi.fn(), deleteVectorItems: vi.fn(),
    getSavedHashes: async () => state.points.map((_, i) => i),
}));
vi.mock('../src/shared/constants.js', () => ({ EVENTBASE_PROMPT_TAG: '3_vectfox_eventbase' }));
vi.mock('../src/features/eventbase/eventbase-schema.js', () => ({
    EventBaseFatalError: class extends Error { constructor(message, code = 'fatal') { super(message); this.code = code; } },
    EventBaseExtractionError: class extends Error {}, buildEmbedText: (e) => e.summary,
}));
vi.mock('../src/features/eventbase/eventbase-extractor.js', () => ({
    extractionCallQueue: () => ({ run: call => call() }),
    extractEvents: vi.fn(async ({ messages, windowStart, windowEnd }) => {
        state.sends.push(windowStart);
        const sendNumber = state.sends.filter(start => start === windowStart).length;
        const failure = state.failureFor(windowStart, sendNumber);
        if (failure) throw failure;
        return [{ event_id: `event-${windowStart}`, importance: 5, summary: messages.map(m => m.mes).join(' | '), source_window_start: windowStart, source_window_end: windowEnd }];
    }),
}));
// The chat's collections: the run's collection is put in use in the chat (eventbase-collection-in-use.test.js holds the rule).
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', async () => {
    const { setCollectionMeta } = await import('../src/features/collections/collection-metadata.js');
    return {
        collectionInUse: () => ({ collection: null, reason: 'no-collection', collections: [], lockedElsewhere: [] }),
        noCollectionInUseText: () => null, resolveEventBaseRunTarget: () => null,
        sharedCollectionsLockedHere: () => ({ otherChats: [], archives: [] }),
        // In use in the chat: scoped to chats, as the real one leaves it.
        useChatCollection: vi.fn(registryKey => setCollectionMeta(registryKey, { scope: 'chat' })),
    };
});
vi.mock('../src/features/eventbase/eventbase-store.js', async (importOriginal) => ({
    ...(await importOriginal()),
    insertEvents: vi.fn(async (events) => { state.points.push(...events); }),
}));
vi.mock('../src/features/vector-backend/backend-registry.js', () => ({
    getBackend: async () => ({ listChunks: async () => ({ items: state.points.map(p => ({ metadata: { source_window_end: p.source_window_end } })) }) }),
}));
vi.mock('../src/features/eventbase/eventbase-retrieval.js', () => ({ retrieveEvents: vi.fn() }));
vi.mock('../src/features/eventbase/agentic-retrieval.js', () => ({ retrieveEventsForTurn: vi.fn() }));
vi.mock('../src/features/eventbase/eventbase-injection.js', () => ({ formatEventsForInjectionDetailed: vi.fn() }));
// The real records, where each collection keeps its pointer; locks and pauses are left out.
vi.mock('../src/features/collections/collection-metadata.js', async (importOriginal) => ({
    ...(await importOriginal()),
    isCollectionEnabled: () => true, isCollectionActiveHere: () => true,
    setCollectionLock: vi.fn(), getChatLockedCollections: () => [],
}));
// The progress panel: its opening is counted, the rest does nothing.
vi.mock('../src/shared/progress-tracker.js', () => ({ progressTracker: new Proxy({}, { get: (_, name) => (name === 'show' ? state.showProgress : () => {}) }) }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), enabled: () => false } }));

// SillyTavern modules the feature barrels reach; nothing this test runs uses them. SECRET_KEYS is
// read when embedding/providers.js loads.
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../../../../textgen-settings.js', () => ({}));
vi.mock('../../../../utils.js', () => ({}));

const { runEventBaseIngestion, isChatFullyVectorized } = await import('../src/features/eventbase/eventbase-workflow.js');
const { getUnfinishedWindowFingerprints, clearExtractionCaches, writeEventBaseProgress, readEventBaseProgress } = await import('../src/features/eventbase/eventbase-store.js');
const { matchRecoveryWindows } = await import('../src/features/eventbase/recovery-windows.js');
const { sourceMessageHashes } = await import('../src/features/eventbase/eventbase-message-hash.js');
const { EventBaseFatalError, EventBaseExtractionError } = await import('../src/features/eventbase/eventbase-schema.js');
const { insertAttemptBudgetOf } = await import('../src/shared/insert-attempt-budget.js');

const SETTINGS = { eventbase_window_size: 2, eventbase_window_overlap: 0, eventbase_min_importance_store: 1, eventbase_autosync_window_turns: 1 };
const WINDOW_SIZE = 2;

/** A chat that opens with the character's greeting: windows of 2 are its greeting, then messages 1 and 2, 3 and 4... */
const buildChat = (count) => Array.from({ length: count }, (_, i) => ({
    name: i % 2 === 0 ? 'Bot' : 'User', is_user: i % 2 === 1, mes: `message ${i}`,
}));

const extractionError = () => new EventBaseExtractionError('EventBase: model reply could not be used');
const rejection = () => Object.assign(
    new EventBaseExtractionError('EventBase: profile "Harbor" rejected the request — Bad Request'),
    { rejectionCauses: 'Common causes: a parameter.' },
);

let chatNumber = 0;
const newChatUUID = () => `resend-uuid-${++chatNumber}`;
/** Each chat reads into a collection of its own, so no test sees another's pointer. */
const collectionIdOf = chatUUID => `vf_eventbase_resend_${chatUUID}`;
const collectionKeyOf = chatUUID => `qdrant:${collectionIdOf(chatUUID)}`;

const manualRun = (messages, chatUUID, options = {}) => runEventBaseIngestion({
    messages, chatUUID, settings: SETTINGS, isAutoSync: false, parallelWindows: 8,
    collectionIdOverride: collectionIdOf(chatUUID), ...options,
});

const autoSyncRun = (messages, chatUUID) => runEventBaseIngestion({
    messages, chatUUID, settings: SETTINGS, isAutoSync: true, parallelWindows: 8,
    collectionIdOverride: collectionIdOf(chatUUID), windowSizeOverride: WINDOW_SIZE, windowOverlapOverride: 0,
});

const sendsOf = (windowStart) => state.sends.filter(start => start === windowStart).length;
const unfinishedCount = (chatUUID) => getUnfinishedWindowFingerprints(collectionKeyOf(chatUUID), WINDOW_SIZE).size;

describe('window re-send', () => {
    /** Delays the run asked for, in order. Each wait ends at once so the tests stay fast. */
    let requestedDelays;

    beforeEach(() => {
        globalThis.toastr = { info: vi.fn(), error: vi.fn(), success: vi.fn(), warning: vi.fn() };
        state.points.length = 0;
        state.sends.length = 0;
        state.failureFor = () => null;
        state.showProgress.mockClear();
        state.extensionSettings.vecttauri = {};
        requestedDelays = [];
        vi.spyOn(globalThis, 'setTimeout').mockImplementation((callback, delay) => {
            requestedDelays.push(delay);
            callback();
            return 0;
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('checks earlier windows even when the last one and the tip are current', async () => {
        const id = newChatUUID();
        const messages = buildChat(4);
        await manualRun(messages, id);
        const complete = () => isChatFullyVectorized(messages, SETTINGS, collectionKeyOf(id), 2, 0);
        expect(complete()).toBe(true);
        messages[0].mes = 'A changed beginning';
        expect(complete()).toBe(false);
        state.sends.length = 0;
        await manualRun(messages, id);
        expect(state.sends).toEqual([0]);
        expect(complete()).toBe(true);
    });

    it('extracts repeated turns once per occurrence and does not reread them', async () => {
        const id = newChatUUID();
        const messages = buildChat(2);
        await manualRun(messages, id);
        messages.push(...buildChat(2));
        expect(isChatFullyVectorized(messages, SETTINGS, collectionKeyOf(id), 2, 0)).toBe(false);
        await manualRun(messages, id);
        await manualRun(messages, id);
        expect(state.sends).toEqual([0, 1]);
        expect(isChatFullyVectorized(messages, SETTINGS, collectionKeyOf(id), 2, 0)).toBe(true);
    });

    it('requires ordered evidence for targeted recovery and leaves legacy records for manual sync', async () => {
        const { matchRecoveryWindows } = await import('../src/features/eventbase/recovery-windows.js');
        const { markWindowUnfinished, readEventBaseProgress } = await import('../src/features/eventbase/eventbase-store.js');
        const key = collectionKeyOf(newChatUUID());
        const { setCollectionMeta } = await import('../src/features/collections/collection-metadata.js');
        setCollectionMeta(key, { scope: 'chat' });
        markWindowUnfinished([2, 1], key);
        const failed = readEventBaseProgress(key).unfinishedWindows;
        const match = (order, pending = failed) => matchRecoveryWindows(order.map(n => [String(n)]), pending, () => false);
        expect(match([2, 1])).toHaveLength(1);
        expect(match([1, 2])).toEqual([]);
        expect(match([1, 2], ['1,2'])).toEqual([]);
    });

    it('retries a failed overlapping transition even when both neighbours succeeded', async () => {
        const id = newChatUUID();
        const messages = buildChat(8);
        const options = { windowSizeOverride: 4, windowOverlapOverride: 2 };
        state.failureFor = start => start === 3 ? extractionError() : null;
        await manualRun(messages, id, options);
        expect(getUnfinishedWindowFingerprints(collectionKeyOf(id), 4).size).toBe(1);
        expect(isChatFullyVectorized(messages, SETTINGS, collectionKeyOf(id), 2, 0)).toBe(false);
        const { matchRecoveryWindows } = await import('../src/features/eventbase/recovery-windows.js');
        const { sourceMessageHashes } = await import('../src/features/eventbase/eventbase-message-hash.js');
        const { readEventBaseProgress, isWindowAlreadyExtracted } = await import('../src/features/eventbase/eventbase-store.js');
        const key = collectionKeyOf(id);
        const matches = matchRecoveryWindows(messages.map(sourceMessageHashes), readEventBaseProgress(key).unfinishedWindows,
            slice => isWindowAlreadyExtracted(slice, key));
        expect(matches).toMatchObject([{ start: 3, end: 6 }]);
        state.failureFor = () => null;
        state.sends.length = 0;
        await manualRun(messages, id, options);
        expect(state.sends).toEqual([3]);
        expect(getUnfinishedWindowFingerprints(collectionKeyOf(id), 4).size).toBe(0);
        await manualRun(messages, id, options);
        expect(state.sends).toEqual([3]);
    });

    it('shares the split budget across parallel windows, without whole-window retries after a split or exhausted budget', async () => {
        const { extractEvents } = await import('../src/features/eventbase/eventbase-extractor.js');
        const attempts = [];
        const timedOut = async ({ reserveSplit, queuePart }) => {
            attempts.push(reserveSplit());
            return queuePart(() => { throw Object.assign(new Error('deadline reached'), { name: 'TimeoutError' }); });
        };
        const greeting = ({ messages, windowStart, windowEnd }) => [{
            event_id: `event-${windowStart}`, importance: 5, summary: messages.map(m => m.mes).join(' | '), source_window_start: windowStart, source_window_end: windowEnd,
        }];
        // The greeting is one message: it takes no split. The two turn windows do, sharing the run's 1 split.
        extractEvents.mockImplementationOnce(greeting).mockImplementationOnce(timedOut).mockImplementationOnce(timedOut);
        const chatUUID = newChatUUID();
        const result = await manualRun(buildChat(6), chatUUID, { settings: { ...SETTINGS, eventbase_timeout_split_limit: 1 } });
        expect(attempts).toEqual([true, false]);
        expect(result.windowsTimedOut).toBe(2);
        expect(unfinishedCount(chatUUID)).toBe(2);
        expect(state.sends).toEqual([]);
    });

    describe('diagnostics recovery', () => {
        async function recoveryCase() {
            const { markWindowUnfinished, readEventBaseProgress } = await import('../src/features/eventbase/eventbase-store.js');
            const { sourceMessageHashes, hashSourceMessage } = await import('../src/features/eventbase/eventbase-message-hash.js');
            const { matchRecoveryWindows } = await import('../src/features/eventbase/recovery-windows.js');
            const chatUUID = newChatUUID();
            const registryKey = collectionKeyOf(chatUUID);
            const messages = buildChat(12);
            const { setCollectionMeta } = await import('../src/features/collections/collection-metadata.js');
            setCollectionMeta(registryKey, { scope: 'chat' });
            for (const [start, end] of [[1, 3], [5, 9], [10, 12]]) {
                markWindowUnfinished(messages.slice(start, end).map(hashSourceMessage), registryKey);
            }
            messages[11].mes = 'This reply was edited.';
            const pending = readEventBaseProgress(registryKey).unfinishedWindows;
            const windows = matchRecoveryWindows(messages.map(sourceMessageHashes), pending, () => false);
            const recovery = { chatUUID, chatId: 'resend-chat', registryKey, windows };
            return { messages, run: () => manualRun(messages, chatUUID, { recovery, skipTipFallback: true }), registryKey };
        }

        it('recovers only failed windows even across grid changes, preserving unresolved fingerprints', async () => {
            const { run, registryKey } = await recoveryCase();
            const result = await run();
            expect(state.sends).toEqual([1, 5]);
            expect(result.windowsProcessed).toBe(2);
            expect(state.points.map(event => event.source_window_end)).toEqual([2, 8]);
            expect(getUnfinishedWindowFingerprints(registryKey, 2).size).toBe(1);
            expect(getUnfinishedWindowFingerprints(registryKey, 4).size).toBe(0);
        });

        it('refuses a stale confirmation when a message changed after the scan', async () => {
            const { run, messages } = await recoveryCase();
            messages[5].mes = 'A new choice.';
            await expect(run()).rejects.toThrow('Failed windows changed');
            expect(state.sends).toEqual([]);
        });

        it('leaves repeated windows ambiguous and excludes messages covered by other runs', async () => {
            const { matchRecoveryWindows } = await import('../src/features/eventbase/recovery-windows.js');
            const hashes = ['1', '2', '1', '2', '3', '4'].map(hash => [hash]);
            expect(matchRecoveryWindows(hashes, ['v2:1,2', 'v2:3,4'], slice => slice[0][0] === '3')).toEqual([]);
        });

        it('recovers a failed greeting window, whose fingerprint has one message', () => {
            const hashes = ['11', '22', '33', '44'].map(hash => [hash]);
            expect(matchRecoveryWindows(hashes, ['v2:11'], () => false)).toEqual([{ start: 0, end: 0, fingerprint: 'v2:11' }]);
            expect(matchRecoveryWindows(hashes, ['ov:11'], () => false)).toEqual([{ start: 0, end: 0, fingerprint: 'ov:11' }]);
            expect(matchRecoveryWindows([['11'], ['22'], ['11']], ['v2:11'], () => false)).toEqual([]);
            expect(matchRecoveryWindows(hashes, ['v2:11'], () => true)).toEqual([]);
        });

        it('retries a failed greeting window through diagnostics recovery', async () => {
            const chatUUID = newChatUUID();
            const chat = buildChat(7);
            state.failureFor = (start) => (start === 0 ? extractionError() : null);
            await manualRun(chat, chatUUID);
            const registryKey = collectionKeyOf(chatUUID);
            const pending = readEventBaseProgress(registryKey).unfinishedWindows;
            expect(pending).toHaveLength(1);
            const windows = matchRecoveryWindows(chat.map(sourceMessageHashes), pending, () => false);
            expect(windows).toMatchObject([{ start: 0, end: 0 }]);
            state.failureFor = () => null;
            state.sends.length = 0;
            const result = await manualRun(chat, chatUUID, {
                recovery: { chatUUID, chatId: 'resend-chat', registryKey, windows }, skipTipFallback: true,
            });
            expect(state.sends).toEqual([0]);
            expect(result.windowsProcessed).toBe(1);
            expect(unfinishedCount(chatUUID)).toBe(0);
        });
    });

    describe('in the same run', () => {
        it('sends a failed window again and stores its events', async () => {
            const chatUUID = newChatUUID();
            state.failureFor = (start, sendNumber) => (start === 1 && sendNumber === 1 ? extractionError() : null);

            const result = await manualRun(buildChat(7), chatUUID);

            expect(sendsOf(1)).toBe(2);
            expect(result.windowsFailed).toBe(0);
            expect(result.eventsExtracted).toBe(4);
            expect(state.points.map(p => p.source_window_start).sort()).toEqual([0, 1, 3, 5]);
            expect(unfinishedCount(chatUUID)).toBe(0);
        });

        // Red means a run stopped, and a toast asks the player to act. A window that gets
        // through on a later send does neither, so it stays in the console.
        it('raises no toast for a window that gets through on a later send', async () => {
            state.failureFor = (start, sendNumber) => (start === 1 && sendNumber === 1 ? extractionError() : null);

            await manualRun(buildChat(7), newChatUUID());

            expect(globalThis.toastr.error).not.toHaveBeenCalled();
            expect(globalThis.toastr.warning).not.toHaveBeenCalled();
        });

        it('raises no toast for a window that times out and then gets through', async () => {
            const timeout = Object.assign(new Error('signal timed out'), { name: 'TimeoutError' });
            state.failureFor = (start, sendNumber) => (start === 1 && sendNumber === 1 ? timeout : null);

            await manualRun(buildChat(7), newChatUUID());

            expect(globalThis.toastr.error).not.toHaveBeenCalled();
            expect(globalThis.toastr.warning).not.toHaveBeenCalled();
        });

        // A collection holding another vector size refuses every attempt, and the pause needs the code to reach it.
        it('stops at once, with no retry, on an insert refused for its configuration', async () => {
            const { insertEvents } = await import('../src/features/eventbase/eventbase-store.js');
            const sizeError = Object.assign(new Error('Embedding: this collection holds vectors of size 1024, but the current embedding model makes size 768, so nothing was stored.'), { code: 'invalid_model_config' });
            insertEvents.mockRejectedValueOnce(sizeError);
            const callsBefore = insertEvents.mock.calls.length;

            await expect(manualRun(buildChat(7), newChatUUID())).rejects.toMatchObject({ code: 'invalid_model_config', message: sizeError.message });

            expect(insertEvents.mock.calls.length - callsBefore).toBe(1);
        });

        // The same 401 wrapped in a 502 that the vector API used to retry 16 times and this retry 3 times more.
        it('stops at once, with no retry, on an insert refused for its key', async () => {
            const { insertEvents } = await import('../src/features/eventbase/eventbase-store.js');
            const authError = new Error('[Qdrant] Failed to insert 4 vectors into c: 502 Bad Gateway - {"error":"OpenRouter: 401 Unauthorized (the server refused the API key)"}');
            insertEvents.mockRejectedValueOnce(authError);
            const callsBefore = insertEvents.mock.calls.length;

            await expect(manualRun(buildChat(8), newChatUUID())).rejects.toMatchObject({ code: 'invalid_api_key', message: authError.message });

            expect(insertEvents.mock.calls.length - callsBefore).toBe(1);
        });

        // The batch's small attempt budget is shared with the vector API: once spent (hedges included), no round starts.
        it('stops when the shared attempt budget is spent, reporting the last real failure', async () => {
            const { insertEvents } = await import('../src/features/eventbase/eventbase-store.js');
            insertEvents.mockImplementationOnce(async (_events, passedSettings) => {
                const budgets = insertAttemptBudgetOf(passedSettings);
                expect(budgets?.limit).toBe(6);
                const budget = budgets.budgetFor(1);
                while (budget.take()) { /* six real requests, as the API and its hedges would have sent */ }
                throw new Error('[Qdrant] Failed to insert 4 vectors into c: 503 Service Unavailable - {"error":"upstream busy"}');
            });
            const callsBefore = insertEvents.mock.calls.length;

            const failure = await manualRun(buildChat(8), newChatUUID()).then(() => null, (error) => error);

            expect(failure).toMatchObject({ code: 'insert_failed_max_retries' });
            expect(failure.message).toContain('an insert batch\'s 6-request budget spent');
            expect(failure.message).toContain('503 Service Unavailable');
            expect(insertEvents.mock.calls.length - callsBefore).toBe(1);
        });

        // The budget is per run and per batch: the next run after a failure gets its full allowance again.
        it('starts a later run with a fresh attempt budget after a failed one spent it', async () => {
            const { insertEvents } = await import('../src/features/eventbase/eventbase-store.js');
            insertEvents.mockImplementationOnce(async (_events, passedSettings) => {
                const budget = insertAttemptBudgetOf(passedSettings).budgetFor(1);
                while (budget.take()) { /* six real requests */ }
                throw new Error('[Qdrant] Failed to insert 4 vectors into c: 503 Service Unavailable - {"error":"upstream busy"}');
            });
            const id = newChatUUID();

            await expect(manualRun(buildChat(8), id)).rejects.toMatchObject({ code: 'insert_failed_max_retries' });

            insertEvents.mockClear();
            await expect(manualRun(buildChat(8), id)).resolves.toBeDefined();
            expect(insertEvents).toHaveBeenCalledTimes(1);
        });

        it('raises no toast for an insert that gets through on a retry', async () => {
            const { insertEvents } = await import('../src/features/eventbase/eventbase-store.js');
            insertEvents.mockRejectedValueOnce(new Error('Unexpected end of JSON input'));

            const result = await manualRun(buildChat(7), newChatUUID());

            expect(result.eventsExtracted).toBe(4);
            expect(globalThis.toastr.warning).not.toHaveBeenCalled();
            expect(globalThis.toastr.success).not.toHaveBeenCalled();
        });

        it('hands the reason to whoever reports the run', async () => {
            state.failureFor = (start) => (start === 1 ? extractionError() : null);

            const result = await manualRun(buildChat(7), newChatUUID());

            expect(result.windowsFailed).toBe(1);
            expect(result.firstFailureDetail).toContain('could not be used');
            expect(globalThis.toastr.error).not.toHaveBeenCalled();
        });

        it('hands a rejection\'s causes to whoever reports the run when the window keeps failing', async () => {
            state.failureFor = (start) => (start === 1 ? rejection() : null);

            const result = await manualRun(buildChat(7), newChatUUID());

            expect(result.windowsFailed).toBe(1);
            expect(result.rejectionCauses).toBe('Common causes: a parameter.');
        });

        // A provider rejected one window once and took it on the next send: nothing is left to report.
        it('forgets a rejection the window got past on a later send', async () => {
            state.failureFor = (start, sendNumber) => (start === 1 && sendNumber === 1 ? rejection() : null);

            const result = await manualRun(buildChat(7), newChatUUID());

            expect(result.windowsFailed).toBe(0);
            expect(result.rejectionCauses).toBeNull();
            expect(globalThis.toastr.warning).not.toHaveBeenCalled();
        });

        it('sends a timed-out window again', async () => {
            const chatUUID = newChatUUID();
            const timeout = Object.assign(new Error('signal timed out'), { name: 'TimeoutError' });
            state.failureFor = (start, sendNumber) => (start === 3 && sendNumber === 1 ? timeout : null);

            const result = await manualRun(buildChat(7), chatUUID);

            expect(sendsOf(3)).toBe(2);
            expect(result.windowsTimedOut).toBe(0);
            expect(result.eventsExtracted).toBe(4);
        });

        it('sends only the window that failed', async () => {
            state.failureFor = (start, sendNumber) => (start === 1 && sendNumber === 1 ? extractionError() : null);

            await manualRun(buildChat(7), newChatUUID());

            expect(state.sends.slice().sort()).toEqual([0, 1, 1, 3, 5]);
        });

        it('gives up after the last pass, waiting longer before each one, and reports the window', async () => {
            const chatUUID = newChatUUID();
            state.failureFor = (start) => (start === 1 ? extractionError() : null);

            const result = await manualRun(buildChat(7), chatUUID);

            expect(sendsOf(1)).toBe(3);
            expect(requestedDelays).toEqual([5000, 10000]);
            expect(result.windowsFailed).toBe(1);
            expect(result.eventsExtracted).toBe(3);
            expect(unfinishedCount(chatUUID)).toBe(1);
        });

        describe('while the circuit breaker holds the calls back', () => {
            const refusal = () => Object.assign(new EventBaseExtractionError('EventBase: the circuit breaker is open'), { refusedForMs: 60000 });
            const hasWaitedOut = () => requestedDelays.some(delay => delay > 59000);

            it('waits until the breaker lets calls through, then reads every window it had refused', async () => {
                let failures = 0;
                state.failureFor = (start) => {
                    if (start < 6 || hasWaitedOut()) return null;
                    failures += 1;
                    return failures <= 5 ? extractionError() : refusal();
                };
                const result = await manualRun(buildChat(40), newChatUUID(), { parallelWindows: 3 });
                expect(result).toMatchObject({ windowsProcessed: 20, windowsFailed: 0 });
                expect(requestedDelays).toHaveLength(1);
            });

            it('does not take refused windows for failed ones when nothing got through', async () => {
                state.failureFor = () => (hasWaitedOut() ? null : refusal());
                expect(await manualRun(buildChat(40), newChatUUID())).toMatchObject({ windowsProcessed: 20, windowsFailed: 0 });
            });

            it('sends once more what was refused beside the trial call, after the last counted pass', async () => {
                // 6 windows read, 6 failed, then refused; past the wait, one call is let through and its neighbours refused.
                const sends = new Map();
                let trials = 0;
                state.failureFor = (start) => {
                    if (start < 12) return null;
                    sends.set(start, (sends.get(start) ?? 0) + 1);
                    if (sends.get(start) === 1) return extractionError();
                    if (!hasWaitedOut()) return refusal();
                    trials += 1;
                    return trials === 2 || trials === 3 ? Object.assign(refusal(), { refusedForMs: 0 }) : null;
                };
                expect(await manualRun(buildChat(24), newChatUUID(), { parallelWindows: 3 })).toMatchObject({ windowsProcessed: 12, windowsFailed: 0 });
            });

            it('gives up after two waits that got nothing through', async () => {
                state.failureFor = () => refusal();
                expect(await manualRun(buildChat(40), newChatUUID())).toMatchObject({ windowsProcessed: 0, windowsFailed: 20 });
                expect(requestedDelays).toHaveLength(2);
            });
        });

        it('does not repeat a run where nothing came back and more than 8 windows failed', async () => {
            state.failureFor = () => extractionError();

            const result = await manualRun(buildChat(19), newChatUUID());

            expect(state.sends.length).toBe(10);
            expect(requestedDelays).toEqual([]);
            expect(result.windowsFailed).toBe(10);
        });

        it('still re-sends a short run where nothing came back', async () => {
            const chatUUID = newChatUUID();
            state.failureFor = (start, sendNumber) => (sendNumber === 1 ? extractionError() : null);

            const result = await manualRun(buildChat(7), chatUUID);

            expect(state.sends.length).toBe(8);
            expect(result.windowsFailed).toBe(0);
            expect(result.eventsExtracted).toBe(4);
        });

        it('stops waiting when the user presses Stop, and keeps the window on record', async () => {
            const chatUUID = newChatUUID();
            const controller = new AbortController();
            state.failureFor = (start) => (start === 1 ? extractionError() : null);
            vi.mocked(globalThis.setTimeout).mockImplementation(() => {
                controller.abort();
                return 0;
            });

            await manualRun(buildChat(7), chatUUID, { abortSignal: controller.signal });

            expect(sendsOf(1)).toBe(1);
            expect(unfinishedCount(chatUUID)).toBe(1);
        });
    });

    describe('on a later run', () => {
        it('sends a window left unfinished even though the last window is done', async () => {
            const chatUUID = newChatUUID();
            const chat = buildChat(7);
            state.failureFor = (start) => (start === 1 ? extractionError() : null);
            await manualRun(chat, chatUUID);

            state.sends.length = 0;
            state.failureFor = () => null;
            const result = await manualRun(chat, chatUUID);

            expect(state.sends).toEqual([1]);
            expect(result.windowsFailed).toBe(0);
            expect(result.eventsExtracted).toBe(1);
            expect(state.points.map(p => p.source_window_start).sort()).toEqual([0, 1, 3, 5]);
            expect(unfinishedCount(chatUUID)).toBe(0);
        });

        it('does nothing once the window has succeeded', async () => {
            const chatUUID = newChatUUID();
            const chat = buildChat(7);
            state.failureFor = (start) => (start === 1 ? extractionError() : null);
            await manualRun(chat, chatUUID);
            state.failureFor = () => null;
            await manualRun(chat, chatUUID);

            state.sends.length = 0;
            await manualRun(chat, chatUUID);

            expect(state.sends).toEqual([]);
        });

        it('does not let the stored tip skip a failed first window', async () => {
            const chatUUID = newChatUUID();
            state.failureFor = (start) => (start === 0 ? extractionError() : null);
            await manualRun(buildChat(7), chatUUID);

            state.sends.length = 0;
            state.failureFor = () => null;
            const result = await manualRun(buildChat(9), chatUUID);

            expect(state.sends.slice().sort()).toEqual([0, 7]);
            expect(result.eventsExtracted).toBe(2);
            expect(unfinishedCount(chatUUID)).toBe(0);
        });

        it('sends a window already on record once per run', async () => {
            const chatUUID = newChatUUID();
            const chat = buildChat(7);
            state.failureFor = (start) => (start === 1 ? extractionError() : null);
            await manualRun(chat, chatUUID);

            state.sends.length = 0;
            requestedDelays.length = 0;
            const result = await manualRun(chat, chatUUID);

            expect(state.sends).toEqual([1]);
            expect(requestedDelays).toEqual([]);
            expect(result.windowsFailed).toBe(1);
            expect(unfinishedCount(chatUUID)).toBe(1);
        });

        it('sends a window that hit a fatal error, once the run is started again', async () => {
            const chatUUID = newChatUUID();
            const chat = buildChat(7);
            state.failureFor = (start) => (start === 1 ? new EventBaseFatalError('EventBase: invalid model') : null);

            await expect(manualRun(chat, chatUUID)).rejects.toThrow('invalid model');
            expect(sendsOf(1)).toBe(1);
            expect(unfinishedCount(chatUUID)).toBe(1);

            state.sends.length = 0;
            state.failureFor = () => null;
            await manualRun(chat, chatUUID);

            expect(state.sends).toEqual([1]);
            expect(unfinishedCount(chatUUID)).toBe(0);
        });

        it('forgets a window whose message has since changed, and sends the changed window', async () => {
            const chatUUID = newChatUUID();
            const chat = buildChat(7);
            state.failureFor = (start) => (start === 1 ? extractionError() : null);
            await manualRun(chat, chatUUID);

            state.sends.length = 0;
            state.failureFor = () => null;
            const editedChat = chat.map((message, i) => (i === 2 ? { ...message, mes: 'edited message' } : message));
            await manualRun(editedChat, chatUUID);

            expect(state.sends).toEqual([1]);
            expect(unfinishedCount(chatUUID)).toBe(0);
        });

        it('forgets a failed window whose message was edited when auto-sync reads it again, so it is not reported failed for good', async () => {
            const chatUUID = newChatUUID();
            const chat = buildChat(8);
            const registryKey = collectionKeyOf(chatUUID);
            // The last committed window (5-6) fails in an auto-sync run and stays on the unfinished record.
            state.failureFor = (start) => (start === 5 ? extractionError() : null);
            await autoSyncRun(chat, chatUUID);
            expect(unfinishedCount(chatUUID)).toBe(1);

            // Its reply is edited: the failed window's fingerprint can never match the chat again.
            chat[5].mes = 'This reply was edited.';
            state.failureFor = () => null;
            state.sends.length = 0;
            await autoSyncRun(chat, chatUUID);

            expect(state.sends).toEqual([5]);
            expect(unfinishedCount(chatUUID)).toBe(0);
            // Auto-sync holds the latest turn (6-7) back, so the committed slice is what reads as up to date.
            expect(isChatFullyVectorized(chat.slice(0, 7), SETTINGS, registryKey, WINDOW_SIZE, 0)).toBe(true);

            // The next auto-sync quick-exits and nothing is left on the unfinished record.
            state.sends.length = 0;
            await autoSyncRun(chat, chatUUID);
            expect(state.sends).toEqual([]);
            expect(unfinishedCount(chatUUID)).toBe(0);
        });

        it('ends on a chat read whole before it opens the progress panel', async () => {
            const chatUUID = newChatUUID();
            const chat = buildChat(7);
            await manualRun(chat, chatUUID);
            state.sends.length = 0;
            state.showProgress.mockClear();

            const result = await manualRun(chat, chatUUID);

            expect(state.sends).toEqual([]);
            expect(result.windowsProcessed).toBe(0);
            expect(state.showProgress).not.toHaveBeenCalled();
        });
    });

    // A run before the record kept failed windows (VectFox 3.6.17 and earlier) went on past a failed window and noted
    // nothing, so the window is unread behind windows read, with nothing on record.
    describe('a failed window with nothing on record', () => {
        /** The chat as such a run left it: window 1 unread, the windows after it read, the unfinished record empty. */
        const leaveUnrecordedGap = async (chat, chatUUID) => {
            state.failureFor = (start) => (start === 1 ? extractionError() : null);
            await manualRun(chat, chatUUID);
            writeEventBaseProgress(collectionKeyOf(chatUUID), { unfinishedWindows: undefined });
            state.sends.length = 0;
            state.failureFor = () => null;
        };

        it('is read by a manual run, though the last window is done', async () => {
            const chatUUID = newChatUUID();
            const chat = buildChat(7);
            await leaveUnrecordedGap(chat, chatUUID);

            const result = await manualRun(chat, chatUUID);

            expect(state.sends).toEqual([1]);
            expect(result.eventsExtracted).toBe(1);
            expect(state.points.map(p => p.source_window_start).sort()).toEqual([0, 1, 3, 5]);
        });

        // Messages 2 and 3, counted from 1, are window 1's.
        it('is read by a run over a stretch that holds it', async () => {
            const chatUUID = newChatUUID();
            const chat = buildChat(7);
            await leaveUnrecordedGap(chat, chatUUID);

            await manualRun(chat, chatUUID, { startFromMessage: 2, endAtMessage: 3 });

            expect(state.sends).toEqual([1]);
        });

        it('is left by a run over a stretch that does not hold it', async () => {
            const chatUUID = newChatUUID();
            const chat = buildChat(7);
            await leaveUnrecordedGap(chat, chatUUID);
            state.showProgress.mockClear();

            const result = await manualRun(chat, chatUUID, { startFromMessage: 4, endAtMessage: 7 });

            expect(state.sends).toEqual([]);
            expect(result.windowsProcessed).toBe(0);
            expect(state.showProgress).not.toHaveBeenCalled();
        });
    });

    describe('auto-sync', () => {
        it('keeps its quick exit until a new turn commits, then sends the window', async () => {
            const chatUUID = newChatUUID();
            state.failureFor = (start) => (start === 1 ? extractionError() : null);
            await autoSyncRun(buildChat(9), chatUUID);
            expect(sendsOf(1)).toBe(3);

            state.sends.length = 0;
            state.failureFor = () => null;
            await autoSyncRun(buildChat(9), chatUUID);
            expect(state.sends).toEqual([]);

            await autoSyncRun(buildChat(11), chatUUID);
            expect(state.sends.slice().sort()).toEqual([1, 7]);
            expect(unfinishedCount(chatUUID)).toBe(0);
        });

        it('leaves a window before its start marker to a manual run', async () => {
            const chatUUID = newChatUUID();
            const chat = buildChat(7);
            state.failureFor = (start) => (start === 1 ? extractionError() : null);
            await manualRun(chat, chatUUID);
            writeEventBaseProgress(collectionKeyOf(chatUUID), { autoSyncStartMarker: 7 });

            state.sends.length = 0;
            state.failureFor = () => null;
            await autoSyncRun(buildChat(11), chatUUID);
            expect(state.sends).toEqual([7]);
            expect(unfinishedCount(chatUUID)).toBe(1);

            state.sends.length = 0;
            await manualRun(buildChat(11), chatUUID);
            expect(state.sends.slice().sort()).toEqual([1, 9]);
            expect(unfinishedCount(chatUUID)).toBe(0);
        });
    });

    describe('the record', () => {
        it('reads as not fully vectorized while a window is unfinished', async () => {
            const chatUUID = newChatUUID();
            const chat = buildChat(7);
            state.failureFor = (start) => (start === 1 ? extractionError() : null);
            await manualRun(chat, chatUUID);
            expect(isChatFullyVectorized(chat, SETTINGS, collectionKeyOf(chatUUID), WINDOW_SIZE, 0)).toBe(false);

            state.failureFor = () => null;
            await manualRun(chat, chatUUID);
            expect(isChatFullyVectorized(chat, SETTINGS, collectionKeyOf(chatUUID), WINDOW_SIZE, 0)).toBe(true);
        });

        it('applies only to the window size it was recorded under', async () => {
            const chatUUID = newChatUUID();
            state.failureFor = (start) => (start === 1 ? extractionError() : null);
            await manualRun(buildChat(7), chatUUID);

            expect(getUnfinishedWindowFingerprints(collectionKeyOf(chatUUID), 2).size).toBe(1);
            expect(getUnfinishedWindowFingerprints(collectionKeyOf(chatUUID), 4).size).toBe(0);
        });

        it('shows a failed greeting at every window size, as every run reads it, and drops it once read', async () => {
            const chatUUID = newChatUUID();
            state.failureFor = (start) => (start === 0 ? extractionError() : null);
            await manualRun(buildChat(7), chatUUID);
            expect(getUnfinishedWindowFingerprints(collectionKeyOf(chatUUID), 2).size).toBe(1);
            expect(getUnfinishedWindowFingerprints(collectionKeyOf(chatUUID), 4).size).toBe(1);

            state.failureFor = () => null;
            await manualRun(buildChat(7), chatUUID);
            expect(getUnfinishedWindowFingerprints(collectionKeyOf(chatUUID), 4).size).toBe(0);
        });

        it('keeps a failed greeting as not fully vectorized at every window size until a read succeeds', async () => {
            const chatUUID = newChatUUID();
            const chat = buildChat(7);
            state.failureFor = (start) => (start === 0 ? extractionError() : null);
            await manualRun(chat, chatUUID);
            const registryKey = collectionKeyOf(chatUUID);
            expect(isChatFullyVectorized(chat, SETTINGS, registryKey, 2, 0)).toBe(false);
            expect(isChatFullyVectorized(chat, SETTINGS, registryKey, 4, 0)).toBe(false);
            state.failureFor = () => null;
            await manualRun(chat, chatUUID);
            expect(isChatFullyVectorized(chat, SETTINGS, registryKey, 2, 0)).toBe(true);
            expect(isChatFullyVectorized(chat, SETTINGS, registryKey, 4, 0)).toBe(true);
        });

        it('is dropped with the other extraction caches', async () => {
            const chatUUID = newChatUUID();
            state.failureFor = (start) => (start === 1 ? extractionError() : null);
            await manualRun(buildChat(7), chatUUID);

            clearExtractionCaches(collectionKeyOf(chatUUID));

            expect(unfinishedCount(chatUUID)).toBe(0);
        });
    });
});
