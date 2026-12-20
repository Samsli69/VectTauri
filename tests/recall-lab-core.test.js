/**
 * Recall Lab's pure core (src/features/recall-lab/recall-lab-core.js): dataset schema and
 * validation, per-question metrics on known cases, aggregation, A/B comparison, settings
 * override validation and merge, K handling and the report file name.
 */
import { describe, expect, it } from 'vitest';
import {
    DEFAULT_K,
    DEFAULT_MATCHING,
    MAX_K,
    RecallLabError,
    aggregateMetrics,
    canonicalJson,
    compareRuns,
    evaluateQuestion,
    evaluateRun,
    expectedFactsOf,
    formatDelta,
    formatNumber,
    formatPercent,
    mergeSettings,
    reportFileName,
    resolveK,
    validateDataset,
    validateOverrides,
} from '../src/features/recall-lab/recall-lab-core.js';

const dataset = (questions, extra = {}) => ({
    version: 1,
    name: 'Test set',
    k: 3,
    questions,
    ...extra,
});
const question = (id, expected, extra = {}) => ({ id, query: `q-${id}`, expectedEventIds: expected, ...extra });
const near = (actual, expected) => expect(actual).toBeCloseTo(expected, 10);

describe('dataset validation', () => {
    it('normalizes a valid dataset, trimming IDs and turning numbers into strings', () => {
        const result = validateDataset(JSON.stringify({
            version: 1,
            name: '  My set  ',
            k: 4,
            scenario: { name: 'Scene', events: [{ event_id: 'e1', event_type: 'fact', summary: 'one' }] },
            questions: [{
                id: ' q1 ',
                query: ' What happened? ',
                expectedEventIds: ['e1', 2],
                forbiddenEventIds: ['e3'],
                staleEventIds: ['e4'],
                type: 'fact',
                note: ' note ',
            }],
        }));
        expect(result.ok).toBe(true);
        expect(result.errors).toEqual([]);
        expect(result.dataset).toEqual({
            version: 1,
            name: 'My set',
            k: 4,
            scenario: { name: 'Scene', events: [{ event_id: 'e1', event_type: 'fact', summary: 'one' }] },
            questions: [{
                id: 'q1',
                query: 'What happened?',
                expectedEventIds: ['e1', '2'],
                forbiddenEventIds: ['e3'],
                staleEventIds: ['e4'],
                type: 'fact',
                note: 'note',
            }],
        });
    });

    it('reports invalid JSON, non-objects, wrong versions and unknown keys', () => {
        expect(validateDataset('{nope').errors[0]).toMatch(/Invalid JSON/);
        expect(validateDataset('[]').errors[0]).toMatch(/JSON object/);
        expect(validateDataset({ ...dataset([question('q1', ['e1'])]), version: 3 }).errors).toContain('version: must be 1 or 2 (got 3).');
        expect(validateDataset({ ...dataset([question('q1', ['e1'])]), question: [] }).errors).toContain('Unknown top-level key "question".');
        expect(validateDataset({ version: 1 }).errors).toContain('questions: required array.');
        expect(validateDataset(dataset([])).errors).toContain('questions: at least 1 question.');
    });

    it('rejects missing IDs, duplicate IDs, empty expected lists and overlapping lists', () => {
        const errors = validateDataset(dataset([
            question('q1', []),
            question('q1', ['e1'], { forbiddenEventIds: ['e1'], staleEventIds: ['e1'], expectedEventIds: ['e1'] }),
            { id: 'q2', query: 'x', expectedEventIds: ['e9', 'e9'], extra: true },
            { id: '', query: '', expectedEventIds: ['e2'] },
        ])).errors;
        expect(errors.some(error => error.includes('at least 1 ID'))).toBe(true);
        expect(errors.some(error => error.includes('duplicate question ID "q1"'))).toBe(true);
        expect(errors.some(error => error.includes('overlaps expectedEventIds'))).toBe(true);
        expect(errors.some(error => error.includes('forbiddenEventIds and staleEventIds overlap'))).toBe(true);
        expect(errors.some(error => error.includes('duplicate event ID "e9"'))).toBe(true);
        expect(errors.some(error => error.includes('unknown key "extra"'))).toBe(true);
        expect(errors.some(error => error.includes('questions[3].id: must not be empty'))).toBe(true);
        expect(errors.some(error => error.includes('questions[3].query: must not be empty'))).toBe(true);
    });

    it('rejects a bad scenario and a bad K', () => {
        const errors = validateDataset({
            ...dataset([question('q1', ['e1'])]),
            k: MAX_K + 1,
            scenario: { events: [{ event_id: 'e1' }, { event_id: 'e1' }, { nope: true }] },
        }).errors;
        expect(errors).toContain(`k: must be a whole number from 1 to ${MAX_K}.`);
        expect(errors.some(error => error.includes('duplicate event ID "e1"'))).toBe(true);
        expect(errors.some(error => error.includes('scenario.events[2].event_id: required'))).toBe(true);
        expect(errors.some(error => error.includes('unknown key "nope"'))).toBe(true);
    });
});

