/**
 * Diagnostics' dialog markup on GUI-DNA (diagnostics-dialog.js wires it): a top bar of four pages. Checks runs the
 * diagnostics and lists the results by category; Backend health shows the backend's live numbers; Query Tester shows
 * what each retrieval would inject for a test message.
 *
 * Hooks: data-diag-action on buttons, data-diag-part on what the wiring paints.
 */

import {
    button,
    codeChip,
    emptyState,
    field,
    fieldLabel,
    grid,
    hint,
    iconButton,
    input,
    notice,
    pager,
    resultList,
    select,
    selectOption,
    stack,
    statusPill,
    textarea,
} from '../../shared/gui-dna/gui-dna-core.js';
import { cardHeader, navBrand, navItem, pageHeader, switchRow } from '../../shared/gui-dna/panel-page-genes.js';
import { CHECK_CATEGORIES, CHECK_FILTERS, checksShown, statusCounts, storyArcNote } from './diagnostics-dialog-core.js';
import { reviewMarkup } from './rp-review.js';
import { editorMarkup } from './rp-editor.js';
import { contextProfileOptions } from '../../shared/scene-budget-core.js';
import { contextPlan } from '../../shared/context-report.js';
import { HEALTH_LEVELS } from './backend-health.js';
import { escapeHtml } from '../../shared/html-escape.js';

export const DIAGNOSTICS_ROOT_ID = 'vectfox_diagnostics';

/** The dialog's pages, in the top bar's order. */
export const DIAGNOSTICS_PAGES = Object.freeze([
    { name: 'checks', icon: 'fa-stethoscope', title: 'Checks', subtitle: 'Checks every part of the setup and lists what passes, warns or fails.' },
    { name: 'health', icon: 'fa-heart-pulse', title: 'Backend health', subtitle: 'Vector backend health, embedding calls and cache, and model usage in this session.' },
    { name: 'context', icon: 'fa-chart-pie', title: 'Context', subtitle: 'Last reply in this chat and a simulator for your next context window.' },
    { name: 'query', icon: 'fa-magnifying-glass', title: 'Query Tester', subtitle: 'What EventBase would inject for a message. Nothing is sent.' },
]);

export const DIAGNOSTICS_IDS = Object.freeze({
    production: 'vectfox_diag_production',
    filter: 'vectfox_diag_filter',
    queryMessage: 'vectfox_diag_query_message',
});

export const diagnosticsTabId = name => `vectfox_diag_tab_${name}`;
export const diagnosticsPageId = name => `vectfox_diag_page_${name}`;

const HIDDEN = ' style="display:none;"';
const action = name => ({ 'diag-action': name });
const part = name => `data-diag-part="${name}"`;
const STATUS_OF_CHECK = { pass: 'success', warning: 'warning', fail: 'danger' };
const warningsText = count => `${count} ${count === 1 ? 'warning' : 'warnings'}`;

function card({ icon, title, description, actions = '', body, isCollapsible = false }) {
    return `<section class="vfx-card">${cardHeader({ icon, title, description, actions, isCollapsible })}<div class="vfx-card-body">${body}</div></section>`;
}

function diagnosticsPage(name, content, status = '') {
    const page = DIAGNOSTICS_PAGES.find(each => each.name === name);
    return `<div id="${diagnosticsPageId(name)}" class="vfx-page" data-diag-page="${name}"${HIDDEN}>`
        + pageHeader({ icon: page.icon, eyebrow: `Diagnostics / ${page.title}`, title: page.title, subtitle: page.subtitle, status })
        + content
        + '</div>';
}

// ── Checks ──────────────────────────────────────────────────────────────────────────────────────────

function checksPage() {
    const run = card({
        icon: 'fa-play',
        title: 'Run checks',
        description: 'Infrastructure, Configuration and Visualizer run every time.',
        body: stack([
            switchRow({ id: DIAGNOSTICS_IDS.production, title: 'Production tests', description: 'Live embedding, storage and retrieval in throwaway test collections.' }),
            `<div class="vfx-control-row">${button({ text: 'Run checks', icon: 'fa-play', kind: 'primary', data: action('run') })}`
                + `${button({ text: 'Copy report', icon: 'fa-copy', isDisabled: true, data: action('copy') })}</div>`,
            `<p class="vfx-hint" ${part('run-state')}></p>`,
        ]),
    });
    return diagnosticsPage('checks', run + `<div ${part('results')}></div>`, `<span ${part('versions')}></span>`);
}

/** The versions a run found, as the Checks page's pills. */
export function versionPillsMarkup(version) {
    const hasTransport = Boolean(version?.plugin && version.plugin !== 'Built-in transport unavailable');
    return statusPill({ name: `VectFox ${version?.extension || 'unknown'}` })
        + statusPill({ name: hasTransport ? `Similharity ${version.plugin}` : 'Similharity unavailable', status: hasTransport ? 'neutral' : 'warning' });
}

function checkLine(check) {
    const line = { name: `${check.name}: ${check.message}` };
    if (STATUS_OF_CHECK[check.status]) line.status = STATUS_OF_CHECK[check.status];
    else line.icon = 'fa-circle-minus';
    return line;
}

