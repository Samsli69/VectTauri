/**
 * Bench labels made from the LoreBase tester (src/features/lorebase/lorebase-bench-labels-core.js): a report's scene,
 * its sent picks checked and its other picks not, kept per user message in the chat, and loaded by the bench card as
 * labels to correct, whose dataset Load dataset takes back.
 */
import { describe, expect, it } from 'vitest';
import { benchDatasetOf, validateBenchDataset } from '../src/features/lorebase/lorebase-bench-core.js';
import { utf8ByteLength } from '../src/shared/byte-size.js';
import {
    TESTER_LABELS_BYTES_MAX, TESTER_LABELS_MAX, TESTER_SCENE_ENTRIES_MAX, labelsOfTesterScenes, testerLabelsCapNotice,
    testerSceneOf, testerScenesOf, withTesterSceneAndNotice,
} from '../src/features/lorebase/lorebase-bench-labels-core.js';

const withTesterScene = (scenes, scene) => withTesterSceneAndNotice(scenes, scene).scenes;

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

describe('tester labels kept small', () => {
    const skippedEntries = (count, offset = 0, titleLength = 12) => Array.from({ length: count }, (_, index) => ({
        bookName: 'Harbor Atlas', uid: offset + index, title: `Entry ${offset + index} ${'x'.repeat(titleLength)}`,
    }));
    const sceneEntries = count => skippedEntries(count).map(({ bookName, uid, title }) => ({ book: bookName, uid, title }));

    it('keeps every pick first and the first entries up to the cap, counting the skipped entries left out', () => {
        const scene = testerSceneOf(report({
            picks: [{ bookName: 'Harbor Atlas', uid: 0, title: 'Lighthouse of Vell', isSent: true }, { bookName: 'Harbor Atlas', uid: 1, title: 'Old Charts', isSent: false }],
            skipped: skippedEntries(100, 10),
        }));
        expect(scene.candidates.map(candidate => candidate.uid)).toEqual([0, 1]);
        expect(scene.entries).toHaveLength(TESTER_SCENE_ENTRIES_MAX);
        // The two picks come first, then the skipped entries in their order.
        expect(scene.entries.slice(0, 3).map(entry => entry.uid)).toEqual([0, 1, 10]);
        expect(scene.entries.at(-1).uid).toBe(10 + TESTER_SCENE_ENTRIES_MAX - 3);
        // 2 picks + 100 skipped = 102 entries, 50 kept, 52 left out.
        expect(scene.entriesOmitted).toBe(52);
        expect(testerLabelsCapNotice([scene])).toContain('52 skipped entries left out');
        expect(testerLabelsCapNotice([scene])).toContain('50 entries a scene');
    });

    it('leaves a label within the cap exactly as it was, and reads an older oversized label trimmed and counted', () => {
        const good = testerSceneOf(report());
        expect(good).not.toHaveProperty('entriesOmitted');
        expect(testerScenesOf([good])).toEqual([good]);
        expect(testerLabelsCapNotice([good])).toBe('');

        const oversized = { ...good, entries: sceneEntries(70) };
        const [trimmed] = testerScenesOf([oversized]);
        expect(trimmed.entries).toHaveLength(TESTER_SCENE_ENTRIES_MAX);
        expect(trimmed.entriesOmitted).toBe(20);
        expect(testerLabelsCapNotice([trimmed])).toContain('20 skipped entries left out');
        // A raw label from before the cap is counted too, without being rewritten on read.
        expect(testerLabelsCapNotice([oversized])).toContain('20 skipped entries left out');
        expect(oversized.entries).toHaveLength(70);
        // The trimmed label loads as the bench's labels, with every kept entry offered.
        expect(labelsOfTesterScenes([trimmed], 'chat-harbor').entries).toHaveLength(TESTER_SCENE_ENTRIES_MAX);
    });

    it('drops the oldest labels when the encoded labels pass the byte cap, keeping the new one and its picks, and says so', () => {
        let scenes = [];
        let notice = '';
        for (let index = 0; index < 40; index += 1) {
            const pick = { bookName: 'Harbor Atlas', uid: 900 + index, title: `Pick ${index}`, isSent: true };
            const scene = testerSceneOf(report({ sceneIndex: index, picks: [pick], skipped: skippedEntries(50, 1000, 200) }));
            ({ scenes, notice } = withTesterSceneAndNotice(scenes, scene));
            expect(utf8ByteLength(JSON.stringify(scenes))).toBeLessThanOrEqual(TESTER_LABELS_BYTES_MAX);
        }
        expect(scenes.length).toBeLessThan(40);
        expect(scenes.at(-1).messageIndex).toBe(39);
        expect(scenes.some(scene => scene.messageIndex === 0)).toBe(false);
        // The newest label keeps its pick first and its kept entries, the rest counted.
        expect(scenes.at(-1).candidates[0]).toMatchObject({ uid: 939, title: 'Pick 39', isChecked: true });
        expect(scenes.at(-1).entries[0]).toMatchObject({ uid: 939, title: 'Pick 39' });
        expect(scenes.at(-1).entriesOmitted).toBe(1);
        expect(notice).toMatch(/capped at 100 scenes, 256 KB and 50 entries a scene/);
        expect(notice).toMatch(/older labels? dropped/);
        expect(testerLabelsCapNotice(scenes)).toMatch(/capped at 100 scenes|skipped entries? left out/);
    });

    it('says the cap is reached on the hundredth label, before any is dropped', () => {
        let scenes = [];
        let notice = '';
        for (let index = 0; index < TESTER_LABELS_MAX; index += 1) {
            ({ scenes, notice } = withTesterSceneAndNotice(scenes, testerSceneOf(report({ sceneIndex: index, picks: [], skipped: [] }))));
        }
        expect(scenes).toHaveLength(TESTER_LABELS_MAX);
        expect(notice).toMatch(/It holds the most scenes it can; the next label drops the oldest/);
        // One more drops the oldest and names it.
        const next = withTesterSceneAndNotice(scenes, testerSceneOf(report({ sceneIndex: TESTER_LABELS_MAX, picks: [], skipped: [] })));
        expect(next.scenes).toHaveLength(TESTER_LABELS_MAX);
        expect(next.scenes[0].messageIndex).toBe(1);
        expect(next.notice).toMatch(/1 older label dropped/);
        expect(withTesterScene(scenes, next.scenes.at(-1))).toHaveLength(TESTER_LABELS_MAX);
    });
});