describe('per-question metrics', () => {
    it('scores a perfect answer at K', () => {
        const q = question('q1', ['a', 'b']);
        const metrics = evaluateQuestion(q, ['x', 'a', 'y', 'b'], { k: 4 });
        expect(metrics.recallAtK).toBe(1);
        expect(metrics.recallAll).toBe(1);
        expect(metrics.mrr).toBe(0.5);
        near(metrics.ndcgAtK, (1 / Math.log2(3) + 1 / Math.log2(5)) / (1 + 1 / Math.log2(3)));
        expect(metrics.injectedCount).toBe(4);
        expect(metrics.expectedHitsAtK).toEqual(['a', 'b']);
        expect(metrics.missedExpectedIds).toEqual([]);
    });

    it('distinguishes Recall@K from coverage across every injected event', () => {
        const q = question('q1', ['a', 'b']);
        const metrics = evaluateQuestion(q, ['x', 'a', 'y', 'b'], { k: 2 });
        expect(metrics.recallAtK).toBe(0.5);
        expect(metrics.recallAll).toBe(1);
        expect(metrics.mrr).toBe(0.5);
        expect(metrics.missedExpectedIds).toEqual([]);
        expect(metrics.firstExpectedRank).toBe(2);
        near(metrics.ndcgAtK, (1 / Math.log2(3)) / (1 + 1 / Math.log2(3)));
    });

    it('gives 0 for a missed answer, and counts contamination and false supersession', () => {
        const q = question('q1', ['a'], { forbiddenEventIds: ['f1', 'f2'], staleEventIds: ['s1'] });
        const metrics = evaluateQuestion(q, ['f1', 's1', 'x'], { k: 3 });
        expect(metrics.recallAtK).toBe(0);
        expect(metrics.recallAll).toBe(0);
        expect(metrics.mrr).toBe(0);
        expect(metrics.ndcgAtK).toBe(0);
        expect(metrics.firstExpectedRank).toBeNull();
        expect(metrics.contaminationCount).toBe(1);
        expect(metrics.contaminationRate).toBe(0.5);
        expect(metrics.forbiddenInjectedIds).toEqual(['f1']);
        expect(metrics.falseSupersessionCount).toBe(1);
        expect(metrics.falseSupersessionRate).toBe(1);
        expect(metrics.staleInjectedIds).toEqual(['s1']);
        expect(metrics.contaminationRate).toBe(0.5);
    });

    it('keeps contamination and supersession rates at 0 when the question lists none', () => {
        const metrics = evaluateQuestion(question('q1', ['a']), ['a'], { k: 5 });
        expect(metrics.contaminationCount).toBe(0);
        expect(metrics.contaminationRate).toBe(0);
        expect(metrics.falseSupersessionCount).toBe(0);
        expect(metrics.falseSupersessionRate).toBe(0);
        expect(metrics.firstExpectedRank).toBe(1);
        expect(metrics.mrr).toBe(1);
        expect(metrics.ndcgAtK).toBe(1);
    });

    it('counts a resolved stale event as stale injected but not as a false supersession', () => {
        const q = question('q1', ['a'], { staleEventIds: ['s1', 's2'] });
        const metrics = evaluateQuestion(q, ['a', 's1', 's2'], { k: 3, resolvedEventIds: ['s1'] });
        expect(metrics.staleInjectedIds).toEqual(['s1', 's2']);
        expect(metrics.resolvedStaleInjectedIds).toEqual(['s1']);
        expect(metrics.unresolvedStaleInjectedIds).toEqual(['s2']);
        expect(metrics.falseSupersessionCount).toBe(1);
        expect(metrics.falseSupersessionRate).toBe(0.5);
        const allResolved = evaluateQuestion(q, ['a', 's1', 's2'], { k: 3, resolvedEventIds: ['s1', 's2'] });
        expect(allResolved.falseSupersessionCount).toBe(0);
        expect(allResolved.falseSupersessionRate).toBe(0);
    });

    it('counts duplicates without letting them inflate nDCG past 1', () => {
        const metrics = evaluateQuestion(question('q1', ['a']), ['a', 'a', 'a'], { k: 3 });
        expect(metrics.duplicateInjectedCount).toBe(2);
        expect(metrics.ndcgAtK).toBe(1);
        expect(metrics.recallAtK).toBe(1);
    });
});