/**
 * A run's results: the counts and the filter, then each category's checks the filter shows.
 *
 * @param {{categories: Record<string, object[]>, checks: object[], overall: string}} results
 * @param {string} filter - all, pass, warning or fail
 * @returns {string}
 */
export function checkResultsMarkup(results, filter) {
    const counts = statusCounts(results.checks);
    const verdict = { healthy: ['All checks passed', 'success'], warnings: ['Finished with warnings', 'warning'], issues: ['Issues found', 'danger'] }[results.overall];
    const filterSelect = select({
        id: DIAGNOSTICS_IDS.filter,
        title: 'Show',
        options: CHECK_FILTERS.map(each => selectOption({ value: each.id, text: each.text, isSelected: each.id === filter })),
    });
    const summary = `<section class="vfx-card">${cardHeader({ icon: 'fa-list-check', title: 'Results', description: verdict[0], actions: filterSelect, isCollapsible: false })}`
        + `<div class="vfx-card-body"><div class="vfx-control-row">${statusPill({ name: `${counts.pass} passed`, status: 'success' })}`
        + `${statusPill({ name: warningsText(counts.warning), status: counts.warning ? 'warning' : 'neutral' })}`
        + `${statusPill({ name: `${counts.fail} failed`, status: counts.fail ? 'danger' : 'neutral' })}</div></div></section>`;
    const categories = CHECK_CATEGORIES.map(({ id, title, icon }) => {
        const checks = results.categories[id];
        if (!checks) return '';
        const shown = checksShown(checks, filter);
        if (!shown.length) return '';
        const categoryCounts = statusCounts(checks);
        return card({
            icon,
            title,
            description: `${categoryCounts.pass} passed, ${warningsText(categoryCounts.warning)}, ${categoryCounts.fail} failed`,
            isCollapsible: true,
            body: resultList({ lines: shown.map(checkLine) }),
        });
    }).join('');
    return summary + (categories || emptyState({ icon: 'fa-filter', text: 'No check matches this filter.' }));
}

// ── Backend health ──────────────────────────────────────────────────────────────────────────────────

function healthPage() {
    const status = `<span ${part('health-level')}></span><span ${part('uptime')}></span>`;
    const coverage = card({
        icon: 'fa-book-open',
        title: 'EventBase coverage',
        description: 'Checks which messages were read, and which gave no memory. No model calls.',
        actions: button({ text: 'Check coverage', icon: 'fa-magnifying-glass', data: action('check-coverage') }),
        body: `<div ${part('coverage')}></div><p class="vfx-hint" ${part('coverage-state')} role="status"></p>`,
    });
    return diagnosticsPage('health', coverage + `<div ${part('health')}></div><div ${part('embedding-usage')}></div><div ${part('usage')}></div>`, status);
}

const SILENT_PAGE_SIZE = 10;

/**
 * The messages read that gave no memory, a page at a time.
 * @param {Array<{start: number, end: number, wordCount: number, opening: string}>|null|undefined} silent - null when the
 *   events could not be listed
 * @param {number} page - From 0
 */
function silentMarkup(silent, page) {
    if (silent === undefined) return '';
    if (silent === null) return notice({ status: 'warning', text: 'Could not list the stored events, so the messages with no memory are unknown.' });
    if (!silent.length) return hint({ text: 'Every message read gave a memory.' });
    const messageCount = silent.reduce((sum, { start, end }) => sum + end - start + 1, 0);
    const pageCount = Math.ceil(silent.length / SILENT_PAGE_SIZE);
    const shownPage = Math.max(0, Math.min(page, pageCount - 1));
    return stack([
        resultList({
            heading: { text: 'Read, no memory kept', name: `${plural(messageCount, 'message', 'messages')} in ${plural(silent.length, 'place', 'places')}` },
            lines: silent.slice(SILENT_PAGE_SIZE * shownPage, SILENT_PAGE_SIZE * (shownPage + 1)).map(({ start, end, wordCount, opening }) => ({
                text: `${start === end ? `Message ${start + 1}` : `Messages ${start + 1}–${end + 1}`} · ${plural(wordCount, 'word', 'words')}`,
                name: opening || 'No text',
            })),
        }),
        pageCount > 1 ? pager({ page: shownPage, pageCount, previousData: action('silent-prev'), nextData: action('silent-next') }) : '',
        hint({ text: 'Often small talk. To retry: Vectorize Content, with Read windows already read again.' }),
    ]);
}

export function coverageMarkup({ read, total, windows, name, unmatched, incomplete, silent }, silentPage = 0) {
    const ranges = windows.map(({ start, end }) => `${start + 1}–${end + 1}`);
    const percentage = total ? ` (${Math.round(100 * read / total)}%)` : '';
    return stack([
        resultList({ heading: { name }, lines: [
            { text: 'Story messages read', name: `${read} / ${total}${percentage}` },
            { text: 'Unread including recent turns', name: total - read },
            { text: 'Failed windows ready to retry', name: windows.length },
            ...(ranges.length ? [{ text: 'Story message ranges', name: ranges.join(', ') }] : []),
        ] }),
        incomplete ? notice({ status: 'warning', text: 'Backend listing unavailable. Counts rely on the local record.' }) : '',
        unmatched ? notice({ status: 'warning', text: `${unmatched} failed window(s) already covered, changed, ambiguous or missing original order. Check the range in Vectorize Content.` }) : '',
        windows.length ? button({ text: 'Retry failed windows', icon: 'fa-rotate', data: action('retry-failed') }) : '',
        read ? silentMarkup(silent, silentPage) : '',
    ]);
}

