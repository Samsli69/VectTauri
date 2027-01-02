/**
 * Tests for writing StoryArc links (src/features/eventbase/story-arc-links.js).
 *
 * Guards that:
 *   - a pass stores each decision, reports failures, and keeps going past one,
 *   - it stops on an invalid model and on a run of failures, and when asked,
 *   - once it has stopped no decision starts, one waiting its turn on the connection or due to be tried again included,
 *     its signal cancels a call or candidates search in flight and a failed store is not tried again, while an answer
 *     already back is stored, and one it kept from starting counts neither decided nor failed,
 *   - it can skip events already decided, and shows its cost first,
 *   - a new event is linked only when that spends nothing unasked for,
 *   - after a stretch is read again, every new event is linked and each event whose links went into it is decided
 *     again, the new events among its candidates, each step on the panel with its own count,
 *   - a pass sorts the names no check has sorted yet before it links any event, and a failed sorting holds up no link,
 *     while new events' names are sorted after their links, in a collection that has had a check,
 *   - a links file reads and writes a collection's links with no LLM call,
 *   - deleting a collection's links leaves its events undecided, with no LLM call,
 *   - a link write waits while a text edit of the collection's events holds it, as that edit writes the whole point.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// What is saved with a collection, by its registry key: here, what its names were sorted as.
const savedMeta = vi.hoisted(() => ({ byKey: {} }));
const fetchPortableChunksMock = vi.fn();
vi.mock('../src/features/collections/index.js', () => ({
    fetchPortableChunks: (...args) => fetchPortableChunksMock(...args),
    getCollectionMeta: key => savedMeta.byKey[key] ?? {},
    setCollectionMeta: (key, fields) => { savedMeta.byKey[key] = { ...savedMeta.byKey[key], ...fields }; },
}));

const queryCollectionMock = vi.fn();
const listChunksMock = vi.fn();
const updateChunkMetadataMock = vi.fn();
vi.mock('../src/features/vector-backend/index.js', () => ({
    clearCollectionMetadataCache: vi.fn(),
    listChunks: (...args) => listChunksMock(...args),
    queryCollection: (...args) => queryCollectionMock(...args),
    updateChunkMetadata: (...args) => updateChunkMetadataMock(...args),
}));

// The EventBase search reads a collection's backend from its id, and the name check saves under its registry key; the real
// module reaches SillyTavern host modules.
vi.mock('../src/shared/collection-ids.js', () => ({
    resolveBackendForCollection: (id) => ({ backend: id.includes(':') ? id.split(':')[0] : null, collectionId: id }),
    buildRegistryKey: (collectionId, settingsOrBackend) => {
        const backend = typeof settingsOrBackend === 'string' ? settingsOrBackend : settingsOrBackend?.vector_backend;
        return `${backend || 'standard'}:${collectionId}`;
    },
}));

// The collection pointer, where the automatic link retry wait lives: an in-memory record of the test's, as the real
// store reaches SillyTavern host modules (tests/eventbase-progress.test.js holds the record itself).
const autoLinkRetryRecord = vi.hoisted(() => new Map());
vi.mock('../src/features/eventbase/eventbase-store.js', () => ({
    getAutoLinkRetry: registryKey => autoLinkRetryRecord.get(registryKey) ?? null,
    setAutoLinkRetry: (registryKey, retry) => { autoLinkRetryRecord.set(registryKey, { ...retry }); },
    clearAutoLinkRetry: registryKey => { autoLinkRetryRecord.delete(registryKey); },
}));

// The price from OpenRouter's model list, read through the stubbed fetch; the rest of the barrel reaches SillyTavern.
// The link model's connection is a real queue, with no limit unless a test sets one (fullWindowQueue).
const connection = vi.hoisted(() => ({ queue: null }));
vi.mock('../src/features/llm-provider/index.js', async () => ({
    LLM_CALL_FEATURES: (await vi.importActual('../src/features/llm-provider/llm-call-report.js')).LLM_CALL_FEATURES,
    readOpenRouterModelPrice: (await vi.importActual('../src/features/llm-provider/openrouter-model-price.js')).readOpenRouterModelPrice,
    modelCallQueueOf: () => connection.queue,
}));

const callLlmForJsonMock = vi.fn();
const resolveLinkConfigMock = vi.fn();
vi.mock('../src/features/eventbase/agentic-retrieval.js', () => ({
    callLlmForJson: (...args) => callLlmForJsonMock(...args),
    linkModelAtLowEffort: linkConnection => ({ ...linkConnection, isAtLowEffort: true }),
    resolveStoryLinkLlmConfig: (...args) => resolveLinkConfigMock(...args),
}));

// The one route to the chat's collection in use (collectionInUse), and its words for a chat with none in use.
const collectionInUseMock = vi.fn();
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', () => ({
    collectionInUse: (...args) => collectionInUseMock(...args),
    noCollectionInUseText: (inUse, consequence) => (inUse.reason === 'none-in-use' ? `No collection is in use in this chat, so ${consequence}.` : null),
}));
const NONE_IN_USE = { collection: null, reason: 'none-in-use', collections: [{ registryKey: 'qdrant:other' }], lockedElsewhere: [] };

const listStoryEventsMock = vi.fn();
vi.mock('../src/features/eventbase/story-arc-retrieval.js', () => ({
    listStoryEvents: (...args) => listStoryEventsMock(...args),
}));


const notifyInvalidModelMock = vi.fn();
vi.mock('../src/shared/model-config-notifier.js', () => ({
    isInvalidModelConfigError: (err) => err?.code === 'invalid_model_config',
    notifyInvalidModel: (...args) => notifyInvalidModelMock(...args),
}));

const progressMock = vi.hoisted(() => ({
    show: vi.fn(),
    setCancelHandler: vi.fn(),
    clearCancelHandler: vi.fn(),
    updateProgress: vi.fn(),
    updateEmbeddingProgress: vi.fn(),
    addError: vi.fn(),
    complete: vi.fn(),
    hasActiveRun: vi.fn(),
}));
vi.mock('../src/shared/progress-tracker.js', () => ({ progressTracker: progressMock }));

// SillyTavern's generation flag and event source: automatic linking waits for the end of a generation.
const linkGeneration = vi.hoisted(() => ({ isSending: false, listeners: new Map() }));
vi.mock('../src/sillytavern/generation.js', () => ({ get is_send_press() { return linkGeneration.isSending; } }));
vi.mock('../src/sillytavern/events.js', () => ({
    event_types: { GENERATION_ENDED: 'generation_ended', GENERATION_STOPPED: 'generation_stopped' },
    eventSource: {
        on: (name, handler) => {
            if (!linkGeneration.listeners.has(name)) linkGeneration.listeners.set(name, new Set());
            linkGeneration.listeners.get(name).add(handler);
        },
        removeListener: (name, handler) => linkGeneration.listeners.get(name)?.delete(handler),
    },
}));

const logWarnMock = vi.fn();
const logVerboseMock = vi.fn();
vi.mock('../src/sillytavern/log.js', () => ({
    log: {
        warn: (...args) => logWarnMock(...args),
        verbose: (...args) => logVerboseMock(...args),
        trace: (...args) => logVerboseMock(...args),
        lifecycle: vi.fn(), domain: vi.fn(), error: vi.fn(), enabled: () => true,
    },
}));

const {
    autoLinkFirstPass,
    buildCollectionLinksFile,
    deleteStoryLinks,
    describeStoryLinkPass,
    linkEventsReadAgain,
    linkNewStoryEvents,
    moveStoryLinks,
    planStoryLinksDelete,
    planStoryLinksImport,
    readStoryLinkCoverage,
    runStoryLinkPass,
    writeImportedStoryLinks,
} = await import('../src/features/eventbase/story-arc-links.js');
const { inTextEditTurn } = await import('../src/features/eventbase/eventbase-write-turns.js');
const { CallQueue } = await import('../src/shared/call-queue.js');
const { resetOpenRouterCatalogueCache } = await import('../src/features/llm-provider/openrouter-model-price.js');

/** The connection as Generation rate limit at 1 call a minute leaves it: the first decision starts, the next wait their turn. */
const fullWindowQueue = () => new CallQueue({ limitsOf: () => ({ callsPerWindow: 1, windowSeconds: 60 }) });

const COLLECTION = 'vf_eventbase_chat';
const settings = {
    vector_backend: 'qdrant',
    story_arc_mode_enabled: true,
    story_arc_link_provider: 'openrouter',
    story_arc_link_model: 'openai/gpt-6-luna',
    // The tests below hold the manual policy: only a collection that has had a pass links new events. The
    // automatic first pass has its own describe block.
    story_arc_auto_link: false,
};
const stored = (hash, start, extra = {}) => ({ _hash: hash, event_id: `id${hash}`, source_window_start: start, text: `[other] event ${hash}`, ...extra });
const chunk = (hash, start, extra = {}) => ({
    hash,
    text: `[other] event ${hash}`,
    vector: [1, 0],
    metadata: { eventbase: true, source_window_start: start, event_id: `id${hash}`, ...extra },
});
const writtenLinks = () => Object.fromEntries(updateChunkMetadataMock.mock.calls.map(([, hash, metadata]) => [hash, metadata.story_links]));
const isNameCheck = call => call.contextLabel === 'StoryArc name check';
/**
 * The stand-in model where a name check is asked too: every name is a name but "Master", and no event has a link. A
 * batch request (the fork groups up to 5 events a call) is answered by heading, a single event's request by `links`.
 */
const answerNamesAndLinks = async (call) => {
    if (isNameCheck(call)) {
        return { tags: [...call.userMessage.matchAll(/^(\d+)\. \w+: "(.*?)"\./gm)].map(([, number, tag]) => ({ number, tag, answer: tag === 'Master' ? 'everyday_word' : 'name' })) };
    }
    const headings = [...call.userMessage.matchAll(/^EVENT N(\d+):/gm)].map(match => match[1]);
    return headings.length
        ? { results: headings.map(heading => ({ event: `N${heading}`, links: [] })) }
        : { links: [] };
};
/** What each call was for, in the order the model got them. */
const callsInOrder = () => callLlmForJsonMock.mock.calls.map(([call]) => (isNameCheck(call) ? 'names' : 'links'));
const savedKinds = () => savedMeta.byKey[`qdrant:${COLLECTION}`]?.storyEntityWordKinds;
const saveKinds = (storyEntityWordKinds) => { savedMeta.byKey[`qdrant:${COLLECTION}`] = { storyEntityWordKinds }; };

beforeEach(() => {
    vi.clearAllMocks();
    resetOpenRouterCatalogueCache();
    progressMock.hasActiveRun.mockReturnValue(false);
    linkGeneration.isSending = false;
    linkGeneration.listeners.clear();
    savedMeta.byKey = {};
    connection.queue = new CallQueue();
    autoLinkRetryRecord.clear();
    fetchPortableChunksMock.mockReset();
    queryCollectionMock.mockReset();
    listChunksMock.mockReset().mockResolvedValue({ items: [] });
    updateChunkMetadataMock.mockReset().mockResolvedValue({});
    callLlmForJsonMock.mockReset().mockResolvedValue({ links: [] });
    listStoryEventsMock.mockReset();
    resolveLinkConfigMock.mockReset().mockReturnValue({ ok: true, provider: 'openrouter', model: 'openai/gpt-6-luna', apiKey: 'key' });
    collectionInUseMock.mockReset().mockReturnValue({
        collection: { collectionId: COLLECTION, registryKey: `qdrant:${COLLECTION}`, name: 'Harbor Keeper' }, reason: null, collections: [], lockedElsewhere: [],
    });
    vi.stubGlobal('fetch', vi.fn(async () => ({
        ok: true,
        json: async () => ({ data: [{ id: 'openai/gpt-6-luna', pricing: { prompt: '0.0000001', completion: '0.0000005' } }] }),
    })));
    vi.stubGlobal('toastr', { info: vi.fn() });
});

