/**
 * Exact quotes (src/features/eventbase/exact-quotes-core.js): when the player names something no memory block and no
 * visible message holds, the old message that holds the same words is quoted. An ordinary line quotes nothing.
 */
import { describe, expect, it, vi } from 'vitest';
import { closeExpressions, closestExpression, exactQuotes, exactQuotesBlock, quotesSaying } from '../src/features/eventbase/exact-quotes-core.js';
import { eventWrapperTagNames } from '../src/shared/eventbase-injection-core.js';

const said = (name, mes) => ({ name, mes, is_user: name === 'Lina' });
/** Enough unrelated story around it that a word said once is rare. */
const FILLER = Array.from({ length: 120 }, (_, i) => said(i % 2 ? 'Lina' : 'Tomas', i % 2 ? 'Je marche encore un peu sur le quai.' : 'Tomas regarde la mer et ouvre la porte du hangar.'));
const KEY = said('Mara', 'Mara fouille sa poche. Elle glisse la clé en argent sous la dalle fendue du phare. Puis elle repart sans un mot.');
const story = (...old) => [...FILLER.slice(0, 40), ...old, ...FILLER.slice(40)];
const ask = (text, messages, more = {}) => exactQuotes({
    messages, before: messages.length, visible: new Set(), ask: text, known: [], names: ['Lina', 'Tomas', 'Mara'], ...more,
});

