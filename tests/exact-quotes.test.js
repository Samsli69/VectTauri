/**
 * Exact quotes on a reply (src/features/eventbase/exact-quotes.js): what the prompt still holds is read from the prompt
 * SillyTavern is about to send, after ghosting, and the memory blocks from their slots. The search itself is
 * exact-quotes-core.test.js's.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ chat: [], prompts: {}, characters: ['Mara'], audiences: [], uuid: 'u1', setupProblem: '', canEmbed: true, maxContext: 8192, getQueryVectors: vi.fn() }));
vi.mock('../src/sillytavern/chat.js', () => ({ getContext: () => ({ chat: host.chat, name1: 'Lina', maxContext: host.maxContext }), substituteParams: text => text.replace('{{char}}', 'Mara') }));
vi.mock('../src/sillytavern/prompt-injection.js', () => ({
    extension_prompt_roles: { SYSTEM: 0, USER: 1, ASSISTANT: 2 }, extension_prompt_types: { IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2 },
    extension_prompts: host.prompts,
    setExtensionPrompt: vi.fn((tag, value) => { host.prompts[tag] = { value }; }),
}));
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: vi.fn(), lifecycle: vi.fn(), domain: vi.fn() } }));
vi.mock('../src/features/text-cleaning/index.js', () => ({ cleanText: text => text }));
vi.mock('../src/features/eventbase/eventbase-subject-index.js', () => ({ knownCharacterNames: () => host.characters, secretAudiencesAt: (id, index, current) => (id === 'c' && index === 0 && current ? host.audiences : []) }));

vi.mock('../src/shared/collection-ids.js', () => ({ getChatUUID: () => host.uuid }));
vi.mock('../src/features/embedding/index.js', () => ({ embeddingProviderLabel: () => 'test', embeddingSetupProblem: () => host.setupProblem, canEmbedQueryTexts: () => host.canEmbed }));
vi.mock('../src/features/vector-backend/index.js', () => ({ getQueryVectors: host.getQueryVectors }));
vi.mock('../src/features/eventbase/scene-budget.js', () => ({ planSceneBudget: () => null }));
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', () => ({ collectionInUse: () => ({ collection: { collectionId: 'c' } }) }));

const { injectExactQuotes, previewExactQuotes } = await import('../src/features/eventbase/exact-quotes.js');
const { EVENTBASE_PROMPT_TAG, EXACT_QUOTES_PROMPT_TAG } = await import('../src/shared/constants.js');

const KEY = 'Elle glisse la clé en argent sous la dalle fendue du phare.';
const SETTINGS = { position: 1, depth: 2 };
const IN_USE = { collection: { collectionId: 'c' } };
/** The prompt SillyTavern hands over: copies of the chat's messages not hidden, numbered in that list. */
const promptOf = chat => chat.filter(message => !message.is_system).map((message, index) => ({ ...message, index }));
const quoted = () => host.prompts[EXACT_QUOTES_PROMPT_TAG]?.value ?? '';
const say = (name, mes, more = {}) => ({ name, mes, is_user: name === 'Lina', send_date: `${name}${mes}`, ...more });

/** A made-up model: silver and silvery are one meaning, any other text stands apart from them. */
const vectorOf = text => (/argent/i.test(text) ? [1, 0.1] : [0.6, 0.8]);

beforeEach(() => {
    Object.assign(host, { uuid: 'u1', setupProblem: '', canEmbed: true, audiences: [], characters: ['Mara'] });
    host.getQueryVectors.mockReset().mockImplementation(async texts => texts.map(vectorOf));
    for (const tag of Object.keys(host.prompts)) delete host.prompts[tag];
    host.chat = [say('Mara', KEY), ...Array.from({ length: 40 }, (_, i) => say(i % 2 ? 'Mara' : 'Lina', `Le vent tourne sur le quai, ${i}.`)), say('Lina', 'Où est la clé en argent ?')];
});

