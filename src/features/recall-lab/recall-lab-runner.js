/**
 * ============================================================================
 * RECALL LAB — RUNNER
 * ============================================================================
 * Runs a validated dataset against the open chat's EventBase retrieval, once with
 * profile A (the current settings) and, when overrides are given, once with profile
 * B (the current settings deep-merged with the overrides). Produces per-question
 * and aggregate metrics plus an A/B comparison.
 *
 * The retrieval itself is reached through an adapter with two injected seams:
 *  - preflight(settings): checks the chat/collection and returns run metadata
 *  - runQuery(question, { settings }): runs one question through the real pipeline
 *    and answers { injectedEventIds, injectedBytes, injectionText?, failureMessage? }
 * The default adapter is `recall-lab-eventbase.js` (loaded on demand), which calls
 * the real EventBase reply preview. A test passes its own adapter.
 *
 * Guarantees: no EventBase/Qdrant writes, no extraction LLM call (only query
 * embeddings the configured provider may bill), Agent Mode and Story Arc are always
 * off in both profiles, and neither the caller's settings nor the dataset is mutated.
 * ============================================================================
 */

import {
    RecallLabError,
    cloneSettings,
    compareRuns,
    evaluateRun,
    mergeSettings,
    resolveK,
    validateDataset,
    validateOverrides,
} from './recall-lab-core.js';

/** Settings Recall Lab forces off in every profile: it measures EventBase retrieval alone. */
export const FORCED_OFF_SETTINGS = Object.freeze(['agentic_retrieval_enabled', 'story_arc_mode_enabled']);

const SCOPE = Object.freeze({
    eventBaseOnly: true,
    agentMode: false,
    storyArc: false,
    extractionCalls: false,
    embeddingsPossible: true,
    sharedBudgetFinalizeApplied: false,
});

function abortError() {
    const error = new Error('Recall Lab was cancelled.');
    error.name = 'AbortError';
    return error;
}

/** Wait for an adapter call, or reject as soon as the run's signal aborts. */
function raceWithAbort(promise, signal) {
    if (!signal) return promise;
    if (signal.aborted) return Promise.reject(abortError());
    return new Promise((resolve, reject) => {
        const onAbort = () => reject(abortError());
        signal.addEventListener('abort', onAbort, { once: true });
        Promise.resolve(promise).then(
            value => { signal.removeEventListener('abort', onAbort); resolve(value); },
            error => { signal.removeEventListener('abort', onAbort); reject(error); },
        );
    });
}

function normalizeRunOutput(raw) {
    const value = raw && typeof raw === 'object' ? raw : {};
    const injectedEventIds = Array.isArray(value.injectedEventIds)
        ? value.injectedEventIds.map(id => String(id).trim()).filter(Boolean)
        : [];
    const bytes = Number.isFinite(value.injectedBytes) && value.injectedBytes > 0 ? Math.round(value.injectedBytes) : 0;
    return {
        injectedEventIds,
        injectedBytes: bytes,
        injectionText: typeof value.injectionText === 'string' ? value.injectionText : '',
        failureMessage: typeof value.failureMessage === 'string' ? value.failureMessage : '',
    };
}

function forceModesOff(settings, warnings, overridesWanted) {
    const effective = cloneSettings(settings);
    for (const key of FORCED_OFF_SETTINGS) {
        if (effective[key] === true) warnings.add('Agent Mode and Story Arc are off in Recall Lab; their settings are ignored.');
        if (overridesWanted?.[key] === true) warnings.add('An override tried to enable Agent Mode or Story Arc; it was ignored.');
        effective[key] = false;
    }
    return effective;
}

/**
 * Run a labelled dataset through EventBase retrieval, optionally comparing two
 * settings profiles.
 *
 * @param {object} params
 * @param {object|string} params.dataset - Dataset object or its JSON text
 * @param {object} params.settings - Current VectFox settings (extension_settings.vecttauri); not mutated
 * @param {object|string|null} [params.overridesB] - Settings overrides for profile B (object or JSON text)
 * @param {object|null} [params.adapter] - Injectable adapter; defaults to the real EventBase adapter
 * @param {number|null} [params.k] - Evaluation K; defaults to the dataset's k, then 10
 * @param {number|null} [params.contextSize] - Context window for the dry-run budget; defaults to the host's
 * @param {(progress: {phase: string, done: number, total: number, questionId: string, profile: string}) => void} [params.onProgress]
 * @param {AbortSignal|null} [params.signal]
 * @returns {Promise<object>} The report
 */
