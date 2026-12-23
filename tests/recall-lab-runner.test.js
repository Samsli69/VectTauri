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
    eventbase_max_tokens: 2048,
    agentic_retrieval_enabled: true,
    story_arc_mode_enabled: true,
    embedding_provider: 'custom',
    embedding_vllm_model: 'embed-test',
    collections: { chat: { chatId: 'chat-1' } },
    qdrant_api_key: 'super-secret',
    nested: { keep: true },
    debug_domain: { agent: true },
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
        expect(report.profiles.A.settings).toMatchObject({
            vector_backend: 'qdrant',
            eventbase_retrieval_top_k: 2,
            eventbase_event_variety: 0.15,
            eventbase_max_tokens: 2048,
            agentic_retrieval_enabled: false,
            story_arc_mode_enabled: false,
            embedding_provider: 'custom',
            embedding_vllm_model: 'embed-test',
            debug_domain: { agent: true },
        });
        expect(report.profiles.A.settings.nested).toBeUndefined();
        expect(report.profiles.A.settings.collections).toBeUndefined();
        expect(report.profiles.A.settings.qdrant_api_key).toBe('[redacted]');
        expect(report.profiles.A.settingsHash).toMatch(/^[0-9a-f]{64}$/);
        expect(report.datasetHash).toMatch(/^[0-9a-f]{64}$/);
        expect(report.environment).toMatchObject({
            backend: 'qdrant',
            embedding: { provider: 'custom', model: 'embed-test' },
        });
        expect(report.profiles.B).toBeNull();
        expect(report.comparison).toBeNull();
        expect(report.perQuery.every(row => row.B === undefined)).toBe(true);
    });

    it('carries the adapter\'s resolved stale events into the false-supersession metrics', async () => {
        const adapter = adapterWith(async question => ({
            injectedEventIds: question.id === 'q1' ? ['a', 's'] : question.expectedEventIds,
            resolvedEventIds: question.id === 'q1' ? ['s'] : [],
            injectedBytes: 100,
        }));
        const report = await runRecallLab({ dataset, settings: settings(), adapter });
        const q1 = report.perQuery.find(row => row.id === 'q1').A;
        expect(q1).toMatchObject({
            staleInjectedIds: ['s'],
            resolvedStaleInjectedIds: ['s'],
            unresolvedStaleInjectedIds: [],
            falseSupersessionCount: 0,
        });
        expect(report.profiles.A.aggregate.falseSupersessionCount).toBe(0);
    });

    it('explains each missed expected ID from its question\'s trace, keeps the trace compact and counts causes', async () => {
        const traceOf = question => {
            if (question.id === 'q1') return { candidates: [{ key: 'a', status: 'injected', rank: 1, note: null }], totalCandidates: 1, truncated: false };
            if (question.id === 'q2') {
                return {
                    candidates: [
                        { key: 'a', status: 'injected', rank: 1, note: null, summary: 'SECRET SUMMARY', text: 'SECRET TEXT' },
                        { key: 'b', status: 'deduped', rank: null, note: 'Dropped as a duplicate.', summary: 'SECRET2' },
                    ],
                    totalCandidates: 2,
                    truncated: false,
                };
            }
            return { candidates: [{ key: 'x', status: 'below_top_k', rank: 1, note: 'Ranked below the top-K seats.' }], totalCandidates: 70, truncated: true };
        };
        const adapter = adapterWith(async question => ({
            injectedEventIds: question.id === 'q3' ? [] : ['a'],
            injectedBytes: 10,
            retrievalTrace: traceOf(question),
        }));
        const report = await runRecallLab({ dataset, settings: settings(), adapter });
        const q2 = report.perQuery.find(row => row.id === 'q2').A;
        const q3 = report.perQuery.find(row => row.id === 'q3').A;
        expect(q2.missCauses).toEqual({
            b: { cause: 'deduped', note: 'Dropped as a duplicate.' },
        });
        expect(q2.retrievalTrace).toEqual({
            candidates: [
                { key: 'a', status: 'injected', rank: 1, note: null },
                { key: 'b', status: 'deduped', rank: null, note: 'Dropped as a duplicate.' },
            ],
            truncated: false,
            totalCandidates: 2,
        });
        expect(q3.missCauses).toEqual({
            c: { cause: 'not_retrieved', note: expect.stringContaining('1 of 70 candidates') },
        });
        expect(q3.retrievalTrace).toMatchObject({ truncated: true, totalCandidates: 70 });
        expect(report.profiles.A.aggregate.missReasons).toEqual({ deduped: 1, not_retrieved: 1 });
        expect(JSON.stringify(report)).not.toMatch(/SECRET/);
    });

    it('marks misses unknown, with no trace in the row, when a question leaves no trace', async () => {
        const one = { version: 1, name: 'One miss', questions: [{ id: 'q', query: 'Where?', expectedEventIds: ['gone'] }] };
        const adapter = adapterWith(async () => ({ injectedEventIds: ['other'], injectedBytes: 10 }));
        const report = await runRecallLab({ dataset: one, settings: {}, adapter });
        const row = report.perQuery[0].A;
        expect(row.missCauses).toEqual({ gone: { cause: 'unknown', note: expect.stringContaining('No retrieval trace') } });
        expect(row).not.toHaveProperty('retrievalTrace');
        expect(report.profiles.A.aggregate.missReasons).toEqual({ unknown: 1 });
        expect(report.profiles.A.aggregate.missReasons).toBeDefined();
    });

    it('redacts a key and an address\'s password in the overrides the report repeats, and runs on them as given', async () => {
        const adapter = adapterWith(async () => ({ injectedEventIds: [], injectedBytes: 0 }));
        const overridesB = { qdrant_api_key: 'SECRET1', qdrant_url: 'https://bob:SECRET2@q.example', eventbase_retrieval_top_k: 5 };
        const report = await runRecallLab({ dataset, settings: settings(), overridesB, adapter });
        expect(report.profiles.B.overrides).toMatchObject({ qdrant_api_key: '[redacted]', eventbase_retrieval_top_k: 5 });
        expect(JSON.stringify(report)).not.toMatch(/SECRET/);
        expect(adapter.runQuery.mock.calls.find(([, options]) => options.profile === 'B')[1].settings).toMatchObject(overridesB);
    });

    it.each([
        ['thrown', async () => { throw new Error('"e.example/v1?key=SECRET1" is not a URL.'); }],
        ['reported', async () => ({ injectedEventIds: [], injectedBytes: 0, failureMessage: '"e.example/v1?key=SECRET1" is not a URL.' })],
    ])('keeps a key out of a failure\'s text, %s', async (_, runQuery) => {
        const report = await runRecallLab({ dataset, settings: settings(), adapter: adapterWith(runQuery) });
        expect(JSON.stringify(report)).toContain('is not a URL.');
        expect(JSON.stringify(report)).not.toMatch(/SECRET/);
    });

    it('deep-merges profile B overrides without mutating settings, and reports B - A deltas', async () => {
        const current = settings();
        const adapter = adapterWith(async () => ({ injectedEventIds: [], injectedBytes: 0 }));
        adapter.runQuery.mockImplementation(async (question, { settings: effective, profile }) => {
            expect(effective.agentic_retrieval_enabled).toBe(false);
            return { injectedEventIds: profile === 'B' ? [...question.expectedEventIds, 'x'] : ['a'], injectedBytes: profile === 'B' ? 200 : 100 };
        });
        const overridesB = { eventbase_retrieval_top_k: 5, nested: { added: true }, debug_domain: { qdrant: true } };
        const report = await runRecallLab({ dataset, settings: current, overridesB, adapter });
        expect(adapter.runQuery).toHaveBeenCalledTimes(6);
        const bCall = adapter.runQuery.mock.calls.find(([, options]) => options.profile === 'B');
        expect(bCall[1].settings.eventbase_retrieval_top_k).toBe(5);
        expect(bCall[1].settings.agentic_retrieval_enabled).toBe(false);
        expect(bCall[1].settings.nested).toEqual({ keep: true, added: true });
        expect(current.nested).toEqual({ keep: true });
        expect(current.eventbase_retrieval_top_k).toBe(2);
        expect(overridesB).toEqual({ eventbase_retrieval_top_k: 5, nested: { added: true }, debug_domain: { qdrant: true } });
        expect(report.profiles.B.overrides).toEqual(overridesB);
        expect(report.profiles.B.settings).toMatchObject({
            eventbase_retrieval_top_k: 5,
            debug_domain: { agent: true, qdrant: true },
        });
        expect(report.profiles.B.settings.qdrant_api_key).toBe('[redacted]');
        expect(report.profiles.B.settingsHash).not.toBe(report.profiles.A.settingsHash);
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

    describe('two extractions of one chat', () => {
        const ev = (id, type, summary, hashes, extra = {}) => ({ event_id: id, event_type: type, summary, source_message_hashes: hashes, ...extra });
        const chatMessages = [{ name: 'Tav', mes: 'I buy it.' }, { name: 'Dammon', mes: 'Fine steel.' }, { name: 'Tav', mes: 'I sell it.' }];
        let H;
        const copyA = { registryKey: 'qdrant:vf_eventbase_a', collectionId: 'vf_eventbase_a', name: 'Copy 1' };
        const copyB = { registryKey: 'qdrant:vf_eventbase_b', collectionId: 'vf_eventbase_b', name: 'Copy 2' };
        const twoCopies = ({ eventsA, eventsB, injectedA, injectedB, readCollectionEvents } = {}) => ({
            preflight: vi.fn(async () => ({ ok: true, chatId: 'chat-1', collectionId: copyA.collectionId, collectionName: copyA.name, collection: copyA })),
            collectionFor: vi.fn(key => (key === copyB.registryKey ? copyB : null)),
            readCollectionEvents: vi.fn(readCollectionEvents ?? (async collection => (collection === copyA ? eventsA : eventsB))),
            readChatMessageHashes: vi.fn(() => H),
            runQuery: vi.fn(async (question, { collection }) => {
                const events = collection === copyB ? injectedB : injectedA;
                return { injectedEventIds: events.map(e => e.event_id ?? String(e._hash)), injectedEvents: events, injectedBytes: 10 };
            }),
        });
        const breastplate = { version: 2, name: 'Breastplate', k: 10, questions: [{ id: 'q1', query: 'Does Tav own a breastplate?', expectedEventIds: [['A1', 'A2'], 'A3'] }] };

        beforeEach(async () => {
            const { hashSourceMessage } = await import('../src/features/eventbase/eventbase-message-hash.js');
            H = chatMessages.map(message => String(hashSourceMessage(message)));
        });

        const story = () => {
            const A1 = ev('A1', 'item_acquired', 'Tav buys the dwarven breastplate from Dammon', [H[0], H[1]]);
            const A2 = ev('A2', 'item_acquired', 'Tav bought the dwarven breastplate from Dammon', [H[1]]);
            const A3 = ev('A3', 'item_lost', 'Tav sells the dwarven breastplate', [H[2]]);
            const B1 = ev('B1', 'item_acquired', 'Tav buys the dwarven breastplate from the smith Dammon', [H[0], H[1]]);
            const B3 = ev('B3', 'item_lost', 'Tav sells the dwarven breastplate', [H[2]]);
            return { A1, A2, A3, B1, B3 };
        };

        it('scores both profiles by fingerprint when B reads another collection', async () => {
            const { A1, A2, A3, B1, B3 } = story();
            const adapter = twoCopies({ eventsA: [A1, A2, A3], eventsB: [B1, B3], injectedA: [A1, A3], injectedB: [B1, B3] });
            const report = await runRecallLab({ dataset: breastplate, settings: settings(), adapter, collectionB: copyB.registryKey });
            expect(report.version).toBe(2);
            expect(report.profiles.A).toMatchObject({ collectionId: 'vf_eventbase_a', collectionName: 'Copy 1', eventCount: 3, matching: { mode: 'fingerprint', summaryThreshold: 0.5, sameType: true } });
            expect(report.profiles.B).toMatchObject({ name: 'collection Copy 2', collectionId: 'vf_eventbase_b', eventCount: 2, matching: { mode: 'fingerprint' } });
            expect(report.profiles.B.aggregate).toMatchObject({ recallAtK: 1, notStored: 0 });
            expect(report.profiles.A.aggregate).toMatchObject({ recallAtK: 1, exactRecallAtK: 1, foundByOtherEvent: 0 });
            expect(report.sameChat).toEqual({ checked: 2, found: 2, share: 1 });
            expect(adapter.runQuery.mock.calls.map(call => call[1].collection)).toEqual([copyA, copyB]);
            expect(report.perQuery[0].expectedFacts).toEqual([['A1', 'A2'], ['A3']]);
        });

        it('says which collection it reads before the first question', async () => {
            const { A1, A2, A3, B1, B3 } = story();
            const adapter = twoCopies({ eventsA: [A1, A2, A3], eventsB: [B1, B3], injectedA: [A1, A3], injectedB: [B1, B3] });
            const phases = [];
            await runRecallLab({ dataset: breastplate, settings: settings(), adapter, collectionB: copyB.registryKey, onProgress: event => phases.push(event) });
            expect(phases.slice(0, 3)).toEqual([
                { phase: 'listing', collectionName: 'Copy 1' },
                { phase: 'listing', collectionName: 'Copy 2' },
                expect.objectContaining({ phase: 'start', profile: 'A' }),
            ]);
        });

        it('leaves the exact-ID figures empty on B, whose IDs are never the labels', async () => {
            const { A1, A2, A3, B1, B3 } = story();
            const adapter = twoCopies({ eventsA: [A1, A2, A3], eventsB: [B1, B3], injectedA: [A1, A3], injectedB: [B1, B3] });
            const report = await runRecallLab({ dataset: breastplate, settings: settings(), adapter, collectionB: copyB.registryKey });
            expect(report.profiles.B.aggregate).toMatchObject({ exactRecallAtK: null, foundByOtherEvent: null, recallAtK: 1 });
            expect(report.perQuery[0].B).toMatchObject({ exactRecallAtK: null, foundByOtherEvent: null });
            expect(report.profiles.A.aggregate).toMatchObject({ exactRecallAtK: 1, foundByOtherEvent: 0 });
        });

        it('reports misses with their reason and the near-miss count', async () => {
            const { A1, A2, A3, B1 } = story();
            const reworded = ev('B3r', 'item_lost', 'Tav sells his old dwarven armour very cheaply', [H[2]]);
            const adapter = twoCopies({ eventsA: [A1, A2, A3], eventsB: [B1, reworded], injectedA: [A1, A3], injectedB: [B1] });
            const report = await runRecallLab({ dataset: breastplate, settings: settings(), adapter, collectionB: copyB.registryKey });
            expect(report.perQuery[0].B.misses).toEqual([expect.objectContaining({ fact: ['A3'], reason: 'not-stored', cause: 'not-stored', isNearMiss: true })]);
            expect(report.profiles.B.aggregate).toMatchObject({ recallAtK: 0.5, notStored: 1, nearMisses: 1, storedNotFound: 0 });
            expect(report.profiles.B.aggregate.missReasons).toEqual({ 'not-stored': 1 });
        });

        it('attributes a stored but missed fact to its collection\'s trace, and keeps not-stored apart', async () => {
            const { A1, A2, A3, B1, B3 } = story();
            const adapter = twoCopies({ eventsA: [A1, A2, A3], eventsB: [B1, B3], injectedA: [A1], injectedB: [B1] });
            const baseRun = adapter.runQuery;
            adapter.runQuery = vi.fn(async (question, options) => {
                const output = await baseRun(question, options);
                return {
                    ...output,
                    retrievalTrace: options.profile === 'B'
                        ? {
                            candidates: [
                                { key: 'B1', status: 'injected', rank: 1, note: null },
                                { key: 'B3', status: 'below_top_k', rank: 9, note: 'Ranked below the top-K seats.' },
                            ],
                            totalCandidates: 2,
                            truncated: false,
                        }
                        : { candidates: [], totalCandidates: 0, truncated: false },
                };
            });
            const report = await runRecallLab({ dataset: breastplate, settings: settings(), adapter, collectionB: copyB.registryKey });
            expect(report.perQuery[0].B.misses).toEqual([expect.objectContaining({
                fact: ['A3'], reason: 'stored-not-found', cause: 'below_top_k', causeNote: 'Ranked below the top-K seats.', causeRank: 9,
            })]);
            expect(report.perQuery[0].B.retrievalTrace).toMatchObject({ totalCandidates: 2 });
            expect(report.profiles.B.aggregate.missReasons).toEqual({ below_top_k: 1 });
            // Profile A's own trace is empty: A3 is stored there, but the trace cannot say why it was missed.
            expect(report.perQuery[0].A.misses[0]).toMatchObject({ reason: 'stored-not-found', cause: 'not_retrieved' });
            expect(report.profiles.A.aggregate.missReasons).toEqual({ not_retrieved: 1 });
        });

        it('names the labels not found in collection A', async () => {
            const { A1, B1 } = story();
            const adapter = twoCopies({ eventsA: [A1], eventsB: [B1], injectedA: [], injectedB: [] });
            await expect(runRecallLab({ dataset: breastplate, settings: settings(), adapter, collectionB: copyB.registryKey }))
                .rejects.toMatchObject({ name: 'RecallLabError', message: 'Some labelled events are not in collection Copy 1: q1: A2, A3.' });
            expect(adapter.runQuery).not.toHaveBeenCalled();
        });

        it('resolves a label given as a vector hash', async () => {
            const { A1, B1 } = story();
            const hashOnly = { ...A1, event_id: undefined, _hash: 42 };
            const adapter = twoCopies({ eventsA: [hashOnly], eventsB: [B1], injectedA: [hashOnly], injectedB: [B1] });
            const dataset1 = { version: 1, questions: [{ id: 'q1', query: 'x', expectedEventIds: ['42'] }] };
            const report = await runRecallLab({ dataset: dataset1, settings: settings(), adapter, collectionB: copyB.registryKey });
            expect(report.profiles.B.aggregate.recallAtK).toBe(1);
        });

        it('stops when collection B is from another chat, warns under 100 %', async () => {
            const { A1, A2, A3, B1, B3 } = story();
            const stranger = ev('X', 'other', 'Someone else', ['nope']);
            const far = twoCopies({ eventsA: [A1, A2, A3], eventsB: [B1, stranger], injectedA: [], injectedB: [] });
            await expect(runRecallLab({ dataset: breastplate, settings: settings(), adapter: far, collectionB: copyB.registryKey }))
                .rejects.toMatchObject({ name: 'RecallLabError', message: 'Collection Copy 2 does not seem read from this chat: 50.0% of its events have their messages here.' });
            const many = Array.from({ length: 19 }, (_, i) => ({ ...B1, event_id: `B${i}` }));
            const near = twoCopies({ eventsA: [A1, A2, A3], eventsB: [...many, stranger], injectedA: [], injectedB: [] });
            const report = await runRecallLab({ dataset: breastplate, settings: settings(), adapter: near, collectionB: copyB.registryKey });
            expect(report.warnings).toContain("Only 95.0% of collection Copy 2's events have their messages in this chat.");
            const old = twoCopies({ eventsA: [A1, A2, A3], eventsB: [{ ...B3, source_message_hashes: undefined }], injectedA: [], injectedB: [] });
            const unchecked = await runRecallLab({ dataset: breastplate, settings: settings(), adapter: old, collectionB: copyB.registryKey });
            expect(unchecked.warnings).toContain("Collection Copy 2's events carry no message hashes; the same-chat check was skipped.");
        });

        it('B on A\'s own collection runs as today', async () => {
            const { A1, A2, A3 } = story();
            const adapter = twoCopies({ eventsA: [A1, A2, A3], eventsB: [], injectedA: [A1], injectedB: [] });
            const report = await runRecallLab({ dataset: breastplate, settings: settings(), adapter, collectionB: copyA.registryKey });
            expect(report.profiles.B).toBeNull();
            expect(report.profiles.A.matching).toEqual({ mode: 'exact' });
            expect(report.sameChat).toBeNull();
            expect(adapter.readCollectionEvents).not.toHaveBeenCalled();
            expect(adapter.runQuery.mock.calls[0][1].collection).toBeUndefined();
        });

        it('B on another collection with overrides is named for both', async () => {
            const { A1, A2, A3, B1, B3 } = story();
            const adapter = twoCopies({ eventsA: [A1, A2, A3], eventsB: [B1, B3], injectedA: [], injectedB: [] });
            const report = await runRecallLab({ dataset: breastplate, settings: settings(), adapter, collectionB: copyB.registryKey, overridesB: { eventbase_retrieval_top_k: 4 } });
            expect(report.profiles.B.name).toBe('collection Copy 2 + overrides');
            expect(adapter.runQuery.mock.calls[1][1].settings.eventbase_retrieval_top_k).toBe(4);
        });

        it('refuses a profile B collection that is not on this backend', async () => {
            const { A1 } = story();
            const adapter = twoCopies({ eventsA: [A1], eventsB: [], injectedA: [], injectedB: [] });
            await expect(runRecallLab({ dataset: breastplate, settings: settings(), adapter, collectionB: 'qdrant:vf_gone' }))
                .rejects.toMatchObject({ name: 'RecallLabError', message: expect.stringContaining('vf_gone') });
        });

        it('an abort during the listing ends the run as an abort', async () => {
            const controller = new AbortController();
            const adapter = twoCopies({ readCollectionEvents: () => new Promise(() => {}) });
            const pending = runRecallLab({ dataset: breastplate, settings: settings(), adapter, collectionB: copyB.registryKey, signal: controller.signal });
            await Promise.resolve();
            controller.abort();
            await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
        });
    });
});