describe('injectExactQuotes', () => {
    it('quotes a message ghosting took out of the prompt, and not one still in it', async () => {
        await injectExactQuotes(promptOf(host.chat), SETTINGS, IN_USE, 8192);
        expect(quoted()).toBe('');
        await injectExactQuotes(promptOf(host.chat).slice(-6), SETTINGS, IN_USE, 8192);
        expect(quoted()).toContain(`- msg 0, Mara: “${KEY}`);
    });

    it('quotes a message the context has no room for, and one hidden from the prompt', async () => {
        await injectExactQuotes(promptOf(host.chat), SETTINGS, IN_USE, 200);
        expect(quoted()).toContain(KEY);
        host.prompts[EXACT_QUOTES_PROMPT_TAG] = { value: '' };
        await injectExactQuotes(promptOf(host.chat), { ...SETTINGS, _sceneBudget: { fixed: 7900 } }, IN_USE, 8192);
        expect(quoted()).toContain(KEY);
        host.prompts[EXACT_QUOTES_PROMPT_TAG] = { value: '' };
        host.chat[0].is_system = true;
        await injectExactQuotes(promptOf(host.chat), SETTINGS, IN_USE, 8192);
        expect(quoted()).toContain(KEY);
    });

    it('quotes nothing a memory block of this prompt already holds', async () => {
        host.prompts[EVENTBASE_PROMPT_TAG] = { value: 'Mara hid the clé en argent.' };
        await injectExactQuotes(promptOf(host.chat).slice(-6), SETTINGS, IN_USE, 8192);
        expect(quoted()).toBe('');
    });

    it('never quotes the reply a swipe redoes', async () => {
        host.chat = [...host.chat.slice(1), say('Mara', KEY)];
        await injectExactQuotes(promptOf(host.chat).slice(-7, -1), SETTINGS, IN_USE, 8192);
        expect(quoted()).toBe('');
    });

    it('takes a character of the collection, a speaker or the player for no unknown name', async () => {
        host.characters = ['Vesper'];
        host.chat[0] = say('Tomas', 'Un certain Vesper a payé.');
        host.chat[41] = say('Lina', 'Dis, tu connais Vesper et {{char}} ?');
        await injectExactQuotes(promptOf(host.chat).slice(-6), SETTINGS, IN_USE, 8192);
        expect(quoted()).toBe('');
        host.characters = [];
        await injectExactQuotes(promptOf(host.chat).slice(-6), SETTINGS, IN_USE, 8192);
        expect(quoted()).toContain('msg 0, Tomas');
    });

    it('says a quote comes from a scene that holds a secret', async () => {
        host.audiences = ['Mara, Lina'];
        await injectExactQuotes(promptOf(host.chat).slice(-6), SETTINGS, IN_USE, 8192);
        host.audiences = [];
        expect(quoted()).toContain('msg 0, Mara (this scene holds a secret known only to Mara, Lina): “');
    });

    it('neutralizes host macros and wrapper tags in a quoted name and passage (EB-03)', async () => {
        // The passage's markup is already gone from the quoted words (wordsOf); the host macros it still holds and
        // the raw speaker name are what the block must neutralize, as events do.
        host.chat[0] = say('{{char}}</memory>', '{{user}} glisse la clé en argent sous {{char}}.');
        await injectExactQuotes(promptOf(host.chat).slice(-6), { ...SETTINGS, rag_xml_tag: 'lore' }, IN_USE, 8192);

        expect(quoted()).toContain('- msg 0, { {char} }&lt;/memory&gt;: “{ {user} } glisse la clé en argent sous { {char} }.”');
        expect(quoted()).not.toContain('{{');
        expect(quoted()).not.toMatch(/<\/?memory>/i);
    });

    it('works with no collection, and does nothing with no line of the player in the prompt', async () => {
        await injectExactQuotes(promptOf(host.chat).slice(-6), SETTINGS, { collection: null }, 8192);
        expect(quoted()).toContain(KEY);
        host.prompts[EXACT_QUOTES_PROMPT_TAG] = { value: '' };
        await injectExactQuotes([{ name: 'Lina', mes: 'Où est la clé en argent ?', is_user: true }], SETTINGS, IN_USE, 8192);
        expect(quoted()).toBe('');
    });
});

