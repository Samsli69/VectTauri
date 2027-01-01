/**
 * EventBase's route for an edit of its events (src/features/eventbase/eventbase-event-edits.js), which the Database
 * Browser's Chunk Visualizer and the public API call. A new text is written from the event as stored at that moment,
 * so a link StoryArc wrote after the caller read the event stays; an event keeps the ID EventBase gives it, and a point
 * without an event ID takes one from its text, its old copy going after; a point gone since the read, or a text that
 * cannot be embedded, writes nothing; an old copy that cannot go leaves the new text saved, and says so. A text edit
 * takes its turn with the collection's field writes. An event named by its ID: a changed field of its text builds that
 * text again from the event as stored, in place; importance alone sets that field with no embedding; an ID no stored
 * event holds writes nothing; and events read by their IDs give their summaries. A delete keeps the events' windows
 * read and tells their IDs, after the delete.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const backend = vi.hoisted(() => ({ getChunk: vi.fn(), insertVectorItems: vi.fn(), deleteVectorItems: vi.fn(), updateChunkMetadata: vi.fn() }));
vi.mock('../src/features/vector-backend/index.js', async () => ({
    ...backend,
    clearCollectionMetadataCache: vi.fn(),
    describeEmbeddingFailure: (await import('../src/features/vector-backend/embedding-failure.js')).describeEmbeddingFailure,
    textWithoutKeywordSuffix: (await import('../src/features/vector-backend/stored-chunk.js')).textWithoutKeywordSuffix,
}));
vi.mock('../src/sillytavern/identifiers.js', () => ({ getStringHash: text => [...String(text)].reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) % 1000003, 7) }));
const keepWindowsOfRemovedEvents = vi.hoisted(() => vi.fn());
const readStoredEvents = vi.hoisted(() => vi.fn());
const pointHashOf = vi.hoisted(() => id => 7_000_000 + [...String(id)].reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) % 1000003, 3));
vi.mock('../src/features/eventbase/eventbase-store.js', () => ({ keepWindowsOfRemovedEvents, readStoredEvents, eventPointHash: pointHashOf }));
const { announceEventCorrected, announceEventsRemoved } = vi.hoisted(() => ({ announceEventCorrected: vi.fn(), announceEventsRemoved: vi.fn() }));
vi.mock('../src/features/eventbase/eventbase-announcements.js', () => ({ announceEventCorrected, announceEventsRemoved }));
const setEventsPinned = vi.hoisted(() => vi.fn());
vi.mock('../src/features/collections/index.js', () => ({ setEventsPinned }));
vi.mock('../src/shared/collection-ids.js', () => ({
    buildRegistryKey: (collectionId, settingsOrBackend) => {
        const backend = typeof settingsOrBackend === 'string' ? settingsOrBackend : settingsOrBackend?.vector_backend;
        return `${String(backend || 'standard').toLowerCase() === 'standard' ? 'vectra' : backend}:${collectionId}`;
    },
}));
const logWarn = vi.hoisted(() => vi.fn());
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: logWarn, lifecycle: vi.fn(), verbose: vi.fn(), error: vi.fn() } }));

const { deleteEventPoints, readEventsById, writeEventFields, writeEventText } = await import('../src/features/eventbase/eventbase-event-edits.js');
const { inFieldWriteTurn } = await import('../src/features/eventbase/eventbase-write-turns.js');
const { getStringHash } = await import('../src/sillytavern/identifiers.js');

const HARBOR = 'vf_eventbase_qdrant_harbor';
const SETTINGS = { vector_backend: 'qdrant' };
const EVENT_HASH = pointHashOf('evt-key');
const LINKS = [{ event_id: 'evt-door', type: 'continues', thread: 'The key' }];

/** The event as Qdrant holds it: its hash and text in its payload too. */
const storedEvent = (payload = {}) => ({
    hash: EVENT_HASH,
    text: 'Orrin hid the key.',
    metadata: { hash: EVENT_HASH, text: 'Orrin hid the key.', event_id: 'evt-key', importance: 6, ...payload },
});

