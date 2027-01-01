/**
 * The pure parts of VectTauri's read-only memory tools for TauriTavern's native Agent: the tool definitions, argument
 * checks, compact event mapping, the recap and the targeting rule. No host import and no I/O: `agent-tools.js` runs the
 * reads and registers the tools.
 *
 * Both tools are read-only. `search_memory` runs EventBase's reply search without injecting, and `where_were_we`
 * builds the same recap as "Where were we?" from the chat's stored events and Story State; neither writes to the
 * prompt or to EventBase.
 */
import { eventSummaryFromText } from '../../shared/eventbase-injection-core.js';
import { textPreview } from '../../shared/text-preview.js';

/**
 * The extension ID VectTauri registers its tools under. TauriTavern 2.4.0 takes `extensionId` from the extension and
 * builds the stable ID `extension/<extensionId>:<name>`; its ToolId check only requires a non-empty ID without `:`,
 * and no loader binds it to the extension's folder or manifest (the built-in in-app agent passes `in-app-agent`).
 * Kept lowercase and stable, like the documented `my-extension` example; if a later TauriTavern ties it to the folder,
 * this is the one constant to change.
 */
export const AGENT_TOOLS_EXTENSION_ID = 'vecttauri';

/** The names the tools register under; TauriTavern turns each into `extension/<extensionId>:<name>`. */
export const AGENT_TOOL_NAMES = Object.freeze({
    searchMemory: 'search_memory',
    whereWereWe: 'where_were_we',
});

/** The only TauriTavern run kind these tools serve: a chat, never a session. */
export const AGENT_TOOL_CONTEXTS = Object.freeze(['chat']);

/** The stable tool IDs a TauriTavern Agent profile lists in `tools.allow`. */
export const AGENT_TOOL_IDS = Object.freeze({
    searchMemory: `extension/${AGENT_TOOLS_EXTENSION_ID}:${AGENT_TOOL_NAMES.searchMemory}`,
    whereWereWe: `extension/${AGENT_TOOLS_EXTENSION_ID}:${AGENT_TOOL_NAMES.whereWereWe}`,
});

/** The bounds and defaults the schemas and the argument checks share. */
export const AGENT_TOOL_LIMITS = Object.freeze({
    searchQueryMax: 20000,
    searchDefault: 8,
    searchMax: 20,
    recapDefault: 10,
    recapMax: 20,
    threadDefault: 12,
    threadMax: 30,
    summaryChars: 320,
    eventTypeChars: 64,
    threadChars: 200,
    storyStateChars: 4000,
});

/** Why a memory tool answers no, by a reason the model can act on. */
export const AGENT_TOOL_REASONS = Object.freeze({
    invalidArguments: 'invalid-arguments',
    chatMismatch: 'chat-mismatch',
    sessionUnsupported: 'session-unsupported',
    notReady: 'not-ready',
    noChat: 'no-chat',
    noCollection: 'no-collection',
    backendUnsupported: 'backend-unsupported',
    readFailed: 'read-failed',
    cancelled: 'cancelled',
});

/**
 * A refusal the model can read: `{ ok: false, reason, message }`.
 * @param {string} reason - One of AGENT_TOOL_REASONS
 * @param {string} message - What happened and what the model can do about it
 * @returns {{ok: false, reason: string, message: string}}
 */
export function toolRefusal(reason, message) {
    return { ok: false, reason, message };
}

/** @param {unknown} value @returns {boolean} Whether value is a JSON object, not null or an array. */
function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The arguments object, checked to be an object with no key outside `allowed`.
 * @param {unknown} args
 * @param {string[]} allowed
 * @returns {{ok: true, args: object}|{ok: false, message: string}}
 */
function argsObjectOf(args, allowed) {
    if (args === undefined || args === null) return { ok: true, args: {} };
    if (!isPlainObject(args)) return { ok: false, message: 'Arguments must be a JSON object.' };
    const unknown = Object.keys(args).filter(key => !allowed.includes(key));
    if (unknown.length) {
        return {
            ok: false,
            message: `Unknown argument${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}. Allowed: ${allowed.join(', ')}.`,
        };
    }
    return { ok: true, args };
}

