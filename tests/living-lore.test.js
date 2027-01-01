/**
 * The living lorebook's runs and answers (src/features/living-lore/living-lore.js), with its real rules, prompt and
 * record, and SillyTavern, EventBase's reads and LoreBase's connection
 * mocked as they behave.
 *
 * Names are made up and match no story.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({
    settings: {}, chatId: 'chat-1', metadata: {}, chat: [], books: {}, chatBooks: [], events: [], ask: null, handlers: new Set(), isYes: true,
    connection: { ok: true }, entityLoreBook: '', bookSaves: 0, jevConnection: null, askJev: null, groupId: null,
}));
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: vi.fn(), error: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), domain: vi.fn(), enabled: () => false } }));
vi.mock('../src/sillytavern/chat.js', () => ({
    getContext: () => ({ name1: 'Wren', name2: 'Brann', groupId: host.groupId, chat: host.chat, chatMetadata: host.metadata }), getCurrentChatId: () => host.chatId,
    saveChatMetadataField: vi.fn(async (key, value) => { host.metadata[key] = structuredClone(value); }),
}));
vi.mock('../src/sillytavern/events.js', () => ({
    event_types: { CHAT_CHANGED: 'chat_id_changed' },
    eventSource: { on: (_name, handler) => host.handlers.add(handler), removeListener: (_name, handler) => host.handlers.delete(handler) },
}));
vi.mock('../src/sillytavern/popup.js', () => ({ confirmPopup: vi.fn(async () => host.isYes) }));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: { get vecttauri() { return host.settings; } } }));
// The real thinking-block reader (withoutThinking), without loading the host modules the LLM provider needs.
vi.mock('../src/features/llm-provider/index.js', async () => {
    const parser = await vi.importActual('../src/features/llm-provider/llm-provider-call.js');
    return { withoutThinking: parser.withoutThinking };
});
vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../src/shared/toast.js', () => ({ toast: { info: vi.fn(), warning: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock('../src/shared/model-config-notifier.js', async importOriginal => ({ ...(await importOriginal()), notifyInvalidModel: vi.fn() }));
vi.mock('../src/features/entity-lore/index.js', () => ({ entityLoreBookNameOf: () => host.entityLoreBook }));
vi.mock('../src/features/eventbase/index.js', async () => ({
    holdsName: (await import('../src/features/eventbase/story-arc-entity-core.js')).holdsName,
    inTimelineOrder: events => [...events].sort((a, b) => a.timeline_sort_key - b.timeline_sort_key),
    sourceMessageHashes: message => [message.mes],
    formatStoryLine: event => `- #${event.source_window_end}: ${event.text}`,
    collectionInUse: () => ({ collection: { collectionId: 'harbor', registryKey: 'qdrant:harbor' } }),
    readEntityMerges: () => host.merges,
    readChatStoryEvents: vi.fn(async () => (host.events.length ? { collectionId: 'harbor', registryKey: 'qdrant:harbor', events: host.events } : { problem: 'This chat has no stored events yet.' })),
}));
vi.mock('../src/features/lorebase/index.js', async () => ({
    THINKING_TOKEN_ALLOWANCE: 8000,
    INPUT_FILTER_REFUSAL: 'input_filter_refusal',
    JEV_PROFILE_SETTING: 'lorebase_jev_connection_profile_id',
    resolveJevConnection: () => host.jevConnection,
    askJevInTurn: (...args) => host.askJev(...args),
    askTextOnLoreBase: () => (...args) => host.ask(...args),
    chatBookNames: () => host.chatBooks,
    estimatedTokens: vi.fn(text => text.length),
    loadBookEntries: vi.fn(async (bookName) => {
        if (host.books[bookName] instanceof Error) throw host.books[bookName];
        return structuredClone(Object.values(host.books[bookName] ?? {}));
    }),
    resolveLoreBaseLlmConfig: () => host.connection,
    withoutDecoratorLines: (await import('../src/features/lorebase/lorebase-decorators-core.js')).withoutDecoratorLines,
}));

const { confirmPopup } = await import('../src/sillytavern/popup.js');
const { toast } = await import('../src/shared/toast.js');
const { notifyInvalidModel } = await import('../src/shared/model-config-notifier.js');
const { readChatStoryEvents } = await import('../src/features/eventbase/index.js');
const { estimatedTokens } = await import('../src/features/lorebase/index.js');
const { LIVING_LORE_KEY } = await import('../src/shared/living-lore-core.js');
const {
    acceptLivingUpdate, applyWaitingUpdates, checkLivingEvidence, checkLivingEvidenceSoon, checkLivingLoreAfterEventBase, checkLivingLoreNow, livingLoreStatus, livingLoreDecider, lockLivingEntry, onLivingLoreChange, readLivingLore,
    rejectLivingUpdate, stopLivingLore, undoLivingUpdate,
} = await import('../src/features/living-lore/living-lore.js');

const ALIVE = 'King Aldric rules the harbor.\nHe is kind.';
const answer = (edits) => JSON.stringify({ edits });
const DEATH = answer([{ find: 'King Aldric rules the harbor.', replace: 'King Aldric is dead.', events: [1], why: 'He was killed.' }]);
const naming = (name, count) => Array.from({ length: count }, (_, index) => ({
    event_id: `${name}-${index}`, text: `${name} acted, part ${index + 1}.`, created_at: 100 + index, timeline_sort_key: index, source_window_start: index, source_window_end: index, source_message_hashes: [`line ${index}`],
}));
const settle = async () => { for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => { setTimeout(resolve, 0); }); };
const runAfterEventBase = async (run = { collectionId: 'harbor', eventsAdded: 2 }) => { checkLivingLoreAfterEventBase(run); await settle(); };
const rowOf = async (uid = 1) => (await readLivingLore()).rows.find(row => row.uid === uid);

beforeEach(() => {
    vi.clearAllMocks();
    stopLivingLore();
    Object.assign(host, {
        settings: { living_lore_enabled: true, vector_backend: 'qdrant' }, chatId: 'chat-1', metadata: {}, isYes: true, connection: { ok: true }, entityLoreBook: '', merges: {},
        chat: Array.from({ length: 40 }, (_, index) => ({ mes: `line ${index}`, send_date: `day ${index}`, is_user: index % 2 === 0, name: index % 2 === 0 ? 'Wren' : 'Narrator' })),
        books: { Harbor: { 1: { uid: 1, comment: 'King Aldric', key: ['Aldric'], content: ALIVE } } }, chatBooks: ['Harbor'],
        events: naming('Aldric', 12), ask: vi.fn(async () => DEATH), groupId: null, jevConnection: { ok: true, profileName: 'Jev' }, askJev: vi.fn(async () => { throw new Error('not to be asked'); }),
    });
    host.handlers.clear();
});

describe('after an EventBase run', () => {
    it('proposes the update of an entry enough new events name when asked to ask first, with one call, and writes no lorebook', async () => {
        host.settings.living_lore_asks_first = true;
        await runAfterEventBase();
        expect(host.ask).toHaveBeenCalledTimes(1);
        const row = await rowOf();
        expect(row).toMatchObject({ state: 'to_review', text: ALIVE, proposal: { text: 'King Aldric is dead.\nHe is kind.' } });
        expect(row.proposal.changes).toEqual([{ before: 'King Aldric rules the harbor.', after: 'King Aldric is dead.', why: 'He was killed.', events: ['Aldric acted, part 1.'] }]);
        expect(host.books.Harbor[1].content).toBe(ALIVE);
        expect(toast.info).toHaveBeenCalledTimes(1);
        await runAfterEventBase();
        expect(host.ask).toHaveBeenCalledTimes(1);
    });

    it('applies it at once by itself, asking nothing, and reads on from the updated text', async () => {
        await runAfterEventBase();
        expect(host.books.Harbor[1].content).toBe(ALIVE);
        expect(await rowOf()).toMatchObject({ state: 'followed', isUpdated: true, newEventCount: 0, text: 'King Aldric is dead.\nHe is kind.' });
        host.events = [...host.events, ...naming('Aldric', 24).slice(12)];
        host.ask = vi.fn(async () => answer([]));
        await runAfterEventBase();
        expect(host.ask.mock.calls[0][0][1].content).toContain('King Aldric is dead.');
        expect(await rowOf()).toMatchObject({ newEventCount: 0, isUpdated: true });
    });

    it('takes the final answer after the model\'s thinking, not a draft written there', async () => {
        host.ask = vi.fn(async () => `<think>Maybe ${DEATH}. No, nothing lasting changed.</think>\n[]`);
        await runAfterEventBase();
        expect(host.books.Harbor[1].content).toBe(ALIVE);
        expect(await rowOf()).toMatchObject({ state: 'followed', isUpdated: false, text: ALIVE, newEventCount: 0 });
    });

    it('applies a bare list the model answers after its thinking', async () => {
        const edits = [{ find: 'King Aldric rules the harbor.', replace: 'King Aldric is dead.', events: [1], why: 'He was killed.' }];
        host.ask = vi.fn(async () => `<think>Maybe ${answer([{ find: 'He is kind.', replace: 'He is cruel.', events: [1], why: 'Draft.' }])}</think>\n${JSON.stringify(edits)}`);
        await runAfterEventBase();
        expect(await rowOf()).toMatchObject({ state: 'followed', isUpdated: true, text: 'King Aldric is dead.\nHe is kind.' });
    });

    it.each([
        ['no event added', () => ({ collectionId: 'harbor', eventsAdded: 0 })],
        ["another chat's collection", () => ({ collectionId: 'other', eventsAdded: 2 })],
        ['the living lorebook off', () => { host.settings.living_lore_enabled = false; }],
        ['VectTauri off', () => { host.settings.enabled = false; }],
        ['no Qdrant', () => { host.settings.vector_backend = 'standard'; }],
        ['no model', () => { host.connection = { ok: false, problem: 'No model.' }; }],
    ])('asks nothing with %s', async (_, change) => {
        await runAfterEventBase(change() ?? undefined);
        expect(host.ask).not.toHaveBeenCalled();
    });

    it("asks nothing about the persona's entry, a disabled one, a locked one, or Entity-Lore's own", async () => {
        host.books = {
            Harbor: {
                1: { uid: 1, comment: 'Wren', key: ['Aldric'], content: 'The hero.' },
                2: { uid: 2, comment: 'King Aldric', key: ['Aldric'], content: ALIVE, disable: true },
                3: { uid: 3, comment: 'Aldric', key: [], content: ALIVE },
            },
            NPCs: { 1: { uid: 1, comment: 'Aldric', key: [], content: ALIVE } },
        };
        host.chatBooks = ['Harbor', 'NPCs'];
        host.entityLoreBook = 'NPCs';
        await lockLivingEntry(await rowOf(3), true);
        await runAfterEventBase();
        expect(host.ask).not.toHaveBeenCalled();
        expect((await readLivingLore()).rows.map(row => [row.bookName, row.uid, row.state])).toEqual([['Harbor', 1, 'skipped'], ['Harbor', 3, 'locked']]);
    });

    it("follows the persona's entry when asked to, and keeps its updates while the option is off", async () => {
        host.settings.living_lore_follow_persona = true;
        host.books = { Harbor: { 1: { uid: 1, comment: 'Wren', key: ['Aldric'], content: 'The hero.' } } };
        host.ask = vi.fn(async () => answer([{ find: 'The hero.', replace: 'The hero is dead.', events: [1], why: 'He was killed.' }]));
        await runAfterEventBase();
        expect(host.ask).toHaveBeenCalledTimes(1);
        expect(await rowOf(1)).toMatchObject({ state: 'followed', isUpdated: true, text: 'The hero is dead.' });
        host.settings.living_lore_follow_persona = false;
        expect(await rowOf(1)).toMatchObject({ state: 'skipped', skipReason: 'persona', isUpdated: false, text: 'The hero.' });
        expect(host.metadata[LIVING_LORE_KEY].entries[Object.keys(host.metadata[LIVING_LORE_KEY].entries)[0]].versions).toHaveLength(1);
    });

    it('knows a persona the user played under earlier in the chat', async () => {
        host.chat[0].name = 'Aldric';
        await runAfterEventBase();
        expect(host.ask).not.toHaveBeenCalled();
    });

    it("treats an entry named only by a merged persona name as the persona's in the card and in an answer", async () => {
        host.settings.living_lore_follow_persona = true;
        await runAfterEventBase();
        expect((await rowOf()).isUpdated).toBe(true);
        host.settings.living_lore_follow_persona = false;
        host.merges = { Wren: ['Aldric'] };
        const row = await rowOf();
        expect(row).toMatchObject({ state: 'skipped', skipReason: 'persona', text: ALIVE, isUpdated: false });
        expect(await undoLivingUpdate(row)).toEqual({ problem: null });
        expect((await rowOf()).isUpdated).toBe(false);
        expect(Object.values(host.metadata[LIVING_LORE_KEY].entries).flatMap(entry => entry.versions)).toEqual([]);
    });

    it("drops an answer for an entry that became the persona's through a merge while its model wrote it", async () => {
        host.settings.living_lore_follow_persona = true;
        host.ask = vi.fn(async () => {
            host.settings.living_lore_follow_persona = false;
            host.merges = { Wren: ['Aldric'] };
            return DEATH;
        });
        await runAfterEventBase();
        expect(await rowOf()).toMatchObject({ state: 'skipped', skipReason: 'persona', text: ALIVE, isUpdated: false });
        expect(Object.values(host.metadata[LIVING_LORE_KEY]?.entries ?? {}).flatMap(entry => entry.versions)).toEqual([]);
    });

    it('checks five entries at most, the others at the next run', async () => {
        host.books.Harbor = Object.fromEntries(Array.from({ length: 7 }, (_, uid) => [uid, { uid, comment: `Place ${uid}`, key: ['Aldric'], content: ALIVE }]));
        host.ask = vi.fn(async () => answer([]));
        await runAfterEventBase();
        expect(host.ask).toHaveBeenCalledTimes(5);
        await runAfterEventBase();
        expect(host.ask).toHaveBeenCalledTimes(7);
    });

    it('reads a long story in parts, the oldest first, and goes on from there', async () => {
        host.events = naming('Aldric', 12).map(event => ({ ...event, text: `${event.text} ${'x'.repeat(5000)}` }));
        host.ask = vi.fn(async () => answer([]));
        await runAfterEventBase();
        expect(host.ask.mock.calls[0][0][1].content).toContain('part 1.');
        expect(host.ask.mock.calls[0][0][1].content).not.toContain('part 12.');
        const { newEventCount } = await rowOf();
        expect(newEventCount).toBeGreaterThan(0);
        expect(newEventCount).toBeLessThan(12);
    });

    it('keeps the decorator lines that open an entry, and does not show them', async () => {
        host.books.Harbor[1].content = `@@activate\n${ALIVE}`;
        await runAfterEventBase();
        expect(host.ask.mock.calls[0][0][1].content).not.toContain('@@activate');
        expect((await rowOf()).text).toBe('@@activate\nKing Aldric is dead.\nHe is kind.');
    });

    it('goes on without a lorebook that cannot be read', async () => {
        host.books.Broken = new Error('gone');
        host.chatBooks = ['Broken', 'Harbor'];
        await runAfterEventBase();
        expect((await rowOf()).isUpdated).toBe(true);
    });
});

describe('an answer that cannot be used', () => {
    it.each([
        ['an invented passage', answer([{ find: 'Queen Mab', replace: 'x', events: [1] }])],
        ['no JSON', 'The king is dead, long live the king.'],
    ])('changes nothing for %s, and the entry waits for more events', async (_, text) => {
        host.ask = vi.fn(async () => text);
        await runAfterEventBase();
        expect(await rowOf()).toMatchObject({ state: 'followed', newEventCount: 12, proposal: null, isUpdated: false });
        await runAfterEventBase();
        expect(host.ask).toHaveBeenCalledTimes(1);
        expect(livingLoreStatus().text).toContain('1 failed');
    });

    it('leaves the entry due after a call that failed', async () => {
        host.ask = vi.fn(async () => { throw new Error('offline'); });
        await runAfterEventBase();
        expect((await rowOf()).state).toBe('due');
    });

    it.each([['code', { code: 'invalid_model_config' }], ['kind', { kind: 'model_config' }]])('stops at a model the provider refuses (%s), and says so', async (_, marker) => {
        host.books.Harbor = Object.fromEntries(Array.from({ length: 5 }, (_, uid) => [uid, { uid, comment: `Place ${uid}`, key: ['Aldric'], content: ALIVE }]));
        host.ask = vi.fn(async () => { throw Object.assign(new Error('no such model'), marker); });
        await runAfterEventBase();
        expect(notifyInvalidModel).toHaveBeenCalledTimes(1);
        expect(host.ask.mock.calls.length).toBeLessThan(5);
    });

    // Bug LIV-R1: a call that spent Living lore's fixed token budget threw a model_config error with
    // isTokenLimitSpent, which raised the configuration popup and ended the run; the entry is a failed entry instead,
    // the others are still checked, and no popup points at a token setting Living lore does not have.
    it('counts an entry whose model spent its whole token limit as failed and goes on, without the configuration popup', async () => {
        host.books.Harbor = {
            1: { uid: 1, comment: 'King Aldric', key: ['Aldric'], content: ALIVE },
            2: { uid: 2, comment: 'Queen Aldric', key: ['Aldric'], content: ALIVE },
        };
        let calls = 0;
        host.ask = vi.fn(async () => {
            calls += 1;
            if (calls === 1) {
                throw Object.assign(
                    new Error('Living lorebook: model "harbor-model" used its entire 11000-token limit without answering (finish_reason "length") — spending all of them before the answer began. Raise the Living lorebook token limit, or pick a model that does not think before replying.'),
                    { kind: 'model_config', isTokenLimitSpent: true },
                );
            }
            return DEATH;
        });
        await runAfterEventBase();
        expect(host.ask).toHaveBeenCalledTimes(2);
        expect(notifyInvalidModel).not.toHaveBeenCalled();
        expect(await rowOf(1)).toMatchObject({ state: 'due', isUpdated: false });
        expect(await rowOf(2)).toMatchObject({ state: 'followed', isUpdated: true });
        expect(livingLoreStatus().text).toBe('Last check: 2 entries. 1 updated, 1 failed, see the console.');
    });
});

describe('what happens while the model answers', () => {
    const answeringAfter = async (change) => {
        const held = [];
        host.ask = vi.fn(() => new Promise((resolve) => { held.push(resolve); }));
        checkLivingLoreAfterEventBase({ collectionId: 'harbor', eventsAdded: 2 });
        await vi.waitFor(() => expect(host.ask).toHaveBeenCalled());
        await change();
        for (const release of held) release(DEATH);
        await settle();
    };

    it('writes nothing in the chat opened meanwhile, nor in the one left', async () => {
        const left = host.metadata;
        await answeringAfter(() => {
            host.chatId = 'chat-2';
            host.metadata = {};
            for (const handler of [...host.handlers]) handler();
        });
        expect([left, host.metadata]).toEqual([{}, {}]);
    });

    it.each([
        ['the user edits the entry', () => { host.books.Harbor[1].content = 'Rewritten by hand.'; }],
        ['the user deletes it', () => { delete host.books.Harbor[1]; }],
        ['the user locks it', async () => lockLivingEntry(await rowOf(), true)],
        ['the user presses Stop', () => stopLivingLore()],
        ['the user turns it off', () => { host.settings.living_lore_enabled = false; }],
    ])('drops the answer when %s', async (_, change) => {
        await answeringAfter(change);
        expect(Object.values(host.metadata[LIVING_LORE_KEY]?.entries ?? {}).flatMap(entry => entry.versions)).toEqual([]);
    });

    it('drops the answers resting on messages deleted meanwhile, those still waiting their turn too', async () => {
        host.books.Harbor = Object.fromEntries(Array.from({ length: 5 }, (_, uid) => [uid, { uid, comment: `Place ${uid}`, key: ['Aldric'], content: ALIVE }]));
        await answeringAfter(() => {
            host.chat = host.chat.slice(0, 5);
            host.ask.mockResolvedValue(DEATH);
        });
        expect((await readLivingLore()).rows.map(row => row.text)).toEqual(Array(5).fill(ALIVE));
        expect(host.ask).toHaveBeenCalledTimes(3);
    });

    it('sends no further request once it is turned off', async () => {
        host.books.Harbor = Object.fromEntries(Array.from({ length: 5 }, (_, uid) => [uid, { uid, comment: `Place ${uid}`, key: ['Aldric'], content: ALIVE }]));
        await answeringAfter(() => {
            host.settings.enabled = false;
            host.ask.mockResolvedValue(DEATH);
        });
        expect(host.ask).toHaveBeenCalledTimes(3);
    });

    it('checks once more for the EventBase run that ended meanwhile', async () => {
        await answeringAfter(() => {
            host.books.Harbor[2] = { uid: 2, comment: 'Aldric Keep', key: ['Aldric'], content: ALIVE };
            checkLivingLoreAfterEventBase({ collectionId: 'harbor', eventsAdded: 1 });
            host.ask.mockResolvedValue(DEATH);
        });
        expect((await rowOf(2)).isUpdated).toBe(true);
    });
});

describe('events of earlier messages, read late', () => {
    // The king's death at message 30, then the events of messages 0 to 9, read after it.
    beforeEach(async () => {
        host.events = naming('Aldric', 40).slice(20, 31);
        await runAfterEventBase();
        host.events = [...host.events, ...naming('Aldric', 10).map(event => ({ ...event, event_id: `late-${event.event_id}`, created_at: 500 }))];
        host.ask = vi.fn(async () => answer([{ find: 'He is kind.', replace: 'He is kind and loves pears.', events: [1], why: 'x' }]));
        await runAfterEventBase();
    });

    it('are shown to the model as earlier than what the entry tells', () => {
        const { content } = host.ask.mock.calls[0][0][1];
        expect(content).toMatch(/Earlier events[^\n]*:\n1\. Aldric acted, part 1\./);
        expect(content).not.toContain('New events');
    });

    it('make an update that goes with the one it was made on, in a branch cut between the two', async () => {
        expect((await rowOf()).text).toBe('King Aldric is dead.\nHe is kind and loves pears.');
        host.chat = host.chat.slice(0, 13);
        expect((await rowOf()).text).toBe(ALIVE);
    });
});

describe('what the events say of themselves', () => {
    it('shows the model who knows a secret, and never a rumour', async () => {
        host.events = naming('Aldric', 12).with(0, { ...naming('Aldric', 1)[0], text: 'Aldric is said to be a ghost.', state_basis: 'report' })
            .with(1, { ...naming('Aldric', 2)[1], informed_characters: ['Mira'] });
        await checkLivingLoreNow();
        const { content } = host.ask.mock.calls[0][0][1];
        expect(content).not.toContain('ghost');
        expect(content).toContain('Aldric acted, part 2. [known only to Mira]');
    });

    it('checks an entry at once for a death', async () => {
        host.events = [{ ...naming('Aldric', 1)[0], event_type: 'death' }];
        await runAfterEventBase();
        expect(await rowOf()).toMatchObject({ isUpdated: true });
    });

    it('counts the events of every name merged with the entry\'s, the persona\'s too', async () => {
        host.events = naming('Harbor King', 12);
        host.merges = { Aldric: ['Harbor King'] };
        await runAfterEventBase();
        expect((await rowOf()).isUpdated).toBe(true);
        expect(host.ask.mock.calls[0][0][1].content).toContain('These names are one and the same: Aldric, Harbor King.');
        host.merges = { Wren: ['Aldric'] };
        expect((await rowOf()).state).toBe('skipped');
    });
});

describe('with a Jev profile', () => {
    const CROWN = { find: '', replace: 'Ysolde wears his crown.', events: [2], why: 'She was crowned.' };
    /** Jev answering `worth` before the writing, and `changes` after it: each question by name, 0 for the others. */
    const jevSays = (worth, changes = {}) => {
        host.askJev = vi.fn(async (_jev, _state, questions) => ({
            yes: Object.fromEntries(Object.keys(questions).map(name => [name, ('all' in questions ? worth : changes)[name] ?? 0])),
        }));
    };
    beforeEach(() => { host.settings.lorebase_jev_connection_profile_id = 'p-jev'; });

    it('asks the writing model nothing when Jev sees nothing to change, and counts the events as read', async () => {
        jevSays({});
        await runAfterEventBase();
        expect(host.askJev).toHaveBeenCalledTimes(1);
        expect(host.askJev.mock.calls[0][1]).toContain(ALIVE);
        expect(host.ask).not.toHaveBeenCalled();
        expect(await rowOf()).toMatchObject({ isUpdated: false, newEventCount: 0, state: 'followed' });
        expect(livingLoreStatus().text).toBe('Last check: 1 entry. 1 unchanged.');
    });

    it('sends the update Jev finds proven', async () => {
        jevSays({ n1: 0.9 }, { proven1: 0.9 });
        await runAfterEventBase();
        expect(host.askJev).toHaveBeenCalledTimes(2);
        expect((await rowOf()).text).toBe('King Aldric is dead.\nHe is kind.');
    });

    it('leaves out the line Jev finds unproven, whose events then prove nothing', async () => {
        host.ask = vi.fn(async () => answer([{ find: 'x', replace: 'x', events: [3], why: '' }, ...JSON.parse(DEATH).edits, CROWN]));
        jevSays({ all: 0.9 }, { proven1: 0.8 });
        await runAfterEventBase();
        const { text, version } = await rowOf();
        expect(text).toBe('King Aldric is dead.\nHe is kind.');
        expect(version.changes).toHaveLength(1);
        expect(version.evidence.map(({ id }) => id)).toEqual(['Aldric-0']);
    });

    it('takes nothing when a correction is unproven, as the crown would then have two heads', async () => {
        host.ask = vi.fn(async () => answer([...JSON.parse(DEATH).edits, CROWN]));
        jevSays({ all: 0.9 }, { proven2: 0.8 });
        await runAfterEventBase();
        expect(await rowOf()).toMatchObject({ text: ALIVE, isUpdated: false });
    });

    it('goes on to the next part of a long story when Jev refuses what the first part gave', async () => {
        host.events = naming('Aldric', 12).map((event, index) => (index < 10 ? { ...event, text: `Aldric ${'x'.repeat(4000)}` } : event));
        jevSays({ all: 0.9 });
        await runAfterEventBase();
        const { newEventCount } = await rowOf();
        expect(newEventCount).toBeGreaterThan(0);
        expect(newEventCount).toBeLessThan(12);
        expect(livingLoreStatus().text).toContain('1 refused by Jev');
    });

    it('reads no more of events in any script than Jev can be sent', async () => {
        estimatedTokens.mockReturnValue(1);
        host.events = naming('Aldric', 20).map(event => ({ ...event, text: `Aldric ${'ж'.repeat(30000)}` }));
        jevSays({});
        await runAfterEventBase();
        estimatedTokens.mockImplementation(text => text.length);
        expect(host.askJev.mock.calls[0][1].length).toBeLessThan(200000);
        expect((await rowOf()).newEventCount).toBeGreaterThan(0);
    });

    it('tells Jev and the writing model who {{user}} and {{char}} are, {{char}} but in a group', async () => {
        host.books.Harbor[1].content = `${ALIVE} He serves {{user}} and {{char}}.`;
        jevSays({ all: 0.9 });
        await runAfterEventBase();
        for (const text of [host.askJev.mock.calls[0][1], host.ask.mock.calls[0][0][1].content]) expect(text).toContain('In the entry, {{user}} is Wren.\nIn the entry, {{char}} is Brann.');
        Object.assign(host, { groupId: 'g1', metadata: {} });
        await runAfterEventBase();
        expect(host.askJev.mock.calls.at(-1)[1]).not.toContain('Brann');
    });

    it('changes nothing when Jev finds no change proven, and reads the same events again once more come', async () => {
        jevSays({ all: 0.9 }, { proven1: 0.9, lost1: 0.8 });
        await runAfterEventBase();
        expect(await rowOf()).toMatchObject({ isUpdated: false, newEventCount: 12, state: 'followed' });
        expect(livingLoreStatus().text).toBe('Last check: 1 entry. 1 refused by Jev.');
        await runAfterEventBase();
        expect(host.ask).toHaveBeenCalledTimes(1);
        host.events = naming('Aldric', 22);
        await runAfterEventBase();
        expect(host.ask).toHaveBeenCalledTimes(2);
    });

    it('has a death written whatever Jev says before, but checked after', async () => {
        host.events = [{ ...naming('Aldric', 1)[0], event_type: 'death' }];
        jevSays({}, { proven1: 0.1 });
        await runAfterEventBase();
        expect(host.askJev).toHaveBeenCalledTimes(2);
        expect((await rowOf()).isUpdated).toBe(false);
        host.metadata = {};
        jevSays({}, { proven1: 0.9 });
        await runAfterEventBase();
        expect((await rowOf()).isUpdated).toBe(true);
    });

    it.each([['before the writing', 0, 0], ['after it', 1, 1]])('changes nothing when Jev fails %s, and leaves the entry due', async (_, answersFirst, writings) => {
        let calls = 0;
        host.askJev = vi.fn(async () => {
            calls += 1;
            if (calls > answersFirst) throw new Error('HTTP 502');
            return { yes: { all: 0.9 } };
        });
        await runAfterEventBase();
        expect(host.ask).toHaveBeenCalledTimes(writings);
        expect(await rowOf()).toMatchObject({ isUpdated: false, state: 'due' });
        expect(livingLoreStatus().text).toBe('Last check: 1 entry. 1 failed, see the console. Jev could not answer.');
    });

    const manyEntries = () => {
        host.books.Harbor = Object.fromEntries(Array.from({ length: 12 }, (_, uid) => [uid, { uid, comment: 'King Aldric', key: ['Aldric'], content: ALIVE }]));
    };
    it.each([[2, 12], [3, 0]])('goes on after %i failures of Jev in a run, or not: the last entry is reached or never asked about', async (failures, asked) => {
        manyEntries();
        let calls = 0;
        host.askJev = vi.fn(async (_jev, _state, questions) => {
            calls += 1;
            if (calls <= failures) throw new Error('HTTP 502');
            // Slower than a failure, so those come first.
            await new Promise((resolve) => { setTimeout(resolve, 1); });
            return { yes: Object.fromEntries(Object.keys(questions).map(name => [name, 0])) };
        });
        await checkLivingLoreNow();
        expect(host.ask).not.toHaveBeenCalled();
        expect((await readLivingLore()).rows.filter(row => row.newEventCount === 0)).toHaveLength(asked && asked - failures);
        expect(livingLoreStatus().text).toContain('Jev could not answer.');
    });

    it("goes on without Jev for what Google's filter blocks", async () => {
        host.askJev = vi.fn(async () => { throw Object.assign(new Error('blocked'), { kind: 'input_filter_refusal' }); });
        manyEntries();
        await checkLivingLoreNow();
        expect((await readLivingLore()).rows.every(row => row.isUpdated)).toBe(true);
        expect(host.askJev).toHaveBeenCalledTimes(24);
        expect(livingLoreStatus().text).not.toContain('Jev');
    });

    it('asks for nothing more once stopped while Jev answers', async () => {
        host.askJev = vi.fn(async () => { stopLivingLore(); return { yes: { all: 1 } }; });
        await runAfterEventBase();
        expect(host.ask).not.toHaveBeenCalled();
        expect((await rowOf()).isUpdated).toBe(false);
    });

    it('says who decides, and works as before with a profile that cannot be used', async () => {
        expect(livingLoreDecider()).toBe('Jev checks each update, on the profile "Jev".');
        host.jevConnection = { ok: false, problem: "Jev's profile is gone." };
        expect(livingLoreDecider()).toBe("Jev doesn't check the updates: Jev's profile is gone.");
        await runAfterEventBase();
        expect(host.askJev).not.toHaveBeenCalled();
        expect((await rowOf()).isUpdated).toBe(true);
        host.settings.lorebase_jev_connection_profile_id = '';
        expect(livingLoreDecider()).toContain('Choose a Jev profile');
    });

    it('tells Check now\'s question what is asked of each', async () => {
        jevSays({});
        await checkLivingLoreNow();
        expect(confirmPopup.mock.calls[0][0][0].text).toContain('Jev');
        host.metadata = {};
        host.jevConnection = { ok: false, problem: 'x' };
        await checkLivingLoreNow();
        expect(confirmPopup.mock.calls[1][0][0].text).not.toContain('Jev');
    });
});

