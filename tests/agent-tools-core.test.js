/**
 * The pure part of VectTauri's read-only memory tools for TauriTavern's native Agent: the two definitions the host
 * takes, argument checks and bounds, compact event mapping, the "Where were we?" recap, and the target rule that keeps
 * every read on the open chat.
 */
import { describe, expect, it } from 'vitest';
import { ThreadIndex } from '../src/features/eventbase/eventbase-threads-core.js';
import { inTimelineOrder } from '../src/features/eventbase/story-arc-links-core.js';

const core = await import('../src/features/agent-tools/agent-tools-core.js');
const {
    AGENT_TOOL_IDS, AGENT_TOOL_LIMITS, AGENT_TOOL_NAMES, AGENT_TOOL_REASONS, AGENT_TOOLS_EXTENSION_ID,
    agentToolDefinitions, buildWhereWereWeResult, chatTargetRefusal, compactSearchEvents, parseSearchMemoryArgs,
    parseWhereWereWeArgs, sameChatRef,
} = core;

/** The recap builder, with EventBase's timeline order and thread index, as agent-tools.js passes them. */
const recapOf = options => buildWhereWereWeResult({ timelineOrder: inTimelineOrder, ThreadIndex, ...options });

describe('the tool definitions', () => {
    it('offers search_memory and where_were_we for chat runs only, with valid object schemas', () => {
        const definitions = agentToolDefinitions();
        expect(definitions.map(definition => definition.name)).toEqual(['search_memory', 'where_were_we']);
        expect(definitions.map(definition => definition.name)).toEqual(Object.values(AGENT_TOOL_NAMES));
        for (const definition of definitions) {
            expect(definition.extensionId).toBe(AGENT_TOOLS_EXTENSION_ID);
            expect(definition.extensionId).toBe('vecttauri');
            expect(definition.description.trim().length).toBeGreaterThan(0);
            expect(definition.contexts).toEqual(['chat']);
            expect(definition.enabled).toBe(true);
            expect(definition.inputSchema.type).toBe('object');
            expect(Array.isArray(definition.inputSchema.required)).toBe(true);
            expect(definition.inputSchema.properties).toEqual(expect.any(Object));
            expect(definition.inputSchema.additionalProperties).toBe(false);
        }
        expect(AGENT_TOOL_IDS).toEqual({
            searchMemory: 'extension/vecttauri:search_memory',
            whereWereWe: 'extension/vecttauri:where_were_we',
        });
    });

    it('declares the argument bounds the checks enforce', () => {
        const [search, where] = agentToolDefinitions();
        expect(search.inputSchema.required).toEqual(['query']);
        expect(search.inputSchema.properties.query).toMatchObject({ type: 'string', minLength: 1, maxLength: 20000 });
        expect(search.inputSchema.properties.limit).toMatchObject({
            type: 'integer', minimum: 1, maximum: 20, default: AGENT_TOOL_LIMITS.searchDefault,
        });
        expect(where.inputSchema.required).toEqual([]);
        expect(where.inputSchema.properties.limit).toMatchObject({
            type: 'integer', minimum: 1, maximum: 20, default: AGENT_TOOL_LIMITS.recapDefault,
        });
        expect(where.inputSchema.properties.threadLimit).toMatchObject({
            type: 'integer', minimum: 1, maximum: 30, default: AGENT_TOOL_LIMITS.threadDefault,
        });
    });

    it('returns a fresh definition each call, so a caller cannot change the next registration', () => {
        const first = agentToolDefinitions();
        first[0].name = 'changed';
        first[0].contexts.push('session');
        expect(agentToolDefinitions()[0].name).toBe('search_memory');
        expect(agentToolDefinitions()[0].contexts).toEqual(['chat']);
    });
});

describe('search_memory arguments', () => {
    it('accepts a trimmed query and an optional limit in range', () => {
        expect(parseSearchMemoryArgs({ query: '  Where is the compass?  ' })).toEqual({
            ok: true, query: 'Where is the compass?', limit: AGENT_TOOL_LIMITS.searchDefault,
        });
        expect(parseSearchMemoryArgs({ query: 'Mira', limit: 1 })).toEqual({ ok: true, query: 'Mira', limit: 1 });
        expect(parseSearchMemoryArgs({ query: 'Mira', limit: 20 })).toEqual({ ok: true, query: 'Mira', limit: 20 });
        expect(parseSearchMemoryArgs({ query: 'x'.repeat(20000) }).ok).toBe(true);
    });

    it('refuses a missing, empty, overlong or non-string query, a bad limit and unknown arguments', () => {
        const bad = [
            undefined, null, [], ['Mira'], 'Mira', 7, {},
            { query: '' }, { query: '   ' }, { query: 7 }, { query: null }, { query: 'x'.repeat(20001) },
            { query: 'Mira', limit: 0 }, { query: 'Mira', limit: 21 }, { query: 'Mira', limit: 1.5 },
            { query: 'Mira', limit: '5' }, { query: 'Mira', limit: Number.NaN },
            { query: 'Mira', extra: true },
        ];
        for (const args of bad) {
            const parsed = parseSearchMemoryArgs(args);
            expect(parsed.ok, JSON.stringify(args)).toBe(false);
            expect(parsed.reason, JSON.stringify(args)).toBe(AGENT_TOOL_REASONS.invalidArguments);
            expect(parsed.message.length, JSON.stringify(args)).toBeGreaterThan(0);
        }
        expect(parseSearchMemoryArgs({ query: 'Mira', limit: null })).toEqual({
            ok: true, query: 'Mira', limit: AGENT_TOOL_LIMITS.searchDefault,
        });
    });
});