/**
 * An optional whole number, between `min` and `max`, or `fallback` when left out.
 * @param {unknown} value
 * @param {string} name
 * @param {number} fallback
 * @param {number} min
 * @param {number} max
 * @returns {{ok: true, value: number}|{ok: false, message: string}}
 */
function boundedIntegerOf(value, name, fallback, min, max) {
    if (value === undefined || value === null) return { ok: true, value: fallback };
    if (!Number.isInteger(value) || value < min || value > max) {
        return { ok: false, message: `${name} must be a whole number from ${min} to ${max}.` };
    }
    return { ok: true, value };
}

/**
 * The two TauriTavern tool definitions, as `api.agent.tools.register` takes them. A fresh copy every call, so a host
 * or a caller changing one never changes the next.
 * @returns {Array<{extensionId: string, name: string, description: string, inputSchema: object,
 *   contexts: string[], enabled: boolean}>}
 */
export function agentToolDefinitions() {
    return [
        {
            extensionId: AGENT_TOOLS_EXTENSION_ID,
            name: AGENT_TOOL_NAMES.searchMemory,
            description: "Search the open chat's VectTauri EventBase memory for events relevant to a question. Runs the "
                + 'same retrieval a reply runs: an embedding call, and StoryArc or Agent Mode model calls when the user '
                + "turned them on, within the reply search's time limit. It injects nothing and changes nothing. Returns "
                + 'up to limit matching events, ranked by the search, each with its ID, summary, type, importance, when '
                + 'it happened and its score when available. Use it before answering a question about earlier events, '
                + 'promises, places or details that are not in the visible context. Only the open chat is searched; '
                + 'another chat or a session is refused.',
            inputSchema: {
                type: 'object',
                properties: {
                    query: {
                        type: 'string',
                        minLength: 1,
                        maxLength: AGENT_TOOL_LIMITS.searchQueryMax,
                        description: 'What to look for in the chat memory, in natural language or in the story\'s own words.',
                    },
                    limit: {
                        type: 'integer',
                        minimum: 1,
                        maximum: AGENT_TOOL_LIMITS.searchMax,
                        default: AGENT_TOOL_LIMITS.searchDefault,
                        description: `Most events to return, from 1 to ${AGENT_TOOL_LIMITS.searchMax}; ${AGENT_TOOL_LIMITS.searchDefault} by default.`,
                    },
                },
                required: ['query'],
                additionalProperties: false,
            },
            contexts: [...AGENT_TOOL_CONTEXTS],
            enabled: true,
        },
        {
            extensionId: AGENT_TOOLS_EXTENSION_ID,
            name: AGENT_TOOL_NAMES.whereWereWe,
            description: "Read the open chat's latest VectTauri EventBase memories, still-open threads and current Story "
                + "State note, as VectTauri's \"Where were we?\" recap shows them. Local read only: no model or embedding "
                + 'call, and nothing is changed. Events are the latest ones that still match the open chat\'s story, '
                + 'oldest first; threads are the labels of promises, debts, secrets and questions with no recorded '
                + 'closure yet, most recently opened first. Use it when resuming a scene or checking where the story '
                + 'stands before searching further. Only the open chat is read; another chat or a session is refused.',
            inputSchema: {
                type: 'object',
                properties: {
                    limit: {
                        type: 'integer',
                        minimum: 1,
                        maximum: AGENT_TOOL_LIMITS.recapMax,
                        default: AGENT_TOOL_LIMITS.recapDefault,
                        description: `Most events to return, from 1 to ${AGENT_TOOL_LIMITS.recapMax}; ${AGENT_TOOL_LIMITS.recapDefault} by default.`,
                    },
                    threadLimit: {
                        type: 'integer',
                        minimum: 1,
                        maximum: AGENT_TOOL_LIMITS.threadMax,
                        default: AGENT_TOOL_LIMITS.threadDefault,
                        description: `Most open threads to return, from 1 to ${AGENT_TOOL_LIMITS.threadMax}; ${AGENT_TOOL_LIMITS.threadDefault} by default.`,
                    },
                },
                required: [],
                additionalProperties: false,
            },
            contexts: [...AGENT_TOOL_CONTEXTS],
            enabled: true,
        },
    ];
}

/**
 * What `search_memory` was asked: a non-empty query up to 20,000 characters, and an optional limit from 1 to 20.
 * @param {unknown} args
 * @returns {{ok: true, query: string, limit: number}|{ok: false, reason: string, message: string}}
 */