describe('runStoryLinkPass', () => {
    it('stores what the LLM decides for each event, and asks about earlier events only', async () => {
        fetchPortableChunksMock.mockResolvedValue([chunk(2, 20), chunk(1, 10), { hash: 9, text: 'not an event', vector: [1, 0], metadata: {} }]);
        callLlmForJsonMock.mockResolvedValue({ links: [{ id: 'E1', type: 'continues', thread: 'The blockade' }] });
        const result = await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });

        // The first event has nothing earlier, so it needs no call.
        expect(callLlmForJsonMock).toHaveBeenCalledTimes(1);
        const [call] = callLlmForJsonMock.mock.calls[0];
        expect(call.feature).toBe('storyarc');
        expect(call.userMessage).toContain('E1: (message 10)');
        expect(call.userMessage).toContain('NEW:\n(message 20)');
        expect(writtenLinks()).toEqual({ 1: [], 2: [{ event_id: 'id1', type: 'continues', thread: 'The blockade' }] });
        expect(updateChunkMetadataMock.mock.calls[0][0]).toBe(COLLECTION);
        expect(result).toEqual({ decidedCount: 2, failedCount: 0, isStopped: false });
        expect(progressMock.complete.mock.calls[0][0]).toBe(true);
    });

    // The panel's speed and remaining count come from one call, which also replaces the status.
    it('tells the panel how far the pass has got, and sets the status last', async () => {
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20)]);
        callLlmForJsonMock.mockResolvedValue({ links: [{ id: 'E1', type: 'continues', thread: 'The blockade' }] });
        await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });

        expect(progressMock.updateEmbeddingProgress).toHaveBeenLastCalledWith(2, 2);
        expect(progressMock.updateProgress).toHaveBeenLastCalledWith(2, '1 events linked, 0 failed');
        const lastCountCall = progressMock.updateEmbeddingProgress.mock.invocationCallOrder.at(-1);
        const lastStatusCall = progressMock.updateProgress.mock.invocationCallOrder.at(-1);
        expect(lastStatusCall).toBeGreaterThan(lastCountCall);
    });

    // A link needs thought, so the settings that switch thinking off for other features must not apply.
    it('lets the link model think, with StoryArc\'s Max tokens as room for its reasoning', async () => {
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20)]);
        await runStoryLinkPass({ collectionId: COLLECTION, settings: { ...settings, story_arc_max_tokens: 20000 }, shouldRelinkDecided: true });
        const [call] = callLlmForJsonMock.mock.calls[0];
        expect(call.llmConnection).toEqual(resolveLinkConfigMock.mock.results[0].value);
        expect(call.maxTokens).toBe(20000);
    });

    it('offers the nearest earlier events by stored vector, and the 3 just before', async () => {
        const far = (hash, start) => ({ ...chunk(hash, start), vector: [0, 1] });
        fetchPortableChunksMock.mockResolvedValue([
            chunk(1, 10),
            ...Array.from({ length: 14 }, (_, i) => far(100 + i, 100 + i)),
            chunk(2, 500),
        ]);
        await runStoryLinkPass({ collectionId: COLLECTION, settings: { ...settings, generation_rate_limit_calls: 0 }, shouldRelinkDecided: false });
        const message = callLlmForJsonMock.mock.calls.map(([call]) => call.userMessage).find(text => text.includes('NEW:\n(message 500)'));
        // The close event at message 10 is offered even though many events came after it.
        expect(message).toContain('(message 10)');
        expect(message).toContain('(message 113)');
        expect(message.match(/^E\d+:/gm).length).toBeLessThanOrEqual(13);
    });

    it('skips decided events unless asked to redo them, and still shows them as candidates', async () => {
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10, { story_links: [] }), chunk(2, 20)]);
        await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: false });
        expect(Object.keys(writtenLinks())).toEqual(['2']);
        expect(callLlmForJsonMock.mock.calls[0][0].userMessage).toContain('E1: (message 10)');
    });

    // The call count is the point: a run's events share requests instead of paying one call each.
    it('sends one request per batch of at most 5 events, and writes each event the links its answer names', async () => {
        fetchPortableChunksMock.mockResolvedValue(Array.from({ length: 10 }, (_, i) => chunk(i + 1, (i + 1) * 10)));
        callLlmForJsonMock.mockImplementation(async ({ userMessage }) => {
            const headings = [...userMessage.matchAll(/EVENT N(\d+):/g)].map(match => match[1]);
            if (!headings.length) return { links: [{ id: 'E1', type: 'continues', thread: 'single' }] };
            return {
                results: headings.map(heading => ({
                    event: `N${heading}`,
                    links: [{ id: 'E1', type: 'continues', thread: `thread ${heading}` }],
                })),
            };
        });

        const result = await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });

        // Event 1 has nothing earlier. Its nine successors go in a batch of four and a batch of five.
        expect(callLlmForJsonMock).toHaveBeenCalledTimes(2);
        const batchCall = callLlmForJsonMock.mock.calls.find(([call]) => call.userMessage.includes('EVENT N5:'));
        expect(batchCall[0].userMessage.match(/^EVENT N\d+:/gm)).toHaveLength(5);
        expect(Object.keys(writtenLinks()).length).toBe(10);
        expect(writtenLinks()[1]).toEqual([]);
        for (const hash of [2, 3, 4, 5, 6, 7, 8, 9, 10]) {
            expect(writtenLinks()[hash]).toHaveLength(1);
            expect(writtenLinks()[hash][0].event_id).toBe('id1');
        }
        expect(result).toEqual({ decidedCount: 10, failedCount: 0, isStopped: false });
    });

    it('tries a failed batch once more, then retries each event on its own, counts the bad one, reports it and carries on', async () => {
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20), chunk(3, 30)]);
        callLlmForJsonMock.mockImplementation(async ({ userMessage }) => {
            if (userMessage.includes('NEW:\n(message 20)')) throw new Error('PROHIBITED_CONTENT');
            return { links: [] };
        });
        const result = await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });
        // Two attempts at the batch, two single attempts for event 2, and one for event 3.
        expect(callLlmForJsonMock).toHaveBeenCalledTimes(5);
        expect(writtenLinks()).toEqual({ 1: [], 3: [] });
        expect(result).toEqual({ decidedCount: 2, failedCount: 1, isStopped: false });
        expect(progressMock.addError.mock.calls[0][0]).toContain('PROHIBITED_CONTENT');
        expect(progressMock.complete.mock.calls[0][0]).toBe(false);
        expect(logWarnMock).toHaveBeenCalled();
    });

    it('counts a malformed reply as failed, never as "no links"', async () => {
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20)]);
        callLlmForJsonMock.mockResolvedValue({ answer: 'none' });
        const result = await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });
        expect(result.failedCount).toBe(1);
        expect(writtenLinks()).toEqual({ 1: [] });
    });

    // Each decision is a paid call, and a failed write says nothing against the decision.
    it('tries a failed write again without paying for another decision, then counts it as failed', async () => {
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20), chunk(3, 30)]);
        callLlmForJsonMock.mockResolvedValue({ results: [{ event: 'N1', links: [] }, { event: 'N2', links: [] }] });
        updateChunkMetadataMock.mockRejectedValue(new Error('write failed'));
        const result = await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });
        expect(result.failedCount).toBe(3);
        // The first event has nothing earlier; the other two share one batch call.
        expect(callLlmForJsonMock).toHaveBeenCalledTimes(1);
        expect(updateChunkMetadataMock).toHaveBeenCalledTimes(6);
    });

    it('recovers when a second write succeeds', async () => {
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20)]);
        updateChunkMetadataMock.mockRejectedValueOnce(new Error('write failed'));
        const result = await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });
        expect(result).toEqual({ decidedCount: 2, failedCount: 0, isStopped: false });
    });

    // Choosing from recent events alone and counting as decided would hide a weak link pass.
    it('counts an event whose vector cannot be read as failed, with no call', async () => {
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), { ...chunk(2, 20), vector: null }]);
        const result = await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });
        expect(result.failedCount).toBe(1);
        expect(callLlmForJsonMock).not.toHaveBeenCalled();
        expect(progressMock.addError.mock.calls[0][0]).toContain('vector');
        expect(writtenLinks()).toEqual({ 1: [] });
    });

    it('stops at once on an invalid model, and tells the player', async () => {
        fetchPortableChunksMock.mockResolvedValue(Array.from({ length: 40 }, (_, i) => chunk(i + 1, i * 10)));
        const invalidModel = Object.assign(new Error('no such model'), { code: 'invalid_model_config' });
        callLlmForJsonMock.mockRejectedValue(invalidModel);
        const result = await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });
        expect(notifyInvalidModelMock).toHaveBeenCalledWith('no such model');
        expect(result.isStopped).toBe(true);
        expect(callLlmForJsonMock.mock.calls.length).toBeLessThanOrEqual(8);
        expect(progressMock.complete.mock.calls[0][1]).toContain('no such model');
    });

    // A refused key fails every call the same way: one batch attempt, no retry and no single-event fallback.
    it('ends at once on a refused key, with no batch retry and no single-event fallback', async () => {
        fetchPortableChunksMock.mockResolvedValue(Array.from({ length: 5 }, (_, i) => chunk(i + 1, (i + 1) * 10)));
        const refused = new Error('StoryArc links: OpenRouter HTTP 401: Unauthorized');
        callLlmForJsonMock.mockRejectedValue(refused);
        const result = await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });

        expect(callLlmForJsonMock).toHaveBeenCalledTimes(1);
        expect(notifyInvalidModelMock).toHaveBeenCalledWith(refused.message);
        expect(result.isStopped).toBe(true);
        expect(result.failedCount).toBe(4); // the four events of the batch; the first needs no call
        expect(progressMock.complete.mock.calls[0][1]).toContain('401');
    });

    it('stops after a run of failures rather than failing every event', async () => {
        fetchPortableChunksMock.mockResolvedValue(Array.from({ length: 200 }, (_, i) => chunk(i + 1, i * 10)));
        callLlmForJsonMock.mockRejectedValue(new Error('connection refused'));
        const result = await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });
        expect(result.isStopped).toBe(true);
        expect(result.failedCount).toBeLessThan(40);
        expect(progressMock.complete.mock.calls[0][1]).toContain('connection refused');
    });

    it('stops when asked, and keeps what it finished', async () => {
        fetchPortableChunksMock.mockResolvedValue(Array.from({ length: 100 }, (_, i) => chunk(i + 1, i * 10)));
        callLlmForJsonMock.mockImplementation(async () => {
            progressMock.setCancelHandler.mock.lastCall[0]();
            return { links: [] };
        });
        const result = await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });
        expect(result.isStopped).toBe(true);
        expect(updateChunkMetadataMock.mock.calls.length).toBeLessThan(100);
        expect(progressMock.complete.mock.calls[0][1]).toContain('Stopped by you');
    });

    // Bug-hunt 30 finding 2: the run's signal reached only the wait for a turn, so a call already in flight ran to
    // its 180s timeout after Stop. The request itself must carry it: a mock that honours it rejects on abort, and
    // no store or retry follows.
    it('hands the run signal to a batch link call in flight, so Stop cancels the request', async () => {
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20)]);
        let signalSeen;
        callLlmForJsonMock.mockImplementation(({ signal }) => {
            signalSeen = signal;
            return new Promise((_, reject) => {
                signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
            });
        });
        const pass = runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });
        await vi.waitFor(() => expect(callLlmForJsonMock).toHaveBeenCalledTimes(1));
        expect(signalSeen).toBeInstanceOf(AbortSignal);

        progressMock.setCancelHandler.mock.lastCall[0]();
        const result = await pass;

        expect(signalSeen.aborted).toBe(true);
        // The aborted call is not retried (its retry never leaves the queue) and nothing is stored for it.
        expect(callLlmForJsonMock).toHaveBeenCalledTimes(1);
        expect(writtenLinks()).toEqual({ 1: [] });
        expect(result).toEqual({ decidedCount: 1, failedCount: 0, isStopped: true });
    });

    it('hands the run signal to a single-event link call in flight, so Stop cancels the request', async () => {
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20), chunk(3, 30)]);
        let signalSeen;
        callLlmForJsonMock.mockImplementation(({ userMessage, signal }) => {
            if (userMessage.includes('EVENT N')) return Promise.resolve({ results: [] });
            signalSeen = signal;
            return new Promise((_, reject) => {
                signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
            });
        });
        const pass = runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });
        await vi.waitFor(() => expect(callLlmForJsonMock).toHaveBeenCalledTimes(2));
        expect(signalSeen).toBeInstanceOf(AbortSignal);

        progressMock.setCancelHandler.mock.lastCall[0]();
        const result = await pass;

        expect(signalSeen.aborted).toBe(true);
        expect(callLlmForJsonMock).toHaveBeenCalledTimes(2);
        expect(writtenLinks()).toEqual({ 1: [] });
        expect(result).toEqual({ decidedCount: 1, failedCount: 0, isStopped: true });
    });

    // The live check on 4.1.19: three link calls waiting for the rate window still went out after Stop. Here the events
    // after the first go in two batch requests: the first is sent, the second waits for the window.
    it('sends no batch that waits its turn on the connection once stopped, and stores the one already sent', async () => {
        connection.queue = fullWindowQueue();
        fetchPortableChunksMock.mockResolvedValue(Array.from({ length: 10 }, (_, i) => chunk(i + 1, (i + 1) * 10)));
        let answerFirstCall = null;
        let firstMessage = '';
        callLlmForJsonMock.mockImplementationOnce(({ userMessage }) => {
            firstMessage = userMessage;
            return new Promise(resolve => { answerFirstCall = resolve; });
        });
        const pass = runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true, parallelCalls: 3 });
        await vi.waitFor(() => expect(answerFirstCall).toBeTypeOf('function'));
        await new Promise(resolve => setTimeout(resolve, 0));
        // One batch request sent, the other waiting its turn on the connection: the Stop has to refuse a real wait.
        expect(connection.queue.size).toBe(2);

        progressMock.setCancelHandler.mock.lastCall[0]();
        const headings = [...firstMessage.matchAll(/EVENT N(\d+):/g)].map(match => match[1]);
        answerFirstCall({ results: headings.map(heading => ({ event: `N${heading}`, links: [{ id: 'E1', type: 'continues', thread: 'A' }] })) });
        const result = await pass;

        expect(callLlmForJsonMock).toHaveBeenCalledTimes(1);
        expect(headings.length).toBeGreaterThan(1);
        // Event 1 has nothing earlier and needs no call; each event of the sent batch is stored with its link.
        expect(writtenLinks()[1]).toEqual([]);
        expect(Object.keys(writtenLinks())).toHaveLength(1 + headings.length);
        expect(Object.entries(writtenLinks()).filter(([hash]) => hash !== '1').every(([, links]) => links[0]?.event_id === 'id1')).toBe(true);
        expect(result).toEqual({ decidedCount: 1 + headings.length, failedCount: 0, isStopped: true });
        expect(progressMock.addError).not.toHaveBeenCalled();
        expect(progressMock.complete).toHaveBeenCalledWith(false, expect.stringContaining(`Stopped by you: ${1 + headings.length} of 10 events decided`));
    });

    // A batch's answer is paid for once it comes back: a Stop must not lose the entries after one it left out.
    it('stores every entry a batch answered though it stopped at an entry the answer left out', async () => {
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20), chunk(3, 30), chunk(4, 40), chunk(5, 50)]);
        callLlmForJsonMock.mockImplementationOnce(async () => {
            progressMock.setCancelHandler.mock.lastCall[0]();
            const link = [{ id: 'E1', type: 'continues', thread: 'A' }];
            return { results: [{ event: 'N1', links: link }, { event: 'N3', links: link }, { event: 'N4', links: link }] };
        });
        const result = await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });

        expect(callLlmForJsonMock).toHaveBeenCalledTimes(1);
        // Event 3 (N2) had no answer, and the Stop keeps its own decision from starting: it stays undecided.
        expect(Object.keys(writtenLinks()).sort()).toEqual(['1', '2', '4', '5']);
        expect(result).toEqual({ decidedCount: 4, failedCount: 0, isStopped: true });
        expect(progressMock.addError).not.toHaveBeenCalled();
    });

    it('tries no failed decision again once stopped, and counts the event neither decided nor failed', async () => {
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20)]);
        callLlmForJsonMock.mockImplementation(async () => {
            progressMock.setCancelHandler.mock.lastCall[0]();
            throw new Error('a blip');
        });
        const result = await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });

        expect(callLlmForJsonMock).toHaveBeenCalledTimes(1);
        expect(logWarnMock).toHaveBeenCalledWith(expect.stringContaining('failed on attempt 1 of 2'), expect.objectContaining({ message: 'a blip' }));
        expect(result).toEqual({ decidedCount: 1, failedCount: 0, isStopped: true });
        expect(progressMock.addError).not.toHaveBeenCalled();
        expect(writtenLinks()).toEqual({ 1: [] });
    });

    // Bug-hunt 13 P2-4: a failed store's second attempt is a new write; once the run has ended it must not start.
    it('does not try a failed store again once stopped during its first attempt', async () => {
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20)]);
        callLlmForJsonMock.mockResolvedValue({ links: [] });
        updateChunkMetadataMock.mockImplementation(async (_, hash) => {
            if (hash === 2) {
                progressMock.setCancelHandler.mock.lastCall[0]();
                throw new Error('write failed');
            }
        });
        const result = await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true });

        // One write for the first event's empty decision, one failed attempt for the second: no retry after Stop.
        expect(updateChunkMetadataMock).toHaveBeenCalledTimes(2);
        expect(updateChunkMetadataMock.mock.calls.filter(([, hash]) => hash === 2)).toHaveLength(1);
        expect(result).toEqual({ decidedCount: 1, failedCount: 0, isStopped: true });
    });

    it('ends on an invalid model, says so once, and the batch waiting its turn on the connection never starts', async () => {
        connection.queue = fullWindowQueue();
        fetchPortableChunksMock.mockResolvedValue(Array.from({ length: 10 }, (_, i) => chunk(i + 1, (i + 1) * 10)));
        callLlmForJsonMock.mockRejectedValue(Object.assign(new Error('no such model'), { code: 'invalid_model_config' }));
        const result = await runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true, parallelCalls: 3 });

        expect(callLlmForJsonMock).toHaveBeenCalledTimes(1);
        const sentEvents = callLlmForJsonMock.mock.calls[0][0].userMessage.match(/^EVENT N\d+:/gm).length;
        expect(notifyInvalidModelMock).toHaveBeenCalledTimes(1);
        // The events of the sent batch failed with it; those of the batch left waiting stay undecided, counted neither way.
        expect(result.failedCount).toBe(sentEvents);
        expect(result.isStopped).toBe(true);
        expect(progressMock.complete).toHaveBeenCalledWith(false, expect.stringContaining('Stopped: no such model'));
    });

    it('reports a failure to read the events, and clears the Stop button', async () => {
        fetchPortableChunksMock.mockRejectedValue(new Error('read failed'));
        await expect(runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true })).rejects.toThrow('read failed');
        expect(progressMock.complete.mock.calls[0][0]).toBe(false);
        expect(progressMock.clearCancelHandler).toHaveBeenCalled();
    });

    it('refuses to start without a usable model', async () => {
        resolveLinkConfigMock.mockReturnValueOnce({ ok: false, reason: 'missing_model' });
        await expect(runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true })).rejects.toThrow('missing_model');
        expect(progressMock.show).not.toHaveBeenCalled();
    });
});

