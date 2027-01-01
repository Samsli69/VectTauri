/**
 * LoreBase's keys (src/features/lorebase/lorebase-keys.js, plan D15 and D17 of InternalProject/Vectfox/plans/
 * executed/lorebook-semantic-overhaul-passage-index.md): written for entries that have none, or for every one given on
 * Regenerate keys, at most 6 calls at once, an unreadable answer asked again up to 3 asks; each written entry's keys and
 * description go to Similharity's key route, a failed one is marked and named in a toast; and nothing is written off
 * Qdrant or without LoreBase's model; one entry's keys and description are regenerated to read, or stored as the user
 * edited them; every write names the entry's title and sends its description, the one stored when none is given, as a
 * write replaces the whole record, and a read gives both back; a keys file's keys are stored with no LLM call; one
 * book's keys are deleted alone; the keys of the entries a book no longer holds are deleted, so a new entry SillyTavern
 * gives a deleted one's uid gets keys of its own; a change of where a book's keys stand notes the book as changed (§6 of
 * InternalProject/Vectfox/plans/executed/public-api-writes.md); and every call makes Similharity's Qdrant ready first.
 * The progress panel's runs and Delete all are LoreBase's storage module's (tests/lorebase-storage.test.js).
 * Similharity's routes are a fetch stand-in holding the keys, titles and descriptions in memory, each write replacing an
 * entry's whole record as Qdrant's does.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ connection: { ok: true }, ask: null, getBackend: null, order: [], standing: null, books: {} }));

vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: vi.fn(), error: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn() } }));
vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({ 'Content-Type': 'application/json' }) }));
vi.mock('../src/sillytavern/world-info.js', () => ({ loadWorldInfo: async bookName => host.books[bookName] ?? null }));
vi.mock('../src/shared/model-config-notifier.js', () => ({ notifyInvalidModel: vi.fn() }));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: { vecttauri: { vector_backend: 'qdrant' } }, saveSettingsDebounced: vi.fn() }));
vi.mock('../src/features/vector-backend/index.js', () => ({ clearCollectionMetadataCache: vi.fn(), getBackend: (...args) => host.getBackend(...args) }));
vi.mock('../src/shared/similharity-plugin.js', () => ({ similharityStanding: () => host.standing, PLUGIN_UPDATE_INSTRUCTIONS: 'Update Similharity.' }));
vi.mock('../src/features/lorebase/lorebase-connection.js', () => ({
    askOnLoreBase: (connection, options) => {
        host.askOptions = options;
        return (...args) => host.ask(...args);
    },
    resolveLoreBaseLlmConfig: () => host.connection,
    describeLoreBaseConnectionProblem: (reason, problem) => `${problem} Until then the entries selected for LoreBase stay out of replies.`,
}));
// What keys need is lorebase-setup.js's (keyWritingProblem), read here as it is: its other checks stand in.
vi.mock('../src/features/embedding/index.js', () => ({ embeddingSetupProblem: () => '' }));
vi.mock('../src/features/lorebase/lorebase-jev.js', () => ({ resolveJevConnection: () => ({ ok: true }) }));
vi.mock('../src/features/lorebase/lorebase-switch.js', () => ({ isLoreBaseBackend: settings => settings?.vector_backend === 'qdrant' }));
// The books card's and the public API's notification of a changed book, whose settling is lorebase-book-changes.test.js's.
vi.mock('../src/features/lorebase/lorebase-book-changes.js', () => ({ noteLoreBookChanged: vi.fn() }));

const BOOK = 'Harbor Atlas';
const entry = (uid, comment) => ({ uid, comment, content: `${comment} stands by the harbor.` });
const QDRANT = { vector_backend: 'qdrant' };

let stored;
let storedTitles;
let storedDescriptions;
let routeCalls;
let keysModule;

function answerWith(keys, description = 'A place by the harbor; use when the scene is there.') {
    return [{ keys, description }];
}

// An answer parseJsonArrayFromLlm reads with no list of keys in it.
const UNREADABLE = [{ names: [] }];
// What the stand-in model answers for an entry: keys and a description named by the entry's first word.
const firstWordOf = messages => messages[1].content.split('\n')[2].split(' ')[0];

beforeEach(async () => {
    vi.resetModules();
    globalThis.toastr = { warning: vi.fn() };
    stored = {};
    storedTitles = {};
    storedDescriptions = {};
    routeCalls = [];
    host.order = [];
    host.books = {};
    host.standing = { isFound: true, version: '3.4.14', requiredVersion: '3.4.14', isCurrent: true };
    host.getBackend = vi.fn(async () => { host.order.push('ready'); });
    globalThis.fetch = vi.fn(async (url, { body }) => {
        const request = JSON.parse(body);
        routeCalls.push({ url, request });
        host.order.push(url);
        if (url.endsWith('/read')) {
            const of = all => Object.fromEntries(request.books.map(book => [book, { ...(all[book] ?? {}) }]));
            return { ok: true, json: async () => ({ books: of(stored), titles: of(storedTitles), descriptions: of(storedDescriptions) }) };
        }
        if (url.endsWith('/delete') && request.uids) {
            const book = stored[request.books[0]] ?? {};
            const deleted = request.uids.filter(uid => Object.hasOwn(book, uid)).length;
            for (const uid of request.uids) {
                delete book[uid];
                delete storedDescriptions[request.books[0]]?.[uid];
            }
            return { ok: true, json: async () => ({ deleted }) };
        }
        if (url.endsWith('/delete')) {
            const books = request.books ?? Object.keys(stored);
            const deleted = books.reduce((count, book) => count + Object.keys(stored[book] ?? {}).length, 0);
            for (const book of books) {
                delete stored[book];
                delete storedDescriptions[book];
            }
            return { ok: true, json: async () => ({ deleted }) };
        }
        for (const { uid, keys, title, description } of request.entries) {
            (stored[request.book] ??= {})[uid] = keys;
            if (title !== undefined) (storedTitles[request.book] ??= {})[uid] = title;
            else delete storedTitles[request.book]?.[uid];
            if (description !== undefined) (storedDescriptions[request.book] ??= {})[uid] = description;
            else delete storedDescriptions[request.book]?.[uid];
        }
        return { ok: true, json: async () => ({ written: request.entries.length }) };
    });
    host.connection = { ok: true };
    host.ask = vi.fn(async messages => answerWith([`keys from ${firstWordOf(messages)}`], `description of ${firstWordOf(messages)}`));
    keysModule = await import('../src/features/lorebase/lorebase-keys.js');
});

describe('writing keys', () => {
    it('reads what Qdrant holds first, writes only the entries with none, each with its description, and marks them ready', async () => {
        stored[BOOK] = { 0: ['old keys'] };
        storedDescriptions[BOOK] = { 0: 'old description' };
        const result = await keysModule.writeKeys(BOOK, [entry(0, 'Lighthouse'), entry(1, 'Tidewardens')], QDRANT);

        expect(result).toEqual({ written: 1, failed: 0, stopped: 0 });
        expect(host.ask).toHaveBeenCalledTimes(1);
        expect(routeCalls.map(call => call.url)).toEqual(['/api/plugins/similharity/lorebase/keys/read', '/api/plugins/similharity/lorebase/keys/write']);
        expect(routeCalls[1].request).toEqual({
            book: BOOK, entries: [{ uid: '1', keys: ['keys from Tidewardens'], title: 'Tidewardens', description: 'description of Tidewardens' }],
        });
        expect(keysModule.keyStateOf(BOOK, '0')).toEqual({ status: 'ready', keys: ['old keys'] });
        expect(keysModule.keyStateOf(BOOK, '1')).toEqual({ status: 'ready', keys: ['keys from Tidewardens'] });
        expect(keysModule.storedDescriptionsOf(BOOK)).toEqual({ 0: 'old description', 1: 'description of Tidewardens' });
    });

    it('asks with the keys request: room for the answer and thinking, the model\'s own effort, keys marking the record', async () => {
        await keysModule.writeKeys(BOOK, [entry(0, 'Lighthouse')], QDRANT);
        expect(host.ask.mock.calls[0][1]).toEqual({ maxTokens: 11000, reasoningEffort: null, identKeys: ['keys'] });
    });

    it('writes every entry given again on Regenerate keys, keys or not', async () => {
        stored[BOOK] = { 0: ['old keys'] };
        await keysModule.readBookKeys([BOOK]);
        const result = await keysModule.writeKeys(BOOK, [entry(0, 'Lighthouse'), entry(1, 'Tidewardens')], QDRANT, { isRegenerating: true });

        expect(result).toEqual({ written: 2, failed: 0, stopped: 0 });
        expect(stored[BOOK]).toEqual({ 0: ['keys from Lighthouse'], 1: ['keys from Tidewardens'] });
        expect(storedDescriptions[BOOK]).toEqual({ 0: 'description of Lighthouse', 1: 'description of Tidewardens' });
    });

    it('asks an unreadable answer again, up to 3 asks, then marks the entry failed and names it in a toast', async () => {
        host.ask = vi.fn(async () => UNREADABLE);
        const result = await keysModule.writeKeys(BOOK, [entry(4, 'Drowned Bell')], QDRANT);

        expect(result).toEqual({ written: 0, failed: 1, stopped: 0 });
        expect(host.ask).toHaveBeenCalledTimes(3);
        expect(keysModule.keyStateOf(BOOK, '4')).toEqual({ status: 'failed', detail: 'its answer did not hold a list of keys and a description' });
        expect(globalThis.toastr.warning.mock.calls[0][0]).toContain('could not write the keys of "Drowned Bell" in lorebook "Harbor Atlas"');
        expect(globalThis.toastr.warning.mock.calls[0][0]).toContain("Generate keys on VectFox's WorldInfo page writes them again, and only them");
    });

    it('asks again an answer whose keys come with no description, and writes once an ask gives both', async () => {
        host.ask = vi.fn().mockResolvedValueOnce([{ keys: ['bell'] }]).mockResolvedValue(answerWith(['bell'], 'The drowned bell; use when it rings.'));
        expect(await keysModule.writeKeys(BOOK, [entry(4, 'Drowned Bell')], QDRANT)).toEqual({ written: 1, failed: 0, stopped: 0 });
        expect(host.ask).toHaveBeenCalledTimes(2);
        expect(storedDescriptions[BOOK]).toEqual({ 4: 'The drowned bell; use when it rings.' });
    });

    it('keeps an answer of no keys at once, as an empty list, with no second ask and no toast', async () => {
        host.ask = vi.fn(async () => answerWith([]));
        const result = await keysModule.writeKeys(BOOK, [entry(4, 'Section marker')], QDRANT);

        expect(result).toEqual({ written: 1, failed: 0, stopped: 0 });
        expect(host.ask).toHaveBeenCalledTimes(1);
        expect(stored[BOOK]).toEqual({ 4: [] });
        expect(keysModule.keyStateOf(BOOK, '4')).toEqual({ status: 'ready', keys: [] });
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });

    it('gives each ask 90 seconds, and says so on an entry whose asks all ran past it, not that they were aborted', async () => {
        const aborted = () => Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
        host.ask = vi.fn(async () => { throw aborted(); });
        const result = await keysModule.writeKeys(BOOK, [entry(4, 'Zankensoki')], QDRANT);

        expect(host.askOptions.timeoutMs).toBe(90000);
        expect(result).toEqual({ written: 0, failed: 1, stopped: 0 });
        expect(host.ask).toHaveBeenCalledTimes(3);
        expect(keysModule.keyStateOf(BOOK, '4')).toEqual({ status: 'failed', detail: 'The LoreBase model did not answer within 90 seconds.' });
    });

    it('takes a failed call as an ask, and writes the keys once a later ask answers', async () => {
        host.ask = vi.fn().mockRejectedValueOnce(new Error('upstream timeout')).mockResolvedValue(answerWith(['bell']));
        const result = await keysModule.writeKeys(BOOK, [entry(4, 'Drowned Bell')], QDRANT);

        expect(result).toEqual({ written: 1, failed: 0, stopped: 0 });
        expect(host.ask).toHaveBeenCalledTimes(2);
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });

    // Stop pressed as the model's answer arrives: the write goes out on the run's signal, which a real fetch refuses
    // at once, so nothing is written, the entry keeps no keys and counts stopped.
    it('writes nothing for an entry whose ask answers as its run is stopped, counting it stopped and leaving it keyless', async () => {
        const run = new AbortController();
        host.ask = vi.fn(async () => {
            run.abort();
            return answerWith(['late keys'], 'a late description');
        });
        const routeFetch = globalThis.fetch.getMockImplementation();
        globalThis.fetch = vi.fn(async (url, init) => {
            if (url.endsWith('/write') && init.signal?.aborted) throw init.signal.reason;
            return routeFetch(url, init);
        });
        const result = await keysModule.writeKeys(BOOK, [entry(0, 'Lighthouse')], QDRANT, { run: { signal: run.signal } });

        expect(result).toEqual({ written: 0, failed: 0, stopped: 1 });
        expect(routeCalls.some(call => call.url.endsWith('/write'))).toBe(false);
        expect(stored[BOOK]?.['0']).toBeUndefined();
        expect(keysModule.keyStateOf(BOOK, '0')).toEqual({ status: 'missing' });
    });

    it('runs at most 6 key calls at once', async () => {
        let running = 0;
        let most = 0;
        host.ask = vi.fn(async () => {
            running += 1;
            most = Math.max(most, running);
            await new Promise(resolve => setTimeout(resolve, 5));
            running -= 1;
            return answerWith(['harbor']);
        });
        const entries = Array.from({ length: 14 }, (_, uid) => entry(uid, `Pier ${uid}`));
        const result = await keysModule.writeKeys(BOOK, entries, QDRANT);

        expect(result).toEqual({ written: 14, failed: 0, stopped: 0 });
        expect(most).toBe(6);
    });

    it('runs as many key calls at once as Entries at once says, held to 8', async () => {
        const { extension_settings } = await import('../src/sillytavern/settings.js');
        let running = 0;
        let most = 0;
        host.ask = vi.fn(async () => {
            running += 1;
            most = Math.max(most, running);
            await new Promise(resolve => setTimeout(resolve, 5));
            running -= 1;
            return answerWith(['harbor']);
        });
        const entries = Array.from({ length: 12 }, (_, uid) => entry(uid, `Pier ${uid}`));
        extension_settings.vecttauri.lorebase_key_calls_at_once = 2;
        await keysModule.writeKeys(BOOK, entries, QDRANT);
        expect(most).toBe(2);

        most = 0;
        extension_settings.vecttauri.lorebase_key_calls_at_once = 40;
        await keysModule.writeKeys('Desert Atlas', entries, QDRANT);
        expect(most).toBe(8);
        delete extension_settings.vecttauri.lorebase_key_calls_at_once;
    });

    it('tells its listeners when an entry starts being written and when it is done', async () => {
        const seen = [];
        keysModule.onKeyStateChange(bookName => seen.push(`${bookName}: ${keysModule.keyStateOf(bookName, '0').status}`));
        await keysModule.writeKeys(BOOK, [entry(0, 'Lighthouse')], QDRANT);
        expect(seen).toEqual([`${BOOK}: writing`, `${BOOK}: ready`]);
    });

    it('writes nothing for an entry deleted while the model was asked, leaving it keyless and counting it neither written nor failed', async () => {
        host.books[BOOK] = { entries: { 0: entry(0, 'Lighthouse') } };
        host.ask = vi.fn(async () => {
            delete host.books[BOOK].entries[0];
            return answerWith(['lighthouse'], 'The lighthouse; use at night.');
        });
        const result = await keysModule.writeKeys(BOOK, [entry(0, 'Lighthouse')], QDRANT);

        expect(result).toEqual({ written: 0, failed: 0, stopped: 0 });
        expect(routeCalls.some(call => call.url.endsWith('/write'))).toBe(false);
        expect(stored[BOOK]?.['0']).toBeUndefined();
        expect(keysModule.keyStateOf(BOOK, '0')).toEqual({ status: 'missing' });
        expect(globalThis.toastr.warning).not.toHaveBeenCalled();
    });

    it('writes nothing for an entry edited while the model was asked, marks it failed and names why', async () => {
        host.books[BOOK] = { entries: { 0: entry(0, 'Lighthouse'), 1: entry(1, 'Tidewardens') } };
        host.ask = vi.fn(async messages => {
            if (messages[1].content.includes('Lighthouse')) host.books[BOOK].entries[0] = { ...entry(0, 'Lighthouse'), content: 'The lighthouse burned down.' };
            else host.books[BOOK].entries[1] = { ...entry(1, 'Tidewardens'), comment: 'Harbor Wardens' };
            return answerWith(['keys from the old text'], 'The old text; use when it is named.');
        });
        const result = await keysModule.writeKeys(BOOK, [entry(0, 'Lighthouse'), entry(1, 'Tidewardens')], QDRANT);

        expect(result).toEqual({ written: 0, failed: 2, stopped: 0 });
        expect(routeCalls.some(call => call.url.endsWith('/write'))).toBe(false);
        expect(stored[BOOK]).toBeUndefined();
        expect(keysModule.keyStateOf(BOOK, '0')).toMatchObject({ status: 'failed', detail: expect.stringContaining('The entry changed while its keys were being written') });
        expect(keysModule.keyStateOf(BOOK, '1')).toMatchObject({ status: 'failed', detail: expect.stringContaining('The entry changed while its keys were being written') });
        expect(globalThis.toastr.warning).toHaveBeenCalledTimes(1);
        expect(globalThis.toastr.warning.mock.calls[0][0]).toContain('could not write the keys of');
    });
});

describe("editing one entry's keys", () => {
    it("regenerates an entry's keys and description from the model and stores nothing", async () => {
        expect(await keysModule.regenerateKeys(entry(2, 'Tide clock'), QDRANT)).toEqual({ keys: ['keys from Tide'], description: 'description of Tide' });
        expect(globalThis.fetch).not.toHaveBeenCalled();
        expect(keysModule.keyStateOf(BOOK, '2')).toEqual({ status: 'missing' });
    });

    it("rewrites an entry's keys and description from the scenes its pick missed, asking with them, and stores nothing", async () => {
        const scenes = [{ id: 's1', lastUserMessage: 'Is the tide turning?' }];
        expect(await keysModule.rewriteKeys(entry(2, 'Tide clock'), { keys: ['tide'], description: 'The clock.' }, scenes, QDRANT))
            .toEqual({ keys: ['keys from Tide'], description: 'description of Tide' });
        expect(host.ask.mock.calls.at(-1)[0][1].content).toContain('- Is the tide turning?');
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('asks no more once its Stop is pressed, and rejects with the stop', async () => {
        const controller = new AbortController();
        host.ask = vi.fn(async () => { controller.abort(); throw new Error('cancelled'); });
        await expect(keysModule.rewriteKeys(entry(2, 'Tide clock'), { keys: [], description: '' }, [{ id: 's1', lastUserMessage: 'Tide?' }], QDRANT, { signal: controller.signal }))
            .rejects.toMatchObject({ name: 'AbortError' });
        expect(host.ask).toHaveBeenCalledTimes(1);
    });

    it('regenerates nothing off Qdrant or without the model, and keeps a refused model\'s kind', async () => {
        await expect(keysModule.regenerateKeys(entry(2, 'Tide clock'), { vector_backend: 'standard' })).rejects.toThrow('Choose Qdrant as the vector backend');
        host.ask = vi.fn(async () => { throw Object.assign(new Error('The model openai/gpt-7 does not exist.'), { kind: 'model_config' }); });
        await expect(keysModule.regenerateKeys(entry(2, 'Tide clock'), QDRANT)).rejects.toMatchObject({ kind: 'model_config' });
        expect(host.ask).toHaveBeenCalledTimes(1);
    });

    it('stores the keys the user edited in place of a failed state, tells the listeners, and notes the book as changed', async () => {
        host.ask = vi.fn(async () => UNREADABLE);
        await keysModule.writeKeys(BOOK, [entry(4, 'Drowned Bell')], QDRANT);
        expect(keysModule.keyStateOf(BOOK, '4').status).toBe('failed');
        const seen = [];
        keysModule.onKeyStateChange(bookName => seen.push(keysModule.keyStateOf(bookName, '4')));
        const { noteLoreBookChanged } = await import('../src/features/lorebase/lorebase-book-changes.js');
        vi.mocked(noteLoreBookChanged).mockClear();

        await keysModule.saveEditedKeys(BOOK, entry(4, 'Drowned Bell'), ['drowned bell', 'bell tower'], 'The drowned bell; use when it rings.');
        expect(noteLoreBookChanged.mock.calls).toEqual([[BOOK]]);
        expect(routeCalls.at(-1)).toEqual({
            url: '/api/plugins/similharity/lorebase/keys/write',
            request: { book: BOOK, entries: [{ uid: '4', keys: ['drowned bell', 'bell tower'], title: 'Drowned Bell', description: 'The drowned bell; use when it rings.' }] },
        });
        expect(stored[BOOK]['4']).toEqual(['drowned bell', 'bell tower']);
        expect(seen).toEqual([{ status: 'ready', keys: ['drowned bell', 'bell tower'] }]);
        expect(keysModule.storedDescriptionsOf(BOOK)).toEqual({ 4: 'The drowned bell; use when it rings.' });
    });

    it('keeps the stored description when edited keys come with none, reading the book first when this session has not', async () => {
        stored[BOOK] = { 0: ['old keys'] };
        storedDescriptions[BOOK] = { 0: 'The lighthouse; use at night.' };
        await keysModule.saveEditedKeys(BOOK, entry(0, 'Lighthouse'), ['lighthouse', 'lamp']);
        expect(routeCalls.map(call => call.url)).toEqual(['/api/plugins/similharity/lorebase/keys/read', '/api/plugins/similharity/lorebase/keys/write']);
        expect(routeCalls.at(-1).request.entries).toEqual([{ uid: '0', keys: ['lighthouse', 'lamp'], title: 'Lighthouse', description: 'The lighthouse; use at night.' }]);

        await keysModule.saveEditedKeys(BOOK, entry(0, 'Lighthouse'), ['lighthouse']);
        expect(routeCalls.map(call => call.url).filter(url => url.endsWith('/read'))).toHaveLength(1);
        expect(storedDescriptions[BOOK]).toEqual({ 0: 'The lighthouse; use at night.' });
    });

    it('stores an empty description as the user left it, and sends none for an entry stored with none', async () => {
        stored[BOOK] = { 0: ['old keys'], 1: ['tide'] };
        storedDescriptions[BOOK] = { 0: 'The lighthouse; use at night.' };
        await keysModule.readBookKeys([BOOK]);
        await keysModule.saveEditedKeys(BOOK, entry(0, 'Lighthouse'), ['lighthouse'], '');
        await keysModule.saveEditedKeys(BOOK, entry(1, 'Tidewardens'), ['tidewardens']);
        expect(routeCalls.filter(call => call.url.endsWith('/write')).map(call => call.request.entries[0])).toEqual([
            { uid: '0', keys: ['lighthouse'], title: 'Lighthouse', description: '' },
            { uid: '1', keys: ['tidewardens'], title: 'Tidewardens' },
        ]);
        expect(keysModule.storedDescriptionsOf(BOOK)).toEqual({ 0: '' });
    });

    it('throws what Similharity answered when the edited keys cannot be stored, and keeps the old keys', async () => {
        stored[BOOK] = { 0: ['old keys'] };
        await keysModule.readBookKeys([BOOK]);
        globalThis.fetch = vi.fn(async () => ({ ok: false, status: 500, statusText: 'Server Error', text: async () => '{"error":"Qdrant is down"}' }));
        await expect(keysModule.saveEditedKeys(BOOK, entry(0, 'Lighthouse'), ['new keys'])).rejects.toThrow("Similharity could not write LoreBase's keys (HTTP 500)");
        expect(keysModule.keyStateOf(BOOK, '0')).toEqual({ status: 'ready', keys: ['old keys'] });
    });

    it('refuses to save edited keys while keys are being asked for, and stores them once the writing ends', async () => {
        stored[BOOK] = { 0: ['old keys'] };
        await keysModule.readBookKeys([BOOK]);
        const answers = [];
        host.ask = vi.fn(() => new Promise(resolve => answers.push(resolve)));
        const writing = keysModule.writeKeys(BOOK, [entry(1, 'Tidewardens')], QDRANT);
        await vi.waitFor(() => expect(host.ask).toHaveBeenCalledTimes(1));
        await expect(keysModule.saveEditedKeys(BOOK, entry(0, 'Lighthouse'), ['new keys']))
            .rejects.toThrow('LoreBase is already writing keys or vectors; the progress panel shows them. Wait for it, or press Stop there.');
        expect(stored[BOOK]).toEqual({ 0: ['old keys'] });

        answers[0](answerWith(['tidewardens']));
        await writing;
        await keysModule.saveEditedKeys(BOOK, entry(0, 'Lighthouse'), ['new keys']);
        expect(stored[BOOK]).toEqual({ 0: ['new keys'], 1: ['tidewardens'] });
    });

    it('refuses to save edited keys while a run or an import writes on the progress panel', async () => {
        const { setPanelWriting } = await import('../src/features/lorebase/lorebase-writing.js');
        setPanelWriting(true);
        try {
            await expect(keysModule.saveEditedKeys(BOOK, entry(0, 'Lighthouse'), ['new keys']))
                .rejects.toThrow('LoreBase is already writing keys or vectors; the progress panel shows them. Wait for it, or press Stop there.');
            expect(routeCalls).toEqual([]);
        } finally {
            setPanelWriting(false);
        }
    });
});

describe('titles, a keys file, and one book', () => {
    it('makes Similharity\'s Qdrant ready before each call, as every vector call is', async () => {
        await keysModule.readBookKeys([BOOK]);
        expect(host.getBackend).toHaveBeenCalledWith({ vector_backend: 'qdrant' }, 'qdrant');
        expect(host.order).toEqual(['ready', '/api/plugins/similharity/lorebase/keys/read']);
    });

    it('calls no route when Qdrant cannot be reached, and says why', async () => {
        host.getBackend = vi.fn(async () => { throw new Error('Backend qdrant failed health check'); });
        await expect(keysModule.readBookKeys([BOOK])).rejects.toThrow('Backend qdrant failed health check');
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('reads a book\'s keys with the title and the description stored beside each, and keeps them for the selection screen', async () => {
        stored[BOOK] = { 0: ['lighthouse'], 1: ['tidewardens'] };
        storedTitles[BOOK] = { 0: 'Lighthouse' };
        storedDescriptions[BOOK] = { 1: 'The tide guard; use when they patrol.' };
        expect(await keysModule.readBookKeyRecords(BOOK)).toEqual({
            keys: { 0: ['lighthouse'], 1: ['tidewardens'] }, titles: { 0: 'Lighthouse' }, descriptions: { 1: 'The tide guard; use when they patrol.' },
        });
        expect(keysModule.keyStateOf(BOOK, '1')).toEqual({ status: 'ready', keys: ['tidewardens'] });
        expect(keysModule.storedDescriptionsOf(BOOK)).toEqual({ 1: 'The tide guard; use when they patrol.' });
    });

    it('stores a keys file\'s keys with their titles and descriptions, keeping the stored description of an entry the file gives none, with no LLM call, and tells the listeners once', async () => {
        stored[BOOK] = { 3: ['clock'] };
        storedDescriptions[BOOK] = { 3: 'The tide clock; use for the hour of the tide.' };
        await keysModule.readBookKeys([BOOK]);
        const seen = [];
        keysModule.onKeyStateChange(bookName => seen.push(bookName));
        const written = await keysModule.writeImportedKeys(BOOK, [
            { uid: '0', title: 'Lighthouse', keys: ['lighthouse'], description: 'The lighthouse; use at night.' },
            { uid: '3', title: 'Tide clock', keys: [] },
            { uid: '5', title: 'Buoy', keys: ['buoy'] },
        ]);
        expect(written).toBe(3);
        expect(host.ask).not.toHaveBeenCalled();
        expect(routeCalls.at(-1).request).toEqual({ book: BOOK, entries: [
            { uid: '0', title: 'Lighthouse', keys: ['lighthouse'], description: 'The lighthouse; use at night.' },
            { uid: '3', title: 'Tide clock', keys: [], description: 'The tide clock; use for the hour of the tide.' },
            { uid: '5', title: 'Buoy', keys: ['buoy'] },
        ] });
        expect(keysModule.keyStateOf(BOOK, '3')).toEqual({ status: 'ready', keys: [] });
        expect(seen).toEqual([BOOK]);
    });

    // A route call a hung Similharity never answers must still end: every call carries a 60 s timeout signal, combined
    // with the caller's when it has one, so Stop (or a pick's run ending) cancels a call in flight too.
    it('reads the keys on a signal combining the caller signal with a 60 s timeout, cancelling the fetch when the caller aborts', async () => {
        const timeout = vi.spyOn(AbortSignal, 'timeout');
        try {
            const controller = new AbortController();
            let sentInit = null;
            globalThis.fetch = vi.fn((_url, init) => new Promise((_, reject) => {
                sentInit = init;
                init.signal.addEventListener('abort', () => reject(init.signal.reason));
            }));
            const reading = keysModule.readBookKeys([BOOK], { signal: controller.signal });
            await vi.waitFor(() => expect(sentInit).not.toBeNull());
            expect(timeout).toHaveBeenCalledWith(60000);
            expect(sentInit.signal).not.toBe(controller.signal);
            expect(sentInit.signal.aborted).toBe(false);
            controller.abort();
            await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
            expect(sentInit.signal.aborted).toBe(true);
        } finally {
            timeout.mockRestore();
        }
    });

    it('gives a route call with no caller signal a 60 s timeout signal of its own', async () => {
        const timeout = vi.spyOn(AbortSignal, 'timeout');
        try {
            await keysModule.readBookKeys([BOOK]);
            expect(timeout).toHaveBeenCalledWith(60000);
            const [, init] = globalThis.fetch.mock.calls.at(-1);
            expect(init.signal).toBeInstanceOf(AbortSignal);
            expect(init.signal.aborted).toBe(false);
        } finally {
            timeout.mockRestore();
        }
    });

    it('deletes one book\'s keys alone, forgets them and their descriptions, and keeps another book\'s', async () => {
        stored = { [BOOK]: { 0: ['lighthouse'] }, 'Desert Atlas': { 5: ['dunes'] } };
        storedDescriptions = { [BOOK]: { 0: 'The lighthouse.' }, 'Desert Atlas': { 5: 'The dunes.' } };
        await keysModule.readBookKeys([BOOK, 'Desert Atlas']);
        expect(await keysModule.deleteBookKeys([BOOK])).toBe(1);
        expect(routeCalls.at(-1)).toEqual({ url: '/api/plugins/similharity/lorebase/keys/delete', request: { books: [BOOK] } });
        expect(keysModule.keyStateOf(BOOK, '0')).toEqual({ status: 'missing' });
        expect(keysModule.storedDescriptionsOf(BOOK)).toEqual({});
        expect(keysModule.keyStateOf('Desert Atlas', '5')).toEqual({ status: 'ready', keys: ['dunes'] });
        expect(keysModule.storedDescriptionsOf('Desert Atlas')).toEqual({ 5: 'The dunes.' });
        expect(stored).toEqual({ 'Desert Atlas': { 5: ['dunes'] } });
    });

    it("sends no delete of one book to a Similharity older than the floor, which would delete every book's keys", async () => {
        stored = { [BOOK]: { 0: ['lighthouse'] }, 'Desert Atlas': { 5: ['dunes'] } };
        host.standing = { isFound: true, version: '3.4.13', requiredVersion: '3.4.14', isCurrent: false };
        await expect(keysModule.deleteBookKeys([BOOK])).rejects.toThrow(
            "Deleting one lorebook's keys needs Similharity 3.4.14 or later, and 3.4.13 is installed, so nothing was deleted. Update Similharity.");
        expect(globalThis.fetch).not.toHaveBeenCalled();
        expect(stored).toEqual({ [BOOK]: { 0: ['lighthouse'] }, 'Desert Atlas': { 5: ['dunes'] } });
    });
});

describe('the keys of the entries a book no longer holds', () => {
    const DELETE_ROUTE = '/api/plugins/similharity/lorebase/keys/delete';
    const READ_ROUTE = '/api/plugins/similharity/lorebase/keys/read';

    it('are deleted as the book is saved without them, and those of every entry it holds stay, selected or not', async () => {
        stored = { [BOOK]: { 0: ['lighthouse'], 2: ['old pier'], 5: ['buoy'] }, 'Desert Atlas': { 2: ['dunes'] } };
        host.books[BOOK] = { entries: { 0: entry(0, 'Lighthouse'), 5: entry(5, 'Buoy') } };
        await keysModule.pruneBookKeys(BOOK);
        expect(routeCalls.at(-1)).toEqual({ url: DELETE_ROUTE, request: { books: [BOOK], uids: ['2'] } });
        expect(stored).toEqual({ [BOOK]: { 0: ['lighthouse'], 5: ['buoy'] }, 'Desert Atlas': { 2: ['dunes'] } });
        expect(keysModule.keyStateOf(BOOK, '2')).toEqual({ status: 'missing' });
        expect(keysModule.keyStateOf(BOOK, '5')).toEqual({ status: 'ready', keys: ['buoy'] });
    });

    it("so a new entry SillyTavern gives a deleted one's uid gets keys of its own", async () => {
        stored = { [BOOK]: { 0: ['lighthouse'] } };
        host.books[BOOK] = { entries: {} };
        await keysModule.pruneBookKeys(BOOK);
        host.books[BOOK] = { entries: { 0: entry(0, 'Tidewardens') } };
        expect(await keysModule.writeKeys(BOOK, [entry(0, 'Tidewardens')], QDRANT)).toEqual({ written: 1, failed: 0, stopped: 0 });
        expect(stored[BOOK]).toEqual({ 0: ['keys from Tidewardens'] });
    });

    it('are read once a session, and nothing is deleted while the book holds every keyed entry or SillyTavern cannot load it', async () => {
        stored = { [BOOK]: { 0: ['lighthouse'] } };
        host.books[BOOK] = { entries: { 0: entry(0, 'Lighthouse') } };
        await keysModule.pruneBookKeys(BOOK);
        await keysModule.pruneBookKeys(BOOK);
        delete host.books[BOOK];
        await keysModule.pruneBookKeys(BOOK);
        expect(routeCalls.map(call => call.url)).toEqual([READ_ROUTE]);
        expect(stored).toEqual({ [BOOK]: { 0: ['lighthouse'] } });
    });

    it("are not sent to a Similharity older than the floor, which would delete every key of the book, and the console says why", async () => {
        stored = { [BOOK]: { 0: ['lighthouse'], 2: ['old pier'] } };
        host.books[BOOK] = { entries: { 0: entry(0, 'Lighthouse') } };
        host.standing = { isFound: true, version: '3.4.19', requiredVersion: '3.4.20', isCurrent: false };
        await keysModule.pruneBookKeys(BOOK);
        expect(routeCalls.map(call => call.url)).toEqual([READ_ROUTE]);
        expect(stored[BOOK]).toEqual({ 0: ['lighthouse'], 2: ['old pier'] });
        const { log } = await import('../src/sillytavern/log.js');
        expect(log.warn).toHaveBeenCalledWith(`LoreBase: the keys of the entries lorebook "${BOOK}" no longer holds could not be deleted:`, expect.objectContaining({
            message: "Deleting the keys of a lorebook's deleted entries needs Similharity 3.4.20 or later, and 3.4.19 is installed, so nothing was deleted. Update Similharity.",
        }));
    });

    it('deletes the keys and description of a uid a held snapshot lost, even after a new entry took its uid', async () => {
        stored = { [BOOK]: { 0: ['lighthouse'], 2: ['old pier'] } };
        storedDescriptions = { [BOOK]: { 0: 'old lighthouse', 2: 'old pier description' } };
        host.books[BOOK] = { entries: { 0: entry(0, 'Lighthouse'), 2: entry(2, 'New Pier') } };
        await keysModule.readBookKeys([BOOK]);
        expect(await keysModule.pruneBookKeys(BOOK, { heldUids: new Set(['0']) })).toEqual(['2']);
        expect(routeCalls.at(-1)).toEqual({ url: DELETE_ROUTE, request: { books: [BOOK], uids: ['2'] } });
        expect(stored[BOOK]).toEqual({ 0: ['lighthouse'] });
        expect(storedDescriptions[BOOK]).toEqual({ 0: 'old lighthouse' });
        expect(keysModule.keyStateOf(BOOK, '2')).toEqual({ status: 'missing' });
        expect(keysModule.storedDescriptionsOf(BOOK)).toEqual({ 0: 'old lighthouse' });
    });
});

describe('what keys need', () => {
    it('writes nothing off Qdrant, and says LoreBase keeps them there', async () => {
        const { keyWritingProblem } = await import('../src/features/lorebase/lorebase-setup.js');
        expect(keyWritingProblem({ vector_backend: 'standard' })).toContain('Choose Qdrant as the vector backend');
        expect(await keysModule.writeKeys(BOOK, [entry(0, 'Lighthouse')], { vector_backend: 'standard' })).toEqual({ written: 0, failed: 0, stopped: 0 });
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('writes nothing without LoreBase\'s model, and says where to set it', async () => {
        host.connection = { ok: false, reason: 'no_model', problem: 'LoreBase has no model.' };
        const { keyWritingProblem } = await import('../src/features/lorebase/lorebase-setup.js');
        expect(keyWritingProblem(QDRANT)).toBe('LoreBase has no model. Until then the entries selected for LoreBase stay out of replies.');
        expect(await keysModule.writeKeys(BOOK, [entry(0, 'Lighthouse')], QDRANT)).toEqual({ written: 0, failed: 0, stopped: 0 });
        expect(host.ask).not.toHaveBeenCalled();
    });

    it('says what Similharity answered when the keys cannot be read', async () => {
        globalThis.fetch = vi.fn(async () => ({ ok: false, status: 500, statusText: 'Server Error', text: async () => '{"error":"Qdrant is not set up"}' }));
        await expect(keysModule.readBookKeys([BOOK])).rejects.toThrow("Similharity could not read LoreBase's keys (HTTP 500): {\"error\":\"Qdrant is not set up\"}");
    });
});