describe('aggregation and A/B comparison', () => {
    const set = dataset([
        question('q1', ['a']),
        question('q2', ['b'], { forbiddenEventIds: ['f'], staleEventIds: ['s'] }),
        question('q3', ['c', 'd']),
    ]);
    const runsA = new Map([
        ['q1', { injectedEventIds: ['a', 'x'], injectedBytes: 100 }],
        ['q2', { injectedEventIds: ['f', 's', 'y'], injectedBytes: 300 }],
        ['q3', { injectedEventIds: ['x', 'c', 'y'], injectedBytes: 200 }],
    ]);
    const runsB = new Map([
        ['q1', { injectedEventIds: ['a', 'x'], injectedBytes: 100 }],
        ['q2', { injectedEventIds: ['b', 'y'], injectedBytes: 250 }],
        ['q3', { injectedEventIds: ['x', 'c', 'd'], injectedBytes: 400 }],
    ]);

    it('evaluates a run and aggregates macro ratios and micro contamination', () => {
        const run = evaluateRun(set, runsA, { k: 3 });
        expect(run.k).toBe(3);
        expect(run.perQuery.map(row => row.id)).toEqual(['q1', 'q2', 'q3']);
        const total = run.aggregate;
        expect(total.questions).toBe(3);
        expect(total.expectedTotal).toBe(4);
        expect(total.expectedHitsAtK).toBe(2);
        near(total.microRecallAtK, 0.5);
        near(total.recallAtK, (1 + 0 + 0.5) / 3);
        near(total.recallAll, (1 + 0 + 0.5) / 3);
        near(total.mrr, (1 + 0 + 1 / 2) / 3);
        near(total.ndcgAtK, (1 + 0 + (1 / Math.log2(3)) / (1 + 1 / Math.log2(3))) / 3);
        expect(total.completeRecallAtK).toBe(1);
        expect(total.contaminationCount).toBe(1);
        expect(total.contaminationRate).toBe(1);
        expect(total.questionsWithContamination).toBe(1);
        expect(total.falseSupersessionCount).toBe(1);
        expect(total.falseSupersessionRate).toBe(1);
        expect(total.questionsWithFalseSupersession).toBe(1);
        expect(total.injectedTotal).toBe(8);
        expect(total.avgInjectedCount).toBeCloseTo(8 / 3);
        expect(total.totalInjectedBytes).toBe(600);
        expect(total.avgInjectedBytes).toBe(200);
        expect(total.failedQuestions).toBe(0);
    });

    it('compares B with A: deltas are B - A and outcomes follow recall, MRR, nDCG then harm', () => {
        const runA = evaluateRun(set, runsA, { k: 3 });
        const runB = evaluateRun(set, runsB, { k: 3 });
        const comparison = compareRuns(runA, runB);
        near(comparison.deltas.recallAtK, (1 + 1 + 1) / 3 - (1 + 0 + 0.5) / 3);
        expect(comparison.deltas.contaminationCount).toBe(-1);
        expect(comparison.deltas.falseSupersessionCount).toBe(-1);
        expect(comparison.deltas.avgInjectedBytes).toBe(250 - 200);
        expect(comparison.rows.map(row => [row.id, row.outcome])).toEqual([
            ['q1', 'same'],
            ['q2', 'better'],
            ['q3', 'better'],
        ]);
        expect(comparison.rows[2].delta.recallAtK).toBe(0.5);
        expect(comparison.summary).toEqual({ better: 2, worse: 0, same: 1 });
    });

    it('marks a regression as worse and treats extra harm as worse when recall ties', () => {
        const runA = evaluateRun(set, runsB, { k: 3 });
        const runB = evaluateRun(set, runsA, { k: 3 });
        const comparison = compareRuns(runA, runB);
        expect(comparison.rows.map(row => row.outcome)).toEqual(['same', 'worse', 'worse']);
        expect(comparison.summary).toEqual({ better: 0, worse: 2, same: 1 });
    });

    it('counts failed questions from errors or failure messages', () => {
        const run = evaluateRun(set, {
            q1: { injectedEventIds: [], error: 'boom' },
            q2: { injectedEventIds: [], failureMessage: 'timed out' },
            q3: { injectedEventIds: ['c'] },
        }, { k: 3 });
        expect(run.aggregate.failedQuestions).toBe(2);
        expect(run.perQuery[0].error).toBe('boom');
        expect(run.perQuery[1].failureMessage).toBe('timed out');
        expect(run.perQuery[2].error).toBeNull();
    });

    it('uses no results when a question is absent from the runs map', () => {
        const run = evaluateRun(set, new Map(), { k: 2 });
        expect(run.perQuery.every(row => row.injectedCount === 0 && row.recallAtK === 0)).toBe(true);
        expect(run.k).toBe(2);
    });
});