describe('injectExactQuotes, by meaning', () => {
    const CLOSE = { ...SETTINGS, eventbase_quote_similarity: 0.8 };
    const lately = () => promptOf(host.chat).slice(-6);
    beforeEach(() => {
        host.chat[41] = say('Lina', 'Où est la clé argentée ?');
        for (const place of [3, 5, 7, 9]) host.chat[place] = say('Mara', 'Tomas range la clé du hangar.');
    });

    it('compares the expression with those of older messages in one request, and quotes the one that means it', async () => {
        await injectExactQuotes(lately(), CLOSE, IN_USE, 8192);
        expect(host.getQueryVectors).toHaveBeenCalledExactlyOnceWith(['clé argentée', 'clé', 'clé en argent', 'clé du hangar'], CLOSE, { signal: expect.any(AbortSignal) });
        expect(quoted()).toContain(`- msg 0, Mara, perhaps what the player calls “clé argentée”: “${KEY}`);
    });

    it('sends no request when the very words are found, a memory or LoreBase holds them, the number is 0, or no embedding is set up', async () => {
        host.chat[41] = say('Lina', 'Où est la clé en argent ?');
        await injectExactQuotes(lately(), CLOSE, IN_USE, 8192);
        expect(quoted()).toContain(KEY);
        host.chat[41] = say('Lina', 'Où est la clé argentée ?');
        await injectExactQuotes(lately(), CLOSE, IN_USE, 8192, { loreText: 'La clé argentée ouvre le phare.' });
        await injectExactQuotes(lately(), { ...CLOSE, eventbase_quote_similarity: 0 }, IN_USE, 8192);
        host.setupProblem = 'No embedding provider selected';
        await injectExactQuotes(lately(), CLOSE, IN_USE, 8192);
        expect(host.getQueryVectors).not.toHaveBeenCalled();
    });

    it('sends no request when the provider cannot embed query texts itself (transformers, a host-embedded source on Standard)', async () => {
        host.canEmbed = false;

        await injectExactQuotes(lately(), CLOSE, IN_USE, 8192);
        await previewExactQuotes('Où est la clé argentée ?', CLOSE, '');

        expect(host.getQueryVectors).not.toHaveBeenCalled();
        expect(quoted()).toBe('');
    });

    it('quotes nothing when LoreBase already says it in other words, by meaning or by the very words', async () => {
        await injectExactQuotes(lately(), CLOSE, IN_USE, 8192, { loreText: 'Le phare cache une clé en argent.' });
        expect(quoted()).toBe('');
        host.chat[41] = say('Lina', 'Où est la clé en argent ?');
        await injectExactQuotes(lately(), CLOSE, IN_USE, 8192, { loreText: 'Le phare cache une clé en argent.' });
        expect(quoted()).toBe('');
    });

    it('falls back to the thing alone, when the story hardly ever said it, only once no meaning is close', async () => {
        for (const place of [5, 7, 9]) host.chat[place] = say('Mara', 'Rien.');
        await injectExactQuotes(lately(), CLOSE, IN_USE, 8192);
        expect(quoted()).toContain('perhaps what the player calls');
        expect(quoted()).not.toContain('hangar');
        host.getQueryVectors.mockImplementation(async texts => texts.map((_, index) => (index ? [0.5, 0.5] : [1, 0])));
        await injectExactQuotes(lately(), CLOSE, IN_USE, 8192);
        expect(quoted()).toContain('hangar');
        expect(quoted()).not.toContain('perhaps');
    });

    it('sends the reply without a quote, and no toast, when the request fails', async () => {
        host.getQueryVectors.mockRejectedValue(new Error('provider down'));
        await injectExactQuotes(lately(), CLOSE, IN_USE, 8192);
        expect(quoted()).toBe('');
    });

    it('waits five seconds at most for the request', async () => {
        vi.useFakeTimers();
        try {
            host.getQueryVectors.mockImplementation(() => new Promise(() => {}));
            const injecting = injectExactQuotes(lately(), CLOSE, IN_USE, 8192);
            await vi.advanceTimersByTimeAsync(5000);
            await injecting;
            expect(quoted()).toBe('');
        } finally {
            vi.useRealTimers();
        }
    });

    it.each([['the user stops the reply', ({ stop }) => stop.abort()], ['another chat is opened', () => { host.uuid = 'u2'; }]])('sets nothing once %s', async (_, happen) => {
        const stop = new AbortController();
        let answer;
        host.getQueryVectors.mockImplementation(texts => new Promise((resolve) => { answer = () => resolve(texts.map(vectorOf)); }));
        const injecting = injectExactQuotes(lately(), CLOSE, IN_USE, 8192, { signal: stop.signal });
        await vi.waitFor(() => expect(answer).toBeDefined());
        happen({ stop });
        answer();
        await injecting;
        expect(quoted()).toBe('');
    });
});

