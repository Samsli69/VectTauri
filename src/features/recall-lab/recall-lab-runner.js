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
    DEFAULT_MATCHING,
    RecallLabError,
    canonicalJson,
    cloneSettings,
    compareRuns,
    evaluateRun,
    expectedFactsOf,
    formatPercent,
    mergeSettings,
    resolveK,
    validateDataset,
    validateOverrides,
} from './recall-lab-core.js';
import { evaluateMatchedQuestion, fingerprintOf, matchedAggregate, sameChatShare } from './recall-lab-match-core.js';
import { loadExtensionManifest } from '../../shared/extension-manifest.js';
import { sha256 } from '../../shared/sha256.js';

/** Under this share of collection B's events read from the open chat, the comparison stops. */
export const SAME_CHAT_MIN_SHARE = 0.9;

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

/** Internal state and collection metadata that do not belong in a settings snapshot. */
const SNAPSHOT_OMIT_KEYS = Object.freeze([
    'collections',
    'vecttauri_collection_registry',
    'chat_lock_index',
    'superadmin',
    'forced_setting_values_applied',
]);

/** A setting name that looks like a credential is redacted rather than copied. */
const SECRET_KEY = /(^|[_-])(api[_-]?key|secret|token|password|authorization)(?=$|[_-])/i;

const EMBEDDING_MODEL_FIELDS = Object.freeze({
    openrouter: 'embedding_openrouter_model',
    ollama: 'embedding_ollama_model',
    vllm: 'embedding_vllm_model',
    custom: 'embedding_vllm_model',
});

const encoder = new TextEncoder();

/** Copy a settings value, replacing secret-looking entries with a marker. */
function redactSnapshot(value) {
    if (Array.isArray(value)) return value.map(redactSnapshot);
    if (value && typeof value === 'object') {
        const copy = {};
        for (const [key, item] of Object.entries(value)) {
            copy[key] = SECRET_KEY.test(key) ? '[redacted]' : redactSnapshot(item);
        }
        return copy;
    }
    return value;
}

/**
 * The settings a profile actually ran with, ready to put in the report. Collection metadata
 * and internal state are left out, and credential-looking values are replaced by
 * `[redacted]`; every other effective setting is kept, including the ones that decide
 * retrieval, ranking, dedup and budgets.
 *
 * @param {object} settings
 * @returns {object}
 */
function settingsSnapshot(settings) {
    const copy = cloneSettings(settings);
    for (const key of SNAPSHOT_OMIT_KEYS) delete copy[key];
    return redactSnapshot(copy);
}

