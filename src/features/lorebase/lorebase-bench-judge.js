/**
 * ============================================================================
 * LOREBASE BENCH — JUDGE CALL
 * ============================================================================
 * One judge call per scene, on LoreBase's own model (the High Accuracy connection), in its turn on that connection.
 * ============================================================================
 */
import { judgeMessages, readJudgeAnswer } from './lorebase-bench-judge-core.js';
import { askTextOnLoreBase } from './lorebase-connection.js';
import { KEYS_CALL_TIMEOUT_MS } from './lorebase-keys-core.js';

const JUDGE_MAX_TOKENS = 2000;
/** The judge reads up to 30 whole entries and writes a verdict on each: as long as a keys call, not a pick's 30 s. */
const JUDGE_TIMEOUT_MS = KEYS_CALL_TIMEOUT_MS;

/**
 * Ask the judge which candidates a scene's next reply needed.
 * @param {{connection: object, sceneText: string, candidates: Array<{title: string, text: string}>, signal?: AbortSignal|null}} call
 *   connection: from resolveLoreBaseLlmConfig, `ok`
 * @returns {Promise<{verdicts: Map<number, {needed: boolean, why: string}>, isReadable: boolean}>} Throws when the call fails
 */
export async function judgeScene({ connection, sceneText, candidates, signal = null }) {
    const ask = askTextOnLoreBase(connection, { timeoutMs: JUDGE_TIMEOUT_MS, contextLabel: 'LoreBase bench', signal });
    const answer = await ask(judgeMessages(sceneText, candidates), { maxTokens: JUDGE_MAX_TOKENS, reasoningEffort: 'low' });
    return readJudgeAnswer(answer, candidates.length);
}
