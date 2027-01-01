/**
 * ============================================================================
 * LOREBASE BENCH — RUNNER
 * ============================================================================
 * Proposes labels for scenes of the open chat (keys' candidates, Jev's and High Accuracy's dry picks, each on its
 * Accuracy preset, then the judge's verdicts), and runs a labelled dataset: profile A on the current settings and,
 * with overrides, profile B, each scene picked dry and scored. A run never replies, holds lore, tells the tester, keeps
 * or reuses a pick, or writes keys, vectors or settings.
 *
 * What it reads and calls on the open chat comes through seams (lorebase-bench-seams.js, loaded on demand), which a
 * test replaces with fakes.
 * ============================================================================
 */
import {
    LAST_USER_MESSAGE_CHARS, SCENES_DEFAULT, SCENES_MAX, aggregateBench, compareBench, entryKey, keyCandidates, mergeCandidates,
    sceneIndexes, scoreScene, throwIfBenchStopped, validateBenchDataset,
} from './lorebase-bench-core.js';
import { FAST_AND_CHEAP, NO_READY_SELECTION, accuracyPresetOf, loreBaseAccuracyOf, loreBudgetOf, pickedEntryOf } from './lorebase-reply-core.js';
import { TUNE_ACCURATE_MESSAGE, bestTunePoint, rebudgetedLore, tuneCallCount, tuneGrid } from './lorebase-bench-tune-core.js';
import { pickLimitOf } from './lorebase-pick-core.js';
import { sceneText } from './lorebase-scene-core.js';
import { entryTitle } from './lorebase-splitter.js';
import {
    canonicalJson, cloneSettings, embeddingInfoOf, extensionVersionOf, mergeSettings, redactFailureText, redactSnapshot, sha256Hex,
    snapshotWithHash, validateOverrides,
} from '../../shared/lab-report.js';

/**
 * @typedef {object} BenchSeams
 * @property {() => object[]} chat - The open chat's messages, as SillyTavern holds them
 * @property {() => string|null} chatId - The open chat's id
 * @property {(messageIndex: number) => Array<{name: string, text: string}>|null} sceneAt - The scene ending at a message
 * @property {(read: {settings: object, signal?: AbortSignal|null}) => Promise<object[]>} readBooks - The books taking part
 * @property {(scene: {settings: object, messages: object[], signal?: AbortSignal|null, books?: object[]}) =>
 *   Promise<{lore: object, books: object[], tokensSent: number, seconds: number}>} pick - LoreBase's dry pick
 * @property {(call: {connection: object, sceneText: string, candidates: Array<{title: string, text: string}>,
 *   signal?: AbortSignal|null}) => Promise<{verdicts: Map<number, {needed: boolean, why: string}>, isReadable: boolean}>} judge
 * @property {(settings: object) => {ok: boolean}} judgeConnection - LoreBase's own model, the judge's
 * @property {(settings: object) => string} modelProblem - Why the settings' Accuracy choice cannot pick, '' when it can
 */

const HIGH_ACCURACY = 'high';
const SCENE_BUDGET_WARNING = 'The scene memory budget is not applied: each pick used its full Lore budget.';
const CHAT_CHANGED = 'The open chat changed while labels were proposed. Propose them again.';
const RUN_CHAT_CHANGED = 'The open chat changed during the run. Run it again.';
const NO_JEV = 'Jev is not set up, so its pick was not a candidate source.';
const NO_LOREBASE_MODEL = 'The LoreBase model is not set up, so no judge ran: every candidate is unchecked.';
const NO_HIGH = 'The LoreBase model is not set up, so High Accuracy\'s pick was not a candidate source.';

/** An error the card shows as it is, with the problems it lists. */
class BenchError extends Error {
    constructor(message, issues = []) {
        super(message);
        this.name = 'BenchError';
        this.issues = issues;
    }
}

async function seamsOf(seams) {
    if (seams) return seams;
    const { benchSeams } = await import('./lorebase-bench-seams.js');
    return benchSeams();
}

