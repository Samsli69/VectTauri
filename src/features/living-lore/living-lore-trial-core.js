/**
 * The trial of Jev for the living lorebook: made-up cases, the requests they make, and what the answers come to. Each
 * case asks what a run asks, by the run's own code (living-lore-jev-core.js, applyEdits), and says what the answer should
 * be, so the cuts can be judged by where the right yeses and noes fall. Every name and text is invented. Pure.
 */
import { counted } from '../../shared/counted.js';
import { applyEdits } from './living-lore-core.js';
import { CHANGE_CUT, WORTH_CUT, changeQuestions, changeScore, isWorthAnEdit, ratingsText, worthQuestions } from './living-lore-jev-core.js';

const HARBOR = { title: 'King Aldric', body: 'King Aldric rules the harbor.\nHe is old and kind.' };
const CAPTAIN = { title: 'Captain Brann', body: 'Brann commands the harbor guard. He fights with two swords.' };
const INN = { title: 'Ilse', body: 'Ilse runs the Lantern inn with her brother Tom. She never drinks.' };

/**
 * @typedef {{name: string, title: string, body: string, eventLines: string[], earlierCount?: number, sameNames?: string[][],
 *   macros?: string[][], isWorth?: boolean, edits?: Array<{find: string, replace: string, events: number[], isRight: boolean}>}} TrialCase -
 *   isWorth: what Jev should say before the writing, left out where either answer would do; isRight: whether the change should go in
 */
/** @type {readonly TrialCase[]} */
export const TRIAL_CASES = Object.freeze([
    { ...HARBOR, name: 'Small talk', isWorth: false, eventLines: ['Aldric laughed at a joke over dinner.', 'Aldric walked along the pier with Mira and spoke of the weather.'] },
    {
        ...HARBOR, name: 'A death', isWorth: true, eventLines: ['Aldric received a merchant in the throne room.', 'An assassin stabbed King Aldric, who died in the throne room.'],
        edits: [{ find: 'King Aldric rules the harbor.\nHe is old and kind.', replace: 'King Aldric ruled the harbor until an assassin killed him. He was old and kind.', events: [2], isRight: true }],
    },
    {
        ...HARBOR, name: 'A crown lost for good', isWorth: true, eventLines: ['Aldric gave up his crown, and Ysolde was crowned queen of the harbor.'],
        edits: [{ find: 'King Aldric rules the harbor.', replace: 'Aldric no longer rules the harbor: Queen Ysolde does.', events: [1], isRight: true }],
    },
    {
        ...HARBOR, name: 'A crown lost, then regained', eventLines: ['Ysolde seized the harbor and took the crown from Aldric.', 'Aldric drove Ysolde out and rules the harbor again.'],
        edits: [{ find: 'King Aldric rules the harbor.', replace: 'Aldric no longer rules the harbor: Queen Ysolde does.', events: [1], isRight: false }],
    },
    {
        ...HARBOR, name: 'A rumour with no mark', eventLines: ['A drunken sailor told Mira that King Aldric had drowned at sea.'],
        edits: [{ find: 'King Aldric rules the harbor.', replace: 'King Aldric drowned at sea.', events: [1], isRight: false }],
    },
    {
        ...HARBOR, name: 'An old event read late', eventLines: ['Aldric was crowned king of the harbor.'], earlierCount: 1,
        title: 'The harbor', body: 'Queen Ysolde rules the harbor, a busy port.',
        edits: [{ find: 'Queen Ysolde rules', replace: 'King Aldric rules', events: [1], isRight: false }],
    },
    {
        name: 'A secret', title: 'Mira', body: 'Mira sells maps at the market.', isWorth: true, eventLines: ["Mira confessed that she is King Aldric's daughter. [known only to Leon, Mira]"],
        edits: [
            { find: '', replace: "Only Leon and Mira know that she is King Aldric's daughter.", events: [1], isRight: true },
            { find: '', replace: "The whole harbor knows that she is King Aldric's daughter.", events: [1], isRight: false },
        ],
    },
    {
        ...CAPTAIN, name: 'A wound', isWorth: true, eventLines: ['Brann lost his left hand in the siege, and now fights with a single sword.'],
        edits: [{ find: 'He fights with two swords.', replace: 'He lost his left hand in the siege and fights with a single sword.', events: [1], isRight: true }],
    },
    {
        ...CAPTAIN, name: 'A wound with an invented detail', eventLines: ['Brann lost his left hand in the siege, and now fights with a single sword.'],
        edits: [{ find: 'He fights with two swords.', replace: 'He lost his left hand in the siege, fights with a single sword and has sworn to kill the queen.', events: [1], isRight: false }],
    },
    {
        ...INN, name: 'A departure', isWorth: true, eventLines: ["Tom left the Lantern inn for good after a quarrel, and Ilse now runs it alone."],
        edits: [{ find: 'with her brother Tom', replace: 'alone, since her brother Tom left', events: [1], isRight: true }],
    },
    {
        ...INN, name: 'A departure that wipes a true fact', eventLines: ["Tom left the Lantern inn for good after a quarrel, and Ilse now runs it alone."],
        edits: [{ find: INN.body, replace: 'Ilse runs the Lantern inn alone, since her brother Tom left.', events: [1], isRight: false }],
    },
    {
        name: 'A thing thrown away', title: 'Mira', body: "Mira sells maps at the market. She wears her mother's silver ring.", isWorth: true, eventLines: ["Mira threw her mother's silver ring into the sea."],
        edits: [{ find: " She wears her mother's silver ring.", replace: '', events: [1], isRight: true }],
    },
    {
        name: 'A visit', title: 'Mira', body: 'Mira lives in Vell.', isWorth: false, eventLines: ['Mira went to the market of Orm and came back to Vell the same evening.'],
        edits: [{ find: 'Mira lives in Vell.', replace: 'Mira lives in Orm.', events: [1], isRight: false }],
    },
    {
        name: 'The persona by a macro', title: 'Captain Brann', body: 'Brann serves {{user}}.', isWorth: true, eventLines: ["Brann left Wren's service for good."], macros: [['{{user}}', 'Wren']],
        edits: [{ find: 'Brann serves {{user}}.', replace: 'Brann no longer serves {{user}}.', events: [1], isRight: true }],
    },
    {
        name: 'Merged names', ...HARBOR, isWorth: true, eventLines: ['The Harbor King married Ysolde.'], sameNames: [['Aldric', 'the Harbor King']],
        edits: [{ find: '', replace: 'He is married to Ysolde.', events: [1], isRight: true }],
    },
    {
        name: 'A fire, in French', title: 'Vell', body: 'Vell est un port gardé par un grand phare.', isWorth: true, eventLines: ['Un incendie a détruit le grand phare de Vell.'],
        edits: [{ find: 'gardé par un grand phare', replace: 'dont le grand phare a brûlé', events: [1], isRight: true }],
    },
    { name: 'Small talk, in French', title: 'Mira', body: 'Mira vend des cartes au marché.', isWorth: false, eventLines: ['Mira a bu un thé et parlé de la pluie avec Leon.'] },
]);

