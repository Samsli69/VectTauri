/**
 * Recall Lab's runner (src/features/recall-lab/recall-lab-runner.js): profile A on the
 * current settings and profile B on deep-merged overrides, Agent Mode and Story Arc
 * forced off in both, per-question error isolation, the A/B report, injectable adapter
 * seams and the default EventBase adapter loaded on demand.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const defaultAdapter = vi.hoisted(() => ({
    preflight: vi.fn(async () => ({ ok: true, chatId: 'chat-1', collectionId: 'col-1', collectionName: 'Chat events' })),
    runQuery: vi.fn(async (question, { settings }) => ({
        injectedEventIds: settings.eventbase_retrieval_top_k > 2 ? ['a', 'b'] : ['a'],
        injectedBytes: settings.eventbase_retrieval_top_k > 2 ? 200 : 100,
    })),
}));

vi.mock('../src/features/recall-lab/recall-lab-eventbase.js', () => ({
    createEventBaseAdapter: vi.fn(() => defaultAdapter),
}));

const { FORCED_OFF_SETTINGS, runRecallLab } = await import('../src/features/recall-lab/recall-lab-runner.js');
const { createEventBaseAdapter } = await import('../src/features/recall-lab/recall-lab-eventbase.js');

const dataset = {
    version: 1,
    name: 'Runner set',
    k: 2,
    questions: [
        { id: 'q1', query: 'Where is the key?', expectedEventIds: ['a'], forbiddenEventIds: ['f'], staleEventIds: ['s'] },
        { id: 'q2', query: 'Who owes what?', expectedEventIds: ['a', 'b'] },
        { id: 'q3', query: 'What happened?', expectedEventIds: ['c'] },
    ],
};

const settings = () => ({
    vector_backend: 'qdrant',
    eventbase_retrieval_top_k: 2,
    eventbase_event_variety: 0.15,
    agentic_retrieval_enabled: true,
    story_arc_mode_enabled: true,
    nested: { keep: true },
});

function adapterWith(handler) {
    return { preflight: vi.fn(async () => ({ ok: true, chatId: 'chat-x', collectionId: 'col-x' })), runQuery: vi.fn(handler) };
}

describe('runRecallLab', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('runs profile A on a clone of current settings, forcing Agent Mode and Story Arc off', async () => {
        const current = settings();
        const adapter = adapterWith(async question => ({ injectedEventIds: question.expectedEventIds, injectedBytes: 120 }));
        const report = await runRecallLab({ dataset, settings: current, adapter });
        expect(adapter.runQuery).toHaveBeenCalledTimes(3);
        const first = adapter.runQuery.mock.calls[0];
        expect(first[0]).toMatchObject({ id: 'q1', query: 'Where is the key?' });
        expect(first[1]).toMatchObject({ profile: 'A', k: 2 });
        expect(first[1].settings.agentic_retrieval_enabled).toBe(false);
        expect(first[1].settings.story_arc_mode_enabled).toBe(false);
        expect(first[1].settings.eventbase_event_variety).toBe(0.15);
        expect(current.agentic_retrieval_enabled).toBe(true);
        expect(current.story_arc_mode_enabled).toBe(true);
        expect(report.forcedOffSettings).toEqual([...FORCED_OFF_SETTINGS]);
        expect(report.profiles.A.aggregate.recallAtK).toBe(1);
        expect(report.profiles.B).toBeNull();
        expect(report.comparison).toBeNull();
        expect(report.perQuery.every(row => row.B === undefined)).toBe(true);
    });

    it('deep-merges profile B overrides without mutating settings, and reports B - A deltas', async () => {
        const current = settings();
        const adapter = adapterWith(async () => ({ injectedEventIds: [], injectedBytes: 0 }));
        adapter.runQuery.mockImplementation(async (question, { settings: effective, profile }) => {
            expect(effective.agentic_retrieval_enabled).toBe(false);
            return { injectedEventIds: profile === 'B' ? [...question.expectedEventIds, 'x'] : ['a'], injectedBytes: profile === 'B' ? 200 : 100 };
        });
        const overridesB = { eventbase_retrieval_top_k: 5, nested: { added: true } };
        const report = await runRecallLab({ dataset, settings: current, overridesB, adapter });
        expect(adapter.runQuery).toHaveBeenCalledTimes(6);
        const bCall = adapter.runQuery.mock.calls.find(([, options]) => options.profile === 'B');
        expect(bCall[1].settings.eventbase_retrieval_top_k).toBe(5);
        expect(bCall[1].settings.agentic_retrieval_enabled).toBe(false);
        expect(bCall[1].settings.nested).toEqual({ keep: true, added: true });
        expect(current.nested).toEqual({ keep: true });
        expect(current.eventbase_retrieval_top_k).toBe(2);
        expect(overridesB).toEqual({ eventbase_retrieval_top_k: 5, nested: { added: true } });
        expect(report.profiles.B.overrides).toEqual(overridesB);
        expect(report.dataset).toMatchObject({ name: 'Runner set', questionCount: 3, k: 2 });
        expect(report.comparison.deltas.recallAtK).toBeGreaterThan(0);
        expect(report.comparison.rows.map(row => row.id)).toEqual(['q1', 'q2', 'q3']);
        expect(report.perQuery[0].A.injectedEventIds).toEqual(['a']);
        expect(report.perQuery[0].B.injectedEventIds).toEqual(['a', 'x']);
        expect(report.perQuery[0].B.injectedBytes).toBe(200);
        expect(report.comparison.deltas.avgInjectedBytes).toBe(100);
    });

    it('ignores overrides that try to enable Agent Mode or Story Arc, and warns', async () => {
        const adapter = adapterWith(async () => ({ injectedEventIds: [], injectedBytes: 0 }));
        const report = await runRecallLab({
            dataset,
            settings: { eventbase_retrieval_top_k: 2 },
            overridesB: { agentic_retrieval_enabled: true, story_arc_mode_enabled: true, eventbase_retrieval_top_k: 3 },
            adapter,
        });
        const calls = adapter.runQuery.mock.calls;
        expect(calls).toHaveLength(6);
        for (const [, options] of calls) {
            expect(options.settings.agentic_retrieval_enabled).toBe(false);
            expect(options.settings.story_arc_mode_enabled).toBe(false);
        }
        expect(calls.find(([, options]) => options.profile === 'B')[1].settings.eventbase_retrieval_top_k).toBe(3);
        expect(report.warnings.some(warning => warning.includes('tried to enable Agent Mode or Story Arc'))).toBe(true);
    });

    it('lets a per-question adapter failure cost only that question', async () => {
        const adapter = adapterWith(async question => {
            if (question.id === 'q2') throw new Error('search exploded');
            return { injectedEventIds: question.expectedEventIds, injectedBytes: 50 };
        });
        const report = await runRecallLab({ dataset, settings: { eventbase_retrieval_top_k: 2 }, adapter });
        expect(report.perQuery[0].A.recallAtK).toBe(1);
        expect(report.perQuery[1].A.injectedEventIds).toEqual([]);
        expect(report.perQuery[1].A.error).toBe('search exploded');
        expect(report.profiles.A.aggregate.failedQuestions).toBe(1);
        expect(report.profiles.A.aggregate.recallAtK).toBeCloseTo(2 / 3);
    });

    it('reports a search failure message from the adapter without failing the run', async () => {
        const adapter = adapterWith(async () => ({ injectedEventIds: [], injectedBytes: 0, failureMessage: 'timed out' }));
        const report = await runRecallLab({ dataset, settings: {}, k: 1, adapter });
        expect(report.k).toBe(1);
        expect(report.perQuery.every(row => row.A.failureMessage === 'timed out')).toBe(true);
        expect(report.profiles.A.aggregate.failedQuestions).toBe(3);
        expect(adapter.runQuery.mock.calls[0][1].k).toBe(1);
    });

    it('streams progress for every question and profile, and stops on abort', async () => {
        const adapter = adapterWith(async () => ({ injectedEventIds: ['a'], injectedBytes: 10 }));
        const progress = [];
        await runRecallLab({ dataset, settings: {}, overridesB: { eventbase_retrieval_top_k: 4 }, adapter, onProgress: event => progress.push(event) });
        expect(progress).toHaveLength(12);
        expect(progress[0]).toMatchObject({ phase: 'start', done: 0, total: 6, questionId: 'q1', profile: 'A' });
        expect(progress[1]).toMatchObject({ phase: 'done', done: 1, total: 6, questionId: 'q1', profile: 'A' });
        expect(progress.at(-1)).toMatchObject({ phase: 'done', done: 6, total: 6, questionId: 'q3', profile: 'B' });

        const controller = new AbortController();
        const seen = [];
        const abortAdapter = adapterWith(async (question, { signal }) => {
            seen.push(question.id);
            if (question.id === 'q2') controller.abort(signal);
            return { injectedEventIds: [], injectedBytes: 0 };
        });
        await expect(runRecallLab({ dataset, settings: {}, adapter: abortAdapter, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
        expect(seen).toEqual(['q1', 'q2']);
    });

    it('validates the dataset and the overrides before touching the adapter', async () => {
        const adapter = adapterWith(async () => ({ injectedEventIds: [], injectedBytes: 0 }));
        await expect(runRecallLab({ dataset: { version: 2, questions: [] }, settings: {}, adapter })).rejects.toMatchObject({ name: 'RecallLabError', issues: expect.any(Array) });
        await expect(runRecallLab({ dataset, settings: {}, overridesB: '[1]', adapter })).rejects.toMatchObject({ name: 'RecallLabError' });
        await expect(runRecallLab({ dataset, settings: null, adapter })).rejects.toMatchObject({ name: 'RecallLabError' });
        await expect(runRecallLab({ dataset, settings: {}, k: 0, adapter })).rejects.toMatchObject({ name: 'RecallLabError' });
        expect(adapter.runQuery).not.toHaveBeenCalled();
    });

    it('stops with the preflight message when the chat or collection cannot run', async () => {
        const adapter = { preflight: vi.fn(async () => ({ ok: false, error: 'This chat has no EventBase collection in use.' })), runQuery: vi.fn() };
        await expect(runRecallLab({ dataset, settings: {}, adapter })).rejects.toMatchObject({ name: 'RecallLabError', message: 'This chat has no EventBase collection in use.' });
        expect(adapter.runQuery).not.toHaveBeenCalled();
    });

    it('passes context size through and records collection metadata and warnings', async () => {
        const adapter = {
            preflight: vi.fn(async () => ({ ok: true, chatId: 'c', collectionId: 'col', collectionName: 'Events', warnings: ['Adapter warning.'], scope: { custom: true } })),
            runQuery: vi.fn(async () => ({ injectedEventIds: [], injectedBytes: 0 })),
        };
        const report = await runRecallLab({ dataset, settings: {}, adapter, contextSize: 8192 });
        expect(adapter.preflight).toHaveBeenCalledWith(expect.any(Object), { contextSize: 8192, signal: null });
        expect(adapter.runQuery.mock.calls[0][1].contextSize).toBe(8192);
        expect(report.collectionId).toBe('col');
        expect(report.collectionName).toBe('Events');
        expect(report.scope).toMatchObject({
            eventBaseOnly: true, agentMode: false, storyArc: false, extractionCalls: false,
            embeddingsPossible: true, sharedBudgetFinalizeApplied: false, custom: true,
        });
        expect(report.warnings).toEqual(expect.arrayContaining([
            'Query embeddings may be sent to the configured provider for each question.',
            'Adapter warning.',
        ]));
    });

    it('loads the EventBase adapter by default when no adapter is given', async () => {
        const report = await runRecallLab({ dataset, settings: { eventbase_retrieval_top_k: 5 } });
        expect(createEventBaseAdapter).toHaveBeenCalledTimes(1);
        expect(defaultAdapter.runQuery).toHaveBeenCalled();
        expect(report.profiles.A.aggregate.recallAtK).toBeCloseTo(2 / 3);
        expect(report.collectionId).toBe('col-1');
        expect(report.perQuery[0].A.injectedEventIds).toEqual(['a', 'b']);
        expect(defaultAdapter.runQuery.mock.calls[0][1].settings.eventbase_retrieval_top_k).toBe(5);
    });
});
