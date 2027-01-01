/**
 * Compact collection on an EventBase collection (src/features/eventbase/eventbase-compaction.js): it plans from the
 * stored events, moves the StoryArc links before any event goes, and removes nothing when the links did not all move.
 *
 * Runs the real compaction plan and StoryArc link writer; the collection's events, the vector backend and the host
 * modules are stubbed, as in story-arc-links.test.js.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const backend = vi.hoisted(() => ({ updateChunkMetadata: vi.fn(), deleteVectorItems: vi.fn(), queryCollection: vi.fn(), listChunks: vi.fn() }));
vi.mock('../src/features/vector-backend/index.js', () => ({
    ...backend,
    clearCollectionMetadataCache: vi.fn(),
    getBackendForCollection: async () => ({ listChunks: backend.listChunks }),
    getBackend: async () => ({ listChunks: backend.listChunks }),
}));
// The pin registry in memory, as tests/eventbase-core-facts.test.js holds it: the real collection-metadata reaches SillyTavern settings.
const collectionMeta = vi.hoisted(() => ({ current: {} }));
vi.mock('../src/features/collections/collection-metadata.js', () => ({
    getCollectionMeta: (key) => ({ ...(collectionMeta.current[key] || {}) }),
    setCollectionMeta: (key, data) => { collectionMeta.current[key] = { ...(collectionMeta.current[key] || {}), ...data }; },
}));
vi.mock('../src/features/collections/index.js', async () => {
    const pins = await import('../src/features/collections/eventbase-pins.js');
    return { fetchPortableChunks: vi.fn(), ...pins };
});
// The EventBase search reads a collection's backend from its id; the real module reaches SillyTavern host modules.
vi.mock('../src/shared/collection-ids.js', () => {
    const getRegistryBackend = (vectorBackend) => {
        const backendLabel = String(vectorBackend || 'standard').toLowerCase();
        return backendLabel === 'standard' ? 'vectra' : backendLabel;
    };
    return {
        resolveBackendForCollection: (id) => ({ backend: null, collectionId: id }),
        getRegistryBackend,
        buildRegistryKey: (collectionId, settingsOrBackend) => `${typeof settingsOrBackend === 'string' ? settingsOrBackend : getRegistryBackend(settingsOrBackend?.vector_backend)}:${collectionId}`,
    };
});
vi.mock('../src/features/eventbase/agentic-retrieval.js', () => ({ callLlmForJson: vi.fn(), resolveStoryLinkLlmConfig: vi.fn() }));
// The link model's price, which compaction never reads; the real barrel reaches SillyTavern.
vi.mock('../src/features/llm-provider/index.js', () => ({ readOpenRouterModelPrice: vi.fn() }));
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', () => ({ collectionInUse: vi.fn(), noCollectionInUseText: vi.fn() }));
const listStoryEventsMock = vi.hoisted(() => vi.fn());
const keepWindowsOfRemovedEvents = vi.hoisted(() => vi.fn());
// The real store reaches SillyTavern host modules; its pin move is mirrored here against the real pin registry (the
// store's own is covered by tests/eventbase-window-replacement.test.js), so these tests check that compaction calls it.
vi.mock('../src/features/eventbase/eventbase-store.js', async () => {
    const pins = await import('../src/features/collections/eventbase-pins.js');
    const eventPointHash = id => 7_000_000 + [...String(id)].reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) % 1000003, 3);
    return {
        clearAutoLinkRetry: vi.fn(),
        getAutoLinkRetry: vi.fn(() => null),
        setAutoLinkRetry: vi.fn(),
        keepWindowsOfRemovedEvents,
        readStoredEvents: vi.fn(async () => []),
        eventPointHash,
        movePinsOffReplacedEvents: vi.fn((registryKey, replacedEvents, replacementIds) => {
            const pinnedReplaced = replacedEvents.filter(event => pins.isEventPinned(registryKey, event._hash));
            if (!pinnedReplaced.length) return;
            pins.setEventsPinned(registryKey, pinnedReplaced.map(event => event._hash), false);
            const replacementHashes = pinnedReplaced
                .map(event => replacementIds.get(event.event_id))
                .filter(Boolean)
                .map(eventPointHash);
            pins.setEventsPinned(registryKey, replacementHashes, true);
        }),
    };
});
vi.mock('../src/features/eventbase/story-arc-retrieval.js', () => ({ listStoryEvents: listStoryEventsMock }));
vi.mock('../src/shared/model-config-notifier.js', () => ({ isInvalidModelConfigError: () => false, notifyInvalidModel: vi.fn() }));
const progressMock = vi.hoisted(() => ({
    show: vi.fn(), setCancelHandler: vi.fn(), clearCancelHandler: vi.fn(), updateProgress: vi.fn(),
    updateEmbeddingProgress: vi.fn(), addError: vi.fn(), complete: vi.fn(),
}));
vi.mock('../src/shared/progress-tracker.js', () => ({ progressTracker: progressMock }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: vi.fn(), lifecycle: vi.fn(), domain: vi.fn(), error: vi.fn() } }));
// The link writer now waits out a generation: no generation or host event source runs in these tests.
vi.mock('../src/sillytavern/generation.js', () => ({ is_send_press: false }));
vi.mock('../src/sillytavern/events.js', () => ({
    eventSource: { on: vi.fn(), removeListener: vi.fn() },
    event_types: { GENERATION_ENDED: 'generation_ended', GENERATION_STOPPED: 'generation_stopped' },
}));
// EventBase's route for an edit of its events, which a compaction deletes through, names a new text's ID by this.
vi.mock('../src/sillytavern/identifiers.js', () => ({ getStringHash: vi.fn() }));

const { compactCollection, planCollectionCompaction } = await import('../src/features/eventbase/eventbase-compaction.js');
const { setEventBaseListeners } = await import('../src/features/eventbase/eventbase-announcements.js');
const { getPinnedHashes, setEventsPinned } = await import('../src/features/collections/eventbase-pins.js');
const { fetchCoreFacts } = await import('../src/features/vecttauri/eventbase-core-facts.js');
const { invalidateCoreFactsCache } = await import('../src/shared/core-facts-cache.js');
const { eventPointHash, movePinsOffReplacedEvents } = await import('../src/features/eventbase/eventbase-store.js');
const removals = vi.fn();
setEventBaseListeners({ onEventsRemoved: removals });

const COLLECTION = 'vf_eventbase_qdrant_rook_mira_aaaa';
const REGISTRY_KEY = `qdrant:${COLLECTION}`;
const settings = { vector_backend: 'qdrant' };

/** A stored event of the two-message window starting at windowStart; its point's hash is `hash`. */
const eventOf = (hash, windowStart, { time = 1000, order = 0, links, updates } = {}) => ({
    _hash: hash,
    event_id: `event-${hash}`,
    created_at: time,
    source_window_start: windowStart,
    source_window_end: windowStart + 1,
    source_message_hashes: [windowStart * 10, windowStart * 10 + 1],
    window_event_order: order,
    ...(links ? { story_links: links } : {}),
    ...(updates ? { updates } : {}),
});

