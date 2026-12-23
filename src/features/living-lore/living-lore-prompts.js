/**
 * The living lorebook's one call: an entry and the new events that name it, answered by the edits the events call for,
 * and the reading of that answer. Every example is generic. Pure.
 */

const SYSTEM_PROMPT = 'You keep a roleplay story\'s lorebook true. You are given one entry and the story\'s new events, and you answer '
    + 'with the few edits the events make necessary, as JSON only.';

/**
 * The call's messages.
 * @param {object} asked
 * @param {string} asked.title
 * @param {string} asked.body - The entry's text, less its decorator lines
 * @param {string[]} asked.eventLines - Oldest first; an edit names them by their number here, from 1
 * @param {number} [asked.earlierCount] - How many of them, the first, come before what the entry already tells: events of
 *   older messages, read late
 * @param {number} [asked.maxCharacters] - How long the entry may be once edited
 * @returns {Array<{role: string, content: string}>}
 */
export function editMessages({ title, body, eventLines, earlierCount = 0, maxCharacters = 0 }) {
    const numbered = eventLines.map((line, index) => `${index + 1}. ${line}`);
    const [earlier, later] = [numbered.slice(0, earlierCount), numbered.slice(earlierCount)];
    const user = [
        `The entry "${title}":`,
        '<entry>', body, '</entry>',
        '',
        ...(earlier.length ? ['Earlier events, from before what the entry already tells, oldest first:', ...earlier, ''] : []),
        ...(later.length ? ['New events of the story, oldest first:', ...later, ''] : []),
        'Edit the entry only where these events make it false or leave out something that lasts: a death, a new ruler, a changed '
            + 'tie, a lost or gained place, title, wound or possession, a secret come out.',
        '- Most of the time nothing lasting changed. Then answer {"edits": []}.',
        '- Keep everything still true word for word. Never rewrite, reorder, shorten or polish the rest.',
        '- Never retell the events, and never write what is only passing: a mood, a conversation, where someone stands now.',
        '- Write only what the events say. Never guess what they leave open. When something is known to some characters only, say who knows.',
        '- When events disagree, the later one is how things stand now.',
        ...(earlier.length ? ['- The earlier events are the past: take from them only what the entry leaves out, and never set back what it says is so now.'] : []),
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

/**
 * The edits an answer gives, or null when it gives none that can be read whole. The last object holding "edits" is the
 * answer, as a model can write a draft first; one begun after it was cut short, so the draft is no answer. A list, or one edit, counts only as the whole answer: beside anything else
 * it can be a piece of an answer cut short.
 * @param {string|null} raw
 * @returns {unknown[]|null}
 */
export function readEditsAnswer(raw) {
    const text = String(raw ?? '').trim();
    const answer = jsonValuesIn(text).findLast(({ value }) => Array.isArray(value?.edits));
    if (answer) return /"edits"\s*:/.test(text.slice(answer.end)) ? null : answer.value.edits;
    try {
        const whole = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi, ''));
        if (Array.isArray(whole)) return whole;
        return isEdit(whole) ? [whole] : null;
    } catch {
        return null;
    }
}