export function parseSearchMemoryArgs(args) {
    const base = argsObjectOf(args, ['query', 'limit']);
    if (!base.ok) return toolRefusal(AGENT_TOOL_REASONS.invalidArguments, base.message);
    const { query, limit } = base.args;
    if (typeof query !== 'string') return toolRefusal(AGENT_TOOL_REASONS.invalidArguments, 'query must be a non-empty string.');
    if (query.length > AGENT_TOOL_LIMITS.searchQueryMax) {
        return toolRefusal(AGENT_TOOL_REASONS.invalidArguments, `query must be at most ${AGENT_TOOL_LIMITS.searchQueryMax} characters.`);
    }
    const text = query.trim();
    if (!text) return toolRefusal(AGENT_TOOL_REASONS.invalidArguments, 'query must not be empty.');
    const parsedLimit = boundedIntegerOf(limit, 'limit', AGENT_TOOL_LIMITS.searchDefault, 1, AGENT_TOOL_LIMITS.searchMax);
    if (!parsedLimit.ok) return toolRefusal(AGENT_TOOL_REASONS.invalidArguments, parsedLimit.message);
    return { ok: true, query: text, limit: parsedLimit.value };
}

/**
 * What `where_were_we` was asked: optional bounded event and thread counts, and nothing else.
 * @param {unknown} args
 * @returns {{ok: true, limit: number, threadLimit: number}|{ok: false, reason: string, message: string}}
 */
export function parseWhereWereWeArgs(args) {
    const base = argsObjectOf(args, ['limit', 'threadLimit']);
    if (!base.ok) return toolRefusal(AGENT_TOOL_REASONS.invalidArguments, base.message);
    const parsedLimit = boundedIntegerOf(base.args.limit, 'limit', AGENT_TOOL_LIMITS.recapDefault, 1, AGENT_TOOL_LIMITS.recapMax);
    if (!parsedLimit.ok) return toolRefusal(AGENT_TOOL_REASONS.invalidArguments, parsedLimit.message);
    const parsedThreadLimit = boundedIntegerOf(
        base.args.threadLimit, 'threadLimit', AGENT_TOOL_LIMITS.threadDefault, 1, AGENT_TOOL_LIMITS.threadMax,
    );
    if (!parsedThreadLimit.ok) return toolRefusal(AGENT_TOOL_REASONS.invalidArguments, parsedThreadLimit.message);
    return { ok: true, limit: parsedLimit.value, threadLimit: parsedThreadLimit.value };
}

/** @param {unknown} value @returns {string} The value when it is a string, else ''. */
function textOf(value) {
    return typeof value === 'string' ? value : '';
}

/** @param {object} event @returns {string} The event's summary, from its stored summary or its embed text. */
function summaryOf(event) {
    const stored = textOf(event?.summary).trim();
    return stored || eventSummaryFromText(textOf(event?.text));
}

/** @param {object} event @returns {string|null} The event's type, from its field or the `[type]` prefix of its text. */
function eventTypeOf(event) {
    const direct = textOf(event?.event_type).trim() || textOf(event?.eventType).trim();
    if (direct) return direct;
    const match = /^\[([^\]]+)\]/.exec(textOf(event?.text));
    return match ? match[1].trim() || null : null;
}

/** @param {object} event @returns {number|null} The event's importance when it is a finite number. */
function importanceOf(event) {
    return Number.isFinite(event?.importance) ? event.importance : null;
}

/**
 * When an event happened, as "Where were we?" writes it: its recorded message number and its story date when it has one.
 * @param {object} event
 * @returns {string|null}
 */
function whenOf(event) {
    const end = event?.source_window_end ?? event?.windowEnd;
    const date = textOf(event?.DateTime) || textOf(event?.storyTime) || textOf(event?.scene_time) || textOf(event?.sceneTime);
    const parts = [];
    if (Number.isSafeInteger(end) && end >= 0) parts.push(`msg ${end}`);
    if (date.trim()) parts.push(date.trim());
    return parts.length ? parts.join(' · ') : null;
}

/**
 * The search's own final score, rounded, when the event carries one. Raw retrieval events carry `_finalScore`; a public
 * API event carries `score`; an event without either gets no score field.
 * @param {object} event
 * @returns {number|undefined}
 */