describe('exactQuotes', () => {
    it('quotes the old message that holds the expression the player uses, with who said it and where', () => {
        expect(ask('Je me tourne vers Tomas. Tu sais où est la clé en argent ?', story(KEY))).toEqual([
            { index: 40, name: 'Mara', text: expect.stringContaining('Elle glisse la clé en argent sous la dalle fendue du phare.') },
        ]);
    });

    it.each(['Où est la cle en argent ?', 'Où sont les CLÉS en argent ?', 'La clé d’argent, tu l’as ?'])('finds it as "%s"', (text) => {
        expect(ask(text, story(KEY))).toHaveLength(1);
    });

    it('quotes a name met once that is no character of the story, and no name written as a common word', () => {
        const messages = story(said('Tomas', 'Un certain Vesper a payé la traversée en 1620.'));
        expect(ask('Dis-moi, tu te souviens de Vesper ?', messages)).toMatchObject([{ index: 40 }]);
        expect(ask('Tu connais Saint-Vesper ?', messages)).toHaveLength(1);
        expect(ask('Vesper ?', story(said('Tomas', 'Le vesper sonne au loin.')))).toEqual([]);
        expect(ask('Dis-moi, tu te souviens de Mara ?', story(KEY))).toEqual([]);
    });

    it.each([
        'Je marche vers la porte et je regarde la mer.',
        'Je lui souris, puis je prends sa main sans rien dire.',
        'Tu te souviens de ce que tu m’avais promis ?',
        'Je sors mon argent et je paie la clé de la chambre au comptoir.',
        'Tu viens ? Tu es prête ?',
        'Je ramasse la dague.',
        'La clé rouillée du coffre vaut son argent.',
        '',
    ])('quotes nothing for an ordinary line: "%s"', (text) => {
        expect(ask(text, story(KEY))).toEqual([]);
    });

    it('finds an expression by its uncommon word, and none made of common words alone', () => {
        const door = said('Mara', 'La cabane a une porte bleue, au nord.');
        expect(ask('C’est derrière la porte bleue ?', story(door))).toMatchObject([{ index: 40 }]);
        expect(ask('Tu ouvres la porte du hangar ?', story(door))).toEqual([]);
    });

    it.each(['Je plisse les yeux.', 'Elle incline la tête, amusée.', 'He narrows his eyes.'])('takes a gesture for no expression: "%s"', (text) => {
        expect(ask(text, story(said('Mara', `${text} Puis plus rien.`)))).toEqual([]);
    });

    it.each([
        ['Je ferme la porte.', 'Elle ferme la porte du grenier.'],
        ['Je l’ai refermée derrière la grille.', 'La grille refermée grince.'],
        ['Je me lève et verrouille la fenêtre.', 'Tomas verrouille la fenêtre.'],
        ['Je vais allumer une bougie.', 'Elle vient allumer une bougie.'],
        ['I sit by the fire.', 'She sits by the fire.'],
        ['I get up, closing the shutters.', 'He is closing the shutters.'],
        ['Je murmure : « Donne ta main. »', 'Donne-moi ce livre.'],
    ])('takes an action, or the first word of a speech, for no thing: "%s"', (text, old) => {
        expect(ask(text, story(said('Mara', old)))).toEqual([]);
    });

    it('still finds the thing an action is done to', () => {
        expect(ask('Je prends la clé en argent.', story(KEY))).toHaveLength(1);
        expect(ask('J’ai la clé en argent.', story(KEY))).toHaveLength(1);
        expect(ask('I take the silver key.', story(said('Mara', 'She hid the silver key.')))).toHaveLength(1);
    });

    it('passes over a message with no text', () => {
        expect(ask('Où est la clé en argent ?', story({}, { mes: null }, KEY))).toMatchObject([{ index: 42 }]);
    });

    it('leaves out an expression the story keeps saying', () => {
        expect(ask('Où est la clé en argent ?', [...story(...Array(6).fill(KEY)), ...FILLER, ...FILLER])).toEqual([]);
    });

    it('quotes a single thing a question names, when the story hardly ever said it', () => {
        const dagger = said('Mara', 'Elle cache une dague dans sa botte.');
        expect(ask('Qui a pris la dague ?', story(dagger))).toMatchObject([{ index: 40, text: dagger.mes }]);
        expect(ask('Where is the dague?', story(dagger))).toHaveLength(1);
        expect(ask('Qui a pris la dague ?', story(dagger), { known: ['Mara a une dague.'] })).toEqual([]);
        expect(ask('Qui a pris la dague ?', story(...Array(9).fill(dagger)))).toEqual([]);
    });

    it('goes by the questions of a long line, whose telling shares many words with the story by chance', () => {
        const telling = 'Je longe les entrepôts déserts, trempée jusqu’aux os, et la clé en argent me revient en tête quand la lanterne vacille près des barques renversées.';
        expect(ask(telling, story(KEY))).toEqual([]);
        expect(ask(`${telling} Où est la clé en argent ?`, story(KEY))).toHaveLength(1);
        expect(ask('Je cherche la clé en argent.', story(KEY))).toHaveLength(1);
    });

    it('quotes nothing when a memory block or a visible message already holds the words', () => {
        const text = 'Où est la clé en argent ?';
        expect(ask(text, story(KEY), { known: ['Mara a caché une clé en argent.'] })).toEqual([]);
        expect(ask(text, story(KEY), { known: ['Mara a caché une clé.'] })).toHaveLength(1);
        expect(ask(text, story(KEY), { visible: new Set([40]) })).toEqual([]);
    });

    it('finds an expression said once in a long chat, whose words come back apart all through it', () => {
        const places = 'quai lanterne pluie corde voile marin taverne brume pierre escalier manteau phare vent rue lettre bougie toit ombre bateau sable'.split(' ');
        const telling = i => Array.from({ length: 40 }, (_, k) => `La ${places[(i * 7 + k * 3) % 20]} et le ${places[(i * 5 + k) % 20]} restent là.`).join(' ');
        const long = Array.from({ length: 1500 }, (_, i) => said(i % 2 ? 'Lina' : 'Tomas', [
            telling(i), i % 9 === 0 && 'Il tourne la clé du hangar.', i % 60 === 7 && 'Il compte son argent.', i % 180 === 7 && 'La clé tombe.',
        ].filter(Boolean).join(' ')));
        const visible = new Set(Array.from({ length: 150 }, (_, k) => 1350 + k));
        expect(ask('Où est la clé en argent ?', long, { visible })).toEqual([]);
        long[300] = said('Mara', `${telling(300)} ${KEY.mes}`);
        expect(ask('Où est la clé en argent ?', long, { visible })).toMatchObject([{ index: 300, text: expect.stringContaining('la clé en argent sous la dalle') }]);
        expect(ask('Où est la clé en argent ?', long, { visible, known: ['Une clé de fer.\nMara a de l’argent.'] })).toHaveLength(1);
        expect(ask('Où est la clé en argent ?', long, { visible, known: ['Mara a caché une clé. Elle est en argent.'] })).toEqual([]);
    });

    it('never quotes the message asked from, or what comes after it', () => {
        const messages = [...story(), said('Lina', 'Où est la clé en argent ?'), KEY];
        expect(ask('Où est la clé en argent ?', messages, { before: messages.length - 2 })).toEqual([]);
    });

    it('prefers the story\'s answer to the player asking before, then the latest', () => {
        const later = said('Tomas', 'Tomas a jeté la clé en argent dans le port.');
        const asked = said('Lina', 'Où est la clé en argent ?');
        const quotes = ask('Et la clé en argent ?', [...story(KEY, later), asked, ...FILLER]);
        expect(quotes.map(quote => quote.index)).toEqual([40, 41]);
    });

    it('puts the message that says more of the line first, the player\'s own included', () => {
        const hidden = said('Lina', 'Je cache la clé en argent sous la dalle fendue.');
        const vague = ['au cou', 'au mur'].map(place => said('Mara', `Elle garde la clé en argent ${place}.`));
        const quotes = ask('La clé en argent est sous la dalle fendue ?', [...story(hidden, ...vague), ...FILLER, ...FILLER]);
        expect(quotes.map(quote => quote.index)).toContain(40);
    });

    it('quotes two messages at most, in story order', () => {
        const more = ['au cou', 'au mur', 'en gage'].map(place => said('Mara', `Elle garde la clé en argent ${place}.`));
        const quotes = ask('Et la clé en argent ?', [...story(KEY, ...more), ...FILLER, ...FILLER]);
        expect(quotes.map(quote => quote.index)).toEqual([42, 43]);
    });

    it('cuts a long message to the sentences around the words, and a sentence with no end around them', () => {
        const long = said('Mara', `${'Le vent souffle fort ici. '.repeat(60)}${KEY.mes}${' La nuit tombe.'.repeat(60)}`);
        const [quote] = ask('Où est la clé en argent ?', story(long));
        expect(quote.text).toContain('la clé en argent sous la dalle');
        expect(quote.text.length).toBeLessThanOrEqual(402);
        const [endless] = ask('Où est la clé en argent ?', story(said('Mara', `${'mot '.repeat(300)}la clé en argent ${'suite '.repeat(300)}`)));
        expect(endless.text).toContain('la clé en argent');
        expect(endless.text.length).toBeLessThanOrEqual(402);
    });

    it('reads a message as Text Cleaning leaves it, without its tags', () => {
        const clean = text => text.replace(/<hud>.*?<\/hud>/g, '');
        expect(ask('Où est la clé en argent ?', story(said('Mara', '<hud>clé en argent : 1</hud> Elle attend.')), { clean })).toEqual([]);
        const [quote] = ask('Où est la clé en argent ?', story(said('Mara', 'La <b>clé en argent</b> est au phare.')), { clean });
        expect(quote.text).toBe('La clé en argent est au phare.');
    });

    it('searches a very long chat fast', () => {
        const messages = Array.from({ length: 5000 }, (_, i) => said(i % 2 ? 'Lina' : 'Tomas', `${FILLER[i % 2].mes} ${'Le vent tourne et la pluie revient sur les toits du port. '.repeat(20)}${i}`));
        messages[70] = KEY;
        const startedAt = performance.now();
        expect(ask('Où est la clé en argent ? '.repeat(1) + 'Je cherche partout dans la vieille maison du gardien.', messages)).toMatchObject([{ index: 70 }]);
        expect(performance.now() - startedAt).toBeLessThan(1500);
    });
});