describe('an event deleted or corrected by the user', () => {
    beforeEach(() => runAfterEventBase());

    it('takes the update it proved away at once, with no request', async () => {
        const listener = vi.fn();
        const stop = onLivingLoreChange(listener);
        expect((await rowOf()).isUpdated).toBe(true);
        host.events = host.events.slice(1);
        await checkLivingEvidence('harbor');
        stop();
        expect(listener).toHaveBeenCalledTimes(1);
        expect(host.metadata[LIVING_LORE_KEY].entries[Object.keys(host.metadata[LIVING_LORE_KEY].entries)[0]].versions[0].isUnfounded).toBe(true);
        expect((await rowOf()).text).toBe(ALIVE);
        expect(host.ask).toHaveBeenCalledTimes(1);
    });

    it('has the entry read again from the events that stand, at the next run', async () => {
        host.events = host.events.with(0, { ...host.events[0], text: 'Aldric was wounded.', edited_at: 900 });
        host.ask = vi.fn(async () => answer([{ find: 'He is kind.', replace: 'He is wounded.', events: [1], why: 'x' }]));
        await runAfterEventBase();
        expect(host.ask.mock.calls[0][0][1].content).toContain(ALIVE);
        expect((await rowOf()).text).toBe('King Aldric rules the harbor.\nHe is wounded.');
        await runAfterEventBase();
        expect(host.ask).toHaveBeenCalledTimes(1);
    });

    it('is heard of once for several events gone together, whatever else goes in another collection', async () => {
        host.events = host.events.slice(1);
        readChatStoryEvents.mockClear();
        for (const collection of ['harbor', 'harbor', 'other']) checkLivingEvidenceSoon(collection);
        await vi.waitFor(() => expect(Object.values(host.metadata[LIVING_LORE_KEY].entries)[0].versions[0].isUnfounded).toBe(true));
        expect(readChatStoryEvents).toHaveBeenCalledTimes(1);
    });

    it('changes nothing for another collection, or an event that proved nothing', async () => {
        const saved = structuredClone(host.metadata);
        host.events = host.events.slice(0, 11);
        await checkLivingEvidence('harbor');
        host.events = [];
        await checkLivingEvidence('other');
        expect(host.metadata).toEqual(saved);
    });
});

