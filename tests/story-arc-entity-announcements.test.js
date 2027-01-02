/**
 * @vitest-environment jsdom
 *
 * StoryArc's Entity tab tells of each merge and split it saves (src/features/eventbase/story-arc-page.js), on the
 * page's real code and markup: once Merge is confirmed and saved, EventBase's announcements hear the collection, the
 * kept name, every other name of the entity now and, apart, its everyday words; once Split is saved, the collection,
 * the kept name and the name split off it. src/index.js passes each on to Entity-Lore (D14 and D17 of InternalProject/Vectfox/plans/entity-lore.md).
 * A merge the user cancels tells nothing.
 *
 * Names are made up and match no story.
 */
/* global document -- this file runs under the jsdom environment */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { storyArcPageMarkup } from '../src/features/eventbase/story-arc-page-markup.js';

const host = vi.hoisted(() => ({
    events: [
        { _hash: 1, event_id: 'e1', text: 'Mara and Tobin meet at the Harbor Library.', characters: ['Mara', 'Tobin'], locations: ['Harbor Library'], factions: [] },
        { _hash: 2, event_id: 'e2', text: 'Elsie pours tea for Mara at the Lighthouse.', characters: ['Elsie', 'Mara'], locations: ['Lighthouse'], factions: [] },
    ],
    merges: {},
    wordKinds: {},
    savedMerges: [],
    dismissed: [],
    announced: [],
    isConfirmed: true,
}));

vi.mock('../src/sillytavern/log.js', () => ({ log: { error: () => {}, warn: () => {} } }));
vi.mock('../src/sillytavern/popup.js', () => ({ confirmPopup: async () => host.isConfirmed }));
vi.mock('../src/features/eventbase/story-arc-web.js', () => ({
    drawStoryWeb: async () => ({ destroy: () => {}, setPaused: () => {}, setLines: () => {} }),
}));
vi.mock('../src/features/eventbase/story-arc-links.js', () => ({
    readChatStoryEvents: async () => ({ events: host.events, registryKey: 'qdrant:a-collection', problem: '' }),
}));
vi.mock('../src/features/eventbase/story-arc-entities.js', () => ({
    readEntityNameRules: () => ({ merges: host.merges, categories: {}, wordKinds: host.wordKinds }),
    saveEntityMerges: (key, merges) => host.savedMerges.push({ key, merges }),
    saveEntityCategories: () => {},
    readHiddenEntityNames: () => [],
    saveHiddenEntityNames: () => {},
    readDismissedMerges: () => host.dismissed,
    saveDismissedMerges: (key, pairs) => { host.dismissed = pairs; },
}));
vi.mock('../src/features/eventbase/story-arc-retrieval.js', () => ({ findStoryWebEvents: async () => ({}) }));
vi.mock('../src/features/eventbase/eventbase-announcements.js', () => ({
    announceEntityNamesMerged: merge => host.announced.push({ merge }),
    announceEntityNameSplit: split => host.announced.push({ split }),
}));

function press(action, name) {
    [...document.querySelectorAll(`[data-entity-action="${action}"]`)].find(button => button.dataset.name === name).click();
}

function mergeInto(sourceName, targetName) {
    press('merge', sourceName);
    document.getElementById('VectFox_story_arc_entity_merge_target').value = targetName;
    press('merge-confirm', sourceName);
}

/** Opens the page on what `host` holds now. */
async function openPage() {
    vi.resetModules();
    document.body.innerHTML = storyArcPageMarkup();
    const { showStoryArcPage, wireStoryArcPage } = await import('../src/features/eventbase/story-arc-page.js');
    wireStoryArcPage({});
    await showStoryArcPage();
}

