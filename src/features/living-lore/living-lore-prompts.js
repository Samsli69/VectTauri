/**
 * The living lorebook's one call: an entry and the new events that name it, answered by the edits the events call for,
 * and the reading of that answer. Every example is generic. Pure.
 */

import { withoutThinking } from '../llm-provider/index.js';

const SYSTEM_PROMPT = 'You keep a roleplay story\'s lorebook true. You are given one entry and the story\'s new events, and you answer '
    + 'with the few edits the events make necessary, as JSON only.';

/** What an entry is edited for, and what it is not: said to the writing model, and to Jev before it. */
export const LASTING = 'a death, a new ruler, a changed tie, a lost or gained place, title, wound or possession, a secret come out';
export const PASSING = 'a mood, a conversation, where someone stands now';

/**
 * The entry and the events, as both models read them.
 * @param {object} shown
 * @param {string} shown.title
 * @param {string} shown.body - The entry's text, less its decorator lines
 * @param {string[]} shown.eventLines - Oldest first; an edit names them by their number here, from 1
 * @param {number} [shown.earlierCount] - How many of them, the first, come before what the entry already tells: events of
 *   older messages, read late
 * @param {string[][]} [shown.sameNames] - The names merged into one, a list for each
 * @param {string[][]} [shown.macros] - Each macro that stands for a name, with the name
 * @returns {string[]}
 */
export function shownLines({ title, body, eventLines, earlierCount = 0, sameNames = [], macros = [] }) {
    const held = `${title}\n${body}`.toLowerCase();
    const names = [
        ...macros.filter(([macro]) => held.includes(macro)).map(([macro, name]) => `In the entry, ${macro} is ${name}.`),
        ...sameNames.map(group => `These names are one and the same: ${group.join(', ')}.`),
    ];
    const numbered = eventLines.map((line, index) => `${index + 1}. ${line}`);
    const [earlier, later] = [numbered.slice(0, earlierCount), numbered.slice(earlierCount)];
    return [
        `The entry "${title}":`,
        '<entry>', body, '</entry>',
        '',
        ...(names.length ? [...names, ''] : []),
        ...(earlier.length ? ['Earlier events, from before what the entry already tells, oldest first. Where they disagree, the entry is how things stand now:', ...earlier, ''] : []),
        ...(later.length ? ['New events of the story, oldest first:', ...later, ''] : []),
    ];
}

/**
 * The call's messages.
 * @param {Parameters<typeof shownLines>[0] & {maxCharacters?: number}} asked - maxCharacters: how long the entry may be once edited
 * @returns {Array<{role: string, content: string}>}
 */
export function editMessages({ maxCharacters = 0, ...shown }) {
    const user = [
        ...shownLines(shown),
        `Edit the entry only where these events make it false or leave out something that lasts: ${LASTING}.`,
        '- Most of the time nothing lasting changed. Then answer {"edits": []}.',
        '- Keep everything still true word for word. Never rewrite, reorder, shorten or polish the rest.',
        `- Never retell the events, and never write what is only passing: ${PASSING}.`,
        '- Write only what the events say. Never guess what they leave open. An event marked "known only to" is a secret: if you write it, say who knows it.',
        '- What someone only says, believes or fears is not a fact: never write it as one.',
        '- When events disagree, the later one is how things stand now.',
        ...(shown.earlierCount ? ['- The earlier events are the past: take from them only what the entry leaves out, and never set back what it says is so now.'] : []),
        '- The entry stays about its own subject. Write in the entry\'s own language, tense and format.',
        '- "find" is a passage copied exactly from the entry, long enough to appear in it once, and "replace" is what stands in its '
            + 'place. To add a line at the end, leave "find" empty. Two edits never touch the same passage.',
        '- "events" lists the numbers of the events that prove the edit, and "why" says it in one short sentence.',
        ...(maxCharacters ? [`- The whole entry stays under ${maxCharacters} characters.`] : []),
        '',
        'Answer: {"edits": [{"find": "...", "replace": "...", "events": [1], "why": "..."}]}',
    ];
    return [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: user.join('\n') }];
}

/** Where the value opened at `start` ends, brackets inside strings left aside; -1 when it never does. */
function endOfValue(text, start) {
    let depth = 0;
    let isInString = false;
    for (let index = start; index < text.length; index += 1) {
        const character = text[index];
        if (isInString) {
            if (character === '\\') index += 1;
            else if (character === '"') isInString = false;
        } else if (character === '"') isInString = true;
        else if (character === '{' || character === '[') depth += 1;
        else if (character === '}' || character === ']') {
            depth -= 1;
            if (!depth) return index;
        }
    }
    return -1;
}

/** Each JSON object or list of a text with where it ends, none inside another, whatever stands around them. */
function jsonValuesIn(text) {
    const values = [];
    for (let index = 0; index < text.length; index += 1) {
        if (text[index] !== '{' && text[index] !== '[') continue;
        const end = endOfValue(text, index);
        if (end < 0) continue;
        try {
            values.push({ value: JSON.parse(text.slice(index, end + 1)), end });
            index = end;
        } catch {
            // Not JSON from here: the next bracket may open some.
        }
    }
    return values;
}

const isEdit = value => typeof value?.find === 'string' && typeof value.replace === 'string';

/** A list the model answered with: empty, or objects (edits); a list of anything else is no answer. */
const isEditList = value => Array.isArray(value) && value.every(edit => edit && typeof edit === 'object' && !Array.isArray(edit));

/** Whether a text holds a JSON object or list that never closes, a draft cut short. */
function hasUnfinishedJson(text) {
    for (let index = 0; index < text.length; index += 1) {
        if (text[index] !== '{' && text[index] !== '[') continue;
        const end = endOfValue(text, index);
        if (end < 0) return true;
        index = end;
    }
    return false;
}

/**
 * The edits an answer gives, or null when it gives none that can be read whole. What the model thought is no answer
 * (withoutThinking); after it, the last answer is taken, an object holding "edits" or a list of edits (empty included),
 * as a model can write a draft first; one begun after it was cut short, so the draft is no answer. One edit counts
 * only as the whole answer: beside anything else it can be a piece of an answer cut short.
 * @param {string|null} raw
 * @returns {unknown[]|null}
 */
export function readEditsAnswer(raw) {
    const text = withoutThinking(raw);
    const answer = jsonValuesIn(text).findLast(({ value }) => isEditList(value) || Array.isArray(value?.edits));
    if (answer) {
        const after = text.slice(answer.end);
        if (/"edits"\s*:/.test(after) || hasUnfinishedJson(after)) return null;
        return isEditList(answer.value) ? answer.value : answer.value.edits;
    }
    try {
        const whole = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi, ''));
        if (Array.isArray(whole)) return whole;
        return isEdit(whole) ? [whole] : null;
    } catch {
        return null;
    }
}