describe('an update still waiting once the user is no longer asked', () => {
    const waiting = async () => {
        host.settings.living_lore_asks_first = true;
        await runAfterEventBase();
        expect((await rowOf()).state).toBe('to_review');
    };

    it('goes in as soon as it is told to, and not while the user is still asked', async () => {
        await waiting();
        await applyWaitingUpdates();
        expect((await rowOf()).state).toBe('to_review');
        host.settings.living_lore_asks_first = false;
        await applyWaitingUpdates();
        expect(await rowOf()).toMatchObject({ isUpdated: true, proposal: null, text: 'King Aldric is dead.\nHe is kind.' });
        expect(host.ask).toHaveBeenCalledTimes(1);
    });

    it('goes in at the next run, which reads the entry on from it', async () => {
        await waiting();
        host.settings.living_lore_asks_first = false;
        host.events = [...host.events, ...naming('Aldric', 24).slice(12)];
        host.ask = vi.fn(async () => answer([]));
        await runAfterEventBase();
        expect(host.ask.mock.calls[0][0][1].content).toContain('King Aldric is dead.');
        expect(await rowOf()).toMatchObject({ isUpdated: true, newEventCount: 0 });
    });
});

describe("the user's answer", () => {
    beforeEach(() => {
        host.settings.living_lore_asks_first = true;
        return runAfterEventBase();
    });

    it('accepted: this chat sends the update; undone: the original again, not proposed anew', async () => {
        expect(await acceptLivingUpdate(await rowOf())).toEqual({ problem: null });
        expect(await rowOf()).toMatchObject({ text: 'King Aldric is dead.\nHe is kind.', isUpdated: true });
        expect(await undoLivingUpdate(await rowOf())).toEqual({ problem: null });
        expect(await rowOf()).toMatchObject({ text: ALIVE, isUpdated: false, newEventCount: 0 });
    });

    it('rejected: nothing changes and the same events ask nothing again', async () => {
        expect(await rejectLivingUpdate(await rowOf())).toEqual({ problem: null });
        expect(await rowOf()).toMatchObject({ state: 'followed', text: ALIVE, newEventCount: 0 });
        await runAfterEventBase();
        expect(host.ask).toHaveBeenCalledTimes(1);
    });

    it('is refused, with why, when the entry was edited since', async () => {
        const shown = await rowOf();
        host.books.Harbor[1].content = 'Rewritten by hand.';
        expect((await acceptLivingUpdate(shown)).problem).toEqual(expect.any(String));
        delete host.books.Harbor[1];
        expect((await acceptLivingUpdate(shown)).problem).toEqual(expect.any(String));
    });

    it('goes to the update shown alone: a second Undo click takes nothing more back', async () => {
        await acceptLivingUpdate(await rowOf());
        host.events = [...host.events, ...naming('Aldric', 24).slice(12)];
        host.ask = vi.fn(async () => answer([{ find: 'He is kind.', replace: 'He was kind.', events: [1], why: 'x' }]));
        await runAfterEventBase();
        await acceptLivingUpdate(await rowOf());
        const shown = await rowOf();
        expect(shown.text).toContain('He was kind.');
        expect((await undoLivingUpdate(shown)).problem).toBeNull();
        expect((await undoLivingUpdate(shown)).problem).toEqual(expect.any(String));
        expect((await rowOf()).text).toBe('King Aldric is dead.\nHe is kind.');
    });

    it("goes to no other chat holding an update of its own, from a row of the chat before", async () => {
        const shown = await rowOf();
        host.chatId = 'chat-2';
        host.metadata = structuredClone(host.metadata);
        for (const answerIt of [acceptLivingUpdate, rejectLivingUpdate, row => lockLivingEntry(row, true)]) expect((await answerIt(shown)).problem).toEqual(expect.any(String));
        expect((await rowOf()).state).toBe('to_review');
    });

    it('goes to no other chat, opened while the lorebook was read', async () => {
        const answered = acceptLivingUpdate(await rowOf());
        host.chatId = 'chat-2';
        host.metadata = {};
        expect((await answered).problem).toEqual(expect.any(String));
        expect(host.metadata).toEqual({});
    });

    it('is told to those who listen', async () => {
        const listener = vi.fn();
        const stop = onLivingLoreChange(listener);
        await acceptLivingUpdate(await rowOf());
        expect(listener).toHaveBeenCalled();
        stop();
        listener.mockClear();
        await undoLivingUpdate(await rowOf());
        expect(listener).not.toHaveBeenCalled();
    });
});

