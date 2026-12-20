/**
 * ============================================================================
 * LOREBASE BENCH — JUDGE PROMPT AND ANSWER
 * ============================================================================
 * The judge proposes labels for the LoreBase bench: it reads a scene and its candidate entries, whole, and says for
 * each whether the next reply needed it, with one short reason. Its answer is only a proposal the user checks.
 * ============================================================================
 */

const WHY_CHARS = 200;

const SYSTEM_PROMPT = [
    'You label a roleplay benchmark. The scene below ends with the user\'s message; the next reply answers it.',
    'For each numbered lorebook entry, decide whether the writer of the next reply needed that entry to write it well:',
    'needed when the reply would get a fact, a person, a place or a rule wrong or vague without it. Background that the',
    'reply would not use is not needed.',
    'Answer with JSON only, one verdict per entry, in this shape:',
    '{"verdicts":[{"number":1,"needed":true,"why":"one short reason"}]}',
].join('\n');

/**
 * The judge's messages for one scene.
 * @param {string} sceneText - The scene's messages, one "Name: text" per message, ending with the user's
 * @param {Array<{title: string, text: string}>} candidates - Numbered from 1 in this order
 * @returns {Array<{role: string, content: string}>}
 */
export function judgeMessages(sceneText, candidates) {
    const entries = candidates.map((candidate, index) => `${index + 1}. ${candidate.title}\n${candidate.text}`).join('\n\n');
    return [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: `Scene:\n${sceneText}\n\nEntries:\n${entries}` },
    ];
}

function parsedJsonIn(text) {
    const unfenced = String(text ?? '').replace(/```(?:json)?/gi, '');
    for (const [open, close] of [['{', '}'], ['[', ']']]) {
        const start = unfenced.indexOf(open);
        const end = unfenced.lastIndexOf(close);
        if (start === -1 || end <= start) continue;
        try {
            return JSON.parse(unfenced.slice(start, end + 1));
        } catch {
            // Not this shape; try the next one.
        }
    }
    return undefined;
}

/**
 * The judge's verdicts, by candidate number. Numbers outside 1..count are left out, and a repeated number keeps its
 * first verdict.
 * @param {string} text - The judge's answer
 * @param {number} count - How many candidates it was given
 * @returns {{verdicts: Map<number, {needed: boolean, why: string}>, isReadable: boolean}}
 */
export function readJudgeAnswer(text, count) {
    const parsed = parsedJsonIn(text);
    const list = Array.isArray(parsed) ? parsed : parsed?.verdicts;
    const verdicts = new Map();
    if (!Array.isArray(list)) return { verdicts, isReadable: false };
    for (const item of list) {
        const number = item?.number;
        if (!Number.isInteger(number) || number < 1 || number > count || verdicts.has(number)) continue;
        if (typeof item.needed !== 'boolean') continue;
        verdicts.set(number, { needed: item.needed, why: typeof item.why === 'string' ? item.why.trim().slice(0, WHY_CHARS) : '' });
    }
    return { verdicts, isReadable: true };
}