/** The settings an Accuracy choice's pick runs on for a proposal: its own Pick limit and Lore budget. */
function presetSettings(settings, accuracy) {
    const preset = accuracyPresetOf(accuracy);
    return { ...settings, lorebase_accuracy: accuracy, lorebase_pick_limit: preset.pickLimit, lorebase_lore_budget_tokens: preset.loreBudget };
}

const messageOf = error => redactFailureText(error?.message || error).replace(/\s+/g, ' ').trim();

/** Every ready selected entry of the books, for the card's Add an entry. */
function entriesOf(books) {
    return books.flatMap(book => book.entries.map(entry => ({ book: book.bookName, uid: entry.uid, title: entryTitle(entry) })));
}

/**
 * Propose labels for scenes of the open chat: for each, the candidates keys find and the Accuracy choices that can run
 * pick, merged, and the judge's verdict on each when the LoreBase model is set up.
 * @param {{count?: number, settings: object, signal?: AbortSignal|null,
 *   onProgress?: (progress: {phase: 'start'|'done', done: number, total: number, sceneId: string, notes: string[]}) => void,
 *   seams?: BenchSeams|null}} proposal
 * @returns {Promise<{chatId: string|null, scenes: Array<{id: string, messageIndex: number,
 *   messages: Array<{name: string, text: string}>, lastUserMessage: string,
 *   candidates: Array<{book: string, uid: number, title: string, sources: string[], judged: boolean|null, why: string}>,
 *   isCapped: boolean}>, notes: string[], entries: Array<{book: string, uid: number, title: string}>}>}
 * @throws {Error} When the chat has no scene to label or no ready entry, the books cannot be read, or the open chat
 *   changes during the proposal; an AbortError once stopped
 */
export async function proposeLabels({ count = SCENES_DEFAULT, settings, signal = null, onProgress = () => {}, seams = null }) {
    const reach = await seamsOf(seams);
    const chat = reach.chat();
    const chatId = reach.chatId();
    const throwIfChatChanged = () => {
        if (reach.chatId() !== chatId) throw new BenchError(CHAT_CHANGED);
    };
    const wanted = Math.min(SCENES_MAX, Math.max(1, Math.round(Number(count) || SCENES_DEFAULT)));
    const indexes = sceneIndexes(chat, wanted);
    if (!indexes.length) throw new BenchError('The chat has no user message with two messages before it to label.');
    const books = await reach.readBooks({ settings, signal });
    throwIfBenchStopped(signal);
    if (!books.length) throw new BenchError(NO_READY_SELECTION);

    const notes = [];
    const fast = presetSettings(settings, FAST_AND_CHEAP);
    const high = presetSettings(settings, HIGH_ACCURACY);
    const canJev = !reach.modelProblem(fast);
    if (!canJev) notes.push(NO_JEV);
    const judgeConnection = reach.judgeConnection(settings);
    const hasJudge = Boolean(judgeConnection?.ok);
    const canHigh = hasJudge && !reach.modelProblem(high);
    if (!hasJudge) notes.push(NO_LOREBASE_MODEL);
    if (!canHigh) notes.push(NO_HIGH);

    const pickedOn = async (pickSettings, label, sceneId, messages) => {
        try {
            const { lore } = await reach.pick({ settings: pickSettings, messages, signal, books });
            throwIfBenchStopped(signal);
            if (!lore.failure) return lore.picks;
            notes.push(`${label}'s pick failed on scene ${sceneId}: ${messageOf(lore.failure.detail)}`);
        } catch (error) {
            throwIfBenchStopped(signal);
            notes.push(`${label}'s pick failed on scene ${sceneId}: ${messageOf(error)}`);
        }
        return [];
    };

    const scenes = [];
    for (const [position, messageIndex] of indexes.entries()) {
        throwIfBenchStopped(signal);
        throwIfChatChanged();
        const sceneId = `s${messageIndex}`;
        onProgress({ phase: 'start', done: position, total: indexes.length, sceneId, notes: [...notes] });
        const messages = reach.sceneAt(messageIndex);
        if (!messages) {
            notes.push(`Message #${messageIndex} has no text for a scene, so it was skipped.`);
            continue;
        }
        const text = sceneText(messages);
        const jev = canJev ? await pickedOn(fast, 'Jev', sceneId, messages) : [];
        const highPicks = canHigh ? await pickedOn(high, 'High Accuracy', sceneId, messages) : [];
        const { candidates, isCapped } = mergeCandidates({ keys: keyCandidates(text, books), jev, high: highPicks });
        let verdicts = new Map();
        if (hasJudge && candidates.length) {
            try {
                const answer = await reach.judge({
                    connection: judgeConnection,
                    sceneText: text,
                    candidates: candidates.map(candidate => ({
                        title: candidate.title,
                        text: String(pickedEntryOf(books, { bookName: candidate.book, uid: candidate.uid })?.content ?? '').trim(),
                    })),
                    signal,
                });
                if (answer.isReadable) verdicts = answer.verdicts;
                else notes.push(`The judge's answer for scene ${sceneId} could not be read: its candidates are unchecked.`);
            } catch (error) {
                throwIfBenchStopped(signal);
                notes.push(`The judge failed on scene ${sceneId}: ${messageOf(error)} Its candidates are unchecked.`);
            }
        }
        throwIfBenchStopped(signal);
        throwIfChatChanged();
        scenes.push({
            id: sceneId,
            messageIndex,
            messages: messages.map(message => ({ name: message.name, text: message.text })),
            lastUserMessage: String(chat[messageIndex].mes ?? '').slice(0, LAST_USER_MESSAGE_CHARS),
            candidates: candidates.map((candidate, index) => ({
                ...candidate,
                judged: verdicts.get(index + 1)?.needed ?? null,
                why: verdicts.get(index + 1)?.why ?? '',
            })),
            isCapped,
        });
        onProgress({ phase: 'done', done: position + 1, total: indexes.length, sceneId, notes: [...notes] });
    }
    return { chatId, scenes, notes, entries: entriesOf(books) };
}