const FEATURE_NAMES = { eventbase: 'EventBase', lorebase: 'LoreBase', storyarc: 'StoryArc', storystate: 'Story State', agent: 'Agent Mode' };

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const durationText = value => (value == null ? '—' : `${Number(value)} ms`);

/**
 * The Embedding calls & cache card: provider requests counted for Diagnostics (calls, texts, failures, average and
 * last duration, reported prompt/total tokens and how many calls reported them, by source) and the exact embedding
 * cache's bounds and session counters. Snapshot from embedding-usage.js's embeddingDiagnosticsSnapshot; no text, URL,
 * model, key or cost is shown.
 * @param {{provider?: object, cache?: object}} [snapshot]
 * @returns {string}
 */
export function embeddingUsageMarkup(snapshot = {}) {
    const provider = snapshot.provider ?? {};
    const cache = snapshot.cache ?? {};
    const calls = Number(provider.calls) || 0;
    const texts = Number(provider.texts) || 0;
    const failures = Number(provider.failures) || 0;
    const promptTokens = Number(provider.promptTokens) || 0;
    const totalTokens = Number(provider.totalTokens) || 0;
    const tokenReports = Number(provider.tokenReports) || 0;
    const tokensUnknown = Number(provider.tokensUnknown) || 0;
    const requested = Number(cache.requested) || 0;
    const evictions = Number(cache.evictions) || 0;
    const size = Number(cache.size) || 0;
    const hasCounters = calls > 0 || requested > 0 || evictions > 0;
    const hasActivity = hasCounters || size > 0;
    const sourceLines = (Array.isArray(provider.sources) ? provider.sources : [])
        .filter(row => row && Number(row.calls) > 0)
        .map(row => {
            const rowCalls = Number(row.calls) || 0;
            const rowTexts = Number(row.texts) || 0;
            const rowFailures = Number(row.failures) || 0;
            return {
                text: String(row.source ?? 'unknown'),
                name: `${plural(rowCalls, 'call', 'calls')} · ${plural(rowTexts, 'text', 'texts')}`
                    + (rowFailures > 0 ? ` · ${rowFailures} failed` : ''),
            };
        });
    const note = hint({ text: 'Host-side embeddings excluded; tokens only from provider usage; no tariff or USD.' });
    const body = hasActivity
        ? stack([grid([
            field([resultList({ heading: { text: 'Provider requests' }, lines: [
                { text: 'Requests', name: String(calls) },
                { text: 'Texts sent', name: String(texts) },
                { text: 'Failures', name: String(failures) },
                { text: 'Average duration', name: durationText(provider.averageMs) },
                { text: 'Last duration', name: durationText(provider.lastMs) },
                { text: 'Prompt tokens', name: String(promptTokens) },
                { text: 'Total tokens', name: String(totalTokens) },
                { text: 'Calls with token report', name: `${tokenReports} / ${calls}` },
                { text: 'Calls without token report', name: String(tokensUnknown) },
            ] })]),
            field([resultList({ heading: { text: 'By source' }, lines: sourceLines.length ? sourceLines : [{ text: 'No provider requests yet', name: '—' }] })]),
            field([resultList({ heading: { text: 'Exact embedding cache' }, lines: [
                { text: 'Texts requested', name: String(requested) },
                { text: 'Hits', name: String(Number(cache.hits) || 0) },
                { text: 'Shared in-flight', name: String(Number(cache.shared) || 0) },
                { text: 'Misses (new flights)', name: String(Number(cache.misses) || 0) },
                { text: 'Bypassed (no digest)', name: String(Number(cache.bypassed) || 0) },
                { text: 'Evictions', name: String(evictions) },
                { text: 'Entries', name: `${size} / ${Number(cache.max) || 0}` },
                { text: 'In flight', name: String(Number(cache.inFlight) || 0) },
            ] })]),
        ]), note])
        : stack([emptyState({ icon: 'fa-chart-simple', text: 'No embedding requests or cache lookups yet.' }), note]);
    return card({
        icon: 'fa-chart-simple',
        title: 'Embedding calls & cache',
        description: 'Embedding calls, reported tokens and cache counters since load or reset.',
        actions: button({ text: 'Reset counters', icon: 'fa-rotate-left', data: action('reset-embedding-usage'), isDisabled: !hasCounters }),
        body,
    });
}

