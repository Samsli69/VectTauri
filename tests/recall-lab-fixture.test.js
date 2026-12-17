/**
 * The RP fixture tests/fixtures/recall-lab-rp.json: a valid dataset of 30–50 questions
 * whose event IDs all exist in its own scenario and cover every scenario event, with
 * every suggested question type present; and an end-to-end synthetic run of it through
 * the runner's injectable adapter seam (oracle answers, then a regressed profile B).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluateRun, validateDataset } from '../src/features/recall-lab/recall-lab-core.js';
import { runRecallLab } from '../src/features/recall-lab/recall-lab-runner.js';

const rawText = readFileSync(new URL('./fixtures/recall-lab-rp.json', import.meta.url), 'utf8');
const { ok, dataset, errors } = validateDataset(rawText);
const scenarioIds = new Set((dataset?.scenario?.events ?? []).map(event => event.event_id));
const allIds = dataset?.questions.flatMap(question => [
    ...question.expectedEventIds,
    ...question.forbiddenEventIds,
    ...question.staleEventIds,
]) ?? [];
const referenced = new Set(allIds);

describe('recall-lab-rp fixture', () => {
    it('is a valid version 1 dataset of 30 to 50 questions', () => {
        expect(errors).toEqual([]);
        expect(ok).toBe(true);
        expect(dataset.version).toBe(1);
        expect(dataset.name).toMatch(/RP fixture/);
        expect(dataset.questions.length).toBeGreaterThanOrEqual(30);
        expect(dataset.questions.length).toBeLessThanOrEqual(50);
        expect(dataset.k).toBe(10);
        expect(new Set(dataset.questions.map(question => question.id)).size).toBe(dataset.questions.length);
    });

    it('points every labelled ID at an event of its own scenario, and covers every scenario event', () => {
        expect(scenarioIds.size).toBeGreaterThanOrEqual(20);
        expect(allIds.length).toBeGreaterThan(0);
        const missing = [...referenced].filter(id => !scenarioIds.has(id));
        expect(missing).toEqual([]);
        expect(dataset.questions.every(question => question.expectedEventIds.length >= 1)).toBe(true);
        expect(dataset.questions.every(question => question.expectedEventIds.length <= 2)).toBe(true);
        const neverUsed = [...scenarioIds].filter(id => !referenced.has(id));
        expect(neverUsed).toEqual([]);
    });

    it('labels every question with a type and spreads them across the suggested kinds', () => {
        const types = new Set(dataset.questions.map(question => question.type));
        for (const type of ['fact', 'relation', 'temporal', 'thread', 'epistemic', 'recent', 'hard-negative']) {
            expect(types.has(type), type).toBe(true);
        }
        expect(dataset.questions.every(question => typeof question.query === 'string' && question.query.length > 0)).toBe(true);
        for (const question of dataset.questions) {
            const expected = new Set(question.expectedEventIds);
            for (const id of [...question.forbiddenEventIds, ...question.staleEventIds]) expect(expected.has(id), `${question.id}:${id}`).toBe(false);
        }
    });

    it('carries contamination, false-supersession and multi-expected labels in the fixture', () => {
        expect(dataset.questions.some(question => question.forbiddenEventIds.length > 0)).toBe(true);
        expect(dataset.questions.some(question => question.staleEventIds.length > 0)).toBe(true);
        expect(dataset.questions.some(question => question.expectedEventIds.length === 2)).toBe(true);
        expect(dataset.questions.filter(question => question.type === 'epistemic' && question.forbiddenEventIds.length > 0).length).toBeGreaterThanOrEqual(4);
    });

    it('scores a perfect oracle run at recall 1, and a regressed profile B as worse', async () => {
        const oracle = {
            preflight: async () => ({ ok: true, chatId: 'fixture', collectionId: 'fixture', collectionName: 'Fixture' }),
            runQuery: async question => ({ injectedEventIds: question.expectedEventIds, injectedBytes: 100 }),
        };
        const report = await runRecallLab({ dataset, settings: { eventbase_retrieval_top_k: 10 }, adapter: oracle });
        expect(report.k).toBe(10);
        expect(report.profiles.A.aggregate.recallAtK).toBe(1);
        expect(report.profiles.A.aggregate.mrr).toBe(1);
        expect(report.profiles.A.aggregate.ndcgAtK).toBe(1);
        expect(report.profiles.A.aggregate.contaminationCount).toBe(0);
        expect(report.profiles.A.aggregate.falseSupersessionCount).toBe(0);
        expect(report.profiles.A.aggregate.failedQuestions).toBe(0);

        const regressed = {
            preflight: oracle.preflight,
            runQuery: async (question, { profile }) => (profile === 'B'
                ? {
                    injectedEventIds: [...question.forbiddenEventIds, ...question.staleEventIds, ...question.expectedEventIds.slice(0, 1)],
                    injectedBytes: 400,
                }
                : { injectedEventIds: question.expectedEventIds, injectedBytes: 100 }),
        };
        const compared = await runRecallLab({
            dataset,
            settings: { eventbase_retrieval_top_k: 10 },
            overridesB: { eventbase_retrieval_top_k: 3 },
            adapter: regressed,
        });
        expect(compared.profiles.B.aggregate.contaminationCount).toBeGreaterThan(0);
        expect(compared.profiles.B.aggregate.falseSupersessionCount).toBeGreaterThan(0);
        expect(compared.profiles.B.aggregate.recallAll).toBeLessThan(1);
        expect(compared.comparison.summary.worse).toBeGreaterThan(0);
        expect(compared.comparison.summary.better).toBe(0);
        expect(compared.comparison.deltas.contaminationCount).toBeGreaterThan(0);
        expect(compared.comparison.deltas.falseSupersessionCount).toBeGreaterThan(0);
        expect(compared.perQuery.every(row => row.A && row.B)).toBe(true);
    });

    it('scores the fixture with evaluateRun directly, with no adapter', () => {
        const runs = new Map(dataset.questions.map(question => [question.id, { injectedEventIds: question.expectedEventIds, injectedBytes: 42 }]));
        const run = evaluateRun(dataset, runs);
        expect(run.k).toBe(10);
        expect(run.aggregate.recallAtK).toBe(1);
        expect(run.aggregate.avgInjectedBytes).toBe(42);
        expect(run.aggregate.questions).toBe(dataset.questions.length);
    });
});