const failedLore = failure => ({ picks: [], sentPicks: [], tokensSent: 0, seconds: null, failure });

/** Whether the chat's message at a scene's index is still the one labelled. */
function isLabelledMessage(chat, scene) {
    const message = chat[scene.messageIndex];
    return Boolean(message?.is_user && !message.is_system
        && String(message.mes ?? '').slice(0, LAST_USER_MESSAGE_CHARS) === scene.lastUserMessage);
}

/** The dataset as validateBenchDataset reads it, or a BenchError with its issues. */
function readDataset(dataset) {
    const parsed = validateBenchDataset(dataset);
    if (!parsed.ok) throw new BenchError('The dataset cannot be read.', parsed.errors);
    return parsed.dataset;
}

/** The bench's seams and the open chat's id, which must be the chat the dataset was labelled on. */
async function openChatOf(labelled, seams) {
    const reach = await seamsOf(seams);
    const openChatId = reach.chatId();
    if (openChatId !== labelled.chatId) {
        throw new BenchError(`This dataset was labelled on the chat "${labelled.chatId}", not on the open chat "${openChatId ?? 'none'}".`);
    }
    return { reach, openChatId };
}

/**
 * Run a labelled dataset on the open chat: each scene picked dry on profile A, and on profile B with overrides, scored.
 * @param {{dataset: unknown, settings: object, overridesB?: unknown, signal?: AbortSignal|null,
 *   onProgress?: (progress: {phase: 'start'|'done', done: number, total: number, sceneId: string, profile: string}) => void,
 *   seams?: BenchSeams|null}} run - The dataset as JSON text or an object, and profile B's overrides the same way
 * @returns {Promise<object>} The report: tool, version, generatedAt, dataset, datasetHash, chatId, environment,
 *   profiles A and B, comparison, warnings and perScene
 * @throws {Error} With `issues` when the dataset or overrides cannot be read; when the dataset was labelled on another
 *   chat, the books cannot be read, or the open chat changes during the run; an AbortError once stopped
 */
