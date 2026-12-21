import { describe, it, expect } from 'vitest';
import {
    CANDIDATE_CAP, aggregateBench, benchDatasetOf, compareBench, keyCandidates, keyMatches, mergeCandidates, sceneIndexes,
    scoreScene, throwIfBenchStopped, validateBenchDataset,
} from '../src/features/lorebase/lorebase-bench-core.js';

const A = { book: 'Harbor Atlas', uid: 0, title: 'Lighthouse of Vell' };
const B = { book: 'Harbor Atlas', uid: 4, title: 'Keeper Orrin' };
const C = { book: 'Keeper Notes', uid: 7, title: 'Orrin' };
const D = { book: 'Keeper Notes', uid: 9, title: 'Gulls' };
const pick = entry => ({ bookName: entry.book, uid: entry.uid, title: entry.title });

const example = () => ({
    kind: 'lorebase-bench',
    version: 1,
    name: 'Harbor chat, 20 scenes',
    chatId: 'Wren - 2026-12-01@10h00m00s',
    scenes: [{
        id: 's12',
        messageIndex: 12,
        lastUserMessage: 'Who keeps the lamp tonight?',
        needed: [A, [B, C]],
        note: 'optional',
    }],
});

describe('validateBenchDataset', () => {
    it("accepts the spec's example and turns needed into facts, a group counting once", () => {
        const result = validateBenchDataset(example());
        expect(result.ok).toBe(true);
        expect(result.dataset.scenes[0].needed).toEqual([[A], [B, C]]);
        expect(validateBenchDataset(JSON.stringify(example())).ok).toBe(true);
    });

    it('rejects an unknown key, at the top, in a scene and in an entry', () => {
        expect(validateBenchDataset({ ...example(), extra: 1 }).ok).toBe(false);
        const scene = example();
        scene.scenes[0].extra = 1;
        expect(validateBenchDataset(scene).ok).toBe(false);
        const entry = example();
        entry.scenes[0].needed = [{ ...A, weight: 2 }];
        expect(validateBenchDataset(entry).ok).toBe(false);
    });

    it('rejects 0 scenes, 101 scenes, 31 needed entries and a missing messageIndex', () => {
        expect(validateBenchDataset({ ...example(), scenes: [] }).ok).toBe(false);
        const scenes = Array.from({ length: 101 }, (_, index) => ({ ...example().scenes[0], id: `s${index}` }));
        expect(validateBenchDataset({ ...example(), scenes }).ok).toBe(false);
        const many = example();
        many.scenes[0].needed = Array.from({ length: 31 }, (_, uid) => ({ book: 'Harbor Atlas', uid, title: `e${uid}` }));
        expect(validateBenchDataset(many).ok).toBe(false);
        const noIndex = example();
        delete noIndex.scenes[0].messageIndex;
        const result = validateBenchDataset(noIndex);
        expect(result.ok).toBe(false);
        expect(result.errors.join(' ')).toMatch(/messageIndex/);
    });

    it('rejects another kind, a lastUserMessage over 200 characters and repeated scene ids', () => {
        expect(validateBenchDataset({ ...example(), kind: 'recall-lab' }).ok).toBe(false);
        const long = example();
        long.scenes[0].lastUserMessage = 'x'.repeat(201);
        expect(validateBenchDataset(long).ok).toBe(false);
        const twice = example();
        twice.scenes.push({ ...twice.scenes[0] });
        expect(validateBenchDataset(twice).ok).toBe(false);
        expect(validateBenchDataset('{not json').ok).toBe(false);
    });
});

describe('benchDatasetOf', () => {
    it('writes a dataset the validator reads back, a one-entry fact as the entry itself', () => {
        const dataset = benchDatasetOf({
            name: 'Harbor', chatId: 'chat', scenes: [{ id: 's1', messageIndex: 3, lastUserMessage: 'y'.repeat(250), needed: [[A], [B, C]], note: '' }],
        });
        expect(dataset.scenes[0].needed).toEqual([A, [B, C]]);
        expect(dataset.scenes[0].lastUserMessage).toHaveLength(200);
        expect(dataset.scenes[0]).not.toHaveProperty('note');
        expect(validateBenchDataset(dataset).ok).toBe(true);
    });
});

