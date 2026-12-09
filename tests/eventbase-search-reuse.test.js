import { describe, it, expect, beforeEach, vi } from 'vitest';
vi.mock('../src/sillytavern/log.js', () => ({ log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../src/features/collections/collection-metadata.js', () => {
    const meta = new Map();
    return {
        getCollectionMeta: key => meta.get(key) ?? {},
        setCollectionMeta: (key, patch) => meta.set(key, { ...(meta.get(key) ?? {}), ...patch }),
    };
});
import {
    searchReuseKey, reusableSearch, keepSearch, forgetReusableSearch, reuseEpoch, SEARCH_REUSE_TTL_MS,
} from '../src/shared/eventbase-search-reuse.js';
import {
    announceEventsRemoved, announceCollectionInUseChanged, announceEntityNamesMerged, announceEntityNameSplit,
} from '../src/features/eventbase/eventbase-announcements.js';
import { invalidateStoryEventsCache } from '../src/features/eventbase/story-arc-events-cache.js';
import { setEventsPinned } from '../src/features/collections/eventbase-pins.js';

const CHAT = [
    { is_user: true, name: 'You', mes: 'We ride at dawn' },
    { is_user: false, name: 'Marc', mes: 'Then I sharpen my sword' },
    { is_system: true, mes: 'note' },
    { is_user: true, name: 'You', mes: 'Marc draws his sword' },
];
const inputs = (overrides = {}) => ({
    chatUUID: 'chat',
    chat: CHAT,
    searchText: 'Marc draws his sword',
    keywordQuery: 'Marc draws his sword',
    collections: [['own', 'qdrant:own'], ['archive', 'qdrant:archive']],
    settings: { eventbase_retrieval_top_k: 8, collections: { a: 1 } },
    ...overrides,
});
const turnSearch = { events: [{ event_id: 'e' }], debug: {} };
/** Keeps the search for the default inputs, as a reply that started now would. */
const keep = (now = Date.now()) => keepSearch(searchReuseKey(inputs()), turnSearch, reuseEpoch(), now);

describe('the reusable search', () => {
    beforeEach(() => forgetReusableSearch());

    it('gives the kept search for the same key, under the time limit', () => {
        keep(1000);
        expect(reusableSearch(searchReuseKey(inputs()), 1000 + SEARCH_REUSE_TTL_MS - 1)).toBe(turnSearch);
        expect(reusableSearch(searchReuseKey(inputs()), 1000 + SEARCH_REUSE_TTL_MS + 1)).toBeNull();
    });

    it('gives nothing for another key, or once forgotten', () => {
        keep(0);
        expect(reusableSearch(searchReuseKey(inputs({ searchText: 'Elena runs' })), 0)).toBeNull();
        forgetReusableSearch();
        expect(reusableSearch(searchReuseKey(inputs()), 0)).toBeNull();
    });

    it('changes the key with each input the search reads', () => {
        const base = searchReuseKey(inputs());
        const editedEarlier = CHAT.map((message, place) => (place === 0 ? { ...message, mes: 'We ride at dusk' } : message));
        for (const change of [
            { chatUUID: 'other' }, { chat: editedEarlier }, { chat: [...CHAT, { is_user: false, name: 'Marc', mes: 'Done' }] },
            { searchText: 'x' }, { keywordQuery: 'x' },
            { collections: [['own', 'qdrant:own']] }, { collections: [['own', 'qdrant:own'], ['other', 'qdrant:archive']] },
            { settings: { eventbase_retrieval_top_k: 9, collections: { a: 1 } } },
        ]) {
            expect(searchReuseKey(inputs(change)), JSON.stringify(Object.keys(change))).not.toBe(base);
        }
    });

    it('ignores object settings, system messages and the collections\' order', () => {
        const base = searchReuseKey(inputs());
        expect(searchReuseKey(inputs({ settings: { eventbase_retrieval_top_k: 8, collections: { a: 2, b: 3 } } }))).toBe(base);
        expect(searchReuseKey(inputs({ collections: [['archive', 'qdrant:archive'], ['own', 'qdrant:own']] }))).toBe(base);
        expect(searchReuseKey(inputs({ chat: CHAT.filter(message => !message.is_system) }))).toBe(base);
    });

    it('keeps no search that ran across a forget', () => {
        const epochAtStart = reuseEpoch();
        announceEntityNamesMerged({ collectionKey: 'qdrant:own', keptName: 'Marc', otherNames: ['M'] });
        keepSearch(searchReuseKey(inputs()), turnSearch, epochAtStart);
        expect(reusableSearch(searchReuseKey(inputs()))).toBeNull();
    });

    it('is forgotten by removals, a new collection in use, entity names merged or split, any write and a pin', () => {
        setEventsPinned('qdrant:own', [7], false);
        for (const change of [
            () => announceEventsRemoved('own', ['e']),
            () => announceCollectionInUseChanged({ chatId: 'chat', collectionId: 'other' }),
            () => announceEntityNamesMerged({ collectionKey: 'qdrant:own', keptName: 'Marc', otherNames: ['M'] }),
            () => announceEntityNameSplit({ collectionKey: 'qdrant:own', keptName: 'Marc', splitName: 'M' }),
            // A write under the bare collection ID, as insertEvents and the event edits pass it.
            () => invalidateStoryEventsCache('own'),
            () => setEventsPinned('qdrant:own', [7], true),
            () => setEventsPinned('qdrant:own', [7], false),
        ]) {
            keep();
            change();
            expect(reusableSearch(searchReuseKey(inputs()))).toBeNull();
        }
    });

    it('stays when pinning changes nothing', () => {
        setEventsPinned('qdrant:own', [8], true);
        keep();
        setEventsPinned('qdrant:own', [8], true);
        expect(reusableSearch(searchReuseKey(inputs()))).toBe(turnSearch);
    });
});