describe('K handling and formatting', () => {
    it('resolves K from the option, then the dataset, then the default; rejects bad K', () => {
        expect(resolveK(4, 3)).toBe(4);
        expect(resolveK(null, 3)).toBe(3);
        expect(resolveK(undefined, undefined)).toBe(DEFAULT_K);
        expect(() => resolveK(0, 3)).toThrow(RecallLabError);
        expect(() => resolveK(MAX_K + 1, 3)).toThrow(RecallLabError);
        expect(() => resolveK(1.5, 3)).toThrow(RecallLabError);
        expect(resolveK(4, 3)).toBe(4);
    });

    it('formats numbers, deltas and percentages for display', () => {
        expect(formatNumber(0.5)).toBe('0.50');
        expect(formatNumber(undefined)).toBe('—');
        expect(formatDelta(0.25)).toBe('+0.25');
        expect(formatDelta(-2, 0)).toBe('-2');
        expect(formatDelta(Number.NaN)).toBe('—');
        expect(formatPercent(0.737)).toBe('73.7%');
        expect(formatPercent(null)).toBe('—');
    });

    it('names a report after its dataset and a UTC timestamp', () => {
        expect(reportFileName('Le château des dettes — RP fixture', new Date('2026-12-17T21:30:05.123Z')))
            .toBe('vectfox-recall-lab-le-chateau-des-dettes-rp-fixture-20261217T213005Z.json');
        expect(reportFileName('', new Date('2026-01-02T03:04:05Z'))).toBe('vectfox-recall-lab-dataset-20260102T030405Z.json');
        expect(reportFileName('!!!', new Date('2026-01-02T03:04:05Z'))).toBe('vectfox-recall-lab-dataset-20260102T030405Z.json');
    });
});

describe('settings overrides and merge', () => {
    it('accepts an empty override and an object or JSON text; rejects non-objects and bad keys', () => {
        expect(validateOverrides('')).toEqual({ ok: true, overrides: null, errors: [] });
        expect(validateOverrides('  ')).toEqual({ ok: true, overrides: null, errors: [] });
        expect(validateOverrides('{"a": 1}')).toEqual({ ok: true, overrides: { a: 1 }, errors: [] });
        expect(validateOverrides({ nested: { x: [1, 2] } }).overrides).toEqual({ nested: { x: [1, 2] } });
        expect(validateOverrides('[1]').ok).toBe(false);
        expect(validateOverrides('{bad').errors[0]).toMatch(/Invalid JSON/);
        const dangerous = JSON.parse('{"a": {"__proto__": {"polluted": true}}}');
        const checked = validateOverrides(dangerous);
        expect(checked.ok).toBe(false);
        expect(checked.errors.some(error => error.includes('__proto__'))).toBe(true);
        expect(validateOverrides({ fn: () => 1 }).ok).toBe(false);
    });

    it('deep-merges overrides over a clone without mutating either side', () => {
        const settings = { a: 1, nested: { keep: true, change: 1 }, list: [1, 2], replace: { old: true } };
        const overrides = { nested: { change: 2 }, list: [3], replace: 5, fresh: { x: 1 } };
        const merged = mergeSettings(settings, overrides);
        expect(merged).toEqual({ a: 1, nested: { keep: true, change: 2 }, list: [3], replace: 5, fresh: { x: 1 } });
        expect(settings).toEqual({ a: 1, nested: { keep: true, change: 1 }, list: [1, 2], replace: { old: true } });
        expect(overrides).toEqual({ nested: { change: 2 }, list: [3], replace: 5, fresh: { x: 1 } });
        merged.nested.keep = false;
        merged.fresh.x = 2;
        expect(settings.nested.keep).toBe(true);
        expect(overrides.fresh.x).toBe(1);
    });

    it('clones settings when there are no overrides, and throws for a non-object base', () => {
        const settings = { nested: { a: 1 } };
        const clone = mergeSettings(settings, null);
        expect(clone).toEqual(settings);
        expect(clone).not.toBe(settings);
        expect(clone.nested).not.toBe(settings.nested);
        expect(() => mergeSettings(null, {})).toThrow(RecallLabError);
        expect(aggregateMetrics([])).toMatchObject({ questions: 0, recallAtK: 0, contaminationRate: 0, avgInjectedBytes: 0 });
        expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
        expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
        expect(canonicalJson([1, undefined, 2])).toBe('[1,null,2]');
    });
});

