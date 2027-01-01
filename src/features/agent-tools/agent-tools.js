/**
 * VectTauri's read-only memory tools for TauriTavern's native Agent: registers `search_memory` and `where_were_we`
 * with `window.__TAURITAVERN__.api.agent.tools.register` when the host offers it (TauriTavern 2.4.0 and later).
 *
 * Both tools read only the open chat. A run's `context.target` is checked against the open chat before anything is
 * read, and the open chat is checked again after the read, so a chat switch in between never returns another chat's
 * memory. A run's `context.signal` is respected too: an already aborted run is refused at once, and a run aborted while
 * a read runs stops waiting for it and cancels the preview or listing it started. Registration happens once per page,
 * after TauriTavern is ready; a host without the Agent tools API is left alone with a verbose console line, and every
 * failure is logged, never thrown.
 *
 * `search_memory` runs `previewEventBaseRetrieval`, the same dry-run reply search `searchEventBaseAsReply` wraps, so it
 * searches both backends and keeps the raw event type, importance and score that the feed shape would drop; it still
 * injects nothing. `where_were_we` reads the chat's stored events, threads and Story State locally, as "Where were we?"
 * does, with no model or embedding call.
 */
import { log } from '../../sillytavern/log.js';
import { extension_settings } from '../../sillytavern/settings.js';
import { chatMessages, storyMessages } from '../../shared/chat-messages.js';
import { getChatUUID } from '../../shared/collection-ids.js';
import {
    AGENT_TOOL_IDS,
    AGENT_TOOL_NAMES,
    AGENT_TOOL_REASONS,
    agentToolDefinitions,
    buildWhereWereWeResult,
    chatTargetRefusal,
    compactSearchEvents,
    parseSearchMemoryArgs,
    parseWhereWereWeArgs,
    toolRefusal,
} from './agent-tools-core.js';

/**
 * EventBase and VectTauri are loaded when a tool actually runs, not when VectTauri starts: the tools can be registered
 * without pulling those feature graphs into start-up, and a host without the Agent tools API pays nothing for them.
 * Each loader imports only the names its read uses.
 */
async function loadSearchReads() {
    const { previewEventBaseRetrieval } = await import('../eventbase/index.js');
    return { previewEventBaseRetrieval };
}

async function loadRecapReads() {
    const {
        NOT_IN_USE_REASON, branchCheck, collectionInUse, currentMemory, listWholeStoryEvents, inTimelineOrder, ThreadIndex,
    } = await import('../eventbase/index.js');
    return { NOT_IN_USE_REASON, branchCheck, collectionInUse, currentMemory, listWholeStoryEvents, inTimelineOrder, ThreadIndex };
}

async function loadStoryStateText() {
    const { currentStoryStateText } = await import('../vecttauri/index.js');
    return currentStoryStateText;
}

/** The page, when there is one: the browser's `window`, else the global, so tests can run headless. */
function hostWindow() {
    return globalThis.window ?? globalThis;
}

/** TauriTavern's host ABI object, or null outside TauriTavern. */
function tauriTavernHost() {
    return hostWindow().__TAURITAVERN__ ?? globalThis.__TAURITAVERN__ ?? null;
}

/**
 * Whether VectFox is ready to answer; 'absent' outside VectFox or in a test that runs the tool handlers alone.
 * @returns {'ready'|'not-ready'|'absent'}
 */
function vectFoxReadiness() {
    const vectFox = globalThis.VectFox;
    if (!vectFox || typeof vectFox.isReady !== 'function') return 'absent';
    try {
        return vectFox.isReady() === true ? 'ready' : 'not-ready';
    } catch (error) {
        log.warn('VectFox agent tools: VectFox.isReady() failed:', error);
        return 'not-ready';
    }
}

/** @returns {{ok: false, reason: string, message: string}} */
function notReadyRefusal() {
    return toolRefusal(AGENT_TOOL_REASONS.notReady, 'VectTauri is still starting up. Try again in a moment.');
}

/** @returns {{ok: false, reason: string, message: string}} */
function cancelledRefusal() {
    return toolRefusal(AGENT_TOOL_REASONS.cancelled, 'The run was cancelled, so no memory was returned.');
}