export async function runBench({ dataset, settings, overridesB = null, signal = null, onProgress = () => {}, seams = null }) {
    const labelled = readDataset(dataset);
    const checked = validateOverrides(overridesB);
    if (!checked.ok) throw new BenchError("Profile B's overrides cannot be read.", checked.errors);
    const { reach, openChatId } = await openChatOf(labelled, seams);
    const throwIfRunChatChanged = () => {
        if (reach.chatId() !== openChatId) throw new BenchError(RUN_CHAT_CHANGED);
    };

    const settingsA = cloneSettings(settings);
    const profiles = [{ key: 'A', settings: settingsA }];
    if (checked.overrides) profiles.push({ key: 'B', settings: mergeSettings(settingsA, checked.overrides) });
    const notReady = new Map();
    for (const profile of profiles) {
        profile.books = await reach.readBooks({ settings: profile.settings, signal });
        throwIfBenchStopped(signal);
        const ready = new Set(profile.books.flatMap(book => book.entries.map(entry => entryKey(book.bookName, entry.uid))));
        for (const entry of labelled.scenes.flatMap(scene => scene.needed.flat())) {
            const key = entryKey(entry.book, entry.uid);
            if (ready.has(key)) continue;
            const missing = notReady.get(key) ?? { entry, profiles: new Set() };
            missing.profiles.add(profile.key);
            notReady.set(key, missing);
        }
        profile.rows = [];
    }
    const warnings = [SCENE_BUDGET_WARNING, ...[...notReady.values()].map(({ entry, profiles: lacking }) => {
        const forWhom = lacking.size < profiles.length ? ` for profile ${[...lacking].join(' and ')}` : '';
        return `"${entry.title || `entry ${entry.uid}`}" in "${entry.book}" is no longer a ready selected entry${forWhom}.`;
    })];

    const chat = reach.chat();
    const total = labelled.scenes.length * profiles.length;
    let done = 0;
    for (const scene of labelled.scenes) {
        const isLabelled = isLabelledMessage(chat, scene);
        const messages = isLabelled ? reach.sceneAt(scene.messageIndex) : null;
        for (const profile of profiles) {
            throwIfBenchStopped(signal);
            throwIfRunChatChanged();
            onProgress({ phase: 'start', done, total, sceneId: scene.id, profile: profile.key });
            let lore;
            if (!isLabelled) lore = failedLore(`The chat changed: message #${scene.messageIndex} is no longer the labelled one.`);
            else if (!messages) lore = failedLore(`Message #${scene.messageIndex} has no text for a scene.`);
            else {
                try {
                    const result = await reach.pick({ settings: profile.settings, messages, signal, books: profile.books });
                    lore = {
                        picks: result.lore.picks, sentPicks: result.lore.sentPicks, tokensSent: result.tokensSent, seconds: result.seconds,
                        failure: result.lore.failure ? messageOf(result.lore.failure.detail) : null,
                    };
                } catch (error) {
                    throwIfBenchStopped(signal);
                    lore = failedLore(messageOf(error));
                }
            }
            throwIfBenchStopped(signal);
            throwIfRunChatChanged();
            profile.rows.push({ id: scene.id, ...scoreScene(scene, lore) });
            done += 1;
            onProgress({ phase: 'done', done, total, sceneId: scene.id, profile: profile.key });
        }
    }

    const [profileA, profileB = null] = profiles;
    const profileReport = (profile, name, overrides) => ({
        name,
        overrides,
        accuracy: loreBaseAccuracyOf(profile.settings.lorebase_accuracy),
        ...snapshotWithHash(profile.settings),
        aggregate: aggregateBench(profile.rows),
    });
    return {
        tool: 'vectfox-lorebase-bench',
        version: 1,
        generatedAt: new Date().toISOString(),
        dataset: { name: labelled.name, sceneCount: labelled.scenes.length },
        datasetHash: sha256Hex(canonicalJson(labelled)),
        chatId: labelled.chatId,
        environment: { extensionVersion: await extensionVersionOf(), embedding: embeddingInfoOf(settingsA) },
        profiles: {
            A: profileReport(profileA, 'current settings', null),
            B: profileB ? profileReport(profileB, 'overrides', redactSnapshot(checked.overrides)) : null,
        },
        comparison: profileB ? compareBench(profileA.rows, profileB.rows) : null,
        warnings,
        perScene: labelled.scenes.map((scene, index) => ({
            id: scene.id,
            messageIndex: scene.messageIndex,
            lastUserMessage: scene.lastUserMessage,
            neededCount: scene.needed.length,
            note: scene.note,
            A: profileA.rows[index],
            ...(profileB ? { B: profileB.rows[index] } : {}),
        })),
    };
}

