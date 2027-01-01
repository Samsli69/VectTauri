/**
 * LoreBase on each reply (src/features/lorebase/lorebase-reply.js, plan §5.5 to §5.9 of InternalProject/Vectfox/
 * plans/executed/lorebook-semantic-overhaul-passage-index.md): the generation interceptor's ask for a reply's lore runs the pick
 * only on replies (D8), a quiet-to-loud generation included, and only while LoreBase acts, a reply first settling
 * Vector Storage's World Info search with the user; reads the books SillyTavern loads that are locked to the chat or
 * character (D11); sends each call on LoreBase's connection as the trials sent them; goes on without the lore a failed
 * call could not get, with the toast for it (D14); says, once per chat and again when their number changes, which
 * selected entries a reply leaves out for not being ready, with no keys (D17) or no vectors from the embedding model set
 * now (§4.4 of lorebook-multi-vector.md); on a Jev choice searches above 100 entries and sends Jev's picks within the lore
 * budget (§5), a search failed on the embedding setup raising the sticky popup; on Accurate and Fast [Jev] asks Jev a
 * second time, about the best entries' parts, and sends the parts it rates high enough, or none of the entries when either
 * call fails (InternalProject/Vectfox/plans/lorebase-accurate-and-fast.md); on every choice passes over a pick as big as
 * SillyTavern's whole World Info budget; holds a reply's picks for the World Info scan that follows once the retrieval
 * beside them is done, where a generation with no pick sends no selected entry (§5.7, §6.8); hands each reply's outcome to
 * the tester, with what that scan reads (§5.10); and runs Try a pick, which answers why it picked nothing, a failed pick
 * worded for a try, and toasts nothing of its own (§5.10).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { oneSelectionRecord } from './lorebase-book-record.js';
import { uidRunsOf } from '../src/features/lorebase/lorebase-uid-runs-core.js';

const host = vi.hoisted(() => ({
    handlers: {},
    // Every listener of each event, in the order they were added: two follow GENERATION_AFTER_COMMANDS.
    listeners: {},
    context: null,
    chatId: 'chat-harbor',
    globalBooks: [],
    charLore: [],
    books: {},
    settings: { vecttauri: {} },
    connection: null,
    // Each wait for a turn on a model connection: the connection, and the signal that ends the wait.
    connectionQueueRuns: [],
    isWorldInfoSearchOn: false,
    // SillyTavern's World Info budget, in tokens.
    worldInfoBudgetTokens: 10000,
    // Every entry has keys but these ("book/uid"), and a read of the keys fails with this error when one is set.
    unkeyedUids: new Set(),
    keysReadError: null,
    // Every entry has vectors from the embedding model set now but these ("book/uid"), and a read of the vectors fails
    // with this error when one is set; the books whose vectors this session has read already.
    unvectorizedUids: new Set(),
    vectorsReadError: null,
    vectorsReadBooks: new Set(),
    // A read of the vectors that waits for its signal, and rejects with its reason.
    isVectorsReadHeld: false,
    // The Jev choices: Jev's connection, its rating of the entries, and on Accurate and Fast [Jev] its rating of the parts.
    jevConnection: null,
    jevAnswer: null,
    merges: {},
    jevPartsAnswer: null,
    // Whether the console shows Trace.
    isTracing: false,
}));

vi.mock('../src/sillytavern/chat.js', () => ({
    getContext: () => host.context,
    getCurrentChatId: () => host.chatId,
    substituteParams: text => text,
    saveChatMetadataField: vi.fn(async (key, value) => {
        if (value === undefined) delete host.context.chatMetadata[key];
        else host.context.chatMetadata[key] = value;
    }),
}));
vi.mock('../src/sillytavern/events.js', () => ({
    eventSource: {
        on: (event, handler) => {
            host.handlers[event] = handler;
            (host.listeners[event] ??= []).push(handler);
        },
        once: (event, handler) => { host.handlers[event] = handler; },
        makeFirst: (event, handler) => { host.handlers[event] = handler; },
        makeLast: (event, handler) => { host.handlers[event] = handler; },
    },
    event_types: {
        GENERATION_AFTER_COMMANDS: 'generation_after_commands', CHARACTER_RENAMED: 'character_renamed', CHAT_RENAMED: 'chat_renamed',
        APP_READY: 'app_ready', WORLDINFO_ENTRIES_LOADED: 'worldinfo_entries_loaded', WORLDINFO_SCAN_DONE: 'worldinfo_scan_done',
    },
}));
vi.mock('../src/sillytavern/identifiers.js', () => ({
    // SillyTavern's file name of a character: its avatar's without the extension.
    getCharaFilename: (id, { manualAvatarKey = null } = {}) => manualAvatarKey?.replace(/\.[^/.]+$/, '') ?? null,
    // SillyTavern's server cleaner, which drops what a file name cannot hold.
    getSanitizedFilename: vi.fn(async fileName => fileName.replace(/[/?<>\\:*|"]/gu, '')),
}));
vi.mock('../src/sillytavern/world-info.js', () => ({
    METADATA_KEY: 'world_info',
    getWorldInfoSettings: () => ({ world_info: { charLore: host.charLore } }),
    characterLorebooks: characterFileName => host.charLore.find(item => item.name === characterFileName)?.extraBooks ?? [],
    loadWorldInfo: vi.fn(async name => host.books[name] ?? null),
    loreListReadLast: () => 'globalLore',
    scanLoopLimit: () => Infinity,
    selected_world_info: host.globalBooks,
    worldInfoBudget: () => ({ tokens: host.worldInfoBudgetTokens, setBy: 'context_percent' }),
}));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: host.settings, saveSettingsDebounced: vi.fn() }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), domain: vi.fn(), enabled: () => host.isTracing },
}));
vi.mock('../src/shared/model-config-notifier.js', () => ({
    isConnectionError: () => false, notifyConnectionError: vi.fn(), notifyUpstreamRejection: vi.fn(),
    notifyInvalidModel: vi.fn(), notifySetupIncomplete: vi.fn(),
    isInvalidModelConfigError: error => error?.code === 'invalid_model_config', notifyRetrievalFailure: vi.fn(),
}));
// The real JSON reader, which needs these of SillyTavern and VectFox to load.
vi.mock('../../../../../script.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('../src/shared/api-keys.js', () => ({ getOpenRouterApiKey: () => 'key', getCustomApiKey: () => 'key' }));
vi.mock('../src/shared/model-http-errors.js', () => ({ getModelConfigErrorMessage: () => null }));
vi.mock('../src/features/llm-provider/index.js', async () => {
    const call = await vi.importActual('../src/features/llm-provider/llm-provider-call.js');
    return {
        LLM_CALL_FEATURES: (await vi.importActual('../src/features/llm-provider/llm-call-report.js')).LLM_CALL_FEATURES,
        parseJsonArrayFromLlm: call.parseJsonArrayFromLlm,
        postChatCompletion: vi.fn(),
        // A profile named by its ID, as the run's message names the connection.
        llmConnectionLabel: connection => `profile "${connection.connectionProfileId}" (${connection.model})`,
        modelCallQueueOf: connection => ({
            run: (call, options = {}) => {
                host.connectionQueueRuns.push({ connection, signal: options.signal ?? null, isUrgent: options.isUrgent ?? false });
                return call();
            },
        }),
    };
});
vi.mock('../src/features/text-cleaning/index.js', () => ({
    cleanText: text => text,
    stripGameSystemBlocks: text => text,
    stripReasoningBlocks: vi.fn(text => text.replace(/<think>[\s\S]*?<\/think>/g, '')),
}));
vi.mock('../src/features/lorebase/lorebase-connection.js', async () => ({
    // The real call, so the requests and the answer's reading are what LoreBase sends and reads.
    askOnLoreBase: (await vi.importActual('../src/features/lorebase/lorebase-connection.js')).askOnLoreBase,
    resolveLoreBaseLlmConfig: () => host.connection,
    describeLoreBaseConnectionProblem: (reason, problem) => `${problem} Until then the entries selected for LoreBase stay out of replies.`,
}));
vi.mock('../src/sillytavern/popup.js', () => ({ confirmPopup: vi.fn(), choicePopup: vi.fn() }));
vi.mock('../src/features/eventbase/index.js', () => ({
    collectionInUse: () => ({ collection: { collectionId: 'harbor', registryKey: 'qdrant:harbor' } }),
    readEntityMerges: () => host.merges,
}));
vi.mock('../src/sillytavern/vector-storage.js', () => ({
    isVectorStorageWorldInfoOn: () => host.isWorldInfoSearchOn,
    turnOffVectorStorageWorldInfo: vi.fn(async () => { host.isWorldInfoSearchOn = false; return true; }),
}));
vi.mock('../src/features/lorebase/lorebase-tester.js', () => ({
    initializeLoreBaseTester: vi.fn(), keepReplyScan: vi.fn(), recordReplyReport: vi.fn(), endReplyReport: vi.fn(),
}));
vi.mock('../src/features/lorebase/lorebase-vector-size.js', () => ({ followVectorSizeMismatches: vi.fn() }));
vi.mock('../src/features/lorebase/lorebase-jev.js', () => ({
    JEV_PROFILE_SETTING: 'lorebase_jev_connection_profile_id',
    resolveJevConnection: () => host.jevConnection,
    askJev: vi.fn(async (jev, state, questions) => ('p1_1' in questions ? host.jevPartsAnswer : host.jevAnswer)),
}));
vi.mock('../src/features/lorebase/lorebase-vectors.js', () => ({
    followEditedBooks: vi.fn(),
    followRemovedEntries: vi.fn(),
    // Every book unread this session, but those read in it.
    booksWithUnreadVectors: vi.fn(bookNames => bookNames.filter(bookName => !host.vectorsReadBooks.has(bookName))),
    readBookVectors: vi.fn(async (bookNames, settings, { signal }) => {
        if (host.isVectorsReadHeld) await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
        if (host.vectorsReadError) throw host.vectorsReadError;
        return new Map(bookNames.map(bookName => [bookName, new Map()]));
    }),
    hasStoredCurrentVectors: vi.fn((bookName, entry) => !host.unvectorizedUids.has(`${bookName}/${entry.uid}`)),
    searchReplyPool: vi.fn(async (books, contents) => {
        if (host.searchError) throw host.searchError;
        return contents.slice(-2);
    }),
}));
vi.mock('../src/features/lorebase/lorebase-routes.js', () => ({ postLoreBaseRoute: vi.fn() }));
// The reply's model is lorebase-setup.js's (replyModel), read as it is from the Jev and LoreBase connections above.
vi.mock('../src/features/embedding/index.js', () => ({ embeddingSetupProblem: () => '' }));
vi.mock('../src/features/lorebase/lorebase-keys.js', () => ({
    hasStoredKeys: (bookName, uid) => !host.unkeyedUids.has(`${bookName}/${uid}`),
    readBookKeys: vi.fn(async bookNames => {
        if (host.keysReadError) throw host.keysReadError;
        return Object.fromEntries(bookNames.map(bookName => [bookName, Object.fromEntries(Object.values(host.books[bookName]?.entries ?? {})
            .filter(entry => !host.unkeyedUids.has(`${bookName}/${entry.uid}`))
            .map(entry => [String(entry.uid), [`keys of ${entry.comment}`]]))]));
    }),
    storedDescriptionsOf: bookName => Object.fromEntries(Object.values(host.books[bookName]?.entries ?? {})
        .filter(entry => !host.unkeyedUids.has(`${bookName}/${entry.uid}`))
        .map(entry => [String(entry.uid), `description of ${entry.comment}`])),
}));

const { loadWorldInfo } = await import('../src/sillytavern/world-info.js');
const { getSanitizedFilename } = await import('../src/sillytavern/identifiers.js');
const { log } = await import('../src/sillytavern/log.js');
const { notifyInvalidModel, notifySetupIncomplete } = await import('../src/shared/model-config-notifier.js');
const { postChatCompletion } = await import('../src/features/llm-provider/index.js');
const { stripReasoningBlocks } = await import('../src/features/text-cleaning/index.js');
const { choicePopup } = await import('../src/sillytavern/popup.js');
const { turnOffVectorStorageWorldInfo } = await import('../src/sillytavern/vector-storage.js');
const { initializeLoreBaseTester, keepReplyScan, recordReplyReport, endReplyReport } = await import('../src/features/lorebase/lorebase-tester.js');
const { askJev } = await import('../src/features/lorebase/lorebase-jev.js');
const { INPUT_FILTER_REFUSAL } = await import('../src/features/lorebase/lorebase-jev-core.js');
const { inputFilterRefusalMessage, wholeEntryTokens } = await import('../src/features/lorebase/lorebase-reply-core.js');
const { entryPassages, estimatedTokens } = await import('../src/features/lorebase/lorebase-splitter.js');
const { searchReplyPool } = await import('../src/features/lorebase/lorebase-vectors.js');
const { initializeLoreBase, loreBaseReplyReadiness, pickForScene, prepareLoreBesideRetrieval, prepareLoreForReply, readBenchBooks, tryLoreBasePick } = await import('../src/features/lorebase/lorebase-reply.js');
const { sceneMessagesAt } = await import('../src/features/lorebase/lorebase-scene.js');
const { forgetReusablePick } = await import('../src/features/lorebase/lorebase-pick-reuse.js');
const { followGenerations } = await import('../src/shared/last-generation.js');

// As src/index.js starts them: the follower of each generation first, then LoreBase.
followGenerations();
initializeLoreBase();
host.handlers.app_ready();
// beforeEach clears the mocks, so start-up is counted here.
const testerStartUps = initializeLoreBaseTester.mock.calls.length;
const afterCommands = (type, options, isDryRun = false) => Promise.all(host.listeners.generation_after_commands.map(listener => listener(type, options, isDryRun)));

const LIGHTHOUSE = { uid: 0, comment: 'Lighthouse of Vell', content: '[Cliff]\nThe lighthouse stands on the north cliff of Vell.\n[Lamp]\nIts lamp burns through every storm.' };
const TIDEWARDENS = { uid: 1, comment: 'Tidewardens', content: '[Duties]\nThe tidewardens read the harbor bells.\n[Ranks]\nA warden rises by the bells they read.' };
const LAMP_RULES = { uid: 7, comment: 'Lamp Rules', content: 'The lamp is never left dark.' };
const LIGHTHOUSE_TOKENS = wholeEntryTokens(LIGHTHOUSE);
const ON_PROFILE = {
    ok: true, provider: 'connection_profile', model: 'openai/gpt-6-luna', connectionProfileId: 'p-harbor', connectionProfilePage: 'WorldInfo',
    parameterStyle: { sendTemperature: false, tokenLimitParameter: 'max_tokens', reasoningEffort: null },
};
const answer = entries => ({ content: JSON.stringify({ entries }), cutReason: null });
const pickOf = (...numbers) => answer(numbers.map(number => ({ number, basis: 'named in the chat', certain: true, why: 'it is asked after', needs: 'who keeps it' })));
const userContent = callIndex => postChatCompletion.mock.calls[callIndex][0].messages[1].content;
// The pick's table of contents: all of its system prompt after the table's opening line, so the table ends it.
const pickTable = callIndex => postChatCompletion.mock.calls[callIndex][0].messages[0].content.split('number and title.\n\n')[1];

let settings;
beforeEach(() => {
    vi.clearAllMocks();
    forgetReusablePick();
    globalThis.toastr = { warning: vi.fn() };
    host.chatId = 'chat-harbor';
    host.context = {
        chat: [{ name: 'Keeper Orrin', mes: 'The lamp is lit.', is_user: false }, { name: 'Wren', mes: 'Who keeps it tonight?', is_user: true }],
        characters: { 3: { name: 'Keeper Orrin', avatar: 'keeper-orrin.png', data: { extensions: { world: 'Keeper Notes' } } } },
        characterId: '3',
        chatMetadata: { world_info: 'Voyage Log' },
        powerUserSettings: { persona_description_lorebook: '' },
    };
    host.globalBooks.splice(0, host.globalBooks.length, 'Harbor Atlas');
    host.charLore = [];
    host.books = { 'Harbor Atlas': { entries: { 0: LIGHTHOUSE, 1: TIDEWARDENS } }, 'Keeper Notes': { entries: { 7: LAMP_RULES } }, 'Voyage Log': { entries: {} } };
    host.settings.vecttauri = {
        lorebase_enabled: true,
        vector_backend: 'qdrant',
        lorebase_books: { 'Harbor Atlas': oneSelectionRecord({ selectedUids: ['0', '1'], lockedToChatIds: ['chat-harbor'], lockedToCharacterAvatars: [] }) },
    };
    settings = { enabled: true, lorebase_enabled: true, vector_backend: 'qdrant', lorebase_accuracy: 'high' };
    host.connection = ON_PROFILE;
    host.isWorldInfoSearchOn = false;
    host.worldInfoBudgetTokens = 10000;
    host.unkeyedUids = new Set();
    host.keysReadError = null;
    host.unvectorizedUids = new Set();
    host.vectorsReadError = null;
    host.vectorsReadBooks = new Set();
    host.isVectorsReadHeld = false;
    host.searchError = null;
    host.jevConnection = {
        ok: true, fields: { source: 'openrouter', model: 'typesafe/jev-1.14', secret_id: 'or-jev' }, profileName: 'Jev harbor',
        connection: { provider: 'connection_profile', connectionProfileId: 'p-jev' },
    };
    host.jevAnswer = { yes: { e1: 0.64, e2: 0.2 }, inputTokens: 40, usd: 0.00002 };
    host.merges = {};
    // Of the lighthouse's two parts, the lamp's.
    host.jevPartsAnswer = { yes: { p1_1: 0.1, p1_2: 0.9 }, inputTokens: 90, usd: 0.00004 };
    host.isTracing = false;
    // A fresh generation record for each test: a plain reply.
    afterCommands('normal', {});
});

describe('which generations ask for lore (D8)', () => {
    it('asks nothing on impersonate or a quiet generation, and picks on a quiet-to-loud one', async () => {
        postChatCompletion.mockResolvedValue(pickOf());
        expect(await prepareLoreForReply('impersonate', settings)).toBeNull();
        afterCommands('quiet', { quietToLoud: false });
        expect(await prepareLoreForReply('quiet', settings)).toBeNull();
        // A dry run reaches no interceptor, so it does not stand in for the generation that does.
        afterCommands('quiet', { quietToLoud: true }, true);
        expect(await prepareLoreForReply('quiet', settings)).toBeNull();
        expect(postChatCompletion).not.toHaveBeenCalled();

        afterCommands('quiet', { quietToLoud: true });
        expect(await prepareLoreForReply('quiet', settings)).toMatchObject({ picks: [], failure: null });
        expect(postChatCompletion).toHaveBeenCalledTimes(1);
    });

    it('picks on normal sends, swipes, regenerates and continues', async () => {
        postChatCompletion.mockResolvedValue(pickOf());
        for (const type of ['normal', 'swipe', 'regenerate', 'continue']) {
            afterCommands(type, {});
            await prepareLoreForReply(type, { ...settings, lorebase_reuse_pick_on_swipe: false });
        }
        expect(postChatCompletion).toHaveBeenCalledTimes(4);
    });
});

describe("reusing the last reply's pick (lorebase-pick-reuse.js)", () => {
    it('reuses it on a swipe, a regenerate and a continue of the same scene, calling nothing', async () => {
        postChatCompletion.mockResolvedValue(pickOf(1));
        const first = await prepareLoreForReply('normal', settings);
        for (const type of ['swipe', 'regenerate', 'continue']) {
            afterCommands(type, {});
            expect(await prepareLoreForReply(type, settings)).toMatchObject({ isReused: true, picks: first.picks, sentPicks: first.sentPicks, pickSeconds: null });
        }
        expect(postChatCompletion).toHaveBeenCalledTimes(1);
        expect(recordReplyReport).toHaveBeenLastCalledWith(expect.objectContaining({ lore: expect.objectContaining({ isReused: true }), type: 'continue' }));
    });

    it("reuses Jev's rating, with neither a search nor a call", async () => {
        const fast = { ...settings, lorebase_accuracy: 'fast' };
        await prepareLoreForReply('normal', fast);
        afterCommands('swipe', {});
        expect(await prepareLoreForReply('swipe', fast)).toMatchObject({ isReused: true });
        expect(askJev).toHaveBeenCalledTimes(1);
    });

    it('asks again once the user sends a new message', async () => {
        postChatCompletion.mockResolvedValue(pickOf(1));
        await prepareLoreForReply('normal', settings);
        host.context.chat.push({ name: 'Keeper Orrin', mes: 'I do.', is_user: false }, { name: 'Wren', mes: 'Then light it.', is_user: true });
        expect(await prepareLoreForReply('normal', settings)).not.toHaveProperty('isReused');
        expect(postChatCompletion).toHaveBeenCalledTimes(2);
    });

    it('asks again after another Lore budget', async () => {
        postChatCompletion.mockResolvedValue(pickOf(1));
        await prepareLoreForReply('normal', settings);
        afterCommands('swipe', {});
        await prepareLoreForReply('swipe', { ...settings, lorebase_lore_budget_tokens: 3000 });
        expect(postChatCompletion).toHaveBeenCalledTimes(2);
    });

    it('asks again on a swipe after a failed pick, which is never kept', async () => {
        postChatCompletion.mockRejectedValueOnce(new Error('the provider is down')).mockResolvedValue(pickOf(1));
        expect(await prepareLoreForReply('normal', settings)).toMatchObject({ failure: expect.anything() });
        afterCommands('swipe', {});
        expect(await prepareLoreForReply('swipe', settings)).toMatchObject({ failure: null, picks: [expect.objectContaining({ uid: 0 })] });
        expect(postChatCompletion).toHaveBeenCalledTimes(2);
    });

    it('asks again while Reuse picks on swipe is off', async () => {
        postChatCompletion.mockResolvedValue(pickOf(1));
        const off = { ...settings, lorebase_reuse_pick_on_swipe: false };
        await prepareLoreForReply('normal', off);
        afterCommands('swipe', {});
        await prepareLoreForReply('swipe', off);
        expect(postChatCompletion).toHaveBeenCalledTimes(2);
    });

    it('never reuses a pick for a try, nor keeps a try for a reply', async () => {
        postChatCompletion.mockResolvedValue(pickOf(1));
        await prepareLoreForReply('normal', settings);
        await tryLoreBasePick(settings);
        expect(postChatCompletion).toHaveBeenCalledTimes(2);
        forgetReusablePick();
        await tryLoreBasePick(settings);
        await prepareLoreForReply('normal', settings);
        expect(postChatCompletion).toHaveBeenCalledTimes(4);
    });

    it('does nothing while VectFox is off', async () => {
        expect(await prepareLoreForReply('normal', { ...settings, enabled: false })).toBeNull();
        expect(loadWorldInfo).not.toHaveBeenCalled();
    });
});

describe("LoreBase's switch and Vector Storage's World Info search (§5.9)", () => {
    it('picks nothing while LoreBase is off', async () => {
        expect(await prepareLoreForReply('normal', { ...settings, lorebase_enabled: false })).toBeNull();
        expect(loadWorldInfo).not.toHaveBeenCalled();
    });

    it("asks before a reply's interceptors when the search is on again, and picks once the user turns it off", async () => {
        host.isWorldInfoSearchOn = true;
        choicePopup.mockResolvedValueOnce('vector-storage');
        postChatCompletion.mockResolvedValue(pickOf());

        await afterCommands('normal', {});
        expect(choicePopup).toHaveBeenCalledTimes(1);
        expect(turnOffVectorStorageWorldInfo).toHaveBeenCalledTimes(1);
        expect(await prepareLoreForReply('normal', settings)).toMatchObject({ picks: [], failure: null });
    });

    it('sits out a reply whose question was closed, with both still on', async () => {
        host.isWorldInfoSearchOn = true;
        choicePopup.mockResolvedValueOnce(null);

        await afterCommands('normal', {});
        expect(await prepareLoreForReply('normal', settings)).toBeNull();
        expect(postChatCompletion).not.toHaveBeenCalled();
    });

    it('asks nothing on a quiet generation or a dry run, which are not replies', async () => {
        host.isWorldInfoSearchOn = true;
        await afterCommands('quiet', { quietToLoud: false });
        await afterCommands('normal', {}, true);
        expect(choicePopup).not.toHaveBeenCalled();
    });
});

describe('entries pinned in the chat', () => {
    it('sends each pin first, whole, on every reply of its chat, beside the pick', async () => {
        host.context.chatMetadata.vectfox_lorebase_pins = [{ bookName: 'Harbor Atlas', uid: 1 }];
        host.jevAnswer = { yes: { e1: 0.64, e2: 0.1 } };
        const lore = await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast', lorebase_reuse_pick_on_swipe: false });
        expect(lore.sentPicks.map(pick => [pick.title, pick.via ?? 'pick'])).toEqual([['Tidewardens', 'pin'], ['Lighthouse of Vell', 'pick']]);
    });

    it('also adds them to a reused pick, which was kept without them', async () => {
        host.jevAnswer = { yes: { e1: 0.64, e2: 0.1 } };
        const fast = { ...settings, lorebase_accuracy: 'fast' };
        await prepareLoreForReply('normal', fast);
        host.context.chatMetadata.vectfox_lorebase_pins = [{ bookName: 'Harbor Atlas', uid: 1 }];
        const swiped = await prepareLoreForReply('swipe', fast);
        expect(swiped.isReused).toBe(true);
        expect(swiped.sentPicks.map(pick => pick.title)).toEqual(['Tidewardens', 'Lighthouse of Vell']);
    });

    it('drops the pin of an entry its book no longer holds, so a new entry at its uid starts unpinned', async () => {
        const { forgetPinsNotIn, pinnedHere } = await import('../src/features/lorebase/lorebase-pins.js');
        host.context.chatMetadata.vectfox_lorebase_pins = [{ bookName: 'Harbor Atlas', uid: 1 }, { bookName: 'Keeper Notes', uid: 1 }];
        expect(await forgetPinsNotIn('Harbor Atlas', new Set(['0']))).toEqual(['1']);
        expect(pinnedHere()).toEqual([{ bookName: 'Keeper Notes', uid: 1 }]);
        expect(await forgetPinsNotIn('Keeper Notes', new Set(['1']))).toEqual([]);
    });
});

describe('a pick whose run ends before it answers', () => {
    const heldUntilAborted = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    afterEach(() => vi.useRealTimers());

    it('still sends the entries pinned in the chat, and says so', async () => {
        vi.useFakeTimers();
        host.context.chatMetadata.vectfox_lorebase_pins = [{ bookName: 'Harbor Atlas', uid: 1 }];
        postChatCompletion.mockImplementationOnce(({ signal }) => heldUntilAborted(signal));
        const preparing = prepareLoreForReply('normal', settings);
        await vi.advanceTimersByTimeAsync(45000);
        const lore = await preparing;
        expect(lore.failure).not.toBeNull();
        expect(lore.sentPicks.map(pick => [pick.title, pick.via])).toEqual([['Tidewardens', 'pin']]);
        expect(lore.preparedBytes).toBeGreaterThan(0);
        const [message] = globalThis.toastr.warning.mock.calls.at(-1);
        expect(message).toContain('only the 1 entry pinned in this chat goes in');
        expect(message).not.toContain('none of the entries');
    });

    it('ends at once, holding and saying nothing, when the user stops the reply', async () => {
        host.context.chatMetadata.vectfox_lorebase_pins = [{ bookName: 'Harbor Atlas', uid: 1 }];
        const stop = new AbortController();
        postChatCompletion.mockImplementationOnce(({ signal }) => heldUntilAborted(signal));
        const preparing = prepareLoreBesideRetrieval('normal', settings, async () => {}, {}, undefined, { signal: stop.signal });
        await vi.waitFor(() => expect(postChatCompletion).toHaveBeenCalled());
        stop.abort();
        expect(await preparing).toBe(0);
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
        expect(recordReplyReport).not.toHaveBeenCalled();
        expect(log.error).not.toHaveBeenCalled();
    });
});

describe('another chat opened while the pick runs', () => {
    it("neither records its sends in that chat nor adds that chat's pins, and holds nothing for its scan", async () => {
        const carry = { ...settings, lorebase_accuracy: 'fast', lorebase_reuse_pick_on_swipe: false, lorebase_carry_replies: 1 };
        askJev.mockImplementationOnce(async () => {
            host.chatId = 'chat-desert';
            host.context.chatMetadata = { vectfox_lorebase_pins: [{ bookName: 'Harbor Atlas', uid: 1 }] };
            return { yes: { e1: 0.64, e2: 0.1 } };
        });
        await prepareLoreBesideRetrieval('normal', carry, async () => {}, {});
        expect(host.context.chatMetadata).not.toHaveProperty('vectfox_lorebase_recent');
        const [{ lore }] = recordReplyReport.mock.calls.at(-1);
        expect(lore.sentPicks.map(pick => pick.title)).toEqual(['Lighthouse of Vell']);
        const loaded = { globalLore: Object.values(host.books['Harbor Atlas'].entries).map(entry => ({ ...entry, world: 'Harbor Atlas', key: [entry.comment.toLowerCase()] })), characterLore: [], chatLore: [], personaLore: [] };
        await host.handlers.worldinfo_entries_loaded(loaded);
        expect(loaded.globalLore.some(entry => entry.content.startsWith('<VectLorebook>'))).toBe(false);
    });
});

describe('Second look, on High Accuracy', () => {
    const naming = () => host.context.chat.push({ name: 'Keeper Orrin', mes: 'Aye.', is_user: false }, { name: 'Wren', mes: 'Ask the keys of Tidewardens.', is_user: true });

    it("asks again about the entries the last messages name that the pick didn't pick, and sends what it picks after", async () => {
        naming();
        postChatCompletion.mockResolvedValueOnce(pickOf(1)).mockResolvedValueOnce(pickOf(1));
        const lore = await prepareLoreForReply('normal', { ...settings, lorebase_second_look: true });
        expect(postChatCompletion).toHaveBeenCalledTimes(2);
        expect(pickTable(1)).toBe('1. Tidewardens (keys of Tidewardens) — description of Tidewardens');
        expect(lore.sentPicks.map(pick => [pick.title, pick.via ?? 'pick'])).toEqual([['Lighthouse of Vell', 'pick'], ['Tidewardens', 'second']]);
    });

    it('sends the first pick as it was, with no toast, when the second call fails', async () => {
        naming();
        postChatCompletion.mockResolvedValueOnce(pickOf(1)).mockRejectedValueOnce(new Error('provider down'));
        const lore = await prepareLoreForReply('normal', { ...settings, lorebase_second_look: true });
        expect(postChatCompletion).toHaveBeenCalledTimes(2);
        expect(lore.failure).toBeNull();
        expect(lore.sentPicks.map(pick => pick.title)).toEqual(['Lighthouse of Vell']);
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });

    it("counts the second look's prompt and cached tokens beside the first pick's", async () => {
        naming();
        postChatCompletion
            .mockResolvedValueOnce({ ...pickOf(1), usage: { prompt_tokens: 15070, cached_tokens: 10141 } })
            .mockResolvedValueOnce({ ...pickOf(1), usage: { prompt_tokens: 1200, cached_tokens: 500 } });
        const lore = await prepareLoreForReply('normal', { ...settings, lorebase_second_look: true });
        expect(postChatCompletion).toHaveBeenCalledTimes(2);
        expect(lore.pickTokens).toEqual({ prompt: 16270, cached: 10641 });
    });

    it("sends the first pick when the second call would outlast the pick's own limit", async () => {
        vi.useFakeTimers();
        try {
            naming();
            postChatCompletion.mockResolvedValueOnce(pickOf(1)).mockImplementationOnce(({ signal }) => new Promise((_, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason), { once: true });
            }));
            const preparing = prepareLoreForReply('normal', { ...settings, lorebase_second_look: true });
            await vi.advanceTimersByTimeAsync(45000);
            const lore = await preparing;
            expect(lore.failure).toBeNull();
            expect(lore.sentPicks.map(pick => pick.title)).toEqual(['Lighthouse of Vell']);
            expect(globalThis.toastr.warning).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it('is left out when the first pick took nearly all the time', async () => {
        vi.useFakeTimers();
        try {
            naming();
            postChatCompletion.mockImplementationOnce(() => new Promise(resolve => { setTimeout(() => resolve(pickOf(1)), 43000); }));
            const preparing = prepareLoreForReply('normal', { ...settings, lorebase_second_look: true });
            await vi.advanceTimersByTimeAsync(45000);
            expect((await preparing).sentPicks.map(pick => pick.title)).toEqual(['Lighthouse of Vell']);
            expect(postChatCompletion).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('asks once with Second look off, or when the last messages name nothing the pick left', async () => {
        naming();
        postChatCompletion.mockResolvedValue(pickOf(1));
        await prepareLoreForReply('normal', settings);
        expect(postChatCompletion).toHaveBeenCalledTimes(1);
        postChatCompletion.mockClear();
        postChatCompletion.mockResolvedValue(pickOf(1, 2));
        await prepareLoreForReply('normal', { ...settings, lorebase_second_look: true });
        expect(postChatCompletion).toHaveBeenCalledTimes(1);
    });

    it("sends no second-look entry as big as SillyTavern's World Info budget, marking it oversized instead", async () => {
        naming();
        const big = { ...TIDEWARDENS, content: Array(100).fill('word').join(' ') };
        host.books['Harbor Atlas'] = { entries: { 0: LIGHTHOUSE, 1: big } };
        host.worldInfoBudgetTokens = 100;
        postChatCompletion.mockResolvedValueOnce(pickOf(1)).mockResolvedValueOnce(pickOf(1));
        const lore = await prepareLoreForReply('normal', { ...settings, lorebase_second_look: true });
        expect(postChatCompletion).toHaveBeenCalledTimes(2);
        expect(lore.sentPicks.map(pick => pick.title)).toEqual(['Lighthouse of Vell']);
        expect(lore.picks.map(pick => [pick.title, pick.via ?? 'pick'])).toEqual([['Lighthouse of Vell', 'pick'], ['Tidewardens', 'second']]);
        expect(lore.oversizedPicks).toEqual([{ bookName: 'Harbor Atlas', uid: 1, title: 'Tidewardens' }]);
    });
});

describe('Carry over', () => {
    const fast = { lorebase_accuracy: 'fast', lorebase_reuse_pick_on_swipe: false };
    const nextTurn = () => host.context.chat.push({ name: 'Keeper Orrin', mes: 'Aye.', is_user: false }, { name: 'Wren', mes: 'And the bells?', is_user: true });

    it("keeps sending what a reply's pick sent on the next replies, after the pick's own, while Carry over lasts", async () => {
        const carry = { ...settings, ...fast, lorebase_carry_replies: 1 };
        host.jevAnswer = { yes: { e1: 0.64, e2: 0.1 } };
        await prepareLoreForReply('normal', carry);
        nextTurn();
        host.jevAnswer = { yes: { e1: 0.1, e2: 0.9 } };
        const next = await prepareLoreForReply('normal', carry);
        expect(next.sentPicks.map(pick => [pick.title, pick.via ?? 'pick'])).toEqual([['Tidewardens', 'pick'], ['Lighthouse of Vell', 'carry']]);
        nextTurn();
        host.jevAnswer = { yes: { e1: 0.1, e2: 0.1 } };
        const third = await prepareLoreForReply('normal', carry);
        // Only the reply before carries over at 1: Tidewardens, which that reply's own pick sent.
        expect(third.sentPicks.map(pick => pick.title)).toEqual(['Tidewardens']);
    });

    it('carries nothing from a swipe of the same reply, and records nothing with Carry over off', async () => {
        const carry = { ...settings, ...fast, lorebase_carry_replies: 2 };
        host.jevAnswer = { yes: { e1: 0.64, e2: 0.1 } };
        await prepareLoreForReply('normal', carry);
        host.jevAnswer = { yes: { e1: 0.1, e2: 0.1 } };
        const swiped = await prepareLoreForReply('swipe', carry);
        expect(swiped.sentPicks).toEqual([]);
        delete host.context.chatMetadata.vectfox_lorebase_recent;
        await prepareLoreForReply('normal', { ...settings, ...fast });
        expect(host.context.chatMetadata).not.toHaveProperty('vectfox_lorebase_recent');
    });

    it('answers the user message a hidden system note follows, so a swipe carries nothing from the reply it replaces', async () => {
        const carry = { ...settings, ...fast, lorebase_carry_replies: 1 };
        host.jevAnswer = { yes: { e1: 0.64, e2: 0.1 } };
        await prepareLoreForReply('normal', carry);
        host.context.chat.push(
            { name: 'Keeper Orrin', mes: 'Aye.', is_user: false },
            { name: 'Narrator', mes: 'The scene moves on.', is_user: true, is_system: true },
        );
        afterCommands('swipe', {});
        host.jevAnswer = { yes: { e1: 0.1, e2: 0.1 } };
        const swiped = await prepareLoreForReply('swipe', carry);
        expect(swiped.sentPicks).toEqual([]);
        expect(host.context.chatMetadata.vectfox_lorebase_recent).toEqual([{ at: 1, entries: [], fingerprint: expect.any(String) }]);
    });

    it("drops what was sent for an edited or deleted message, so no stale entry is carried over", async () => {
        const carry = { ...settings, ...fast, lorebase_carry_replies: 1 };
        host.jevAnswer = { yes: { e1: 0.64, e2: 0.1 } };
        await prepareLoreForReply('normal', carry);
        expect(host.context.chatMetadata.vectfox_lorebase_recent).toEqual([{ at: 1, entries: [{ bookName: 'Harbor Atlas', uid: 0 }], fingerprint: expect.any(String) }]);
        // Edit the user message the record was keyed by: its fingerprint no longer matches.
        host.context.chat[1].mes = 'Who keeps the lamp tonight?';
        nextTurn();
        host.jevAnswer = { yes: { e1: 0.1, e2: 0.1 } };
        const afterEdit = await prepareLoreForReply('normal', carry);
        expect(afterEdit.sentPicks).toEqual([]);
        // Record what this reply sent, then delete the message before it, moving every later message number.
        host.jevAnswer = { yes: { e1: 0.9, e2: 0.1 } };
        await prepareLoreForReply('normal', { ...carry, lorebase_reuse_pick_on_swipe: false });
        host.context.chat.splice(1, 1);
        nextTurn();
        host.jevAnswer = { yes: { e1: 0.1, e2: 0.1 } };
        const afterDelete = await prepareLoreForReply('normal', carry);
        expect(afterDelete.sentPicks).toEqual([]);
    });

    it('keeps what each member of a group chat sent to one message, and carries it over to the next', async () => {
        const carry = { ...settings, ...fast, lorebase_carry_replies: 2 };
        Object.assign(host.context, { groupId: 'group-1', name2: 'Keeper Orrin' });
        host.jevAnswer = { yes: { e1: 0.9, e2: 0.1 } };
        await prepareLoreForReply('normal', carry);
        host.context.name2 = 'Wren';
        host.jevAnswer = { yes: { e1: 0.1, e2: 0.9 } };
        const second = await prepareLoreForReply('normal', carry);
        expect(second.sentPicks.map(pick => pick.title)).toEqual(['Tidewardens']);

        host.context.name2 = 'Keeper Orrin';
        nextTurn();
        host.jevAnswer = { yes: { e1: 0.1, e2: 0.1 } };
        const third = await prepareLoreForReply('normal', carry);
        expect(third.sentPicks.map(pick => [pick.title, pick.via ?? 'pick'])).toEqual([['Tidewardens', 'carry'], ['Lighthouse of Vell', 'carry']]);
    });
});

describe('Fast and Cheap [Jev] (D16)', () => {
    it('asks Jev once about every keyed entry, asks Luna nothing, and sends its picks above 0.25 whole', async () => {
        const lore = await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast' });

        expect(postChatCompletion).not.toHaveBeenCalled();
        expect(askJev).toHaveBeenCalledTimes(1);
        const [jev, state, questions] = askJev.mock.calls[0];
        expect(jev).toBe(host.jevConnection);
        expect(state).toBe("The chat so far. The last message is the user's; the next reply answers it.\n\nKeeper Orrin: The lamp is lit.\n\nWren: Who keeps it tonight?");
        expect(questions.e1.instructions).toBe('Does the next reply need the lorebook entry "Lighthouse of Vell" (about: keys of Lighthouse of Vell)?');
        expect(Object.keys(questions)).toEqual(['e1', 'e2']);
        expect(lore.picks.map(pick => [pick.title, pick.yes])).toEqual([['Lighthouse of Vell', 0.64]]);
        expect(lore.sentPicks.map(pick => pick.title)).toEqual(['Lighthouse of Vell']);
        expect(askJev.mock.calls[0][3].timeoutMs).toBe(30000);
    });

    it('gives Jev the Call timeout saved on the WorldInfo page', async () => {
        await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast', lorebase_timeout_ms: 90000 });
        expect(askJev.mock.calls[0][3].timeoutMs).toBe(90000);
    });

    it('names the configured Call timeout in the toast when Jev does not answer', async () => {
        askJev.mockRejectedValueOnce(Object.assign(new Error('signal timed out'), { name: 'TimeoutError' }));
        const lore = await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast', lorebase_timeout_ms: 45000 });
        expect(lore.failure.detail).toContain('it did not answer within 45 seconds');
        expect(lore.failure.detail).toContain("Jev's rating");
        expect(globalThis.toastr.warning.mock.calls[0][0]).toContain('it did not answer within 45 seconds');
    });

    it("ends each of Jev's questions with the entry's description when Jev reads descriptions is on, and only then", async () => {
        await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast', lorebase_jev_descriptions: true, lorebase_reuse_pick_on_swipe: false });
        expect(askJev.mock.calls[0][2].e1.instructions)
            .toBe('Does the next reply need the lorebook entry "Lighthouse of Vell" (about: keys of Lighthouse of Vell)? Its description: description of Lighthouse of Vell');
        askJev.mockClear();
        await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast', lorebase_reuse_pick_on_swipe: false });
        expect(askJev.mock.calls[0][2].e1.instructions).not.toContain('Its description');
    });

    it("asks Jev after its urgent turn on Jev's profile, with every call on that profile, the pick's run ending the wait", async () => {
        host.connectionQueueRuns.length = 0;
        let turnsTakenWhenAsked = null;
        askJev.mockImplementationOnce(async () => {
            turnsTakenWhenAsked = host.connectionQueueRuns.length;
            return host.jevAnswer;
        });
        await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast' });

        expect(host.connectionQueueRuns).toEqual([{ connection: { provider: 'connection_profile', connectionProfileId: 'p-jev' }, signal: expect.any(AbortSignal), isUrgent: true }]);
        expect(turnsTakenWhenAsked).toBe(1);
    });

    it('searches nothing at 100 entries or fewer, and sends no more than the lore budget holds', async () => {
        // Two long entries, each under 1,000 tokens, together over it.
        const words = count => Array.from({ length: count }, (_, index) => `word${index}`).join(' ');
        host.books['Harbor Atlas'] = { entries: { 0: { ...LIGHTHOUSE, content: words(600) }, 1: { ...TIDEWARDENS, content: words(500) } } };
        host.jevAnswer = { yes: { e1: 0.64, e2: 0.5 } };
        const roomy = await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast' });
        expect(searchReplyPool).not.toHaveBeenCalled();
        expect(roomy.picks.map(pick => pick.title)).toEqual(['Lighthouse of Vell', 'Tidewardens']);
        expect(roomy.search).toEqual({ seats: 100, poolCount: null, seconds: null });

        // At the least budget, which a saved value below it reads as, the lighthouse, rated best, goes alone.
        const tight = await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast', lorebase_lore_budget_tokens: 1 });
        expect(tight.picks.map(pick => pick.title)).toEqual(['Lighthouse of Vell']);
    });

    it("passes over a pick as big as SillyTavern's whole World Info budget, and sends the next", async () => {
        host.jevAnswer = { yes: { e1: 0.64, e2: 0.5 } };
        host.worldInfoBudgetTokens = LIGHTHOUSE_TOKENS;
        const lore = await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast' });
        expect([lore.sentPicks, lore.oversizedPicks].map(picks => picks.map(pick => pick.title))).toEqual([['Tidewardens'], ['Lighthouse of Vell']]);
        expect(log.verbose).toHaveBeenCalledWith('LoreBase: passed over 1 pick as big as SillyTavern\'s whole World Info budget: "Lighthouse of Vell"');
    });

    describe('above 100 entries', () => {
        beforeEach(() => {
            const many = Object.fromEntries(Array.from({ length: 101 }, (_, uid) => [uid, { uid, comment: `Entry ${uid}`, content: `Text of entry ${uid}.` }]));
            host.books['Harbor Atlas'] = { entries: many };
            host.settings.vecttauri.lorebase_books['Harbor Atlas'].selections[0].selectedEntries = uidRunsOf(Object.keys(many));
        });

        it("asks Jev only about the search's pool, the search given the books, the table and the scene's messages", async () => {
            host.jevAnswer = { yes: { e100: 0.9, e101: 0.1 } };
            const fast = { ...settings, lorebase_accuracy: 'fast' };
            const lore = await prepareLoreForReply('normal', fast);

            expect(searchReplyPool).toHaveBeenCalledTimes(1);
            const [books, contents, messages, searchSettings] = searchReplyPool.mock.calls[0];
            expect(books.map(book => book.bookName)).toEqual(['Harbor Atlas']);
            expect(contents).toHaveLength(101);
            expect(messages).toEqual([{ name: 'Keeper Orrin', text: 'The lamp is lit.' }, { name: 'Wren', text: 'Who keeps it tonight?' }]);
            expect(searchSettings).toBe(fast);
            expect(Object.keys(askJev.mock.calls[0][2])).toEqual(['e100', 'e101']);
            expect(lore.picks.map(pick => pick.title)).toEqual(['Entry 99']);
            expect(lore.search).toMatchObject({ seats: 100, poolCount: 2 });
        });

        it("looks for the entries the scene names by their keys only with Scene keys in Jev's pool on", async () => {
            host.jevAnswer = { yes: { e100: 0.9, e101: 0.1 } };
            const on = await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast', lorebase_jev_scene_keys: true, lorebase_reuse_pick_on_swipe: false });
            expect(on.search.keyCount).toBe(0);
            const off = await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast', lorebase_reuse_pick_on_swipe: false });
            expect(off.search).not.toHaveProperty('keyCount');
        });

        it('leaves every selected entry out when the search fails, with the toast that asks to regenerate', async () => {
            host.searchError = new Error('[Qdrant] Hybrid query of 1 collections in vf_lorebase_heron failed: 500');
            const lore = await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast' });
            expect(askJev).not.toHaveBeenCalled();
            expect(lore.picks).toEqual([]);
            expect(globalThis.toastr.warning).toHaveBeenCalledTimes(1);
            expect(globalThis.toastr.warning.mock.calls[0][0]).toMatch(/^LoreBase could not pick the lore for this reply, so none of the entries selected for LoreBase go in\. Regenerate the message to try again\. Details: the search failed: \[Qdrant\] Hybrid query/u);
            expect(notifyInvalidModel).not.toHaveBeenCalled();
        });

        it('raises the sticky popup, and no toast, when the search fails on the embedding setup', async () => {
            host.searchError = Object.assign(new Error('Embedding: the model "baai/bge-m9" is not known.'), { code: 'invalid_model_config' });
            await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast' });
            expect(notifyInvalidModel).toHaveBeenCalledWith('Embedding: the model "baai/bge-m9" is not known.');
            expect(globalThis.toastr.warning).not.toHaveBeenCalled();
        });
    });

    it('says where to choose Jev\'s profile when none can run, and sends no selected entry', async () => {
        host.jevConnection = { ok: false, problem: 'No profile is chosen for Jev. Choose one in the Jev group of the LoreBase model card on the WorldInfo page.' };
        expect(await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast' })).toBeNull();
        expect(askJev).not.toHaveBeenCalled();
        expect(notifySetupIncomplete).toHaveBeenCalledWith('LoreBase', host.jevConnection.problem);
    });
});

describe('Accurate and Fast [Jev]', () => {
    const LAMP_PART = '[Lamp]\nIts lamp burns through every storm.';
    const lampPart = { indexes: [1], count: 2, tokens: wholeEntryTokens({ ...LIGHTHOUSE, content: LAMP_PART }) };
    const verboseLines = () => log.verbose.mock.calls.map(([line]) => line);
    let accurate;
    beforeEach(() => { accurate = { ...settings, lorebase_accuracy: 'accurate' }; });

    it("asks Jev as Fast and Cheap [Jev] does, then about the parts of the entries it rated above 0.25, and sends the parts it rates 0.3 or more", async () => {
        const lore = await prepareLoreForReply('normal', accurate);

        expect(postChatCompletion).not.toHaveBeenCalled();
        expect(askJev).toHaveBeenCalledTimes(2);
        const [[jev, state, questions], [partsJev, partsState, partsQuestions]] = askJev.mock.calls;
        expect([jev, partsJev]).toEqual([host.jevConnection, host.jevConnection]);
        expect(Object.keys(questions)).toEqual(['e1', 'e2']);
        expect(partsState.startsWith(`${state}\n\nLorebook entry 1, "Lighthouse of Vell", cut into numbered parts:\n\n[1.1] [Cliff]`)).toBe(true);
        // Rated 0.2, so its parts are not read.
        expect(partsState).not.toContain('Tidewardens');
        expect(Object.keys(partsQuestions)).toEqual(['p1_1', 'p1_2']);
        expect(lore.sentPicks).toEqual([{ bookName: 'Harbor Atlas', uid: 0, title: 'Lighthouse of Vell', hasFrame: false, jevChance: 0.64, sentParts: lampPart }]);
        expect(recordReplyReport.mock.calls[0][0]).toMatchObject({ lore, type: 'normal', isJev: true, isReply: true });
    });

    it("asks both after an urgent turn each on Jev's profile, the second only once the first answered", async () => {
        host.connectionQueueRuns.length = 0;
        const turnsTakenWhenAsked = [];
        const answer = askJev.getMockImplementation();
        for (let call = 0; call < 2; call += 1) {
            askJev.mockImplementationOnce(async (...request) => {
                turnsTakenWhenAsked.push(host.connectionQueueRuns.length);
                return answer(...request);
            });
        }
        await prepareLoreForReply('normal', accurate);

        const turn = { connection: { provider: 'connection_profile', connectionProfileId: 'p-jev' }, signal: expect.any(AbortSignal), isUrgent: true };
        expect(host.connectionQueueRuns).toEqual([turn, turn]);
        expect(turnsTakenWhenAsked).toEqual([1, 2]);
    });

    it('says in the console how many parts Jev rated and how many passed, and which parts go in, in tokens', async () => {
        host.jevAnswer = { yes: { e1: 0.64, e2: 0.4 } };
        host.jevPartsAnswer = { yes: { p1_1: 0.1, p1_2: 0.9, p2_1: 0.3, p2_2: 0.5 } };
        await prepareLoreForReply('normal', accurate);

        expect(log.lifecycle).toHaveBeenCalledWith(expect.stringMatching(/^LoreBase: picked 2 of 2 selected entries, 1 of them in part, in [0-9.]+ s$/u));
        const seconds = line => line.replace(/[0-9.]+ s\b/gu, 'N s');
        expect(verboseLines().map(seconds)).toEqual(expect.arrayContaining([
            'LoreBase: Jev rated 2 entries in N s, 2 above 0.25',
            'LoreBase: Jev then rated 4 parts of the best 2 entries in N s, 3 at 0.3 or more',
            'LoreBase: picks, most needed first: "Lighthouse of Vell" 0.64 (part 2 of 2), "Tidewardens" 0.40',
            `LoreBase: sends 2 picks, 1 of them in part, about ${lampPart.tokens + wholeEntryTokens(TIDEWARDENS)} tokens`,
        ]));
        expect(log.trace).not.toHaveBeenCalled();
    });

    it('does not call an entry left out by the lore budget when Jev rated each of its parts below 0.3', async () => {
        host.jevAnswer = { yes: { e1: 0.64, e2: 0.4 } };
        host.jevPartsAnswer = { yes: { p1_1: 0.1, p1_2: 0.9, p2_1: 0.29, p2_2: 0 } };
        const lore = await prepareLoreForReply('normal', accurate);
        expect(lore.picks.map(pick => pick.title)).toEqual(['Lighthouse of Vell']);
        expect(verboseLines().filter(line => line.includes('lore budget'))).toEqual([]);
    });

    it("lists each part's rating at Trace, beside each entry's", async () => {
        host.isTracing = true;
        await prepareLoreForReply('normal', accurate);
        expect(log.trace.mock.calls.map(([line]) => line)).toEqual([
            'LoreBase: Jev\'s ratings, best first:\n  0.64 "Lighthouse of Vell"\n  0.20 "Tidewardens"',
            'LoreBase: Jev\'s ratings of the parts, by entry, best rated first:\n  "Lighthouse of Vell": 0.10 for part 1, 0.90 for part 2',
        ]);
    });

    it('asks once, picks nothing and says so when Jev rates no entry above 0.25', async () => {
        host.jevAnswer = { yes: { e1: 0.25, e2: 0.2 } };
        const lore = await prepareLoreForReply('normal', accurate);
        expect(askJev).toHaveBeenCalledTimes(1);
        expect(lore).toMatchObject({ picks: [], sentPicks: [], failure: null });
        expect(verboseLines().some(line => /^LoreBase: Jev rated 2 entries in [0-9.]+ s, 0 above 0\.25$/u.test(line))).toBe(true);
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });

    it("sends none of the entries when the second call fails, and the reply's toast names it", async () => {
        askJev.mockResolvedValueOnce(host.jevAnswer).mockRejectedValueOnce(new Error('Jev could not answer through Similharity (HTTP 500): refused'));
        const lore = await prepareLoreForReply('normal', accurate);
        const detail = "LoreBase's pick stopped, as Jev's rating of the parts on profile \"p-jev\" (typesafe/jev-1.14) failed: Jev could not answer through "
            + 'Similharity (HTTP 500): refused. Test connection in the Jev group of the LoreBase model card on the WorldInfo page tests it.';
        expect(lore).toMatchObject({ picks: [], sentPicks: [], failure: { detail } });
        expect(globalThis.toastr.warning.mock.calls).toEqual([[
            'LoreBase could not pick the lore for this reply, so none of the entries selected for LoreBase go in. '
            + `Regenerate the message to try again. Details: ${detail}`,
            'VectFox — LoreBase left lore out', { timeOut: 30000, extendedTimeOut: 10000 },
        ]]);
        expect(recordReplyReport.mock.calls.map(([report]) => report)).toEqual([expect.objectContaining({ lore, isJev: true })]);
    });

    it('sends none of them when the second answer leaves a part out, naming the part', async () => {
        host.jevPartsAnswer = { yes: { p1_1: 0.9 } };
        const lore = await prepareLoreForReply('normal', accurate);
        expect(lore).toMatchObject({ picks: [], sentPicks: [], failure: { detail: 'Jev gave no rating for part 2 of "Lighthouse of Vell"' } });
        expect(globalThis.toastr.warning.mock.calls[0][0]).toMatch(/Details: Jev gave no rating for part 2 of "Lighthouse of Vell"$/u);
    });

    it("tells the second request Google's input filter blocked as it tells the first, with no advice to regenerate", async () => {
        askJev.mockResolvedValueOnce(host.jevAnswer).mockRejectedValueOnce(Object.assign(new Error('Jev could not answer through Similharity (HTTP 500): blocked'),
            { kind: INPUT_FILTER_REFUSAL, filterReason: 'prohibited_content' }));
        expect(await prepareLoreForReply('normal', accurate)).toMatchObject({ picks: [], sentPicks: [] });
        expect(globalThis.toastr.warning.mock.calls.map(([message]) => message)).toEqual([inputFilterRefusalMessage('prohibited_content', { isReply: true })]);
    });

    it("reads the parts of entries up to twice the saved Lore budget, and fills that budget with them", async () => {
        // Two entries of 1,170 tokens, three parts of 390 each: the least budget, 1,000, reads 2,000, so the first alone.
        const longPart = name => `[${name}]\n${Array(299).fill('tide').join(' ')}`;
        const longEntry = ['One', 'Two', 'Three'].map(longPart).join('\n');
        host.books['Harbor Atlas'] = { entries: { 0: { ...LIGHTHOUSE, content: longEntry }, 1: { ...TIDEWARDENS, content: longEntry } } };
        host.jevAnswer = { yes: { e1: 0.64, e2: 0.4 } };
        host.jevPartsAnswer = { yes: { p1_1: 0.5, p1_2: 0.4, p1_3: 0.6, p2_1: 0.9, p2_2: 0.1, p2_3: 0.1 } };
        const tight = await prepareLoreForReply('normal', { ...accurate, lorebase_lore_budget_tokens: 1000 });
        expect(Object.keys(askJev.mock.calls[1][2])).toEqual(['p1_1', 'p1_2', 'p1_3']);
        expect(tight.sentPicks.map(pick => [pick.title, pick.sentParts.indexes])).toEqual([['Lighthouse of Vell', [0, 2]]]);

        const roomy = await prepareLoreForReply('normal', { ...accurate, lorebase_lore_budget_tokens: 4000 });
        expect(Object.keys(askJev.mock.calls[3][2])).toHaveLength(6);
        expect(roomy.sentPicks.map(pick => [pick.title, pick.sentParts?.indexes ?? 'whole'])).toEqual([['Tidewardens', [0]], ['Lighthouse of Vell', 'whole']]);
    });

    it('sends the parts to the World Info scan that follows', async () => {
        await prepareLoreBesideRetrieval('normal', accurate, async () => {});
        const loaded = {
            globalLore: [LIGHTHOUSE, TIDEWARDENS].map(entry => ({ ...entry, world: 'Harbor Atlas', key: ['lamp'] })), characterLore: [], chatLore: [], personaLore: [],
        };
        await host.handlers.worldinfo_entries_loaded(loaded);
        expect(loaded.globalLore.map(entry => [entry.uid, entry.key])).toEqual([[1, []], [0, []]]);
        expect(loaded.globalLore[1].content).toBe(`<VectLorebook>\n<Lighthouse_of_Vell>\n${LAMP_PART}\n</Lighthouse_of_Vell>\n</VectLorebook>`);
    });
});

describe('Accurate and Fast [Jev] beside a pin', () => {
    // Three parts of about 390 tokens each: the whole entry is over 1,000 tokens more than one part.
    const longPart = name => `[${name}]\n${Array(299).fill('tide').join(' ')}`;
    const lighthouseLong = { ...LIGHTHOUSE, content: ['One', 'Two', 'Three'].map(longPart).join('\n') };
    const pinLong = { ...TIDEWARDENS, content: Array(2400).fill('word').join(' ') };
    let accurate;
    let partTokens;
    beforeEach(() => {
        host.books['Harbor Atlas'] = { entries: { 0: lighthouseLong, 1: pinLong } };
        partTokens = entryPassages(lighthouseLong).passages[0].tokens;
        accurate = { ...settings, lorebase_accuracy: 'accurate', lorebase_lore_budget_tokens: wholeEntryTokens(pinLong) + partTokens };
        host.jevAnswer = { yes: { e1: 0.9, e2: 0.1 } };
        host.jevPartsAnswer = { yes: { p1_1: 0.9, p1_2: 0.1, p1_3: 0.1 } };
    });

    it('keeps a pick sent in parts beside a pin when the parts fit the Lore budget, though the whole entry would not', async () => {
        host.context.chatMetadata.vectfox_lorebase_pins = [{ bookName: 'Harbor Atlas', uid: 1 }];
        const lore = await prepareLoreForReply('normal', accurate);
        expect(lore.sentPicks.map(pick => [pick.title, pick.via ?? 'pick', pick.sentParts?.indexes])).toEqual([
            ['Tidewardens', 'pin', undefined],
            ['Lighthouse of Vell', 'pick', [0]],
        ]);
        expect(askJev).toHaveBeenCalledTimes(2);
    });

    it('keeps a reused pick sent in parts beside a pin, with no new Jev call', async () => {
        const first = await prepareLoreForReply('normal', accurate);
        expect(first.sentPicks.map(pick => [pick.title, pick.sentParts?.indexes])).toEqual([['Lighthouse of Vell', [0]]]);
        host.context.chatMetadata.vectfox_lorebase_pins = [{ bookName: 'Harbor Atlas', uid: 1 }];
        afterCommands('swipe', {});
        const swiped = await prepareLoreForReply('swipe', accurate);
        expect(swiped.isReused).toBe(true);
        expect(swiped.sentPicks.map(pick => [pick.title, pick.via ?? 'pick', pick.sentParts?.indexes])).toEqual([
            ['Tidewardens', 'pin', undefined],
            ['Lighthouse of Vell', 'pick', [0]],
        ]);
        expect(askJev).toHaveBeenCalledTimes(2);
    });
});

describe('Carry over on Accurate and Fast [Jev]', () => {
    const longPart = name => `[${name}]\n${Array(299).fill('tide').join(' ')}`;
    const lighthouseLong = { ...LIGHTHOUSE, content: ['One', 'Two', 'Three'].map(longPart).join('\n') };
    const tidewardensShort = { ...TIDEWARDENS, content: Array(30).fill('word').join(' ') };
    const nextTurn = () => host.context.chat.push({ name: 'Keeper Orrin', mes: 'Aye.', is_user: false }, { name: 'Wren', mes: 'And the bells?', is_user: true });
    let carry;
    let partTokens;
    beforeEach(() => {
        host.books['Harbor Atlas'] = { entries: { 0: lighthouseLong, 1: tidewardensShort } };
        partTokens = entryPassages(lighthouseLong).passages[0].tokens;
        carry = {
            ...settings, lorebase_accuracy: 'accurate', lorebase_reuse_pick_on_swipe: false, lorebase_carry_replies: 1,
            lorebase_lore_budget_tokens: wholeEntryTokens(tidewardensShort) + partTokens,
        };
        host.jevAnswer = { yes: { e1: 0.9, e2: 0.1 } };
        host.jevPartsAnswer = { yes: { p1_1: 0.9, p1_2: 0.1, p1_3: 0.1 } };
    });

    it('records the parts a reply sent, and carries them over as those parts, not the whole entry', async () => {
        const first = await prepareLoreForReply('normal', carry);
        expect(first.sentPicks.map(pick => [pick.title, pick.sentParts?.indexes])).toEqual([['Lighthouse of Vell', [0]]]);
        expect(host.context.chatMetadata.vectfox_lorebase_recent).toEqual([{
            at: 1, entries: [{ bookName: 'Harbor Atlas', uid: 0, sentParts: first.sentPicks[0].sentParts }], fingerprint: expect.any(String),
        }]);
        nextTurn();
        host.jevAnswer = { yes: { e1: 0.1, e2: 0.9 } };
        host.jevPartsAnswer = { yes: { p1_1: 0.9 } };
        const second = await prepareLoreForReply('normal', carry);
        expect(second.sentPicks.map(pick => [pick.title, pick.via ?? 'pick', pick.sentParts?.indexes])).toEqual([
            ['Tidewardens', 'pick', undefined],
            ['Lighthouse of Vell', 'carry', [0]],
        ]);
    });

    it('sends a carried entry in parts to the World Info scan', async () => {
        await prepareLoreForReply('normal', carry);
        nextTurn();
        host.jevAnswer = { yes: { e1: 0.1, e2: 0.9 } };
        host.jevPartsAnswer = { yes: { p1_1: 0.9 } };
        await prepareLoreBesideRetrieval('normal', carry, async () => {});
        const loaded = {
            globalLore: [lighthouseLong, tidewardensShort].map(entry => ({ ...entry, world: 'Harbor Atlas', key: ['x'] })),
            characterLore: [], chatLore: [], personaLore: [],
        };
        await host.handlers.worldinfo_entries_loaded(loaded);
        const delivered = loaded.globalLore.find(entry => entry.uid === 0);
        expect(delivered.content).toContain('[One]');
        expect(delivered.content).not.toContain('[Two]');
        expect(delivered.content).not.toContain('[Three]');
    });
});

describe('Try a pick (§5.10)', () => {
    it("picks for the open chat's next reply with no reply generation before it, and hands the tester a try's report", async () => {
        // The last generation was not a reply, which a try does not need.
        afterCommands('impersonate', {});
        postChatCompletion.mockResolvedValueOnce(pickOf(1));

        expect(await tryLoreBasePick(settings)).toEqual({ problem: null });
        expect(postChatCompletion).toHaveBeenCalledTimes(1);
        expect(recordReplyReport).toHaveBeenCalledTimes(1);
        expect(recordReplyReport.mock.calls[0][0]).toMatchObject({ type: 'try', isReply: false, isJev: false });
        expect(recordReplyReport.mock.calls[0][0].lore.picks.map(pick => pick.title)).toEqual(['Lighthouse of Vell']);
        // Nothing is kept for a World Info scan: a try sends no reply.
        expect(keepReplyScan).not.toHaveBeenCalled();
    });

    it.each([
        { choice: 'Fast and Cheap [Jev]', accuracy: 'fast', callCount: 1 },
        { choice: 'Accurate and Fast [Jev]', accuracy: 'accurate', callCount: 2 },
    ])('asks Jev on $choice, as a reply would', async ({ accuracy, callCount }) => {
        expect(await tryLoreBasePick({ ...settings, lorebase_accuracy: accuracy })).toEqual({ problem: null });
        expect(askJev).toHaveBeenCalledTimes(callCount);
        expect(postChatCompletion).not.toHaveBeenCalled();
        expect(recordReplyReport.mock.calls[0][0]).toMatchObject({ type: 'try', isReply: false, isJev: true });
    });

    it('says why it picked nothing: LoreBase off, off Qdrant, no ready selection, or no user message', async () => {
        expect(await tryLoreBasePick({ ...settings, lorebase_enabled: false })).toEqual({ problem: 'Use LoreBase is off.' });
        expect(await tryLoreBasePick({ ...settings, vector_backend: 'standard' })).toEqual({ problem: 'LoreBase runs on the Qdrant backend only.' });
        host.unkeyedUids = new Set(['Harbor Atlas/0', 'Harbor Atlas/1']);
        expect(await tryLoreBasePick(settings)).toEqual({ problem: 'No lorebook locked to this chat or its character has selected entries with their keys and vectors.' });
        host.unkeyedUids = new Set();
        host.context.chat = [{ name: 'Keeper Orrin', mes: 'Welcome to Vell.', is_user: false }];
        expect(await tryLoreBasePick(settings)).toEqual({ problem: 'The chat holds no user message for a reply to answer.' });
        expect(postChatCompletion).not.toHaveBeenCalled();
        expect(recordReplyReport).not.toHaveBeenCalled();
    });

    it("hands the tester the chat the try ran in, so one that finishes after another chat opens is filed in no chat", async () => {
        let release;
        const held = new Promise((resolve) => { release = resolve; });
        postChatCompletion.mockImplementationOnce(async () => { await held; return pickOf(1); });
        const trying = tryLoreBasePick(settings);
        await vi.waitFor(() => expect(postChatCompletion).toHaveBeenCalled());
        host.chatId = 'chat-desert';
        release();
        expect(await trying).toEqual({ problem: null });
        expect(recordReplyReport).toHaveBeenCalledTimes(1);
        expect(recordReplyReport.mock.calls[0][0]).toMatchObject({ type: 'try', isReply: false, chatId: 'chat-harbor' });
    });

    it('answers a keys read that failed with what failed, worded for a try and naming the step, logged with every step, and never throws', async () => {
        host.keysReadError = new Error("Similharity could not read LoreBase's keys (HTTP 500): Qdrant is down");
        const runMessage = "LoreBase's pick stopped, as reading the lorebooks' keys on Qdrant failed: Similharity could not read LoreBase's keys "
            + '(HTTP 500): Qdrant is down. Open Checks under Diagnostics on the Action page tests the vector database.';
        expect(await tryLoreBasePick(settings)).toEqual({ problem: `LoreBase could not pick the lore for the next reply. Details: ${runMessage}` });
        expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^LoreBase: trying a pick failed\\. ${runMessage.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')} `
            + "Steps: reading the lorebooks' keys on Qdrant: [0-9.]+ s, failed; listing the lorebooks' vectors on Qdrant: [0-9.]+ s, cancelled\\.$", 'u')), host.keysReadError);
        // A try answers with its problem, which its card shows, and toasts nothing of its own.
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });

    it('answers an answer that cannot be read with what failed, worded for a try, keeps its report, and toasts nothing of its own', async () => {
        postChatCompletion.mockResolvedValueOnce({ content: 'The lamp, I think.', cutReason: null });
        expect(await tryLoreBasePick(settings)).toEqual({ problem: 'LoreBase could not pick the lore for the next reply. Details: its answer could not be read' });
        expect(recordReplyReport.mock.calls[0][0]).toMatchObject({ type: 'try', isReply: false });
        expect(recordReplyReport.mock.calls[0][0].lore.failure.detail).toBe('its answer could not be read');
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });

    it("answers Google's input filter's refusal worded for a try, naming the profile that answers, and toasts nothing of its own", async () => {
        askJev.mockRejectedValueOnce(Object.assign(new Error('Jev could not answer through Similharity (HTTP 502): blocked'),
            { kind: INPUT_FILTER_REFUSAL, filterReason: 'prohibited_content' }));
        const { problem } = await tryLoreBasePick({ ...settings, lorebase_accuracy: 'fast' });
        expect(problem).toBe(inputFilterRefusalMessage('prohibited_content', { isReply: false }));
        expect(problem).toMatch(/^Google's input filter refused LoreBase's request for the next reply \(prohibited_content\)\. Trying again /u);
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
        expect(notifyInvalidModel).not.toHaveBeenCalled();
    });

    it('shows a model the provider refuses in the configuration toast alone, and answers no problem of its own', async () => {
        const refused = Object.assign(new Error('LoreBase: OpenRouter has no model "openai/gpt-6-lunar". Check Model in the profile.'), { kind: 'model_config' });
        postChatCompletion.mockRejectedValueOnce(refused);
        expect(await tryLoreBasePick(settings)).toEqual({ problem: null });
        expect(notifyInvalidModel).toHaveBeenCalledWith(refused.message);
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });
});

describe("the LoreBase bench's dry pick for a past scene", () => {
    beforeEach(() => {
        host.context.chat = [
            { name: 'Keeper Orrin', mes: 'The lamp is lit.', is_user: false },
            { name: 'Wren', mes: 'Who keeps it tonight?', is_user: true },
            { name: 'Keeper Orrin', mes: 'I do.', is_user: false },
            { name: 'Wren', mes: 'Then light it.', is_user: true },
        ];
    });

    it('reads the scene that ends at an earlier user message', () => {
        expect(sceneMessagesAt(1)).toEqual([{ name: 'Keeper Orrin', text: 'The lamp is lit.' }, { name: 'Wren', text: 'Who keeps it tonight?' }]);
        expect(sceneMessagesAt(9)).toBeNull();
    });

    it("picks on that scene's text, telling no tester, toasting nothing and keeping nothing for a swipe", async () => {
        postChatCompletion.mockResolvedValue(pickOf(1));
        const result = await pickForScene({ settings, messages: sceneMessagesAt(1) });
        expect(userContent(0)).toContain('Who keeps it tonight?');
        expect(userContent(0)).not.toContain('Then light it.');
        expect(result.lore.picks.map(pick => pick.title)).toEqual(['Lighthouse of Vell']);
        expect(result.lore.sentPicks).toHaveLength(1);
        expect(result.tokensSent).toBeGreaterThan(0);
        expect(result.books.map(book => book.bookName)).toEqual(['Harbor Atlas']);
        expect(recordReplyReport).not.toHaveBeenCalled();
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
        await pickForScene({ settings, messages: sceneMessagesAt(3) });
        afterCommands('swipe', {});
        await prepareLoreForReply('swipe', settings);
        expect(postChatCompletion).toHaveBeenCalledTimes(3);
    });

    it('picks on the books it is given, reading no keys', async () => {
        postChatCompletion.mockResolvedValue(pickOf(1));
        const books = await readBenchBooks({ settings });
        host.keysReadError = new Error('not read again');
        expect((await pickForScene({ settings, messages: sceneMessagesAt(1), books })).lore.picks).toHaveLength(1);
    });

    it('answers a failed call with a failed lore, and throws when the choice cannot run', async () => {
        postChatCompletion.mockRejectedValueOnce(new Error('the provider is down'));
        const failed = await pickForScene({ settings, messages: sceneMessagesAt(1) });
        expect(failed.lore.failure.detail).toMatch(/the provider is down/);
        expect(failed.tokensSent).toBe(0);
        host.connection = { ok: false, reason: 'no_model', problem: 'No model is set.' };
        await expect(pickForScene({ settings, messages: sceneMessagesAt(1) })).rejects.toThrow(/No model is set\./);
    });

    it('counts the parts an Accurate pick sends, and the wrapper tags around its entry, in tokensSent', async () => {
        host.jevAnswer = { yes: { e1: 0.9, e2: 0.1 } };
        host.jevPartsAnswer = { yes: { p1_1: 0.1, p1_2: 0.9 } };
        const accurate = { ...settings, lorebase_accuracy: 'accurate' };
        const lampPart = wholeEntryTokens({ ...LIGHTHOUSE, content: '[Lamp]\nIts lamp burns through every storm.' });
        const result = await pickForScene({ settings: accurate, messages: sceneMessagesAt(1) });
        expect(result.lore.sentPicks[0].sentParts).toEqual({ indexes: [1], count: 2, tokens: lampPart });
        expect(result.tokensSent).toBe(lampPart);
        expect(result.tokensSent).toBeLessThan(wholeEntryTokens(LIGHTHOUSE));

        const framed = { ...LIGHTHOUSE, content: `<Lighthouse>\n${LIGHTHOUSE.content}\n</Lighthouse>` };
        host.books['Harbor Atlas'] = { entries: { 0: framed, 1: TIDEWARDENS } };
        host.jevAnswer = { yes: { e1: 0.9, e2: 0.1 } };
        host.jevPartsAnswer = { yes: { p1_1: 0.1, p1_2: 0.9 } };
        const framedResult = await pickForScene({ settings: accurate, messages: sceneMessagesAt(1) });
        const { frame } = entryPassages(framed);
        const frameTokens = estimatedTokens(frame.open) + estimatedTokens(frame.close);
        expect(framedResult.lore.sentPicks[0].sentParts.tokens).toBe(lampPart);
        expect(framedResult.tokensSent).toBe(lampPart + frameTokens);
    });

    it('stops at once when its signal aborts, cancelling the call', async () => {
        const controller = new AbortController();
        postChatCompletion.mockImplementation(request => new Promise((_, reject) => {
            request.signal?.addEventListener('abort', () => reject(request.signal.reason), { once: true });
            controller.abort();
        }));
        await expect(pickForScene({ settings, messages: sceneMessagesAt(1), signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    });
});

describe('the books taking part (D11)', () => {
    it("reads only the books SillyTavern loads that are locked to this chat or character, each with its selected entries", async () => {
        host.charLore = [{ name: 'keeper-orrin', extraBooks: ['Tide Tables'] }];
        host.books['Tide Tables'] = { entries: { 2: { uid: 2, comment: 'Neap Tide', content: 'Neap tides come twice a month.' } } };
        host.books['Unloaded Book'] = { entries: { 0: { uid: 0, comment: 'Far Isles', content: 'Far to the west.' } } };
        host.settings.vecttauri.lorebase_books = {
            'Harbor Atlas': oneSelectionRecord({ selectedUids: ['1'], lockedToChatIds: ['chat-harbor'], lockedToCharacterAvatars: [] }),
            'Keeper Notes': oneSelectionRecord({ selectedUids: ['7'], lockedToChatIds: [], lockedToCharacterAvatars: ['keeper-orrin.png'] }),
            // Selected but locked elsewhere, and selected and locked but not loaded by SillyTavern.
            'Tide Tables': oneSelectionRecord({ selectedUids: ['2'], lockedToChatIds: ['chat-other'], lockedToCharacterAvatars: [] }),
            'Unloaded Book': oneSelectionRecord({ selectedUids: ['0'], lockedToChatIds: ['chat-harbor'], lockedToCharacterAvatars: [] }),
        };
        postChatCompletion.mockResolvedValue(pickOf());
        await prepareLoreForReply('normal', settings);

        expect(pickTable(0)).toBe('1. Tidewardens (keys of Tidewardens) — description of Tidewardens\n2. Lamp Rules (keys of Lamp Rules) — description of Lamp Rules');
        expect(loadWorldInfo.mock.calls.map(([name]) => name)).toEqual(['Harbor Atlas', 'Keeper Notes']);
    });

    it("reads a book's selection in use here alone, the chat's lock before the character's, and leaves a book with none in use to its keys", async () => {
        const harbor = oneSelectionRecord({ selectedUids: ['0'], lockedToCharacterAvatars: ['keeper-orrin.png'] });
        harbor.selections.push({ id: 'night', name: 'Night watch', selectedEntries: ['1'], lockedToChatIds: ['chat-harbor'], lockedToCharacterAvatars: [] });
        const keeper = oneSelectionRecord({ selectedUids: ['7'] });
        keeper.selections.push({ id: 'elsewhere', name: 'Elsewhere', selectedEntries: ['7'], lockedToChatIds: ['chat-other'], lockedToCharacterAvatars: [] });
        host.settings.vecttauri.lorebase_books = { 'Harbor Atlas': harbor, 'Keeper Notes': keeper };
        postChatCompletion.mockResolvedValue(pickOf());
        await prepareLoreForReply('normal', settings);

        expect(pickTable(0)).toBe('1. Tidewardens (keys of Tidewardens) — description of Tidewardens');
        expect(loadWorldInfo.mock.calls.map(([name]) => name)).toEqual(['Harbor Atlas']);
    });

    it('leaves out a selected entry whose keys are not written yet, so it sends nothing (D17)', async () => {
        host.unkeyedUids = new Set(['Harbor Atlas/0']);
        postChatCompletion.mockResolvedValue(pickOf());
        await prepareLoreForReply('normal', settings);

        expect(pickTable(0)).toBe('1. Tidewardens (keys of Tidewardens) — description of Tidewardens');
    });

    it('leaves out a selected entry with keys but no vectors from the embedding model set now (§4.4)', async () => {
        host.unvectorizedUids = new Set(['Harbor Atlas/1']);
        postChatCompletion.mockResolvedValue(pickOf());
        await prepareLoreForReply('normal', settings);

        expect(pickTable(0)).toBe('1. Lighthouse of Vell (keys of Lighthouse of Vell) — description of Lighthouse of Vell');
    });

    it('runs no pick when no selected entry is ready', async () => {
        host.unkeyedUids = new Set(['Harbor Atlas/0']);
        host.unvectorizedUids = new Set(['Harbor Atlas/1']);
        expect(await prepareLoreForReply('normal', settings)).toBeNull();
        expect(postChatCompletion).not.toHaveBeenCalled();
    });

    it('goes on without the selected entries when their vectors cannot be read, with the toast a failed pick shows', async () => {
        host.vectorsReadError = new Error('[Qdrant] Failed to list chunks: 500 Server Error - Qdrant is down');
        expect(await prepareLoreForReply('normal', settings)).toBeNull();
        expect(postChatCompletion).not.toHaveBeenCalled();
        expect(globalThis.toastr.warning.mock.calls[0][0]).toContain('none of the entries selected for LoreBase go in');
    });

    it('says once per chat which selected entries it leaves out for not being ready, and again when their number changes', async () => {
        // A chat of its own, so what an earlier reply said in another chat does not count here.
        host.chatId = 'chat-unkeyed-once';
        host.settings.vecttauri.lorebase_books['Harbor Atlas'].selections[0].lockedToChatIds = ['chat-unkeyed-once'];
        host.unkeyedUids = new Set(['Harbor Atlas/0']);
        postChatCompletion.mockResolvedValue(pickOf());
        const unkeyedToasts = () => globalThis.toastr.warning.mock.calls.filter(([message]) => message.includes('no keys or vectors'));

        await prepareLoreForReply('normal', settings);
        expect(unkeyedToasts()).toEqual([['1 selected entry of the lorebook "Harbor Atlas" has no keys or vectors yet, so LoreBase leaves it out of every '
            + "reply. Generate all on VectFox's WorldInfo page writes what it lacks.", 'VectFox — LoreBase left lore out', { timeOut: 30000, extendedTimeOut: 10000 }]]);
        await prepareLoreForReply('normal', settings);
        expect(unkeyedToasts()).toHaveLength(1);

        // No selected entry ready, the other without vectors: nothing is picked, and the reply still says why.
        host.unvectorizedUids = new Set(['Harbor Atlas/1']);
        expect(await prepareLoreForReply('normal', settings)).toBeNull();
        expect(unkeyedToasts()).toHaveLength(2);
        expect(unkeyedToasts()[1][0]).toContain('2 selected entries of the lorebook "Harbor Atlas" have no keys or vectors yet');
    });

    it('says it again in another chat, and nothing in a chat whose selected entries are all ready', async () => {
        host.chatId = 'chat-unkeyed-first';
        host.settings.vecttauri.lorebase_books['Harbor Atlas'].selections[0].lockedToChatIds = ['chat-unkeyed-first', 'chat-unkeyed-second'];
        host.unkeyedUids = new Set(['Harbor Atlas/1']);
        postChatCompletion.mockResolvedValue(pickOf());
        const unkeyedToasts = () => globalThis.toastr.warning.mock.calls.filter(([message]) => message.includes('no keys or vectors'));

        await prepareLoreForReply('normal', settings);
        host.chatId = 'chat-unkeyed-second';
        await prepareLoreForReply('normal', settings);
        expect(unkeyedToasts()).toHaveLength(2);

        host.unkeyedUids = new Set();
        await prepareLoreForReply('normal', settings);
        expect(unkeyedToasts()).toHaveLength(2);
    });

    // Bug OBS-1: the Try-it preset preview needs the same readiness a reply uses, without starting a run or a panel.
    it('reports the open chat\'s selection readiness for a preview, and a selection that could not be read without throwing', async () => {
        expect(await loreBaseReplyReadiness(settings)).toEqual({ problem: null, books: 1, decidedCount: 2, readyCount: 2, unreadyCount: 0, unreadyBooks: [] });
        host.unkeyedUids = new Set(['Harbor Atlas/1']);
        expect(await loreBaseReplyReadiness(settings)).toMatchObject({ problem: null, decidedCount: 2, readyCount: 1, unreadyCount: 1, unreadyBooks: [{ bookName: 'Harbor Atlas', count: 1 }] });
        host.unvectorizedUids = new Set(['Harbor Atlas/0']);
        expect(await loreBaseReplyReadiness(settings)).toMatchObject({ problem: null, readyCount: 0, unreadyCount: 2, unreadyBooks: [{ bookName: 'Harbor Atlas', count: 2 }] });
        host.settings.vecttauri.lorebase_books['Harbor Atlas'].selections[0].lockedToChatIds = ['chat-other'];
        expect(await loreBaseReplyReadiness(settings)).toMatchObject({ problem: null, books: 0, decidedCount: 0, readyCount: 0, unreadyCount: 0, unreadyBooks: [] });
        expect(postChatCompletion).not.toHaveBeenCalled();

        host.keysReadError = new Error("Similharity could not read LoreBase's keys (HTTP 500)");
        host.settings.vecttauri.lorebase_books['Harbor Atlas'].selections[0].lockedToChatIds = ['chat-harbor'];
        expect(await loreBaseReplyReadiness(settings)).toMatchObject({ problem: expect.stringContaining("Similharity could not read LoreBase's keys"), decidedCount: 0, readyCount: 0 });
    });

    it('goes on without the selected entries when their keys cannot be read, with the toast a failed pick shows', async () => {
        host.keysReadError = new Error("Similharity could not read LoreBase's keys (HTTP 500): Qdrant is not set up");
        expect(await prepareLoreForReply('normal', settings)).toBeNull();
        expect(postChatCompletion).not.toHaveBeenCalled();
        expect(globalThis.toastr.warning.mock.calls[0][0]).toContain('none of the entries selected for LoreBase go in');
        expect(globalThis.toastr.warning.mock.calls[0][0]).toContain('Qdrant is not set up');
    });

    it('keeps a book locked to a character through a rename, which gives the character a new avatar file name', async () => {
        host.settings.vecttauri.lorebase_books = {
            'Keeper Notes': oneSelectionRecord({ selectedUids: ['7'], lockedToChatIds: [], lockedToCharacterAvatars: ['keeper-orrin.png'] }),
        };
        host.handlers.character_renamed('keeper-orrin.png', 'keeper-orrin-the-elder.png');
        host.context.characters[3].avatar = 'keeper-orrin-the-elder.png';
        postChatCompletion.mockResolvedValue(pickOf());
        await prepareLoreForReply('normal', settings);

        expect(host.settings.vecttauri.lorebase_books['Keeper Notes'].selections[0].lockedToCharacterAvatars).toEqual(['keeper-orrin-the-elder.png']);
        expect(loadWorldInfo.mock.calls.map(([name]) => name)).toEqual(['Keeper Notes']);
    });

    it('keeps a book locked to a chat through its rename, under the name the server saved its file as', async () => {
        // SillyTavern announces the name as typed; its server saved the file without the colon and question mark.
        await host.handlers.chat_renamed({ avatarId: 'keeper-orrin.png', groupId: undefined, oldFileName: 'chat-harbor.jsonl', newFileName: 'Harbor: the storm?.jsonl' });
        host.chatId = 'Harbor the storm';
        postChatCompletion.mockResolvedValue(pickOf());
        await prepareLoreForReply('normal', settings);

        expect(getSanitizedFilename).toHaveBeenCalledWith('Harbor: the storm?.jsonl');
        expect(host.settings.vecttauri.lorebase_books['Harbor Atlas'].selections[0].lockedToChatIds).toEqual(['Harbor the storm']);
        expect(loadWorldInfo.mock.calls.map(([name]) => name)).toEqual(['Harbor Atlas']);
    });

    it("leaves a renamed chat's locks where they were, with a warning, when the server cannot say the saved name", async () => {
        const failure = new Error('Not Found');
        getSanitizedFilename.mockRejectedValueOnce(failure);
        await host.handlers.chat_renamed({ avatarId: 'keeper-orrin.png', groupId: undefined, oldFileName: 'chat-harbor.jsonl', newFileName: 'chat-harbor-storm.jsonl' });

        expect(host.settings.vecttauri.lorebase_books['Harbor Atlas'].selections[0].lockedToChatIds).toEqual(['chat-harbor']);
        expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('saved under'), failure);
    });

    it('asks nothing when no book taking part has a selected entry LoreBase decides', async () => {
        host.settings.vecttauri.lorebase_books = { 'Harbor Atlas': oneSelectionRecord({ selectedUids: ['0'], lockedToChatIds: [], lockedToCharacterAvatars: [] }) };
        expect(await prepareLoreForReply('normal', settings)).toBeNull();
        host.settings.vecttauri.lorebase_books = {};
        expect(await prepareLoreForReply('normal', settings)).toBeNull();
        expect(postChatCompletion).not.toHaveBeenCalled();
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });

    it('asks nothing when the chat holds no user message for the reply to answer', async () => {
        host.context.chat = [{ name: 'Keeper Orrin', mes: 'Welcome to Vell.', is_user: false }];
        expect(await prepareLoreForReply('normal', settings)).toBeNull();
        expect(postChatCompletion).not.toHaveBeenCalled();
    });
});

describe("the calls on LoreBase's connection", () => {
    it('sends no temperature, and the pick alone, at low effort, its picks whole, after its urgent turn on the connection', async () => {
        host.connectionQueueRuns.length = 0;
        postChatCompletion.mockResolvedValueOnce(pickOf(2));
        const lore = await prepareLoreForReply('normal', settings);

        // The wait for its turn comes before the pick's step, goes ahead of calls no one waits on, and the pick's run ends it.
        expect(host.connectionQueueRuns).toEqual([{ connection: expect.objectContaining({ connectionProfileId: 'p-harbor' }), signal: expect.any(AbortSignal), isUrgent: true }]);

        expect(postChatCompletion).toHaveBeenCalledTimes(1);
        const [[pickRequest]] = postChatCompletion.mock.calls;
        expect(pickRequest).toMatchObject({
            provider: 'connection_profile', model: 'openai/gpt-6-luna', connectionProfileId: 'p-harbor', connectionProfilePage: 'WorldInfo',
            timeoutMs: 30000, contextLabel: 'LoreBase', feature: 'lorebase', shouldNotifyProviderFailure: false, sendTemperature: false,
            tokenLimitParameter: 'max_tokens', maxTokens: 9500, reasoningEffort: 'low',
        });
        expect(pickRequest).not.toHaveProperty('temperature');
        expect(lore.sentPicks).toEqual([{ bookName: 'Harbor Atlas', uid: 1, title: 'Tidewardens', hasFrame: false }]);
    });

    it('gives the LoreBase model the Call timeout saved on the WorldInfo page', async () => {
        postChatCompletion.mockResolvedValueOnce(pickOf(1));
        await prepareLoreForReply('normal', { ...settings, lorebase_timeout_ms: 120000 });
        expect(postChatCompletion.mock.calls[0][0].timeoutMs).toBe(120000);
    });

    it('names the configured Call timeout in the toast when the LoreBase model does not answer', async () => {
        postChatCompletion.mockRejectedValueOnce(Object.assign(new Error('signal timed out'), { name: 'TimeoutError' }));
        const lore = await prepareLoreForReply('normal', { ...settings, lorebase_timeout_ms: 45000 });
        expect(lore.failure.detail).toContain('it did not answer within 45 seconds');
        expect(globalThis.toastr.warning.mock.calls[0][0]).toContain('it did not answer within 45 seconds');
    });

    it('sends its picks whole within the saved Lore budget, the most needed always, and says how many it left out', async () => {
        // Two long entries, each under 1,000 tokens, together over it.
        const words = count => Array.from({ length: count }, (_, index) => `word${index}`).join(' ');
        host.books['Harbor Atlas'] = { entries: { 0: { ...LIGHTHOUSE, content: words(600) }, 1: { ...TIDEWARDENS, content: words(500) } } };
        postChatCompletion.mockResolvedValue(pickOf(1, 2));
        const roomy = await prepareLoreForReply('normal', settings);
        expect(roomy.sentPicks.map(pick => pick.title)).toEqual(['Lighthouse of Vell', 'Tidewardens']);

        // At the least budget, which a saved value below it reads as, the lighthouse, picked first, goes alone.
        const tight = await prepareLoreForReply('normal', { ...settings, lorebase_lore_budget_tokens: 1 });
        expect(tight.picks.map(pick => pick.title)).toEqual(['Lighthouse of Vell', 'Tidewardens']);
        expect(tight.sentPicks.map(pick => pick.title)).toEqual(['Lighthouse of Vell']);
        expect(log.verbose).toHaveBeenCalledWith(expect.stringMatching(/^LoreBase: sends 1 pick whole, about [0-9]+ tokens; the lore budget leaves out 1 more$/u));
    });

    it("measures an entry the living lorebook updated by the text this chat sends, its vectors still the lorebook's", async () => {
        const words = count => Array.from({ length: count }, (_, index) => `word${index}`).join(' ');
        const { livingEntryKey, textHash } = await import('../src/shared/living-lore-core.js');
        host.books['Harbor Atlas'] = { entries: { 0: { ...LIGHTHOUSE, content: 'Short.' }, 1: { ...TIDEWARDENS, content: words(500) } } };
        postChatCompletion.mockResolvedValue(pickOf(1, 2));
        const { chat, chatMetadata } = host.context;
        const tight = { ...settings, lorebase_lore_budget_tokens: 1 };
        expect((await prepareLoreForReply('normal', tight)).sentPicks).toHaveLength(2);

        host.settings.vecttauri.living_lore_enabled = true;
        host.context.chat = chat.map((message, index) => ({ ...message, send_date: `day ${index}` }));
        host.context.chatMetadata = { ...chatMetadata, vecttauri_living_lore: { entries: { [livingEntryKey('Harbor Atlas', 0)]: {
            baseHash: textHash('Short.'), versions: [{ text: words(600), anchor: 'day 0', readTo: { at: 1, key: 1 }, changes: [] }],
        } } } };
        try {
            expect((await prepareLoreForReply('normal', tight)).sentPicks.map(pick => pick.title)).toEqual(['Lighthouse of Vell']);
            expect(host.books['Harbor Atlas'].entries[0].content).toBe('Short.');
        } finally {
            delete host.settings.vecttauri.living_lore_enabled;
            Object.assign(host.context, { chat, chatMetadata });
        }
    });

    it("sends the lorebook's text for a persona entry named only by a merged name, until the persona is followed", async () => {
        const words = count => Array.from({ length: count }, (_, index) => `word${index}`).join(' ');
        const { livingEntryKey, textHash } = await import('../src/shared/living-lore-core.js');
        host.books['Harbor Atlas'] = { entries: { 0: { ...LIGHTHOUSE, content: 'Short.' }, 1: { ...TIDEWARDENS, content: words(500) } } };
        postChatCompletion.mockResolvedValue(pickOf(1, 2));
        const { chat, chatMetadata } = host.context;
        const tight = { ...settings, lorebase_lore_budget_tokens: 1 };
        host.settings.vecttauri.living_lore_enabled = true;
        host.settings.vecttauri.living_lore_follow_persona = false;
        host.merges = { Wren: ['Lighthouse of Vell'] };
        host.context.chat = chat.map((message, index) => ({ ...message, send_date: `day ${index}` }));
        host.context.chatMetadata = { ...chatMetadata, vecttauri_living_lore: { entries: { [livingEntryKey('Harbor Atlas', 0)]: {
            baseHash: textHash('Short.'), versions: [{ text: words(600), anchor: 'day 0', readTo: { at: 1, key: 1 }, changes: [] }],
        } } } };
        try {
            // Its merged name makes the entry the persona's: the lorebook's short text stands, so both picks fit.
            expect((await prepareLoreForReply('normal', tight)).sentPicks.map(pick => pick.title)).toEqual(['Lighthouse of Vell', 'Tidewardens']);
            // Followed, the chat's updated text stands in, too long for both within the budget.
            host.settings.vecttauri.living_lore_follow_persona = true;
            expect((await prepareLoreForReply('normal', tight)).sentPicks.map(pick => pick.title)).toEqual(['Lighthouse of Vell']);
        } finally {
            delete host.settings.vecttauri.living_lore_enabled;
            delete host.settings.vecttauri.living_lore_follow_persona;
            host.merges = {};
            Object.assign(host.context, { chat, chatMetadata });
        }
    });

    it('asks for no pick when the scene leaves the lore no share', async () => {
        postChatCompletion.mockResolvedValue(pickOf(1, 2));
        const lore = await prepareLoreForReply('normal', { ...settings, _sceneBudget: { caps: { lore: 0 } } });
        expect(lore).toBeNull();
        expect(postChatCompletion).not.toHaveBeenCalled();
    });

    it('keeps the lore within its share of a split scene budget, below the saved budget', async () => {
        const words = count => Array.from({ length: count }, (_, index) => `word${index}`).join(' ');
        host.books['Harbor Atlas'] = { entries: { 0: { ...LIGHTHOUSE, content: words(600) }, 1: { ...TIDEWARDENS, content: words(500) } } };
        postChatCompletion.mockResolvedValue(pickOf(1, 2));
        const shared = await prepareLoreForReply('normal', { ...settings, _sceneBudget: { caps: { lore: 3000 } } });
        expect(shared.sentPicks.map(pick => pick.title)).toEqual(['Lighthouse of Vell']);
        const roomy = await prepareLoreForReply('normal', { ...settings, _sceneBudget: { caps: null } });
        expect(roomy.sentPicks.map(pick => pick.title)).toEqual(['Lighthouse of Vell', 'Tidewardens']);
    });

    it("passes over a pick as big as SillyTavern's whole World Info budget, sends the next, and counts it apart from those the Lore budget left out", async () => {
        postChatCompletion.mockResolvedValueOnce(pickOf(1, 2));
        host.worldInfoBudgetTokens = LIGHTHOUSE_TOKENS;
        const lore = await prepareLoreForReply('normal', settings);
        expect([lore.sentPicks, lore.oversizedPicks].map(picks => picks.map(pick => pick.title))).toEqual([['Tidewardens'], ['Lighthouse of Vell']]);
        expect(log.verbose).toHaveBeenCalledWith(expect.stringMatching(/^LoreBase: sends 1 pick whole, about [0-9]+ tokens$/u));
        expect(log.verbose).toHaveBeenCalledWith('LoreBase: passed over 1 pick as big as SillyTavern\'s whole World Info budget: "Lighthouse of Vell"');
    });

    it("asks the pick for at most the saved Pick limit, the trials' 6 while none is saved, and keeps no more", async () => {
        postChatCompletion.mockResolvedValueOnce(pickOf()).mockResolvedValueOnce(pickOf(2, 1));
        await prepareLoreForReply('normal', settings);
        expect(userContent(0)).toContain('most relevant first, at most 6:');

        const lore = await prepareLoreForReply('normal', { ...settings, lorebase_pick_limit: 1 });
        expect(userContent(1)).toContain('most relevant first, at most 1:');
        expect(lore.picks.map(pick => pick.title)).toEqual(['Tidewardens']);
        expect(postChatCompletion).toHaveBeenCalledTimes(2);
    });

    it('runs High Accuracy on a value the dropdown no longer offers, and reports it so', async () => {
        postChatCompletion.mockResolvedValueOnce(pickOf(2));
        await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'default' });
        expect(postChatCompletion).toHaveBeenCalledTimes(1);
        expect(askJev).not.toHaveBeenCalled();
        expect(recordReplyReport.mock.calls[0][0].isJev).toBe(false);
    });

    it('reads the answer, not the reasoning a thinking model writes before it', async () => {
        postChatCompletion.mockResolvedValueOnce({ content: `<think>Maybe ${JSON.stringify({ entries: [{ number: 2 }] })}</think>${pickOf(1).content}`, cutReason: null });
        const lore = await prepareLoreForReply('normal', settings);
        expect(stripReasoningBlocks).toHaveBeenCalled();
        expect(lore.picks.map(pick => pick.title)).toEqual(['Lighthouse of Vell']);
    });

    it('says where to fix a connection that cannot run, and asks nothing', async () => {
        host.connection = { ok: false, reason: 'connection_profile', problem: 'LoreBase: no connection profile is chosen. Choose one on the WorldInfo page.' };
        expect(await prepareLoreForReply('normal', settings)).toBeNull();
        expect(notifySetupIncomplete).toHaveBeenCalledWith('LoreBase',
            'LoreBase: no connection profile is chosen. Choose one on the WorldInfo page. Until then the entries selected for LoreBase stay out of replies.');
        expect(postChatCompletion).not.toHaveBeenCalled();
    });
});

describe('a turn whose call fails goes on without that lore (D14)', () => {
    it('shows the yellow toast for a failed pick, naming the call, and the reply still goes', async () => {
        postChatCompletion.mockRejectedValueOnce(Object.assign(new Error('signal timed out'), { name: 'TimeoutError' }));
        const lore = await prepareLoreForReply('normal', settings);
        const detail = "LoreBase's pick stopped, as the LoreBase model's call on profile \"p-harbor\" (openai/gpt-6-luna) failed: it did not answer "
            + 'within 30 seconds. Test connection on the LoreBase model card of the WorldInfo page tests it.';
        expect(lore).toMatchObject({ picks: [], sentPicks: [], failure: { detail } });
        expect(globalThis.toastr.warning).toHaveBeenCalledWith(
            'LoreBase could not pick the lore for this reply, so none of the entries selected for LoreBase go in. '
            + `Regenerate the message to try again. Details: ${detail}`,
            'VectFox — LoreBase left lore out', { timeOut: 30000, extendedTimeOut: 10000 });
        // The tester's report of the turn, the one the scan that follows is kept on.
        expect(recordReplyReport).toHaveBeenCalledTimes(1);
        expect(recordReplyReport.mock.calls[0][0].lore).toBe(lore);
    });

    it('says an answer that cannot be read as before, the run going on past it', async () => {
        postChatCompletion.mockResolvedValueOnce({ content: 'The lamp, I think.', cutReason: null });
        const lore = await prepareLoreForReply('normal', settings);
        expect(lore).toMatchObject({ picks: [], failure: { detail: 'its answer could not be read' } });
        expect(globalThis.toastr.warning.mock.calls[0][0]).toMatch(/Details: its answer could not be read$/u);
    });

    it("tells a Jev request Google's input filter blocked as such, with no advice to regenerate, and the reply still goes", async () => {
        askJev.mockRejectedValueOnce(Object.assign(new Error('Jev could not answer through Similharity (HTTP 502): blocked'),
            { kind: INPUT_FILTER_REFUSAL, filterReason: 'prohibited_content' }));
        const lore = await prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast' });
        expect(lore).toMatchObject({ picks: [], sentPicks: [] });
        expect(globalThis.toastr.warning).toHaveBeenCalledTimes(1);
        expect(globalThis.toastr.warning).toHaveBeenCalledWith(inputFilterRefusalMessage('prohibited_content'),
            'VectFox — LoreBase left lore out', { timeOut: 30000, extendedTimeOut: 10000 });
        expect(notifyInvalidModel).not.toHaveBeenCalled();
    });

    it('sends a model the provider refuses to the configuration toast, since regenerating cannot fix it', async () => {
        const refused = Object.assign(new Error('LoreBase: OpenRouter has no model "openai/gpt-6-lunar". Check Model in the profile.'), { kind: 'model_config' });
        postChatCompletion.mockRejectedValueOnce(refused);
        await prepareLoreForReply('normal', settings);
        expect(notifyInvalidModel).toHaveBeenCalledWith(refused.message);
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });
});

describe("the pick's run (§3.4 of InternalProject/Vectfox/plans/executed/reply-search-steps-and-cancel.md)", () => {
    const leftOutToast = detail => `LoreBase could not pick the lore for this reply, so none of the entries selected for LoreBase go in. Regenerate the message to try again. Details: ${detail}`;
    const heldUntilAborted = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    afterEach(() => vi.useRealTimers());

    it('reads the keys, and lists the vectors of the books this session has not read, each request on its step\'s signal', async () => {
        const { readBookKeys } = await import('../src/features/lorebase/lorebase-keys.js');
        const { readBookVectors } = await import('../src/features/lorebase/lorebase-vectors.js');
        postChatCompletion.mockResolvedValue(pickOf(1));
        await prepareLoreForReply('normal', settings);
        expect(readBookKeys).toHaveBeenCalledWith(['Harbor Atlas'], { signal: expect.any(AbortSignal) });
        expect(readBookVectors).toHaveBeenCalledWith(['Harbor Atlas'], settings, { signal: expect.any(AbortSignal) });
        expect(postChatCompletion.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);

        host.vectorsReadBooks = new Set(['Harbor Atlas']);
        readBookVectors.mockClear();
        await prepareLoreForReply('normal', settings);
        expect(readBookVectors).not.toHaveBeenCalled();
    });

    it('ends at the Retrieval timeout and 30 s more, cancelling the call still running, and the toast names it (D6)', async () => {
        vi.useFakeTimers();
        postChatCompletion.mockImplementationOnce(({ signal }) => heldUntilAborted(signal));
        let lore = 'waiting';
        const preparing = prepareLoreForReply('normal', { ...settings, retrieval_timeout_ms: 20000 }).then(value => { lore = value; });
        await vi.advanceTimersByTimeAsync(49900);
        expect(lore).toBe('waiting');
        await vi.advanceTimersByTimeAsync(100);
        await preparing;

        const { signal } = postChatCompletion.mock.calls[0][0];
        expect([signal.aborted, signal.reason.name]).toEqual([true, 'RunEndedError']);
        const detail = "LoreBase's pick stopped at its 50.0 s limit while the LoreBase model's call on profile \"p-harbor\" (openai/gpt-6-luna) was "
            + 'still running. Pick a faster model on the LoreBase model card of the WorldInfo page, or raise Retrieval timeout (Advanced view) on the Core page.';
        expect(lore).toMatchObject({ picks: [], sentPicks: [], failure: { detail } });
        expect(globalThis.toastr.warning.mock.calls.map(([message]) => message)).toEqual([
            `LoreBase could not pick the lore for this reply, so none of the entries selected for LoreBase go in. Regenerate the message to try again. Details: ${detail}`,
        ]);
        expect(recordReplyReport).toHaveBeenCalledTimes(1);
        expect(recordReplyReport.mock.calls[0][0]).toMatchObject({ lore, type: 'normal', isReply: true });
        expect(log.error).toHaveBeenCalledWith(expect.stringMatching(/^LoreBase: preparing the lore for this reply failed\. .* Steps: reading the lorebooks' keys on Qdrant: .*the LoreBase model's call on profile "p-harbor" \(openai\/gpt-6-luna\): 50\.0 s, cancelled\.$/u));
    });

    it('ends at the Retrieval timeout plus the configured Call timeout, not a fixed 30 s more', async () => {
        vi.useFakeTimers();
        postChatCompletion.mockImplementationOnce(({ signal }) => heldUntilAborted(signal));
        let lore = 'waiting';
        const preparing = prepareLoreForReply('normal', { ...settings, retrieval_timeout_ms: 20000, lorebase_timeout_ms: 60000 }).then(value => { lore = value; });
        await vi.advanceTimersByTimeAsync(79900);
        expect(lore).toBe('waiting');
        await vi.advanceTimersByTimeAsync(100);
        await preparing;

        expect(postChatCompletion.mock.calls[0][0].timeoutMs).toBe(60000);
        expect(postChatCompletion.mock.calls[0][0].signal.aborted).toBe(true);
        expect(lore.failure.detail).toContain("LoreBase's pick stopped at its 80.0 s limit");
    });

    it("cancels Jev's call at the limit too, naming Jev's profile", async () => {
        vi.useFakeTimers();
        askJev.mockImplementationOnce((jev, state, questions, { signal }) => heldUntilAborted(signal));
        const preparing = prepareLoreForReply('normal', { ...settings, lorebase_accuracy: 'fast', lorebase_jev_connection_profile_id: 'p-jev' });
        await vi.advanceTimersByTimeAsync(45000);
        const lore = await preparing;

        expect(askJev.mock.calls[0][3].signal.aborted).toBe(true);
        expect(lore.failure.detail).toBe("LoreBase's pick stopped at its 45.0 s limit while Jev's rating on profile \"p-jev\" (typesafe/jev-1.14) was still running. "
            + 'Raise Retrieval timeout (Advanced view) on the Core page.');
    });

    it("ends both of Jev's calls on Accurate and Fast [Jev] at the one run's limit, and the toast names the call still running", async () => {
        vi.useFakeTimers();
        // The rating takes 40 s of the run's 65: the Retrieval timeout's 20 and the LoreBase timeout's 45, once for both calls.
        askJev.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(host.jevAnswer), 40000)))
            .mockImplementationOnce((jev, state, questions, { signal }) => heldUntilAborted(signal));
        let lore = 'waiting';
        const preparing = prepareLoreForReply('normal', {
            ...settings, lorebase_accuracy: 'accurate', retrieval_timeout_ms: 20000, lorebase_timeout_ms: 45000,
        }).then(value => { lore = value; });
        await vi.advanceTimersByTimeAsync(64900);
        expect([lore, askJev.mock.calls.length]).toEqual(['waiting', 2]);
        await vi.advanceTimersByTimeAsync(100);
        await preparing;

        const { signal } = askJev.mock.calls[1][3];
        expect([signal.aborted, signal.reason.name]).toEqual([true, 'RunEndedError']);
        const detail = "LoreBase's pick stopped at its 65.0 s limit while Jev's rating of the parts on profile \"p-jev\" (typesafe/jev-1.14) was still "
            + 'running. Raise Retrieval timeout (Advanced view) on the Core page.';
        expect(lore).toMatchObject({ picks: [], sentPicks: [], failure: { detail } });
        expect(globalThis.toastr.warning.mock.calls.map(([message]) => message)).toEqual([leftOutToast(detail)]);
    });

    it('ends the run when the keys read fails, cancelling the vector listing beside it, and asks no model', async () => {
        const { readBookVectors } = await import('../src/features/lorebase/lorebase-vectors.js');
        host.keysReadError = new Error("Similharity could not read LoreBase's keys (HTTP 500): Qdrant is down");
        host.isVectorsReadHeld = true;
        expect(await prepareLoreForReply('normal', settings)).toBeNull();

        expect(readBookVectors.mock.calls[0][2].signal.aborted).toBe(true);
        expect(postChatCompletion).not.toHaveBeenCalled();
        expect(globalThis.toastr.warning.mock.calls[0][0]).toContain("Details: LoreBase's pick stopped, as reading the lorebooks' keys on Qdrant failed: "
            + "Similharity could not read LoreBase's keys (HTTP 500): Qdrant is down. Open Checks under Diagnostics on the Action page tests the vector database.");
        // No pick ran, so the tester has no report of it.
        expect(recordReplyReport).not.toHaveBeenCalled();
    });

    it('answers a try whose call passed the limit with what failed, worded for a try, and toasts nothing of its own', async () => {
        vi.useFakeTimers();
        postChatCompletion.mockImplementationOnce(({ signal }) => heldUntilAborted(signal));
        const trying = tryLoreBasePick(settings);
        await vi.advanceTimersByTimeAsync(45000);

        const detail = recordReplyReport.mock.calls[0][0].lore.failure.detail;
        expect(detail).toMatch(/^LoreBase's pick stopped at its 45\.0 s limit while the LoreBase model's call/u);
        expect(await trying).toEqual({ problem: `LoreBase could not pick the lore for the next reply. Details: ${detail}` });
        expect(recordReplyReport.mock.calls[0][0]).toMatchObject({ type: 'try', isReply: false });
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });
});

describe('the World Info scan that follows the reply (§5.7)', () => {
    const scannedBooks = () => ({
        globalLore: Object.values(host.books['Harbor Atlas'].entries).map(entry => ({ ...entry, world: 'Harbor Atlas', key: [entry.comment.toLowerCase()] })),
        characterLore: [], chatLore: [], personaLore: [],
    });
    const scan = async () => {
        const loaded = scannedBooks();
        await host.handlers.worldinfo_entries_loaded(loaded);
        return loaded;
    };
    // The picks the scan holds, each in its block.
    const picksIn = loaded => loaded.globalLore.filter(entry => entry.content.startsWith('<VectLorebook>'));

    const noRetrieval = async () => {};
    const tidewardensSent = {
        ...TIDEWARDENS, world: 'Harbor Atlas', key: [], constant: false, delayUntilRecursion: false, excludeRecursion: false, group: '', useProbability: false,
        order: expect.any(Number), content: `<VectLorebook>\n<Tidewardens>\n${TIDEWARDENS.content}\n</Tidewardens>\n</VectLorebook>`,
    };

    it('returns the prepared block size for context reporting and holds the original picks', async () => {
        postChatCompletion.mockResolvedValueOnce(pickOf(2));
        const shared = { ...settings, eventbase_shared_budget: true };
        const bytes = await prepareLoreBesideRetrieval('normal', shared, noRetrieval);
        expect(bytes).toBe(new TextEncoder().encode(tidewardensSent.content).length);
        expect(picksIn(await scan())).toEqual([tidewardensSent]);
        expect(await prepareLoreBesideRetrieval('normal', { ...shared, lorebase_enabled: false }, noRetrieval)).toBe(0);
        expect(postChatCompletion).toHaveBeenCalledTimes(1);
    });

    it('measures the same Jev block the scan activates without requesting another rating', async () => {
        const shared = { ...settings, eventbase_shared_budget: true, lorebase_accuracy: 'fast' };
        const bytes = await prepareLoreBesideRetrieval('normal', shared, noRetrieval);
        const [pick] = picksIn(await scan());
        expect(bytes).toBe(new TextEncoder().encode(pick.content).length);
        expect(askJev).toHaveBeenCalledTimes(1);
    });

    it('sends the pick whole, and keeps every selected entry from firing by its keys', async () => {
        postChatCompletion.mockResolvedValueOnce(pickOf(2));
        expect(await prepareLoreBesideRetrieval('normal', settings, noRetrieval)).toBe(new TextEncoder().encode(tidewardensSent.content).length);
        const loaded = await scan();

        expect(loaded.globalLore.map(entry => entry.key)).toEqual([[], []]);
        expect(picksIn(loaded)).toEqual([tidewardensSent]);
    });

    it('holds the picks only once the retrieval beside them is done, so a scan before then gets none of them (§6.8)', async () => {
        postChatCompletion.mockResolvedValueOnce(pickOf(2));
        let finishRetrieval;
        const interceptor = prepareLoreBesideRetrieval('normal', settings, () => new Promise(resolve => { finishRetrieval = resolve; }));
        // The pick is done, and reported, while the retrieval still runs.
        await vi.waitFor(() => expect(log.lifecycle).toHaveBeenCalled());
        const between = await scan();
        expect(picksIn(between)).toEqual([]);
        expect(between.globalLore.map(entry => entry.key)).toEqual([[], []]);

        finishRetrieval();
        await interceptor;
        expect(picksIn(await scan())).toEqual([tidewardensSent]);
    });

    it('runs what waits for its text once both are done, and holds the picks only after', async () => {
        postChatCompletion.mockResolvedValueOnce(pickOf(2));
        const told = [];
        let finishQuotes;
        const beforeHold = vi.fn(() => new Promise(resolve => { finishQuotes = resolve; }));
        const interceptor = prepareLoreBesideRetrieval('normal', settings, async () => { told.push('retrieved'); }, {}, text => told.push(text), { beforeHold });
        await vi.waitFor(() => expect(beforeHold).toHaveBeenCalledTimes(1));
        expect(told).toEqual(['retrieved', expect.stringContaining('tidewardens')]);
        expect(picksIn(await scan())).toEqual([]);
        finishQuotes();
        await interceptor;
        expect(picksIn(await scan())).toEqual([tidewardensSent]);
    });

    it('holds the picks when the retrieval beside them fails, and throws its failure again, as the reply goes on', async () => {
        postChatCompletion.mockResolvedValueOnce(pickOf(2));
        const timedOut = new Error('EventBase retrieval timed out');
        await expect(prepareLoreBesideRetrieval('normal', settings, async () => { throw timedOut; })).rejects.toBe(timedOut);
        expect(picksIn(await scan())).toEqual([tidewardensSent]);
    });

    it("sends no selected entry on a quiet generation's scan, which gets no pick (D8)", async () => {
        postChatCompletion.mockResolvedValueOnce(pickOf(2));
        await prepareLoreBesideRetrieval('normal', settings, noRetrieval);
        afterCommands('quiet', { quietToLoud: false });
        await prepareLoreBesideRetrieval('quiet', settings, noRetrieval);
        const loaded = await scan();

        expect(picksIn(loaded)).toEqual([]);
        expect(loaded.globalLore.map(entry => entry.key)).toEqual([[], []]);
    });

    it('sends none of the selected entries when the pick fails (D14)', async () => {
        postChatCompletion.mockRejectedValueOnce(new Error('Too Many Requests'));
        await prepareLoreBesideRetrieval('normal', settings, noRetrieval);
        const loaded = await scan();
        expect(picksIn(loaded)).toEqual([]);
        expect(loaded.globalLore.map(entry => entry.key)).toEqual([[], []]);
    });
});

describe('the tester (§5.10)', () => {
    const replyChat = [{ name: 'Wren', mes: 'Who keeps it tonight?' }];
    const noRetrieval = async () => {};

    it('follows the replies from start-up', () => {
        expect(testerStartUps).toBe(1);
    });

    it("hands it each reply's lore with the books read, the type, whether Jev picked and the seconds, then what the scan reads", async () => {
        postChatCompletion.mockResolvedValueOnce(pickOf(2));
        await prepareLoreBesideRetrieval('swipe', settings, noRetrieval, { chat: replyChat, maxContext: 8000 });

        expect(recordReplyReport).toHaveBeenCalledTimes(1);
        const [{ lore, books, type, isJev, seconds }] = recordReplyReport.mock.calls[0];
        expect(lore.picks.map(pick => pick.title)).toEqual(['Tidewardens']);
        expect(books).toEqual([{
            bookName: 'Harbor Atlas', entries: [LIGHTHOUSE, TIDEWARDENS],
            keysByUid: { 0: ['keys of Lighthouse of Vell'], 1: ['keys of Tidewardens'] },
            descriptionsByUid: { 0: 'description of Lighthouse of Vell', 1: 'description of Tidewardens' },
        }]);
        expect([type, isJev]).toEqual(['swipe', false]);
        expect(seconds).toBeGreaterThanOrEqual(0);
        expect(keepReplyScan).toHaveBeenCalledWith(lore, { chat: replyChat, maxContext: 8000, type: 'swipe' });
    });

    it('hands it nothing to report for a generation LoreBase picks nothing for', async () => {
        afterCommands('quiet', { quietToLoud: false });
        await prepareLoreBesideRetrieval('quiet', settings, noRetrieval, { chat: replyChat, maxContext: 8000 });
        expect(recordReplyReport).not.toHaveBeenCalled();
        expect(keepReplyScan).toHaveBeenCalledWith(null, { chat: replyChat, maxContext: 8000, type: 'quiet' });
    });

    it('closes the pick\'s report, and holds nothing, when the user stops during the retrieval after the pick was made', async () => {
        postChatCompletion.mockResolvedValueOnce(pickOf(2));
        let finishRetrieval;
        const stop = new AbortController();
        const interceptor = prepareLoreBesideRetrieval('normal', settings, () => new Promise(resolve => { finishRetrieval = resolve; }),
            { chat: replyChat, maxContext: 8000 }, undefined, { signal: stop.signal });
        await vi.waitFor(() => expect(recordReplyReport).toHaveBeenCalledTimes(1));
        stop.abort();
        finishRetrieval();
        expect(await interceptor).toBe(0);

        const [{ lore }] = recordReplyReport.mock.calls.at(-1);
        expect(endReplyReport).toHaveBeenCalledWith(lore);
        expect(keepReplyScan).toHaveBeenCalledWith(null, { chat: replyChat, maxContext: 8000, type: 'normal' });
    });
});
