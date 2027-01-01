/**
 * VectTauri's read-only memory tools for TauriTavern's native Agent, against a fake host: registration through
 * `window.__TAURITAVERN__.api.agent.tools.register`, both tools' reads through mocked host modules, the target rule
 * (another chat, a session, a group chat), explicit refusals, no prompt/EventBase/settings writes, and a host that is
 * absent, old, not ready or refuses a registration.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({
    // VectFox's view of the open chat, and TauriTavern's.
    settings: {},
    chatUuid: 'uuid-a',
    chatIdAnswer: { ok: true, chatId: 'uuid-a' },
    vectFoxReady: true,
    chat: [],
    storyMessages: [],
    currentRef: null,
    currentStableId: null,
    // EventBase's read routes and the EventBase reply search.
    inUse: { collection: null, reason: 'no-collection' },
    inUseError: null,
    records: [],
    listError: null,
    currentRecord: null,
    memoryFrames: null,
    preview: null,
    previewError: null,
    previews: [],
    listings: [],
    writeCalls: [],
    // Story State.
    storyState: '',
    storyStateReads: [],
    // The host's registrations, and the test doubles installed by the mocks below.
    registrations: [],
    host: null,
    log: null,
    eventbase: null,
    setExtensionPrompt: null,
    currentStoryStateText: null,
}));

vi.mock('../src/sillytavern/log.js', () => {
    host.log = { warn: vi.fn(), error: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn() };
    return { log: host.log };
});
vi.mock('../src/sillytavern/settings.js', () => ({
    extension_settings: {
        get vecttauri() {
            return host.settings;
        },
    },
}));
vi.mock('../src/sillytavern/prompt-injection.js', () => {
    host.setExtensionPrompt = vi.fn();
    return { setExtensionPrompt: host.setExtensionPrompt };
});
vi.mock('../src/shared/chat-messages.js', () => ({
    chatMessages: () => host.chat,
    storyMessages: () => host.storyMessages,
}));
vi.mock('../src/shared/collection-ids.js', () => ({
    getChatUUID: () => (typeof host.chatUuid === 'function' ? host.chatUuid() : host.chatUuid),
}));
vi.mock('../src/features/vecttauri/index.js', () => {
    host.currentStoryStateText = vi.fn((uuid, messages) => {
        host.storyStateReads.push({ uuid, messages });
        return host.storyState;
    });
    return { currentStoryStateText: host.currentStoryStateText };
});
vi.mock('../src/features/eventbase/index.js', async () => {
    const { ThreadIndex } = await vi.importActual('../src/features/eventbase/eventbase-threads-core.js');
    const { inTimelineOrder } = await vi.importActual('../src/features/eventbase/story-arc-links-core.js');
    host.eventbase = {
        collectionInUse: vi.fn(),
        listWholeStoryEvents: vi.fn(),
        currentMemory: vi.fn(),
        branchCheck: vi.fn(),
        previewEventBaseRetrieval: vi.fn(),
        // Spies for the writes a read-only tool must never call.
        writeEventFields: vi.fn((...args) => { host.writeCalls.push(['writeEventFields', args]); }),
        writeEditedFields: vi.fn((...args) => { host.writeCalls.push(['writeEditedFields', args]); }),
        writeEventText: vi.fn((...args) => { host.writeCalls.push(['writeEventText', args]); }),
        deleteEventPoints: vi.fn((...args) => { host.writeCalls.push(['deleteEventPoints', args]); }),
        runEventBaseRetrieval: vi.fn((...args) => { host.writeCalls.push(['runEventBaseRetrieval', args]); }),
        clearInterceptorPrompts: vi.fn((...args) => { host.writeCalls.push(['clearInterceptorPrompts', args]); }),
    };
    return {
        ...host.eventbase,
        ThreadIndex,
        inTimelineOrder,
        NOT_IN_USE_REASON: {
            NO_CHAT: 'no-chat',
            NO_COLLECTION: 'no-collection',
            NONE_IN_USE: 'none-in-use',
            SEVERAL_IN_USE: 'several-in-use',
            OTHER_BACKEND: 'other-backend',
        },
    };
});

const { registerAgentTools, initializeAgentTools } = await import('../src/features/agent-tools/agent-tools.js');
const { AGENT_TOOL_IDS, AGENT_TOOL_NAMES, agentToolDefinitions } = await import('../src/features/agent-tools/agent-tools-core.js');
// The mock factories run when their modules are first imported. The tools load EventBase and VectTauri lazily inside a
// call, so import them once here to create the spies before the tests set their implementations.
await import('../src/features/eventbase/index.js');
await import('../src/features/vecttauri/index.js');
// The mock runs when the module is imported. The tools never import prompt injection; the spy still catches a future
// edit that starts writing to the prompt.
await import('../src/sillytavern/prompt-injection.js');

/** The default fake TauriTavern host: ready, Agent tools, and a current-chat handle for the target rule. */
function defaultHostObject() {
    return {
        ready: Promise.resolve(),
        api: {
            agent: {
                tools: {
                    register: vi.fn(async (definition, execute) => {
                        host.registrations.push({ definition, execute });
                    }),
                },
            },
            chat: {
                current: {
                    ref: vi.fn(() => host.currentRef),
                    handle: vi.fn(async () => ({ stableId: async () => host.currentStableId })),
                },
            },
        },
    };
}