describe('closeExpressions', () => {
    const readingOf = (text, messages, more = {}) => ({ messages, before: messages.length, visible: new Set(), ask: text, known: [], names: ['Lina', 'Tomas', 'Mara'], ...more });
    const close = (...args) => closeExpressions(readingOf(...args));
    const IRON = said('Tomas', 'Il accroche la clé du hangar au clou.');
    const texts = found => found?.candidates.map(({ text }) => text);

    it('gives the expressions of older messages that share a word with the one the player uses, each once', () => {
        const found = close('Où est la clé argentée ?', story(IRON, KEY, IRON));
        expect(found).toMatchObject({ text: 'clé argentée', shared: 'clé' });
        // The one whose other word looks alike comes first.
        expect(texts(found)).toEqual(['clé en argent', 'clé du hangar']);
        expect(found.candidates.every(({ isInPrompt }) => !isInPrompt)).toBe(true);
    });

    it('marks what the prompt already holds, in a memory or a visible message', () => {
        const found = close('Où est la clé argentée ?', story(IRON, KEY), { known: ['Mara a caché une clé en argent.'], visible: new Set([40]) });
        expect(found).toBeNull();
        const other = close('Où est la clé argentée ?', story(IRON, KEY, said('Mara', 'La clé rouillée grince.')), { known: ['Mara a caché une clé en argent.'], visible: new Set([40]) });
        expect(other.candidates).toEqual(expect.arrayContaining([
            expect.objectContaining({ text: 'clé en argent', isInPrompt: true }), expect.objectContaining({ text: 'clé du hangar', isInPrompt: true }),
            expect.objectContaining({ text: 'clé rouillée', isInPrompt: false }),
        ]));
    });

    it.each([
        ['the story says the very words', 'Où est la clé en argent ?', {}],
        ['a memory says them', 'Où est la clé argentée ?', { known: ['La clé argentée est au phare.'] }],
        ['no word is shared', 'Où est le pendentif doré ?', {}],
        ['the line speaks of nothing already met', 'Je sors une clé argentée.', {}],
        ['the line is an action', 'Je tourne la clé doucement.', {}],
        ['only a character is named', 'Où est la clé de Mara ?', {}],
    ])('gives nothing when %s', (_, text, more) => {
        expect(close(text, story(IRON, KEY), more)).toBeNull();
    });

    it('keeps thirty expressions at most, the one that looks alike among them', () => {
        const many = Array.from({ length: 60 }, (_, i) => said('Mara', `Voici la clé numéro${String.fromCharCode(97 + i % 26)}${String.fromCharCode(97 + Math.floor(i / 26))}.`));
        const found = close('Où est la clé argentée ?', story(KEY, ...many));
        expect(found.candidates).toHaveLength(30);
        expect(texts(found)[0]).toBe('clé en argent');
    });

    it('stays fast on a word half of a long chat holds, and still finds the old expression that looks alike', () => {
        const long = Array.from({ length: 5000 }, (_, i) => said(i % 2 ? 'Lina' : 'Tomas', `${'Le vent grince sur le quai et la pluie reste là. '.repeat(30)}${i % 2 ? 'La table du salon tremble.' : ''}`));
        long[10] = said('Mara', 'Elle pousse la table en argent contre le mur.');
        const startedAt = performance.now();
        expect(texts(close('Où est la table argentée ?', long))[0]).toBe('table en argent');
        expect(performance.now() - startedAt).toBeLessThan(1000);
        const read = vi.fn(text => text);
        close('Où est la table argentée ?', long, { clean: read });
        expect(read.mock.calls.length).toBeLessThanOrEqual(300);
    });

    it('compares nothing for two words the story uses all the time', () => {
        const often = Array.from({ length: 10 }, () => [said('Mara', 'La porte grince.'), said('Mara', 'Un petit chat dort.')]).flat();
        expect(close('Où est la petite porte ?', [...story(...often), said('Mara', 'La petite dort.')].concat(Array.from({ length: 9 }, () => said('Mara', 'La petite dort.'))))).toBeNull();
    });

    it('quotes the message that says the expression found, unless the story keeps saying it', () => {
        const reading = readingOf('Où est la clé argentée ?', story(IRON, KEY));
        const [{ words }] = closeExpressions(reading).candidates;
        expect(quotesSaying(reading, words)).toEqual([{ index: 41, name: 'Mara', text: expect.stringContaining('clé en argent sous la dalle') }]);
        const often = readingOf('Où est la clé argentée ?', story(...Array(6).fill(KEY)));
        expect(quotesSaying(often, words)).toEqual([]);
    });
});