function usageField(title, row) {
    const number = value => String(value ?? '—');
    const coverage = count => `(${count}/${row.calls})`;
    const cost = row.costUsd === null ? '—' : row.costUsd > 0 && row.costUsd < 0.000001 ? '<$0.000001' : `$${row.costUsd.toFixed(6)}`;
    return field([resultList({ heading: { text: title }, lines: [
        { text: 'Calls', name: number(row.calls) },
        { text: 'Failed, timed out or cancelled', name: number(row.unsuccessful) },
        { text: 'No token data', name: number(row.missing) },
        { text: 'Partial token data', name: number(row.partial) },
        { text: 'Input / output', name: `${number(row.prompt)} / ${number(row.completion)}` },
        { text: 'Cached / reasoning', name: `${number(row.cached)} / ${number(row.reasoning)}` },
        { text: 'Total tokens', name: `${number(row.totalTokens)} ${coverage(row.withTotal)}` },
        { text: 'Reported cost', name: `${cost} ${coverage(row.priced)}` },
        ...(row.timedCalls !== undefined ? [
            { text: 'Average duration', name: row.timedCalls ? `${Math.round(row.durationMs / row.timedCalls)} ms` : '—' },
            { text: 'Timeouts / cut replies', name: `${row.timedOut} / ${row.cut}` },
        ] : []),
    ] })]);
}

const modelLabel = row => `${row.provider || 'Unknown provider'} · ${row.model || 'Unknown model'}`;

export function usageMarkup({ total, features }, models = [], history = [], page = 0) {
    const size = 10;
    const pageCount = Math.ceil(history.length / size);
    const currentPage = Math.max(0, Math.min(page, pageCount - 1));
    const calls = history.slice().reverse().slice(size * currentPage, size * (currentPage + 1));
    const recent = calls.length ? card({
        icon: 'fa-clock',
        title: 'Recent model calls',
        description: 'Latest 100 provider calls, newest first. Status precedes event validation.',
        body: stack([
            resultList({ lines: calls.map(row => ({
                status: row.outcome === 'ok' && !row.cut ? 'success' : 'warning',
                name: `${new Date(row.at).toLocaleTimeString()} · ${FEATURE_NAMES[row.feature]} · ${modelLabel(row)} · ${milliseconds(row.durationMs)} · ${row.outcome}${row.cut ? ' · cut' : ''}`,
            })) }),
            pageCount > 1 ? pager({ page: currentPage, pageCount, previousData: action('history-prev'), nextData: action('history-next') }) : '',
        ]),
    }) : '';
    return card({
        icon: 'fa-chart-simple',
        title: 'Model usage',
        description: 'Calls since load or reset. Fractions count reporting calls. A dash means no data.',
        actions: button({ text: 'Reset counters', icon: 'fa-rotate-left', data: action('reset-usage'), isDisabled: !total.calls }),
        body: total.calls ? grid([
            usageField('All features', total),
            ...Object.entries(features).map(([feature, row]) => usageField(FEATURE_NAMES[feature], row)),
            ...models.map(row => usageField(modelLabel(row), row)),
        ]) : emptyState({ icon: 'fa-chart-simple', text: 'No model calls have finished yet.' }),
    }) + recent;
}

const milliseconds = value => (value === null || value === undefined ? '—' : `${value} ms`);

/** The Backend health page's pills: its level, and how long VectFox has run. */
export function healthPillsMarkup(view) {
    const { text, status } = HEALTH_LEVELS[view.level];
    return [statusPill({ text, status }), statusPill({ name: `Up ${view.uptime}` })];
}

/**
 * The Backend health page: the current backend's counts, latency and health checks, its last error, and the totals
 * over every backend.
 *
 * @param {object} view - backendHealthView()
 * @returns {string}
 */
export function healthMarkup(view) {
    const backend = card({
        icon: 'fa-database',
        title: `Backend: ${view.name}`,
        description: 'Counts since VectFox loaded; refreshes every 5 seconds.',
        actions: iconButton({ icon: 'fa-arrows-rotate', title: 'Refresh now', data: action('refresh-health') }),
        body: stack([
            grid([field([resultList({ heading: { text: 'Operations' }, lines: [
                { icon: 'fa-magnifying-glass', text: 'Queries', name: String(view.queries) },
                { icon: 'fa-plus', text: 'Inserts', name: String(view.inserts) },
                { icon: 'fa-trash', text: 'Deletes', name: String(view.deletes) },
                { ...(view.errors > 0 ? { status: 'danger' } : { icon: 'fa-circle-exclamation' }), text: 'Errors', name: String(view.errors) },
            ] })]),
            field([resultList({ heading: { text: 'Query latency' }, lines: [
                { icon: 'fa-gauge', text: 'Average', name: milliseconds(view.averageLatency) },
                { icon: 'fa-gauge-high', text: 'Fastest', name: milliseconds(view.fastestLatency) },
                { icon: 'fa-gauge-simple', text: 'Slowest', name: milliseconds(view.slowestLatency) },
            ] })]),
            field([resultList({ heading: { text: 'Health checks' }, lines: [
                { status: 'success', text: 'Passed', name: String(view.checksPassed) },
                { ...(view.checksFailed > 0 ? { status: 'danger' } : { icon: 'fa-circle-xmark' }), text: 'Failed', name: String(view.checksFailed) },
                { icon: 'fa-clock', text: 'Last check', name: view.lastCheck },
            ] })])]),
            view.lastError ? notice({ status: 'danger', text: `Last error, ${view.lastError.when}`, name: view.lastError.message }) : '',
        ]),
    });
    const everyBackend = card({
        icon: 'fa-layer-group',
        title: 'Every backend',
        description: 'Totals over every backend VectFox has used since it loaded.',
        body: stack([
            resultList({ lines: [
                { icon: 'fa-magnifying-glass', text: 'Queries', name: String(view.totalQueries) },
                { icon: 'fa-plus', text: 'Inserts', name: String(view.totalInserts) },
                { ...(view.totalErrors > 0 ? { status: 'danger' } : { icon: 'fa-circle-exclamation' }), text: 'Errors', name: String(view.totalErrors) },
            ] }),
            view.activeBackends.length ? `<div class="vfx-control-row">${view.activeBackends.map(name => codeChip({ name })).join('')}</div>` : '',
        ]),
    });
    return backend + everyBackend;
}

