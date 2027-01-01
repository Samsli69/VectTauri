/**
 * Exact quotes: the old message that holds the very words the player uses, quoted when no memory in the prompt and no
 * message still in it holds them. Extraction keeps what matters of a scene, so a detail such as where a key was put can
 * be in no event at all. Pure, with no index and no model call: it reads the open chat's text.
 *
 * It must stay silent on an ordinary line, so it goes by an expression, two words with only small words between them in
 * both places, one of them uncommon (the key of silver), by a name the story has used that is no character's, or by the
 * thing a question names (where is the dagger?) when the story hardly ever said it. A long line tells a scene, whose
 * words the story shares by chance: only its questions count. Words are cut at spaces and punctuation, so a language
 * written without spaces gets no quote.
 *
 * When the very words are nowhere, the expressions of older messages that share one of them (the key of silver, for the
 * silvery key) can be compared by meaning. The request is the caller's (exact-quotes.js); what to compare and which
 * answer is close enough are decided here.
 */
import { wordsOf } from '../../shared/message-words.js';
import { cosineOf, vectorNorm } from '../../shared/vector-math.js';
import { eventWrapperTagNames, sanitizeEventLine } from '../../shared/eventbase-injection-core.js';

const QUOTE_LIMIT = 2;
const QUOTE_LENGTH = 400;
/** How far apart the two words of an expression may be: "la clé en argent", "the key that was of silver". */
const EXPRESSION_REACH = 4;
/** A line with more telling words than this is a long one. */
const LONG_LINE_WORDS = 10;
/** A word is uncommon in up to this share of the messages, or in this many. */
const UNCOMMON_SHARE = 0.02;
const UNCOMMON_COUNT = 3;
/** An expression more of the old messages say than this is the story's own habit, and which one to quote is a guess. */
const HABIT_COUNT = 5;
/** The most expressions compared by meaning for a line, and how many of them can be the prompt's own. */
const CLOSE_LIMIT = 30;
const CLOSE_PROMPT_LIMIT = 10;
/** The most messages read for them: a word half the chat holds would freeze the page for a moment. */
const CLOSE_READ_LIMIT = 300;
/** The first letters of a word another form of it keeps: argent, argentée. */
const LIKE_LETTERS = 4;
/** The share of the way from an ordinary likeness to a perfect one the closest expression must go, whatever the model. */
const CLEARLY_CLOSER = 0.4;

/**
 * Words that carry no thing of their own, folded as fold() leaves them: small words, those of asking and remembering, and
 * the parts of the body, whose gestures (narrows his eyes) come back all through a story.
 */
const COMMON_WORDS = new Set(`
the and that this these those with from into onto over under then than there here where when what which who whom whose why how
you your yours she her hers him his they them their theirs its our ours are was were been being have has had having does did
doing done will would shall should can could may might must not but for nor yet all any some each every both few more most
other another such only own same very just also too now ever never still again about after before between through during
out off down once because while until against let get got gets put say said says tell told know knew think thought want
remember recall forget forgot thing things something anything nothing everything someone anyone one two three
les des une aux ces ses mes tes nos vos leur leurs son sont mon ton notre votre lui elle elles ils nous vous moi toi soi eux
que qui quoi dont quand comment pourquoi quel quelle quels quelles est sont etait etaient sera serait suis sommes etes ete etre
avoir ayant avait avaient aura aurait avons avez ont fait faire fais font dit dire dis dites peut peux peuvent pouvoir veux veut
vouloir dois doit devoir vais vas allons allez vont aller pas plus moins tres trop peu bien mal tout tous toute toutes rien
personne quelque quelques chose choses autre autres meme memes aussi encore toujours jamais deja puis alors donc car mais
avec sans sous sur dans par pour vers chez entre contre depuis pendant avant apres comme ainsi cela ceci celui celle ceux
celles cette cet ici voici voila non oui merci souviens souvient souvenir souvenez rappelle rappelles rappelez rappeler oublie
oublier sais sait savoir savez parle parles parler parlait crois croit pense penses deux trois jour jours fois
head heads eye eyes hand hands arm arms face lip lips mouth finger fingers shoulder shoulders voice gaze look looks smile breath
tete oeil yeux main mains bras visage levre levres bouche doigt doigts epaule epaules voix regard regards sourire souffle
sourcil sourcils joue joues front dos coeur jambe jambes pied pieds
`.trim().split(/\s+/).map(stem));