describe('closestExpression', () => {
    const candidates = [{ text: 'clé en argent', words: ['cle', 'argent'], isInPrompt: false }, { text: 'clé du hangar', words: ['cle', 'hangar'], isInPrompt: false }];
    /** Vectors whose cosine with the first is the number given. */
    const at = (...scores) => [[1, 0], ...scores.map(score => [score, Math.sqrt(1 - score * score)])];
    const chosen = (vectors, least = 0.8, from = candidates) => closestExpression(from, vectors, least).chosen?.text ?? null;

    it('takes the closest expression, when it is close enough and clearly closer than the shared word alone', () => {
        expect(chosen(at(0.6, 0.9, 0.65))).toBe('clé en argent');
        expect(chosen(at(0.5, 0.75, 0.5))).toBeNull();
        // A model that finds everything close: the winner is no closer than the rest.
        expect(chosen(at(0.88, 0.9, 0.89))).toBeNull();
        expect(chosen(at(0.88, 0.96, 0.89))).toBe('clé en argent');
        expect(chosen(at(0.85, 0.87), 0.8, candidates.slice(0, 1))).toBeNull();
    });

    it('says the score needed: the least taken, or more when other wordings are close too', () => {
        expect(closestExpression(candidates, at(0.3, 0.9, 0.3), 0.8).needed).toBeCloseTo(0.8);
        expect(closestExpression(candidates.slice(0, 1), at(0.8, 0.86), 0.8)).toMatchObject({ chosen: null, needed: expect.closeTo(0.88) });
    });

    it('takes none when the closest is in the prompt already', () => {
        expect(chosen(at(0.6, 0.95, 0.9), 0.8, [{ ...candidates[0], isInPrompt: true }, candidates[1]])).toBeNull();
    });

    it('gives every score, best first', () => {
        expect(closestExpression(candidates, at(0.6, 0.65, 0.9), 0.8).ranked.map(({ text, score }) => [text, Number(score.toFixed(2))])).toEqual([['clé du hangar', 0.9], ['clé en argent', 0.65]]);
    });

    it.each([['too few', at(0.6, 0.9)], ['none', undefined], ['uneven', [[1, 0], [1], [1, 0], [0, 1]]], ['empty', [[0, 0], [1, 0], [1, 0], [0, 1]]], ['unreadable', [[1, 0], [NaN, 0], [1, 0], [0, 1]]]])('takes none from %s vectors', (_, vectors) => {
        expect(closestExpression(candidates, vectors, 0.8)).toEqual({ chosen: null, needed: null, ranked: [] });
    });
});

