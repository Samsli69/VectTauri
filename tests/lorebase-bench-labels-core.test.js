/**
 * Bench labels made from the LoreBase tester (src/features/lorebase/lorebase-bench-labels-core.js): a report's scene,
 * its sent picks checked and its other picks not, kept per user message in the chat, and loaded by the bench card as
 * labels to correct, whose dataset Load dataset takes back.
 */
import { describe, expect, it } from 'vitest';
import { benchDatasetOf, validateBenchDataset } from '../src/features/lorebase/lorebase-bench-core.js';
import {
    TESTER_LABELS_MAX, labelsOfTesterScenes, testerSceneOf, testerScenesOf, withTesterScene,
} from '../src/features/lorebase/lorebase-bench-labels-core.js';

const report = (overrides = {}) => ({
    sceneIndex: 4,
    lastUserMessage: 'Who keeps the lamp tonight?',
    failure: null,
    picks: [
        { bookName: 'Harbor Atlas', uid: 0, title: 'Lighthouse of Vell', isSent: true },
        { bookName: 'Harbor Atlas', uid: 3, title: 'Old Charts', isSent: false },
    ],
    skipped: [{ bookName: 'Harbor Atlas', uid: 1, title: 'Tidewardens' }],
    ...overrides,
});

describe("a tester report's scene, as a bench label", () => {
    it('checks the picks that went in, leaves the others unchecked, and offers every entry the pick read to add', () => {
        expect(testerSceneOf(report())).toEqual({
            id: 's4', messageIndex: 4, lastUserMessage: 'Who keeps the lamp tonight?',
            candidates: [
                { book: 'Harbor Atlas', uid: 0, title: 'Lighthouse of Vell', isChecked: true },
                { book: 'Harbor Atlas', uid: 3, title: 'Old Charts', isChecked: false },
            ],
            entries: [
                { book: 'Harbor Atlas', uid: 0, title: 'Lighthouse of Vell' },
                { book: 'Harbor Atlas', uid: 3, title: 'Old Charts' },
                { book: 'Harbor Atlas', uid: 1, title: 'Tidewardens' },
            ],
        });
    });

    it("leaves a pinned or carried entry unchecked, as the bench never sends those, and checks Second look's", () => {
        const scene = testerSceneOf({
            sceneIndex: 5, lastUserMessage: 'Then find Orrin.', failure: null, skipped: [],
            picks: [
                { bookName: 'Harbor Atlas', uid: 1, title: 'Tidewardens', isSent: true, via: 'pin' },
                { bookName: 'Harbor Atlas', uid: 2, title: 'Bells', isSent: true, via: 'carry' },
                { bookName: 'Harbor Atlas', uid: 4, title: 'Keeper Orrin', isSent: true, via: 'second' },
            ],
        });
        expect(scene.candidates.map(candidate => [candidate.title, candidate.isChecked])).toEqual([['Tidewardens', false], ['Bells', false], ['Keeper Orrin', true]]);
    });

    it('is none for a failed pick, or one with no user message to tie it to', () => {
        expect(testerSceneOf(report({ failure: { detail: 'no answer' } }))).toBeNull();
        expect(testerSceneOf(report({ sceneIndex: null }))).toBeNull();
    });

    it('keeps one scene per user message, the latest label replacing an earlier one, and 100 at most', () => {
        let scenes = withTesterScene([], testerSceneOf(report()));
        scenes = withTesterScene(scenes, testerSceneOf(report({ sceneIndex: 2 })));
        scenes = withTesterScene(scenes, testerSceneOf(report({ picks: [] })));
        expect(scenes.map(scene => [scene.messageIndex, scene.candidates.length])).toEqual([[2, 2], [4, 0]]);
        for (let index = 10; index < 120; index += 1) scenes = withTesterScene(scenes, testerSceneOf(report({ sceneIndex: index })));
        expect(scenes).toHaveLength(TESTER_LABELS_MAX);
        expect(scenes[0].messageIndex).toBe(20);
    });

    it('reads back only well-formed scenes', () => {
        const good = testerSceneOf(report());
        expect(testerScenesOf([good, { id: 's1' }, null, 'x'])).toEqual([good]);
        expect(testerScenesOf(undefined)).toEqual([]);
    });

    it("loads as the bench's labels, whose checked candidates make a dataset Load dataset takes", () => {
        const labels = labelsOfTesterScenes([testerSceneOf(report()), testerSceneOf(report({ sceneIndex: 6 }))], 'chat-harbor');
        expect(labels).toMatchObject({ chatId: 'chat-harbor', name: null, notes: [] });
        expect(labels.entries.map(entry => entry.uid)).toEqual([0, 3, 1]);
        expect(labels.scenes[0]).toMatchObject({ id: 's4', note: null, isCapped: false, isSkipped: false });
        expect(labels.scenes[0].candidates[0]).toMatchObject({ sources: ['tester'], why: '', judged: null, isChecked: true });
        const dataset = benchDatasetOf({
            chatId: labels.chatId,
            scenes: labels.scenes.map(scene => ({
                ...scene,
                needed: scene.candidates.filter(candidate => candidate.isChecked).map(({ book, uid, title }) => [{ book, uid, title }]),
            })),
        });
        const checked = validateBenchDataset(JSON.stringify(dataset));
        expect(checked.errors).toEqual([]);
        expect(checked.dataset.scenes[0].needed).toEqual([[{ book: 'Harbor Atlas', uid: 0, title: 'Lighthouse of Vell' }]]);
    });
});