/** Words that point at a thing already met, before its name. */
const POINTING_WORDS = new Set('the this that these those my your his her our their le la les ce cet cette ces mon ma mes ton ta tes son sa ses notre votre leur nos vos leurs l'.split(' '));

const wordSet = words => new Set(words.split(' '));
/** Before a thing already met: a pointing word, or one joined to it. */
const REFERRING_WORDS = new Set([...POINTING_WORDS, ...wordSet('du au aux')]);
const DETERMINERS = new Set([...POINTING_WORDS, ...wordSet('a an un une des du')]);
const SUBJECT_PRONOUNS = wordSet('i you he she it we they je j tu il elle on nous vous ils elles qui who');
const OBJECT_PRONOUNS = wordSet('me m te t se s le la l les lui leur y en ne n nous vous');
const HELPING_VERBS = wordSet('am m is are re was were be been have ve has had do did will ll would d can could should must might just not ai as a avons avez ont avais avait suis es est sommes etes sont etais etait vais vas va allons allez vont viens vient peux peut dois doit veux veut pas');

const TOKEN = /[\p{L}\p{M}\p{N}]+/gu;
/** What ends an expression inside a sentence. */
const CLAUSE_END = /[,;:()«»“”"—–]/;
/** What a speech opens with, after which a capital marks no name. */
const SPEECH_START = /(?:[:«“"*—–]|(?:^|\s)-)\s*$/;
const SENTENCE = /[^.!?…\n]+(?:[.!?…]+["'»”’)*_]*|\n|$)/gu;
/** How most adverbs end: after a thing, it tells how something is done to it (la clé doucement). */
const ADVERB = /(?:ment|ly)$/;
const UPPER_CASE = /^\p{Lu}/u;

/** Each message's text folded once, as long as its words stay the same. */
const foldedTexts = new WeakMap();

/** Lower case with no accents, as a player types fast. */
const fold = text => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** A folded word without its plural mark, on both sides of a match. */
function stem(word) {
    return word.length > 3 ? word.replace(/[sx]$/, '') : word;
}

function foldedTextOf(message) {
    const kept = foldedTexts.get(message);
    if (kept && kept.mes === message.mes) return kept.folded;
    const folded = fold(message.mes);
    foldedTexts.set(message, { mes: message.mes, folded });
    return folded;
}

/** Whether a folded text holds a stem as a whole word, plural or not. The plain search first spares most texts. */
function wordTest(word) {
    const whole = new RegExp(`(?<![\\p{L}\\p{N}])${word}[sx]?(?![\\p{L}\\p{N}])`, 'u');
    return folded => folded.includes(word) && whole.test(folded);
}

function tokensOf(sentence) {
    return [...sentence.matchAll(TOKEN)].map(({ 0: raw, index }, place) => ({ raw, place, at: index, word: stem(fold(raw)) }));
}

/** Whether a token tells something, as a small word does not. */
const isTelling = ({ word }) => (word.length >= 3 || /^\d{2,}$/.test(word)) && !COMMON_WORDS.has(word);

/**
 * Whether the token at `index` is what someone does (I sit, je l'ai fermée, verrouille la porte), which names no thing:
 * one after a subject, with only pronouns then helping verbs between, or one straight before a determiner with none
 * before it.
 */
function isAction(words, index) {
    if (DETERMINERS.has(words[index + 1]) && !DETERMINERS.has(words[index - 1])) return true;
    let at = index - 1;
    while (HELPING_VERBS.has(words[at])) at--;
    while (OBJECT_PRONOUNS.has(words[at])) at--;
    return SUBJECT_PRONOUNS.has(words[at]);
}

/** The pairs of telling words a sentence says as one expression, with only small words between them. */
function expressionsOf(sentence, tokens) {
    const telling = tokens.filter(isTelling);
    return telling.slice(1)
        .map((second, index) => ({ first: telling[index], second }))
        .filter(({ first, second }) => second.place - first.place <= EXPRESSION_REACH && second.word !== first.word
            && !CLAUSE_END.test(sentence.slice(first.at, second.at)));
}

const sentencesOf = text => (text.match(SENTENCE) ?? []).map(sentence => sentence.trim()).filter(Boolean);

/**
 * What a line names that could be looked for: its expressions and its names.
 * @returns {Array<{words: string[], isName: boolean, isRare?: boolean, text?: string, raws?: string[], isReferred?: boolean}>}
 *   isRare: looked for only when hardly ever said; for an expression, text and raws: as the line writes it and its two
 *   words, isReferred: it is spoken of as a thing already met
 */
function subjectsOf(ask, castWords) {
    const subjects = new Map();
    const sentences = sentencesOf(ask).map(text => ({ text, isQuestion: text.includes('?'), tokens: tokensOf(text) }));
    const isLong = sentences.flatMap(({ tokens }) => tokens).filter(isTelling).length > LONG_LINE_WORDS;
    for (const { text, isQuestion, tokens } of sentences) {
        if (isLong && !isQuestion) continue;
        const words = tokens.map(({ raw }) => fold(raw));
        for (const token of tokens) {
            if (token.place > 0 && !SPEECH_START.test(text.slice(0, token.at)) && isTelling(token) && UPPER_CASE.test(token.raw) && !castWords.has(token.word)) subjects.set(token.word, { words: [token.word], isName: true });
        }
        for (const [place, token] of tokens.entries()) {
            if (!isQuestion || !isTelling(token) || castWords.has(token.word) || subjects.has(token.word)) continue;
            if (POINTING_WORDS.has(fold(tokens[place - 1]?.raw))) subjects.set(token.word, { words: [token.word], isName: false, isRare: true });
        }
        for (const { first, second } of expressionsOf(text, tokens)) {
            if (isAction(words, first.place) || isAction(words, second.place)) continue;
            const pair = [first.word, second.word];
            if (!pair.some(word => castWords.has(word))) {
                let before = first.place - 1;
                while (before >= 0 && isTelling(tokens[before])) before--;
                subjects.set(pair.join(' '), {
                    words: pair, isName: false, text: text.slice(first.at, second.at + second.raw.length),
                    raws: [first.raw, second.raw], isReferred: REFERRING_WORDS.has(words[before]) && !(second.place === first.place + 1 && ADVERB.test(second.word)),
                });
            }
        }
    }
    return [...subjects.values()];
}

/** Where a sentence says a subject: its expression, or its name written as a name. Null when it does not. */
function placeIn(sentence, { words, isName }) {
    const tokens = tokensOf(sentence);
    if (isName) return tokens.find(({ raw, word }) => word === words[0] && UPPER_CASE.test(raw))?.at ?? null;
    if (words.length === 1) return tokens.find(({ word }) => word === words[0])?.at ?? null;
    return expressionsOf(sentence, tokens).find(({ first, second }) => first.word === words[0] && second.word === words[1])?.first.at ?? null;
}

/** The sentence at `index` with those after, then before it, that fit. One longer than a quote is cut around `at`. */
function quoteAround(sentences, index, at) {
    const sentence = sentences[index];
    if (sentence.length > QUOTE_LENGTH) {
        const start = Math.max(0, Math.min(at - QUOTE_LENGTH / 4, sentence.length - QUOTE_LENGTH));
        const end = start + QUOTE_LENGTH;
        return `${start > 0 ? '…' : ''}${sentence.slice(start, end).trim()}${end < sentence.length ? '…' : ''}`;
    }
    let [from, to] = [index, index + 1];
    let { length } = sentence;
    const fits = next => next !== undefined && length + next.length + 1 <= QUOTE_LENGTH;
    while (fits(sentences[to])) length += sentences[to++].length + 1;
    while (fits(sentences[from - 1])) length += sentences[--from].length + 1;
    return sentences.slice(from, to).join(' ');
}

/**
 * @typedef {object} QuoteReading
 * @property {object[]} messages - The chat in story order (openChatStoryOrder)
 * @property {number} before - The place of the player's line in it: nothing from there on is quoted
 * @property {Set<number>} visible - The places the prompt still holds
 * @property {string} ask - The player's line, as Text Cleaning leaves it
 * @property {string[]} known - The texts of the prompt's memory blocks
 * @property {string[]} names - The names of the story's characters and the player's personas
 * @property {(text: string) => string} [clean] - Text Cleaning
 */

/**
 * What a line names, and the questions both searches ask the story and the prompt about words.
 * @param {QuoteReading} reading
 */
function storyOf({ messages, before, visible, ask, known, names, clean = text => text }) {
    const castWords = new Set(names.flatMap(name => tokensOf(String(name)).map(({ word }) => word)));
    const subjects = subjectsOf(ask, castWords);
    if (!subjects.length) return { subjects };
    const old = messages.slice(0, before).map((message, index) => ({ message, index, folded: foldedTextOf(message) }));
    const seen = old.filter(({ index }) => visible.has(index)).map(({ folded }) => folded);
    // A memory is a line of its block, a message says a thing in one sentence.
    const memories = known.flatMap(block => fold(block).split('\n'));

    /** Each word's test, and how many old messages hold it. */
    const facts = new Map();
    const factsOf = (word) => {
        if (!facts.has(word)) {
            const holds = wordTest(word);
            facts.set(word, { holds, count: old.filter(({ folded }) => holds(folded)).length });
        }
        return facts.get(word);
    };

    const sentencesByIndex = new Map();
    const sentencesAt = ({ message, index }) => {
        if (!sentencesByIndex.has(index)) sentencesByIndex.set(index, sentencesOf(wordsOf(clean(String(message.mes)))));
        return sentencesByIndex.get(index);
    };

    return {
        subjects, old, castWords, factsOf, sentencesAt,
        uncommonLimit: Math.max(UNCOMMON_COUNT, Math.floor(old.length * UNCOMMON_SHARE)),
        /** Whether the prompt already holds words: apart, in two places, they are no expression. */
        isKnown(words) {
            const tests = words.map(word => factsOf(word).holds);
            const hold = text => tests.every(holds => holds(text));
            return memories.some(hold) || seen.some(text => hold(text) && (words.length === 1 || sentencesOf(text).some(hold)));
        },
        /** The old messages that say a subject, with where each of their sentences does. */
        saying(subject) {
            const tests = subject.words.map(word => factsOf(word).holds);
            return old.filter(({ folded }) => tests.every(holds => holds(folded)))
                .map(entry => ({ ...entry, sentences: sentencesAt(entry), at: sentencesAt(entry).map(sentence => placeIn(sentence, subject)) }))
                .filter(({ at }) => at.some(position => position !== null));
        },
    };
}

/** The best quotes of the messages that say some subjects, `limit` at most, in story order. */
function quotesOf(story, subjects, visible, limit) {
    const found = new Map();
    for (const subject of subjects) {
        const saying = story.saying(subject);
        if (saying.length > HABIT_COUNT) continue;
        const weight = subject.words.reduce((sum, word) => sum + 1 / story.factsOf(word).count, 0);
        for (const { message, index, sentences, at } of saying) {
            if (visible.has(index)) continue;
            // The player asking the same thing before is no answer.
            const place = at.findIndex((position, row) => position !== null && !(message.is_user && sentences[row].includes('?')));
            if (place === -1) continue;
            const quote = found.get(index) ?? { index, name: String(message.name ?? ''), text: quoteAround(sentences, place, at[place]), isPlayer: Boolean(message.is_user), weight: 0 };
            quote.weight += weight;
            found.set(index, quote);
        }
    }
    return [...found.values()]
        .sort((a, b) => b.weight - a.weight || a.isPlayer - b.isPlayer || b.index - a.index)
        .slice(0, limit)
        .sort((a, b) => a.index - b.index)
        .map(({ index, name, text }) => ({ index, name, text }));
}

/**
 * The old messages to quote for the player's line, by its very words.
 * @param {QuoteReading} reading
 * @param {{isWhole?: boolean}} [options] - isWhole: goes by expressions and names, never by the one thing a question
 *   names, which can be another of its kind
 * @returns {Array<{index: number, name: string, text: string}>} In story order
 */
export function exactQuotes(reading, { isWhole = false } = {}) {
    const story = storyOf(reading);
    const missing = story.subjects.filter(({ words, isRare }) => !(isWhole && isRare) && !story.isKnown(words)
        && words.some(word => story.factsOf(word).count <= (isRare ? UNCOMMON_COUNT : story.uncommonLimit)));
    return missing.length ? quotesOf(story, missing, reading.visible, QUOTE_LIMIT) : [];
}

/** How many letters two words start with in common, as argent and argentee do. */
function sharedStart(a, b) {
    let length = 0;
    while (length < a.length && a[length] === b[length]) length++;
    return length;
}

/** The expressions of a sentence that hold a word and name no character, as they are written. */
function expressionsWith(sentence, word, castWords) {
    const tokens = tokensOf(sentence);
    const words = tokens.map(({ raw }) => fold(raw));
    return expressionsOf(sentence, tokens)
        .filter(({ first, second }) => (first.word === word || second.word === word)
            && ![first, second].some(token => castWords.has(token.word) || isAction(words, token.place)))
        .map(({ first, second }) => ({ words: [first.word, second.word], text: sentence.slice(first.at, second.at + second.raw.length) }));
}

/**
 * What to compare by meaning when the very words of the player's line are nowhere: the expression it uses for a thing
 * already met, and those that share one of its words, in older messages and in the prompt.
 * @param {QuoteReading} reading
 * @returns {{text: string, shared: string, candidates: Array<{text: string, words: string[], isInPrompt: boolean}>}|null}
 *   text: the line's expression; shared: the word shared, alone. Null when there is nothing to compare
 */
export function closeExpressions(reading) {
    const story = storyOf(reading);
    const unsaid = story.subjects.filter(subject => subject.isReferred
        && subject.words.some(word => story.factsOf(word).count <= story.uncommonLimit)
        && !story.isKnown(subject.words) && !story.saying(subject).length);
    // One expression a line, by its rarest word the story has used.
    const [best] = unsaid.flatMap(subject => subject.words.map((word, place) => ({ subject, word, place, count: story.factsOf(word).count })))
        .filter(({ count }) => count > 0)
        .sort((a, b) => a.count - b.count);
    if (!best) return null;
    const { subject, word, place } = best;
    const { holds } = story.factsOf(word);
    const found = new Map();
    const collect = (sentences, isInPrompt) => {
        for (const expression of sentences.flatMap(sentence => expressionsWith(sentence, word, story.castWords))) {
            const key = expression.words.join(' ');
            if (!found.has(key)) found.set(key, { ...expression, isInPrompt });
        }
    };
    collect(reading.known.flatMap(sentencesOf), true);
    const other = subject.words[1 - place];
    const isLike = ({ folded }) => folded.includes(other.slice(0, LIKE_LETTERS));
    // The visible ones first, then those that hold a word like the other one, then the latest.
    const holding = story.old.filter(({ folded }) => holds(folded)).reverse()
        .map(entry => ({ entry, isInPrompt: reading.visible.has(entry.index) }))
        .sort((a, b) => b.isInPrompt - a.isInPrompt || isLike(b.entry) - isLike(a.entry));
    for (const { entry, isInPrompt } of holding.slice(0, CLOSE_READ_LIMIT)) collect(story.sentencesAt(entry), isInPrompt);

    const likeness = ({ words }) => sharedStart(words.find(one => one !== word) ?? '', other);
    const ranked = [...found.values()].sort((a, b) => likeness(b) - likeness(a));
    const inPrompt = ranked.filter(({ isInPrompt }) => isInPrompt).slice(0, CLOSE_PROMPT_LIMIT);
    const older = ranked.filter(({ isInPrompt }) => !isInPrompt).slice(0, CLOSE_LIMIT - inPrompt.length);
    return older.length ? { text: subject.text, shared: subject.raws[place], candidates: [...older, ...inPrompt] } : null;
}

/**
 * The expression whose meaning is the one asked. Models differ in how close they find any two texts, so beside the
 * least cosine it must stand clearly above the ordinary one: the median of the others and of the shared word alone.
 * @param {Array<{text: string, words: string[], isInPrompt: boolean}>} candidates - closeExpressions'
 * @param {number[][]} vectors - Of the line's expression, of the shared word, then of each candidate
 * @param {number} least - The least cosine taken
 * @returns {{chosen: object|null, needed: number|null, ranked: Array<{text: string, score: number, isInPrompt: boolean}>}}
 *   chosen: null when none is close enough, or when the closest is in the prompt already; needed: the score it takes
 *   here; ranked: best first, empty for unreadable vectors
 */
export function closestExpression(candidates, vectors, least) {
    const none = { chosen: null, needed: null, ranked: [] };
    if (!Array.isArray(vectors) || vectors.length !== candidates.length + 2) return none;
    const norms = vectors.map(vector => vectorNorm(vector, vectors[0]?.length));
    if (norms.some(norm => !norm)) return none;
    const scoreAt = index => cosineOf(vectors[0], norms[0], vectors[index], norms[index]);
    const ranked = candidates.map((candidate, index) => ({ ...candidate, score: scoreAt(index + 2) })).sort((a, b) => b.score - a.score);
    const [top, ...others] = ranked;
    const ordinary = [scoreAt(1), ...others.map(({ score }) => score)].sort((a, b) => a - b);
    const median = ordinary[Math.floor(ordinary.length / 2)];
    const needed = Math.max(least, median + CLEARLY_CLOSER * (1 - median));
    return { chosen: top.score >= needed && !top.isInPrompt ? top : null, needed, ranked };
}

/**
 * The one old message to quote for an expression found by meaning.
 * @param {QuoteReading} reading
 * @param {string[]} words - The expression's (closestExpression)
 * @returns {Array<{index: number, name: string, text: string}>} Empty when the story keeps saying it
 */
export function quotesSaying(reading, words) {
    return quotesOf(storyOf(reading), [{ words, isName: false }], reading.visible, 1);
}

const QUOTES_HEADER = 'Passages from older messages, word for word, about a detail of the player\'s last message that no memory here holds. '
    + 'Each is a past moment: it may have changed since, and only those who were there know it.';

/**
 * The quotes as the prompt holds them, numbered as the events' messages are. The speaker, the passage, the secret's
 * audience and the player's own words are untrusted message/collection text, so they are neutralized as events are
 * (sanitizeEventLine): macros are defused and the memory wrappers cannot be opened or closed from a quote.
 * @param {Array<{index: number, name: string, text: string, audiences?: string[], askedAs?: string}>} quotes -
 *   audiences: who alone knows each secret of the message's scene (secretAudiencesAt); askedAs: the player's own words for
 *   it, of a quote found by meaning
 * @param {{tags?: string[]}} [options] - tags: wrapper names to protect, from eventWrapperTagNames(settings); the built-in
 *   wrappers by default
 * @returns {string} '' with no quote
 */
export function exactQuotesBlock(quotes, { tags = eventWrapperTagNames(null) } = {}) {
    if (!quotes.length) return '';
    return [QUOTES_HEADER, ...quotes.map(({ index, name, text, audiences = [], askedAs }) => {
        const secret = audiences.length
            ? ` (this scene holds a secret known only to ${audiences.map(audience => sanitizeEventLine(audience, tags)).join('; another only to ')})`
            : '';
        const speaker = sanitizeEventLine(name, tags).replace(/\s+/g, ' ').trim() || 'unknown';
        const perhaps = askedAs ? `, perhaps what the player calls “${sanitizeEventLine(askedAs, tags)}”` : '';
        return `- msg ${index}, ${speaker}${secret}${perhaps}: “${sanitizeEventLine(text, tags)}”`;
    })].join('\n');
}