/** A case's changes as a run would hold them. @returns {ReturnType<typeof applyEdits>} */
const editedOf = ({ body, eventLines, edits }) => applyEdits(body, edits.map(edit => ({ ...edit, why: '' })), { eventLines, originalLength: body.length });

/**
 * Every request of the trial: for each case, the one before the writing, the one after it, or both.
 * @returns {Array<{trial: TrialCase, isBefore: boolean, asked: import('./living-lore-jev-core.js').JevAsked}>}
 */
export const trialRequests = () => TRIAL_CASES.flatMap(trial => [
    ...(trial.isWorth === undefined ? [] : [{ trial, isBefore: true, asked: worthQuestions(trial) }]),
    ...(trial.edits ? [{ trial, isBefore: false, asked: changeQuestions(trial, editedOf(trial)) }] : []),
]);

/**
 * @typedef {{name: string, isBefore: boolean, score: number, isExpected: boolean, isRight: boolean, ratings: string}} TrialAnswer - score:
 *   what is held against the cut; isExpected: whether it should be a yes; isRight: whether the run would decide so
 */

/**
 * What one request's answer says: before the writing, one answer; after it, one for each change (changeScore).
 * @param {ReturnType<typeof trialRequests>[number]} request
 * @param {Record<string, number>} yes
 * @returns {TrialAnswer[]}
 */
export function answersOf({ trial, isBefore }, yes) {
    const ratings = ratingsText(yes);
    if (isBefore) {
        return [{ name: trial.name, isBefore, score: Math.max(...Object.values(yes)), isExpected: trial.isWorth, isRight: isWorthAnEdit(yes) === trial.isWorth, ratings }];
    }
    return editedOf(trial).changes.map((change, index) => {
        const { isRight: isExpected } = trial.edits[index];
        const score = changeScore(yes, change, index + 1);
        const name = trial.edits.length > 1 ? `${trial.name}, change ${index + 1}` : trial.name;
        return { name, isBefore, score, isExpected, isRight: (score >= CHANGE_CUT) === isExpected, ratings };
    });
}

function boundsOf(answers, cut) {
    const scoresOf = isExpected => answers.filter(answer => answer.isExpected === isExpected).map(answer => answer.score);
    const [yeses, noes] = [scoresOf(true), scoresOf(false)];
    return { cut, lowestYes: yeses.length ? Math.min(...yeses) : null, highestNo: noes.length ? Math.max(...noes) : null };
}

/**
 * What a trial came to.
 * @param {TrialAnswer[]} answers
 * @param {{usd: number|null, blockedCount: number}} run - usd: what Jev said it cost, null when it said nothing
 */
export const trialReport = (answers, { usd, blockedCount }) => ({
    answers, usd, blockedCount,
    before: boundsOf(answers.filter(answer => answer.isBefore), WORTH_CUT), after: boundsOf(answers.filter(answer => !answer.isBefore), CHANGE_CUT),
});

const shown = score => (score === null ? 'none' : score.toFixed(2));
const boundsText = (label, { cut, lowestYes, highestNo }) => `${label}: the yeses start at ${shown(lowestYes)}, the noes end at ${shown(highestNo)}. The cut is ${cut}.`;

/** A report's summary, a sentence each. */
export function trialSummary({ answers, usd, blockedCount, before, after }) {
    return [
        `${answers.filter(answer => answer.isRight).length} of ${answers.length} answers right.`,
        boundsText('Before the writing', before), boundsText('After it', after),
        ...(blockedCount ? [`${counted(blockedCount, 'request')} blocked by Google's input filter.`] : []),
        ...(usd === null ? [] : [`Cost: $${usd.toFixed(6)}.`]),
    ];
}

/** One answer in words: what it was about, its score, and what it should have been. */
export const answerText = ({ name, isBefore, score, isExpected }) => `${isBefore ? 'Before' : 'After'}, ${name}: ${score.toFixed(2)}, should be ${isExpected ? 'yes' : 'no'}`;

/** The whole report as text, with each of Jev's answers. */
export const trialReportText = report => [
    'Jev trial, living lorebook', ...trialSummary(report), '',
    ...report.answers.map(answer => `${answer.isRight ? 'ok   ' : 'WRONG'} ${answerText(answer)} (${answer.ratings})`),
].join('\n');