describe('StoryArc Entity tab, the announcements of its merges and splits', () => {
    let refreshEntityTab;

    beforeEach(async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: false }));
        Object.assign(host, { merges: { Mara: ['Marigold'] }, wordKinds: {}, savedMerges: [], dismissed: [], announced: [], isConfirmed: true });
        await openPage();
        refreshEntityTab = (await import('../src/features/eventbase/story-arc-page.js')).refreshEntityTab;
    });

    it('tells of the merge once it is saved: the collection, the kept name and every other name of the entity now', async () => {
        mergeInto('Elsie', 'Mara');

        await vi.waitFor(() => expect(host.announced).toEqual([{ merge: { collectionKey: 'qdrant:a-collection', keptName: 'Mara', otherNames: ['Marigold', 'Elsie'], everydayWords: [] } }]));
        expect(host.savedMerges).toEqual([{ key: 'qdrant:a-collection', merges: { Mara: ['Marigold', 'Elsie'] } }]);
    });

    // The merge suggestions' popup may save a merge while the page is open.
    it('merges into the saved merges, keeping one saved since the page was shown', async () => {
        host.merges = { Mara: ['Marigold'], Rin: ['Rin Tokara'] };
        mergeInto('Elsie', 'Mara');

        await vi.waitFor(() => expect(host.savedMerges).toEqual([{ key: 'qdrant:a-collection', merges: { Rin: ['Rin Tokara'], Mara: ['Marigold', 'Elsie'] } }]));
    });

    it('splits from the saved merges, keeping one saved since the page was shown', async () => {
        host.merges = { Mara: ['Marigold'], Rin: ['Rin Tokara'] };
        press('split', 'Mara');
        document.getElementById('VectFox_story_arc_entity_split_name').value = 'Marigold';
        press('split-confirm', 'Mara');

        await vi.waitFor(() => expect(host.savedMerges).toEqual([{ key: 'qdrant:a-collection', merges: { Rin: ['Rin Tokara'] } }]));
    });

    it('shows a merge the suggestions popup saved, for the collection it shows only', () => {
        const mergeButtonNames = () => [...document.querySelectorAll('[data-entity-action="merge"]')].map(button => button.dataset.name);
        expect(mergeButtonNames()).toContain('Elsie');
        host.merges = { Mara: ['Marigold', 'Elsie'] };
        refreshEntityTab('qdrant:another-collection');
        expect(mergeButtonNames()).toContain('Elsie');
        refreshEntityTab('qdrant:a-collection');
        expect(mergeButtonNames()).not.toContain('Elsie');
    });

    it('takes a split as "not the same person", so the suggestions never offer the pair again', async () => {
        press('split', 'Mara');
        document.getElementById('VectFox_story_arc_entity_split_name').value = 'Marigold';
        press('split-confirm', 'Mara');

        await vi.waitFor(() => expect(host.dismissed).toEqual(['marigold\u0000mara'.split('\u0000').sort().join('\u0000')]));
    });

    it('tells the everyday words of the entity apart from its names', async () => {
        host.merges = { Mara: ['Marigold', 'the keeper'] };
        host.wordKinds = { 'the keeper': 'everyday_word' };
        await openPage();
        mergeInto('Elsie', 'Mara');

        await vi.waitFor(() => expect(host.announced).toEqual([{ merge: { collectionKey: 'qdrant:a-collection', keptName: 'Mara', otherNames: ['Marigold', 'Elsie'], everydayWords: ['the keeper'] } }]));
    });

    it('tells nothing of a merge the user cancels', async () => {
        host.isConfirmed = false;
        mergeInto('Elsie', 'Mara');
        await new Promise((resolve) => { setTimeout(resolve, 20); });

        expect(host.savedMerges).toEqual([]);
        expect(host.announced).toEqual([]);
    });

    it('tells of a split once it is saved: the collection, the kept name and the name split off it', async () => {
        press('split', 'Mara');
        document.getElementById('VectFox_story_arc_entity_split_name').value = 'Marigold';
        press('split-confirm', 'Mara');

        await vi.waitFor(() => expect(host.announced).toEqual([{ split: { collectionKey: 'qdrant:a-collection', keptName: 'Mara', splitName: 'Marigold' } }]));
        expect(host.savedMerges).toEqual([{ key: 'qdrant:a-collection', merges: {} }]);
    });
});