// ── Query Tester ────────────────────────────────────────────────────────────────────────────────────

/** The Query Tester's output box. */
const QUERY_OUTPUT_ID = 'vectfox_diag_query_output_eventbase';
const QUOTES_OUTPUT_ID = 'vectfox_diag_query_output_quotes';

function queryPage() {
    const message = card({
        icon: 'fa-keyboard',
        title: 'Test message',
        description: 'Uses your settings and locked collections; the chat is untouched.',
        body: stack([
            field([fieldLabel({ text: 'Message', forId: DIAGNOSTICS_IDS.queryMessage }), textarea({ id: DIAGNOSTICS_IDS.queryMessage, rows: 3 })]),
            `<div class="vfx-control-row">${button({ text: 'Run retrieval', icon: 'fa-play', kind: 'primary', data: action('query') })}</div>`,
            `<p class="vfx-hint" ${part('query-state')}></p>`,
        ]),
    });
    return diagnosticsPage('query', message + `<div ${part('query-results')}></div>`);
}

/**
 * What EventBase's retrieval would inject, or why it has nothing.
 *
 * @param {{count: string, text: string, reason: string}} outcome - queryOutcome's
 * @param {{storyArc?: object}} eventBase - The EventBase result, for its StoryArc rule
 * @returns {string}
 */
export function queryResultsMarkup(outcome, eventBase) {
    const pill = statusPill({ name: outcome.count || 'Nothing found', status: outcome.count ? 'success' : 'neutral' });
    const note = storyArcNote(eventBase?.storyArc);
    const body = outcome.text
        ? stack([
            note ? `<p class="vfx-hint">${escapeHtml(note)}</p>` : '',
            textarea({ id: QUERY_OUTPUT_ID, value: outcome.text, rows: 8, isCode: true, title: 'EventBase injection' }),
        ])
        : emptyState({ icon: 'fa-circle-info', text: outcome.reason });
    return `<section class="vfx-card">${cardHeader({ icon: 'fa-timeline', title: 'EventBase', actions: pill, isCollapsible: false })}<div class="vfx-card-body">${body}</div></section>`;
}

/** Why a comparison by meaning quoted nothing itself. */
const COMPARISON_NOTES = {
    quoted: '',
    far: 'No wording is close enough, so the thing alone was looked for.',
    inPrompt: 'The closest is already in the prompt, so it is not quoted again.',
    habit: 'The closest is said in many messages, so none of them is quoted.',
    failed: 'The comparison by meaning failed; the console has more.',
};

/**
 * The exact quotes a reply would add, and the expressions compared by meaning with their scores, for the user to set how
 * close they must be.
 *
 * @param {{text: string, compared: object|null}|null} quotes - previewExactQuotes', null with Quote exact words off
 * @returns {string}
 */
export function quotesMarkup(quotes) {
    if (!quotes) return '';
    const { text, compared } = quotes;
    const scores = compared?.ranked.length ? resultList({
        heading: { text: `“${compared.text}” compared by meaning, ${compared.needed.toFixed(2)} needed` },
        lines: compared.ranked.slice(0, 5).map(one => ({ text: one.score.toFixed(2), name: `${one.text}${one.isInPrompt ? ' (already in the prompt)' : ''}` })),
    }) : '';
    const isRaised = Boolean(scores) && compared.needed.toFixed(2) > compared.least.toFixed(2);
    const notes = compared ? [
        isRaised ? `Your ${compared.least.toFixed(2)} is raised to ${compared.needed.toFixed(2)} here, as other wordings score close too.` : '',
        COMPARISON_NOTES[compared.outcome],
    ].filter(Boolean) : [];
    const body = stack([
        text ? textarea({ id: QUOTES_OUTPUT_ID, value: text, rows: 5, isCode: true, title: 'Exact quotes' })
            : emptyState({ icon: 'fa-circle-info', text: 'No older message is quoted.' }),
        scores,
        ...notes.map(note => `<p class="vfx-hint">${escapeHtml(note)}</p>`),
        '<p class="vfx-hint">An estimate: which messages the prompt keeps is known only when a reply is sent.</p>',
    ]);
    const pill = statusPill({ name: text ? 'Quoted' : 'Nothing quoted', status: text ? 'success' : 'neutral' });
    return `<section class="vfx-card">${cardHeader({ icon: 'fa-quote-left', title: 'Exact quotes', actions: pill, isCollapsible: false })}<div class="vfx-card-body">${body}</div></section>`;
}

