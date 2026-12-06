import {
    CJK_TOKENIZER_MODES,
    extractCJKTokens,
    porterStemmer,
} from './bm25-scorer.js';
import { STOP_WORDS_BY_LOCALE } from './stop-words.js';
import { DEFAULT_CJK_TOKENIZER_MODE, stopLocalesForMode } from './language-modes.js';
import { substituteParams } from '../../sillytavern/chat.js';
import { log } from '../../sillytavern/log.js';

/**
 * ============================================================================
 * VectTauri KEYWORD BOOST & RUNTIME SCORING
 * ============================================================================
 * Runtime keyword boosting for vector search results, plus the shared
 * extraction utilities exercised by the keyword-search test suites.
 * ============================================================================
 */

export const EXTRACTION_LEVELS = {
    off: {
        label: 'Off',
        description: 'No auto-extraction',
        enabled: false,
    },
    minimal: {
        label: 'Minimal',
        description: 'First 1500 chars, max 5 keywords',
        enabled: true,
        headerSize: 1500,
        minFrequency: 1,
        maxKeywords: 5,
    },
    balanced: {
        label: 'Balanced',
        description: 'First 5000 chars, max 12 keywords',
        enabled: true,
        headerSize: 5000,
        minFrequency: 1,
        maxKeywords: 12,
    },
    aggressive: {
        label: 'Aggressive',
        description: 'Full text scan, max 15 keywords',
        enabled: true,
        headerSize: null,
        minFrequency: 1,
        maxKeywords: 15,
    },
};

export const DEFAULT_EXTRACTION_LEVEL = 'balanced';
export const DEFAULT_BASE_WEIGHT = 1.5;

