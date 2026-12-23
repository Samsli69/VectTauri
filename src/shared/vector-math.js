/** The two sums a comparison of embeddings is made of, over vectors a provider sent, which may be unreadable. */

/**
 * @param {unknown} vector
 * @param {number} dimension - The length every vector compared must have
 * @returns {number} Its length in space; 0 for a vector that is none, of another length, or with an unreadable number
 */
export function vectorNorm(vector, dimension) {
    if (!Array.isArray(vector) || vector.length !== dimension || dimension > 16384) return 0;
    let sum = 0;
    for (const value of vector) {
        if (!Number.isFinite(value)) return 0;
        sum += value * value;
    }
    return Number.isFinite(sum) ? Math.sqrt(sum) : 0;
}

/** The cosine of two readable vectors of one length, given their norms. */
export function cosineOf(a, normA, b, normB) {
    let score = 0;
    for (let i = 0; i < a.length; i++) score += (a[i] / normA) * (b[i] / normB);
    return score;
}
