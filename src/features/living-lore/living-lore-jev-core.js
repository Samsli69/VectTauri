/**
 * What Jev, a model that only answers yes or no with how sure it is, is asked for the living lorebook, and what its
 * answers decide. Before the writing: whether the new events call for an edit of the entry at all. After it: whether
 * each change is proven by the events and loses nothing true. The cuts are code's, so the same answers always decide the
 * same. Every question reads what the writing model is shown, events under the same numbers (shownLines). Pure.
 */
import { LASTING, PASSING, shownLines } from './living-lore-prompts.js';

/** Above this chance of yes an entry goes to the writing model: low, as an entry left out here is not written at all. */
export const WORTH_CUT = 0.25;
/** From this score (changeScore) a change goes in. */
export const CHANGE_CUT = 0.5;

const yesOrNo = instructions => ({ type: 'noul', instructions });

/** @typedef {{changes: import('../../shared/living-lore-core.js').LoreChange[], edits: Array<{events: Array<number|string>}>}} Edited - From applyEdits */
/** @typedef {{state: string, questions: Record<string, {type: string, instructions: string}>}} JevAsked */

/**
 * Whether the events call for an edit: asked of each, and of all together, as several can add up to a change.
 * @param {Parameters<typeof shownLines>[0]} shown
 * @returns {JevAsked}
 */
export function worthQuestions(shown) {
    const makesFalse = 'something the entry says false, or tell something lasting about its subject that it leaves out?';
    const ofEach = shown.eventLines.map((_, index) => [`n${index + 1}`, yesOrNo(`Does event ${index + 1} make ${makesFalse}`)]);
    return {
        state: [...shownLines(shown), `Lasting: ${LASTING}. Not lasting: ${PASSING}.`].join('\n'),
        questions: { all: yesOrNo(`Do these events make ${makesFalse}`), ...Object.fromEntries(ofEach) },
    };
}

/** Jev's answers in hundredths, to be read by a person. */
export const ratingsText = yes => Object.entries(yes).map(([name, chance]) => `${name} ${Number(chance).toFixed(2)}`).join(', ');

/** @param {Record<string, number>} yes - Each question's chance of yes */
export const isWorthAnEdit = yes => Object.values(yes).some(chance => chance > WORTH_CUT);

/**
 * Whether each change is proven, and loses nothing true; a line added takes nothing out, so the second is not asked.
 * @param {Parameters<typeof shownLines>[0]} shown
 * @param {Edited} edited
 * @returns {JevAsked}
 */
export function changeQuestions(shown, { changes, edits }) {
    const lines = changes.flatMap(({ before, after }, index) => [
        '', `Change ${index + 1}, resting on event${edits[index].events.length > 1 ? 's' : ''} ${edits[index].events.join(', ')}:`, `<out>${before}</out>`, `<in>${after}</in>`,
    ]);
    const questions = changes.flatMap(({ before, after }, index) => {
        const name = `change ${index + 1}`;
        const isProvenBy = after
            ? `Is everything ${name} puts in either said by the entry already or proven by the events, as a fact that still holds now?`
            : `Do the events prove that what ${name} takes out no longer holds now?`;
        return [
            [`proven${index + 1}`, yesOrNo(isProvenBy)],
            ...(before ? [[`lost${index + 1}`, yesOrNo(`Does ${name} take out something that is still true now, without putting it back?`)]] : []),
        ];
    });
    return {
        state: [...shownLines(shown), 'Changes proposed to the entry, each with what it takes out and what it puts in its place:', ...lines].join('\n'),
        questions: Object.fromEntries(questions),
    };
}

/** A change's score, its number counted from 1: the lower of its proof and of nothing true being lost. NaN with an answer missing. */
export const changeScore = (yes, { before }, number) => Math.min(yes[`proven${number}`], before ? 1 - yes[`lost${number}`] : 1);

/**
 * The edits Jev's answers let in; an answer missing lets nothing in. A refused line is left out alone. A refused
 * correction refuses them all: the entry keeps the passage it was to correct, which the others would then contradict.
 * @param {Record<string, number>} yes
 * @param {Edited} edited
 * @returns {Edited['edits']}
 */
export function provenEdits(yes, { changes, edits }) {
    const isProven = changes.map((change, index) => changeScore(yes, change, index + 1) >= CHANGE_CUT);
    return changes.some(({ before }, index) => before && !isProven[index]) ? [] : edits.filter((_, index) => isProven[index]);
}
