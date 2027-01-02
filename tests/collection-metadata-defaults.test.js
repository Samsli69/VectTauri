/**
 * Collection metadata defaults (src/features/collections/collection-metadata.js): every collection gets its own copy
 * of the default tags and StoryArc lists, so changing one collection's metadata in place never reaches another
 * collection or the defaults; and a collection's metadata starts with none of the fields the start-up migration
 * deletes (src/app/settings-migration-collection-retired-fields.js), so it never writes them back.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: { collections: {} } },
}));

vi.mock('../../../../../script.js', () => ({
    saveSettingsDebounced: vi.fn(),
}));

import { extension_settings } from '../../../../extensions.js';
import { saveSettingsDebounced } from '../../../../../script.js';
import {
    clearMadeForNewChat,
    ensureCollectionMeta,
    getCollectionMeta,
    isMadeForNewChat,
    setCollectionMeta,
} from '../src/features/collections/collection-metadata.js';
import { RETIRED_COLLECTION_FIELDS } from '../src/app/settings-migration-collection-retired-fields.js';

const listsOf = meta => [meta.tags, meta.storyEntityMerges, meta.storyEntityCategories, meta.storyEntityHiddenNames, meta.storyEntityDismissedMerges];
const EMPTY_LISTS = [[], {}, {}, [], []];

beforeEach(() => {
    extension_settings.vecttauri = { collections: {} };
});

describe('collection metadata defaults', () => {
    it('gives each collection without stored metadata its own tags and StoryArc lists', () => {
        const first = getCollectionMeta('qdrant:vf_eventbase_qdrant_wren_first');
        first.tags.push('harbor');
        first.storyEntityMerges.Orrin = ['Keeper'];
        first.storyEntityCategories.orrin = 'people';
        first.storyEntityHiddenNames.push('Gull');
        first.storyEntityDismissedMerges.push('gull\u0000gull rook');

        expect(listsOf(getCollectionMeta('qdrant:vf_eventbase_qdrant_wren_second'))).toEqual(EMPTY_LISTS);
        expect(listsOf(getCollectionMeta('qdrant:vf_eventbase_qdrant_wren_first'))).toEqual(EMPTY_LISTS);
    });

    it('stores separate default tags and StoryArc lists for each new entry', () => {
        setCollectionMeta('vectra:test', { displayName: 'Test' });
        ensureCollectionMeta('vectra:VectFox_diag');
        const stored = extension_settings.vecttauri.collections;

        stored['vectra:test'].tags.push('lore');
        stored['vectra:test'].storyEntityMerges.Orrin = ['Keeper'];
        stored['vectra:test'].storyEntityCategories.orrin = 'people';
        stored['vectra:test'].storyEntityHiddenNames.push('Gull');

        expect(listsOf(stored['vectra:VectFox_diag'])).toEqual(EMPTY_LISTS);
        expect(listsOf(getCollectionMeta('qdrant:vf_never_stored'))).toEqual(EMPTY_LISTS);
    });

    it('starts a collection\'s metadata with no trigger, condition, prompt context or other retired field', () => {
        setCollectionMeta('vectra:test', { displayName: 'Test' });
        ensureCollectionMeta('vectra:VectFox_diag');
        const stored = extension_settings.vecttauri.collections;

        for (const meta of [stored['vectra:test'], stored['vectra:VectFox_diag'], getCollectionMeta('qdrant:vf_never_stored')]) {
            expect(Object.keys(meta).filter(field => RETIRED_COLLECTION_FIELDS.includes(field))).toEqual([]);
        }
    });

    // Phase 0 T9 (M6): discovery clears the new-chat exemption the first time the collection is seen
    // real on a backend; the clear is persisted, idempotent, and keeps the rest of the record.
    it('clearMadeForNewChat clears the flag, saves, and keeps the other metadata', () => {
        const KEY = 'qdrant:vf_eventbase_qdrant_wren_newchat';
        setCollectionMeta(KEY, { madeForNewChat: true, autoSync: true, lockedToChatIds: ['chat-1'] });
        expect(isMadeForNewChat(KEY)).toBe(true);
        saveSettingsDebounced.mockClear();

        expect(clearMadeForNewChat(KEY)).toBe(true);

        expect(isMadeForNewChat(KEY)).toBe(false);
        expect(saveSettingsDebounced).toHaveBeenCalledTimes(1);
        expect(extension_settings.vecttauri.collections[KEY]).toMatchObject({ autoSync: true, lockedToChatIds: ['chat-1'] });
        expect(extension_settings.vecttauri.collections[KEY].madeForNewChat).not.toBe(true);

        // Idempotent: a second clear changes nothing and writes nothing.
        saveSettingsDebounced.mockClear();
        expect(clearMadeForNewChat(KEY)).toBe(false);
        expect(saveSettingsDebounced).not.toHaveBeenCalled();
        expect(clearMadeForNewChat('qdrant:vf_eventbase_qdrant_wren_absent')).toBe(false);
    });
});