describe('where_were_we arguments', () => {
    it('takes no argument, or a bounded event and thread limit', () => {
        expect(parseWhereWereWeArgs()).toEqual({ ok: true, limit: 10, threadLimit: 12 });
        expect(parseWhereWereWeArgs(null)).toEqual({ ok: true, limit: 10, threadLimit: 12 });
        expect(parseWhereWereWeArgs({})).toEqual({ ok: true, limit: 10, threadLimit: 12 });
        expect(parseWhereWereWeArgs({ limit: 1, threadLimit: 1 })).toEqual({ ok: true, limit: 1, threadLimit: 1 });
        expect(parseWhereWereWeArgs({ limit: 20, threadLimit: 30 })).toEqual({ ok: true, limit: 20, threadLimit: 30 });
    });

    it('refuses out-of-range, non-integer and unknown arguments', () => {
        const bad = [
            [], 'all', 5,
            { limit: 0 }, { limit: 21 }, { limit: 2.5 }, { limit: '5' }, { limit: Number.NaN },
            { threadLimit: 0 }, { threadLimit: 31 }, { threadLimit: 1.5 }, { threadLimit: '12' },
            { limit: 5, extra: true },
        ];
        for (const args of bad) {
            const parsed = parseWhereWereWeArgs(args);
            expect(parsed.ok, JSON.stringify(args)).toBe(false);
            expect(parsed.reason, JSON.stringify(args)).toBe(AGENT_TOOL_REASONS.invalidArguments);
            expect(parsed.message.length, JSON.stringify(args)).toBeGreaterThan(0);
        }
    });
});

describe('compact search events', () => {
    const raw = {
        event_id: 'evt-1',
        event_type: 'promise_or_oath',
        text: '[promise_or_oath] Mira promised to return the compass.\nCAUSE: A debt.',
        importance: 9,
        DateTime: '2026-01-02T10:00:00.000Z',
        scene_time: 'the second night',
        source_window_end: 12,
        _finalScore: 0.876543,
    };
    const publicLike = {
        eventId: 'evt-2', summary: 'A fight at the pier', eventType: 'combat', importance: 4,
        storyTime: '2026-01-03T00:00:00.000Z', windowEnd: 8, score: 0.5,
    };

    it('maps raw retrieval events to the compact shape, with the type, when and rounded score', () => {
        expect(compactSearchEvents([raw], 5)).toEqual({
            matched: 1,
            events: [{
                eventId: 'evt-1',
                summary: 'Mira promised to return the compass.',
                eventType: 'promise_or_oath',
                importance: 9,
                when: 'msg 12 · 2026-01-02T10:00:00.000Z',
                score: 0.8765,
            }],
        });
    });

    it('maps public-API-shaped events too, and omits a score it was not given', () => {
        expect(compactSearchEvents([publicLike], 5).events[0]).toEqual({
            eventId: 'evt-2', summary: 'A fight at the pier', eventType: 'combat', importance: 4,
            when: 'msg 8 · 2026-01-03T00:00:00.000Z', score: 0.5,
        });
        const withoutScore = { ...publicLike };
        delete withoutScore.score;
        expect('score' in compactSearchEvents([withoutScore], 5).events[0]).toBe(false);
    });

    it('reads the type and summary from the embed text, and keeps missing fields null', () => {
        expect(compactSearchEvents([{ text: '[travel] Went north', source_window_end: 3 }], 5).events[0]).toEqual({
            eventId: null, summary: 'Went north', eventType: 'travel', importance: null, when: 'msg 3',
        });
    });

    it('keeps the search order, bounds the list and truncates long summaries and types', () => {
        const long = { ...raw, event_id: 'long', summary: `${'a'.repeat(400)}`, event_type: 't'.repeat(100) };
        const list = Array.from({ length: 30 }, (_, index) => ({ ...raw, event_id: `evt-${index}`, summary: `Summary ${index}` }));
        const bounded = compactSearchEvents(list, 100);
        expect(bounded.matched).toBe(30);
        expect(bounded.events).toHaveLength(20);
        expect(bounded.events.map(event => event.eventId)).toEqual(list.slice(0, 20).map(event => event.event_id));

        const [truncated] = compactSearchEvents([long], 1).events;
        expect(truncated.summary).toHaveLength(AGENT_TOOL_LIMITS.summaryChars + 1);
        expect(truncated.summary.endsWith('…')).toBe(true);
        expect(truncated.eventType).toHaveLength(AGENT_TOOL_LIMITS.eventTypeChars + 1);

        expect(compactSearchEvents([raw, raw], 2).events).toHaveLength(2);
        expect(compactSearchEvents([raw], 0).events).toHaveLength(1);
        expect(compactSearchEvents(undefined, 5)).toEqual({ events: [], matched: 0 });
        expect(compactSearchEvents('not a list', 5)).toEqual({ events: [], matched: 0 });
    });
});