beforeEach(() => {
    for (const mock of Object.values(backend)) mock.mockReset().mockResolvedValue(undefined);
    keepWindowsOfRemovedEvents.mockReset();
    readStoredEvents.mockReset().mockResolvedValue([]);
    setEventsPinned.mockReset();
    logWarn.mockReset();
    announceEventsRemoved.mockReset();
    announceEventCorrected.mockReset();
});

describe('writeEventText', () => {
    it('saves a resolution from the visualizer and updates an earlier promise without changing its original text', async () => {
        const { indexCollectionEvents, forgetIndexedEvents, withThreadStatus } = await import('../src/features/eventbase/eventbase-subject-index.js');
        const promise = { event_id: 'p', open_threads: ['Return the key'], source_window_end: 5 };
        const event = storedEvent({ source_window_end: 9 });
        backend.getChunk.mockResolvedValue(event);
        indexCollectionEvents(HARBOR, [promise, event.metadata]);
        try {
            const saved = await writeEventText(HARBOR, { hash: EVENT_HASH }, {
                text: '[other] Orrin returned the key.\nRESOLVED: Return the key', payload: {},
            }, SETTINGS);
            expect(saved.metadata.resolved_threads).toEqual(['Return the key']);
            expect(withThreadStatus([promise], HARBOR)[0].open_threads).toEqual([]);
            expect(promise.open_threads).toEqual(['Return the key']);
            backend.getChunk.mockResolvedValue({ ...saved, text: '[other] Orrin returned the key.\nRESOLVED: Return the key' });
            await writeEventText(HARBOR, { hash: EVENT_HASH }, { text: '[other] Orrin kept it.', payload: {} }, SETTINGS);
            expect(withThreadStatus([promise], HARBOR)[0].open_threads).toEqual(promise.open_threads);
        } finally {
            forgetIndexedEvents(HARBOR, null);
        }
    });

    it('downgrades observed evidence on either form of manual edit', async () => {
        backend.getChunk.mockResolvedValue(storedEvent({ state_basis: 'observed' }));
        const saved = await writeEventText(HARBOR, { hash: EVENT_HASH }, { text: 'He left.', payload: {} }, SETTINGS);
        expect(saved.metadata.state_basis).toBe('edited');
        expect(saved.metadata.edited_at).toEqual(expect.any(Number));
        expect(announceEventCorrected).toHaveBeenCalledWith(HARBOR);
        await writeEventFields(HARBOR, 'evt-key', { result: 'He returned.' }, SETTINGS);
        expect(backend.insertVectorItems.mock.calls[1][1][0].metadata.state_basis).toBe('edited');
    });

    it('rechecks the loaded audience inside the write turn before paying for an embedding', async () => {
        backend.getChunk.mockResolvedValue(storedEvent({ characters: ['Ana', 'Bo'], informed_characters: ['Bo'] }));
        const accept = stored => stored.informed_characters.includes('Ana');
        expect(await writeEventFields(HARBOR, 'evt-key', { informed_characters: ['Ana'] }, SETTINGS, accept)).toBe(false);
        expect(backend.insertVectorItems).not.toHaveBeenCalled();
    });

    it('updates private knowledge with the visualizer text and rejects an unknown witness', async () => {
        backend.getChunk.mockResolvedValue(storedEvent());
        const text = '[other] A confidence.\nCHARS: Ana, Bo, Cy\nINFORMED: Ana, Bo';
        const point = { hash: EVENT_HASH };
        const saved = await writeEventText(HARBOR, point, { text, payload: {} }, SETTINGS);
        expect(saved.metadata).toMatchObject({ characters: ['Ana', 'Bo', 'Cy'], informed_characters: ['Ana', 'Bo'] });
        await expect(writeEventText(HARBOR, point, { text: text + ', Eli', payload: {} }, SETTINGS)).rejects.toThrow('CHARS');
    });

    it('updates the stored audience and thread lines through the API edit path', async () => {
        backend.getChunk.mockResolvedValue(storedEvent({ characters: ['Ana', 'Bo'], informed_characters: ['Ana', 'Bo'] }));
        await writeEventFields(HARBOR, 'evt-key', { characters: ['Bo'], open_threads: ['Find the lock'] }, SETTINGS);
        const item = backend.insertVectorItems.mock.calls[0][1][0];
        expect(item.metadata).toMatchObject({ informed_characters: ['Bo'], open_threads: ['Find the lock'] });
        expect(item.text).toContain('INFORMED: Bo');
        expect(item.text).toContain('THREADS: Find the lock');
    });

    it("writes the new text from the event as stored now, keeping a link StoryArc wrote after the caller's read, in place", async () => {
        backend.getChunk.mockResolvedValue(storedEvent({ story_links: LINKS }));
        const saved = await writeEventText(HARBOR, { hash: EVENT_HASH, index: 4 }, { text: 'Orrin hid the brass key.', payload: { name: 'Brass key' } }, SETTINGS);
        expect(backend.getChunk).toHaveBeenCalledWith(HARBOR, EVENT_HASH, SETTINGS);
        const metadata = { event_id: 'evt-key', importance: 6, story_links: LINKS, name: 'Brass key', edited_at: expect.any(Number) };
        expect(backend.insertVectorItems).toHaveBeenCalledWith(HARBOR, [{ hash: EVENT_HASH, text: 'Orrin hid the brass key.', index: 4, metadata }], SETTINGS);
        expect(backend.deleteVectorItems).not.toHaveBeenCalled();
        expect(saved).toEqual({ hash: EVENT_HASH, metadata });
    });

    it('edits a forked event stored under a UUID point ID in place, leaving exactly one point', async () => {
        // A fork/import copy in the shared collection lives under tenantPointId(cible, hash):
        // a UUID, while a live write goes under the numeric hash. Editing it must replace
        // that very point (its insert carries the stored point's ID), not add a numeric twin
        // beside it while the equal-hash delete is skipped.
        const FORK_UUID = '1a4878ce-5c53-801a-b07f-7458423215cc';
        const points = new Map([[FORK_UUID, { id: FORK_UUID, hash: EVENT_HASH, text: 'Orrin hid the key.', metadata: { event_id: 'evt-key', importance: 6 } }]]);
        backend.getChunk.mockImplementation(async () => {
            const point = [...points.values()].find(candidate => candidate.hash === EVENT_HASH);
            return point ? { ...point, metadata: { ...point.metadata } } : null;
        });
        backend.insertVectorItems.mockImplementation(async (collectionId, items) => {
            for (const item of items) {
                points.set(String(item.id ?? item.hash), { id: item.id ?? item.hash, hash: item.hash, text: item.text, metadata: item.metadata });
            }
        });
        backend.deleteVectorItems.mockImplementation(async (collectionId, hashes) => {
            for (const [key, point] of [...points]) {
                if (hashes.some(hash => String(hash) === String(point.hash))) points.delete(key);
            }
        });
        const saved = await writeEventText(HARBOR, { hash: EVENT_HASH, index: 4 }, { text: 'Orrin hid the brass key.', payload: {} }, SETTINGS);
        expect(backend.insertVectorItems.mock.calls[0][1][0].id).toBe(FORK_UUID);
        expect(points.size).toBe(1);
        expect([...points.values()][0].id).toBe(FORK_UUID);
        expect([...points.values()][0].text).toBe('Orrin hid the brass key.');
        expect(saved.hash).toBe(EVENT_HASH);
    });

    it('edits a forked point whose hash changes, deleting the UUID predecessor by its old hash', async () => {
        const FORK_UUID = '1a4878ce-5c53-801a-b07f-7458423215cc';
        const points = new Map([[FORK_UUID, { id: FORK_UUID, hash: 5555, text: 'Orrin hid the key.', metadata: { event_id: 'evt-key', importance: 6 } }]]);
        backend.getChunk.mockImplementation(async () => {
            const point = [...points.values()].find(candidate => candidate.hash === 5555);
            return point ? { ...point, metadata: { ...point.metadata } } : null;
        });
        backend.insertVectorItems.mockImplementation(async (collectionId, items) => {
            for (const item of items) {
                points.set(String(item.id ?? item.hash), { id: item.id ?? item.hash, hash: item.hash, text: item.text, metadata: item.metadata });
            }
        });
        backend.deleteVectorItems.mockImplementation(async (collectionId, hashes) => {
            for (const [key, point] of [...points]) {
                if (hashes.some(hash => String(hash) === String(point.hash))) points.delete(key);
            }
        });
        await writeEventText(HARBOR, { hash: 5555, index: 4 }, { text: 'Orrin hid the brass key.', payload: {} }, SETTINGS);
        expect(points.size).toBe(1);
        expect([...points.values()][0].hash).toBe(EVENT_HASH);
        expect([...points.values()][0].text).toBe('Orrin hid the brass key.');
    });

    it('moves an event stored under a text ID to its own ID, then deletes that copy', async () => {
        backend.getChunk.mockResolvedValue({ ...storedEvent(), hash: 5555 });
        const saved = await writeEventText(HARBOR, { hash: 5555, index: 4 }, { text: 'Orrin hid the brass key.', payload: {} }, SETTINGS);
        expect(backend.insertVectorItems.mock.calls[0][1][0].hash).toBe(EVENT_HASH);
        expect(backend.deleteVectorItems).toHaveBeenCalledWith(HARBOR, [5555], SETTINGS);
        expect(backend.insertVectorItems.mock.invocationCallOrder[0]).toBeLessThan(backend.deleteVectorItems.mock.invocationCallOrder[0]);
        expect(saved.hash).toBe(EVENT_HASH);
    });

    it('stores a point with no event ID under an ID from its new text, then deletes its old copy', async () => {
        backend.getChunk.mockResolvedValue({ hash: 1001, text: 'The tide came in.', metadata: { name: 'Tide' } });
        await writeEventText(HARBOR, { hash: 1001, index: 1 }, { text: 'The tide went out.', payload: {} }, SETTINGS);
        expect(backend.insertVectorItems).toHaveBeenCalledWith(HARBOR, [{ hash: getStringHash('The tide went out.'), text: 'The tide went out.', index: 1, metadata: { name: 'Tide' } }], SETTINGS);
        expect(backend.deleteVectorItems).toHaveBeenCalledWith(HARBOR, [1001], SETTINGS);
    });

    it('writes nothing for an event no longer stored', async () => {
        backend.getChunk.mockResolvedValue(null);
        await expect(writeEventText(HARBOR, { hash: EVENT_HASH, index: 4 }, { text: 'Orrin hid the brass key.', payload: {} }, SETTINGS))
            .rejects.toThrow('it could not be read from the collection as stored now (another edit or a delete may have replaced it), so nothing was written');
        expect(backend.insertVectorItems).not.toHaveBeenCalled();
        expect(backend.deleteVectorItems).not.toHaveBeenCalled();
    });

    it("leaves the stored event as it was when the new text cannot be embedded, and reads the provider's answer", async () => {
        backend.getChunk.mockResolvedValue({ ...storedEvent(), hash: 5555 });
        backend.insertVectorItems.mockRejectedValue(new Error('[Qdrant] Failed to insert 1 vectors: 500 Internal Server Error - 429 Too Many Requests'));
        const failure = await writeEventText(HARBOR, { hash: 5555, index: 4 }, { text: 'Orrin hid the brass key.', payload: {} }, SETTINGS).catch(error => error);
        expect(failure.message).toBe('[Qdrant] Failed to insert 1 vectors: 500 Internal Server Error - 429 Too Many Requests');
        expect(failure.embeddingFailure.advice).toMatch(/^The embedding provider is busy or slow right now/);
        expect(backend.deleteVectorItems).not.toHaveBeenCalled();
    });

    it('says the new text is saved, and what was written, when its old copy cannot be deleted', async () => {
        backend.getChunk.mockResolvedValue({ ...storedEvent(), hash: 5555 });
        backend.deleteVectorItems.mockRejectedValue(new Error('Qdrant is down'));
        const failure = await writeEventText(HARBOR, { hash: 5555, index: 4 }, { text: 'Orrin hid the brass key.', payload: {} }, SETTINGS).catch(error => error);
        expect(failure.message).toBe('the new text is saved, but the old copy is still in the collection: Qdrant is down');
        expect(failure.saved).toEqual({ hash: EVENT_HASH, metadata: { event_id: 'evt-key', importance: 6, edited_at: expect.any(Number) } });
    });

    it('waits for a link write under way in the collection, so it reads the links that write stores', async () => {
        let storedLinks = [];
        let endLinkWrite;
        const linkWrite = inFieldWriteTurn(HARBOR, () => new Promise((resolve) => {
            endLinkWrite = () => {
                storedLinks = LINKS;
                resolve();
            };
        }));
        backend.getChunk.mockImplementation(async () => storedEvent({ story_links: storedLinks }));
        const written = writeEventText(HARBOR, { hash: EVENT_HASH, index: 4 }, { text: 'Orrin hid the brass key.', payload: {} }, SETTINGS);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(backend.getChunk).not.toHaveBeenCalled();
        endLinkWrite();
        await linkWrite;
        await written;
        expect(backend.insertVectorItems.mock.calls[0][1][0].metadata.story_links).toEqual(LINKS);
    });
});

