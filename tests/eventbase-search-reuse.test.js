import { describe, it, expect, beforeEach, vi } from 'vitest';
vi.mock('../src/sillytavern/log.js', () => ({ log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
import {
    searchReuseKey, reusableSearch, keepSearch, forgetReusableSearch, SEARCH_REUSE_TTL_MS,
} from '../src/features/eventbase/eventbase-search-reuse.js';
import {
    announceEventsRemoved, announceCollectionInUseChanged, announceEntityNamesMerged, announceEntityNameSplit,
} from '../src/features/eventbase/eventbase-announcements.js';

const inputs = (overrides = {}) => ({
    chatUUID: 'chat',
    searchText: 'Marc draws his sword',
    keywordQuery: 'Marc draws his sword',
    chatLength: 40,
    collectionKeys: ['qdrant:own', 'qdrant:archive'],
    generationOf: () => 0,
    settings: { eventbase_retrieval_top_k: 8, collections: { a: 1 } },
    ...overrides,
});
const turnSearch = { events: [{ event_id: 'e' }], debug: {} };

describe('the reusable search', () => {
    beforeEach(() => forgetReusableSearch());

    it('gives the kept search for the same key, under the time limit', () => {
        const key = searchReuseKey(inputs());
        keepSearch(key, turnSearch, 1000);
        expect(reusableSearch(searchReuseKey(inputs()), 1000 + SEARCH_REUSE_TTL_MS - 1)).toBe(turnSearch);
        expect(reusableSearch(key, 1000 + SEARCH_REUSE_TTL_MS + 1)).toBeNull();
    });

    it('gives nothing for another key, or once forgotten', () => {
        keepSearch(searchReuseKey(inputs()), turnSearch, 0);
        expect(reusableSearch(searchReuseKey(inputs({ searchText: 'Elena runs' })), 0)).toBeNull();
        forgetReusableSearch();
        expect(reusableSearch(searchReuseKey(inputs()), 0)).toBeNull();
    });

    it('changes the key with each input the search reads', () => {
        const base = searchReuseKey(inputs());
        for (const change of [
            { chatUUID: 'other' }, { searchText: 'x' }, { keywordQuery: 'x' }, { chatLength: 41 },
            { collectionKeys: ['qdrant:own'] }, { generationOf: key => (key === 'qdrant:archive' ? 1 : 0) },
            { settings: { eventbase_retrieval_top_k: 9, collections: { a: 1 } } },
        ]) {
            expect(searchReuseKey(inputs(change)), JSON.stringify(Object.keys(change))).not.toBe(base);
        }
    });

    it('ignores object settings and the collections\' order', () => {
        const base = searchReuseKey(inputs());
        expect(searchReuseKey(inputs({ settings: { eventbase_retrieval_top_k: 8, collections: { a: 2, b: 3 } } }))).toBe(base);
        expect(searchReuseKey(inputs({ collectionKeys: ['qdrant:archive', 'qdrant:own'] }))).toBe(base);
    });

    it('is forgotten when events are removed, the collection in use changes, or entity names merge or split', () => {
        const key = searchReuseKey(inputs());
        for (const announce of [
            () => announceEventsRemoved('own', ['e']),
            () => announceCollectionInUseChanged({ chatId: 'chat', collectionId: 'other' }),
            () => announceEntityNamesMerged({ collectionKey: 'qdrant:own', keptName: 'Marc', otherNames: ['M'] }),
            () => announceEntityNameSplit({ collectionKey: 'qdrant:own', keptName: 'Marc', splitName: 'M' }),
        ]) {
            keepSearch(key, turnSearch, Date.now());
            announce();
            expect(reusableSearch(key)).toBeNull();
        }
    });
});
