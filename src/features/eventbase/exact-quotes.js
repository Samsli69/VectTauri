/**
 * Sets the exact quotes on the prompt (exact-quotes-core.js), once the other memory blocks, LoreBase's picks and ghosting
 * are done, as it looks for what none of them holds. The very words cost no request. When they are nowhere, the
 * expressions of older messages that share one of them are compared by meaning, in one embedding request.
 */
import { getContext, substituteParams } from '../../sillytavern/chat.js';
import { log } from '../../sillytavern/log.js';
import { extension_prompts } from '../../sillytavern/prompt-injection.js';
import { getChatUUID } from '../../shared/collection-ids.js';
import { placePromptBlock } from '../../shared/prompt-block-placement.js';
import {
    CORE_FACTS_PROMPT_TAG, EVENTBASE_PROMPT_TAG, EXACT_QUOTES_PROMPT_TAG, STORY_STATE_PROMPT_TAG, SUMMARIZER_PROMPT_TAG,
} from '../../shared/constants.js';
import { resolveRetrievalTimeoutMs } from '../../shared/retrieval-budget.js';
import { eventWrapperTagNames } from '../../shared/eventbase-injection-core.js';
import { ON_STEP_FAILURE, STEP_KINDS, settleWithinRun, startTimedRun } from '../../shared/timed-run.js';
import { canEmbedQueryTexts, embeddingProviderLabel, embeddingSetupProblem } from '../embedding/index.js';
import { cleanText } from '../text-cleaning/index.js';
import { getQueryVectors } from '../vector-backend/index.js';
import { collectionInUse } from './eventbase-chat-collections.js';
import { branchCheck } from './eventbase-message-hash.js';
import { knownCharacterNames, secretAudiencesAt } from './eventbase-subject-index.js';
import { closeExpressions, closestExpression, exactQuotes, exactQuotesBlock, quotesSaying } from './exact-quotes-core.js';
import { promptOfOpenChat, storyInPrompt } from './prompt-story.js';
import { planSceneBudget } from './scene-budget.js';

const OTHER_TAGS = [SUMMARIZER_PROMPT_TAG, CORE_FACTS_PROMPT_TAG, STORY_STATE_PROMPT_TAG];
/** The longest a reply waits for the comparison by meaning, which only adds to what the memory search found. */
const COMPARE_LIMIT_MS = 5000;

const slotText = tag => String(extension_prompts[tag]?.value ?? '');
const roomOf = (contextSize, fixed) => (contextSize > 0 ? contextSize - (fixed ?? 0) : Infinity);

function readingOf({ messages, visible }, { before, ask, known, collectionId }) {
    const names = [getContext()?.name1, ...messages.map(message => message.name), ...(collectionId ? knownCharacterNames(collectionId) : [])];
    return { messages, visible, before, ask: cleanText(substituteParams(ask)), known, names: [...new Set(names)].filter(Boolean), clean: cleanText };
}

/** The vectors of some texts in one request, or null when it fails, takes too long or the user stops the reply. */
async function vectorsOf(texts, settings, signal) {
    const run = startTimedRun({ name: 'Exact quotes', timeLimitMs: Math.min(COMPARE_LIMIT_MS, resolveRetrievalTimeoutMs(settings)) });
    signal?.addEventListener('abort', run.end, { once: true });
    try {
        return await settleWithinRun(run, run.step({
            kind: STEP_KINDS.embedding,
            label: 'embedding the expressions to compare',
            detail: embeddingProviderLabel(settings),
            onFailure: ON_STEP_FAILURE.endRun,
        }, stepSignal => getQueryVectors(texts, settings, { signal: stepSignal })), 'Exact quotes');
    } catch (error) {
        // No toast: the reply loses nothing it had.
        if (!signal?.aborted) log.warn('VectFox: comparing the player\'s words with older messages by meaning failed, so only the very words count:', error);
        return null;
    } finally {
        signal?.removeEventListener('abort', run.end);
        run.end();
    }
}

/**
 * What was compared by meaning and how it ended.
 * @typedef {object} Comparison
 * @property {string} text - The player's expression
 * @property {number} least - The user's least score
 * @property {number|null} needed - The score it took here (closestExpression)
 * @property {Array<{text: string, score: number, isInPrompt: boolean}>} ranked - Best first
 * @property {'quoted'|'inPrompt'|'habit'|'far'|'failed'} outcome - habit: the closest is said too often to tell which
 *   message to quote
 */

/** @returns {Comparison['outcome']} */
function outcomeOf({ needed, ranked }, near) {
    if (!ranked.length) return 'failed';
    if (near.length) return 'quoted';
    if (ranked[0].score < needed) return 'far';
    return ranked[0].isInPrompt ? 'inPrompt' : 'habit';
}