describe('sceneIndexes', () => {
    const chat = [{ is_user: false, mes: 'Welcome.' }];
    for (let index = 1; index < 20; index += 1) chat.push({ is_user: index % 2 === 1, mes: `message ${index}` });

    it('spreads the scenes evenly over user messages with two messages before them, first and last included', () => {
        expect(sceneIndexes(chat, 3)).toEqual([3, 11, 19]);
    });

    it('returns every eligible message when asked for more than there are', () => {
        expect(sceneIndexes(chat, 50)).toEqual([3, 5, 7, 9, 11, 13, 15, 17, 19]);
    });

    it('skips system and empty user messages, and does not count system messages as context', () => {
        const withSystem = [{ is_user: false, mes: 'a' }, { is_system: true, is_user: false, mes: 'note' }, { is_user: true, mes: 'b' },
            { is_user: true, mes: '  ' }, { is_user: true, is_system: true, mes: 'hidden' }, { is_user: true, mes: 'c' }];
        expect(sceneIndexes(withSystem, 10)).toEqual([5]);
    });
});

describe('keyMatches', () => {
    it('matches a Latin key as a whole word, case-insensitively', () => {
        expect(keyMatches('Vell', 'the harbor of Vell.')).toBe(true);
        expect(keyMatches('vell', 'THE HARBOR OF VELL')).toBe(true);
        expect(keyMatches('Vell', 'Vellum')).toBe(false);
        expect(keyMatches('old keeper', 'the Old Keeper waits')).toBe(true);
    });

    it('matches a key of other scripts as a substring, and skips regex keys', () => {
        expect(keyMatches('灯塔', '他走向灯塔。')).toBe(true);
        expect(keyMatches('/vel+/i', 'Vell')).toBe(false);
        expect(keyMatches('  ', 'anything')).toBe(false);
    });
});

describe('keyCandidates', () => {
    it("lists entries whose LoreBase or author keys are in the scene, in the books' order", () => {
        const books = [{
            bookName: 'Harbor Atlas',
            entries: [{ uid: 0, comment: 'Lighthouse of Vell', key: [] }, { uid: 4, comment: 'Keeper Orrin', key: ['Orrin'] }, { uid: 5, comment: 'Docks', key: [] }],
            keysByUid: { 0: ['lighthouse'], 5: ['pier'] },
        }];
        expect(keyCandidates('Orrin climbs the lighthouse.', books)).toEqual([
            { book: 'Harbor Atlas', uid: 0, title: 'Lighthouse of Vell' },
            { book: 'Harbor Atlas', uid: 4, title: 'Keeper Orrin' },
        ]);
    });
});

describe('mergeCandidates', () => {
    it('keeps keys first, merges the sources of one entry and caps the list', () => {
        const { candidates, isCapped } = mergeCandidates({ keys: [A], jev: [pick(B), pick(A)], high: [pick(B), pick(C)] });
        expect(candidates).toEqual([
            { ...A, sources: ['keys', 'jev'] },
            { ...B, sources: ['jev', 'high'] },
            { ...C, sources: ['high'] },
        ]);
        expect(isCapped).toBe(false);
        const many = Array.from({ length: 40 }, (_, uid) => ({ book: 'Big', uid, title: `e${uid}` }));
        const capped = mergeCandidates({ keys: many, jev: [], high: [] });
        expect(capped.candidates).toHaveLength(CANDIDATE_CAP);
        expect(capped.isCapped).toBe(true);
    });
});

describe('scoreScene', () => {
    const scene = { id: 's1', needed: [[A], [B, C]] };

    it('scores a group as found when any of its entries is sent', () => {
        const score = scoreScene(scene, { picks: [pick(A), pick(C), pick(D)], sentPicks: [pick(A), pick(C), pick(D)], tokensSent: 300, seconds: 2 });
        expect(score.recall).toBe(1);
        expect(score.precision).toBeCloseTo(2 / 3);
        expect(score.f2).toBeCloseTo((5 * (2 / 3) * 1) / (4 * (2 / 3) + 1));
        expect(score.entriesSent).toBe(3);
        expect(score.tokensSent).toBe(300);
        expect(score.extra).toEqual([D]);
        expect(score.missed).toEqual([]);
    });

    it('leaves precision empty but scores F2 0 when nothing was sent, as nothing needed went in', () => {
        const score = scoreScene(scene, { picks: [], sentPicks: [], tokensSent: 0, seconds: 1 });
        expect(score.recall).toBe(0);
        expect(score.precision).toBeNull();
        expect(score.f2).toBe(0);
        expect(score.missed).toEqual([A, B, C]);
        expect(score.missedFacts.map(fact => fact.length)).toEqual(scene.needed.map(fact => fact.length));
    });

    it('leaves recall empty when the scene needed nothing', () => {
        const score = scoreScene({ id: 's2', needed: [] }, { picks: [pick(D)], sentPicks: [pick(D)], tokensSent: 10, seconds: 1 });
        expect(score.recall).toBeNull();
        expect(score.precision).toBe(0);
    });

    it('gives F2 0 when recall and precision are both 0', () => {
        expect(scoreScene(scene, { picks: [pick(D)], sentPicks: [pick(D)], tokensSent: 5, seconds: 1 }).f2).toBe(0);
    });

    it('counts a needed entry picked but over the budget in pickedRecall only', () => {
        const score = scoreScene(scene, { picks: [pick(A), pick(B)], sentPicks: [pick(A)], tokensSent: 100, seconds: 1 });
        expect(score.recall).toBe(0.5);
        expect(score.pickedRecall).toBe(1);
    });

    it('scores a failed pick as sending nothing', () => {
        const score = scoreScene(scene, { picks: [pick(A)], sentPicks: [pick(A)], tokensSent: 100, seconds: 1, failure: 'timed out' });
        expect(score.recall).toBe(0);
        expect(score.entriesSent).toBe(0);
        expect(score.failure).toBe('timed out');
    });
});