describe('runStoryLinkPass, the names first', () => {
    const named = [chunk(1, 10, { characters: ['Ilse', 'Master'] }), chunk(2, 20, { characters: ['Ilse'] }), chunk(3, 30)];
    const runPass = (options = {}) => runStoryLinkPass({ collectionId: COLLECTION, settings, shouldRelinkDecided: true, parallelCalls: 3, ...options });
    /** So many events, each with a person of its own. */
    const manyNamed = count => Array.from({ length: count }, (_, i) => chunk(i + 1, i * 10, { characters: [`Person ${i}`] }));

    beforeEach(() => {
        fetchPortableChunksMock.mockResolvedValue(named);
        callLlmForJsonMock.mockImplementation(answerNamesAndLinks);
    });

    it('sorts the names before it links any event, tells its caller in between, and sums up both', async () => {
        const onNamesSorted = vi.fn(() => expect(callsInOrder()).toEqual(['names']));
        const result = await runPass({ onNamesSorted });
        // Events 2 and 3 share one batch request; event 1 has nothing earlier and no call.
        expect(callsInOrder()).toEqual(['names', 'links']);
        expect(onNamesSorted).toHaveBeenCalledTimes(1);
        expect(savedKinds()).toEqual({ ilse: 'name', master: 'everyday_word' });
        expect(Object.keys(writtenLinks())).toEqual(['1', '2', '3']);
        expect(result).toEqual({ decidedCount: 3, failedCount: 0, isStopped: false });
        expect(progressMock.complete.mock.calls).toEqual([[true, '2 of 2 names sorted, 1 of them everyday words. 3 of 3 events decided, 0 with links, 0 failed']]);
    });

    it('shows each step on the panel with its own count, and keeps the Stop button on both', async () => {
        await runPass();
        expect(progressMock.show.mock.calls.map(([title, count, label]) => [title, count, label])).toEqual([
            ['Linking story events', 0, 'Events'], ['Sorting names', 2, 'Names'], ['Linking story events', 3, 'Events'],
        ]);
        const lastShow = progressMock.show.mock.invocationCallOrder.at(-1);
        expect(progressMock.setCancelHandler.mock.invocationCallOrder.at(-1)).toBeGreaterThan(lastShow);
    });

    it('asks about no name that has its answer, and tells its caller nothing', async () => {
        saveKinds({ ilse: 'name', master: 'name' });
        const onNamesSorted = vi.fn();
        await runPass({ onNamesSorted });
        expect(callsInOrder()).toEqual(['links']);
        expect(onNamesSorted).not.toHaveBeenCalled();
        expect(savedKinds()).toEqual({ ilse: 'name', master: 'name' });
        expect(progressMock.complete.mock.calls[0][1]).toBe('3 of 3 events decided, 0 with links, 0 failed');
    });

    it('sorts names though no event is left to link', async () => {
        fetchPortableChunksMock.mockResolvedValue(named.map(each => ({ ...each, metadata: { ...each.metadata, story_links: [] } })));
        await runPass({ shouldRelinkDecided: false });
        expect(callsInOrder()).toEqual(['names']);
        expect(savedKinds()).toEqual({ ilse: 'name', master: 'everyday_word' });
    });

    it('links every event though the names could not be sorted, and says so', async () => {
        callLlmForJsonMock.mockImplementation(async (call) => {
            if (isNameCheck(call)) throw new Error('a blip');
            const headings = [...call.userMessage.matchAll(/^EVENT N(\d+):/gm)].map(match => match[1]);
            return headings.length ? { results: headings.map(heading => ({ event: `N${heading}`, links: [] })) } : { links: [] };
        });
        const result = await runPass();
        expect(callsInOrder()).toEqual(['names', 'names', 'links']);
        expect(result).toEqual({ decidedCount: 3, failedCount: 0, isStopped: false });
        expect(savedKinds()).toBeUndefined();
        // Told as it fails, and again on the links' own count, which clears the panel.
        expect(progressMock.addError.mock.calls).toEqual([['2 names not sorted: a blip'], ['2 names not sorted: a blip']]);
        expect(progressMock.addError.mock.invocationCallOrder[1]).toBeGreaterThan(progressMock.show.mock.invocationCallOrder.at(-1));
        expect(progressMock.complete.mock.calls).toEqual([[false, '0 of 2 names sorted, 0 of them everyday words, 2 failed. 3 of 3 events decided, 0 with links, 0 failed. Press the button again to retry those.']]);
    });

    // A model that links well can be too weak for the sorting, and its chat must still get its links.
    it('links every event though every name check failed until the checks gave up', async () => {
        fetchPortableChunksMock.mockResolvedValue(manyNamed(200));
        callLlmForJsonMock.mockImplementation(async (call) => {
            if (isNameCheck(call)) return { answer: 'I cannot sort these.' };
            return { links: [] };
        });
        const result = await runPass({ settings: { ...settings, story_arc_max_tokens: 1000 } });
        const nameCalls = callsInOrder().filter(each => each === 'names').length;
        expect(nameCalls).toBeGreaterThanOrEqual(20);
        expect(nameCalls).toBeLessThan(32);
        expect(result).toEqual({ decidedCount: 200, failedCount: 0, isStopped: false });
        expect(progressMock.complete.mock.calls[0][0]).toBe(false);
        expect(progressMock.complete.mock.calls[0][1]).toContain('200 of 200 events decided');
        expect(progressMock.complete.mock.calls[0][1]).not.toContain('Stopped');
    });

    it('links nothing when the model is invalid, telling it once', async () => {
        callLlmForJsonMock.mockRejectedValue(Object.assign(new Error('no such model'), { code: 'invalid_model_config' }));
        const result = await runPass();
        expect(callsInOrder()).toEqual(['names']);
        expect(notifyInvalidModelMock).toHaveBeenCalledTimes(1);
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();
        expect(result).toEqual({ decidedCount: 0, failedCount: 0, isStopped: true });
        expect(progressMock.complete.mock.calls).toEqual([[false, expect.stringContaining('Stopped: no such model')]]);
    });

    it('links nothing once stopped while the names are sorted, and keeps the answers of the calls sent', async () => {
        callLlmForJsonMock.mockImplementation(async (call) => {
            progressMock.setCancelHandler.mock.lastCall[0]();
            return answerNamesAndLinks(call);
        });
        const result = await runPass();
        expect(callsInOrder()).toEqual(['names']);
        expect(savedKinds()).toEqual({ ilse: 'name', master: 'everyday_word' });
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();
        expect(result).toEqual({ decidedCount: 0, failedCount: 0, isStopped: true });
        expect(progressMock.complete.mock.calls).toEqual([[false, 'Stopped by you: 2 of 2 names sorted, 1 of them everyday words. 0 of 3 events decided, 0 with links, 0 failed. Press the button again to link the rest.']]);
    });

    it('asks nothing once stopped while the events are read', async () => {
        fetchPortableChunksMock.mockImplementation(async () => {
            progressMock.setCancelHandler.mock.lastCall[0]();
            return named;
        });
        const result = await runPass();
        expect(callLlmForJsonMock).not.toHaveBeenCalled();
        expect(result).toEqual({ decidedCount: 0, failedCount: 0, isStopped: true });
    });
});