describe('an event named by its ID', () => {
    /** An event as insertEvents stores it: its summary in its text alone, its keywords appended to the text. */
    const extractedEvent = (payload = {}) => ({
        hash: EVENT_HASH,
        text: '[decision] Orrin hid the key.\nCAUSE: The guards came.\nCHARS: Orrin\nKEYS: key [KEYWORDS: key]',
        metadata: {
            hash: EVENT_HASH, event_id: 'evt-key', event_type: 'decision', importance: 6, cause: 'The guards came.',
            characters: ['Orrin'], keywords: ['key'], messageIndex: 12, story_links: LINKS, ...payload,
        },
    });

    it('builds its text again from the event as stored now with a changed summary, and embeds it in place, its links kept', async () => {
        backend.getChunk.mockResolvedValue(extractedEvent());
        expect(await writeEventFields(HARBOR, 'evt-key', { summary: 'Orrin hid the brass key.', characters: ['Orrin', 'Wren'] }, SETTINGS)).toBe(true);
        expect(backend.getChunk).toHaveBeenCalledWith(HARBOR, EVENT_HASH, SETTINGS);
        const [[collectionId, [item], settings]] = backend.insertVectorItems.mock.calls;
        expect([collectionId, settings]).toEqual([HARBOR, SETTINGS]);
        expect(item.hash).toBe(EVENT_HASH);
        expect(item.text).toBe('[decision] Orrin hid the brass key.\nCAUSE: The guards came.\nCHARS: Orrin, Wren\nKEYS: key');
        expect(item.metadata).toEqual({
            event_id: 'evt-key', event_type: 'decision', importance: 6, cause: 'The guards came.', characters: ['Orrin', 'Wren'],
            keywords: ['key'], messageIndex: 12, story_links: LINKS, edited_at: expect.any(Number),
        });
        expect(item.index).toBeUndefined();
        expect(backend.deleteVectorItems).not.toHaveBeenCalled();
        expect(backend.updateChunkMetadata).not.toHaveBeenCalled();
    });

    it('moves an event whose cast changed to its new subject in the subject index', async () => {
        const { indexCollectionEvents, newestPositionOf, forgetIndexedEvents } = await import('../src/features/eventbase/eventbase-subject-index.js');
        const betrayal = { hash: EVENT_HASH, text: '[betrayal] Alice betrays Bob.', metadata: { hash: EVENT_HASH, event_id: 'evt-key', event_type: 'betrayal', characters: ['Alice', 'Bob'], source_window_end: 50 } };
        indexCollectionEvents(HARBOR, [betrayal.metadata]);
        backend.getChunk.mockResolvedValue(betrayal);
        expect(await writeEventFields(HARBOR, 'evt-key', { characters: ['Alice', 'Carol'] }, SETTINGS)).toBe(true);
        expect(newestPositionOf(HARBOR, 'link:alice|bob')).toBeNull();
        expect(newestPositionOf(HARBOR, 'link:alice|carol')).toBe(50);
        forgetIndexedEvents(HARBOR, null);
    });

    it('sets importance alone on the stored event, with no embedding', async () => {
        backend.getChunk.mockResolvedValue(extractedEvent());
        expect(await writeEventFields(HARBOR, 'evt-key', { importance: 9 }, SETTINGS)).toBe(true);
        expect(backend.updateChunkMetadata).toHaveBeenCalledWith(HARBOR, EVENT_HASH, { importance: 9 }, SETTINGS);
        expect(backend.insertVectorItems).not.toHaveBeenCalled();
    });

    it('writes nothing for an ID no stored event holds, nor for a point of another event', async () => {
        backend.getChunk.mockResolvedValue(null);
        expect(await writeEventFields(HARBOR, 'evt-key', { importance: 9 }, SETTINGS)).toBe(false);
        expect(await writeEventFields(HARBOR, 'evt-key', { cause: 'The tide rose.' }, SETTINGS)).toBe(false);
        backend.getChunk.mockResolvedValue(extractedEvent({ event_id: 'evt-door' }));
        expect(await writeEventFields(HARBOR, 'evt-key', { importance: 9 }, SETTINGS)).toBe(false);
        expect(await writeEventFields(HARBOR, 'evt-key', { cause: 'The tide rose.' }, SETTINGS)).toBe(false);
        expect(backend.updateChunkMetadata).not.toHaveBeenCalled();
        expect(backend.insertVectorItems).not.toHaveBeenCalled();
    });

    it('reads events by their IDs, in order, each with its summary from its text, null for one no stored event holds', async () => {
        backend.getChunk.mockImplementation(async (collectionId, hash) => (hash === EVENT_HASH ? extractedEvent() : null));
        const events = await readEventsById(HARBOR, ['evt-gone', 'evt-key'], SETTINGS);
        expect(backend.getChunk.mock.calls.map(([, hash]) => hash)).toEqual([pointHashOf('evt-gone'), EVENT_HASH]);
        expect(events).toEqual([null, { hash: EVENT_HASH, summary: 'Orrin hid the key.', metadata: extractedEvent().metadata }]);
    });
});

