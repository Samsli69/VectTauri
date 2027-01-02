/**
 * @vitest-environment jsdom
 *
 * StoryArc's merge suggestions after an EventBase run (src/features/eventbase/story-arc-merge-suggestions.js): a popup
 * offers the likely same-person pairs of the chat's collection in use, and merges the ones the user keeps on Merge as
 * the Entity tab does, stores the ones refused, and changes nothing on Later. Names are made up.
 */
/* global document -- this file runs under the jsdom environment */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({
    events: [],
    merges: {},
    wordKinds: {},
    hiddenNames: [],
    dismissed: [],
    savedMerges: [],
    savedDismissed: [],
    announced: [],
    popups: [],
    answer: null,
    isSending: false,
    isAnotherPopupOpen: false,
    collectionId: 'vf_eventbase_qdrant_wren_harbor',
    whilePopupOpen: null,
    whileReading: null,
    refreshed: [],
}));

vi.mock('../src/sillytavern/log.js', () => ({ log: { error: () => {}, warn: () => {}, verbose: () => {} } }));
vi.mock('../src/sillytavern/generation.js', () => ({ get is_send_press() { return host.isSending; } }));
vi.mock('../src/sillytavern/popup.js', () => ({
    isAnotherPopupOpen: () => host.isAnotherPopupOpen,
    formPopup: async (lines, form, options) => {
        host.popups.push({ lines, form, options });
        await host.whilePopupOpen?.();
        if (!host.answer) return false;
        host.answer.forEach((choice, index) => { form.querySelector(`#VectFox_story_arc_merge_suggestion_${index}`).value = choice; });
        return true;
    },
}));
vi.mock('../src/features/eventbase/story-arc-links.js', () => ({
    readChatStoryEvents: async () => (host.whileReading?.(), { collectionId: host.collectionId, registryKey: 'qdrant:harbor', name: 'Harbor', events: host.events }),
}));
vi.mock('../src/features/eventbase/story-arc-entities.js', () => ({
    readEntityMerges: () => host.merges,
    readEntityNameRules: () => ({ merges: host.merges, categories: {}, wordKinds: host.wordKinds }),
    saveEntityMerges: (key, merges) => { host.merges = merges; host.savedMerges.push({ key, merges }); },
    readHiddenEntityNames: () => host.hiddenNames,
    readDismissedMerges: () => host.dismissed,
    saveDismissedMerges: (key, pairs) => { host.dismissed = pairs; host.savedDismissed.push({ key, pairs }); },
}));
vi.mock('../src/features/eventbase/story-arc-page.js', () => ({
    refreshEntityTab: key => host.refreshed.push(key),
}));
vi.mock('../src/features/eventbase/eventbase-announcements.js', () => ({
    announceEntityNamesMerged: merge => host.announced.push(merge),
}));

const { suggestEntityMerges } = await import('../src/features/eventbase/story-arc-merge-suggestions.js');
const { dismissedPairKey } = await import('../src/features/eventbase/story-arc-merge-suggestions-core.js');

const SETTINGS = { story_arc_suggest_merges: true };
const RUN = { collectionId: 'vf_eventbase_qdrant_wren_harbor', eventsAdded: 3 };
const event = (hash, characters) => ({ _hash: hash, text: characters.join(' and ') + ' talk.', characters });

beforeEach(() => {
    Object.assign(host, {
        events: [
            event(1, ['Chisa']), event(2, ['Chisa']), event(3, ['Chisa']), event(4, ['Chisa Yukizome']),
            event(5, ['Rin']), event(6, ['Rin Tokara']), event(7, ['Rin Tokara']),
        ],
        merges: {}, wordKinds: {}, hiddenNames: [], dismissed: [], savedMerges: [], savedDismissed: [], announced: [], popups: [],
        answer: null, isSending: false, isAnotherPopupOpen: false, collectionId: RUN.collectionId, whilePopupOpen: null,
        whileReading: null, refreshed: [],
    });
});

afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
});

