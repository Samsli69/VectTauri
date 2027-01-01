// Source of truth for query-time keyword extraction (runs client-side; the
// similharity server only receives the pre-computed sparse vector). Cuts its
// tokens exactly as the index does: CJK spans through extractCJKTokens (the
// collection's tokenizer mode, run-merged proper names, single-character
// words) and Latin text through the same NON_WORD_RE split and 2-character
// minimum as tokenize(), so every query token exists in the indexed tokens.

import { isStopWord } from './stop-words.js';
import { CJK_SPAN_RE, CJK_CHAR_RE, NON_WORD_RE } from './script-segmentation.js';
import { stopLocalesForMode } from './language-modes.js';
import { extractCJKTokens, getCjkTokenizerMode } from './bm25-scorer.js';
import { log } from '../../sillytavern/log.js';

export const RETRIEVAL_KEYWORD_LEVELS = {
    minimal: { label: 'Minimal — 30 keywords', maxKeywords: 30 },
    balance: { label: 'Balance — 50 keywords', maxKeywords: 50 },
    maximum: { label: 'Maximum — 70 keywords', maxKeywords: 70 },
};

/**
 * Extract search keywords from a mixed Latin/CJK query string, cut as the index cuts its text (BM25 query tokens
 * live in the same token space as the indexed document tokens: same CJK mode and segmenter, same Latin split and
 * minimum length, same stop words).
 *
 * CJK tokens take priority. If CJK fills the primary budget (maxKeywords),
 * +10 overflow slots are given to Latin tokens. Frequency-ranked within
 * separate anchor (first 240 chars) and context (full text) budgets.
 *
 * @param {string} searchText
 * @param {number} [maxKeywords=50]
 * @param {string|null} [mode=null] - The CJK tokenizer mode to cut with; the module's current mode when absent
 * @returns {string[]}
 */
export function extractQueryKeywords(searchText, maxKeywords = 50, mode = null) {
    const activeMode = mode ?? getCjkTokenizerMode();
    const locales = stopLocalesForMode(activeMode);
    const text = String(searchText ?? '').toLowerCase();

    function tallyTokens(sourceText) {
        const cjkFreq = new Map();
        const latinFreq = new Map();

        const spans = sourceText.match(CJK_SPAN_RE) || [];
        for (const span of spans) {
            // The index's own cut: jieba / jieba_tw / tiny_segmenter / Intl run-merging (proper names kept whole),
            // solo CJK words kept, overlapping-bigram fallback when no segmenter exists.
            for (const token of extractCJKTokens(span, activeMode)) {
                if (!isStopWord(token, locales)) {
                    cjkFreq.set(token, (cjkFreq.get(token) || 0) + 1);
                }
            }
        }

        // Cut Latin exactly as tokenize() does: strip the segmented spans, lowercase, split on every non-word
        // character (apostrophes and hyphens included), keep pieces of 2+ characters (2-letter acronyms such as "MJ",
        // numbers, underscore words), then drop this mode's stop words.
        const latinText = sourceText.replace(CJK_SPAN_RE, ' ').toLowerCase();
        for (const token of latinText.replace(NON_WORD_RE, ' ').trim().split(/\s+/)) {
            if (token.length >= 2 && !isStopWord(token, locales)) {
                latinFreq.set(token, (latinFreq.get(token) || 0) + 1);
            }
        }

        return { cjkFreq, latinFreq };
    }

    function sortFreqMap(freqMap) {
        return [...freqMap.entries()].sort((a, b) => b[1] - a[1]);
    }

    const anchorCharBudget = Math.min(text.length, 240);
    const anchorText = text.slice(0, anchorCharBudget);
    const anchorCJKBudget = Math.min(15, maxKeywords);
    const contextCJKBudget = Math.max(0, maxKeywords - anchorCJKBudget);

    const { cjkFreq: anchorCJKFreq, latinFreq: anchorLatinFreq } = tallyTokens(anchorText);
    const { cjkFreq: fullCJKFreq, latinFreq: fullLatinFreq } = tallyTokens(text);

    const sortedAnchorCJK = sortFreqMap(anchorCJKFreq);
    const sortedFullCJK = sortFreqMap(fullCJKFreq);

    const anchorCJKTokens = sortedAnchorCJK.slice(0, anchorCJKBudget).map(([t]) => t);
    const seenCJK = new Set(anchorCJKTokens);
    const contextCJKTokens = [];
    for (const [token] of sortedFullCJK) {
        if (!seenCJK.has(token)) {
            contextCJKTokens.push(token);
            seenCJK.add(token);
            if (contextCJKTokens.length >= contextCJKBudget) break;
        }
    }
    const cjkTokens = [...anchorCJKTokens, ...contextCJKTokens];

    const mergedLatinFreq = new Map(fullLatinFreq);
    for (const [token, count] of anchorLatinFreq) {
        mergedLatinFreq.set(token, (mergedLatinFreq.get(token) || 0) + count);
    }
    const sortedLatin = sortFreqMap(mergedLatinFreq);

    const fullCJK = cjkTokens.length >= maxKeywords;
    const latinBudget = fullCJK ? 10 : (maxKeywords - cjkTokens.length);
    const latinTokens = sortedLatin.slice(0, latinBudget).map(([t]) => t);

    const result = [...cjkTokens, ...latinTokens];

    log.trace(`[VectFox] extractQueryKeywords anchor CJK -> ${sortedAnchorCJK.length} unique (top ${anchorCJKTokens.length}): ${anchorCJKTokens.join(', ') || '(none)'}`);
    log.trace(`[VectFox] extractQueryKeywords context CJK -> ${sortedFullCJK.length} unique (top ${contextCJKTokens.length}): ${contextCJKTokens.join(', ') || '(none)'}`);
    log.trace(`[VectFox] extractQueryKeywords Latin -> ${sortedLatin.length} unique (top ${latinTokens.length}): ${latinTokens.join(', ') || '(none)'}`);
    log.trace(`[VectFox] extractQueryKeywords final -> ${result.length} tokens (fullCJK=${fullCJK}): ${result.join(', ')}`);

    return result;
}

/**
 * Returns true if the token contains CJK/Kana/Hangul characters.
 * @param {string} token
 * @returns {boolean}
 */
export function isCJKToken(token) {
    return CJK_CHAR_RE.test(token);
}