describe('deleteEventPoints', () => {
    const points = [
        { hash: 2001, metadata: { event_id: 'evt-tide', source_window_start: 4 } },
        { hash: 2002, metadata: {} },
        { hash: 2003 },
    ];
    const REGISTRY_KEY = `qdrant:${HARBOR}`;
    const linker = {
        _hash: 3001, event_id: 'evt-linker', source_window_start: 1, updates: 'evt-tide',
        story_links: [{ event_id: 'evt-tide', type: 'continues', thread: 'The tide' }, { event_id: 'evt-door', type: 'reveals', thread: '' }],
    };
    const bystander = {
        _hash: 3002, event_id: 'evt-door', source_window_start: 2,
        story_links: [{ event_id: 'evt-tide', type: 'continues', thread: 'The gate' }],
    };
    const keeper = {
        _hash: 3003, event_id: 'evt-keep', source_window_start: 3, updates: 'evt-door',
        story_links: [{ event_id: 'evt-door', type: 'caused_by', thread: '' }],
    };

    it("deletes the points, keeps the events' windows read, and tells their IDs once they are gone", async () => {
        backend.deleteVectorItems.mockImplementation(async () => {
            expect(keepWindowsOfRemovedEvents).not.toHaveBeenCalled();
            expect(announceEventsRemoved).not.toHaveBeenCalled();
        });
        await deleteEventPoints(HARBOR, points, SETTINGS);
        expect(backend.deleteVectorItems).toHaveBeenCalledWith(HARBOR, [2001, 2002, 2003], SETTINGS);
        expect(keepWindowsOfRemovedEvents).toHaveBeenCalledWith(HARBOR, [{ event_id: 'evt-tide', source_window_start: 4 }, {}, {}], SETTINGS);
        expect(announceEventsRemoved).toHaveBeenCalledWith(HARBOR, ['evt-tide']);
        expect(setEventsPinned).toHaveBeenCalledWith(REGISTRY_KEY, [2001, 2002, 2003], false);
    });

    it('waits for the kept windows and the emptied-collection check before telling the removal', async () => {
        let finishKeeping;
        keepWindowsOfRemovedEvents.mockImplementationOnce(() => new Promise(resolve => { finishKeeping = resolve; }));
        const deleting = deleteEventPoints(HARBOR, [{ hash: 2001, metadata: { event_id: 'evt-tide' } }], SETTINGS);
        await vi.waitFor(() => expect(keepWindowsOfRemovedEvents).toHaveBeenCalled());
        expect(announceEventsRemoved).not.toHaveBeenCalled();

        finishKeeping();
        await deleting;
        expect(announceEventsRemoved).toHaveBeenCalledWith(HARBOR, ['evt-tide']);
    });

    it('changes nothing else when the delete does not get through', async () => {
        backend.deleteVectorItems.mockRejectedValue(new Error('Qdrant is down'));
        await expect(deleteEventPoints(HARBOR, points, SETTINGS)).rejects.toThrow('Qdrant is down');
        expect(keepWindowsOfRemovedEvents).not.toHaveBeenCalled();
        expect(announceEventsRemoved).not.toHaveBeenCalled();
        expect(readStoredEvents).not.toHaveBeenCalled();
        expect(setEventsPinned).not.toHaveBeenCalled();
        expect(backend.updateChunkMetadata).not.toHaveBeenCalled();
    });

    it('drops the StoryArc links and updates that pointed at a deleted event, and unpins it, leaving other events whole', async () => {
        readStoredEvents.mockResolvedValue([linker, bystander, keeper]);

        await deleteEventPoints(HARBOR, [{ hash: 2001, metadata: { event_id: 'evt-tide', source_window_start: 4 } }], SETTINGS);

        expect(setEventsPinned).toHaveBeenCalledTimes(1);
        expect(setEventsPinned).toHaveBeenCalledWith(REGISTRY_KEY, [2001], false);
        expect(backend.updateChunkMetadata).toHaveBeenCalledTimes(2);
        expect(backend.updateChunkMetadata).toHaveBeenCalledWith(HARBOR, 3001, {
            story_links: [{ event_id: 'evt-door', type: 'reveals', thread: '' }],
            updates: null,
        }, SETTINGS);
        expect(backend.updateChunkMetadata).toHaveBeenCalledWith(HARBOR, 3002, { story_links: [] }, SETTINGS);
        expect(backend.updateChunkMetadata).not.toHaveBeenCalledWith(HARBOR, 3003, expect.anything(), SETTINGS);
    });

    it('leaves every other event alone when the deleted event is no link target, its pin alone going', async () => {
        const other = { _hash: 3004, event_id: 'evt-other', source_window_start: 5, story_links: [{ event_id: 'evt-tide', type: 'continues', thread: '' }] };
        readStoredEvents.mockResolvedValue([linker, bystander, keeper, other]);

        await deleteEventPoints(HARBOR, [{ hash: 3004, metadata: { event_id: 'evt-other' } }], SETTINGS);

        expect(setEventsPinned).toHaveBeenCalledTimes(1);
        expect(setEventsPinned).toHaveBeenCalledWith(REGISTRY_KEY, [3004], false);
        expect(backend.updateChunkMetadata).not.toHaveBeenCalled();
    });

    it('drops a link that pointed at an event ID with no other event holding one, and keeps links to surviving events', async () => {
        const pointing = { _hash: 3005, event_id: 'evt-pointing', source_window_start: 6, story_links: [{ event_id: 'evt-gone', type: 'reveals', thread: 'The key' }], updates: 'evt-door' };
        readStoredEvents.mockResolvedValue([pointing, keeper]);

        await deleteEventPoints(HARBOR, [{ hash: 2005, metadata: { event_id: 'evt-gone' } }], SETTINGS);

        expect(backend.updateChunkMetadata).toHaveBeenCalledWith(HARBOR, 3005, { story_links: [] }, SETTINGS);
        expect(backend.updateChunkMetadata).not.toHaveBeenCalledWith(HARBOR, 3003, expect.anything(), SETTINGS);
    });

    it('unpins a deleted chunk without reading the collection when it holds no event ID', async () => {
        await deleteEventPoints(HARBOR, [{ hash: 2004, metadata: { name: 'Tide' } }], SETTINGS);

        expect(setEventsPinned).toHaveBeenCalledWith(REGISTRY_KEY, [2004], false);
        expect(readStoredEvents).not.toHaveBeenCalled();
        expect(backend.updateChunkMetadata).not.toHaveBeenCalled();
    });

    it('uses the StoryArc listing this page already read instead of reading the collection again', async () => {
        const { setCachedStoryEvents, invalidateStoryEventsCache } = await import('../src/features/eventbase/story-arc-events-cache.js');
        invalidateStoryEventsCache();
        setCachedStoryEvents(HARBOR, [linker, keeper], { source: 'qdrant|:' });
        try {
            await deleteEventPoints(HARBOR, [{ hash: 2001, metadata: { event_id: 'evt-tide' } }], SETTINGS);
            expect(readStoredEvents).not.toHaveBeenCalled();
            expect(backend.updateChunkMetadata).toHaveBeenCalledWith(HARBOR, 3001, {
                story_links: [{ event_id: 'evt-door', type: 'reveals', thread: '' }],
                updates: null,
            }, SETTINGS);
        } finally {
            invalidateStoryEventsCache();
        }
    });

    it('keeps the deletion when the collection cannot be read to clean its links, and logs why', async () => {
        readStoredEvents.mockRejectedValueOnce(new Error('Qdrant is down'));

        await expect(deleteEventPoints(HARBOR, [{ hash: 2001, metadata: { event_id: 'evt-tide' } }], SETTINGS)).resolves.toBeUndefined();

        expect(announceEventsRemoved).toHaveBeenCalledWith(HARBOR, ['evt-tide']);
        expect(setEventsPinned).toHaveBeenCalledWith(REGISTRY_KEY, [2001], false);
        expect(backend.updateChunkMetadata).not.toHaveBeenCalled();
        expect(logWarn).toHaveBeenCalledWith(expect.stringContaining('Could not read'), expect.any(Error));
    });
});

