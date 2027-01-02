/**
 * The merge suggestions a user refused, kept in the collection's metadata (src/features/eventbase/story-arc-entities.js)
 * so the popup never offers them again, and carried by a chat fork like the merges and hidden names.
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: { collections: {} } },
}));

vi.mock('../../../../../script.js', () => ({
    saveSettingsDebounced: vi.fn(),
}));

// The barrel pulls the whole collections feature in; the metadata module is all these read.
vi.mock('../src/features/collections/index.js', () => import('../src/features/collections/collection-metadata.js'));

import { extension_settings } from '../../../../extensions.js';
import { readDismissedMerges, saveDismissedMerges } from '../src/features/eventbase/story-arc-entities.js';

const KEY = 'qdrant:vf_eventbase_qdrant_wren_harbor';

beforeEach(() => {
    extension_settings.vecttauri = { collections: {} };
});

describe('refused merge suggestions', () => {
    it('reads [] when nothing was refused, and what was saved', () => {
        expect(readDismissedMerges(KEY)).toEqual([]);
        saveDismissedMerges(KEY, ['chisa\u0000chisa yukizome']);
        expect(readDismissedMerges(KEY)).toEqual(['chisa\u0000chisa yukizome']);
    });

    it('reads [] for metadata that holds no list', () => {
        extension_settings.vecttauri.collections[KEY] = { storyEntityDismissedMerges: 'chisa' };
        expect(readDismissedMerges(KEY)).toEqual([]);
    });

    it('are carried to a chat fork with the merges and hidden names', () => {
        const fork = readFileSync('src/features/eventbase/eventbase-fork.js', 'utf8');
        // Every StoryArc list the fork reads, the refused merge suggestions among them, comes from storyArcListsIn.
        expect(fork).toMatch(/const sourceMeta = getCollectionMeta\(source\.registryKey\);/);
        expect(fork).toMatch(/setCollectionMeta\(target\.registryKey, \{[\s\S]*?\.\.\.storyArcListsIn\(sourceMeta\)[\s\S]*?\}\);/);
    });
});