/**
 * The dialog, open on one page.
 *
 * @param {string} pageName
 * @returns {string}
 */
export function diagnosticsMarkup(pageName) {
    const items = DIAGNOSTICS_PAGES.map(page => navItem({ id: diagnosticsTabId(page.name), icon: page.icon, title: page.title, isActive: page.name === pageName }));
    return `<div id="${DIAGNOSTICS_ROOT_ID}" class="vfx-ui vfx-shell is-topbar">`
        + `<nav class="vfx-nav"><div class="vfx-nav-inner">${navBrand('Diagnostics')}${items.join('')}</div></nav>`
        + `<main class="vfx-main">${checksPage()}${healthPage()}${contextPage()}${queryPage()}</main>`
        + '</div>';
}

function contextPage() {
    const profile = 'vectfox_context_profile';
    const reserve = 'vectfox_context_reserve';
    const controls = card({
        icon: 'fa-sliders', title: 'Context simulator',
        description: 'Try a window size without changing your model or generation settings.',
        body: grid([
            field([fieldLabel({ text: 'Context window', forId: profile }), select({
                id: profile, options: [selectOption({ value: 0, text: 'Auto (host input limit)' }),
                    ...contextProfileOptions().map(option => selectOption(option))],
            })]),
            field([fieldLabel({ text: 'Reserve for reply (tokens)', forId: reserve }),
                input({ id: reserve, type: 'number', min: 0, step: 1, value: 4096, isDisabled: true })]),
        ], { isPair: true }),
    });
    const review = card({
        icon: 'fa-book-open', title: 'Roleplay review',
        description: 'Review up to 100 verified events in this chat or inspect the last generation.',
        body: reviewMarkup(), isCollapsible: true,
    });
    return diagnosticsPage('context', controls + `<div ${part('context-report')}></div>` + review + editorMarkup());
}

export function contextMarkup(report, profile, reserve) {
    const plan = contextPlan(report, profile, reserve);
    const number = n => n == null ? '—' : n.toLocaleString('en-US');
    const line = (text, n, approx = false, share = false) => {
        const percent = share && plan.limit && n != null ? ` · ${(100 * n / plan.limit).toFixed(1)}%` : '';
        const bar = Number.isFinite(n) && plan.limit > 0
            ? `<progress class="vfx-context-meter" aria-label="${text}" max="${Number(plan.limit)}" value="${Math.min(n, plan.limit)}"></progress>`
            : '';
        return { text, bar, name: (approx && n != null ? '≈ ' : '') + number(n) + percent };
    };
    const block = (text, n) => line(text, n, true, true);
    const panel = (title, lines) => field([
        resultList({ heading: { text: title } }),
        ...lines.map(item => resultList({ lines: [item] }) + item.bar),
    ]);
    const used = report?.total;
    const percent = plan.limit && used ? Math.round(100 * used / plan.limit) : null;
    const summary = card({
        icon: 'fa-chart-pie', title: 'Input capacity',
        description: 'Bars show shares of the input limit. A dash means unavailable.',
        actions: percent == null ? '' : statusPill({ name: `${percent}% used`, status: plan.remaining < 0 ? 'danger' : 'neutral' }),
        body: (percent == null ? '' : `<progress aria-label="Input capacity used" max="${plan.limit}" value="${Math.min(used, plan.limit)}"></progress>`) + grid([
            panel('Last prompt against this limit', [
                line('Input limit', plan.limit), line('Prompt', used, report?.estimated),
                line(plan.remaining < 0 ? 'Over limit' : 'Remaining', plan.remaining == null ? null : Math.abs(plan.remaining), report?.estimated),
            ]),
            panel('Optional targets', report?.scene
                ? [line('Scene memory budget, below', report.scene.totalTokens)]
                : [line('Shared memory · 15%', plan.shared), line('Adaptive search · 8%, max 3,500', plan.adaptive)]),
        ], { isPair: true }),
    });
    if (!report) return summary + emptyState({ icon: 'fa-comment', text: 'Generate a reply in this chat to see its breakdown.' });
    const b = report.blocks;
    return summary + card({
        icon: 'fa-layer-group', title: 'Last reply',
        description: 'Sections can overlap. Do not add these figures to the prompt total.',
        body: grid([
            panel('Host breakdown', [
                line('Main prompt', report.main), line('Conversation', report.history), line('Examples', report.examples),
                line('Character description', report.character, true), line('Persona', report.persona, true),
                line('World Info', report.world, true),
            ]),
            panel('VectTauri before World Info scan', [
                block('EventBase / StoryArc', b.eventBase), block('Recent memory', b.recap),
                block('Core Facts', b.pins), block('Story State', b.state), block('LoreBase picks', b.lore),
                block('Exact quotes', b.quotes),
                block(plan.partial ? 'Known subtotal' : 'Memory subtotal', plan.subtotal),
            ]),
        ], { isPair: true }) + notice({ text: '≈ uses three UTF-8 bytes per token. The host can trim or replace prepared blocks.' }),
    }) + (report.compressed ? notice({ text: `${report.compressed.count} exact lore copies shortened · ≈ ${report.compressed.saved} tokens saved` }) : '')
    + (report.conflicts?.length ? card({
        icon: 'fa-scale-balanced', title: 'Possible changes to canon',
        description: 'Check the timeline and who made the claim before changing the lorebook.',
        body: resultList({ lines: report.conflicts.map(match => ({
            text: `Event #${match.rank}`, name: match.kind,
        })) }),
    }) : '') + (report.overlaps?.length ? card({
        icon: 'fa-copy', title: 'EventBase and World Info',
        description: 'Overlapping sentences by event position. Similar wording can have a different meaning.',
        body: resultList({ lines: report.overlaps.map(match => ({
            text: `Event #${match.rank}`, name: match.kind === 'exact' ? 'Repeated sentence' : match.kind === 'fact' ? 'Same fact' : 'Similar wording',
        })) }),
    }) : '') + (report.scene ? sceneBudgetMarkup(report.scene, b) : '')
        + (report.memoryBudget ? memoryBudgetMarkup(report.memoryBudget) : '');
}