describe('Check now', () => {
    it('asks first, naming how many calls, and checks every entry with a new event', async () => {
        host.events = naming('Aldric', 2);
        await checkLivingLoreNow();
        expect(JSON.stringify(confirmPopup.mock.calls[0][0])).toContain('1 entry');
        expect(confirmPopup.mock.calls[0][1]).toMatchObject({ isCostly: true });
        expect((await rowOf()).isUpdated).toBe(true);
    });

    it('asks nothing of the model after a no, or when nothing is new', async () => {
        host.isYes = false;
        expect(await checkLivingLoreNow()).toEqual({ problem: null });
        host.events = naming('Mira', 5);
        expect((await checkLivingLoreNow()).problem).toEqual(expect.any(String));
        expect(host.ask).not.toHaveBeenCalled();
    });

    it('asks again about an entry whose last answer could not be used', async () => {
        host.ask = vi.fn(async () => 'no JSON');
        await runAfterEventBase();
        host.ask = vi.fn(async () => DEATH);
        expect(await checkLivingLoreNow()).toEqual({ problem: null });
        expect((await rowOf()).isUpdated).toBe(true);
    });

    it('says why it cannot run', async () => {
        host.events = [];
        expect((await checkLivingLoreNow()).problem).toBe('This chat has no stored events yet.');
        host.settings.living_lore_enabled = false;
        expect((await checkLivingLoreNow()).problem).toEqual(expect.any(String));
    });
});

describe('the status line before any run', () => {
    it('shows no run when no chat is open, though both chat ids are undefined', async () => {
        // Fresh module: no run has happened yet, so the last run is null. TauriTavern's Extensions drawer mounts
        // the panel in that state, with getCurrentChatId() undefined; reading `lastRun.text` there broke mounting.
        vi.resetModules();
        host.chatId = undefined;
        const fresh = await import('../src/features/living-lore/living-lore.js');
        expect(fresh.livingLoreStatus()).toEqual({ isRunning: false, done: 0, total: 0, text: '' });
    });
});