/**
 * Tune a labelled dataset's Pick limit and Lore budget on the open chat (lorebase-bench-tune-core.js): each scene
 * picked dry once per Pick limit of the grid, at its widest Lore budget, and each Lore budget scored from those picks.
 * Changes no setting: the report names the best point, for the user to set or run as profile B.
 * @param {{dataset: unknown, settings: object, signal?: AbortSignal|null,
 *   onProgress?: (progress: {phase: 'start'|'done', done: number, total: number}) => void, seams?: BenchSeams|null}} run
 * @returns {Promise<{tool: string, version: number, generatedAt: string, dataset: object, chatId: string,
 *   accuracy: 'fast'|'high', current: {pickLimit: number, loreBudget: number}, grid: object, calls: number,
 *   points: Array<{pickLimit: number, loreBudget: number, aggregate: object}>, best: object|null}>}
 * @throws {Error} As runBench
 */
export async function tuneBench({ dataset, settings, signal = null, onProgress = () => {}, seams = null }) {
    const labelled = readDataset(dataset);
    if (loreBaseAccuracyOf(settings.lorebase_accuracy) === 'accurate') throw new BenchError(TUNE_ACCURATE_MESSAGE);
    const { reach, openChatId } = await openChatOf(labelled, seams);
    const grid = tuneGrid(settings);
    const widest = grid.loreBudgets.at(-1);
    const chat = reach.chat();
    const total = tuneCallCount(grid, labelled.scenes.length);
    const rowsByPoint = new Map();
    let books = null;
    let done = 0;
    for (const pickLimit of grid.pickLimits) {
        const pointSettings = { ...cloneSettings(settings), lorebase_pick_limit: pickLimit, lorebase_lore_budget_tokens: widest };
        books ??= await reach.readBooks({ settings: pointSettings, signal });
        for (const scene of labelled.scenes) {
            throwIfBenchStopped(signal);
            if (reach.chatId() !== openChatId) throw new BenchError(RUN_CHAT_CHANGED);
            onProgress({ phase: 'start', done, total });
            const messages = isLabelledMessage(chat, scene) ? reach.sceneAt(scene.messageIndex) : null;
            let lore;
            let pickBooks = books;
            if (!messages) lore = failedLore(`Message #${scene.messageIndex} is no longer the labelled one, or has no text for a scene.`);
            else {
                try {
                    const result = await reach.pick({ settings: pointSettings, messages, signal, books });
                    pickBooks = result.books ?? books;
                    lore = { picks: result.lore.picks, seconds: result.seconds, failure: result.lore.failure ? messageOf(result.lore.failure.detail) : null };
                } catch (error) {
                    throwIfBenchStopped(signal);
                    lore = failedLore(messageOf(error));
                }
            }
            for (const loreBudget of grid.loreBudgets) {
                const key = `${pickLimit}/${loreBudget}`;
                const rows = rowsByPoint.get(key) ?? [];
                rows.push({ id: scene.id, ...scoreScene(scene, rebudgetedLore(lore, pickBooks, loreBudget, grid.accuracy)) });
                rowsByPoint.set(key, rows);
            }
            done += 1;
            onProgress({ phase: 'done', done, total });
        }
    }
    const points = grid.pickLimits.flatMap(pickLimit => grid.loreBudgets.map(loreBudget => ({
        pickLimit, loreBudget, aggregate: aggregateBench(rowsByPoint.get(`${pickLimit}/${loreBudget}`)),
    })));
    return {
        tool: 'vectfox-lorebase-bench-tune',
        version: 1,
        generatedAt: new Date().toISOString(),
        dataset: { name: labelled.name, sceneCount: labelled.scenes.length },
        chatId: labelled.chatId,
        accuracy: grid.accuracy,
        current: { pickLimit: pickLimitOf(settings.lorebase_pick_limit), loreBudget: loreBudgetOf(settings.lorebase_lore_budget_tokens) },
        grid,
        calls: total,
        points,
        best: bestTunePoint(points),
    };
}