describe('an edit of an event that updates an earlier one', () => {
    const OLDER = { event_id: 'old', text: '[item] Mira owns the ring.', source_window_end: 5 };
    const TEXT = '[item] Mira gave the ring to Tom.';
    const EDITED = '[item] Mira sold the ring to Tom.';
    const PAYLOAD = { event_id: 'evt-key', event_type: 'item', importance: 6, source_window_end: 9, updates: 'old' };

    // Qdrant answers a point with its text and hash in the payload too; Standard's payload holds neither.
    it.each([['Qdrant', { ...PAYLOAD, hash: EVENT_HASH, text: TEXT }], ['Standard', PAYLOAD]])('recalls its new text, as %s stores it', async (_, metadata) => {
        const { indexCollectionEvents, updateLookupFor } = await import('../src/features/eventbase/eventbase-subject-index.js');
        const { resolveUpdateLinks } = await import('../src/features/eventbase/eventbase-updates-core.js');
        const recalled = () => {
            const event = { ...OLDER };
            const { events, marks } = resolveUpdateLinks([event], { collectionIdOf: () => HARBOR, lookupFor: updateLookupFor });
            return { text: events[0].text, summary: marks.get(event).supersededBy.summary };
        };
        backend.getChunk.mockResolvedValue({ hash: EVENT_HASH, text: TEXT, metadata });

        indexCollectionEvents(HARBOR, [OLDER, { ...PAYLOAD, text: TEXT }]);
        await writeEventText(HARBOR, { hash: EVENT_HASH }, { text: EDITED, payload: {} }, SETTINGS);
        expect(recalled()).toEqual({ text: EDITED, summary: 'Mira sold the ring to Tom.' });

        indexCollectionEvents(HARBOR, [OLDER, { ...PAYLOAD, text: TEXT }]);
        await writeEventFields(HARBOR, 'evt-key', { summary: 'Mira sold the ring to Tom.' }, SETTINGS);
        expect(recalled()).toEqual({ text: EDITED, summary: 'Mira sold the ring to Tom.' });
    });
});