/**
 * The open chat's ID now, from VectFox's chat group when it answers and the chat metadata otherwise.
 * @returns {string|null}
 */
function currentChatIdNow() {
    try {
        const answer = globalThis.VectFox?.chat?.getChatId?.();
        if (answer?.ok && typeof answer.chatId === 'string' && answer.chatId) return answer.chatId;
    } catch (error) {
        log.warn('VectFox agent tools: VectFox.chat.getChatId() failed:', error);
    }
    try {
        return getChatUUID();
    } catch (error) {
        log.warn('VectFox agent tools: the open chat ID could not be read:', error);
        return null;
    }
}

/**
 * The open chat as the target check needs it: its VectFox ID, its TauriTavern chat reference, and no stable ID yet
 * (that one is an IPC call, asked for only when the cheaper checks cannot match).
 * @returns {Promise<{chatId: string|null, chatUuid: string|null, stableChatId: string|null, chatRef: object|null}>}
 */
async function currentChatTargetOf() {
    let chatUuid = null;
    try {
        chatUuid = getChatUUID();
    } catch (error) {
        log.warn('VectFox agent tools: the open chat UUID could not be read:', error);
    }
    const chatId = currentChatIdNow() ?? chatUuid;
    let chatRef = null;
    const current = tauriTavernHost()?.api?.chat?.current;
    if (current && typeof current.ref === 'function') {
        try {
            chatRef = (await current.ref()) ?? null;
        } catch (error) {
            log.verbose('VectFox agent tools: TauriTavern current chat ref unavailable:', error);
        }
    }
    return { chatId, chatUuid: chatUuid ?? chatId, stableChatId: null, chatRef };
}

/**
 * The open chat's TauriTavern stable ID, asked of the host only when a target did not match by ID or reference.
 * @returns {Promise<string|null>}
 */
async function currentStableChatId() {
    const current = tauriTavernHost()?.api?.chat?.current;
    if (!current || typeof current.handle !== 'function') return null;
    try {
        const handle = await current.handle();
        if (!handle || typeof handle.stableId !== 'function') return null;
        const stableId = await handle.stableId();
        return typeof stableId === 'string' && stableId ? stableId : null;
    } catch (error) {
        log.verbose('VectFox agent tools: TauriTavern current stable chat ID unavailable:', error);
        return null;
    }
}

/**
 * The run's target check, with the open chat resolved. A session or a missing target is refused without asking the
 * host anything; a chat target is matched by VectFox ID, chat reference, or -- only if those did not match -- the
 * host's stable chat ID (a group chat's stable ID is its file name, while VectFox keys it by integrity UUID).
 * @param {{target?: object}|null|undefined} context
 * @returns {Promise<{current: object|null, refusal: object|null}>}
 */
async function resolveTarget(context) {
    const target = context?.target;
    if (target?.kind !== 'chat') {
        return { current: null, refusal: chatTargetRefusal(target, {}) };
    }
    const current = await currentChatTargetOf();
    let refusal = chatTargetRefusal(target, current);
    if (!refusal) return { current, refusal: null };
    const stableChatId = await currentStableChatId();
    if (stableChatId) {
        const withStable = { ...current, stableChatId };
        refusal = chatTargetRefusal(target, withStable);
        if (!refusal) return { current: withStable, refusal: null };
    }
    return { current, refusal };
}

/**
 * VectTauri's settings store, or null before start-up has kept one.
 * @returns {object|null}
 */
function currentSettings() {
    const settings = extension_settings?.vecttauri;
    return settings && typeof settings === 'object' ? settings : null;
}

/**
 * An explicit refusal for a chat whose collection in use is missing or on another backend.
 * @param {string|null|undefined} reason - One of EventBase's NOT_IN_USE_REASON values
 * @param {object} reasons - EventBase's NOT_IN_USE_REASON
 * @returns {{ok: false, reason: string, message: string}}
 */
