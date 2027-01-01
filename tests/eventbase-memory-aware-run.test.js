/**
 * Memory-aware extraction in an EventBase run: with the setting on, each window's stored neighbors are read before its
 * extraction call and handed to the extractor, a read-again reads none, and the run counts what the replies skipped as
 * already known and linked as updates.
 *
 * Drives the real runEventBaseIngestion; ST, the extractor, the neighbor read and the vector insert are stubbed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
    extensionSettings: { vecttauri: {} },
    points: [],
    extractCalls: [],
    outcomeFor: () => ({ known: [], linked: 0, dropped: [] }),
    eventFor: () => ({}),
    warn: vi.fn(),
    readMemoryNeighbors: vi.fn(),
    complete: vi.fn(),
}));

vi.mock('../../../../../script.js', () => ({
    setExtensionPrompt: vi.fn(), extension_prompts: {}, getCurrentChatId: () => 'memory-chat', substituteParams: (s) => s,
    saveSettingsDebounced: vi.fn(), getRequestHeaders: () => ({}),
}));
vi.mock('../../../../extensions.js', () => ({ extension_settings: state.extensionSettings, getContext: () => ({ chat: [] }) }));
vi.mock('../src/shared/collection-ids.js', () => ({
    getChatUUID: () => 'memory-uuid', parseRegistryKey: (k) => ({ collectionId: k }),
    COLLECTION_PREFIXES: { VECTFOX_ARCHIVE_EVENT: 'vf_archiveevent_', VECTFOX_EVENTBASE: 'vf_eventbase_' },
    resolveBackendForCollection: id => (id.includes(':') ? { backend: id.split(':')[0], collectionId: id.split(':')[1] } : { backend: null, collectionId: id }), buildRegistryKey: (id) => `qdrant:${id}`, buildEventBaseCollectionId: () => 'vf_eventbase_memory', getRegistryBackend: () => 'qdrant',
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
    extractionConnectionLabel: () => 'openrouter (test)',
    extractEvents: vi.fn(async ({ windowStart, windowEnd, memory }) => {
        state.extractCalls.push({ windowStart, memory });
        // A window split into several calls hears one outcome per call.
        for (let part = 0; memory && part < (state.partsOf?.(windowStart) ?? 1); part++) memory.onOutcome?.(state.outcomeFor(windowStart));
        return [{ event_id: `event-${windowStart}`, importance: 5, summary: `event ${windowStart}`, source_window_start: windowStart, source_window_end: windowEnd, ...state.eventFor(windowStart) }];
    }),
}));
vi.mock('../src/features/eventbase/eventbase-memory-neighbors.js', () => ({ readMemoryNeighbors: state.readMemoryNeighbors }));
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
vi.mock('../src/shared/progress-tracker.js', () => ({ progressTracker: new Proxy({}, { get: (_, name) => (name === 'complete' ? state.complete : () => {}) }) }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: state.warn, error: vi.fn(), enabled: () => false } }));

// SillyTavern modules the feature barrels reach; nothing this test runs uses them. SECRET_KEYS is
// read when embedding/providers.js loads.
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../../../../textgen-settings.js', () => ({}));
vi.mock('../../../../utils.js', () => ({}));

const { runEventBaseIngestion } = await import('../src/features/eventbase/eventbase-workflow.js');
const { STEP_KINDS, ON_STEP_FAILURE } = await import('../src/shared/timed-run.js');

const N1 = { id: 'M1', event_id: 'e1', summary: 'Tav buys a breastplate.' };
const N2 = { id: 'M2', event_id: 'e2', summary: 'Astarion mocks the prices.' };
const SETTINGS = { eventbase_window_size: 2, eventbase_window_overlap: 0, eventbase_min_importance_store: 1 };
const chat = count => Array.from({ length: count }, (_, i) => ({ name: i % 2 ? 'Bot' : 'User', is_user: i % 2 === 0, mes: `message ${i}` }));

let chatNumber = 0;
const ingest = (settings = {}, options = {}) => {
    const chatUUID = `memory-uuid-${++chatNumber}`;
    return runEventBaseIngestion({
        messages: chat(4), chatUUID, settings: { ...SETTINGS, ...settings }, parallelWindows: 1,
        collectionIdOverride: `vf_eventbase_memory_${chatUUID}`, ...options,
    });
};
const completeText = () => state.complete.mock.calls.at(-1)?.[1] ?? '';

describe('memory-aware extraction in a run', () => {
    beforeEach(() => {
        state.points.length = 0;
        state.extractCalls.length = 0;
        state.outcomeFor = () => ({ known: [], linked: 0, dropped: [] });
        state.readMemoryNeighbors.mockReset();
        state.readMemoryNeighbors.mockResolvedValue({ neighbors: [N1], problems: [] });
        state.eventFor = () => ({});
        state.warn.mockReset();
        state.complete.mockReset();
    });

    it('off: no neighbor read, extractEvents gets no memory', async () => {
        const result = await ingest();
        expect(state.readMemoryNeighbors).not.toHaveBeenCalled();
        expect(state.extractCalls.map(c => c.memory ?? null)).toEqual([null, null]);
        expect(result).toMatchObject({ memoryKnown: 0, memoryLinked: 0 });
    });

    it('on: reads neighbors with the run collection, window start and step, then passes them', async () => {
        await ingest({ eventbase_memory_aware_extraction: true });
        expect(state.readMemoryNeighbors).toHaveBeenCalledTimes(2);
        const [first] = state.readMemoryNeighbors.mock.calls[0];
        expect(first).toMatchObject({ windowStart: 0, step: 2 });
        expect(first.collectionId).toMatch(/^vf_eventbase_memory_memory-uuid-/);
        expect(first.messages.map(m => m.mes)).toEqual(['message 0']);
        expect(state.readMemoryNeighbors.mock.calls[1][0].windowStart).toBe(1);
        expect(state.extractCalls[0].memory.neighbors).toEqual([N1]);
    });

    it('on, inside a timed run: the read is a database-search step that lets the run go on', async () => {
        const steps = [];
        const run = { signal: new AbortController().signal, step: vi.fn(async (options, work) => { steps.push(options); return work(new AbortController().signal); }) };
        await ingest({ eventbase_memory_aware_extraction: true }, { run, isAutoSync: true, windowSizeOverride: 2, windowOverlapOverride: 0 });
        const read = steps.find(s => s.label.startsWith('reading stored events near'));
        expect(read).toMatchObject({ kind: STEP_KINDS.databaseSearch, onFailure: ON_STEP_FAILURE.continueRun });
    });

    it('passes the read the backend of the run\'s collection', async () => {
        await ingest({ eventbase_memory_aware_extraction: true, vector_backend: 'standard' });
        expect(state.readMemoryNeighbors.mock.calls[0][0].backend).toBe('qdrant');
    });

    it('counts as linked only the events that are stored, not those under Min importance to store', async () => {
        state.outcomeFor = () => ({ known: [], linked: 1, dropped: [] });
        state.eventFor = () => ({ updates: 'e1', importance: 1 });
        const result = await ingest({ eventbase_memory_aware_extraction: true, eventbase_min_importance_store: 3 });
        expect(result).toMatchObject({ eventsExtracted: 0, memoryLinked: 0 });
    });

    it('outside a timed run, a part that could not be read is told in one warning, and the rest is shown', async () => {
        state.readMemoryNeighbors.mockResolvedValue({ neighbors: [N1], problems: ['recent: no answer within 3000 ms', 'similar: embedding failed'] });
        await ingest({ eventbase_memory_aware_extraction: true }, { messages: chat(2) });
        expect(state.extractCalls[0].memory.neighbors).toEqual([N1]);
        const warnings = state.warn.mock.calls.filter(call => String(call[0]).includes('Memory-aware'));
        expect(warnings).toHaveLength(1);
        expect(warnings[0][0]).toContain('recent: no answer within 3000 ms; similar: embedding failed');
    });

    it('inside a timed run, a part that could not be read fails the step, and the window keeps what was read', async () => {
        state.readMemoryNeighbors.mockResolvedValue({ neighbors: [N1], problems: ['similar: no answer within 3000 ms'] });
        const failed = [];
        const run = {
            signal: new AbortController().signal,
            step: vi.fn(async (options, work) => {
                try { return await work(new AbortController().signal); } catch (error) {
                    failed.push([options.label, error.message]);
                    expect(options.onFailure).toBe(ON_STEP_FAILURE.continueRun);
                    return options.fallback;
                }
            }),
        };
        await ingest({ eventbase_memory_aware_extraction: true }, { run, isAutoSync: true, windowSizeOverride: 2, windowOverlapOverride: 0 });
        expect(failed.length).toBeGreaterThan(0);
        expect(failed[0]).toEqual([expect.stringMatching(/^reading stored events near/), 'similar: no answer within 3000 ms']);
        expect(state.extractCalls[0].memory.neighbors).toEqual([N1]);
    });

    it('on: a failed neighbor read leaves the window with no neighbors', async () => {
        state.readMemoryNeighbors.mockRejectedValue(new Error('backend down'));
        const result = await ingest({ eventbase_memory_aware_extraction: true });
        expect(state.extractCalls.map(c => c.memory?.neighbors ?? [])).toEqual([[], []]);
        expect(result.eventsExtracted).toBe(2);
    });

    it('read-again: no neighbor read even when on', async () => {
        await ingest({ eventbase_memory_aware_extraction: true }, { isReadingAgain: true });
        expect(state.readMemoryNeighbors).not.toHaveBeenCalled();
        expect(state.extractCalls.every(c => !c.memory)).toBe(true);
    });

    it('counts known and linked from onOutcome into the result and the summary', async () => {
        state.outcomeFor = windowStart => (windowStart === 0 ? { known: [N1, N2], linked: 1, dropped: [] } : { known: [], linked: 0, dropped: [] });
        state.eventFor = windowStart => (windowStart === 0 ? { updates: 'e1' } : {});
        const result = await ingest({ eventbase_memory_aware_extraction: true });
        expect(result).toMatchObject({ memoryKnown: 2, memoryLinked: 1 });
        expect(completeText()).toContain('2 skipped as already known, 1 linked as updates');
    });

    it('counts a stored event once when several calls of a split window call it known', async () => {
        state.partsOf = windowStart => (windowStart === 0 ? 2 : 1);
        state.outcomeFor = windowStart => (windowStart === 0 ? { known: [N1], linked: 0, dropped: [] } : { known: [], linked: 0, dropped: [] });
        const result = await ingest({ eventbase_memory_aware_extraction: true });
        state.partsOf = null;
        expect(result.memoryKnown).toBe(1);
    });

    it('the summary has no memory note when both counts are 0', async () => {
        await ingest({ eventbase_memory_aware_extraction: true });
        expect(completeText()).toMatch(/^EventBase: extracted 2 event\(s\) from 2 window\(s\)(; 1 message waits for the next window)?$/);
    });
});