function scoreOf(event) {
    const value = Number.isFinite(event?._finalScore) ? event._finalScore : event?.score;
    return Number.isFinite(value) ? Math.round(value * 10000) / 10000 : undefined;
}

/**
 * One event in the compact shape both tools return: its ID, a one-line bounded summary, its type, importance and when,
 * and its score when the search gave one.
 * @param {object} event
 * @returns {{eventId: string|null, summary: string, eventType: string|null, importance: number|null, when: string|null}}
 */
function compactEventOf(event) {
    const eventId = textOf(event?.event_id) || textOf(event?.eventId) || null;
    const type = eventTypeOf(event);
    const mapped = {
        eventId,
        summary: textPreview(summaryOf(event), AGENT_TOOL_LIMITS.summaryChars),
        eventType: type ? textPreview(type, AGENT_TOOL_LIMITS.eventTypeChars) : null,
        importance: importanceOf(event),
        when: whenOf(event),
    };
    const score = scoreOf(event);
    if (score !== undefined) mapped.score = score;
    return mapped;
}

/**
 * The compact, bounded event list `search_memory` returns from the events a search ranked. The order is the search's;
 * only the first `limit` events are mapped.
 * @param {unknown} events - Raw retrieval events, or public API events
 * @param {unknown} limit - Validated 1..20 limit; an absent or invalid one uses the default
 * @returns {{events: object[], matched: number}} The bounded list, and how many events the search returned before the cap
 */
export function compactSearchEvents(events, limit) {
    const list = Array.isArray(events) ? events : [];
    const max = Number.isInteger(limit) && limit >= 1 ? Math.min(limit, AGENT_TOOL_LIMITS.searchMax) : AGENT_TOOL_LIMITS.searchDefault;
    return { events: list.slice(0, max).map(compactEventOf), matched: list.length };
}

/**
 * Shorten a multi-line note to at most `max` code points, keeping its lines and ending with an ellipsis when cut.
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
function truncateKeepingLines(text, max) {
    const codePoints = Array.from(text);
    if (codePoints.length <= max) return text;
    return `${codePoints.slice(0, max).join('').replace(/\s+$/u, '')}…`;
}

/**
 * The answer of `where_were_we`: the latest stored events that still match the open chat's story, the threads still open
 * across them, and the Story State note when there is one. The events are oldest first, the threads most recently opened
 * first; both are bounded, and their text is shortened.
 * @param {object} parts
 * @param {unknown} parts.records - A collection's events, as listWholeStoryEvents gives them
 * @param {(record: object) => boolean} [parts.current] - Whether the chat can still recall an event
 * @param {unknown} [parts.limit] - Validated 1..20 event limit
 * @param {unknown} [parts.threadLimit] - Validated 1..30 thread limit
 * @param {string|null} parts.chatId - The open chat's UUID
 * @param {string|null} parts.collectionId - The collection in use
 * @param {boolean} [parts.isPaused] - Whether replies currently skip the collection
 * @param {string} [parts.storyState] - The Story State note, '' when none
 * @param {(events: object[]) => object[]} parts.timelineOrder - EventBase's inTimelineOrder, loaded by agent-tools.js
 * @param {new () => {add: Function, openLabels: Function}} parts.ThreadIndex - EventBase's ThreadIndex, loaded by
 *   agent-tools.js
 * @returns {{ok: true, chatId: string|null, collectionId: string|null, isPaused: boolean, events: object[],
 *   threads: string[], hiddenEventCount: number, storyState?: string}}
 */