function noCollectionRefusal(reason, reasons) {
    if (reason === reasons?.NO_CHAT) {
        return toolRefusal(AGENT_TOOL_REASONS.noChat, 'No chat is open.');
    }
    if (reason === reasons?.OTHER_BACKEND) {
        return toolRefusal(
            AGENT_TOOL_REASONS.backendUnsupported,
            'The collection locked to this chat belongs to another vector backend. Switch back to that backend on the Core page, or lock an event collection on the current backend.',
        );
    }
    if (reason === reasons?.NONE_IN_USE) {
        return toolRefusal(
            AGENT_TOOL_REASONS.noCollection,
            'This chat has EventBase collections, but none is in use. Choose one in Collection in use here on the AutoSync page, then try again.',
        );
    }
    if (reason === reasons?.SEVERAL_IN_USE) {
        return toolRefusal(
            AGENT_TOOL_REASONS.noCollection,
            'Several EventBase collections are locked to this chat. Keep one in use on the AutoSync page, then try again.',
        );
    }
    if (reason === reasons?.NO_COLLECTION) {
        return toolRefusal(
            AGENT_TOOL_REASONS.noCollection,
            'This chat has no VectTauri EventBase memory yet. Run EventBase or Auto-sync on this chat first.',
        );
    }
    return toolRefusal(AGENT_TOOL_REASONS.noCollection, 'This chat has no EventBase collection in use.');
}

/**
 * Refuses when the open chat changed while a read was in flight, so a result never crosses chats.
 * @param {string} chatId - The open chat's ID when the read started
 * @param {string} action - 'searched' or 'read', for the message
 * @returns {{ok: false, reason: string, message: string}|null}
 */
function chatChangedRefusal(chatId, action) {
    const after = currentChatIdNow();
    if (after && after === chatId) return null;
    return toolRefusal(
        AGENT_TOOL_REASONS.chatMismatch,
        `The open chat changed while its memory was being ${action}, so nothing was returned. Ask again in the chat you meant.`,
    );
}

/** Marks a read that stopped because the run's signal aborted. */
const CANCELLED = Symbol('cancelled');

/**
 * Waits for a read while the run's signal is live: the read's value, or CANCELLED as soon as the signal aborts so the
 * tool answers at once. A read that settles after the abort is ignored; one that rejects while the signal is live
 * rejects as before.
 * @template T
 * @param {Promise<T>} pending
 * @param {AbortSignal|null} signal
 * @returns {Promise<T|typeof CANCELLED>}
 */