/** The SHA-256 hex digest of some text, with the same bytes in a secure context and on plain http. */
function sha256Hex(text) {
    return Array.from(sha256(encoder.encode(text)), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** The effective settings, their snapshot and the hash that identifies that snapshot. */
function snapshotWithHash(settings) {
    const snapshot = settingsSnapshot(settings);
    return { settings: snapshot, settingsHash: sha256Hex(canonicalJson(snapshot)) };
}

/** The embedding provider, model and profile the run used, as far as settings can say. */
function embeddingInfoOf(settings) {
    const provider = typeof settings.embedding_provider === 'string' ? settings.embedding_provider : null;
    const modelField = provider ? EMBEDDING_MODEL_FIELDS[provider] : null;
    return {
        provider,
        model: modelField && typeof settings[modelField] === 'string' && settings[modelField] ? settings[modelField] : null,
        connectionProfileId: typeof settings.embedding_connection_profile_id === 'string' && settings.embedding_connection_profile_id
            ? settings.embedding_connection_profile_id
            : null,
    };
}

/** The manifest version, or null when the manifest cannot be read (for example in a unit test). */
async function extensionVersionOf() {
    try {
        const manifest = await loadExtensionManifest();
        return typeof manifest?.version === 'string' ? manifest.version : null;
    } catch {
        return null;
    }
}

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
    const resolvedEventIds = Array.isArray(value.resolvedEventIds)
        ? value.resolvedEventIds.map(id => String(id).trim()).filter(Boolean)
        : [];
    const bytes = Number.isFinite(value.injectedBytes) && value.injectedBytes > 0 ? Math.round(value.injectedBytes) : 0;
    return {
        injectedEventIds,
        resolvedEventIds,
        injectedEvents: Array.isArray(value.injectedEvents) ? value.injectedEvents.filter(event => event && typeof event === 'object') : [],
        injectedBytes: bytes,
        injectionText: typeof value.injectionText === 'string' ? value.injectionText : '',
        failureMessage: typeof value.failureMessage === 'string' ? value.failureMessage : '',
    };
}

/** Every labelled event's fingerprint, read on collection A; stops naming each label A does not hold. */
function labelsOnCollection(questions, eventsA, nameA) {
    const labels = new Map();
    for (const event of eventsA) {
        const fingerprint = fingerprintOf(event);
        if (fingerprint.eventId && !labels.has(fingerprint.eventId)) labels.set(fingerprint.eventId, fingerprint);
    }
    const missing = questions
        .map(question => [question.id, [...expectedFactsOf(question).flat(), ...(question.forbiddenEventIds ?? []), ...(question.staleEventIds ?? [])]
            .filter(id => !labels.has(String(id)))])
        .filter(([, ids]) => ids.length);
    if (missing.length) {
        throw new RecallLabError(`Some labelled events are not in collection ${nameA}: ${missing.map(([id, ids]) => `${id}: ${ids.join(', ')}`).join('; ')}.`);
    }
    return labels;
}

/** Stops when collection B was not read from the open chat; warns when some of its events were not. */
function checkSameChat(eventsB, chatHashes, nameB, warnings) {
    const result = sameChatShare(eventsB, chatHashes);
    if (result.share === null) warnings.add(`Collection ${nameB}'s events carry no message hashes; the same-chat check was skipped.`);
    else if (result.share < SAME_CHAT_MIN_SHARE) {
        throw new RecallLabError(`Collection ${nameB} does not seem read from this chat: ${formatPercent(result.share)} of its events have their messages here.`);
    } else if (result.share < 1) warnings.add(`Only ${formatPercent(result.share)} of collection ${nameB}'s events have their messages in this chat.`);
    return result;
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
 * @param {string|null} [params.collectionB] - Registry key of the EventBase collection profile B reads; another
 *   collection than A's scores both profiles by fingerprint (recall-lab-match-core.js), each reading its collection alone
 * @param {object|null} [params.adapter] - Injectable adapter; defaults to the real EventBase adapter
 * @param {number|null} [params.k] - Evaluation K; defaults to the dataset's k, then 10
 * @param {number|null} [params.contextSize] - Context window for the dry-run budget; defaults to the host's
 * @param {(progress: {phase: string, done?: number, total?: number, questionId?: string, profile?: string, collectionName?: string}) => void} [params.onProgress]
 *   phase 'listing' (with collectionName) while comparing two collections, before the questions; then 'start' and 'done'
 * @param {AbortSignal|null} [params.signal]
 * @returns {Promise<object>} The report
 */
export async function runRecallLab({
    dataset,
    settings,
    overridesB = null,
    collectionB = null,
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

    // Another collection for B: both profiles read their own collection alone and are scored by fingerprint.
    const collectionA = preflight?.collection ?? null;
    const isTwoCollections = Boolean(collectionB) && collectionB !== collectionA?.registryKey;
    const matching = parsed.dataset.matching ?? DEFAULT_MATCHING;
    let compared = null;
    if (isTwoCollections) {
        const targetB = typeof runAdapter.collectionFor === 'function' ? runAdapter.collectionFor(collectionB, baseSettings) : null;
        if (!targetB) throw new RecallLabError(`Collection ${collectionB} is not an EventBase collection on this backend.`);
        if (!collectionA) throw new RecallLabError('Recall Lab cannot tell which collection this chat uses.');
        const nameA = collectionA.name || collectionA.collectionId;
        const nameB = targetB.name || targetB.collectionId;
        onProgress?.({ phase: 'listing', collectionName: nameA });
        const eventsA = await raceWithAbort(runAdapter.readCollectionEvents(collectionA, baseSettings, { signal }), signal);
        onProgress?.({ phase: 'listing', collectionName: nameB });
        const eventsB = await raceWithAbort(runAdapter.readCollectionEvents(targetB, baseSettings, { signal }), signal);
        const labels = labelsOnCollection(parsed.dataset.questions, eventsA, nameA);
        const sameChat = checkSameChat(eventsB, runAdapter.readChatMessageHashes(), nameB, warnings);
        compared = { targetB, nameA, nameB, eventsA, eventsB, labels, sameChat };
    }
    const profileBSettings = bSettings ?? (compared ? baseSettings : null);
    const snapshotA = snapshotWithHash(baseSettings);
    const snapshotB = profileBSettings ? snapshotWithHash(profileBSettings) : null;
    const extensionVersion = await extensionVersionOf();
    const datasetHash = sha256Hex(canonicalJson(parsed.dataset));
    const environment = {
        extensionVersion,
        backend: preflight?.collection?.backend ?? baseSettings.vector_backend ?? null,
        embedding: embeddingInfoOf(baseSettings),
    };
    const profiles = [
        { key: 'A', settings: baseSettings, collection: compared ? collectionA : undefined },
        ...(profileBSettings ? [{ key: 'B', settings: profileBSettings, collection: compared ? compared.targetB : undefined }] : []),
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
                    ...(profile.collection ? { collection: profile.collection } : {}),
                }), signal));
            } catch (error) {
                if (signal?.aborted || error?.name === 'AbortError') throw abortError();
                output = { injectedEventIds: [], injectedEvents: [], injectedBytes: 0, injectionText: '', failureMessage: '', error: String(error?.message || error) };
            }
            if (profile.key === 'A') runsA.set(question.id, output);
            else runsB.set(question.id, output);
            completed++;
            onProgress?.({ phase: 'done', done: completed, total, questionId: question.id, profile: profile.key });
        }
    }

    // By fingerprint, each profile's misses are read from its own collection.
    const matchedScore = collectionEvents => (question, run, k) => evaluateMatchedQuestion(question, run.injectedEvents ?? [], {
        k, labels: compared.labels, collectionEvents, matching, resolvedEventIds: run.resolvedEventIds ?? [],
    });
    // The exact-ID figures mean something on A only: B's event IDs are never the labels, read on A.
    const EXACT_ONLY = { exactRecallAtK: null, foundByOtherEvent: null };
    const scoredRun = (runs, collectionEvents, { isLabelCollection }) => {
        if (!compared) return evaluateRun(parsed.dataset, runs, { k: effectiveK });
        const run = evaluateRun(parsed.dataset, runs, { k: effectiveK, scoreQuestion: matchedScore(collectionEvents) });
        const aggregate = { ...run.aggregate, ...matchedAggregate(run.perQuery), ...(isLabelCollection ? {} : EXACT_ONLY) };
        const perQuery = isLabelCollection ? run.perQuery : run.perQuery.map(row => ({ ...row, ...EXACT_ONLY }));
        return { ...run, perQuery, aggregate };
    };
    const runA = scoredRun(runsA, compared?.eventsA, { isLabelCollection: true });
    const runB = profileBSettings ? scoredRun(runsB, compared?.eventsB, { isLabelCollection: false }) : null;
    const matchingOf = () => (compared ? { mode: 'fingerprint', ...matching } : { mode: 'exact' });
    const collectionOf = (collection, events) => ({
        collectionId: collection?.collectionId ?? preflight?.collectionId ?? null,
        collectionName: collection?.name ?? preflight?.collectionName ?? null,
        eventCount: events ? events.length : null,
        matching: matchingOf(),
    });
    const nameOfB = () => {
        if (!compared) return 'overrides';
        return `collection ${compared.nameB}${checkedB.overrides ? ' + overrides' : ''}`;
    };
    const comparison = runB ? compareRuns(runA, runB) : null;
    const bById = new Map((runB?.perQuery ?? []).map(row => [row.id, row]));
    const perQuery = runA.perQuery.map(row => ({
        id: row.id,
        query: row.query,
        type: row.type,
        note: row.note,
        expectedEventIds: row.expectedEventIds,
        expectedFacts: row.expectedFacts,
        forbiddenEventIds: row.forbiddenEventIds,
        staleEventIds: row.staleEventIds,
        A: row,
        ...(runB ? { B: bById.get(row.id) ?? null } : {}),
    }));

    return {
        tool: 'vectfox-recall-lab',
        version: 2,
        generatedAt: new Date().toISOString(),
        dataset: {
            version: parsed.dataset.version,
            name: parsed.dataset.name ?? null,
            description: parsed.dataset.description ?? null,
            questionCount: questions.length,
            k: effectiveK,
        },
        datasetHash,
        k: effectiveK,
        chatId: preflight?.chatId ?? null,
        collectionId: preflight?.collectionId ?? null,
        collectionName: preflight?.collectionName ?? null,
        environment,
        profiles: {
            A: { name: 'current settings', overrides: null, ...snapshotA, aggregate: runA.aggregate, ...collectionOf(collectionA, compared?.eventsA) },
            B: runB ? {
                name: nameOfB(),
                overrides: checkedB.overrides,
                ...snapshotB,
                aggregate: runB.aggregate,
                ...collectionOf(compared ? compared.targetB : collectionA, compared?.eventsB),
            } : null,
        },
        sameChat: compared ? compared.sameChat : null,
        comparison,
        scope: { ...SCOPE, ...(preflight?.scope ?? {}) },
        warnings: [...warnings],
        forcedOffSettings: [...FORCED_OFF_SETTINGS],
        perQuery,
    };
}
