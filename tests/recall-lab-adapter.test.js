/**
 * Recall Lab's EventBase adapter (src/features/recall-lab/recall-lab-eventbase.js): the
 * preflight refuses a chat with no collection in use or a paused one, one question runs
 * the reply preview without injecting anything, and the preview's events map to event IDs
 * and UTF-8 bytes. Host modules are mocked; the seams are also injectable.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/features/eventbase/index.js', async () => {
    const hashes = await vi.importActual('../src/features/eventbase/eventbase-message-hash.js');
    const schema = await vi.importActual('../src/features/eventbase/eventbase-schema.js');
    return { collectionInUse: vi.fn(), previewEventBaseRetrieval: vi.fn(), distinguishRepeats: hashes.distinguishRepeats, sourceMessageHashes: hashes.sourceMessageHashes, parseEmbedText: schema.parseEmbedText };
});
vi.mock('../src/sillytavern/chat.js', () => ({ getContext: vi.fn(), getCurrentChatId: vi.fn(), chat_metadata: {} }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../src/shared/chat-messages.js', () => ({ chatMessages: vi.fn(), storyMessages: vi.fn(() => []) }));
vi.mock('../src/features/collections/index.js', () => ({ getCollectionListing: vi.fn(() => []), collectionNameOf: vi.fn() }));
vi.mock('../src/features/vector-backend/index.js', async () => {
    const chunks = await vi.importActual('../src/features/vector-backend/stored-chunk.js');
    return { listChunks: vi.fn(), textWithoutKeywordSuffix: chunks.textWithoutKeywordSuffix, textWithKeywordSuffix: chunks.textWithKeywordSuffix };
});

const { createEventBaseAdapter } = await import('../src/features/recall-lab/recall-lab-eventbase.js');
const collections = await import('../src/features/collections/index.js');

const chat = [{ name: 'Ana', mes: 'Bonjour.' }];

describe('createEventBaseAdapter', () => {
    it('refuses a run without a chat, without a collection in use, or with a paused one', () => {
        const noChat = createEventBaseAdapter({ inUse: () => ({ collection: { collectionId: 'c' } }), readChat: () => [] });
        expect(noChat.preflight({})).toEqual({ ok: false, error: 'Open a chat before running Recall Lab.' });

        const noCollection = createEventBaseAdapter({ inUse: () => ({ collection: null }), readChat: () => chat });
        expect(noCollection.preflight({})).toEqual({ ok: false, error: 'This chat has no EventBase collection in use. Lock one in the Database Browser.' });

        const paused = createEventBaseAdapter({
            inUse: () => ({ collection: { collectionId: 'c', isPaused: true } }),
            readChat: () => chat,
        });
        expect(paused.preflight({})).toMatchObject({ ok: false, error: expect.stringContaining('paused') });
    });

    it('reports the collection in use on a ready chat', () => {
        const adapter = createEventBaseAdapter({
            inUse: () => ({ collection: { collectionId: 'col-1', name: 'Chat events', chatUUID: 'uuid-1', isPaused: false } }),
            readChat: () => chat,
        });
        expect(adapter.preflight({})).toMatchObject({ ok: true, chatId: 'uuid-1', collectionId: 'col-1', collectionName: 'Chat events' });
        expect(adapter.preflight({})).not.toHaveProperty('error');
    });

    it('runs one question through the preview without injecting, mapping events, bytes and failures', async () => {
        const preview = vi.fn(async () => ({
            injectionText: 'The following records describe past story events.\n<events>\nAna took the key.\n</events>',
            events: [
                { event_id: 'ev-1', text: 'Ana took the key.' },
                { _hash: 42, text: 'An event with no id.' },
                { event_id: 7, text: 'A numeric id.' },
                { text: 'No id nor hash.' },
            ],
            resolvedEventIds: ['ev-1'],
            failureMessage: '',
        }));
        const readContext = () => ({ maxContext: 8192 });
        const adapter = createEventBaseAdapter({ preview, readChat: () => chat, readContext });
        const result = await adapter.runQuery({ id: 'q1', query: 'Where is the key?' }, { settings: { a: 1 }, contextSize: null });
        expect(preview).toHaveBeenCalledWith({
            chat,
            searchText: 'Where is the key?',
            settings: { a: 1, eventbase_inspector_enabled: true, eventbase_reuse_search_on_swipe: false },
            testMessage: 'Where is the key?',
            isQuiet: true,
            contextSize: 8192,
        });
        expect(result.injectedEventIds).toEqual(['ev-1', '42', '7']);
        expect(result.resolvedEventIds).toEqual(['ev-1']);
        expect(result.injectedBytes).toBe(new TextEncoder().encode('The following records describe past story events.\n<events>\nAna took the key.\n</events>').length);
        expect(result.injectionText).toContain('Ana took the key.');
        expect(result.failureMessage).toBe('');
    });

    it('asks the preview for its own trace (inspector on, reuse off) on a copy, and returns it when present', async () => {
        const trace = {
            candidates: [{ key: 'ev-1', status: 'deduped', rank: null, note: 'Dropped as a duplicate.', summary: 'not exported' }],
            truncated: false,
            totalCandidates: 1,
            finalized: true,
        };
        const preview = vi.fn(async () => ({ injectionText: 'x', events: [], failureMessage: '', retrievalTrace: trace }));
        const settings = { a: 1, eventbase_inspector_enabled: false, eventbase_reuse_search_on_swipe: true };
        const adapter = createEventBaseAdapter({ preview, readChat: () => chat, readContext: () => ({}) });
        const result = await adapter.runQuery({ query: 'q' }, { settings });
        expect(preview.mock.calls[0][0].settings).toEqual({ a: 1, eventbase_inspector_enabled: true, eventbase_reuse_search_on_swipe: false });
        expect(settings).toEqual({ a: 1, eventbase_inspector_enabled: false, eventbase_reuse_search_on_swipe: true });
        expect(result.retrievalTrace).toBe(trace);
        const withoutTrace = await createEventBaseAdapter({
            preview: vi.fn(async () => ({ injectionText: 'x', events: [], failureMessage: '' })),
            readChat: () => chat,
            readContext: () => ({}),
        }).runQuery({ query: 'q' }, { settings: {} });
        expect(withoutTrace).not.toHaveProperty('retrievalTrace');
    });

    it('passes an explicit context size over the host one and tolerates empty previews', async () => {
        const preview = vi.fn(async () => ({ injectionText: null, events: [], failureMessage: 'timed out' }));
        const readContext = vi.fn(() => ({ maxContext: 8192 }));
        const adapter = createEventBaseAdapter({ preview, readChat: () => chat, readContext });
        const result = await adapter.runQuery({ query: 'q' }, { settings: {}, contextSize: 32768 });
        expect(preview.mock.calls[0][0].contextSize).toBe(32768);
        expect(readContext).not.toHaveBeenCalled();
        expect(result).toEqual({ injectedEventIds: [], resolvedEventIds: [], injectedEvents: [], injectedBytes: 0, injectionText: '', failureMessage: 'timed out' });
    });

    it('runQuery reads only the collection it is given and returns the injected events', async () => {
        const stored = { event_id: 'ev-1', event_type: 'item_acquired', summary: 'Ana took the key.', source_message_hashes: ['1', '2'], source_window_start: 0, source_window_end: 1 };
        const preview = vi.fn(async () => ({ injectionText: 'x', events: [stored], failureMessage: '' }));
        const copy2 = { registryKey: 'qdrant:vf_eventbase_copy2', collectionId: 'vf_eventbase_copy2' };
        const adapter = createEventBaseAdapter({ preview, readChat: () => chat, readContext: () => ({}) });
        const result = await adapter.runQuery({ id: 'q1', query: 'Key?' }, { settings: {}, collection: copy2 });
        expect(preview.mock.calls[0][0].onlyCollection).toBe(copy2);
        expect(result.injectedEvents).toEqual([stored]);
        await adapter.runQuery({ id: 'q1', query: 'Key?' }, { settings: {} });
        expect(preview.mock.calls[1][0]).not.toHaveProperty('onlyCollection');
    });

    it('takes each event summary from its text, where EventBase stores it', async () => {
        const { textWithKeywordSuffix } = await import('../src/features/vector-backend/index.js');
        // As insertEvents writes it: no summary in the metadata, the embed text carries it (and the keywords after it).
        const text = textWithKeywordSuffix('[item_lost] Tav loses his dwarven armour\nCharacters: Tav', ['armour']);
        const metadata = { event_id: 'ev-1', event_type: 'item_lost', source_message_hashes: ['1'] };
        const listCollectionChunks = vi.fn(async () => ({ total: 1, items: [{ hash: 7, text, metadata }] }));
        const preview = vi.fn(async () => ({ injectionText: 'x', events: [{ ...metadata, text, _hash: 7 }], failureMessage: '' }));
        const adapter = createEventBaseAdapter({ preview, listCollectionChunks, readChat: () => chat, readContext: () => ({}) });
        const [stored] = await adapter.readCollectionEvents({ collectionId: 'c' }, {});
        expect(stored).toMatchObject({ event_id: 'ev-1', summary: 'Tav loses his dwarven armour', _hash: 7 });
        const { injectedEvents } = await adapter.runQuery({ id: 'q', query: 'armour?' }, { settings: {} });
        expect(injectedEvents[0]).toMatchObject({ event_id: 'ev-1', summary: 'Tav loses his dwarven armour' });
    });

    it('the preflight hands back the collection in use itself', () => {
        const collection = { collectionId: 'col-1', name: 'Chat events', chatUUID: 'uuid-1', isPaused: false };
        const adapter = createEventBaseAdapter({ inUse: () => ({ collection }), readChat: () => chat });
        expect(adapter.preflight({}).collection).toBe(collection);
    });

    const page = (from, count) => Array.from({ length: count }, (_, i) => ({ hash: from + i, text: 't', metadata: { event_id: `e${from + i}`, summary: 's' } }));

    it('readCollectionEvents reads every page', async () => {
        const listCollectionChunks = vi.fn(async (_, __, { offset }) => ({ items: offset === 0 ? page(0, 500) : page(500, 200), total: 700 }));
        const adapter = createEventBaseAdapter({ listCollectionChunks, readChat: () => chat });
        const events = await adapter.readCollectionEvents({ collectionId: 'c', name: 'Copy 2' }, {}, {});
        expect(events).toHaveLength(700);
        expect(events[699]).toEqual({ event_id: 'e699', summary: 's', _hash: 699 });
        expect(listCollectionChunks.mock.calls.map(call => [call[0], call[2].offset, call[2].limit])).toEqual([['c', 0, 500], ['c', 500, 500]]);
    });

    it('stops when the collection changes while it is read, as an extraction writing to it would', async () => {
        const listCollectionChunks = vi.fn(async (_, __, { offset }) => (offset === 0 ? { items: page(0, 500), total: 700 } : { items: page(500, 203), total: 703 }));
        const adapter = createEventBaseAdapter({ listCollectionChunks, readChat: () => chat });
        await expect(adapter.readCollectionEvents({ collectionId: 'c', name: 'Copy 2' }, {}, {}))
            .rejects.toThrow('Collection Copy 2 changed while it was read (700, then 703 events). Wait for the extraction to end, then run again.');
    });

    it('stops on a listing shorter than its total', async () => {
        const listCollectionChunks = vi.fn(async (_, __, { offset }) => ({ items: offset === 0 ? page(0, 500) : [], total: 700 }));
        const adapter = createEventBaseAdapter({ listCollectionChunks, readChat: () => chat });
        await expect(adapter.readCollectionEvents({ collectionId: 'c', name: 'Copy 2' }, {}, {}))
            .rejects.toMatchObject({ name: 'RecallLabError', message: expect.stringMatching(/Copy 2 could not be read in full \(500 of 700 events\)/) });
    });

    it('stops when the listing ignores the offset and answers its first page again', async () => {
        const listCollectionChunks = vi.fn(async () => ({ items: page(0, 500), total: 700 }));
        const adapter = createEventBaseAdapter({ listCollectionChunks, readChat: () => chat });
        await expect(adapter.readCollectionEvents({ collectionId: 'c', name: 'Copy 2' }, {}, {}))
            .rejects.toMatchObject({ name: 'RecallLabError', message: expect.stringMatching(/Copy 2 could not be read in full \(the listing repeated event 0 .*ignores the offset\)/) });
        expect(listCollectionChunks).toHaveBeenCalledTimes(2);
    });

    it('stops on a listing with no total or an item without metadata', async () => {
        const noTotal = createEventBaseAdapter({ listCollectionChunks: async () => ({ items: page(0, 3) }), readChat: () => chat });
        await expect(noTotal.readCollectionEvents({ collectionId: 'c', name: 'C' }, {}, {})).rejects.toMatchObject({ name: 'RecallLabError' });
        const bare = createEventBaseAdapter({ listCollectionChunks: async () => ({ items: [{ hash: 1, text: 't' }], total: 1 }), readChat: () => chat });
        await expect(bare.readCollectionEvents({ collectionId: 'c', name: 'C' }, {}, {})).rejects.toMatchObject({ name: 'RecallLabError' });
    });

    it('stops on the hashes-only listing a backend falls back to', async () => {
        // Standard's native fallback (plugin down or failing): every item has an empty metadata object.
        const fallback = createEventBaseAdapter({ listCollectionChunks: async () => ({ items: [{ hash: 1, text: '', metadata: {} }, { hash: 2, text: '', metadata: {} }], total: 2 }), readChat: () => chat });
        await expect(fallback.readCollectionEvents({ collectionId: 'c', name: 'C' }, {}, {}))
            .rejects.toMatchObject({ name: 'RecallLabError', message: expect.stringContaining('without its data') });
    });

    it('listCollections lists EventBase collections of the current backend by name, no archives', () => {
        const listCollectionEntries = () => [
            { registryKey: 'qdrant:vf_eventbase_qdrant_b', collectionId: 'vf_eventbase_qdrant_b', backend: 'qdrant', isOwn: true, name: 'Copy 2' },
            { registryKey: 'qdrant:vf_eventbase_qdrant_a', collectionId: 'vf_eventbase_qdrant_a', backend: 'qdrant', isOwn: true, name: 'Copy 1' },
            { registryKey: 'standard:vf_eventbase_standard_c', collectionId: 'vf_eventbase_standard_c', backend: 'standard', isOwn: true, name: 'Other backend' },
            { registryKey: 'qdrant:vf_archiveevent_qdrant_d', collectionId: 'vf_archiveevent_qdrant_d', backend: 'qdrant', isOwn: true, name: 'Archive' },
            { registryKey: 'qdrant:vf_lorebase_qdrant_e', collectionId: 'vf_lorebase_qdrant_e', backend: 'qdrant', isOwn: true, name: 'Lore' },
            { registryKey: 'qdrant:vf_eventbase_qdrant_foreign', collectionId: 'vf_eventbase_qdrant_foreign', backend: 'qdrant', isOwn: false, name: 'Another persona' },
        ];
        const adapter = createEventBaseAdapter({ listCollectionEntries, readChat: () => chat });
        expect(adapter.listCollections({ vector_backend: 'qdrant' })).toEqual([
            { registryKey: 'qdrant:vf_eventbase_qdrant_a', collectionId: 'vf_eventbase_qdrant_a', name: 'Copy 1' },
            { registryKey: 'qdrant:vf_eventbase_qdrant_b', collectionId: 'vf_eventbase_qdrant_b', name: 'Copy 2' },
        ]);
        expect(adapter.collectionFor('qdrant:vf_eventbase_qdrant_b', { vector_backend: 'qdrant' })).toMatchObject({ registryKey: 'qdrant:vf_eventbase_qdrant_b', collectionId: 'vf_eventbase_qdrant_b', name: 'Copy 2' });
        expect(adapter.collectionFor('qdrant:vf_gone', { vector_backend: 'qdrant' })).toBeNull();
        // Another persona's collection is never offered, nor selectable as profile B (COL2-04).
        expect(adapter.collectionFor('qdrant:vf_eventbase_qdrant_foreign', { vector_backend: 'qdrant' })).toBeNull();
    });

    it('lists collections from the registry, named as the Database Browser names them', () => {
        collections.getCollectionListing.mockReturnValueOnce([
            { registryKey: 'qdrant:vf_eventbase_qdrant_a', collectionId: 'vf_eventbase_qdrant_a', backend: 'qdrant', isOwn: true },
            { registryKey: 'qdrant:vf_eventbase_qdrant_b', collectionId: 'vf_eventbase_qdrant_b', backend: 'qdrant', isOwn: true },
        ]);
        collections.collectionNameOf.mockImplementation(key => (key.endsWith('_a') ? 'Copy 1' : ''));
        expect(createEventBaseAdapter({ readChat: () => chat }).listCollections({ vector_backend: 'qdrant' })).toEqual([
            { registryKey: 'qdrant:vf_eventbase_qdrant_a', collectionId: 'vf_eventbase_qdrant_a', name: 'Copy 1' },
            { registryKey: 'qdrant:vf_eventbase_qdrant_b', collectionId: 'vf_eventbase_qdrant_b', name: 'vf_eventbase_qdrant_b' },
        ]);
    });

    it('readChatMessageHashes hashes the open chat as EventBase does, repeats told apart', async () => {
        const { hashSourceMessage } = await vi.importActual('../src/features/eventbase/eventbase-message-hash.js');
        const twice = [{ name: 'Ana', mes: 'Oui.' }, { name: 'Ana', mes: 'Oui.' }];
        const hashes = createEventBaseAdapter({ readStory: () => twice }).readChatMessageHashes();
        expect(hashes).toContain(String(hashSourceMessage(twice[0])));
        expect(new Set(hashes).size).toBeGreaterThanOrEqual(2);
    });

    it('readChatMessageHashes reads the messages EventBase reads, not the raw chat', async () => {
        const { distinguishRepeats, sourceMessageHashes } = await vi.importActual('../src/features/eventbase/eventbase-message-hash.js');
        const story = [{ name: 'Ana', mes: 'Oui.' }, { name: 'Ana', mes: 'Oui.' }];
        const raw = [story[0], { name: 'System', mes: 'Oui.', is_system: true }, story[1]];
        const hashes = createEventBaseAdapter({ readChat: () => raw, readStory: () => story }).readChatMessageHashes();
        expect(hashes).toEqual(distinguishRepeats(story).flatMap(sourceMessageHashes));
    });
});