function installHost(hostObject) {
    host.host = hostObject;
    globalThis.window = { __TAURITAVERN__: hostObject };
}

function installVectFox() {
    globalThis.VectFox = {
        isReady: () => host.vectFoxReady,
        chat: {
            getChatId: () => (typeof host.chatIdAnswer === 'function' ? host.chatIdAnswer() : host.chatIdAnswer),
        },
    };
}

function chatContext(overrides = {}) {
    const stable = typeof host.chatUuid === 'string' ? host.chatUuid : 'uuid-a';
    return {
        runId: 'run-1',
        invocationId: 'inv-1',
        callId: 'call-1',
        target: { kind: 'chat', stableChatId: stable, chatRef: { kind: 'character', characterId: 'Mira', fileName: 'Mira' } },
        signal: new AbortController().signal,
        attachImage: vi.fn(),
        ...overrides,
    };
}

/** Registers the tools with the current fake host and returns them by name. */
async function registeredTools() {
    const result = await registerAgentTools();
    const tools = Object.fromEntries(host.registrations.map(({ definition, execute }) => [definition.name, { definition, execute }]));
    return { result, tools };
}

beforeEach(() => {
    vi.clearAllMocks();
    host.settings = { story_state_enabled: true, eventbase_branch_isolation: false };
    host.chatUuid = 'uuid-a';
    host.chatIdAnswer = { ok: true, chatId: 'uuid-a' };
    host.vectFoxReady = true;
    host.chat = [{ is_user: true, mes: 'Where is the compass?' }];
    host.storyMessages = [{ is_user: true, mes: 'Where is the compass?' }];
    host.currentRef = null;
    host.currentStableId = null;
    host.inUse = { collection: { collectionId: 'col-1', registryKey: 'qdrant:col-1', isPaused: false }, reason: null };
    host.inUseError = null;
    host.records = [];
    host.listError = null;
    host.currentRecord = null;
    host.memoryFrames = null;
    host.preview = {
        injectionText: '<VectFoxMemory>INJECTED BLOCK</VectFoxMemory>',
        events: [],
        failureMessage: '',
        lockedCollectionsCount: 1,
        archiveCollectionsCount: 0,
    };
    host.previewError = null;
    host.previews = [];
    host.listings = [];
    host.writeCalls = [];
    host.storyState = '';
    host.storyStateReads = [];
    host.registrations = [];
    host.eventbase.collectionInUse.mockImplementation(() => {
        if (host.inUseError) throw host.inUseError;
        return host.inUse;
    });
    host.eventbase.listWholeStoryEvents.mockImplementation(async (collectionId, settings, signal) => {
        host.listings.push({ collectionId, settings, signal });
        if (host.listError) throw host.listError;
        return host.records;
    });
    host.eventbase.currentMemory.mockImplementation((messages, frames) => {
        host.memoryFrames = frames;
        return host.currentRecord ?? (() => true);
    });
    host.eventbase.branchCheck.mockImplementation(() => host.currentRecord ?? (() => true));
    host.eventbase.previewEventBaseRetrieval.mockImplementation(async (params) => {
        host.previews.push(params);
        if (host.previewError) throw host.previewError;
        return host.preview;
    });
    installHost(defaultHostObject());
    installVectFox();
});

afterEach(() => {
    delete globalThis.window;
    delete globalThis.VectFox;
    delete globalThis.__TAURITAVERN__;
    delete globalThis.__TAURITAVERN_MAIN_READY__;
});