/** A stored event as the store writes it: its point's hash is the hash of its event ID. */
const storedEvent = (eventId, windowStart, { time = 1000, order = 0, links } = {}) => ({
    _hash: eventPointHash(eventId),
    event_id: eventId,
    created_at: time,
    source_window_start: windowStart,
    source_window_end: windowStart + 1,
    source_message_hashes: [windowStart * 10, windowStart * 10 + 1],
    window_event_order: order,
    importance: 5,
    ...(links ? { story_links: links } : {}),
});

/** Window 0 read twice, and a later event linked to its older reading. */
const collectionWithRepeat = () => [
    eventOf(11, 0, { time: 1000 }),
    eventOf(12, 0, { time: 2000 }),
    eventOf(13, 4, { time: 3000, links: [{ event_id: 'event-11', type: 'continues', thread: '' }] }),
];

beforeEach(() => {
    vi.clearAllMocks();
    collectionMeta.current = {};
    invalidateCoreFactsCache();
    backend.updateChunkMetadata.mockReset().mockResolvedValue({});
    backend.deleteVectorItems.mockReset().mockResolvedValue(undefined);
    backend.listChunks.mockReset().mockResolvedValue({ items: [] });
    listStoryEventsMock.mockReset().mockResolvedValue(collectionWithRepeat());
});