describe('describeStoryLinkPass', () => {
    it('gives the cost of the names to sort, by the chat\'s own answers', async () => {
        listStoryEventsMock.mockResolvedValue([stored(1, 10, { characters: ['Ilse', 'Master'] })]);
        expect((await describeStoryLinkPass(settings)).nameCheck).toMatchObject({ isAgain: false, estimate: { nameCount: 2 } });
        saveKinds({ ilse: 'name' });
        expect((await describeStoryLinkPass(settings)).nameCheck).toMatchObject({ isAgain: false, estimate: { nameCount: 1, costUsd: expect.any(Number) } });
        saveKinds({ ilse: 'name', master: 'everyday_word' });
        expect((await describeStoryLinkPass(settings)).nameCheck).toMatchObject({ isAgain: true, estimate: { nameCount: 2 } });
        listStoryEventsMock.mockResolvedValue([stored(1, 10)]);
        expect((await describeStoryLinkPass(settings)).nameCheck).toBeNull();
    });

    it('gives the cost of all events and of the undecided ones', async () => {
        listStoryEventsMock.mockResolvedValue([stored(1, 10, { story_links: [] }), stored(2, 20), stored(3, 30)]);
        const pass = await describeStoryLinkPass(settings);
        expect(pass.coverage).toMatchObject({ totalCount: 3, decidedCount: 1 });
        expect(pass.allEstimate.eventCount).toBe(3);
        expect(pass.undecidedEstimate.eventCount).toBe(2);
        expect(pass.allEstimate.costUsd).toBeGreaterThan(pass.undecidedEstimate.costUsd);
        expect(pass.model).toBe('openai/gpt-6-luna');
        expect(pass.collectionId).toBe(COLLECTION);
        expect(pass.collectionName).toBe('Harbor Keeper');
        // A connection profile supplies its own model: the pass names that one, not the stale manual box.
        resolveLinkConfigMock.mockReturnValueOnce({
            ok: true, provider: 'connection_profile', model: 'deepseek/deepseek-v4-flash', connectionProfileId: 'p1',
        });
        const onProfile = await describeStoryLinkPass({
            ...settings, story_arc_link_provider: 'connection_profile', story_arc_link_connection_profile_id: 'p1',
        });
        expect(onProfile.model).toBe('deepseek/deepseek-v4-flash');
        expect(onProfile.allEstimate.costUsd).toBeNull();
    });

    it('reads nothing while the chat has collections and none in use, handing back the route\'s answer', async () => {
        collectionInUseMock.mockReturnValue(NONE_IN_USE);
        expect(await describeStoryLinkPass(settings)).toEqual({
            problem: 'No collection is in use in this chat, so StoryArc has no events or links here.',
            noneInUse: NONE_IN_USE,
        });
        expect(listStoryEventsMock).not.toHaveBeenCalled();
    });

    // On GPT-6 Luna, a whole pass cost what this price gives, within 0.1%.
    it('prices input at the cache-write rate when the model has one', async () => {
        listStoryEventsMock.mockResolvedValue([stored(1, 10)]);
        vi.stubGlobal('fetch', vi.fn(async () => ({
            ok: true,
            json: async () => ({ data: [{ id: 'openai/gpt-6-luna', pricing: { prompt: '0.0000001', completion: '0.0000005', input_cache_write: '0.000000125' } }] }),
        })));
        const pass = await describeStoryLinkPass(settings);
        expect(pass.allEstimate.costUsd).toBeCloseTo(1810 * 0.000000125 + 320 * 0.0000005, 9);
    });

    it('shows tokens without a price when the price cannot be read, and warns', async () => {
        listStoryEventsMock.mockResolvedValue([stored(1, 10)]);
        vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
        const pass = await describeStoryLinkPass(settings);
        expect(pass.allEstimate.costUsd).toBeNull();
        expect(logWarnMock).toHaveBeenCalled();
    });

    it('does not read a price for another provider', async () => {
        listStoryEventsMock.mockResolvedValue([stored(1, 10)]);
        const pass = await describeStoryLinkPass({ ...settings, story_arc_link_provider: 'vllm' });
        expect(pass.allEstimate.costUsd).toBeNull();
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('names what is missing', async () => {
        expect((await describeStoryLinkPass({ ...settings, vector_backend: 'standard' })).problem).toContain('Qdrant');
        collectionInUseMock.mockReturnValueOnce({ collection: null, reason: 'no-collection', collections: [], lockedElsewhere: [] });
        expect((await describeStoryLinkPass(settings)).problem).toContain('no EventBase collection');
        listStoryEventsMock.mockResolvedValueOnce([stored(1, 10)]);
        resolveLinkConfigMock.mockReturnValueOnce({ ok: false, reason: 'missing_openrouter_api_key' });
        expect((await describeStoryLinkPass(settings)).problem).toContain('missing_openrouter_api_key');
        listStoryEventsMock.mockResolvedValueOnce([stored(1, 10)]);
        resolveLinkConfigMock.mockReturnValueOnce({ ok: false, reason: 'connection_profile', problem: 'StoryArc: no connection profile is chosen. Choose one on the StoryArc page.' });
        expect((await describeStoryLinkPass(settings)).problem).toBe('StoryArc: no connection profile is chosen. Choose one on the StoryArc page.');
        listStoryEventsMock.mockResolvedValueOnce(null);
        expect((await describeStoryLinkPass(settings)).problem).toContain('Could not read');
        listStoryEventsMock.mockResolvedValueOnce([]);
        expect((await describeStoryLinkPass(settings)).problem).toContain('no stored events');
    });
});

describe('readStoryLinkCoverage', () => {
    it('reports coverage', async () => {
        listStoryEventsMock.mockResolvedValueOnce([stored(1, 10, { story_links: [] })]);
        expect(await readStoryLinkCoverage(settings)).toMatchObject({ totalCount: 1, decidedCount: 1, collectionName: 'Harbor Keeper' });
    });

    it('has no links while the chat has collections and none in use, and reads nothing', async () => {
        collectionInUseMock.mockReturnValue(NONE_IN_USE);
        expect(await readStoryLinkCoverage(settings)).toEqual({ problem: 'No collection is in use in this chat, so StoryArc has no events or links here.' });
        expect(listStoryEventsMock).not.toHaveBeenCalled();
    });

    // A chat with 1,400 linked events must not read as empty because one listing failed.
    it('tells a failed listing from a chat with nothing stored', async () => {
        expect((await readStoryLinkCoverage({ ...settings, vector_backend: 'standard' })).problem).toContain('Qdrant');
        collectionInUseMock.mockReturnValueOnce({ collection: null, reason: 'no-collection', collections: [], lockedElsewhere: [] });
        expect((await readStoryLinkCoverage(settings)).problem).toContain('no EventBase collection');
        listStoryEventsMock.mockResolvedValueOnce(null);
        expect((await readStoryLinkCoverage(settings)).problem).toContain('Could not read');
        listStoryEventsMock.mockResolvedValueOnce([]);
        expect((await readStoryLinkCoverage(settings)).problem).toContain('no stored events');
    });
});

describe('linkNewStoryEvents', () => {
    const decidedOlder = [stored(1, 10, { story_links: [] }), stored(2, 20, { story_links: [] })];
    const run = (newEventIds, extra = {}) => linkNewStoryEvents({ collectionId: COLLECTION, newEventIds, settings: { ...settings, ...extra } });

    it('links a new event from its closest earlier hits, leaving out itself and later events', async () => {
        const newEvent = stored(3, 30);
        const later = stored(4, 40, { story_links: [] });
        listStoryEventsMock.mockResolvedValue([...decidedOlder, newEvent, later]);
        queryCollectionMock.mockResolvedValue({ hashes: [3, 4, 1] });
        callLlmForJsonMock.mockResolvedValue({ links: [{ id: 'E1', type: 'continues', thread: 'A' }] });
        await run(['id3']);
        expect(queryCollectionMock.mock.calls[0].slice(0, 2)).toEqual([COLLECTION, newEvent.text]);
        const { userMessage } = callLlmForJsonMock.mock.calls[0][0];
        expect(userMessage).toContain('(message 10)');
        expect(userMessage).toContain('(message 20)');
        expect(userMessage).not.toContain('(message 40)');
        expect(writtenLinks()).toEqual({ 3: [{ event_id: 'id1', type: 'continues', thread: 'A' }] });
    });

    // An event whose calls failed stays undecided; without this, only Regenerate links ever tried it again.
    it('also decides older events left undecided, earliest first, at most 5 a run', async () => {
        const decided = Array.from({ length: 70 }, (_, i) => stored(i + 1, (i + 1) * 10, { story_links: [] }));
        const undecided = Array.from({ length: 7 }, (_, i) => stored(200 + i, 1000 + i * 10));
        listStoryEventsMock.mockResolvedValue([...decided, ...undecided, stored(300, 5000)]);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        await run(['id300']);
        expect(Object.keys(writtenLinks()).map(Number).sort((a, b) => a - b)).toEqual([200, 201, 202, 203, 204, 300]);
    });

    it('does not decide twice an event a run still under way is deciding', async () => {
        const events = [...Array.from({ length: 20 }, (_, i) => stored(i + 1, (i + 1) * 10, { story_links: [] })), stored(50, 500)];
        listStoryEventsMock.mockImplementation(async () => events.map(item => ({ ...item })));
        updateChunkMetadataMock.mockImplementation(async (_, hash, metadata) => { Object.assign(events.find(item => item._hash === hash), metadata); });
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        let answerFirst;
        callLlmForJsonMock.mockImplementationOnce(() => new Promise(resolve => { answerFirst = () => resolve({ links: [] }); }));
        const first = run(['id50']);
        await vi.waitFor(() => expect(callLlmForJsonMock).toHaveBeenCalledTimes(1));
        events.push(stored(51, 510));
        const second = run(['id51']);
        await new Promise(resolve => setTimeout(resolve, 20));
        answerFirst();
        await Promise.all([first, second]);
        expect(updateChunkMetadataMock.mock.calls.map(([, hash]) => hash)).toEqual([50, 51]);
    });

    it('finds the earlier event nearest one left undecided, however many later events are nearer', async () => {
        const events = [
            ...Array.from({ length: 30 }, (_, i) => stored(i + 1, i + 1, { story_links: [] })), stored(100, 100),
            ...Array.from({ length: 60 }, (_, i) => stored(200 + i, 200 + i, { story_links: [] })), stored(300, 5000),
        ];
        listStoryEventsMock.mockResolvedValue(events);
        const ranking = [...Array.from({ length: 60 }, (_, i) => 200 + i), 7];
        queryCollectionMock.mockImplementation(async (_, text, topK) => ({ hashes: ranking.slice(0, topK) }));
        await run(['id300']);
        const asked = callLlmForJsonMock.mock.calls.map(([call]) => call.userMessage).find(message => message.includes('event 100'));
        expect(asked).toContain('(message 7)');
    });

    it('searches for link candidates with no similarity threshold, whatever the ChatHistory page sets', async () => {
        listStoryEventsMock.mockResolvedValue([...decidedOlder, stored(3, 30)]);
        queryCollectionMock.mockResolvedValue({ hashes: [1, 2], metadata: [{ score: 0.1 }, { score: 0.2 }] });
        await run(['id3'], { eventbase_score_threshold: 0.6, score_threshold: 0.25 });
        expect(queryCollectionMock.mock.calls[0][3].score_threshold).toBe(0);
    });

    it('decides a new event with nothing earlier with no call and no search', async () => {
        listStoryEventsMock.mockResolvedValue([...decidedOlder, stored(3, 5)]);
        await run(['id3']);
        expect(queryCollectionMock).not.toHaveBeenCalled();
        expect(callLlmForJsonMock).not.toHaveBeenCalled();
        expect(writtenLinks()).toEqual({ 3: [] });
    });

    // A chat's first read, New collection and Start over: a whole chat's links are paid for only from Regenerate
    // links, which shows the cost first.
    it('waits for the button in a collection with no older event, however few its new events', async () => {
        const firstRead = Array.from({ length: 12 }, (_, i) => stored(i + 1, (i + 1) * 10));
        listStoryEventsMock.mockResolvedValue(firstRead);
        await run(firstRead.map(item => item.event_id));
        expect(queryCollectionMock).not.toHaveBeenCalled();
        expect(callLlmForJsonMock).not.toHaveBeenCalled();
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();
        expect(globalThis.toastr.info).not.toHaveBeenCalled();
    });

    // A chat that never had a link pass would otherwise pay on every reply for links nothing can walk yet.
    it('waits for the button when older events were never linked', async () => {
        listStoryEventsMock.mockResolvedValue([stored(1, 10), stored(2, 20), stored(3, 30)]);
        await run(['id3']);
        expect(callLlmForJsonMock).not.toHaveBeenCalled();
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();
    });

    // A large import must show its cost first.
    it('leaves a large batch for the button, and says so', async () => {
        await run(Array.from({ length: 51 }, (_, i) => `id${i}`));
        expect(listStoryEventsMock).not.toHaveBeenCalled();
        expect(globalThis.toastr.info.mock.calls[0][0]).toContain('51 new events');
    });

    it('does nothing when StoryArc mode is not active', async () => {
        await run(['id1'], { story_arc_mode_enabled: false });
        await run(['id1'], { vector_backend: 'standard' });
        await run([]);
        expect(listStoryEventsMock).not.toHaveBeenCalled();
    });

    it('never throws, leaves a failed event undecided and warns', async () => {
        listStoryEventsMock.mockResolvedValue([...decidedOlder, stored(3, 30)]);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        callLlmForJsonMock.mockRejectedValue(new Error('model down'));
        await expect(run(['id3'])).resolves.toBeUndefined();
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();
        expect(logWarnMock).toHaveBeenCalled();
    });

    // Nobody can stop this step by hand, so a dead endpoint must not fail every event.
    it('stops after a run of failures, says so, and leaves the rest undecided', async () => {
        const newEvents = Array.from({ length: 50 }, (_, i) => stored(100 + i, 100 + i));
        listStoryEventsMock.mockResolvedValue([...decidedOlder, ...newEvents]);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        callLlmForJsonMock.mockRejectedValue(new Error('endpoint down'));
        await run(newEvents.map(item => item.event_id));
        expect(callLlmForJsonMock.mock.calls.length).toBeLessThan(40);
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();
        expect(logWarnMock.mock.lastCall[0]).toContain('linking stopped');
    });

    it('counts a failed search as a failed event', async () => {
        listStoryEventsMock.mockResolvedValue([...decidedOlder, stored(3, 30)]);
        queryCollectionMock.mockRejectedValue(new Error('search failed'));
        await run(['id3']);
        expect(callLlmForJsonMock).not.toHaveBeenCalled();
        expect(logWarnMock.mock.lastCall[0]).toContain('1 of 1 events');
    });

    // Bug-hunt 13 P2-6: the candidates search carried no signal, so a search in flight when a parallel batch ends
    // the run (here an invalid model) was not cancelled, and its late answer fed a store after abandon.
    it('hands the run signal to the candidates search, and stores nothing when the run ends during it', async () => {
        const newEvents = Array.from({ length: 12 }, (_, i) => stored(100 + i, 100 + i));
        listStoryEventsMock.mockResolvedValue([...decidedOlder, ...newEvents]);
        const firstText = newEvents[0].text;
        let releaseSearch;
        queryCollectionMock.mockImplementation((_, text) => (
            text === firstText
                ? new Promise(resolve => { releaseSearch = () => resolve({ hashes: [1] }); })
                : Promise.resolve({ hashes: [1] })
        ));
        callLlmForJsonMock.mockRejectedValue(Object.assign(new Error('no such model'), { code: 'invalid_model_config' }));

        const running = run(newEvents.map(item => item.event_id));
        await vi.waitFor(() => expect(queryCollectionMock.mock.calls.some(([, text]) => text === firstText)).toBe(true));
        await vi.waitFor(() => expect(callLlmForJsonMock).toHaveBeenCalled());
        const callsAtEnd = callLlmForJsonMock.mock.calls.length;
        releaseSearch();
        await running;

        const searchCall = queryCollectionMock.mock.calls.find(([, text]) => text === firstText);
        expect(searchCall[5]?.signal).toBeInstanceOf(AbortSignal);
        expect(searchCall[5].signal.aborted).toBe(true);
        expect(callLlmForJsonMock.mock.calls.length).toBe(callsAtEnd);
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();
    });

    it('tells the player about an invalid model', async () => {
        listStoryEventsMock.mockResolvedValue([...decidedOlder, stored(3, 30)]);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        callLlmForJsonMock.mockRejectedValue(Object.assign(new Error('no such model'), { code: 'invalid_model_config' }));
        await run(['id3']);
        expect(notifyInvalidModelMock).toHaveBeenCalledWith('no such model');
    });

    it('sorts the new events\' new names after their links, in a collection that has had a check', async () => {
        saveKinds({ ilse: 'name' });
        listStoryEventsMock.mockResolvedValue([...decidedOlder, stored(3, 30, { characters: ['Ilse', 'Odile', 'Master'] })]);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        callLlmForJsonMock.mockImplementation(answerNamesAndLinks);
        await run(['id3']);
        expect(callsInOrder()).toEqual(['links', 'names']);
        expect(savedKinds()).toEqual({ ilse: 'name', odile: 'name', master: 'everyday_word' });
        expect(progressMock.show).not.toHaveBeenCalled();
    });

    it('sorts them where no link pass has run too, as Sort names only leaves a collection', async () => {
        saveKinds({ ilse: 'name' });
        listStoryEventsMock.mockResolvedValue([stored(1, 10), stored(2, 20), stored(3, 30, { characters: ['Odile'] })]);
        callLlmForJsonMock.mockImplementation(answerNamesAndLinks);
        await run(['id3']);
        expect(callsInOrder()).toEqual(['names']);
        expect(savedKinds()).toEqual({ ilse: 'name', odile: 'name' });
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();
    });

    it('sorts no name in a collection that never had a check', async () => {
        listStoryEventsMock.mockResolvedValue([...decidedOlder, stored(3, 30, { characters: ['Odile'] })]);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        callLlmForJsonMock.mockImplementation(answerNamesAndLinks);
        await run(['id3']);
        expect(callsInOrder()).toEqual(['links']);
    });

    it('sorts no name once an invalid model ended the links', async () => {
        saveKinds({ ilse: 'name' });
        listStoryEventsMock.mockResolvedValue([...decidedOlder, stored(3, 30, { characters: ['Odile'] })]);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        callLlmForJsonMock.mockRejectedValue(Object.assign(new Error('no such model'), { code: 'invalid_model_config' }));
        await run(['id3']);
        expect(callsInOrder()).toEqual(['links']);
        expect(notifyInvalidModelMock).toHaveBeenCalledTimes(1);
    });

    it('warns when the link model is not set, and when listing throws', async () => {
        resolveLinkConfigMock.mockReturnValueOnce({ ok: false, reason: 'missing_model' });
        await run(['id1']);
        expect(logWarnMock.mock.calls[0][0]).toContain('missing_model');
        listStoryEventsMock.mockRejectedValueOnce(new Error('boom'));
        await expect(run(['id1'])).resolves.toBeUndefined();
        expect(logWarnMock.mock.calls[1][1].message).toBe('boom');
    });

    // The vectors were just stored with the new events: reusing them spares one embedding of each event's text.
    it('reuses the vectors just stored for the new events, in one list request, without embedding their text', async () => {
        const modelSettings = { ...settings, embedding_provider: 'openrouter', embedding_openrouter_model: 'openai/text-embedding-3-large' };
        const newEvents = [stored(3, 30), stored(4, 40)];
        listStoryEventsMock.mockResolvedValue([...decidedOlder, ...newEvents]);
        listChunksMock.mockResolvedValue({
            items: [
                { hash: 3, vector: [0.6, 0.8], metadata: { embeddingSource: 'openrouter', embeddingModel: 'openai/text-embedding-3-large' } },
                { hash: 4, vector: [0, 1], metadata: { embeddingSource: 'openrouter', embeddingModel: 'openai/text-embedding-3-large' } },
            ],
        });
        queryCollectionMock.mockResolvedValue({ hashes: [1, 2], metadata: [{ score: 0.8 }, { score: 0.4 }] });
        callLlmForJsonMock.mockResolvedValue({ results: [{ event: 'N1', links: [] }, { event: 'N2', links: [] }] });

        await linkNewStoryEvents({ collectionId: COLLECTION, newEventIds: ['id3', 'id4'], settings: modelSettings });

        expect(listChunksMock).toHaveBeenCalledTimes(1);
        expect(listChunksMock.mock.calls[0][0]).toBe(COLLECTION);
        expect(listChunksMock.mock.calls[0][2]).toMatchObject({ hashes: [3, 4], includeVectors: true, limit: 2 });
        const callFor3 = queryCollectionMock.mock.calls.find(([, text]) => text === newEvents[0].text);
        const callFor4 = queryCollectionMock.mock.calls.find(([, text]) => text === newEvents[1].text);
        expect(callFor3[1]).toBe(newEvents[0].text); // the text still goes for the sparse/BM25 leg
        expect(callFor3[3].score_threshold).toBe(0);
        expect(callFor3[4]).toEqual([0.6, 0.8]);
        expect(callFor4[4]).toEqual([0, 1]);
        expect(writtenLinks()).toEqual({ 3: [], 4: [] });
    });

    it('searches from the text when a new event has no stored vector, as before', async () => {
        const newEvent = stored(3, 30);
        listStoryEventsMock.mockResolvedValue([...decidedOlder, newEvent]);
        listChunksMock.mockResolvedValue({ items: [{ hash: 3, metadata: {} }] });
        queryCollectionMock.mockResolvedValue({ hashes: [1] });

        await run(['id3']);

        expect(listChunksMock).toHaveBeenCalledTimes(1);
        expect(queryCollectionMock.mock.calls[0][1]).toBe(newEvent.text);
        expect(queryCollectionMock.mock.calls[0][4]).toBeNull();
        expect(writtenLinks()).toEqual({ 3: [] });
    });

    it('searches from the text when the stored vectors cannot be read, and still links the event', async () => {
        const newEvent = stored(3, 30);
        listStoryEventsMock.mockResolvedValue([...decidedOlder, newEvent]);
        listChunksMock.mockRejectedValue(new Error('list failed'));
        queryCollectionMock.mockResolvedValue({ hashes: [1] });

        await run(['id3']);

        expect(queryCollectionMock.mock.calls[0][4]).toBeNull();
        expect(logWarnMock).toHaveBeenCalledWith(
            expect.stringContaining('Could not read the new events\' stored vectors'),
            expect.objectContaining({ message: 'list failed' }),
        );
        expect(writtenLinks()).toEqual({ 3: [] });
    });

    it('searches from the text when a stored vector came from another embedding model', async () => {
        const modelSettings = { ...settings, embedding_provider: 'openrouter', embedding_openrouter_model: 'openai/text-embedding-3-large' };
        const newEvent = stored(3, 30);
        listStoryEventsMock.mockResolvedValue([...decidedOlder, newEvent]);
        listChunksMock.mockResolvedValue({
            items: [{ hash: 3, vector: [1, 0], metadata: { embeddingSource: 'openrouter', embeddingModel: 'other/embedding-model' } }],
        });
        queryCollectionMock.mockResolvedValue({ hashes: [1] });

        await linkNewStoryEvents({ collectionId: COLLECTION, newEventIds: ['id3'], settings: modelSettings });

        expect(queryCollectionMock.mock.calls[0][4]).toBeNull();
    });

    // Only the new events' vectors are read; an older undecided event keeps the text search it always had.
    it('uses the stored vector for a new event only, an older undecided event searching from its text', async () => {
        const modelSettings = { ...settings, embedding_provider: 'openrouter', embedding_openrouter_model: 'openai/text-embedding-3-large' };
        const decided = Array.from({ length: 9 }, (_, i) => stored(i + 1, (i + 1) * 10, { story_links: [] }));
        const undecided = stored(20, 100);
        const newEvent = stored(30, 200);
        listStoryEventsMock.mockResolvedValue([...decided, undecided, newEvent]);
        listChunksMock.mockResolvedValue({
            items: [{ hash: 30, vector: [0.5, 0.5], metadata: { embeddingSource: 'openrouter', embeddingModel: 'openai/text-embedding-3-large' } }],
        });
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        callLlmForJsonMock.mockResolvedValue({ results: [{ event: 'N1', links: [] }, { event: 'N2', links: [] }] });

        await linkNewStoryEvents({ collectionId: COLLECTION, newEventIds: ['id30'], settings: modelSettings });

        expect(listChunksMock.mock.calls[0][2].hashes).toEqual([30]);
        const olderCall = queryCollectionMock.mock.calls.find(([, text]) => text === undecided.text);
        const newCall = queryCollectionMock.mock.calls.find(([, text]) => text === newEvent.text);
        expect(olderCall[4]).toBeNull();
        expect(newCall[4]).toEqual([0.5, 0.5]);
        expect(writtenLinks()).toEqual({ 20: [], 30: [] });
    });

    // The stored vector changes which embedding runs, not what the link model is asked: same prompt, same order.
    it('keeps the candidates and their order the same whether the stored vector or the text was searched', async () => {
        const newEvent = stored(3, 30);
        listStoryEventsMock.mockResolvedValue([...decidedOlder, newEvent]);
        queryCollectionMock.mockResolvedValue({ hashes: [2, 1], metadata: [{ score: 0.2 }, { score: 0.1 }] });

        await run(['id3']);
        const withoutStoredVector = callLlmForJsonMock.mock.calls[0][0].userMessage;

        callLlmForJsonMock.mockClear();
        listChunksMock.mockResolvedValue({ items: [{ hash: 3, vector: [0.6, 0.8], metadata: {} }] });
        await run(['id3']);
        const withStoredVector = callLlmForJsonMock.mock.calls[0][0].userMessage;

        expect(queryCollectionMock.mock.calls[1][4]).toEqual([0.6, 0.8]);
        expect(withStoredVector).toBe(withoutStoredVector);
    });

    // R6 shadow: the signals are logged and nothing is skipped; the call goes out and its answer is stored.
    it('logs R6 wouldSkip for a weak new event and still sends the call and stores its links', async () => {
        const newEvent = stored(3, 30);
        listStoryEventsMock.mockResolvedValue([...decidedOlder, newEvent]);
        queryCollectionMock.mockResolvedValue({ hashes: [1, 2], metadata: [{ score: 0.2 }, { score: 0.1 }] });

        await run(['id3']);

        expect(callLlmForJsonMock).toHaveBeenCalledTimes(1);
        expect(writtenLinks()).toEqual({ 3: [] });
        const shadowLine = logVerboseMock.mock.calls.map(([line]) => line).find(line => typeof line === 'string' && line.includes('R6 shadow'));
        expect(shadowLine).toBe(
            '[VectFox-StoryArc] R6 shadow — message 30: candidates=2 maxSimilarity=0.200 sharedNames=0 recentContinuity=false '
            + 'wouldSkip=true (logged only; the call is not skipped)',
        );
    });

    // A batch's refused key fails every event the same way; a refused request (400) still lets each event try once.
    it('stops at once on a refused key in the new-event batch, with one call for five events', async () => {
        const newEvents = Array.from({ length: 5 }, (_, i) => stored(100 + i, 100 + i));
        listStoryEventsMock.mockResolvedValue([...decidedOlder, ...newEvents]);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        callLlmForJsonMock.mockRejectedValue(new Error('StoryArc links: OpenRouter HTTP 401: Unauthorized'));

        await run(newEvents.map(item => item.event_id));

        expect(callLlmForJsonMock).toHaveBeenCalledTimes(1);
        expect(notifyInvalidModelMock).toHaveBeenCalledWith('StoryArc links: OpenRouter HTTP 401: Unauthorized');
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();
        expect(logWarnMock.mock.lastCall[0]).toContain('linking stopped');
    });

    it('tries a refused 400 batch once, then each event once, instead of retrying every call', async () => {
        const newEvents = Array.from({ length: 5 }, (_, i) => stored(100 + i, 100 + i));
        listStoryEventsMock.mockResolvedValue([...decidedOlder, ...newEvents]);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        callLlmForJsonMock.mockRejectedValue(new Error('StoryArc links: OpenRouter HTTP 400: Bad Request'));

        await run(newEvents.map(item => item.event_id));

        // One batch attempt (not two) plus one single-event attempt per event (not two each): 6 calls, not 12.
        expect(callLlmForJsonMock).toHaveBeenCalledTimes(6);
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();
        expect(notifyInvalidModelMock).not.toHaveBeenCalled();
        expect(logWarnMock.mock.lastCall[0]).toContain('5 of 5 events were not linked');
    });
});

describe('linkNewStoryEvents with Auto-link new events', () => {
    const autoSettings = { ...settings, story_arc_auto_link: true };
    const runAuto = (newEventIds, extra = {}) => linkNewStoryEvents({
        collectionId: COLLECTION, newEventIds, settings: { ...autoSettings, ...extra },
    });

    it('links a new chat\'s first events without waiting for Regenerate links', async () => {
        listStoryEventsMock.mockResolvedValue([stored(1, 10), stored(2, 20)]);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        callLlmForJsonMock.mockResolvedValue({ links: [{ id: 'E1', type: 'continues', thread: 'A' }] });

        await runAuto(['id1', 'id2']);

        expect(writtenLinks()).toEqual({ 1: [], 2: [{ event_id: 'id1', type: 'continues', thread: 'A' }] });
        expect(progressMock.show).not.toHaveBeenCalled();
    });

    it('links every undecided event in a small backlog, not only the newest five', async () => {
        const backlog = Array.from({ length: 10 }, (_, i) => stored(i + 1, (i + 1) * 10));
        listStoryEventsMock.mockResolvedValue([...backlog, stored(100, 1000)]);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        callLlmForJsonMock.mockResolvedValue({ links: [] });

        await runAuto(['id100']);

        expect(Object.keys(writtenLinks())).toHaveLength(11);
        expect(progressMock.show).not.toHaveBeenCalled();
    });

    it('runs a full pass with its cost shown when more than 50 events are undecided', async () => {
        const events = Array.from({ length: 60 }, (_, i) => stored(i + 1, (i + 1) * 10));
        listStoryEventsMock.mockResolvedValue(events);
        fetchPortableChunksMock.mockResolvedValue(events.map(event => chunk(event._hash, event.source_window_start)));
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        callLlmForJsonMock.mockResolvedValue({ links: [] });

        await runAuto(['id60']);

        expect(progressMock.show.mock.calls.some(([title]) => title === 'Linking story events')).toBe(true);
        expect(globalThis.toastr.info).toHaveBeenCalled();
        expect(globalThis.toastr.info.mock.calls[0][0]).toContain('automatically');
        expect(updateChunkMetadataMock).toHaveBeenCalledTimes(60);
        expect(writtenLinks()[1]).toEqual([]);
    });

    it('runs the automatic full pass with as many events at once as the saved Events at once says', async () => {
        const events = Array.from({ length: 60 }, (_, i) => stored(i + 1, (i + 1) * 10));
        listStoryEventsMock.mockResolvedValue(events);
        fetchPortableChunksMock.mockResolvedValue(events.map(event => chunk(event._hash, event.source_window_start)));
        const counters = { active: 0, max: 0 };
        callLlmForJsonMock.mockImplementation(async ({ userMessage }) => {
            counters.active++;
            counters.max = Math.max(counters.max, counters.active);
            await new Promise(resolve => setTimeout(resolve, 5));
            counters.active--;
            const headings = [...userMessage.matchAll(/EVENT N(\d+):/g)].map(match => match[1]);
            return headings.length ? { results: headings.map(heading => ({ event: `N${heading}`, links: [] })) } : { links: [] };
        });

        await runAuto(['id60'], { story_arc_link_parallel_calls: 6 });

        expect(counters.max).toBe(6);
        expect(updateChunkMetadataMock).toHaveBeenCalledTimes(60);
    });

    it('links a small automatic backlog one at a time when Events at once is 1', async () => {
        const events = Array.from({ length: 11 }, (_, i) => stored(i + 1, (i + 1) * 10));
        listStoryEventsMock.mockResolvedValue(events);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        const counters = { active: 0, max: 0 };
        callLlmForJsonMock.mockImplementation(async ({ userMessage }) => {
            counters.active++;
            counters.max = Math.max(counters.max, counters.active);
            await new Promise(resolve => setTimeout(resolve, 5));
            counters.active--;
            const headings = [...userMessage.matchAll(/EVENT N(\d+):/g)].map(match => match[1]);
            return headings.length ? { results: headings.map(heading => ({ event: `N${heading}`, links: [] })) } : { links: [] };
        });

        await runAuto(['id11'], { story_arc_link_parallel_calls: 1 });

        expect(counters.max).toBe(1);
        expect(updateChunkMetadataMock).toHaveBeenCalledTimes(11);
    });
});

describe('linkNewStoryEvents after a failed or stopped automatic step', () => {
    const autoSettings = { ...settings, story_arc_auto_link: true };
    let now;
    let nowSpy;

    beforeEach(() => {
        now = 1_700_000_000_000;
        nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
    });
    afterEach(() => {
        nowSpy.mockRestore();
    });

    const runOn = (collectionId, newEventIds, extra = {}) => linkNewStoryEvents({
        collectionId, newEventIds, settings: { ...autoSettings, ...extra },
    });
    /** Answers a batch request with one empty decision per event, and a single request with no links. */
    const answerEmptyLinks = async ({ userMessage }) => {
        const headings = [...userMessage.matchAll(/EVENT N(\d+):/g)].map(match => match[1]);
        return headings.length
            ? { results: headings.map(heading => ({ event: `N${heading}`, links: [] })) }
            : { links: [] };
    };
    const chunksOf = events => events.map(event => chunk(event._hash, event.source_window_start));
    const invalidModel = () => Object.assign(new Error('No such model'), { code: 'invalid_model_config' });

    // Bug EB-01: a full pass that failed on every call used to be paid for again on the next read, after every message.
    it('waits after a full pass stopped on an invalid model, then tries again and clears the wait on success', async () => {
        const collectionId = 'vf_eventbase_auto_retry_full';
        const events = Array.from({ length: 60 }, (_, i) => stored(i + 1, (i + 1) * 10));
        listStoryEventsMock.mockResolvedValue(events);
        fetchPortableChunksMock.mockResolvedValue(chunksOf(events));
        callLlmForJsonMock.mockRejectedValue(invalidModel());

        await runOn(collectionId, ['id60']);

        expect(progressMock.show.mock.calls.some(([title]) => title === 'Linking story events')).toBe(true);
        expect(globalThis.toastr.info).toHaveBeenCalledTimes(1);
        const callsAfterFailure = callLlmForJsonMock.mock.calls.length;
        expect(callsAfterFailure).toBeGreaterThan(0);

        // A new read that stores an event does not start the failed pass again right away.
        events.push(stored(61, 610));
        await runOn(collectionId, ['id61']);
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(1);
        expect(callLlmForJsonMock).toHaveBeenCalledTimes(callsAfterFailure);
        expect(globalThis.toastr.info).toHaveBeenCalledTimes(1);

        // After the wait, automatic linking tries again, and a clean pass clears the wait for the next read.
        now += 60 * 1000 + 1;
        callLlmForJsonMock.mockReset().mockImplementation(answerEmptyLinks);
        await runOn(collectionId, ['id61']);
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(2);
        expect(updateChunkMetadataMock).toHaveBeenCalled();

        events.push(stored(62, 620));
        await runOn(collectionId, ['id62']);
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(3);
    });

    // EB-01: stopping the open automatic pass must not be undone by the next read's link step.
    it('remembers the player\'s Stop of the automatic pass, then resumes after the wait', async () => {
        connection.queue = fullWindowQueue();
        const collectionId = 'vf_eventbase_auto_retry_stop';
        const events = Array.from({ length: 60 }, (_, i) => stored(i + 1, (i + 1) * 10));
        listStoryEventsMock.mockResolvedValue(events);
        fetchPortableChunksMock.mockResolvedValue(chunksOf(events));
        let stopped = false;
        callLlmForJsonMock.mockImplementation(async ({ userMessage }) => {
            if (!stopped) {
                stopped = true;
                progressMock.setCancelHandler.mock.lastCall[0]();
            }
            return answerEmptyLinks({ userMessage });
        });

        await runOn(collectionId, ['id60']);
        expect(progressMock.complete).toHaveBeenCalledWith(false, expect.stringContaining('Stopped by you'));
        const callsAfterStop = callLlmForJsonMock.mock.calls.length;
        expect(callsAfterStop).toBeGreaterThan(0);

        events.push(stored(61, 610));
        await runOn(collectionId, ['id61']);
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(1);
        expect(callLlmForJsonMock).toHaveBeenCalledTimes(callsAfterStop);

        now += 60 * 1000 + 1;
        connection.queue = new CallQueue();
        callLlmForJsonMock.mockReset().mockImplementation(answerEmptyLinks);
        await runOn(collectionId, ['id61']);
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(2);
        expect(updateChunkMetadataMock).toHaveBeenCalled();
    });

    // EB-01: the background retry of a small backlog failed entirely on every call; the next read waits as well.
    it('waits after a small backlog that failed entirely, then retries it after the wait', async () => {
        const collectionId = 'vf_eventbase_auto_retry_small';
        const events = [stored(1, 10, { story_links: [] }), stored(2, 20, { story_links: [] }), stored(3, 30)];
        listStoryEventsMock.mockResolvedValue(events);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        callLlmForJsonMock.mockRejectedValue(new Error('connection refused'));

        await runOn(collectionId, ['id3']);
        expect(progressMock.show).not.toHaveBeenCalled();
        // Two attempts for the one-event batch, then two for its single-event retry.
        expect(callLlmForJsonMock).toHaveBeenCalledTimes(4);
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();

        await runOn(collectionId, ['id3']);
        expect(listStoryEventsMock).toHaveBeenCalledTimes(1);
        expect(callLlmForJsonMock).toHaveBeenCalledTimes(4);

        now += 60 * 1000 + 1;
        callLlmForJsonMock.mockReset().mockResolvedValue({ links: [] });
        await runOn(collectionId, ['id3']);
        expect(listStoryEventsMock).toHaveBeenCalledTimes(2);
        expect(writtenLinks()).toEqual({ 3: [] });
    });

    // EB-01: each failure in a row waits twice as long as the one before.
    it('doubles the wait after each automatic failure in a row', async () => {
        const collectionId = 'vf_eventbase_auto_retry_backoff';
        const events = Array.from({ length: 60 }, (_, i) => stored(i + 1, (i + 1) * 10));
        listStoryEventsMock.mockResolvedValue(events);
        fetchPortableChunksMock.mockResolvedValue(chunksOf(events));
        callLlmForJsonMock.mockRejectedValue(invalidModel());

        await runOn(collectionId, ['id60']);
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(1);

        // Still within the first 60 s wait.
        now += 30 * 1000;
        events.push(stored(61, 610));
        await runOn(collectionId, ['id61']);
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(1);

        // The second try fails too, so the next wait is 120 s.
        now += 30 * 1000 + 1;
        await runOn(collectionId, ['id61']);
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(2);
        now += 60 * 1000;
        await runOn(collectionId, ['id61']);
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(2);
        now += 60 * 1000 + 1;
        await runOn(collectionId, ['id61']);
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(3);
    });

    // The StoryArc tab's Regenerate links is the player's own retry, so it runs despite the wait and clears it.
    it('lets a manual pass run despite the wait and clears it', async () => {
        const collectionId = 'vf_eventbase_auto_retry_manual';
        const events = [stored(1, 10, { story_links: [] }), stored(2, 20, { story_links: [] }), stored(3, 30)];
        listStoryEventsMock.mockResolvedValue(events);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        callLlmForJsonMock.mockRejectedValue(new Error('connection refused'));

        await runOn(collectionId, ['id3']);
        expect(callLlmForJsonMock).toHaveBeenCalledTimes(4);

        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10, { story_links: [] }), chunk(2, 20, { story_links: [] }), chunk(3, 30)]);
        callLlmForJsonMock.mockReset().mockResolvedValue({ links: [] });
        await runStoryLinkPass({ collectionId, settings: autoSettings, shouldRelinkDecided: false });
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(1);
        expect(writtenLinks()).toEqual({ 3: [] });

        // A clean automatic read works again immediately.
        listStoryEventsMock.mockResolvedValue([
            stored(1, 10, { story_links: [] }), stored(2, 20, { story_links: [] }), stored(3, 30, { story_links: [] }), stored(4, 40),
        ]);
        updateChunkMetadataMock.mockClear();
        await runOn(collectionId, ['id4']);
        expect(writtenLinks()).toEqual({ 4: [] });
    });
});