describe('registration with TauriTavern', () => {
    it('registers both tools once the host is ready, with chat-only contexts and valid definitions', async () => {
        const { result, tools } = await registeredTools();
        const expected = agentToolDefinitions();

        expect(result).toEqual({ registered: 2, failed: [] });
        expect(host.host.api.agent.tools.register).toHaveBeenCalledTimes(2);
        expect(Object.keys(tools)).toEqual([AGENT_TOOL_NAMES.searchMemory, AGENT_TOOL_NAMES.whereWereWe]);
        expect(host.registrations.map(({ definition }) => definition)).toEqual(expected);
        for (const { definition } of host.registrations) {
            expect(definition.extensionId).toBe('vecttauri');
            expect(definition.contexts).toEqual(['chat']);
            expect(definition.enabled).toBe(true);
            expect(definition.description.trim().length).toBeGreaterThan(0);
            expect(definition.inputSchema).toMatchObject({ type: 'object' });
            expect(Object.values(definition.inputSchema.properties).length).toBeGreaterThan(0);
        }
        expect(host.registrations.map(({ definition }) => definition.name)).toEqual([AGENT_TOOL_NAMES.searchMemory, AGENT_TOOL_NAMES.whereWereWe]);
        expect(host.log.lifecycle).toHaveBeenCalledWith(expect.stringContaining(AGENT_TOOL_IDS.searchMemory));
        expect(host.log.lifecycle).toHaveBeenCalledWith(expect.stringContaining(AGENT_TOOL_IDS.whereWereWe));
        // Registration reads nothing.
        expect(host.eventbase.collectionInUse).not.toHaveBeenCalled();
        expect(host.eventbase.listWholeStoryEvents).not.toHaveBeenCalled();
        expect(host.eventbase.previewEventBaseRetrieval).not.toHaveBeenCalled();
    });

    it('waits for host.ready, and falls back to __TAURITAVERN_MAIN_READY__ when it is absent', async () => {
        let resolveReady;
        const ready = new Promise(resolve => { resolveReady = resolve; });
        const hostObject = defaultHostObject();
        hostObject.ready = ready;
        installHost(hostObject);

        const pending = registerAgentTools();
        await Promise.resolve();
        expect(hostObject.api.agent.tools.register).not.toHaveBeenCalled();
        resolveReady();
        await pending;
        expect(hostObject.api.agent.tools.register).toHaveBeenCalledTimes(2);

        const fallback = defaultHostObject();
        delete fallback.ready;
        installHost(fallback);
        let resolveMain;
        globalThis.window.__TAURITAVERN_MAIN_READY__ = new Promise(resolve => { resolveMain = resolve; });
        const pendingMain = registerAgentTools();
        await Promise.resolve();
        expect(fallback.api.agent.tools.register).not.toHaveBeenCalled();
        resolveMain();
        await pendingMain;
        expect(fallback.api.agent.tools.register).toHaveBeenCalledTimes(2);
    });

    it('does nothing and does not throw on SillyTavern or an older host without the Agent tools API', async () => {
        delete globalThis.window;
        delete globalThis.__TAURITAVERN__;
        await expect(registerAgentTools()).resolves.toMatchObject({ registered: 0, skipped: 'no-host' });
        expect(host.log.verbose).toHaveBeenCalledWith(expect.stringContaining('host is unavailable'));

        host.log.verbose.mockClear();
        installHost({ ready: Promise.resolve(), api: {} });
        await expect(registerAgentTools()).resolves.toMatchObject({ registered: 0, skipped: 'no-register-api' });
        expect(host.log.verbose).toHaveBeenCalledWith(expect.stringContaining('no api.agent.tools.register'));
        expect(host.log.warn).not.toHaveBeenCalled();
    });

    it('logs a host readiness rejection and does not throw', async () => {
        const error = new Error('host not ready');
        const hostObject = defaultHostObject();
        hostObject.ready = Promise.reject(error);
        installHost(hostObject);

        await expect(registerAgentTools()).resolves.toMatchObject({ registered: 0, skipped: 'host-not-ready' });
        expect(hostObject.api.agent.tools.register).not.toHaveBeenCalled();
        expect(host.log.warn).toHaveBeenCalledWith('VectFox agent tools: TauriTavern readiness failed, so no tools were registered:', error);
    });

    it('logs a refused registration and still tries the other tool', async () => {
        const hostObject = defaultHostObject();
        let calls = 0;
        hostObject.api.agent.tools.register.mockImplementation(async (definition, execute) => {
            calls += 1;
            if (calls === 1) throw new Error('extension.tool_already_registered');
            host.registrations.push({ definition, execute });
        });
        installHost(hostObject);

        await expect(registerAgentTools()).resolves.toEqual({ registered: 1, failed: [AGENT_TOOL_NAMES.searchMemory] });
        expect(hostObject.api.agent.tools.register).toHaveBeenCalledTimes(2);
        expect(host.log.warn).toHaveBeenCalledWith(
            `VectFox agent tools: TauriTavern refused to register ${AGENT_TOOL_IDS.searchMemory}:`,
            expect.any(Error),
        );
        expect(host.log.lifecycle).toHaveBeenCalledWith(expect.stringContaining('registered 1 read-only memory tool'));
    });

    it('registers once when initialized twice', async () => {
        const first = initializeAgentTools();
        const second = initializeAgentTools();
        expect(second).toBe(first);
        await expect(first).resolves.toEqual({ registered: 2, failed: [] });
        await initializeAgentTools();
        expect(host.host.api.agent.tools.register).toHaveBeenCalledTimes(2);
        expect(host.registrations.map(({ definition }) => definition.name)).toEqual([
            AGENT_TOOL_NAMES.searchMemory, AGENT_TOOL_NAMES.whereWereWe,
        ]);
    });
});