/**
 * The quotes for a reading: by the very words, or else by meaning, or else by the one thing a question names.
 * @returns {Promise<{quotes: object[], compared: Comparison|null}>} compared: what
 *   was compared by meaning, best first, when it was
 */
async function findQuotes(reading, collectionId, settings, signal) {
    const secretsOf = (quotes) => {
        const current = branchCheck(reading.messages);
        return quotes.map(quote => ({ ...quote, audiences: collectionId ? secretAudiencesAt(collectionId, quote.index, current) : [] }));
    };
    const whole = exactQuotes(reading, { isWhole: true });
    const least = Number(settings.eventbase_quote_similarity) || 0;
    // A comparison by meaning needs the vectors themselves: a host-embedded source on Standard, or a source the
    // TauriTavern transport cannot embed, would send a request that returns no vector to compare.
    const close = whole.length || least <= 0 || embeddingSetupProblem(settings) || !canEmbedQueryTexts(settings) ? null : closeExpressions(reading);
    if (!close) return { quotes: secretsOf(whole.length ? whole : exactQuotes(reading)), compared: null };
    const vectors = await vectorsOf([close.text, close.shared, ...close.candidates.map(({ text }) => text)], settings, signal);
    const closest = closestExpression(close.candidates, vectors, least);
    const { chosen, needed, ranked } = closest;
    const near = chosen ? quotesSaying(reading, chosen.words).map(quote => ({ ...quote, askedAs: close.text })) : [];
    return { quotes: secretsOf(near.length ? near : exactQuotes(reading)), compared: { text: close.text, least, needed, ranked, outcome: outcomeOf(closest, near) } };
}

/**
 * @param {object[]} prompt - The interceptor's chat array, once ghosting took its messages out
 * @param {object} settings - VectFox settings
 * @param {{collection: object|null}} inUse - The chat's collection in use, whose characters are no unknown names
 * @param {number} [contextSize] - The interceptor's input allowance, in tokens
 * @param {{loreText?: string, signal?: AbortSignal|null}} [options] - loreText: the entries LoreBase sends with this
 *   reply; signal: the user's Stop
 */
export async function injectExactQuotes(prompt, settings, inUse, contextSize, { loreText = '', signal = null } = {}) {
    const { line, ...story } = storyInPrompt(prompt, roomOf(contextSize, settings._sceneBudget?.fixed));
    if (!line) return;
    const uuid = getChatUUID();
    const collectionId = inUse.collection?.collectionId;
    const known = [slotText(EVENTBASE_PROMPT_TAG), ...OTHER_TAGS.map(slotText), loreText];
    const { quotes } = await findQuotes(readingOf(story, { before: line.place, ask: line.text, known, collectionId }), collectionId, settings, signal);
    if (!quotes.length || signal?.aborted || getChatUUID() !== uuid) return;
    placePromptBlock(EXACT_QUOTES_PROMPT_TAG, exactQuotesBlock(quotes, { tags: eventWrapperTagNames(settings) }), settings);
    log.lifecycle(`[Exact quotes] Quoted message(s) ${quotes.map(({ index }) => index).join(', ')} by ${quotes[0].askedAs ? 'meaning' : 'the very words'}: no memory in this prompt held them`);
}

/**
 * The quotes a reply to a message not sent yet would get, for the Query Tester; no block is set. Which messages the
 * prompt would hold is an estimate, and the blocks beside EventBase's are the last reply's.
 * @param {string} message
 * @param {object} settings - VectFox settings
 * @param {string} memoryText - What EventBase's search found for it
 * @returns {Promise<{text: string, compared: Comparison|null}>}
 */
export async function previewExactQuotes(message, settings, memoryText) {
    const contextSize = getContext()?.maxContext;
    const isGhosting = settings.summarizer_injection_enabled && settings.eventbase_ghost_enabled && !settings.eventbase_branch_isolation;
    const prompt = promptOfOpenChat();
    const kept = isGhosting ? prompt.slice(-Math.max(1, Number(settings.eventbase_ghost_keep_recent) || 0)) : prompt;
    const story = storyInPrompt(kept, roomOf(contextSize, planSceneBudget(settings, contextSize)?.fixed));
    const collectionId = collectionInUse(settings).collection?.collectionId;
    const known = [memoryText, ...OTHER_TAGS.map(slotText)];
    const reading = readingOf(story, { before: story.messages.length, ask: message, known, collectionId });
    const { quotes, compared } = await findQuotes(reading, collectionId, settings, null);
    return { text: exactQuotesBlock(quotes, { tags: eventWrapperTagNames(settings) }), compared };
}