export function buildWhereWereWeResult({
    records, current, limit, threadLimit, chatId, collectionId, isPaused = false, storyState = '', timelineOrder, ThreadIndex,
}) {
    if (typeof timelineOrder !== 'function' || typeof ThreadIndex !== 'function') {
        throw new TypeError('buildWhereWereWeResult: timelineOrder and ThreadIndex are required');
    }
    const list = Array.isArray(records) ? records : [];
    const keep = typeof current === 'function' ? current : () => true;
    const verified = timelineOrder(list.filter(event => keep(event)));
    const index = new ThreadIndex();
    // Newest first, so openLabels lists the most recently opened thread first.
    for (const event of [...verified].reverse()) index.add(event, event);
    const eventCap = Number.isInteger(limit) && limit >= 1 ? Math.min(limit, AGENT_TOOL_LIMITS.recapMax) : AGENT_TOOL_LIMITS.recapDefault;
    const threadCap = Number.isInteger(threadLimit) && threadLimit >= 1 ? Math.min(threadLimit, AGENT_TOOL_LIMITS.threadMax) : AGENT_TOOL_LIMITS.threadDefault;
    const result = {
        ok: true,
        chatId: chatId ?? null,
        collectionId: collectionId ?? null,
        isPaused: isPaused === true,
        events: verified.slice(-eventCap).map(compactEventOf),
        threads: index.openLabels().slice(0, threadCap).map(label => textPreview(label, AGENT_TOOL_LIMITS.threadChars)),
        hiddenEventCount: list.length - verified.length,
    };
    const note = textOf(storyState).trim();
    if (note) result.storyState = truncateKeepingLines(note, AGENT_TOOL_LIMITS.storyStateChars);
    return result;
}

/**
 * Whether two TauriTavern chat references name the same chat. A character chat is named by its character and its file;
 * a group chat by its chat ID.
 * @param {unknown} first
 * @param {unknown} second
 * @returns {boolean}
 */
export function sameChatRef(first, second) {
    if (!isPlainObject(first) || !isPlainObject(second) || first.kind !== second.kind) return false;
    if (first.kind === 'character') {
        return typeof first.characterId === 'string' && first.characterId.length > 0
            && first.characterId === second.characterId
            && typeof first.fileName === 'string' && first.fileName.length > 0
            && first.fileName === second.fileName;
    }
    if (first.kind === 'group') {
        return typeof first.chatId === 'string' && first.chatId.length > 0 && first.chatId === second.chatId;
    }
    return false;
}

/**
 * Why a run's target cannot read the open chat's memory, or null when it is the open chat.
 *
 * TauriTavern's `target.stableChatId` is a character chat's integrity UUID (which is VectFox's chat ID) and a group
 * chat's file name (while VectFox keys a group chat by its integrity UUID), so a target matches when its stable ID
 * equals the open chat's VectFox ID or TauriTavern stable ID, or when its `chatRef` equals the open chat's reference.
 * A session target, a missing target, another chat and no open chat are all refused: the tools never read another
 * chat's memory.
 * @param {unknown} target - `context.target` from TauriTavern
 * @param {{chatId?: string|null, stableChatId?: string|null, chatRef?: object|null}} current - The open chat
 * @returns {{ok: false, reason: string, message: string}|null}
 */
export function chatTargetRefusal(target, current) {
    if (isPlainObject(target) && target.kind === 'session') {
        return toolRefusal(
            AGENT_TOOL_REASONS.sessionUnsupported,
            'This run belongs to a TauriTavern session, not to the open chat. VectTauri memory tools only read the open chat, so nothing was read.',
        );
    }
    if (!isPlainObject(target) || target.kind !== 'chat') {
        return toolRefusal(
            AGENT_TOOL_REASONS.chatMismatch,
            'This run has no chat target, so VectTauri cannot match it to the open chat. Memory tools only read the open chat, so nothing was read.',
        );
    }
    const targetStable = typeof target.stableChatId === 'string' && target.stableChatId ? target.stableChatId : null;
    const openChatId = typeof current?.chatId === 'string' && current.chatId ? current.chatId : null;
    const openStableId = typeof current?.stableChatId === 'string' && current.stableChatId ? current.stableChatId : null;
    const refMatches = sameChatRef(target.chatRef, current?.chatRef ?? null);
    const stableMatches = Boolean(targetStable) && (targetStable === openChatId || targetStable === openStableId);
    if (!refMatches && !stableMatches) {
        const noOpenChat = !openChatId && !openStableId && !current?.chatRef;
        return toolRefusal(
            AGENT_TOOL_REASONS.chatMismatch,
            noOpenChat
                ? 'No chat is open, so the target chat cannot be the open chat. VectTauri memory tools only read the open chat, so nothing was read.'
                : 'This run targets a different chat than the one open. VectTauri memory tools only read the open chat and never another chat\'s memory, so nothing was read.',
        );
    }
    return null;
}