describe('where_were_we', () => {
    it('reads the stored events, open threads and Story State locally, with no model, embedding or write', async () => {
        host.records = [
            { event_id: 'e1', event_type: 'discovery', summary: 'Found the compass', importance: 7, source_window_end: 2, DateTime: '2026-01-01T10:00:00Z', open_threads: ['Find the map'] },
            { event_id: 'e2', event_type: 'promise_or_oath', text: '[promise_or_oath] Promised to return it', importance: 9, source_window_end: 4, open_threads: ['Pay the debt'] },
            { event_id: 'e3', event_type: 'other', summary: 'On another branch', source_window_end: 6, open_threads: ['Ghost thread'] },
        ];
        host.currentRecord = event => event.event_id !== 'e3';
        host.storyState = 'At the gate.\nThe tide is rising.';
        const { tools } = await registeredTools();
        const before = structuredClone(host.settings);

        const result = await tools[AGENT_TOOL_NAMES.whereWereWe].execute({ limit: 10, threadLimit: 12 }, chatContext());

        expect(result).toEqual({
            ok: true,
            chatId: 'uuid-a',
            collectionId: 'col-1',
            isPaused: false,
            events: [
                { eventId: 'e1', summary: 'Found the compass', eventType: 'discovery', importance: 7, when: 'msg 2 · 2026-01-01T10:00:00Z' },
                { eventId: 'e2', summary: 'Promised to return it', eventType: 'promise_or_oath', importance: 9, when: 'msg 4' },
            ],
            threads: ['Pay the debt', 'Find the map'],
            hiddenEventCount: 1,
            storyState: 'At the gate.\nThe tide is rising.',
        });
        expect(host.eventbase.collectionInUse).toHaveBeenCalledWith(host.settings);
        expect(host.listings).toEqual([{ collectionId: 'col-1', settings: host.settings, signal: expect.any(AbortSignal) }]);
        expect(host.eventbase.branchCheck).toHaveBeenCalledWith(host.storyMessages);
        expect(host.currentStoryStateText).toHaveBeenCalledWith('uuid-a', host.storyMessages);
        // Local only: the reply search, which spends embedding and model calls, is never asked.
        expect(host.previews).toEqual([]);
        expect(host.eventbase.previewEventBaseRetrieval).not.toHaveBeenCalled();
        expect(host.eventbase.runEventBaseRetrieval).not.toHaveBeenCalled();
        expect(host.writeCalls).toEqual([]);
        expect(host.setExtensionPrompt).not.toHaveBeenCalled();
        expect(host.settings).toEqual(before);
    });

    it('reports a paused collection while still returning what it holds', async () => {
        host.records = [{ event_id: 'e1', summary: 'Found the compass', source_window_end: 2 }];
        host.inUse.collection.isPaused = true;
        const { tools } = await registeredTools();

        expect(await tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext())).toMatchObject({
            ok: true, isPaused: true, events: [{ eventId: 'e1', summary: 'Found the compass' }],
        });
    });

    it('omits Story State when the setting is off, and uses currentMemory with no Story State in a branch-isolated chat', async () => {
        host.records = [{ event_id: 'e1', summary: 'Found the compass', source_window_end: 2 }];
        const { tools } = await registeredTools();

        host.settings.story_state_enabled = false;
        const off = await tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext());
        expect(host.currentStoryStateText).not.toHaveBeenCalled();
        expect('storyState' in off).toBe(false);

        host.settings.eventbase_branch_isolation = true;
        host.eventbase.branchCheck.mockClear();
        host.currentStoryStateText.mockClear();
        const isolated = await tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext());
        expect(host.eventbase.currentMemory).toHaveBeenCalledWith(host.storyMessages, ['qdrant:col-1', 'col-1']);
        expect(host.memoryFrames).toEqual(['qdrant:col-1', 'col-1']);
        expect(host.eventbase.branchCheck).not.toHaveBeenCalled();
        expect(host.currentStoryStateText).not.toHaveBeenCalled();
        expect('storyState' in isolated).toBe(false);
    });

    it('explains no collection, another backend and an unreadable listing', async () => {
        const { tools } = await registeredTools();

        host.inUse = { collection: null, reason: 'none-in-use' };
        expect(await tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext())).toMatchObject({
            ok: false, reason: 'no-collection', message: expect.stringContaining('AutoSync'),
        });
        expect(host.listings).toEqual([]);

        host.inUse = { collection: null, reason: 'other-backend' };
        expect(await tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext())).toMatchObject({
            ok: false, reason: 'backend-unsupported', message: expect.stringContaining('another vector backend'),
        });
        expect(host.listings).toEqual([]);

        host.inUse = { collection: { collectionId: 'col-1', registryKey: 'qdrant:col-1' }, reason: null };
        host.records = null;
        expect(await tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext())).toMatchObject({
            ok: false, reason: 'read-failed', message: expect.stringContaining('could not be listed in full'),
        });

        host.listError = new Error('Qdrant down');
        expect(await tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext())).toMatchObject({
            ok: false, reason: 'read-failed',
        });
        expect(host.log.warn).toHaveBeenCalledWith(
            'VectFox agent tools: could not list the events of col-1:', host.listError,
        );
    });
});