describe('dataset version 2', () => {
    const q = extra => ({ id: 'q', query: 'x', expectedEventIds: ['a'], ...extra });

    it('reads a version 2 group as one fact', () => {
        const { ok, dataset } = validateDataset({ version: 2, questions: [q({ expectedEventIds: [['a', 'b'], 'c'] })] });
        expect(ok).toBe(true);
        expect(dataset.version).toBe(2);
        expect(dataset.questions[0].expectedEventIds).toEqual([['a', 'b'], 'c']);
        expect(expectedFactsOf(dataset.questions[0])).toEqual([['a', 'b'], ['c']]);
        expect(validateDataset(dataset).dataset).toEqual(dataset);
        expect(evaluateRun(dataset, { q: { injectedEventIds: ['b'] } }).perQuery[0]).toMatchObject({ expectedEventIds: ['a', 'b', 'c'], expectedFacts: [['a', 'b'], ['c']] });
    });

    it('a version 1 question has one fact per ID', () => {
        const { dataset } = validateDataset({ version: 1, questions: [q({ expectedEventIds: ['a', 'b'] })] });
        expect(dataset.questions[0].expectedEventIds).toEqual(['a', 'b']);
        expect(expectedFactsOf(dataset.questions[0])).toEqual([['a'], ['b']]);
    });

    it('rejects a group in version 1, an empty group, and an ID twice in one question', () => {
        expect(validateDataset({ version: 1, questions: [q({ expectedEventIds: [['a']] })] }).ok).toBe(false);
        expect(validateDataset({ version: 2, questions: [q({ expectedEventIds: [[]] })] }).ok).toBe(false);
        expect(validateDataset({ version: 2, questions: [q({ expectedEventIds: [['a'], 'a'] })] }).ok).toBe(false);
        expect(validateDataset({ version: 2, questions: [q({ expectedEventIds: [['a', 'b']], forbiddenEventIds: ['b'] })] }).ok).toBe(false);
        expect(validateDataset({ version: 3, questions: [q()] }).errors).toEqual([expect.stringContaining('version: must be 1 or 2')]);
    });

    it('reads matching options in version 2 only, within range', () => {
        const v2 = validateDataset({ version: 2, matching: { summaryThreshold: 0.7 }, questions: [q()] });
        expect(v2.dataset.matching).toEqual({ summaryThreshold: 0.7, sameType: true });
        expect(validateDataset({ version: 2, questions: [q()] }).dataset.matching).toBeUndefined();
        expect(validateDataset({ version: 2, matching: { summaryThreshold: 0 }, questions: [q()] }).ok).toBe(false);
        expect(validateDataset({ version: 2, matching: { summaryThreshold: 1.5 }, questions: [q()] }).ok).toBe(false);
        expect(validateDataset({ version: 2, matching: { sameType: 'yes' }, questions: [q()] }).ok).toBe(false);
        expect(validateDataset({ version: 2, matching: { other: 1 }, questions: [q()] }).ok).toBe(false);
        expect(validateDataset({ version: 1, matching: {}, questions: [q()] }).ok).toBe(false);
        expect(DEFAULT_MATCHING).toEqual({ summaryThreshold: 0.5, sameType: true });
    });

    it('a group is found by any one of its IDs', () => {
        const question = { expectedFacts: [['a', 'b'], ['c']], expectedEventIds: ['a', 'b', 'c'] };
        const row = evaluateQuestion(question, ['b', 'x'], { k: 10 });
        expect(row).toMatchObject({ expectedCount: 2, recallAtK: 0.5, recallAll: 0.5, mrr: 1, expectedHitsAtK: ['b'], missedExpectedIds: ['c'] });
    });

    it('a group found twice counts once in nDCG', () => {
        const question = { expectedFacts: [['a', 'b']], expectedEventIds: ['a', 'b'] };
        expect(evaluateQuestion(question, ['a', 'b'], { k: 10 }).ndcgAtK).toBe(1);
    });
});