describe('autoLinkFirstPass', () => {
    const autoSettings = { ...settings, story_arc_auto_link: true };
    const useCollection = (collectionId) => collectionInUseMock.mockReturnValue({
        collection: { collectionId, registryKey: `qdrant:${collectionId}`, name: 'Auto First' },
        reason: null, collections: [], lockedElsewhere: [],
    });

    it('starts a collection\'s first pass, once, with its cost shown', async () => {
        useCollection('vf_eventbase_auto_first');
        listStoryEventsMock.mockResolvedValue([stored(1, 10), stored(2, 20)]);
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20)]);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });

        const result = await autoLinkFirstPass(autoSettings);

        expect(result.started).toBe(true);
        expect(progressMock.show.mock.calls.some(([title]) => title === 'Linking story events')).toBe(true);
        expect(globalThis.toastr.info.mock.calls[0][0]).toContain('automatically');
        expect(updateChunkMetadataMock).toHaveBeenCalled();
        expect((await autoLinkFirstPass(autoSettings)).started).toBe(false);
    });

    it('does nothing when Auto-link new events is off, or the collection already has a decided event', async () => {
        useCollection('vf_eventbase_auto_off');
        listStoryEventsMock.mockResolvedValue([stored(1, 10)]);
        expect((await autoLinkFirstPass({ ...autoSettings, story_arc_auto_link: false })).started).toBe(false);

        useCollection('vf_eventbase_auto_decided');
        listStoryEventsMock.mockResolvedValue([stored(1, 10, { story_links: [] })]);
        expect((await autoLinkFirstPass(autoSettings)).started).toBe(false);
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();
    });

    it('starts the first pass with the saved Events at once when the caller names none', async () => {
        useCollection('vf_eventbase_auto_parallel');
        const events = Array.from({ length: 16 }, (_, i) => stored(i + 1, (i + 1) * 10));
        listStoryEventsMock.mockResolvedValue(events);
        fetchPortableChunksMock.mockResolvedValue(events.map(event => chunk(event._hash, event.source_window_start)));
        const counters = { active: 0, max: 0 };
        callLlmForJsonMock.mockImplementation(async ({ userMessage }) => {
            counters.active++;
            counters.max = Math.max(counters.max, counters.active);
            await new Promise(resolve => setTimeout(resolve, 5));
            counters.active--;
            const headings = [...userMessage.matchAll(/EVENT N(\d+):/g)].map(match => match[1]);
            return headings.length ? { results: headings.map(heading => ({ event: `N${heading}`, links: [] })) } : { links: [] };
        });

        const result = await autoLinkFirstPass({ ...autoSettings, story_arc_link_parallel_calls: 6 });

        expect(result.started).toBe(true);
        expect(counters.max).toBe(4);
        expect(updateChunkMetadataMock).toHaveBeenCalledTimes(16);
    });
});