describe('aggregateBench and compareBench', () => {
    const row = (id, recall, precision, tokensSent, extra = {}) => ({
        id, recall, precision, f2: null, pickedRecall: recall, entriesSent: 2, tokensSent, seconds: 1, failure: null,
        neededCount: 2, foundCount: recall === null ? 0 : recall * 2, ...extra,
    });

    it('averages the values that are not empty and counts failed scenes', () => {
        const aggregate = aggregateBench([row('a', 1, 0.5, 100), row('b', null, null, 0, { neededCount: 0 }), row('c', 0, 0, 50, { failure: 'x' })]);
        expect(aggregate.recall).toBe(0.5);
        expect(aggregate.precision).toBe(0.25);
        expect(aggregate.microRecall).toBe(0.5);
        expect(aggregate.avgTokensSent).toBe(50);
        expect(aggregate.failedScenes).toBe(1);
        expect(aggregate.sceneCount).toBe(3);
    });

    it('calls B better on recall first, then precision, then fewer tokens', () => {
        const rowsA = [row('r', 0.5, 1, 100), row('p', 1, 0.5, 100), row('t', 1, 1, 100), row('s', 1, 1, 100)];
        const rowsB = [row('r', 1, 0.1, 900), row('p', 1, 0.4, 10), row('t', 1, 1, 50), row('s', 1, 1, 100)];
        const { outcomes, summary, deltas } = compareBench(rowsA, rowsB);
        expect(outcomes).toEqual({ r: 'better', p: 'worse', t: 'better', s: 'same' });
        expect(summary).toEqual({ better: 2, worse: 1, same: 1 });
        expect(deltas.recall).toBeCloseTo(0.125);
    });
});

describe('a failed pick in the comparison (final review)', () => {
    const scene = { needed: [[{ book: 'B', uid: 1, title: 'One' }]] };
    const wrong = scoreScene(scene, { picks: [{ bookName: 'B', uid: 2 }], sentPicks: [{ bookName: 'B', uid: 2 }], tokensSent: 300, seconds: 1, failure: null });
    const failed = scoreScene(scene, { picks: [], sentPicks: [], tokensSent: 0, seconds: 1, failure: 'The model timed out.' });

    it('never scores a failed pick better than one that ran, and two failures the same', () => {
        expect(compareBench([{ id: 's1', ...wrong }], [{ id: 's1', ...failed }]).outcomes.s1).toBe('worse');
        expect(compareBench([{ id: 's1', ...failed }], [{ id: 's1', ...wrong }]).outcomes.s1).toBe('better');
        expect(compareBench([{ id: 's1', ...failed }], [{ id: 's1', ...failed }]).outcomes.s1).toBe('same');
    });

    it('leaves failed scenes out of the average entries and tokens sent', () => {
        const aggregate = aggregateBench([wrong, failed]);
        expect(aggregate.avgTokensSent).toBe(300);
        expect(aggregate.avgEntriesSent).toBe(1);
        expect(aggregate.failedScenes).toBe(1);
    });
});

describe('throwIfBenchStopped', () => {
    it('throws an AbortError once the signal aborts, and nothing before', () => {
        const controller = new AbortController();
        expect(() => throwIfBenchStopped(controller.signal)).not.toThrow();
        expect(() => throwIfBenchStopped(null)).not.toThrow();
        controller.abort();
        expect(() => throwIfBenchStopped(controller.signal)).toThrow(expect.objectContaining({ name: 'AbortError', message: 'The LoreBase bench was stopped.' }));
    });
});