describe('search_memory', () => {
    it('runs the EventBase reply search and returns a bounded compact list, never the injected block', async () => {
        host.preview = {
            injectionText: '<VectFoxMemory>Mira hid the compass under the pier.</VectFoxMemory>',
            events: [
                {
                    event_id: 'evt-1', event_type: 'discovery', text: '[discovery] Mira hid the compass under the pier.\nCAUSE: A debt.',
                    importance: 8, DateTime: '2026-01-02T10:00:00Z', source_window_end: 12, _finalScore: 0.91234,
                },
                { event_id: 'evt-2', event_type: 'promise_or_oath', summary: 'Promised to return it', importance: 9, source_window_end: 14, _finalScore: 0.8 },
                { event_id: 'evt-3', event_type: 'other', summary: 'Unrelated', importance: 3, source_window_end: 2, _finalScore: 0.1 },
            ],
            failureMessage: '',
            lockedCollectionsCount: 1,
            archiveCollectionsCount: 0,
        };
        const { tools } = await registeredTools();
        const before = structuredClone(host.settings);

        const result = await tools[AGENT_TOOL_NAMES.searchMemory].execute(
            { query: '  Where did Mira hide the compass?  ', limit: 2 },
            chatContext(),
        );

        expect(host.previews).toEqual([{
            chat: host.chat,
            searchText: 'Where did Mira hide the compass?',
            settings: host.settings,
            testMessage: 'Where did Mira hide the compass?',
            isQuiet: true,
            signal: expect.any(AbortSignal),
        }]);
        expect(result).toEqual({
            ok: true,
            chatId: 'uuid-a',
            events: [
                {
                    eventId: 'evt-1', summary: 'Mira hid the compass under the pier.', eventType: 'discovery', importance: 8,
                    when: 'msg 12 · 2026-01-02T10:00:00Z', score: 0.9123,
                },
                { eventId: 'evt-2', summary: 'Promised to return it', eventType: 'promise_or_oath', importance: 9, when: 'msg 14', score: 0.8 },
            ],
            count: 2,
            matched: 3,
            truncated: true,
        });
        expect(JSON.stringify(result)).not.toContain('VectFoxMemory');
        expect('injectionText' in result).toBe(false);
        expect(host.eventbase.listWholeStoryEvents).not.toHaveBeenCalled();
        expect(host.writeCalls).toEqual([]);
        expect(host.setExtensionPrompt).not.toHaveBeenCalled();
        expect(host.settings).toEqual(before);
    });

    it('explains no collection, a failed search, a thrown search and an empty answer', async () => {
        const { tools } = await registeredTools();

        host.preview = { injectionText: '', events: [], failureMessage: '', lockedCollectionsCount: 0, archiveCollectionsCount: 0 };
        expect(await tools[AGENT_TOOL_NAMES.searchMemory].execute({ query: 'compass' }, chatContext())).toMatchObject({
            ok: false, reason: 'no-collection', message: expect.stringContaining('no VectTauri EventBase collection'),
        });

        host.preview = { injectionText: '', events: [], failureMessage: 'embedding provider failed', lockedCollectionsCount: 1, archiveCollectionsCount: 0 };
        expect(await tools[AGENT_TOOL_NAMES.searchMemory].execute({ query: 'compass' }, chatContext())).toMatchObject({
            ok: false, reason: 'read-failed', message: expect.stringContaining('failed or ran past'),
        });
        expect(host.log.warn).toHaveBeenCalledWith('VectFox agent tools: the memory search failed: embedding provider failed');

        host.previewError = new Error('backend unreachable');
        expect(await tools[AGENT_TOOL_NAMES.searchMemory].execute({ query: 'compass' }, chatContext())).toMatchObject({
            ok: false, reason: 'read-failed',
        });
        expect(host.log.warn).toHaveBeenCalledWith('VectFox agent tools: the memory search did not get through:', host.previewError);

        host.previewError = null;
        host.preview = undefined;
        expect(await tools[AGENT_TOOL_NAMES.searchMemory].execute({ query: 'compass' }, chatContext())).toMatchObject({
            ok: false, reason: 'read-failed',
        });
    });

    it('returns an explicit empty success when the search found nothing', async () => {
        host.preview = { injectionText: '', events: [], failureMessage: '', lockedCollectionsCount: 1, archiveCollectionsCount: 0 };
        const { tools } = await registeredTools();
        expect(await tools[AGENT_TOOL_NAMES.searchMemory].execute({ query: 'nothing at all' }, chatContext())).toEqual({
            ok: true, chatId: 'uuid-a', events: [], count: 0, matched: 0, truncated: false,
        });
    });
});