describe('linkEventsReadAgain', () => {
    const STEP_TITLES = { newEvents: 'Reading again, step 2 of 3: linking new events', movedLinks: 'Reading again, step 3 of 3: deciding moved links again' };
    const readAgainLinks = (options = {}) => linkEventsReadAgain({
        collectionId: COLLECTION, newEventIds: ['id2', 'id3'], eventIdsWithMovedLinks: ['id4'], settings,
        signal: new AbortController().signal, stepTitles: STEP_TITLES, ...options,
    });

    beforeEach(() => {
        // Event 1 before the stretch, 2 and 3 its new events, 4 after it with a link moved off a replaced event, and 5
        // after it with links that never went into it.
        fetchPortableChunksMock.mockResolvedValue([
            chunk(5, 50, { story_links: [{ event_id: 'id1', type: 'continues', thread: '' }] }),
            chunk(4, 40, { story_links: [{ event_id: 'id2', type: 'continues', thread: '' }] }),
            chunk(3, 30),
            chunk(2, 20),
            chunk(1, 10, { story_links: [] }),
        ]);
    });

    it('links every new event, then decides again the event whose links moved, the new events among its candidates, each step on the panel with its own count', async () => {
        callLlmForJsonMock.mockResolvedValueOnce({ results: [{ event: 'N1', links: [] }, { event: 'N2', links: [] }] });
        const tallies = await readAgainLinks();

        // The two new events share one batch request; the moved-links event is its own request.
        expect(callLlmForJsonMock).toHaveBeenCalledTimes(2);
        const askedAbout = callLlmForJsonMock.mock.calls.flatMap(([call]) =>
            [...call.userMessage.matchAll(/NEW:\n\(message (\d+)\)/g)].map(match => `(message ${match[1]})`));
        expect(askedAbout).toEqual(['(message 20)', '(message 30)', '(message 40)']);
        const movedCall = callLlmForJsonMock.mock.calls[1][0].userMessage;
        expect(movedCall).toContain('(message 20)');
        expect(movedCall).toContain('(message 30)');
        expect(Object.keys(writtenLinks()).sort()).toEqual(['2', '3', '4']);
        expect(progressMock.show.mock.calls).toEqual([
            [STEP_TITLES.newEvents, 2, 'Events', { unitLabel: 'Events' }],
            [STEP_TITLES.movedLinks, 1, 'Events', { unitLabel: 'Events' }],
        ]);
        expect(progressMock.updateEmbeddingProgress).toHaveBeenLastCalledWith(1, 1);
        expect(progressMock.complete).not.toHaveBeenCalled();
        expect(tallies).toMatchObject({
            newEvents: { total: 2, finishedCount: 2, failedCount: 0, stopReason: '' },
            movedLinks: { total: 1, finishedCount: 1, failedCount: 0, stopReason: '' },
        });
    });

    it('drives each link step through the panel handle show returns and hands it to the reading\'s sink', async () => {
        const handles = [0, 1].map(() => (
            { addError: vi.fn(), updateEmbeddingProgress: vi.fn(), updateProgress: vi.fn(), complete: vi.fn() }
        ));
        progressMock.show.mockReturnValueOnce(handles[0]).mockReturnValueOnce(handles[1]);
        const progressSink = { onPanel: vi.fn() };
        callLlmForJsonMock.mockResolvedValueOnce({ results: [{ event: 'N1', links: [] }, { event: 'N2', links: [] }] });
        callLlmForJsonMock.mockResolvedValueOnce({ links: [] });

        await readAgainLinks({ progressSink });

        expect(progressSink.panel).toBe(handles[1]);
        expect(progressSink.onPanel).toHaveBeenCalledWith(handles[0]);
        expect(progressSink.onPanel).toHaveBeenLastCalledWith(handles[1]);
        expect(handles[0].updateEmbeddingProgress).toHaveBeenLastCalledWith(2, 2);
        expect(handles[1].updateEmbeddingProgress).toHaveBeenLastCalledWith(1, 1);
        expect(progressMock.updateEmbeddingProgress).not.toHaveBeenCalled();
    });

    it('decides nothing once stopped, leaving every event for the StoryArc tab', async () => {
        const tallies = await readAgainLinks({ signal: AbortSignal.abort() });

        expect(callLlmForJsonMock).not.toHaveBeenCalled();
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();
        expect(tallies).toMatchObject({ newEvents: { total: 2, finishedCount: 0 }, movedLinks: { total: 1, finishedCount: 0 } });
    });

    it('ends with the reading\'s Stop: the batch already sent is stored, and the moved links are left', async () => {
        connection.queue = fullWindowQueue();
        const reading = new AbortController();
        callLlmForJsonMock.mockImplementationOnce(async () => {
            reading.abort();
            return { results: [{ event: 'N1', links: [] }, { event: 'N2', links: [] }] };
        });

        const tallies = await readAgainLinks({ signal: reading.signal });

        // The two new events share the one request sent; the moved-links step never starts.
        expect(callLlmForJsonMock).toHaveBeenCalledTimes(1);
        expect(Object.keys(writtenLinks()).sort()).toEqual(['2', '3']);
        expect(tallies).toMatchObject({ newEvents: { total: 2, finishedCount: 2, failedCount: 0 }, movedLinks: { total: 1, finishedCount: 0 } });
        expect(progressMock.addError).not.toHaveBeenCalled();
    });

    it('leaves the moved links undone once an invalid model stops the new events, and says so', async () => {
        callLlmForJsonMock.mockRejectedValue(Object.assign(new Error('No such model'), { code: 'invalid_model_config' }));

        const tallies = await readAgainLinks();

        expect(notifyInvalidModelMock).toHaveBeenCalledWith('No such model');
        expect(tallies.newEvents.stopReason).toBe('No such model');
        expect(tallies.movedLinks).toMatchObject({ total: 1, finishedCount: 0 });
        expect(progressMock.show).toHaveBeenCalledTimes(1);
    });

    it('sorts the new events\' new names last, and not those of the events whose links moved', async () => {
        saveKinds({ ilse: 'name' });
        fetchPortableChunksMock.mockResolvedValue([
            chunk(1, 10, { story_links: [], characters: ['Bram'] }), chunk(2, 20, { characters: ['Ilse', 'Odile'] }), chunk(3, 30), chunk(4, 40, { characters: ['Corin'] }),
        ]);
        callLlmForJsonMock.mockImplementation(answerNamesAndLinks);
        await readAgainLinks();
        expect(callsInOrder()).toEqual(['links', 'links', 'names']);
        expect(savedKinds()).toEqual({ ilse: 'name', odile: 'name' });
    });

    it('sorts no name once the reading is stopped', async () => {
        saveKinds({ ilse: 'name' });
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10, { story_links: [] }), chunk(2, 20, { characters: ['Odile'] })]);
        const reading = new AbortController();
        callLlmForJsonMock.mockImplementation(async () => {
            reading.abort();
            return { links: [] };
        });
        await readAgainLinks({ signal: reading.signal });
        expect(callsInOrder()).toEqual(['links']);
    });

    it('throws before reading anything when the link model is not ready', async () => {
        resolveLinkConfigMock.mockReturnValue({ ok: false, reason: 'no model', problem: 'Choose the StoryArc link model first.' });

        await expect(readAgainLinks()).rejects.toThrow('Choose the StoryArc link model first.');
        expect(fetchPortableChunksMock).not.toHaveBeenCalled();
    });
});