const SCENE_BLOCKS = [['eventBase', 'Retrieved events'], ['recap', 'Recent memory'], ['pins', 'Core Facts'], ['state', 'Story State'], ['lore', 'LoreBase picks']];

/**
 * The last reply's scene memory budget: why it took its size, and each block's share beside what the block used.
 * @param {{profile: string, reasons: string[], factor: number, fixed: number|null, baseTokens: number, totalTokens: number,
 *   caps: Record<string, number>|null}} scene - contextReport().scene
 * @param {Record<string, number|null>} [used] - contextReport().blocks
 * @returns {string}
 */
export function sceneBudgetMarkup(scene, used = {}) {
    const number = n => n == null ? '—' : n.toLocaleString('en-US');
    const panel = (title, lines) => field([resultList({ heading: { text: title }, lines })]);
    const shares = scene.caps
        ? SCENE_BLOCKS.map(([key, text]) => ({ text, name: `${number(scene.caps[key])} · used ≈ ${number(used?.[key])}` }))
        : [{ text: 'Blocks', name: 'not split (Split memory between blocks is off)' }];
    return card({
        icon: 'fa-scale-balanced', title: 'Scene memory budget',
        description: 'Tokens, last reply. Follows the room the prompt leaves and what the scene needs.',
        actions: statusPill({ name: `${scene.profile} ×${scene.factor}`, status: 'neutral' }),
        body: grid([
            panel('Why this size', [
                ...scene.reasons.map(reason => ({ name: reason })),
                { text: 'Factor', name: `×${scene.factor}` },
                { text: 'Fixed part', name: scene.fixed == null ? 'unknown' : number(scene.fixed) },
                { text: 'Base budget', name: number(scene.baseTokens) }, { text: 'Memory budget', name: number(scene.totalTokens) },
            ]),
            panel('Share per block', shares),
        ], { isPair: true }),
    });
}

const MEMORY_BUDGET_BLOCKS = [
    ['eventBase', 'EventBase / StoryArc'],
    ['recap', 'Recent memory'],
    ['pins', 'Core Facts'],
    ['state', 'Story State'],
    ['lore', 'LoreBase picks'],
    ['quotes', 'Exact quotes'],
];

const MEMORY_BUDGET_SOURCES = {
    'scene-profile': 'Scene profile',
    'scene-split': 'Scene split by block',
    scene: 'Scene budget',
    shared: 'Shared 15% of input',
    adaptive: 'Adaptive EventBase target',
    none: 'No budget',
};

/**
 * The last reply's real memory budget: the UTF-8 bytes actually sent per block against the caps, targets and total
 * that applied, the blocks the budget dropped, and the overages kept whole as protected minima. `memory` is
 * contextReport().memoryBudget; null (no memory block was sent) renders nothing. No tariff or USD is shown.
 * @param {object|null} memory
 * @returns {string}
 */