describe('the open-chat target rule', () => {
    it('refuses another chat and a session before reading anything, for both tools', async () => {
        const { tools } = await registeredTools();
        const mismatch = chatContext({
            target: { kind: 'chat', stableChatId: 'uuid-b', chatRef: { kind: 'character', characterId: 'Oren', fileName: 'Oren' } },
        });
        for (const [name, args] of [[AGENT_TOOL_NAMES.searchMemory, { query: 'compass' }], [AGENT_TOOL_NAMES.whereWereWe, {}]]) {
            expect(await tools[name].execute(args, mismatch)).toMatchObject({
                ok: false, reason: 'chat-mismatch', message: expect.stringContaining('different chat'),
            });
        }
        expect(host.previews).toEqual([]);
        expect(host.listings).toEqual([]);
        expect(host.eventbase.collectionInUse).not.toHaveBeenCalled();

        const session = chatContext({ target: { kind: 'session', sessionId: 'session-1' } });
        for (const [name, args] of [[AGENT_TOOL_NAMES.searchMemory, { query: 'compass' }], [AGENT_TOOL_NAMES.whereWereWe, {}]]) {
            expect(await tools[name].execute(args, session)).toMatchObject({
                ok: false, reason: 'session-unsupported', message: expect.stringContaining('session'),
            });
        }
        expect(host.previews).toEqual([]);
        expect(host.listings).toEqual([]);
        expect(host.eventbase.collectionInUse).not.toHaveBeenCalled();
    });

    it('matches a TauriTavern group target through its chat reference, then through the host stable ID', async () => {
        host.chatUuid = 'uuid-group';
        host.chatIdAnswer = { ok: true, chatId: 'uuid-group' };
        host.currentRef = { kind: 'group', chatId: 'group-file' };
        host.currentStableId = 'group-file';
        host.records = [{ event_id: 'e1', summary: 'Group event', source_window_end: 1 }];
        const { tools } = await registeredTools();

        const byRef = await tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext({
            target: { kind: 'chat', stableChatId: 'group-file', chatRef: { kind: 'group', chatId: 'group-file' } },
        }));
        expect(byRef).toMatchObject({ ok: true, chatId: 'uuid-group', collectionId: 'col-1' });
        expect(host.listings).toHaveLength(1);

        host.currentRef = null;
        host.listings = [];
        const byStable = await tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext({
            target: { kind: 'chat', stableChatId: 'group-file' },
        }));
        expect(byStable).toMatchObject({ ok: true, chatId: 'uuid-group' });
        expect(host.listings).toHaveLength(1);
        expect(host.host.api.chat.current.handle).toHaveBeenCalled();
    });

    it('returns nothing when the open chat changes during the read', async () => {
        const { tools } = await registeredTools();
        host.chatIdAnswer = { ok: false, reason: 'not-ready' };
        host.eventbase.listWholeStoryEvents.mockImplementationOnce(async () => {
            host.chatUuid = 'uuid-b';
            return [{ event_id: 'e1', summary: 'Old chat', source_window_end: 1 }];
        });
        expect(await tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext())).toMatchObject({
            ok: false, reason: 'chat-mismatch', message: expect.stringContaining('open chat changed'),
        });
        expect(host.eventbase.collectionInUse).toHaveBeenCalled();

        host.chatUuid = 'uuid-a';
        host.chatIdAnswer = { ok: false, reason: 'not-ready' };
        host.eventbase.previewEventBaseRetrieval.mockImplementationOnce(async () => {
            host.chatUuid = 'uuid-b';
            return host.preview;
        });
        expect(await tools[AGENT_TOOL_NAMES.searchMemory].execute({ query: 'compass' }, chatContext())).toMatchObject({
            ok: false, reason: 'chat-mismatch', message: expect.stringContaining('open chat changed'),
        });
        expect(host.eventbase.previewEventBaseRetrieval).toHaveBeenCalledTimes(1);
    });
});