describe('links files and deleting links', () => {
    const link = { event_id: 'id1', type: 'continues', thread: 'A' };
    const linked = [stored(1, 10, { story_links: [] }), stored(2, 20, { story_links: [link] })];
    const collection = { id: 'vf_eventbase_other', name: 'Other chat' };
    const writesFor = (count) => Array.from({ length: count }, (_, i) => ({ event: stored(i + 1, (i + 1) * 10), links: [link] }));

    it('makes a file from the collection it is given, with no LLM call', async () => {
        listStoryEventsMock.mockResolvedValue(linked);
        const file = await buildCollectionLinksFile(collection, settings);
        expect(listStoryEventsMock).toHaveBeenCalledWith(collection.id, settings);
        expect(file.collection).toEqual(collection);
        expect(file.events).toEqual([{ event_id: 'id1', story_links: [] }, { event_id: 'id2', story_links: [link] }]);
        expect(callLlmForJsonMock).not.toHaveBeenCalled();
    });

    it('fails loudly when the events cannot be read', async () => {
        listStoryEventsMock.mockResolvedValue(null);
        await expect(buildCollectionLinksFile(collection, settings)).rejects.toThrow('Could not read');
        const file = { type: 'vectfox-story-links', events: [] };
        await expect(planStoryLinksImport(file, collection.id, settings)).rejects.toThrow('Could not read');
    });

    it('plans an import without writing anything', async () => {
        listStoryEventsMock.mockResolvedValue(linked);
        const file = await buildCollectionLinksFile(collection, settings);
        const plan = await planStoryLinksImport(file, collection.id, settings);
        expect(plan.writes.map(write => write.event._hash)).toEqual([1, 2]);
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();
    });

    it('refuses the wrong kind of file before reading the collection', async () => {
        await expect(planStoryLinksImport({ chunks: [] }, collection.id, settings)).rejects.toThrow('not a StoryArc links file');
        expect(listStoryEventsMock).not.toHaveBeenCalled();
    });

    it('stores only the links, on each event\'s own point', async () => {
        const result = await writeImportedStoryLinks(writesFor(3), collection.id, settings);
        expect(result).toEqual({ writtenCount: 3, failedCount: 0, isStopped: false });
        expect(updateChunkMetadataMock.mock.calls).toEqual([1, 2, 3].map(hash => [collection.id, hash, { story_links: [link] }, settings]));
        expect(callLlmForJsonMock).not.toHaveBeenCalled();
        expect(progressMock.complete).toHaveBeenCalledWith(true, expect.stringContaining('3 of 3 events written'));
        expect(progressMock.clearCancelHandler).toHaveBeenCalled();
    });

    it('waits to store links while a text edit of the collection\'s events holds it', async () => {
        let endEdit;
        const edit = inTextEditTurn(collection.id, () => new Promise(resolve => { endEdit = resolve; }));
        const settle = () => new Promise(resolve => setTimeout(resolve, 0));
        // The edit holds the collection once it has started.
        await settle();
        expect(endEdit).toBeTypeOf('function');
        const written = writeImportedStoryLinks(writesFor(1), collection.id, settings);
        await settle();
        const callsWhileHeld = updateChunkMetadataMock.mock.calls.length;
        endEdit();
        expect(callsWhileHeld).toBe(0);
        await edit;
        expect(await written).toEqual({ writtenCount: 1, failedCount: 0, isStopped: false });
        expect(updateChunkMetadataMock.mock.calls).toEqual([[collection.id, 1, { story_links: [link] }, settings]]);
    });

    it('tries a failed write again', async () => {
        updateChunkMetadataMock.mockRejectedValueOnce(new Error('a blip'));
        const result = await writeImportedStoryLinks(writesFor(1), collection.id, settings);
        expect(result).toEqual({ writtenCount: 1, failedCount: 0, isStopped: false });
        expect(updateChunkMetadataMock).toHaveBeenCalledTimes(2);
    });

    // The same P2-4 guard on the import/delete/move writes, which share _tryTwice and their own run.
    it('does not try a failed write again once stopped during its first attempt', async () => {
        let attempts = 0;
        updateChunkMetadataMock.mockImplementation(async () => {
            attempts++;
            if (attempts === 1) {
                progressMock.setCancelHandler.mock.lastCall[0]();
                throw new Error('write failed');
            }
        });
        const result = await writeImportedStoryLinks(writesFor(1), COLLECTION, settings);
        expect(updateChunkMetadataMock).toHaveBeenCalledTimes(1);
        expect(result).toEqual({ writtenCount: 0, failedCount: 0, isStopped: true });
    });

    it('keeps going past an event that fails, and says so', async () => {
        updateChunkMetadataMock.mockImplementation(async (_, hash) => {
            if (hash === 1) throw new Error('refused');
        });
        const result = await writeImportedStoryLinks(writesFor(3), collection.id, settings);
        expect(result).toEqual({ writtenCount: 2, failedCount: 1, isStopped: false });
        expect(progressMock.addError).toHaveBeenCalledWith('Message 10: refused');
        expect(progressMock.complete).toHaveBeenCalledWith(false, expect.stringContaining('Import the file again'));
    });

    it('stops when asked, keeping what it wrote', async () => {
        updateChunkMetadataMock.mockImplementation(async () => {
            progressMock.setCancelHandler.mock.lastCall[0]();
        });
        const result = await writeImportedStoryLinks(writesFor(20), collection.id, settings);
        expect(result).toEqual({ writtenCount: 1, failedCount: 0, isStopped: true });
        expect(progressMock.complete).toHaveBeenCalledWith(false, expect.stringContaining('Stopped by you'));
    });

    it('stops after a run of failures', async () => {
        updateChunkMetadataMock.mockRejectedValue(new Error('the server is down'));
        const result = await writeImportedStoryLinks(writesFor(60), collection.id, settings);
        expect(result.isStopped).toBe(true);
        expect(result.writtenCount).toBe(0);
        expect(result.failedCount).toBeLessThan(60);
        expect(progressMock.complete).toHaveBeenCalledWith(false, expect.stringContaining('failed in a row'));
    });

    it('plans a delete of the decided events only, without writing anything', async () => {
        listStoryEventsMock.mockResolvedValue([...linked, stored(3, 30)]);
        const writes = await planStoryLinksDelete(collection.id, settings);
        expect(listStoryEventsMock).toHaveBeenCalledWith(collection.id, settings);
        expect(writes.map(write => write.event._hash)).toEqual([1, 2]);
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();
        listStoryEventsMock.mockResolvedValue(null);
        await expect(planStoryLinksDelete(collection.id, settings)).rejects.toThrow('Could not read');
    });

    it('deletes only the links, on each event\'s own point, with no LLM call', async () => {
        listStoryEventsMock.mockResolvedValue(linked);
        const result = await deleteStoryLinks(await planStoryLinksDelete(collection.id, settings), collection.id, settings);
        expect(result).toEqual({ writtenCount: 2, failedCount: 0, isStopped: false });
        expect(updateChunkMetadataMock.mock.calls).toEqual([1, 2].map(hash => [collection.id, hash, { story_links: null }, settings]));
        expect(callLlmForJsonMock).not.toHaveBeenCalled();
        expect(progressMock.show).toHaveBeenCalledWith('Deleting StoryArc links', 2, 'Events', { unitLabel: 'Events' });
        expect(progressMock.complete).toHaveBeenCalledWith(true, expect.stringContaining('2 of 2 events cleared'));
    });

    it('says how to finish a delete that did not clear every event', async () => {
        updateChunkMetadataMock.mockImplementation(async (_, hash) => {
            if (hash === 1) throw new Error('refused');
        });
        const writes = writesFor(3).map(write => ({ ...write, links: null }));
        const result = await deleteStoryLinks(writes, collection.id, settings);
        expect(result).toEqual({ writtenCount: 2, failedCount: 1, isStopped: false });
        expect(progressMock.complete).toHaveBeenCalledWith(false, expect.stringContaining('Press Delete links again to retry those'));
    });
});

describe('links work in one turn per collection', () => {
    const link = { event_id: 'id1', type: 'continues', thread: 'Imported' };
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));

    // Bug EB-02: the pass decided event 2 empty, the import wrote its link meanwhile, and the pass's late store erased it.
    it('stores an import after a pass already queued, so the pass\'s late empty decision cannot overwrite it', async () => {
        const collectionId = 'vf_eventbase_turn_import';
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20)]);
        let answerPass;
        callLlmForJsonMock.mockImplementationOnce(() => new Promise(resolve => { answerPass = resolve; }));
        const pass = runStoryLinkPass({ collectionId, settings, shouldRelinkDecided: true });
        await vi.waitFor(() => expect(callLlmForJsonMock).toHaveBeenCalledTimes(1));

        const importing = writeImportedStoryLinks([{ event: stored(2, 20), links: [link] }], collectionId, settings);
        await settle();
        // The import waits its turn: the pass has not decided event 2 yet, and nothing was written for the import.
        expect(updateChunkMetadataMock.mock.calls.some(([, hash]) => hash === 2)).toBe(false);

        answerPass({ links: [] });
        const [passResult, importResult] = await Promise.all([pass, importing]);
        expect(passResult).toEqual({ decidedCount: 2, failedCount: 0, isStopped: false });
        expect(importResult).toEqual({ writtenCount: 1, failedCount: 0, isStopped: false });
        // Event 2 was written empty by the pass, then with the imported link: the imported link stays.
        expect(updateChunkMetadataMock.mock.calls.filter(([, hash]) => hash === 2).map(([, , metadata]) => metadata.story_links))
            .toEqual([[], [link]]);
        expect(writtenLinks()[2]).toEqual([link]);
    });

    it('starts a pass only after an import already queued, so it reads the links the import wrote', async () => {
        const collectionId = 'vf_eventbase_turn_pass';
        let releaseWrite;
        updateChunkMetadataMock.mockImplementationOnce(() => new Promise(resolve => { releaseWrite = resolve; }));
        const importing = writeImportedStoryLinks([{ event: stored(2, 20), links: [link] }], collectionId, settings);
        await vi.waitFor(() => expect(updateChunkMetadataMock).toHaveBeenCalledTimes(1));

        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20, { story_links: [link] })]);
        callLlmForJsonMock.mockResolvedValue({ links: [] });
        const pass = runStoryLinkPass({ collectionId, settings, shouldRelinkDecided: false });
        await settle();
        expect(fetchPortableChunksMock).not.toHaveBeenCalled();

        releaseWrite();
        const [importResult, passResult] = await Promise.all([importing, pass]);
        expect(importResult.writtenCount).toBe(1);
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(1);
        // The imported link made event 2 decided, so only event 1 (nothing earlier) was decided by the pass.
        expect(callLlmForJsonMock).not.toHaveBeenCalled();
        expect(writtenLinks()).toEqual({ 1: [], 2: [link] });
        expect(passResult).toEqual({ decidedCount: 1, failedCount: 0, isStopped: false });
    });

    // EB-02: autoLinkFirstPass used to start a full pass in the middle of a read again, with no turn to see.
    it('holds the collection\'s turn during a read again, so the auto first pass does not start beside it', async () => {
        const collectionId = 'vf_eventbase_turn_read_again';
        const autoSettings = { ...settings, story_arc_auto_link: true };
        collectionInUseMock.mockReturnValue({
            collection: { collectionId, registryKey: `qdrant:${collectionId}`, name: 'Turn' }, reason: null, collections: [], lockedElsewhere: [],
        });
        listStoryEventsMock.mockResolvedValue([stored(1, 10), stored(2, 20)]);
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20)]);
        let answerReading;
        callLlmForJsonMock.mockImplementationOnce(() => new Promise(resolve => { answerReading = resolve; }));
        const reading = linkEventsReadAgain({
            collectionId, newEventIds: ['id1', 'id2'], eventIdsWithMovedLinks: [], settings: autoSettings,
            signal: new AbortController().signal, stepTitles: { newEvents: 'step 2', movedLinks: 'step 3' },
        });
        await vi.waitFor(() => expect(callLlmForJsonMock).toHaveBeenCalledTimes(1));

        expect((await autoLinkFirstPass(autoSettings)).started).toBe(false);
        expect(progressMock.show.mock.calls.some(([title]) => title === 'Linking story events')).toBe(false);
        expect(globalThis.toastr.info).not.toHaveBeenCalled();

        answerReading({ links: [] });
        await reading;
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(1);
    });

    // EB-02: a read again used to read, call the model and store beside a running pass.
    it('runs a read again after a pass already queued, reading events only once the pass is done', async () => {
        const collectionId = 'vf_eventbase_turn_read_again_pass';
        fetchPortableChunksMock.mockResolvedValueOnce([chunk(1, 10), chunk(2, 20)]);
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10, { story_links: [] }), chunk(2, 20, { story_links: [] })]);
        let answerPass;
        callLlmForJsonMock.mockImplementationOnce(() => new Promise(resolve => { answerPass = resolve; }));
        const pass = runStoryLinkPass({ collectionId, settings, shouldRelinkDecided: true });
        await vi.waitFor(() => expect(callLlmForJsonMock).toHaveBeenCalledTimes(1));

        let answerReading;
        callLlmForJsonMock.mockImplementationOnce(() => new Promise(resolve => { answerReading = resolve; }));
        const reading = linkEventsReadAgain({
            collectionId, newEventIds: ['id2'], eventIdsWithMovedLinks: [], settings,
            signal: new AbortController().signal, stepTitles: { newEvents: 'step 2', movedLinks: 'step 3' },
        });
        await settle();
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(1);

        answerPass({ links: [] });
        await pass;
        await vi.waitFor(() => expect(callLlmForJsonMock).toHaveBeenCalledTimes(2));
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(2);
        answerReading({ links: [] });
        await reading;
        expect(updateChunkMetadataMock.mock.calls.length).toBeGreaterThan(0);
    });

    it('starts delete and move writes only after a pass already queued', async () => {
        const collectionId = 'vf_eventbase_turn_delete_move';
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20)]);
        let answerPass;
        callLlmForJsonMock.mockImplementationOnce(() => new Promise(resolve => { answerPass = resolve; }));
        const pass = runStoryLinkPass({ collectionId, settings, shouldRelinkDecided: true });
        await vi.waitFor(() => expect(callLlmForJsonMock).toHaveBeenCalledTimes(1));
        const writesBefore = updateChunkMetadataMock.mock.calls.length;

        const deleting = deleteStoryLinks([{ event: stored(2, 20), links: null }], collectionId, settings);
        const moving = moveStoryLinks([{ event: stored(1, 10), links: [link] }], collectionId, settings);
        await settle();
        expect(updateChunkMetadataMock.mock.calls.length).toBe(writesBefore);

        answerPass({ links: [] });
        const [passResult, deleteResult, moveResult] = await Promise.all([pass, deleting, moving]);
        expect(passResult).toEqual({ decidedCount: 2, failedCount: 0, isStopped: false });
        expect(deleteResult).toEqual({ writtenCount: 1, failedCount: 0, isStopped: false });
        expect(moveResult).toEqual({ writtenCount: 1, failedCount: 0, isStopped: false });
        expect(writtenLinks()).toEqual({ 1: [link], 2: null });
    });
});

