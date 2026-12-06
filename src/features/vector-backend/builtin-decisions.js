/**
 * WebView port of Similharity-Plugin-Dev/lorebase-decisions.js: asks Jev
 * (Typesafe's System One /systemone endpoint) yes-or-no questions for LoreBase's
 * Fast and Cheap [Jev] mode on an OpenRouter or Custom connection profile.
 */

import { readErrorBody } from '../../shared/server-error-text.js';
import { KEY_SLOTS, resolveBuiltinKey } from './builtin-credentials.js';
import { assertSendableHeaders, serverFailureText } from './builtin-safety.js';

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1';
const DECISIONS_ROUTE = '/systemone';
const TIMEOUT_MS = 30_000;
const LONGEST_STATE = 400_000;
const MOST_QUESTIONS = 5_000;
const LONGEST_INSTRUCTIONS = 4_000;
const LONGEST_MODEL = 200;

const SOURCES = Object.freeze({
    openrouter: { name: 'OpenRouter', slot: KEY_SLOTS.openrouter, baseUrl: () => OPENROUTER_API_URL },
    custom: { name: 'Custom', slot: KEY_SLOTS.custom, baseUrl: apiUrl => apiUrl },
});

/**
 * Resolves Jev's /systemone endpoint for an OpenRouter or Custom profile.
 *
 * @param {string} source
 * @param {string} [apiUrl]
 * @returns {string}
 */
export function decisionsEndpoint(source, apiUrl) {
    const kind = SOURCES[source];
    if (!kind) throw new RangeError(`Jev runs on an OpenRouter or Custom profile, not "${source}".`);
    const base = String(kind.baseUrl(String(apiUrl ?? '').trim()) ?? '').replace(/\/+$/, '');
    if (!base) throw new RangeError(`${kind.name} profile for Jev names no URL.`);
    const endpoint = base.endsWith(DECISIONS_ROUTE) ? base : `${base}${DECISIONS_ROUTE}`;
    let parsed;
    try {
        parsed = new URL(endpoint);
    } catch (error) {
        throw new RangeError(`"${base}" is not a URL.`, { cause: error });
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new RangeError(`"${base}" is not an http or https URL.`);
    }
    return endpoint;
}

/**
 * Validates and normalizes the yes-or-no questions object.
 *
 * @param {Record<string, {type?: string, instructions?: string}>} questions
 * @returns {Record<string, {type: 'noul', instructions: string}>}
 */
export function checkedQuestions(questions) {
    const entries = questions && typeof questions === 'object' && !Array.isArray(questions)
        ? Object.entries(questions)
        : [];
    if (!entries.length || entries.length > MOST_QUESTIONS) {
        throw new RangeError(`questions must hold 1 to ${MOST_QUESTIONS} questions.`);
    }
    for (const [name, question] of entries) {
        if (question?.type !== 'noul'
            || typeof question.instructions !== 'string'
            || !question.instructions.trim()
            || question.instructions.length > LONGEST_INSTRUCTIONS) {
            throw new RangeError(
                `Question "${name}" must be a yes-or-no question (type noul) with instructions of up to ${LONGEST_INSTRUCTIONS} characters.`,
            );
        }
    }
    return Object.fromEntries(entries.map(([name, { instructions }]) => [name, { type: 'noul', instructions }]));
}

/**
 * Sends one LoreBase Jev decisions request from the WebView.
 *
 * @param {{source?: string, apiUrl?: string, model?: string, secret_id?: string, state?: string, questions?: object}} request
 * @param {{signal?: AbortSignal|null}} [options] - signal: the shim request's, which cancels Jev's request beside its own time limit
 * @returns {Promise<{yes: Record<string, number>, inputTokens: number|null, usd: number|null}>}
 */
export async function askDecisionsInWebView({ source, apiUrl, model, secret_id: secretId, state, questions }, { signal = null } = {}) {
    const endpoint = decisionsEndpoint(source, apiUrl);
    const kind = SOURCES[source];
    if (typeof model !== 'string' || !model.trim() || model.length > LONGEST_MODEL) {
        throw new RangeError('The profile for Jev names no model.');
    }
    if (typeof state !== 'string' || !state.trim() || state.length > LONGEST_STATE) {
        throw new RangeError(`state must be text of 1 to ${LONGEST_STATE} characters.`);
    }
    const checked = checkedQuestions(questions);

    // TauriTavern refuses to expose a profile's key to the WebView, so Jev's own key box
    // (WorldInfo page) comes first, then the provider's local copy, then the host lookup.
    const key = (await resolveBuiltinKey(KEY_SLOTS.jev, { preferLocal: true }))
        || (await resolveBuiltinKey(kind.slot, { secretId, preferLocal: true }));
    if (!key && source === 'openrouter') {
        throw Object.assign(
            new Error('Jev on OpenRouter in TauriTavern needs your OpenRouter key in VectTauri: paste it in the Jev API key box (WorldInfo page).'),
            { status: 501 },
        );
    }

    const headers = {
        'Content-Type': 'application/json',
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
    };
    assertSendableHeaders(headers, `Jev on ${kind.name}`);

    const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: model.trim(), state, questions: checked }),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
    });
    if (!response.ok) {
        const failure = serverFailureText({
            status: response.status,
            statusText: response.statusText,
            reply: await readErrorBody(response),
        });
        throw Object.assign(new Error(`Jev on ${kind.name}: ${failure}`), { status: 502 });
    }

    const payload = await response.json();
    const yes = {};
    for (const name of Object.keys(checked)) {
        const chance = payload?.answers?.[name]?.noul;
        if (typeof chance !== 'number' || !Number.isFinite(chance)) {
            throw Object.assign(
                new Error(`Jev on ${kind.name}: its reply held no chance of yes for question "${name}".`),
                { status: 502 },
            );
        }
        yes[name] = chance;
    }
    const usage = payload?.usage ?? {};
    return {
        yes,
        inputTokens: Number.isFinite(usage.input_tokens) ? usage.input_tokens : null,
        usd: Number.isFinite(usage.cost) ? usage.cost : null,
    };
}