describe('the run signal', () => {
    it('refuses both tools at once when the run is already aborted, before reading the chat or the memory', async () => {
        const { tools } = await registeredTools();
        const controller = new AbortController();
        controller.abort();
        const context = chatContext({ signal: controller.signal });

        for (const [name, args] of [[AGENT_TOOL_NAMES.searchMemory, { query: 'compass' }], [AGENT_TOOL_NAMES.whereWereWe, {}]]) {
            expect(await tools[name].execute(args, context)).toMatchObject({
                ok: false, reason: 'cancelled', message: expect.stringContaining('cancelled'),
            });
        }
        expect(host.previews).toEqual([]);
        expect(host.listings).toEqual([]);
        expect(host.eventbase.collectionInUse).not.toHaveBeenCalled();
        expect(host.host.api.chat.current.ref).not.toHaveBeenCalled();
    });

    it('hands the run\'s signal to the search preview and the listing', async () => {
        const { tools } = await registeredTools();
        const controller = new AbortController();

        await tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext({ signal: controller.signal }));
        expect(host.listings).toEqual([{ collectionId: 'col-1', settings: host.settings, signal: controller.signal }]);

        await tools[AGENT_TOOL_NAMES.searchMemory].execute({ query: 'compass' }, chatContext({ signal: controller.signal }));
        expect(host.previews[0].signal).toBe(controller.signal);
    });

    it('answers cancelled and stops waiting when the signal aborts during the search preview', async () => {
        const { tools } = await registeredTools();
        const controller = new AbortController();
        let previewSignal;
        let markStarted;
        const previewStarted = new Promise(resolve => { markStarted = resolve; });
        host.eventbase.previewEventBaseRetrieval.mockImplementationOnce(params => {
            previewSignal = params.signal;
            markStarted();
            return new Promise(() => {});
        });

        const pending = tools[AGENT_TOOL_NAMES.searchMemory].execute({ query: 'compass' }, chatContext({ signal: controller.signal }));
        await previewStarted;
        controller.abort();

        expect(await pending).toMatchObject({ ok: false, reason: 'cancelled', message: expect.stringContaining('cancelled') });
        expect(previewSignal).toBe(controller.signal);
        expect(host.log.warn).not.toHaveBeenCalled();
    });

    it('answers cancelled and stops waiting when the signal aborts during the listing', async () => {
        const { tools } = await registeredTools();
        const controller = new AbortController();
        let listingSignal;
        let markStarted;
        const listingStarted = new Promise(resolve => { markStarted = resolve; });
        host.eventbase.listWholeStoryEvents.mockImplementationOnce((collectionId, settings, signal) => {
            listingSignal = signal;
            markStarted();
            return new Promise(() => {});
        });

        const pending = tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext({ signal: controller.signal }));
        await listingStarted;
        controller.abort();

        expect(await pending).toMatchObject({ ok: false, reason: 'cancelled', message: expect.stringContaining('cancelled') });
        expect(listingSignal).toBe(controller.signal);
        expect(host.log.warn).not.toHaveBeenCalled();
    });

    it('answers cancelled even when the read answers after the abort', async () => {
        const { tools } = await registeredTools();

        const searchController = new AbortController();
        host.eventbase.previewEventBaseRetrieval.mockImplementationOnce(async () => {
            searchController.abort();
            return host.preview;
        });
        expect(await tools[AGENT_TOOL_NAMES.searchMemory].execute({ query: 'compass' }, chatContext({ signal: searchController.signal })))
            .toMatchObject({ ok: false, reason: 'cancelled' });

        const listingController = new AbortController();
        host.eventbase.listWholeStoryEvents.mockImplementationOnce(async () => {
            listingController.abort();
            return host.records;
        });
        expect(await tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext({ signal: listingController.signal })))
            .toMatchObject({ ok: false, reason: 'cancelled' });
    });
});

