/**
 * The Database Browser's search helpers: its results when the query is searched in pieces (features/embedding
 * searchPieces) — per collection, each hash once at its best score, closest first, cut to topK, as one search returns
 * them; a collection shows an error only when every piece failed there, a piece that failed beside others is in the
 * console already — and the keyword filter box's exact keywords. Pure: no SillyTavern, no network.
 */

const scoreOf = meta => (typeof meta?.score === 'number' ? meta.score : -Infinity);

/**
 * @param {Array<Record<string, {hashes: number[], metadata: object[], error?: string}>>} pieceResults - One
 *     queryMultipleCollections answer per piece
 * @param {number} topK
 * @returns {Record<string, {hashes: number[], metadata: object[], error?: string}>}
 */
export function mergeSearchPieceResults(pieceResults, topK) {
    if (pieceResults.length === 1) return pieceResults[0];
    const merged = {};
    for (const collectionId of new Set(pieceResults.flatMap(results => Object.keys(results)))) {
        const answers = pieceResults.map(results => results[collectionId]).filter(Boolean);
        const searched = answers.filter(answer => !answer.error);
        if (!searched.length) {
            merged[collectionId] = answers[0];
            continue;
        }
        const bestByHash = new Map();
        for (const { hashes = [], metadata = [] } of searched) {
            hashes.forEach((hash, index) => {
                const meta = metadata[index] || {};
                if (!bestByHash.has(hash) || scoreOf(meta) > scoreOf(bestByHash.get(hash))) bestByHash.set(hash, meta);
            });
        }
        const kept = [...bestByHash].sort(([, first], [, second]) => scoreOf(second) - scoreOf(first)).slice(0, topK);
        merged[collectionId] = { hashes: kept.map(([hash]) => hash), metadata: kept.map(([, meta]) => meta) };
    }
    return merged;
}

/**
 * Parses the keyword filter box into the exact keywords it names, lower case. Keywords are separated by commas; one
 * holding a comma (or a quote) is written in double quotes, with "" for a literal quote. Unquoted fields are trimmed;
 * a quote that is never closed takes the rest of the box as one keyword, and an empty field is dropped.
 * @param {string} text
 * @returns {string[]}
 */
export function parseKeywordFilter(text) {
    const source = typeof text === 'string' ? text : '';
    const keywords = [];
    let field = '';
    let quoted = false;
    let inQuotes = false;
    const finish = () => {
        const keyword = (quoted ? field : field.trim()).toLowerCase();
        if (keyword) keywords.push(keyword);
        field = '';
        quoted = false;
    };
    for (let i = 0; i < source.length; i++) {
        const char = source[i];
        if (inQuotes) {
            if (char !== '"') {
                field += char;
            } else if (source[i + 1] === '"') {
                field += '"';
                i++;
            } else {
                inQuotes = false;
            }
        } else if (char === '"' && field.trim() === '') {
            field = '';
            quoted = true;
            inQuotes = true;
        } else if (char === ',') {
            finish();
        } else if (!(quoted && /\s/.test(char))) {
            // Whitespace after a closing quote is formatting, not part of the keyword.
            field += char;
        }
    }
    finish();
    return keywords;
}

/**
 * Writes keywords back into the filter box so parseKeywordFilter reads them back as the same exact keywords.
 * Only a keyword a comma would split, or one with a quote or surrounding spaces, is quoted.
 * @param {string[]} keywords
 * @returns {string}
 */
export function formatKeywordFilter(keywords) {
    return keywords
        .map(keyword => (/[",]/.test(keyword) || keyword.trim() !== keyword
            ? `"${keyword.replace(/"/g, '""')}"`
            : keyword))
        .join(', ');
}