describe('automatic linking around a generation and another run\'s panel', () => {
    const autoSettings = { ...settings, story_arc_auto_link: true };
    const answerEmptyLinks = async ({ userMessage }) => {
        const headings = [...userMessage.matchAll(/EVENT N(\d+):/g)].map(match => match[1]);
        return headings.length
            ? { results: headings.map(heading => ({ event: `N${heading}`, links: [] })) }
            : { links: [] };
    };
    const fireGenerationEvent = (name) => {
        linkGeneration.isSending = false;
        for (const handler of [...(linkGeneration.listeners.get(name) ?? [])]) handler();
    };
    const fullPassEvents = () => Array.from({ length: 60 }, (_, i) => stored(i + 1, (i + 1) * 10));

    // Bug EB-05: auto-sync before a reply stored events during generation, and linking ran a full pass beside the reply.
    it('defers automatic linking while SillyTavern is generating, and runs it once the generation ends', async () => {
        const collectionId = 'vf_eventbase_generation_defer';
        const events = fullPassEvents();
        listStoryEventsMock.mockResolvedValue(events);
        fetchPortableChunksMock.mockResolvedValue(events.map(event => chunk(event._hash, event.source_window_start)));
        callLlmForJsonMock.mockImplementation(answerEmptyLinks);
        linkGeneration.isSending = true;

        await linkNewStoryEvents({ collectionId, newEventIds: ['id60'], settings: autoSettings });

        expect(listStoryEventsMock).not.toHaveBeenCalled();
        expect(fetchPortableChunksMock).not.toHaveBeenCalled();
        expect(callLlmForJsonMock).not.toHaveBeenCalled();
        expect(progressMock.show).not.toHaveBeenCalled();
        expect(globalThis.toastr.info).not.toHaveBeenCalled();
        expect(linkGeneration.listeners.get('generation_ended')?.size).toBe(1);

        fireGenerationEvent('generation_ended');
        await vi.waitFor(() => expect(progressMock.complete).toHaveBeenCalled());
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(1);
        expect(progressMock.show.mock.calls.some(([title]) => title === 'Linking story events')).toBe(true);
        expect(updateChunkMetadataMock).toHaveBeenCalledTimes(60);
        expect(linkGeneration.listeners.get('generation_ended').size).toBe(0);
    });

    it('defers a small backlog too, and links the new event after the generation stops', async () => {
        const collectionId = 'vf_eventbase_generation_small';
        listStoryEventsMock.mockResolvedValue([stored(1, 10, { story_links: [] }), stored(2, 20, { story_links: [] }), stored(3, 30)]);
        queryCollectionMock.mockResolvedValue({ hashes: [1] });
        linkGeneration.isSending = true;

        await linkNewStoryEvents({ collectionId, newEventIds: ['id3'], settings: autoSettings });
        expect(listStoryEventsMock).not.toHaveBeenCalled();
        expect(callLlmForJsonMock).not.toHaveBeenCalled();

        fireGenerationEvent('generation_stopped');
        await vi.waitFor(() => expect(writtenLinks()).toEqual({ 3: [] }));
        expect(listStoryEventsMock).toHaveBeenCalledTimes(1);
    });

    it('does not start the StoryArc page\'s first pass while SillyTavern is generating', async () => {
        linkGeneration.isSending = true;
        expect((await autoLinkFirstPass(autoSettings)).started).toBe(false);
        expect(listStoryEventsMock).not.toHaveBeenCalled();
    });

    // EB-05: an automatic pass must not take the panel and Stop of a run the player is watching.
    it('leaves another run\'s panel alone, and runs its full pass once that run is gone', async () => {
        const collectionId = 'vf_eventbase_panel_busy';
        const events = fullPassEvents();
        listStoryEventsMock.mockResolvedValue(events);
        fetchPortableChunksMock.mockResolvedValue(events.map(event => chunk(event._hash, event.source_window_start)));
        callLlmForJsonMock.mockImplementation(answerEmptyLinks);
        progressMock.hasActiveRun.mockReturnValue(true);

        await linkNewStoryEvents({ collectionId, newEventIds: ['id60'], settings: autoSettings });

        expect(progressMock.show).not.toHaveBeenCalled();
        expect(fetchPortableChunksMock).not.toHaveBeenCalled();
        expect(globalThis.toastr.info).not.toHaveBeenCalled();
        expect(linkGeneration.listeners.get('generation_ended')?.size ?? 0).toBe(0);

        progressMock.hasActiveRun.mockReturnValue(false);
        await linkNewStoryEvents({ collectionId, newEventIds: ['id60'], settings: autoSettings });
        await vi.waitFor(() => expect(progressMock.complete).toHaveBeenCalled());
        expect(fetchPortableChunksMock).toHaveBeenCalledTimes(1);
        expect(progressMock.show.mock.calls.some(([title]) => title === 'Linking story events')).toBe(true);
    });

    it('resolves without a rejection when the request lists no event, or when reporting a failure itself throws', async () => {
        await expect(linkNewStoryEvents({ collectionId: COLLECTION, settings })).resolves.toBeUndefined();
        expect(listStoryEventsMock).not.toHaveBeenCalled();

        listStoryEventsMock.mockRejectedValueOnce(new Error('the collection cannot be read'));
        logWarnMock.mockImplementationOnce(() => { throw new Error('the logger broke'); });
        await expect(linkNewStoryEvents({ collectionId: COLLECTION, newEventIds: ['evt-1'], settings })).resolves.toBeUndefined();
        expect(logWarnMock).toHaveBeenCalledWith(expect.stringContaining('Linking new events failed'), expect.any(Error));
    });

    // EB-05: the pass drives the panel handle show() returns, so a run that took the panel since keeps its Stop/verdict.
    it('drives the pass through the panel handle it got, and ends if another run took the panel while events were read', async () => {
        const collectionId = 'vf_eventbase_panel_handoff';
        const handle = {
            setCancelHandler: vi.fn(), clearCancelHandler: vi.fn(), updateProgress: vi.fn(), updateEmbeddingProgress: vi.fn(),
            addError: vi.fn(), complete: vi.fn(), isCurrent: vi.fn(() => false),
        };
        progressMock.show.mockReturnValueOnce(handle);
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10), chunk(2, 20)]);
        callLlmForJsonMock.mockResolvedValue({ links: [] });

        const result = await runStoryLinkPass({ collectionId, settings, shouldRelinkDecided: true });

        expect(handle.setCancelHandler).toHaveBeenCalledWith(expect.any(Function));
        expect(result).toEqual({ decidedCount: 0, failedCount: 0, isStopped: true });
        expect(callLlmForJsonMock).not.toHaveBeenCalled();
        expect(updateChunkMetadataMock).not.toHaveBeenCalled();
        expect(handle.complete).not.toHaveBeenCalled();
        expect(handle.clearCancelHandler).toHaveBeenCalled();
        expect(progressMock.complete).not.toHaveBeenCalled();
    });

    it('shows and completes a pass through the panel handle show returned', async () => {
        const collectionId = 'vf_eventbase_panel_handle';
        const handle = {
            setCancelHandler: vi.fn(), clearCancelHandler: vi.fn(), updateProgress: vi.fn(), updateEmbeddingProgress: vi.fn(),
            addError: vi.fn(), complete: vi.fn(), isCurrent: () => true,
        };
        progressMock.show.mockReturnValueOnce(handle).mockReturnValueOnce(handle);
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10)]);

        const result = await runStoryLinkPass({ collectionId, settings, shouldRelinkDecided: true });

        expect(result).toEqual({ decidedCount: 1, failedCount: 0, isStopped: false });
        expect(progressMock.show).toHaveBeenCalledTimes(2);
        expect(progressMock.show.mock.calls.every(([title]) => title === 'Linking story events')).toBe(true);
        expect(handle.complete).toHaveBeenCalledWith(true, '1 of 1 events decided, 0 with links, 0 failed');
        expect(progressMock.complete).not.toHaveBeenCalled();
        expect(progressMock.setCancelHandler).not.toHaveBeenCalled();
        expect(handle.clearCancelHandler).toHaveBeenCalled();
    });
});

describe('the automatic link retry wait saved in the collection pointer', () => {
    const autoSettings = { ...settings, story_arc_auto_link: true };
    let now;
    let nowSpy;

    beforeEach(() => {
        now = 1_700_000_000_000;
        nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
    });
    afterEach(() => {
        nowSpy.mockRestore();
    });

    it('is written with its retry time and survives a reload, doubles after another failure, and a manual pass clears it', async () => {
        const collectionId = 'vf_eventbase_retry_in_pointer';
        const events = Array.from({ length: 60 }, (_, i) => stored(i + 1, (i + 1) * 10));
        listStoryEventsMock.mockResolvedValue(events);
        fetchPortableChunksMock.mockResolvedValue(events.map(event => chunk(event._hash, event.source_window_start)));
        callLlmForJsonMock.mockRejectedValue(Object.assign(new Error('No such model'), { code: 'invalid_model_config' }));

        await linkNewStoryEvents({ collectionId, newEventIds: ['id60'], settings: autoSettings });
        expect(autoLinkRetryRecord.get(`qdrant:${collectionId}`)).toEqual({ failures: 1, retryAt: now + 60 * 1000 });

        // A reloaded page: a fresh module instance reads the wait from the pointer and pays for nothing yet.
        vi.resetModules();
        const reloaded = await import('../src/features/eventbase/story-arc-links.js');
        fetchPortableChunksMock.mockClear();
        await reloaded.linkNewStoryEvents({ collectionId, newEventIds: ['id61'], settings: autoSettings });
        expect(fetchPortableChunksMock).not.toHaveBeenCalled();

        // The wait over, another failed try doubles the wait from the saved count.
        now += 60 * 1000 + 1;
        await reloaded.linkNewStoryEvents({ collectionId, newEventIds: ['id61'], settings: autoSettings });
        expect(autoLinkRetryRecord.get(`qdrant:${collectionId}`)).toEqual({ failures: 2, retryAt: now + 120 * 1000 });

        // A manual pass clears the saved wait.
        const single = [stored(1, 10)];
        listStoryEventsMock.mockResolvedValue(single);
        fetchPortableChunksMock.mockResolvedValue([chunk(1, 10)]);
        callLlmForJsonMock.mockReset().mockImplementation(async ({ userMessage }) => {
            const headings = [...userMessage.matchAll(/EVENT N(\d+):/g)].map(match => match[1]);
            return headings.length ? { results: headings.map(heading => ({ event: `N${heading}`, links: [] })) } : { links: [] };
        });
        await reloaded.runStoryLinkPass({ collectionId, settings: { ...autoSettings, story_arc_auto_link: false }, shouldRelinkDecided: false });
        expect(autoLinkRetryRecord.has(`qdrant:${collectionId}`)).toBe(false);
    });

    it('is cleared by an explicit links write', async () => {
        const collectionId = 'vf_eventbase_retry_cleared_by_write';
        autoLinkRetryRecord.set(`qdrant:${collectionId}`, { failures: 1, retryAt: now + 60 * 1000 });
        updateChunkMetadataMock.mockResolvedValue({});

        await writeImportedStoryLinks([{ event: stored(1, 10), links: [] }], collectionId, settings);

        expect(autoLinkRetryRecord.has(`qdrant:${collectionId}`)).toBe(false);
    });
});
