// Direct present-tense assertions only. A change of state may be genuine story progress.
const NAME = /^\p{Lu}[\p{L}\p{M}’'-]*(?: \p{Lu}[\p{L}\p{M}’'-]*){0,2}$/u;
const NON_NAME = /^(?:He|She|It|I|You|They|We|Il|Elle|Ils|Elles|Je|Tu|Nous|Vous|On|The|Le|La|If|Si|Maybe|Perhaps)(?: |$)/iu;
const STATES = [
    ['Alive or dead', /^(?:alive|vivante?|en vie)$/u, /^(?:dead|deceased|morte?|décédée?)$/u],
    ['Marital status', /^(?:single|unmarried|célibataire)$/u, /^(?:married|mariée?)$/u],
];

function name(text) {
    return NAME.test(text) && !NON_NAME.test(text) ? text.toLowerCase() : null;
}

function claim(sentence) {
    const reverse = /^(.+?) (?:is the capital of |est la capitale (?:de |d'))(.+)$/u.exec(sentence);
    if (reverse && name(reverse[1]) && name(reverse[2])) {
        return { key: 'capital/' + name(reverse[2]), kind: 'Capital city', value: name(reverse[1]) };
    }
    const capital = /^(?:The capital of |La capitale (?:de |d'))(.+?) (?:is|est) (.+)$/u.exec(sentence);
    if (capital) {
        const realm = name(capital[1]);
        const city = name(capital[2]);
        if (realm && city) return { key: 'capital/' + realm, kind: 'Capital city', value: city };
        return null;
    }
    const state = /^(.+?) (?:is|est) (.+)$/u.exec(sentence);
    if (!state) return null;
    const subject = name(state[1]);
    if (!subject) return null;
    const predicate = state[2].toLowerCase();
    for (const [kind, positive, negative] of STATES) {
        if (positive.test(predicate) || negative.test(predicate)) {
            return { key: kind + '/' + subject, kind, value: positive.test(predicate) };
        }
    }
    return null;
}

function facts(text, limit) {
    if (typeof text !== 'string') return new Map();
    const lines = text.slice(0, limit).split(/[.\n!]/u);
    if (text.length > limit) lines.pop(); // A partial sentence might lose a qualifier.
    const found = new Map();
    for (const line of lines) {
        if (line.length > 200) continue;
        const fact = claim(line.trim().normalize('NFC').replaceAll('’', "'").replace(/\s+/gu, ' '));
        if (!fact) continue;
        // Ambiguous sources cannot establish a single state.
        if (found.has(fact.key) && found.get(fact.key)?.value !== fact.value) found.set(fact.key, null);
        else found.set(fact.key, fact);
    }
    return found;
}

/** One advisory per retained event. The report never needs to hold a name or the actual claims. */
export function loreConflicts(summaries, world, repeated = []) {
    if (!Array.isArray(summaries) || !summaries.length) return [];
    const canon = facts(world, 200000);
    const matches = [];
    if (!canon.size) return matches;
    for (const [index, summary] of summaries.slice(0, 100).entries()) {
        let same = false;
        for (const fact of facts(summary, 2000).values()) {
            const prior = fact && canon.get(fact.key);
            if (prior && prior.value === fact.value) same = true;
            if (prior && prior.value !== fact.value) {
                matches.push({ rank: index + 1, kind: fact.kind });
                same = false;
                break;
            }
        }
        if (same) repeated.push({ rank: index + 1, kind: 'fact' });
    }
    return matches;
}