const FREQUENCY_WEIGHT_INCREMENT = 0.1;
const MAX_KEYWORD_WEIGHT = 3.0;
const SUMMARY_BALANCED_HEADER_SIZE = 5000;
const CJK_CHAR_RE = /[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF\u3040-\u309F\u30A0-\u30FF]/;
const CJK_STRIP_RE = /[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/g;

const JAPANESE_SINGLE_CHAR_ALLOWLIST = new Set([
    '剣', '刀', '弓', '槍', '盾', '魔', '王', '神', '龍', '竜', '炎', '氷', '闇', '光', '聖',
    '雷', '水', '風', '土', '毒', '幻', '魂', '気', '斧', '杖', '鞭', '鎧', '血', '傷', '罠',
    '城', '塔', '森', '牢', '街', '村', '扉', '橋', '鬼', '獣', '霊', '姫', '帝', '敵', '賊',
    '鍵', '薬', '宝', '本', '鏡',
    '寮', '塾', '席', '部', '組', '噂', '罰',
    '恋', '愛', '涙', '嘘', '絆',
    '駅', '家', '店', '海', '祭',
    '傘', '雨', '雪', '桜', '猫', '犬', '茶', '酒',
    '友', '親', '兄', '弟', '姉', '妹',
]);

const TRADITIONAL_CHINESE_SINGLE_CHAR_ALLOWLIST = new Set([
    '劍', '刀', '弓', '槍', '盾', '魔', '王', '神', '龍', '炎', '冰', '闇', '光', '聖',
    '雷', '水', '風', '土', '毒', '幻', '魂', '氣', '斧', '杖', '鞭', '鎧', '血', '傷', '陣',
    '城', '塔', '森', '牢', '街', '村', '門', '橋', '鬼', '獸', '靈', '姬', '帝', '敵', '賊',
    '鑰', '藥', '寶', '書', '鏡',
    '班', '組', '課', '部', '社', '室', '寮', '罰',
    '戀', '愛', '淚', '謊', '絆',
    '家', '店', '海', '祭', '站',
    '傘', '雨', '雪', '櫻', '貓', '狗', '茶', '酒',
    '友', '親', '兄', '弟', '姊', '妹',
]);

const SIMPLIFIED_CHINESE_SINGLE_CHAR_ALLOWLIST = new Set([
    '剑', '刀', '弓', '枪', '盾', '魔', '王', '神', '龙', '炎', '冰', '暗', '光', '圣',
    '雷', '水', '风', '土', '毒', '幻', '魂', '气', '斧', '杖', '鞭', '铠', '血', '伤', '阵',
    '城', '塔', '森', '牢', '街', '村', '门', '桥', '鬼', '兽', '灵', '姬', '帝', '敌', '贼',
    '钥', '药', '宝', '书', '镜',
    '班', '组', '课', '部', '社', '室', '宿', '罚',
    '恋', '爱', '泪', '谎', '绊',
    '家', '店', '海', '祭', '站',
    '伞', '雨', '雪', '樱', '猫', '狗', '茶', '酒',
    '友', '亲', '兄', '弟', '姐', '妹',
]);

function isCjkToken(token) {
    return typeof token === 'string' && CJK_CHAR_RE.test(token);
}

function shouldKeepCjkKeyword(token, frequency, cjkTokenizerMode) {
    if (!isCjkToken(token) || token.length >= 2) return true;
    const allowlists = {
        [CJK_TOKENIZER_MODES.tiny_segmenter]: JAPANESE_SINGLE_CHAR_ALLOWLIST,
        [CJK_TOKENIZER_MODES.jieba_tw]: TRADITIONAL_CHINESE_SINGLE_CHAR_ALLOWLIST,
        [CJK_TOKENIZER_MODES.jieba]: SIMPLIFIED_CHINESE_SINGLE_CHAR_ALLOWLIST,
    };
    const allowlist = allowlists[cjkTokenizerMode];
    if (!allowlist) return false;
    return frequency >= 2 || allowlist.has(token);
}

function getEffectiveHeaderSize(config, level, settings) {
    if (!config?.headerSize) return null;
    const isSummarized = ['openrouter', 'vllm'].includes(String(settings?.chat_provider || 'openrouter'));
    if (isSummarized && level === 'balanced') {
        return Math.min(config.headerSize, SUMMARY_BALANCED_HEADER_SIZE);
    }
    return config.headerSize;
}

function getCombinedStopwords(settings = null) {
    const mode = settings?.cjk_tokenizer_mode || DEFAULT_CJK_TOKENIZER_MODE;
    const combined = new Set();
    for (const locale of stopLocalesForMode(mode)) {
        for (const word of STOP_WORDS_BY_LOCALE[locale] || []) {
            combined.add(word);
        }
    }

    if (settings?.custom_stopwords && typeof settings.custom_stopwords === 'string') {
        const processed = substituteParams(settings.custom_stopwords).toLowerCase();
        for (const word of processed.split(',').map(w => w.trim()).filter(Boolean)) {
            combined.add(word);
        }
    }

    for (const set of [
        JAPANESE_SINGLE_CHAR_ALLOWLIST,
        TRADITIONAL_CHINESE_SINGLE_CHAR_ALLOWLIST,
        SIMPLIFIED_CHINESE_SINGLE_CHAR_ALLOWLIST,
    ]) {
        for (const ch of set) combined.delete(ch);
    }
    return combined;
}

function stripKeywordAndMarkupTags(text) {
    return text
        .replace(/\s*\[keywords?[:\s][^\]]*\]/gi, '')
        .trimEnd()
        .replace(/\[[^\]\u4E00-\u9FFF\u3040-\u30FF\u3400-\u4DBF\uF900-\uFAFF]{1,30}\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function sliceScanArea(text, effectiveHeaderSize, snapToWordBoundary = false) {
    let scanText = text;
    if (effectiveHeaderSize && text.length > effectiveHeaderSize) {
        scanText = text.substring(0, effectiveHeaderSize);
        if (snapToWordBoundary) {
            const lastSpace = scanText.lastIndexOf(' ');
            if (lastSpace > effectiveHeaderSize * 0.8) {
                scanText = scanText.substring(0, lastSpace);
            }
        }
    }
    return scanText.replace(/'s\b/g, '');
}

function detectProperNouns(text) {
    const properNouns = new Set();
    const capitalizedPattern = /\b[A-Z][a-z]{3,}\b/g;
    let match;
    while ((match = capitalizedPattern.exec(text)) !== null) {
        properNouns.add(match[0].toLowerCase());
    }
    return properNouns;
}

function extractBracketTerms(text) {
    const results = [];
    const bracketRe = /(?:\u3010([^\u3011\n]{2,20})\u3011|\[([^\]\n]{2,20})\])/g;
    let match;
    while ((match = bracketRe.exec(text)) !== null) {
        const inner = (match[1] ?? match[2]).trim();
        if (CJK_CHAR_RE.test(inner)) results.push(inner);
    }
    return [...new Set(results)];
}

function computeSentenceTfIdf(text, ctx, minWordLength) {
    const scanText = sliceScanArea(text, ctx.effectiveHeaderSize, true);
    const properNouns = detectProperNouns(scanText);
    const sentences = scanText
        .split(/[.!?。！？\n]+/)
        .map(s => s.trim())
        .filter(s => s.length > 2);
    if (sentences.length === 0) sentences.push(scanText);

    const tokenizeSentence = (sentence) => {
        const cjkTokens = extractCJKTokens(sentence).filter(t => !ctx.stopwords.has(t));
        const latinTokens = sentence
            .replace(CJK_STRIP_RE, ' ')
            .toLowerCase()
            .replace(/[^\w\s'-]/g, ' ')
            .split(/\s+/)
            .filter(t => t.length >= minWordLength && !ctx.stopwords.has(t))
            .map(t => (properNouns.has(t) || t.length <= 3 ? t : porterStemmer(t)));
        return [...latinTokens, ...cjkTokens];
    };

    const sentenceTokens = sentences.map(tokenizeSentence);
    const docFreq = new Map();
    const termFreq = new Map();
    for (const tokens of sentenceTokens) {
        for (const token of new Set(tokens)) {
            docFreq.set(token, (docFreq.get(token) || 0) + 1);
        }
        for (const token of tokens) {
            termFreq.set(token, (termFreq.get(token) || 0) + 1);
        }
    }

    return { scanText, numSentences: sentences.length, docFreq, termFreq };
}

/**
 * Extract keywords from plain text with configurable extraction level.
 *
 * @param {string} text
 * @param {object} [options]
 * @returns {Array<{text: string, weight: number, frequency: number}>}
 */
export function extractTextKeywords(text, options = {}) {
    if (!text || typeof text !== 'string') return [];

    const cleaned = stripKeywordAndMarkupTags(text)
        .replace(/\([^)]+\)/g, ' ')
        .replace(/\*[^*]+\*/g, ' ');

    const level = options.level || DEFAULT_EXTRACTION_LEVEL;
    const baseWeight = options.baseWeight || DEFAULT_BASE_WEIGHT;
    const config = EXTRACTION_LEVELS[level];
    const effectiveHeaderSize = getEffectiveHeaderSize(config, level, options.settings);
    if (!config || !config.enabled) return [];

    const stopwords = getCombinedStopwords(options.settings);
    const cjkTokenizerMode = options.settings?.cjk_tokenizer_mode || DEFAULT_CJK_TOKENIZER_MODE;
    const scanArea = sliceScanArea(cleaned, effectiveHeaderSize, false);
    const properNouns = detectProperNouns(scanArea);

    const topicWords = (scanArea.toLowerCase().match(/\b[a-z]{4,}\b/g) || [])
        .concat(extractCJKTokens(scanArea));
    const wordCounts = new Map();
    for (const word of topicWords) {
        if (stopwords.has(word)) continue;
        const stemmed = properNouns.has(word) ? word : porterStemmer(word);
        wordCounts.set(stemmed, (wordCounts.get(stemmed) || 0) + 1);
    }

    const weightedKeywords = [];
    for (const [word, count] of wordCounts) {
        if (count < config.minFrequency) continue;
        if (!shouldKeepCjkKeyword(word, count, cjkTokenizerMode)) continue;
        const frequencyBonus = (count - config.minFrequency) * FREQUENCY_WEIGHT_INCREMENT;
        weightedKeywords.push({
            text: word,
            weight: Math.min(MAX_KEYWORD_WEIGHT, baseWeight + frequencyBonus),
            frequency: count,
        });
    }

    for (const compound of scanArea.match(/\b\w+[/_]\w+\b/gi) || []) {
        const normalized = compound.toLowerCase().replace(/[/_]/g, '_');
        if (normalized.length >= 4) {
            weightedKeywords.push({
                text: normalized,
                weight: Math.min(MAX_KEYWORD_WEIGHT, baseWeight + 0.2),
                frequency: 1,
            });
        }
    }

    for (const term of extractBracketTerms(scanArea)) {
        if (!stopwords.has(term)) {
            weightedKeywords.push({ text: term, weight: MAX_KEYWORD_WEIGHT, frequency: 1 });
        }
    }

    const seen = new Set();
    const result = [];
    weightedKeywords.sort((a, b) => b.weight - a.weight);
    for (const kw of weightedKeywords) {
        if (!seen.has(kw.text)) {
            seen.add(kw.text);
            result.push(kw);
            if (result.length >= config.maxKeywords) break;
        }
    }
    return result;
}

/**
 * Simple string array version for backwards compatibility.
 * @param {string} text
 * @param {object} [options]
 * @returns {string[]}
 */
export function extractTextKeywordsSimple(text, options = {}) {
    return extractTextKeywords(text, options).map(kw => kw.text);
}

function resolveExtractionContext(text, options = {}) {
    if (!text || typeof text !== 'string' || text.trim().length === 0) return null;
    const level = options.level || DEFAULT_EXTRACTION_LEVEL;
    const config = EXTRACTION_LEVELS[level];
    const effectiveHeaderSize = getEffectiveHeaderSize(config, level, options.settings);
    if (!config || !config.enabled) return null;
    return {
        config,
        effectiveHeaderSize,
        baseWeight: options.baseWeight || DEFAULT_BASE_WEIGHT,
        maxKeywords: options.maxKeywords || config.maxKeywords || 8,
        stopwords: getCombinedStopwords(options.settings),
        cjkTokenizerMode: options.settings?.cjk_tokenizer_mode || DEFAULT_CJK_TOKENIZER_MODE,
    };
}

function addChatKeyword(keywords, seen, word, stopwords, baseWeight, maxKeywords) {
    if (stopwords.has(word) || seen.has(word)) return false;
    seen.add(word);
    keywords.push({ text: word, weight: baseWeight });
    return keywords.length >= maxKeywords;
}

/**
 * Extract keywords from chat messages using proper noun detection.
 * @param {string} text
 * @param {object} [options]
 * @returns {Array<{text: string, weight: number}>}
 */
export function extractChatKeywords(text, options = {}) {
    if (!text || typeof text !== 'string') return [];

    const baseWeight = options.baseWeight || DEFAULT_BASE_WEIGHT;
    const maxKeywords = options.maxKeywords || 8;
    const stopwords = getCombinedStopwords(options.settings);
    const keywords = [];
    const seen = new Set();

    const properNounRegex = /(?<![.!?]\s*)(?<=\s|^"|^'|^\*|"|'|\*)\b([A-Z][a-z]{2,})\b/g;
    let match;
    while ((match = properNounRegex.exec(text)) !== null) {
        if (addChatKeyword(keywords, seen, match[1].toLowerCase(), stopwords, baseWeight, maxKeywords)) break;
    }

    if (keywords.length < maxKeywords) {
        for (const word of extractCJKTokens(text)) {
            if (addChatKeyword(keywords, seen, word, stopwords, baseWeight, maxKeywords)) break;
        }
    }
    return keywords;
}

/**
 * Extract keywords using TF-IDF scoring.
 * @param {string} text
 * @param {object} [options]
 * @returns {Array<{text: string, weight: number, tfidf: number}>}
 */
export function extractBM25Keywords(text, options = {}) {
    const ctx = resolveExtractionContext(text, options);
    if (!ctx) return [];

    const cleaned = stripKeywordAndMarkupTags(text);
    const minFrequency = ctx.config.minFrequency || 1;
    const minWordLength = options.minWordLength || 3;

    const { scanText, numSentences, docFreq, termFreq } = computeSentenceTfIdf(cleaned, ctx, minWordLength);
    const tfidfScores = [];

    for (const [word, tf] of termFreq.entries()) {
        if (tf < minFrequency) continue;
        if (!shouldKeepCjkKeyword(word, tf, ctx.cjkTokenizerMode)) continue;
        const df = docFreq.get(word) || 1;
        const idf = Math.log((numSentences + 1) / (df + 1)) + 1;
        const tfidf = tf * idf;
        const isCapitalized = cleaned.includes(word.charAt(0).toUpperCase() + word.slice(1));
        tfidfScores.push({
            text: word,
            tf,
            idf,
            tfidf: tfidf * (isCapitalized ? 1.3 : 1.0),
            isCapitalized,
        });
    }

    const scoredTerms = new Set(tfidfScores.map(s => s.text));
    const currentMax = tfidfScores.reduce((max, s) => Math.max(max, s.tfidf), 0);
    const bracketBoost = currentMax * 1.5 + 10;
    for (const term of extractBracketTerms(scanText)) {
        if (!ctx.stopwords.has(term) && !scoredTerms.has(term)) {
            tfidfScores.push({ text: term, tf: 1, idf: bracketBoost, tfidf: bracketBoost, isCapitalized: false });
        }
    }

    tfidfScores.sort((a, b) => b.tfidf - a.tfidf);
    const topWords = tfidfScores.slice(0, ctx.maxKeywords);
    if (topWords.length === 0) return [];

    const maxTfidf = topWords[0].tfidf;
    return topWords.map(w => ({
        text: w.text,
        weight: ctx.baseWeight + (w.tfidf / maxTfidf) * 0.5,
        tfidf: w.tfidf,
    }));
}

const POSITION_WEIGHTS = {
    title: 2.5,
    header: 1.8,
    middle: 1.2,
    end: 0.9,
};

const ENTITY_BOOST = 1.3;

function getPositionWeight(index, textLength, enabled = true) {
    if (!enabled || index < 0 || textLength === 0) return 1.0;
    const position = index / textLength;
    if (index < 100 || position < 0.05) return POSITION_WEIGHTS.title;
    if (position < 0.2) return POSITION_WEIGHTS.header;
    if (position > 0.8) return POSITION_WEIGHTS.end;
    return POSITION_WEIGHTS.middle;
}

/**
 * Extract keywords using Named Entity Detection + TF-IDF + Position Weighting.
 * @param {string} text
 * @param {object} [options]
 * @returns {Array<{text: string, weight: number, type: string, isEntity: boolean, positionWeight: number, tfidf?: number}>}
 */
export function extractSmartKeywords(text, options = {}) {
    const ctx = resolveExtractionContext(text, options);
    if (!ctx) return [];

    const detectEntities = options.detectEntities !== false;
    const positionWeighting = options.positionWeighting !== false;
    const keywordCandidates = new Map();

    if (detectEntities) {
        const properNounRegex = /(?<=[a-z.,!?]\s+|\*|"|')([A-Z][a-z]{2,}(?:\s+[A-Z][a-z]+){0,2})\b/g;
        let match;
        while ((match = properNounRegex.exec(text)) !== null) {
            const entity = match[1].toLowerCase();
            if (!ctx.stopwords.has(entity) && entity.length >= 3) {
                const position = getPositionWeight(match.index, text.length, positionWeighting);
                const existing = keywordCandidates.get(entity);
                if (!existing || existing.score < ENTITY_BOOST * position) {
                    keywordCandidates.set(entity, {
                        score: ENTITY_BOOST * position,
                        type: 'entity',
                        position,
                        isEntity: true,
                    });
                }
            }
        }

        const acronymRegex = /\b([A-Z]{2,5})\b/g;
        while ((match = acronymRegex.exec(text)) !== null) {
            const acronym = match[1].toLowerCase();
            if (['the', 'and', 'for', 'are', 'but', 'not', 'you', 'all'].includes(acronym)) continue;
            const position = getPositionWeight(match.index, text.length, positionWeighting);
            const existing = keywordCandidates.get(acronym);
            if (!existing || existing.score < ENTITY_BOOST * position * 1.2) {
                keywordCandidates.set(acronym, {
                    score: ENTITY_BOOST * position * 1.2,
                    type: 'acronym',
                    position,
                    isEntity: true,
                });
            }
        }
    }

    const { numSentences, docFreq, termFreq } = computeSentenceTfIdf(text, ctx, 3);
    const textLower = text.toLowerCase();
    for (const [word, tf] of termFreq.entries()) {
        if (tf < (ctx.config.minFrequency || 1)) continue;
        const df = docFreq.get(word) || 1;
        const idf = Math.log((numSentences + 1) / (df + 1)) + 1;
        const tfidf = tf * idf;
        const posWeight = getPositionWeight(textLower.indexOf(word), text.length, positionWeighting);
        const existing = keywordCandidates.get(word);
        const finalScore = tfidf * posWeight * (existing?.isEntity ? ENTITY_BOOST : 1.0);
        if (!existing || existing.score < finalScore) {
            keywordCandidates.set(word, {
                score: finalScore,
                type: existing?.isEntity ? 'entity+tfidf' : 'tfidf',
                position: posWeight,
                tfidf,
                isEntity: existing?.isEntity || false,
            });
        }
    }

    const sortedKeywords = Array.from(keywordCandidates.entries())
        .sort((a, b) => b[1].score - a[1].score)
        .slice(0, ctx.maxKeywords);
    if (sortedKeywords.length === 0) return [];

    const maxScore = sortedKeywords[0][1].score;
    return sortedKeywords.map(([word, data]) => ({
        text: word,
        weight: ctx.baseWeight + (data.score / maxScore) * 0.5,
        type: data.type,
        isEntity: data.isEntity,
        positionWeight: data.position,
        tfidf: data.tfidf,
    }));
}

function normalizeKeyword(kw, defaultWeight = DEFAULT_BASE_WEIGHT) {
    if (typeof kw === 'string') {
        return { text: kw.toLowerCase(), weight: defaultWeight };
    }
    if (kw && typeof kw === 'object' && kw.text) {
        return {
            text: kw.text.toLowerCase(),
            weight: typeof kw.weight === 'number' ? kw.weight : defaultWeight,
        };
    }
    return null;
}

function queryHasKeyword(query, keyword) {
    if (!query || !keyword) return false;
    return query.includes(keyword);
}

const MAX_KEYWORD_CONTRIBUTION = 0.5;
const MATCH_SCALING_FACTORS = {
    1: 0.30,
    2: 0.60,
    3: 1.00,
};

/**
 * Apply keyword boost with diminishing returns and per-keyword cap.
 *
 * @param {Array} results - Search results [{text, score, keywords, ...}]
 * @param {string} query - Search query
 * @param {object} [options]
 * @returns {Array}
 */
export function applyKeywordBoost(results, query, options = {}) {
    if (!results || !Array.isArray(results) || !query) return results;

    const {
        diminishingReturns = true,
        perKeywordCap = true,
    } = options;
    const queryLower = query.toLowerCase();

    log.verbose(`[VectTauri Keyword Boost] Starting keyword boost for query: "${query}" (diminishing=${diminishingReturns}, cap=${perKeywordCap})`);

    const boosted = results.map(result => {
        const rawKeywords = result.keywords || result.metadata?.keywords || [];
        const matchedKeywords = [];
        let boostSum = 0;

        for (const kw of rawKeywords) {
            const normalized = normalizeKeyword(kw);
            if (!normalized) continue;
            if (queryHasKeyword(queryLower, normalized.text)) {
                matchedKeywords.push(normalized);
                const rawContribution = normalized.weight - 1.0;
                const contribution = perKeywordCap
                    ? Math.min(rawContribution, MAX_KEYWORD_CONTRIBUTION)
                    : rawContribution;
                boostSum += contribution;
            }
        }

        const rawBoost = 1.0 + boostSum;
        let finalBoost;
        if (diminishingReturns && matchedKeywords.length > 0) {
            const matchCount = Math.min(matchedKeywords.length, 3);
            finalBoost = 1.0 + (boostSum * MATCH_SCALING_FACTORS[matchCount]);
        } else {
            finalBoost = rawBoost;
        }

        return {
            ...result,
            score: Math.min(1.0, result.score * finalBoost),
            originalScore: result.score,
            keywordBoost: finalBoost,
            rawBoost,
            matchedKeywords: matchedKeywords.map(k => k.text),
            matchedKeywordsWithWeights: matchedKeywords,
            keywordBoosted: matchedKeywords.length > 0,
            diminishingReturns,
        };
    });

    boosted.sort((a, b) => b.score - a.score);
    const boostedCount = boosted.filter(r => r.keywordBoosted).length;
    log.verbose(`[VectTauri Keyword Boost] Applied keyword boosts to ${boostedCount}/${boosted.length} results (diminishing=${diminishingReturns})`);
    return boosted;
}

/**
 * Apply keyword boosts and trim to requested topK.
 *
 * @param {Array} results
 * @param {string} query
 * @param {number} topK
 * @param {object} [options]
 * @returns {Array}
 */
export function applyKeywordBoosts(results, query, topK, options = {}) {
    const boosted = applyKeywordBoost(results, query, options);
    return boosted.slice(0, topK);
}