describe('read-only guard rails', () => {
    it('returns invalid-arguments without reading the chat or the memory', async () => {
        const { tools } = await registeredTools();
        expect(await tools[AGENT_TOOL_NAMES.searchMemory].execute({ query: '   ' }, chatContext())).toMatchObject({
            ok: false, reason: 'invalid-arguments',
        });
        expect(await tools[AGENT_TOOL_NAMES.whereWereWe].execute({ limit: 0 }, chatContext())).toMatchObject({
            ok: false, reason: 'invalid-arguments',
        });
        expect(await tools[AGENT_TOOL_NAMES.whereWereWe].execute({ threadLimit: 31 }, chatContext())).toMatchObject({
            ok: false, reason: 'invalid-arguments',
        });
        expect(host.previews).toEqual([]);
        expect(host.listings).toEqual([]);
        expect(host.eventbase.collectionInUse).not.toHaveBeenCalled();
    });

    it('answers not-ready before reading while VectFox is still starting', async () => {
        host.vectFoxReady = false;
        const { tools } = await registeredTools();
        expect(await tools[AGENT_TOOL_NAMES.searchMemory].execute({ query: 'compass' }, chatContext())).toMatchObject({
            ok: false, reason: 'not-ready',
        });
        expect(await tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext())).toMatchObject({
            ok: false, reason: 'not-ready',
        });
        expect(host.previews).toEqual([]);
        expect(host.listings).toEqual([]);
    });

    it('never writes to EventBase, the prompt or the settings', async () => {
        host.records = [{ event_id: 'e1', summary: 'Found the compass', source_window_end: 2 }];
        host.preview = {
            injectionText: '<VectFoxMemory>Found the compass</VectFoxMemory>',
            events: [{ event_id: 'e2', event_type: 'discovery', summary: 'Found the compass', source_window_end: 2 }],
            failureMessage: '',
            lockedCollectionsCount: 1,
            archiveCollectionsCount: 0,
        };
        const { tools } = await registeredTools();
        const before = structuredClone(host.settings);

        await tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext());
        await tools[AGENT_TOOL_NAMES.searchMemory].execute({ query: 'compass' }, chatContext());

        expect(host.writeCalls).toEqual([]);
        expect(host.setExtensionPrompt).not.toHaveBeenCalled();
        expect(host.log.error).not.toHaveBeenCalled();
        expect(host.settings).toEqual(before);
    });

    it('turns an unexpected read fault into an explicit read-failed refusal, with a console line', async () => {
        host.inUseError = new Error('collection registry failed');
        const { tools } = await registeredTools();

        expect(await tools[AGENT_TOOL_NAMES.whereWereWe].execute({}, chatContext())).toMatchObject({
            ok: false, reason: 'read-failed', message: expect.stringContaining('failed unexpectedly'),
        });
        expect(host.log.warn).toHaveBeenCalledWith(
            `VectFox agent tools: ${AGENT_TOOL_NAMES.whereWereWe} failed:`, host.inUseError,
        );
    });
});