describe('the where_were_we recap', () => {
    const records = [
        { event_id: 'e1', event_type: 'discovery', summary: 'Found the compass', importance: 7, source_window_end: 2, DateTime: '2026-01-01T10:00:00Z', open_threads: ['Find the map'] },
        { event_id: 'e2', event_type: 'promise_or_oath', text: '[promise_or_oath] Promised to return it', importance: 9, source_window_end: 4, open_threads: ['Pay the debt'] },
        { event_id: 'e3', event_type: 'other', summary: 'On another branch', source_window_end: 6, open_threads: ['Ghost thread'] },
    ];

    it('keeps the latest events the chat still recalls, oldest first, and the still-open threads, newest first', () => {
        expect(recapOf({
            records,
            current: event => event.event_id !== 'e3',
            limit: 10,
            threadLimit: 12,
            chatId: 'chat-a',
            collectionId: 'col-a',
            isPaused: false,
            storyState: 'At the gate of Baldur.\nThe tide is rising.',
        })).toEqual({
            ok: true,
            chatId: 'chat-a',
            collectionId: 'col-a',
            isPaused: false,
            events: [
                { eventId: 'e1', summary: 'Found the compass', eventType: 'discovery', importance: 7, when: 'msg 2 · 2026-01-01T10:00:00Z' },
                { eventId: 'e2', summary: 'Promised to return it', eventType: 'promise_or_oath', importance: 9, when: 'msg 4' },
            ],
            threads: ['Pay the debt', 'Find the map'],
            hiddenEventCount: 1,
            storyState: 'At the gate of Baldur.\nThe tide is rising.',
        });
    });

    it('drops a thread once a recalled event records its closure', () => {
        const closed = [
            { event_id: 'e1', summary: 'Took the job', source_window_end: 1, open_threads: ['Find the map'] },
            { event_id: 'e2', summary: 'Found the map', source_window_end: 2, resolved_threads: ['Find the map'] },
        ];
        expect(recapOf({
            records: closed, current: () => true, chatId: 'chat-a', collectionId: 'col-a',
        }).threads).toEqual([]);
    });

    it('bounds events to the latest limit, threads to threadLimit, and reports hidden records', () => {
        const many = Array.from({ length: 35 }, (_, index) => ({
            event_id: `e${index}`, summary: `Summary ${index}`, source_window_end: index, open_threads: [`thread ${index}`], importance: 3,
        }));
        const defaulted = recapOf({ records: many, current: () => true, chatId: 'c', collectionId: 'col' });
        expect(defaulted.events).toHaveLength(AGENT_TOOL_LIMITS.recapDefault);
        expect(defaulted.events[0].summary).toBe(`Summary ${35 - AGENT_TOOL_LIMITS.recapDefault}`);
        expect(defaulted.events.at(-1).summary).toBe('Summary 34');
        expect(defaulted.threads).toHaveLength(AGENT_TOOL_LIMITS.threadDefault);
        expect(defaulted.threads[0]).toBe('thread 34');

        const capped = recapOf({ records: many, current: () => true, chatId: 'c', collectionId: 'col', limit: 100, threadLimit: 100 });
        expect(capped.events).toHaveLength(AGENT_TOOL_LIMITS.recapMax);
        expect(capped.threads).toHaveLength(AGENT_TOOL_LIMITS.threadMax);

        const hidden = recapOf({
            records: many.slice(0, 3), current: () => false, chatId: 'c', collectionId: 'col',
        });
        expect(hidden).toMatchObject({ ok: true, events: [], threads: [], hiddenEventCount: 3 });
    });

    it('truncates long summaries, thread labels and the Story State note, and omits an empty note', () => {
        const result = recapOf({
            records: [{ event_id: 'e1', summary: 's'.repeat(500), source_window_end: 1, open_threads: ['t'.repeat(400)] }],
            current: () => true, chatId: 'c', collectionId: 'col', storyState: `  ${'n'.repeat(5000)}  `,
        });
        expect(result.events[0].summary).toHaveLength(AGENT_TOOL_LIMITS.summaryChars + 1);
        expect(result.events[0].summary.endsWith('…')).toBe(true);
        expect(result.threads[0]).toHaveLength(AGENT_TOOL_LIMITS.threadChars + 1);
        expect(result.threads[0].endsWith('…')).toBe(true);
        expect(result.storyState).toHaveLength(AGENT_TOOL_LIMITS.storyStateChars + 1);
        expect(result.storyState.endsWith('…')).toBe(true);

        const noNote = recapOf({
            records: [], current: () => true, chatId: 'c', collectionId: 'col', isPaused: true, storyState: '   ',
        });
        expect(noNote).toEqual({
            ok: true, chatId: 'c', collectionId: 'col', isPaused: true, events: [], threads: [], hiddenEventCount: 0,
        });
        expect('storyState' in noNote).toBe(false);
    });

    it('needs EventBase\'s timeline order and thread index, which agent-tools.js loads only when a recap is built', () => {
        expect(() => buildWhereWereWeResult({ records: [], current: () => true, chatId: 'c', collectionId: 'col' })).toThrow(TypeError);
    });
});