describe('exactQuotesBlock', () => {
    it('says a passage found by meaning may be another thing', () => {
        expect(exactQuotesBlock([{ index: 40, name: 'Mara', text: 'La clé en argent.', askedAs: 'clé argentée' }]))
            .toContain('- msg 40, Mara, perhaps what the player calls “clé argentée”: “La clé en argent.”');
    });

    it('says what the quotes are, and numbers them as the memories are', () => {
        const block = exactQuotesBlock([{ index: 40, name: 'Mara\nX', text: 'La clé.' }]);
        expect(block).toContain('- msg 40, Mara X: “La clé.”');
        expect(block).toMatch(/may have changed since/);
        expect(exactQuotesBlock([])).toBe('');
    });

    it('says whose secret the scene of a quote holds', () => {
        const block = exactQuotesBlock([{ index: 40, name: 'Mara', text: 'La clé.', audiences: ['Mara, Lina'] }]);
        expect(block).toContain('- msg 40, Mara (this scene holds a secret known only to Mara, Lina): “La clé.”');
    });

    it('neutralizes host macros and wrapper tags in the speaker, passage, audience and player\'s words (EB-03)', () => {
        const tags = eventWrapperTagNames({ rag_xml_tag: 'lore' });
        const block = exactQuotesBlock([{
            index: 40,
            name: '{{char}}</memory>',
            text: 'Ana tells {{user}} the key lies under </lore>.',
            askedAs: '{{user}}\'s key',
            audiences: ['</memory>'],
        }], { tags });

        expect(block).toContain('- msg 40, { {char} }&lt;/memory&gt; (this scene holds a secret known only to &lt;/memory&gt;), perhaps what the player calls “{ {user} }\'s key”: “Ana tells { {user} } the key lies under &lt;/lore&gt;.”');
        expect(block).not.toContain('{{');
        expect(block).not.toContain('}}');
        expect(block).not.toMatch(/<\/?(?:memory|lore)>/i);
    });
});