export function memoryBudgetMarkup(memory) {
    if (!memory || typeof memory !== 'object') return '';
    const number = n => {
        const value = Number(n);
        return Number.isFinite(value) ? value.toLocaleString('en-US') : '—';
    };
    const bytes = value => `${number(value)} B`;
    const actualTotalBytes = Number.isFinite(Number(memory.actualTotalBytes)) ? Math.max(0, Number(memory.actualTotalBytes)) : 0;
    const totalBytes = memory.totalBytes == null ? null : Number(memory.totalBytes);
    const hasTotal = totalBytes !== null && Number.isFinite(totalBytes);
    const overTotalBytes = Number(memory.overTotalBytes) > 0 ? Number(memory.overTotalBytes) : 0;
    const caps = memory.caps && typeof memory.caps === 'object' ? memory.caps : null;
    const targets = memory.targets && typeof memory.targets === 'object' ? memory.targets : null;
    const overCaps = memory.overCaps && typeof memory.overCaps === 'object' ? memory.overCaps : null;
    const overTargets = memory.overTargets && typeof memory.overTargets === 'object' ? memory.overTargets : {};
    const protectedOverTargets = memory.protectedOverTargets && typeof memory.protectedOverTargets === 'object'
        ? memory.protectedOverTargets : {};
    const dropped = memory.dropped && typeof memory.dropped === 'object' ? memory.dropped : {};
    const sourceRaw = memory.source == null ? 'unknown' : String(memory.source);
    const sourceLabel = MEMORY_BUDGET_SOURCES[sourceRaw] ? `${MEMORY_BUDGET_SOURCES[sourceRaw]} (${sourceRaw})` : sourceRaw;

    const limitOf = key => {
        const cap = caps && Number.isFinite(Number(caps[key])) ? Number(caps[key]) : null;
        if (cap !== null) return { kind: 'cap', value: cap };
        const target = targets && Number.isFinite(Number(targets[key])) ? Number(targets[key]) : null;
        return target === null ? null : { kind: 'target', value: target };
    };
    const overOf = key => {
        const targetOver = Number(overTargets[key]);
        if (Number.isFinite(targetOver) && targetOver > 0) return targetOver;
        const capOver = overCaps ? Number(overCaps[key]) : 0;
        return Number.isFinite(capOver) && capOver > 0 ? capOver : 0;
    };
    const blockLines = MEMORY_BUDGET_BLOCKS.map(([key, label]) => {
        const actual = Number(memory.actualBytes?.[key]);
        const actualValue = Number.isFinite(actual) ? Math.max(0, actual) : 0;
        const limit = limitOf(key);
        const over = overOf(key);
        const protectedOver = Number(protectedOverTargets[key]) > 0 ? Number(protectedOverTargets[key]) : 0;
        let name = bytes(actualValue);
        if (limit) name += ` / ${limit.kind} ${bytes(limit.value)}`;
        if (over > 0) name += ` · +${bytes(over)} over${protectedOver > 0 ? ' (protected minimum)' : ''}`;
        return { text: label, name, ...(over > 0 ? { status: protectedOver > 0 ? 'warning' : 'danger' } : {}) };
    });
    const droppedLines = MEMORY_BUDGET_BLOCKS
        .filter(([key]) => Object.prototype.hasOwnProperty.call(dropped, key))
        .map(([key, label]) => ({ text: label, name: `${number(dropped[key])} dropped` }));
    const protectedLines = MEMORY_BUDGET_BLOCKS
        .filter(([key]) => Number(protectedOverTargets[key]) > 0)
        .map(([key, label]) => ({
            text: label, name: `+${bytes(Number(protectedOverTargets[key]))} over target`, status: 'warning',
        }));
    const overBlocks = MEMORY_BUDGET_BLOCKS.filter(([key]) => overOf(key) > 0).map(([key]) => key);
    const protectedOverCount = overBlocks.filter(key => Number(protectedOverTargets[key]) > 0).length;
    const anyBudget = hasTotal || Boolean(caps && Object.keys(caps).length) || Boolean(targets && Object.keys(targets).length);
    let pill;
    if (hasTotal && overTotalBytes > 0) {
        pill = { name: `${bytes(overTotalBytes)} over total`, status: protectedOverCount > 0 ? 'warning' : 'danger' };
    } else if (overBlocks.length > 0) {
        pill = {
            name: `${overBlocks.length} block${overBlocks.length === 1 ? '' : 's'} over`,
            status: protectedOverCount === overBlocks.length ? 'warning' : 'danger',
        };
    } else if (!anyBudget) {
        pill = { name: 'No budget applied', status: 'neutral' };
    } else {
        pill = { name: 'Within budget', status: 'success' };
    }

    const summary = field([resultList({ heading: { text: 'Real usage vs budget' }, lines: [
        { text: 'Actual total', name: bytes(actualTotalBytes) },
        { text: 'Budget total', name: hasTotal ? bytes(totalBytes) : 'No total budget' },
        {
            text: 'Over total',
            name: !hasTotal ? '—' : overTotalBytes > 0 ? `${bytes(overTotalBytes)} over` : 'None',
            ...(hasTotal && overTotalBytes > 0 ? { status: protectedOverCount > 0 ? 'warning' : 'danger' } : {}),
        },
        { text: 'Budget source', name: sourceLabel },
    ] })]);
    const blocks = field([resultList({ heading: { text: 'By block (real bytes vs cap/target)' }, lines: blockLines })]);
    const droppedField = field([resultList({
        heading: { text: 'Dropped by the budget' },
        lines: droppedLines.length ? droppedLines : [{ name: 'No dropped blocks reported' }],
    })]);
    const protectedField = field([resultList({
        heading: { text: 'Protected over target' },
        lines: protectedLines.length ? protectedLines : [{ name: 'No protected minimum over target' }],
    })]);
    const note = notice({
        text: 'EventBase bytes count framing, RAG context and XML tags. By design, the first event, the StoryArc header and chain head, the newest recap memory and the first LoreBase pick stay whole even over a cap.',
    });
    return card({
        icon: 'fa-ruler-horizontal',
        title: 'Memory budget (bytes)',
        description: "Real bytes of this reply's memory blocks against the budget that applied.",
        actions: statusPill(pill),
        body: stack([
            grid([summary, blocks], { isPair: true }),
            grid([droppedField, protectedField], { isPair: true }),
            note,
        ]),
    });
}