describe('the target rule', () => {
    const character = { kind: 'character', characterId: 'Mira', fileName: 'Mira' };
    const current = {
        chatId: 'uuid-a', chatUuid: 'uuid-a', stableChatId: null, chatRef: character,
    };
    const chatTarget = (overrides = {}) => ({ kind: 'chat', stableChatId: 'uuid-a', chatRef: character, ...overrides });

    it('matches a target by VectFox chat ID, by TauriTavern stable ID or by chat reference', () => {
        expect(chatTargetRefusal(chatTarget(), current)).toBeNull();
        expect(chatTargetRefusal(chatTarget({ chatRef: null }), current)).toBeNull();
        expect(chatTargetRefusal(chatTarget({ stableChatId: 'stale-ref' }), current)).toBeNull();
        expect(chatTargetRefusal(chatTarget({ stableChatId: 'stable-a', chatRef: null }), { ...current, stableChatId: 'stable-a' })).toBeNull();
        expect(chatTargetRefusal(chatTarget({ stableChatId: 'group-1', chatRef: { kind: 'group', chatId: 'group-1' } }), {
            ...current, chatId: 'uuid-group', chatRef: { kind: 'group', chatId: 'group-1' },
        })).toBeNull();
    });

    it('refuses another chat, a session, a missing target and no open chat', () => {
        const other = chatTarget({ stableChatId: 'uuid-b', chatRef: { kind: 'character', characterId: 'Oren', fileName: 'Oren' } });
        expect(chatTargetRefusal(other, current)).toMatchObject({
            ok: false, reason: AGENT_TOOL_REASONS.chatMismatch, message: expect.stringContaining('different chat'),
        });
        expect(chatTargetRefusal(other, current).message).toContain('never another chat\'s memory');
        expect(chatTargetRefusal({ kind: 'session', sessionId: 'session-1' }, current)).toMatchObject({
            ok: false, reason: AGENT_TOOL_REASONS.sessionUnsupported, message: expect.stringContaining('session'),
        });
        expect(chatTargetRefusal(undefined, current)).toMatchObject({
            ok: false, reason: AGENT_TOOL_REASONS.chatMismatch, message: expect.stringContaining('no chat target'),
        });
        expect(chatTargetRefusal(chatTarget(), { chatId: null, stableChatId: null, chatRef: null })).toMatchObject({
            ok: false, reason: AGENT_TOOL_REASONS.chatMismatch, message: expect.stringContaining('No chat is open'),
        });
    });

    it('compares TauriTavern chat references by kind and identity', () => {
        expect(sameChatRef(character, { ...character })).toBe(true);
        expect(sameChatRef(character, { ...character, fileName: 'Other' })).toBe(false);
        expect(sameChatRef({ kind: 'group', chatId: 'g1' }, { kind: 'group', chatId: 'g1' })).toBe(true);
        expect(sameChatRef({ kind: 'group', chatId: 'g1' }, { kind: 'group', chatId: 'g2' })).toBe(false);
        expect(sameChatRef({ kind: 'group' }, { kind: 'group' })).toBe(false);
        expect(sameChatRef(character, { kind: 'group', chatId: 'Mira' })).toBe(false);
        expect(sameChatRef(null, character)).toBe(false);
        expect(sameChatRef(character, undefined)).toBe(false);
    });
});