async function withinSignal(pending, signal) {
    if (!signal) return pending;
    if (signal.aborted) {
        pending.catch(() => {});
        return CANCELLED;
    }
    let onAbort;
    const aborted = new Promise((resolve) => {
        onAbort = () => resolve(CANCELLED);
        signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
        return await Promise.race([pending, aborted]);
    } finally {
        signal.removeEventListener('abort', onAbort);
    }
}

/**
 * The checks both tools make before any memory read: the arguments, the run's target kind, VectFox readiness, the target
 * match against the open chat, the settings store and the open chat's ID. None of these reads memory.
 * @param {unknown} args
 * @param {{target?: object}|null|undefined} context - TauriTavern's execution context
 * @param {(args: unknown) => {ok: boolean}} parse - parseSearchMemoryArgs or parseWhereWereWeArgs
 * @returns {Promise<{refusal: object}|{parsed: object, target: object, settings: object, chatId: string}>}
 */
async function prepareRead(args, context, parse) {
    if (context?.signal?.aborted) return { refusal: cancelledRefusal() };
    const parsed = parse(args);
    if (!parsed.ok) return { refusal: parsed };
    if (context?.target?.kind !== 'chat') return { refusal: chatTargetRefusal(context?.target, {}) };
    if (vectFoxReadiness() === 'not-ready') return { refusal: notReadyRefusal() };
    const target = await resolveTarget(context);
    if (context?.signal?.aborted) return { refusal: cancelledRefusal() };
    if (target.refusal) return { refusal: target.refusal };
    const settings = currentSettings();
    if (!settings) return { refusal: notReadyRefusal() };
    const chatId = target.current?.chatUuid ?? target.current?.chatId ?? null;
    if (!chatId) {
        return {
            refusal: toolRefusal(
                AGENT_TOOL_REASONS.chatMismatch,
                'No chat is open, so VectTauri memory tools cannot read the open chat. Open the chat first.',
            ),
        };
    }
    return { parsed, target, settings, chatId };
}

/**
 * `search_memory`: runs the reply's own EventBase search for the query, injects nothing, and returns a bounded compact
 * list of the events it found. Refuses another chat, a session, an invalid query, or a chat with no collection in use.
 * @param {unknown} args
 * @param {{target?: object}|null|undefined} context - TauriTavern's execution context
 * @returns {Promise<object>}
 */
async function executeSearchMemory(args, context) {
    const signal = context?.signal ?? null;
    const prepared = await prepareRead(args, context, parseSearchMemoryArgs);
    if (prepared.refusal) return prepared.refusal;
    const { parsed, settings, chatId } = prepared;

    let previewEventBaseRetrieval;
    try {
        ({ previewEventBaseRetrieval } = await loadSearchReads());
    } catch (error) {
        if (signal?.aborted) return cancelledRefusal();
        log.warn('VectFox agent tools: EventBase could not be loaded for the memory search:', error);
        return toolRefusal(AGENT_TOOL_REASONS.readFailed, 'The memory search could not start. The console says why; try again in a moment.');
    }
    if (signal?.aborted) return cancelledRefusal();
    if (typeof previewEventBaseRetrieval !== 'function') {
        return toolRefusal(AGENT_TOOL_REASONS.readFailed, 'The memory search is unavailable in this VectTauri build.');
    }
    // Loading EventBase is the first await since the target check; make sure the chat did not change there either.
    const changedBeforeSearch = chatChangedRefusal(chatId, 'searched');
    if (changedBeforeSearch) return changedBeforeSearch;

    let preview;
    try {
        preview = await withinSignal(previewEventBaseRetrieval({
            chat: chatMessages(),
            searchText: parsed.query,
            settings,
            testMessage: parsed.query,
            isQuiet: true,
            ...(signal ? { signal } : {}),
        }), signal);
    } catch (error) {
        if (signal?.aborted) return cancelledRefusal();
        log.warn('VectFox agent tools: the memory search did not get through:', error);
        return toolRefusal(
            AGENT_TOOL_REASONS.readFailed,
            'The memory search did not get through. The console says why; try again in a moment.',
        );
    }
    if (preview === CANCELLED || signal?.aborted) return cancelledRefusal();
    const changed = chatChangedRefusal(chatId, 'searched');
    if (changed) return changed;
    if (!preview || typeof preview !== 'object') {
        return toolRefusal(AGENT_TOOL_REASONS.readFailed, 'The memory search returned no answer. The console says why; try again in a moment.');
    }
    if (preview.failureMessage) {
        log.warn(`VectFox agent tools: the memory search failed: ${preview.failureMessage}`);
        return toolRefusal(
            AGENT_TOOL_REASONS.readFailed,
            'The memory search failed or ran past its time limit. The console says why; try again in a moment.',
        );
    }
    const searched = Number.isFinite(preview.searchedCollectionCount)
        ? preview.searchedCollectionCount
        : (Number(preview.lockedCollectionsCount) || 0) + (Number(preview.archiveCollectionsCount) || 0);
    const { events, matched } = compactSearchEvents(preview.events, parsed.limit);
    if (searched === 0 && matched === 0) {
        return toolRefusal(
            AGENT_TOOL_REASONS.noCollection,
            'This chat has no VectTauri EventBase collection in use to search. Run EventBase or lock a collection on the AutoSync page first.',
        );
    }
    return {
        ok: true,
        chatId,
        events,
        count: events.length,
        matched,
        truncated: matched > events.length,
    };
}

/**
 * `where_were_we`: reads the open chat's stored events, open threads and Story State locally, without a model or
 * embedding call, and returns the bounded recap. Refuses another chat, a session, invalid bounds, no collection in use,
 * another backend's collection, and a listing that could not be read in full.
 * @param {unknown} args
 * @param {{target?: object}|null|undefined} context - TauriTavern's execution context
 * @returns {Promise<object>}
 */
async function executeWhereWereWe(args, context) {
    const signal = context?.signal ?? null;
    const prepared = await prepareRead(args, context, parseWhereWereWeArgs);
    if (prepared.refusal) return prepared.refusal;
    const { parsed, settings, chatId } = prepared;

    let eventbase;
    try {
        eventbase = await loadRecapReads();
    } catch (error) {
        if (signal?.aborted) return cancelledRefusal();
        log.warn('VectFox agent tools: EventBase could not be loaded for the recap:', error);
        return toolRefusal(AGENT_TOOL_REASONS.readFailed, 'The chat\'s stored memory could not be read. The console says why; try again in a moment.');
    }
    if (signal?.aborted) return cancelledRefusal();
    const { NOT_IN_USE_REASON, branchCheck, collectionInUse, currentMemory, listWholeStoryEvents, inTimelineOrder, ThreadIndex } = eventbase;
    const canRead = [collectionInUse, listWholeStoryEvents, branchCheck, currentMemory, inTimelineOrder]
        .every(value => typeof value === 'function') && typeof ThreadIndex === 'function';
    if (!canRead) {
        return toolRefusal(AGENT_TOOL_REASONS.readFailed, 'The memory recap is unavailable in this VectTauri build.');
    }
    // Loading EventBase is the first await since the target check; never list another chat's collection if it changed.
    const changedBeforeRead = chatChangedRefusal(chatId, 'read');
    if (changedBeforeRead) return changedBeforeRead;

    const inUse = collectionInUse(settings);
    const own = inUse?.collection ?? null;
    if (!own) return noCollectionRefusal(inUse?.reason, NOT_IN_USE_REASON);

    let records;
    try {
        records = await withinSignal(listWholeStoryEvents(own.collectionId, settings, signal), signal);
    } catch (error) {
        if (signal?.aborted) return cancelledRefusal();
        log.warn(`VectFox agent tools: could not list the events of ${own.collectionId}:`, error);
        return toolRefusal(
            AGENT_TOOL_REASONS.readFailed,
            'The chat\'s stored memory could not be read. The console says why; try again in a moment.',
        );
    }
    if (records === CANCELLED || signal?.aborted) return cancelledRefusal();
    const changed = chatChangedRefusal(chatId, 'read');
    if (changed) return changed;
    if (!Array.isArray(records)) {
        return toolRefusal(
            AGENT_TOOL_REASONS.readFailed,
            'The chat\'s stored memory could not be listed in full; some backends return hashes only. Check the vector backend and try again; the console says why.',
        );
    }

    const messages = storyMessages();
    const isolated = Boolean(settings.eventbase_branch_isolation);
    const current = isolated
        ? currentMemory(messages, [own.registryKey, own.collectionId])
        : branchCheck(messages);
    let storyState = '';
    if (settings.story_state_enabled === true && !isolated) {
        try {
            const currentStoryStateText = await loadStoryStateText();
            if (signal?.aborted) return cancelledRefusal();
            storyState = currentStoryStateText(chatId, messages) ?? '';
        } catch (error) {
            if (signal?.aborted) return cancelledRefusal();
            log.warn('VectFox agent tools: could not read Story State:', error);
        }
    }
    if (signal?.aborted) return cancelledRefusal();
    // Story State's loader is the only await after the listing's check; make sure the chat did not change there either.
    const changedAgain = chatChangedRefusal(chatId, 'read');
    if (changedAgain) return changedAgain;
    return buildWhereWereWeResult({
        records,
        current,
        limit: parsed.limit,
        threadLimit: parsed.threadLimit,
        chatId,
        collectionId: own.collectionId,
        isPaused: own.isPaused === true,
        storyState,
        timelineOrder: inTimelineOrder,
        ThreadIndex,
    });
}

/**
 * Wraps a tool handler so an unexpected fault becomes an explicit tool refusal and a console line, never a rejected
 * registration or a thrown execute.
 * @param {string} name
 * @param {(args: unknown, context: object) => Promise<object>} execute
 * @returns {(args: unknown, context: object) => Promise<object>}
 */
function guarded(name, execute) {
    return async (args, context) => {
        try {
            return await execute(args, context);
        } catch (error) {
            if (context?.signal?.aborted) return cancelledRefusal();
            log.warn(`VectFox agent tools: ${name} failed:`, error);
            return toolRefusal(
                AGENT_TOOL_REASONS.readFailed,
                'The memory tool failed unexpectedly. The console says why; try again in a moment.',
            );
        }
    };
}

/** The execute function each registered definition gets, captured once. */
const TOOL_EXECUTORS = Object.freeze({
    [AGENT_TOOL_NAMES.searchMemory]: guarded(AGENT_TOOL_NAMES.searchMemory, executeSearchMemory),
    [AGENT_TOOL_NAMES.whereWereWe]: guarded(AGENT_TOOL_NAMES.whereWereWe, executeWhereWereWe),
});

/** @param {object} host @returns {object|null} The host's agent tools API when it offers register(). */
function toolsApiOf(host) {
    const tools = host?.api?.agent?.tools;
    return tools && typeof tools.register === 'function' ? tools : null;
}

/** @param {string} name @returns {string} The stable ID of one of the two tools. */
function toolIdOf(name) {
    return name === AGENT_TOOL_NAMES.searchMemory ? AGENT_TOOL_IDS.searchMemory : AGENT_TOOL_IDS.whereWereWe;
}

/**
 * Registers the two read-only memory tools with TauriTavern's native Agent. Waits for host readiness, checks the
 * tools API is there (a SillyTavern or older TauriTavern host is left alone with a verbose console line), and registers each
 * definition, catching and logging a refusal so one tool never blocks the other and start-up never sees a rejection.
 * @returns {Promise<{registered: number, failed: string[], skipped?: string}>}
 */
export async function registerAgentTools() {
    const host = tauriTavernHost();
    if (!host) {
        log.verbose('VectFox agent tools: TauriTavern host is unavailable (not TauriTavern, or too old); nothing registered');
        return { registered: 0, failed: [], skipped: 'no-host' };
    }
    try {
        await (host.ready ?? hostWindow().__TAURITAVERN_MAIN_READY__ ?? globalThis.__TAURITAVERN_MAIN_READY__);
    } catch (error) {
        log.warn('VectFox agent tools: TauriTavern readiness failed, so no tools were registered:', error);
        return { registered: 0, failed: [], skipped: 'host-not-ready' };
    }
    const tools = toolsApiOf(host);
    if (!tools) {
        log.verbose('VectFox agent tools: this host has no api.agent.tools.register; nothing registered');
        return { registered: 0, failed: [], skipped: 'no-register-api' };
    }
    let registered = 0;
    const registeredIds = [];
    const failed = [];
    for (const definition of agentToolDefinitions()) {
        const execute = TOOL_EXECUTORS[definition.name];
        if (typeof execute !== 'function') {
            failed.push(definition.name);
            log.warn(`VectFox agent tools: no executor for ${definition.name}; skipped`);
            continue;
        }
        try {
            await tools.register(definition, execute);
            registered += 1;
            registeredIds.push(toolIdOf(definition.name));
        } catch (error) {
            failed.push(definition.name);
            log.warn(`VectFox agent tools: TauriTavern refused to register ${toolIdOf(definition.name)}:`, error);
        }
    }
    if (registered) {
        log.lifecycle(`VectFox agent tools: registered ${registered} read-only memory tool(s) with TauriTavern: ${registeredIds.join(', ')}`);
    }
    return { registered, failed };
}

/** The one registration this page load starts; repeated init calls return it instead of registering twice. */
let registrationPromise = null;

/**
 * Starts registering the tools once per page, without blocking start-up: the returned promise always resolves when
 * registration has been attempted, and calling this again returns the same promise. `src/index.js` starts it after
 * the public API is ready and does not await it; a host without the Agent tools API, or a refused registration, only
 * logs.
 * @returns {Promise<{registered: number, failed: string[], skipped?: string}>}
 */
export function initializeAgentTools() {
    registrationPromise ??= registerAgentTools().catch((error) => {
        log.warn('VectFox agent tools: registration failed:', error);
        return { registered: 0, failed: [], skipped: 'failed' };
    });
    return registrationPromise;
}