describe('merge suggestions after a run', () => {
    it("shows nothing now with the setting off, no events added, another chat's run, a reply being sent or another popup open", async () => {
        vi.useFakeTimers();
        await suggestEntityMerges(RUN, { story_arc_suggest_merges: false });
        await suggestEntityMerges({ ...RUN, eventsAdded: 0 }, SETTINGS);
        await suggestEntityMerges({ ...RUN, collectionId: 'vf_other' }, SETTINGS);
        host.isSending = true;
        await suggestEntityMerges(RUN, SETTINGS);
        host.isSending = false;
        host.isAnotherPopupOpen = true;
        await suggestEntityMerges(RUN, SETTINGS);
        expect(host.popups).toEqual([]);
    });

    it('offers each pair, the most named first, and changes nothing on Later', async () => {
        expect(await suggestEntityMerges(RUN, SETTINGS)).toEqual({ merged: 0, refused: 0 });
        expect(host.popups).toHaveLength(1);
        const { lines, form, options } = host.popups[0];
        expect(lines[0].text).toBe('These names may be the same person');
        // It opens on its own, so Enter presses Later, never Apply.
        expect(options).toMatchObject({ okButton: 'Apply', cancelButton: 'Later', isCostly: true });
        expect(form.textContent).toContain('Chisa Yukizome (1 event) → Chisa (3 events)');
        expect(form.querySelector('#VectFox_story_arc_merge_suggestion_0').value).toBe('merge');
        expect(host.savedMerges).toEqual([]);
        expect(host.savedDismissed).toEqual([]);
    });

    it('merges a pair chosen Merge as the Entity tab does, and stores a pair chosen Not the same person', async () => {
        host.answer = ['merge', 'refuse'];
        expect(await suggestEntityMerges(RUN, SETTINGS)).toEqual({ merged: 1, refused: 1 });

        expect(host.merges).toEqual({ Chisa: ['Chisa Yukizome'] });
        expect(host.announced).toEqual([{ collectionKey: 'qdrant:harbor', keptName: 'Chisa', otherNames: ['Chisa Yukizome'], everydayWords: [] }]);
        expect(host.dismissed).toEqual([dismissedPairKey('Rin', 'Rin Tokara')]);
        expect(host.refreshed).toEqual(['qdrant:harbor']);

        host.popups = [];
        await suggestEntityMerges(RUN, SETTINGS);
        expect(host.popups).toEqual([]);
    });

    it('leaves a pair chosen Decide later to be offered again', async () => {
        host.answer = ['later', 'later'];
        expect(await suggestEntityMerges(RUN, SETTINGS)).toEqual({ merged: 0, refused: 0 });
        await suggestEntityMerges(RUN, SETTINGS);
        expect(host.popups).toHaveLength(2);
    });

    it('opens one popup at a time when two runs end together', async () => {
        let release;
        host.whilePopupOpen = () => new Promise((resolve) => { release = resolve; });
        const first = suggestEntityMerges(RUN, SETTINGS);
        await vi.waitFor(() => expect(host.popups).toHaveLength(1));
        expect(await suggestEntityMerges(RUN, SETTINGS)).toEqual({ merged: 0, refused: 0 });
        release();
        await first;
        expect(host.popups).toHaveLength(1);
    });

    it('keeps a merge made on the page while the popup was open', async () => {
        host.answer = ['merge', 'later'];
        host.whilePopupOpen = async () => { host.merges = { Elsie: ['Elsie Moor'] }; };
        await suggestEntityMerges(RUN, SETTINGS);
        expect(host.merges).toEqual({ Elsie: ['Elsie Moor'], Chisa: ['Chisa Yukizome'] });
    });

    // Entity-Lore's withMergedEntry reads the everyday words apart from the names; without them it drops the merge.
    it('announces the everyday words merged into a kept name apart from its names', async () => {
        host.merges = { 'Chisa Yukizome': ['the keeper'] };
        host.wordKinds = { 'the keeper': 'everyday_word' };
        host.answer = ['merge', 'later'];

        expect(await suggestEntityMerges(RUN, SETTINGS)).toEqual({ merged: 1, refused: 0 });

        expect(host.merges).toEqual({ Chisa: ['Chisa Yukizome', 'the keeper'] });
        expect(host.announced).toEqual([{ collectionKey: 'qdrant:harbor', keptName: 'Chisa', otherNames: ['Chisa Yukizome'], everydayWords: ['the keeper'] }]);
    });

    it('never offers a name hidden on the Entity tab', async () => {
        host.hiddenNames = ['Chisa', 'Rin Tokara'];
        await suggestEntityMerges(RUN, SETTINGS);
        expect(host.popups).toEqual([]);
    });

    it("says a merge rewrites the Entity-Lore entry only when Entity-Lore is on", async () => {
        await suggestEntityMerges(RUN, SETTINGS, { rewritesEntityLore: true });
        await suggestEntityMerges(RUN, SETTINGS, { rewritesEntityLore: false });
        const said = popup => popup.lines.some(line => /Entity-Lore entry/.test(line.text));
        expect(host.popups.map(said)).toEqual([true, false]);
    });

    it('asks once a reply being sent is done, rather than dropping the offer', async () => {
        vi.useFakeTimers();
        host.isSending = true;
        await suggestEntityMerges(RUN, SETTINGS);
        expect(host.popups).toEqual([]);
        await vi.advanceTimersByTimeAsync(5000);
        expect(host.popups).toEqual([]);
        host.isSending = false;
        await vi.advanceTimersByTimeAsync(5000);
        expect(host.popups).toHaveLength(1);
    });

    it('asks once another popup is closed', async () => {
        vi.useFakeTimers();
        host.isAnotherPopupOpen = true;
        await suggestEntityMerges(RUN, SETTINGS);
        host.isAnotherPopupOpen = false;
        await vi.advanceTimersByTimeAsync(5000);
        expect(host.popups).toHaveLength(1);
    });

    it('looks again just before asking: a reply sent during the read waits too', async () => {
        vi.useFakeTimers();
        host.whileReading = () => { host.isSending = true; };
        await suggestEntityMerges(RUN, SETTINGS);
        expect(host.popups).toEqual([]);
        host.whileReading = null;
        host.isSending = false;
        await vi.advanceTimersByTimeAsync(5000);
        expect(host.popups).toHaveLength(1);
    });

    it('stops waiting after 10 minutes', async () => {
        vi.useFakeTimers();
        host.isSending = true;
        await suggestEntityMerges(RUN, SETTINGS);
        await vi.advanceTimersByTimeAsync(11 * 60 * 1000);
        host.isSending = false;
        await vi.advanceTimersByTimeAsync(60 * 1000);
        expect(host.popups).toEqual([]);
    });

    it('never throws: a failed read logs and shows nothing', async () => {
        host.events = null;
        await expect(suggestEntityMerges(RUN, SETTINGS)).resolves.toEqual({ merged: 0, refused: 0 });
        expect(document.body.textContent).toBe('');
    });
});