describe('Compact collection', () => {
    it('plans from the collection\'s stored events', async () => {
        const plan = await planCollectionCompaction(COLLECTION, settings);
        expect(listStoryEventsMock).toHaveBeenCalledWith(COLLECTION, settings);
        expect(plan.repeats.map(event => event.event_id)).toEqual(['event-11']);
    });

    it('says so when the collection\'s events cannot be read', async () => {
        listStoryEventsMock.mockResolvedValue(null);
        await expect(planCollectionCompaction(COLLECTION, settings)).rejects.toThrow('Could not read this collection\'s events');
    });

    it('moves the links first, then removes the repeated events', async () => {
        const plan = await planCollectionCompaction(COLLECTION, settings);

        const result = await compactCollection(plan, COLLECTION, settings);

        expect(result.removedCount).toBe(1);
        expect(backend.updateChunkMetadata).toHaveBeenCalledWith(COLLECTION, 13, { story_links: [{ event_id: 'event-12', type: 'continues', thread: '' }] }, settings);
        expect(backend.deleteVectorItems).toHaveBeenCalledWith(COLLECTION, [11], settings);
        expect(backend.updateChunkMetadata.mock.invocationCallOrder[0]).toBeLessThan(backend.deleteVectorItems.mock.invocationCallOrder[0]);
        // The repeat's window stays read, and EventBase's listener hears the removed events' IDs once they are gone.
        expect(keepWindowsOfRemovedEvents).toHaveBeenCalledWith(COLLECTION, [expect.objectContaining({ _hash: 11, source_message_hashes: [0, 1] })], settings);
        expect(backend.deleteVectorItems.mock.invocationCallOrder[0]).toBeLessThan(keepWindowsOfRemovedEvents.mock.invocationCallOrder[0]);
        expect(removals).toHaveBeenCalledWith(COLLECTION, ['event-11']);
        expect(backend.deleteVectorItems.mock.invocationCallOrder[0]).toBeLessThan(removals.mock.invocationCallOrder[0]);
    });

    it('moves an updates link off a removed repeat before deleting it', async () => {
        const oldEvent = eventOf(11, 0, { time: 1000 });
        const newEvent = eventOf(12, 0, { time: 2000 });
        const updater = eventOf(13, 4, { time: 3000, updates: 'event-11' });
        listStoryEventsMock.mockResolvedValue([oldEvent, newEvent, updater]);
        const plan = await planCollectionCompaction(COLLECTION, settings);

        const result = await compactCollection(plan, COLLECTION, settings);

        expect(result.removedCount).toBe(1);
        expect(backend.updateChunkMetadata).toHaveBeenCalledWith(COLLECTION, 13, { updates: 'event-12' }, settings);
        expect(backend.updateChunkMetadata.mock.invocationCallOrder[0]).toBeLessThan(backend.deleteVectorItems.mock.invocationCallOrder[0]);
    });

    it('removes the repeated events with no link write when no link points at them', async () => {
        listStoryEventsMock.mockResolvedValue([eventOf(11, 0, { time: 1000 }), eventOf(12, 0, { time: 2000 })]);
        const plan = await planCollectionCompaction(COLLECTION, settings);

        expect((await compactCollection(plan, COLLECTION, settings)).removedCount).toBe(1);
        expect(backend.updateChunkMetadata).not.toHaveBeenCalled();
        expect(backend.deleteVectorItems).toHaveBeenCalledWith(COLLECTION, [11], settings);
    });

    it('removes nothing when a link does not move, and says pressing it again finishes', async () => {
        backend.updateChunkMetadata.mockRejectedValue(new Error('Qdrant refused the write'));
        const plan = await planCollectionCompaction(COLLECTION, settings);

        const result = await compactCollection(plan, COLLECTION, settings);

        expect(result.removedCount).toBe(0);
        expect(backend.deleteVectorItems).not.toHaveBeenCalled();
        expect(removals).not.toHaveBeenCalled();
        expect(progressMock.complete).toHaveBeenLastCalledWith(false, expect.stringContaining('No event was removed. Press Compact collection again to retry those.'));
    });

    it('removes nothing when stopped while the links move', async () => {
        backend.updateChunkMetadata.mockImplementation(async () => {
            progressMock.setCancelHandler.mock.calls.at(-1)[0]();
            return {};
        });
        const plan = await planCollectionCompaction(COLLECTION, settings);

        const result = await compactCollection(plan, COLLECTION, settings);

        expect(result).toMatchObject({ removedCount: 0, linkMoves: { isStopped: true } });
        expect(backend.deleteVectorItems).not.toHaveBeenCalled();
    });

    it('moves a Core Facts pin off a removed repeat to the event that stays, so fetchCoreFacts still serves it', async () => {
        const oldEvent = storedEvent('evt-old', 0, { time: 1000 });
        const newEvent = storedEvent('evt-new', 0, { time: 2000 });
        listStoryEventsMock.mockResolvedValue([oldEvent, newEvent]);
        // A pin on the older reading, as an auto-pin at its insertion leaves (or a manual pin).
        setEventsPinned(REGISTRY_KEY, [oldEvent._hash], true);
        // The collection after compaction holds only the newest reading: a listing by pinned hashes finds it alone.
        backend.listChunks.mockImplementation(async (_collectionId, _settings, { hashes }) => ({
            items: [newEvent]
                .filter(event => (hashes ?? []).some(hash => String(hash) === String(event._hash)))
                .map(event => ({ hash: event._hash, text: 'newest summary', metadata: { ...event, eventbase: true } })),
        }));

        const plan = await planCollectionCompaction(COLLECTION, settings);
        const result = await compactCollection(plan, COLLECTION, settings);

        expect(result.removedCount).toBe(1);
        expect(movePinsOffReplacedEvents).toHaveBeenCalledWith(REGISTRY_KEY, [oldEvent], new Map([['evt-old', 'evt-new']]));
        expect(movePinsOffReplacedEvents.mock.invocationCallOrder[0]).toBeLessThan(backend.deleteVectorItems.mock.invocationCallOrder[0]);
        expect(getPinnedHashes(REGISTRY_KEY)).toEqual([newEvent._hash]);
        const coreFacts = await fetchCoreFacts([{ collectionId: COLLECTION, registryKey: REGISTRY_KEY }], settings);
        expect(coreFacts.events.map(event => event.event_id)).toEqual(['evt-new']);
    });

    it('drops the pin of a removed repeat that has no replacement, instead of orphaning its hash', async () => {
        const oldEvent = storedEvent('evt-old', 0, { time: 1000 });
        const keptEvent = storedEvent('evt-kept', 4, { time: 1000 });
        setEventsPinned(REGISTRY_KEY, [oldEvent._hash, keptEvent._hash], true);
        const plan = {
            repeats: [oldEvent],
            repeatWindowCount: 1,
            linkMoves: [],
            movedLinkCount: 0,
            replacementById: new Map([['evt-old', null]]),
        };

        expect((await compactCollection(plan, COLLECTION, settings)).removedCount).toBe(1);

        expect(getPinnedHashes(REGISTRY_KEY)).toEqual([keptEvent._hash]);
    });

    it('leaves the pins where they are when a link does not move, so nothing was removed', async () => {
        const oldEvent = storedEvent('evt-old', 0, { time: 1000 });
        const newEvent = storedEvent('evt-new', 0, { time: 2000 });
        const linker = storedEvent('evt-linker', 4, { time: 3000, links: [{ event_id: 'evt-old', type: 'continues', thread: '' }] });
        listStoryEventsMock.mockResolvedValue([oldEvent, newEvent, linker]);
        setEventsPinned(REGISTRY_KEY, [oldEvent._hash], true);
        backend.updateChunkMetadata.mockRejectedValue(new Error('Qdrant refused the write'));

        const plan = await planCollectionCompaction(COLLECTION, settings);
        const result = await compactCollection(plan, COLLECTION, settings);

        expect(result.removedCount).toBe(0);
        expect(backend.deleteVectorItems).not.toHaveBeenCalled();
        expect(movePinsOffReplacedEvents).not.toHaveBeenCalled();
        expect(getPinnedHashes(REGISTRY_KEY)).toEqual([oldEvent._hash]);
    });
});