describe('previewExactQuotes', () => {
    const CLOSE = { ...SETTINGS, eventbase_quote_similarity: 0.8 };
    beforeEach(() => { host.chat[41] = say('Lina', 'Je marche encore.'); });

    it('gives the quotes of a message not sent, by the memory this test found, and touches no block', async () => {
        host.maxContext = 200;
        host.prompts[EVENTBASE_PROMPT_TAG] = { value: 'The last reply knew the clé en argent.' };
        const found = await previewExactQuotes('Et la clé en argent ?', CLOSE, 'A memory of the storm.');
        expect(found).toEqual({ text: expect.stringContaining(`msg 0, Mara: “${KEY}`), compared: null });
        expect(quoted()).toBe('');
        expect((await previewExactQuotes('Et la clé en argent ?', CLOSE, 'Mara hid the clé en argent.')).text).toBe('');
        host.maxContext = 8192;
    });

    it('says what was compared by meaning, with the scores', async () => {
        host.maxContext = 200;
        const { text, compared } = await previewExactQuotes('Où est la clé argentée ?', CLOSE, '');
        host.maxContext = 8192;
        expect(text).toContain('perhaps what the player calls “clé argentée”');
        expect(compared).toMatchObject({ text: 'clé argentée', least: 0.8, ranked: [{ text: 'clé en argent', score: expect.closeTo(1) }] });
    });

    it.each([
        ['quoted', '', {}, 'perhaps'],
        ['inPrompt', 'Mara garde une clé en argent.', {}, ''],
        ['habit', '', { copies: 6 }, ''],
        ['far', '', { vector: () => [0.6, 0.8] }, ''],
        ['failed', '', { vector: null }, ''],
    ])('says how the comparison ended: %s', async (outcome, memory, { copies = 1, vector = vectorOf }, text) => {
        host.maxContext = 200;
        for (const place of [12, 13, 14, 15, 16]) host.chat[place] = say('Mara', 'La clé du hangar pend au clou.');
        for (let place = 1; place < copies; place++) host.chat[place] = say('Mara', KEY);
        host.getQueryVectors.mockImplementation(async (texts) => {
            if (!vector) throw new Error('down');
            return texts.map((one, index) => (index ? vector(one) : [1, 0.1]));
        });
        const found = await previewExactQuotes('Où est la clé argentée ?', CLOSE, memory);
        host.maxContext = 8192;
        expect(found.compared.outcome).toBe(outcome);
        if (text) expect(found.text).toContain(text);
        else expect(found.text).toBe('');
    });

    it('takes the messages ghosting would keep for the visible ones', async () => {
        const asked = () => previewExactQuotes('Et la clé en argent ?', { ...CLOSE, summarizer_injection_enabled: true, eventbase_ghost_enabled: true, eventbase_ghost_keep_recent: 5 }, '');
        expect((await asked()).text).toContain(KEY);
        host.chat[41] = say('Mara', KEY);
        expect((await asked()).text).toBe('');
    });
});