export async function runRecallLab({
    dataset,
    settings,
    overridesB = null,
    adapter = null,
    k = null,
    contextSize = null,
    onProgress = null,
    signal = null,
} = {}) {
    const parsed = validateDataset(dataset);
    if (!parsed.ok) throw new RecallLabError('The dataset is not valid.', { issues: parsed.errors });
    const checkedB = validateOverrides(overridesB);
    if (!checkedB.ok) throw new RecallLabError('The profile B overrides are not valid.', { issues: checkedB.errors });
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
        throw new RecallLabError('Current settings are not available.');
    }
    const effectiveK = resolveK(k, parsed.dataset.k);
    const warnings = new Set(['Query embeddings may be sent to the configured provider for each question.']);
    const baseSettings = forceModesOff(settings, warnings, checkedB.overrides);
    const bSettings = checkedB.overrides ? forceModesOff(mergeSettings(baseSettings, checkedB.overrides), warnings, checkedB.overrides) : null;

    let runAdapter = adapter;
    if (!runAdapter) {
        const { createEventBaseAdapter } = await import('./recall-lab-eventbase.js');
        runAdapter = createEventBaseAdapter();
    }
    if (typeof runAdapter.runQuery !== 'function') throw new RecallLabError('The Recall Lab adapter cannot run queries.');

    const preflight = typeof runAdapter.preflight === 'function'
        ? await runAdapter.preflight(baseSettings, { contextSize, signal })
        : null;
    if (preflight && preflight.ok === false) throw new RecallLabError(preflight.error || 'Recall Lab cannot run on this chat.');
    if (Array.isArray(preflight?.warnings)) for (const warning of preflight.warnings) warnings.add(warning);

    const profiles = [
        { key: 'A', settings: baseSettings },
        ...(bSettings ? [{ key: 'B', settings: bSettings }] : []),
    ];
    const runsA = new Map();
    const runsB = new Map();
    const questions = parsed.dataset.questions;
    const total = questions.length * profiles.length;
    let completed = 0;

    for (const question of questions) {
        for (const profile of profiles) {
            if (signal?.aborted) throw abortError();
            onProgress?.({ phase: 'start', done: completed, total, questionId: question.id, profile: profile.key });
            let output;
            try {
                output = normalizeRunOutput(await raceWithAbort(runAdapter.runQuery(question, {
                    settings: profile.settings,
                    profile: profile.key,
                    k: effectiveK,
                    contextSize,
                    signal,
                }), signal));
            } catch (error) {
                if (signal?.aborted || error?.name === 'AbortError') throw abortError();
                output = { injectedEventIds: [], injectedBytes: 0, injectionText: '', failureMessage: '', error: String(error?.message || error) };
            }
            if (profile.key === 'A') runsA.set(question.id, output);
            else runsB.set(question.id, output);
            completed++;
            onProgress?.({ phase: 'done', done: completed, total, questionId: question.id, profile: profile.key });
        }
    }

    const runA = evaluateRun(parsed.dataset, runsA, { k: effectiveK });
    const runB = bSettings ? evaluateRun(parsed.dataset, runsB, { k: effectiveK }) : null;
    const comparison = runB ? compareRuns(runA, runB) : null;
    const bById = new Map((runB?.perQuery ?? []).map(row => [row.id, row]));
    const perQuery = runA.perQuery.map(row => ({
        id: row.id,
        query: row.query,
        type: row.type,
        note: row.note,
        expectedEventIds: row.expectedEventIds,
        forbiddenEventIds: row.forbiddenEventIds,
        staleEventIds: row.staleEventIds,
        A: row,
        ...(runB ? { B: bById.get(row.id) ?? null } : {}),
    }));

    return {
        tool: 'vectfox-recall-lab',
        version: 1,
        generatedAt: new Date().toISOString(),
        dataset: {
            version: parsed.dataset.version,
            name: parsed.dataset.name ?? null,
            description: parsed.dataset.description ?? null,
            questionCount: questions.length,
            k: effectiveK,
        },
        k: effectiveK,
        chatId: preflight?.chatId ?? null,
        collectionId: preflight?.collectionId ?? null,
        collectionName: preflight?.collectionName ?? null,
        profiles: {
            A: { name: 'current settings', overrides: null, aggregate: runA.aggregate },
            B: runB ? { name: 'overrides', overrides: checkedB.overrides, aggregate: runB.aggregate } : null,
        },
        comparison,
        scope: { ...SCOPE, ...(preflight?.scope ?? {}) },
        warnings: [...warnings],
        forcedOffSettings: [...FORCED_OFF_SETTINGS],
        perQuery,
    };
}
