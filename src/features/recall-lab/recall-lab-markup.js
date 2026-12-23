/**
 * ============================================================================
 * RECALL LAB — MARKUP
 * ============================================================================
 * The Recall Lab dialog on GUI-DNA (recall-lab-ui.js wires it): a dataset JSON box,
 * optional profile B overrides, Run and Export buttons, and the report as summary
 * cards plus a per-question table. Pure string builders; every user value passes
 * through escapeHtml. The table's few layout rules ride in one scoped style block
 * because feature CSS lives outside this module's files.
 * ============================================================================
 */

import { button, emptyState, field, fieldLabel, hint, notice, resultList, select, selectOption, stack, textarea } from '../../shared/gui-dna/gui-dna-core.js';
import { cardHeader, navBrand, pageHeader } from '../../shared/gui-dna/panel-page-genes.js';
import { escapeHtml } from '../../shared/html-escape.js';
import { formatDelta, formatNumber, formatPercent } from './recall-lab-core.js';
import { causeLabel, missReasonsSummary } from './recall-lab-causes-core.js';

/** The dialog's element ids and part hooks. */
export const RECALL_LAB_IDS = Object.freeze({
    root: 'vectfox_recall_lab',
    dataset: 'vectfox_recall_lab_dataset',
    overrides: 'vectfox_recall_lab_overrides',
    collectionB: 'vectfox_recall_lab_collection_b',
    status: 'vectfox_recall_lab_status',
    result: 'vectfox_recall_lab_result',
});

const esc = value => escapeHtml(String(value ?? ''));

const STYLE = `
.vfx-recall-lab-scroll { overflow-x: auto; }
.vfx-recall-lab-table { width: 100%; border-collapse: collapse; font-size: 0.9em; }
.vfx-recall-lab-table th, .vfx-recall-lab-table td { padding: 4px 6px; border-bottom: 1px solid var(--vfx-border); text-align: left; vertical-align: top; }
.vfx-recall-lab-table th { white-space: nowrap; }
.vfx-recall-lab-num { font-variant-numeric: tabular-nums; white-space: nowrap; }
.vfx-recall-lab-query { overflow-wrap: anywhere; }
.vfx-recall-lab-sub { display: block; color: var(--vfx-text-muted); overflow-wrap: anywhere; }
.vfx-recall-lab-bad { color: var(--vfx-danger); font-weight: 600; }
`;

/**
 * The profile B collection choices: "Same as profile A" first, then each EventBase collection by name, A's own marked.
 *
 * @param {Array<{registryKey: string, name: string}>} [collections]
 * @param {string|null} [ownKey] - Registry key of the collection profile A reads
 * @returns {string[]}
 */
export function collectionOptions(collections = [], ownKey = null) {
    return [
        selectOption({ value: '', text: 'Same as profile A', isSelected: true }),
        ...collections.map(({ registryKey, name }) => selectOption({ value: registryKey, name: registryKey === ownKey ? `${name} (profile A)` : name })),
    ];
}

function card({ icon, title, description = '', actions = '', body }) {
    return `<section class="vfx-card">${cardHeader({ icon, title, description, actions })}<div class="vfx-card-body">${body}</div></section>`;
}

/** The whole dialog's static markup; the UI fills the text boxes and paints the result slot. */
export function recallLabMarkup() {
    return `<div id="${RECALL_LAB_IDS.root}" class="vfx-ui vfx-shell is-topbar">`
        + `<style>${STYLE}</style>`
        + `<nav class="vfx-nav"><div class="vfx-nav-inner">${navBrand('Recall Lab')}</div></nav>`
        + '<main class="vfx-main"><div class="vfx-page">'
        + pageHeader({
            icon: 'fa-flask',
            eyebrow: 'VectFox / Recall Lab',
            title: 'Recall Lab',
            subtitle: 'Measure EventBase retrieval against labelled questions.',
        })
        + card({
            icon: 'fa-list-check',
            title: 'Dataset',
            description: 'Labelled questions for this chat, in Recall Lab JSON.',
            body: stack([
                field([
                    fieldLabel({ text: 'Dataset JSON', forId: RECALL_LAB_IDS.dataset }),
                    textarea({ id: RECALL_LAB_IDS.dataset, rows: 14, isCode: true, title: 'Recall Lab dataset JSON' }),
                ], { isSpan: true }),
                hint({ text: 'A JSON file with 30–50 questions for this chat; paste or load one.' }),
                field([
                    fieldLabel({ text: 'Profile B overrides (optional)', forId: RECALL_LAB_IDS.overrides }),
                    textarea({ id: RECALL_LAB_IDS.overrides, rows: 4, isCode: true, title: 'Profile B settings overrides JSON' }),
                ], { isSpan: true }),
                hint({ text: 'Overrides B: a JSON object of settings, e.g. {"eventbase_event_variety": 0}.' }),
                field([
                    fieldLabel({ text: 'Profile B collection', forId: RECALL_LAB_IDS.collectionB }),
                    select({ id: RECALL_LAB_IDS.collectionB, title: 'Profile B collection', options: collectionOptions() }),
                ], { isSpan: true }),
                hint({ text: 'Another extraction of this chat: both profiles are matched by messages, type and summary.' }),
            ]),
        })
        + card({
            icon: 'fa-play',
            title: 'Run',
            description: 'Profile A uses current settings; B applies JSON overrides.',
            body: stack([
                `<div class="vfx-control-row">`
                    + button({ text: 'Load JSON file', icon: 'fa-file-import', data: { 'recall-action': 'load-file' } })
                    + button({ text: 'Load example', icon: 'fa-lightbulb', data: { 'recall-action': 'load-example' } })
                    + button({ text: 'Run', icon: 'fa-play', kind: 'primary', data: { 'recall-action': 'run' } })
                    + button({ text: 'Export report', icon: 'fa-file-export', isDisabled: true, data: { 'recall-action': 'export' } })
                    + '</div>',
                `<p class="vfx-hint" id="${RECALL_LAB_IDS.status}" data-recall-part="status">Ready.</p>`,
                hint({ text: 'Each question runs the real EventBase retrieval for this chat.' }),
                hint({ text: 'Query embeddings may be sent to your provider. No extraction calls.' }),
                hint({ text: 'Agent Mode and Story Arc are off; the EventBase block only.' }),
                hint({ text: 'Bytes are the dry-run EventBase block; other blocks and finalize are out.' }),
            ]),
        })
        + card({
            icon: 'fa-table-list',
            title: 'Report',
            description: 'Summary, per-question metrics and A/B deltas; export as JSON.',
            body: `<div data-recall-part="result">${emptyState({ icon: 'fa-table-list', text: 'Run a dataset to see per-question results.' })}</div>`,
        })
        + '</div></main></div>';
}

function metricLines(aggregate) {
    const missedReasons = missReasonsSummary(aggregate.missReasons);
    return [
        { text: 'Questions', name: String(aggregate.questions) },
        { text: 'Recall@K', name: formatPercent(aggregate.recallAtK) },
        { text: 'Coverage (all injected)', name: formatPercent(aggregate.recallAll) },
        { text: 'MRR@K', name: formatNumber(aggregate.mrr, 3) },
        { text: 'nDCG@K', name: formatNumber(aggregate.ndcgAtK, 3) },
        { text: 'Complete recall@K', name: `${aggregate.completeRecallAtK}/${aggregate.questions}` },
        { text: 'Contamination', name: `${aggregate.contaminationCount} (${formatPercent(aggregate.contaminationRate)})`, ...(aggregate.contaminationCount ? { status: 'danger' } : {}) },
        { text: 'False supersession', name: `${aggregate.falseSupersessionCount} (${formatPercent(aggregate.falseSupersessionRate)})`, ...(aggregate.falseSupersessionCount ? { status: 'danger' } : {}) },
        { text: 'Avg injected events', name: formatNumber(aggregate.avgInjectedCount, 2) },
        { text: 'Avg injected bytes', name: formatNumber(aggregate.avgInjectedBytes, 0) },
        { text: 'Failed questions', name: String(aggregate.failedQuestions), ...(aggregate.failedQuestions ? { status: 'warning' } : {}) },
        ...(missedReasons ? [{ text: 'Why memories were missed', name: missedReasons }] : []),
    ];
}

const isFingerprint = profile => profile?.matching?.mode === 'fingerprint';

/** In fingerprint mode, what the profile read and the matcher's own counts. */
function matcherLines(profile, key) {
    if (!isFingerprint(profile)) return [];
    const aggregate = profile.aggregate;
    const lines = [{ text: 'Collection', name: `${profile.collectionName ?? profile.collectionId ?? '—'} · ${profile.eventCount ?? 0} events` }];
    if (key === 'A') {
        lines.push({ name: `Matcher: ${formatPercent(aggregate.recallAtK)}, exact IDs: ${formatPercent(aggregate.exactRecallAtK)} (${aggregate.foundByOtherEvent} found by an unlabelled event)` });
    } else {
        lines.push({
            name: `Not stored: ${aggregate.notStored} (${aggregate.nearMisses} near misses to check) · Stored, not found: ${aggregate.storedNotFound}`,
            ...(aggregate.nearMisses ? { status: 'warning' } : {}),
        });
    }
    return lines;
}

const MISS_REASONS = Object.freeze({ 'not-stored': 'not stored in this collection', 'stored-not-found': 'stored, not found' });
const FAILED_CRITERIA = Object.freeze({ messages: 'no shared message', type: 'another type', summary: 'summary' });

function missText(miss) {
    const closest = miss.closest
        ? ` · closest: "${miss.closest.summary}" (${FAILED_CRITERIA[miss.closest.failed] ?? 'matches'}, overlap ${formatPercent(miss.closest.overlap)})`
        : '';
    const label = miss.labelSummary ? ` ("${miss.labelSummary}")` : '';
    // "not stored" already says its cause; a stored miss adds what the trace says became of it.
    const cause = miss.cause && miss.cause !== miss.reason ? ` (${causeLabel(miss.cause)})` : '';
    return `Missed ${miss.fact.join(' or ')}${label}: ${MISS_REASONS[miss.reason] ?? miss.reason}${cause}${closest}${miss.isNearMiss ? ' · check' : ''}`;
}

function deltaLines(comparison) {
    const { deltas, summary } = comparison;
    const line = (text, value, digits = 3) => ({ text, name: formatDelta(value, digits), status: value > 0 ? 'success' : value < 0 ? 'warning' : undefined });
    return [
        { text: 'Better / worse / same', name: `${summary.better} / ${summary.worse} / ${summary.same}` },
        line('Δ Recall@K', deltas.recallAtK),
        line('Δ Coverage', deltas.recallAll),
        line('Δ MRR@K', deltas.mrr),
        line('Δ nDCG@K', deltas.ndcgAtK),
        { text: 'Δ Contamination', name: formatDelta(deltas.contaminationCount, 0), status: deltas.contaminationCount < 0 ? 'success' : deltas.contaminationCount > 0 ? 'danger' : undefined },
        { text: 'Δ False supersession', name: formatDelta(deltas.falseSupersessionCount, 0), status: deltas.falseSupersessionCount < 0 ? 'success' : deltas.falseSupersessionCount > 0 ? 'danger' : undefined },
        { text: 'Δ Avg bytes', name: formatDelta(deltas.avgInjectedBytes, 0), status: deltas.avgInjectedBytes < 0 ? 'success' : deltas.avgInjectedBytes > 0 ? 'warning' : undefined },
    ];
}

function warningMarkup(report) {
    const lines = [];
    for (const warning of report.warnings || []) lines.push(notice({ status: 'warning', name: warning }));
    return lines.join('');
}

function tableHead(hasB) {
    const a = ['A R@K', 'A MRR', 'A nDCG', 'A Contam.', 'A Stale', 'A Inj', 'A Bytes'];
    const b = hasB ? ['B R@K', 'B MRR', 'B nDCG', 'B Contam.', 'B Stale', 'B Inj', 'B Bytes', 'Δ R@K'] : [];
    return `<tr><th>#</th><th>Question</th><th>Type</th>${[...a, ...b].map(label => `<th>${esc(label)}</th>`).join('')}</tr>`;
}

function num(value, digits = 2) {
    return `<td class="vfx-recall-lab-num">${esc(formatNumber(value, digits))}</td>`;
}

function countCell(value) {
    return `<td class="vfx-recall-lab-num${value > 0 ? ' vfx-recall-lab-bad' : ''}">${esc(String(value ?? 0))}</td>`;
}

function bytesCell(value) {
    return `<td class="vfx-recall-lab-num">${esc(formatNumber(Math.round(value ?? 0), 0))}</td>`;
}

function injectedText(row, prefix = '') {
    const injected = row?.injectedEventIds ?? [];
    const missed = row?.missedExpectedIds ?? [];
    const parts = [`Injected: ${injected.length ? injected.join(', ') : '(none)'}`];
    if (Array.isArray(row?.misses)) parts.push(...row.misses.map(missText));
    else if (missed.length) {
        const causes = row?.missCauses && typeof row.missCauses === 'object' ? row.missCauses : null;
        if (causes) {
            parts.push(`Missed ${missed.map(id => {
                const cause = causes[id]?.cause;
                return cause ? `${id} (${causeLabel(cause)})` : id;
            }).join(' · ')}`);
        } else parts.push(`Missed: ${missed.join(', ')}`);
    }
    if (row?.forbiddenInjectedIds?.length) parts.push(`Forbidden: ${row.forbiddenInjectedIds.join(', ')}`);
    if (row?.staleInjectedIds?.length) parts.push(`Stale: ${row.staleInjectedIds.join(', ')}`);
    if (row?.resolvedStaleInjectedIds?.length) parts.push(`Resolved stale: ${row.resolvedStaleInjectedIds.join(', ')}`);
    if (row?.error) parts.push(`Error: ${row.error}`);
    else if (row?.failureMessage) parts.push(`Failure: ${row.failureMessage}`);
    return (prefix ? `<small class="vfx-recall-lab-sub">${esc(prefix)}</small>` : '')
        + parts.map(part => `<small class="vfx-recall-lab-sub">${esc(part)}</small>`).join('');
}

function perQueryTableMarkup(report) {
    const hasB = Boolean(report.comparison);
    const outcomes = new Map((report.comparison?.rows ?? []).map(row => [row.id, row]));
    const rows = (report.perQuery ?? []).map((entry, index) => {
        const a = entry.A;
        const b = hasB ? entry.B : null;
        const outcome = outcomes.get(entry.id);
        const deltaCell = hasB
            ? `<td class="vfx-recall-lab-num">${esc(formatDelta(outcome?.delta?.recallAtK ?? 0, 3))}</td>`
            : '';
        return `<tr>
            <td class="vfx-recall-lab-num">${index + 1}</td>
            <td class="vfx-recall-lab-query"><strong>${esc(entry.query)}</strong><small class="vfx-recall-lab-sub">${esc(entry.id)}${entry.note ? ` — ${esc(entry.note)}` : ''}</small>${injectedText(a)}${b ? injectedText(b, 'Profile B:') : ''}</td>
            <td>${esc(entry.type ?? '—')}</td>
            ${num(a.recallAtK)}${num(a.mrr)}${num(a.ndcgAtK)}${countCell(a.contaminationCount)}${countCell(a.falseSupersessionCount)}${num(a.injectedCount, 0)}${bytesCell(a.injectedBytes)}
            ${hasB ? `${num(b?.recallAtK)}${num(b?.mrr)}${num(b?.ndcgAtK)}${countCell(b?.contaminationCount)}${countCell(b?.falseSupersessionCount)}${num(b?.injectedCount, 0)}${bytesCell(b?.injectedBytes)}${deltaCell}` : ''}
        </tr>`;
    }).join('');
    return `<div class="vfx-recall-lab-scroll"><table class="vfx-recall-lab-table">
        <thead>${tableHead(hasB)}</thead>
        <tbody>${rows || `<tr><td colspan="${hasB ? 18 : 10}">No questions.</td></tr>`}</tbody>
    </table></div>`;
}

/**
 * The whole report: run metadata, warnings, profile summaries, A/B comparison when
 * present, and the per-question table.
 *
 * @param {object} report - From runRecallLab
 * @returns {string}
 */
export function reportMarkup(report) {
    const { dataset, profiles, comparison } = report;
    const shortHash = value => (typeof value === 'string' && value ? `${value.slice(0, 12)}…` : '—');
    const meta = [
        { text: 'Dataset', name: dataset.name ?? '(unnamed)' },
        { text: 'Questions', name: String(dataset.questionCount) },
        { text: 'Evaluation K', name: String(report.k) },
        { text: 'Collection', name: report.collectionName ?? report.collectionId ?? '—' },
        { text: 'Generated', name: report.generatedAt },
        { text: 'Scope', name: 'EventBase block only; Agent Mode and Story Arc off; no extraction call.' },
    ];
    if (report.environment?.extensionVersion) meta.push({ text: 'Extension', name: report.environment.extensionVersion });
    if (report.environment?.backend) meta.push({ text: 'Backend', name: report.environment.backend });
    if (report.environment?.embedding) {
        const embedding = report.environment.embedding;
        meta.push({ text: 'Embedding', name: [embedding.provider, embedding.model || embedding.connectionProfileId].filter(Boolean).join(' · ') || '—' });
    }
    if (report.datasetHash) meta.push({ text: 'Dataset hash', name: shortHash(report.datasetHash) });
    if (profiles.A?.settingsHash || profiles.B?.settingsHash) {
        const hashes = [`A ${shortHash(profiles.A?.settingsHash)}`];
        if (profiles.B) hashes.push(`B ${shortHash(profiles.B.settingsHash)}`);
        meta.push({ text: 'Settings hash', name: hashes.join(' · ') });
    }
    if (report.datasetHash || profiles.A?.settingsHash) {
        meta.push({ text: 'Snapshot', name: 'Full settings in the exported JSON; API keys redacted.' });
    }
    if (isFingerprint(profiles.B)) meta.push({ text: 'Profile B', name: profiles.B.name });
    if (profiles.B?.overrides) meta.push({ text: 'Overrides B', name: JSON.stringify(profiles.B.overrides) });
    else if (!profiles.B) meta.push({ text: 'Profile B', name: 'none (no overrides given)' });
    return [
        warningMarkup(report),
        resultList({ heading: { text: 'Run' }, lines: meta }),
        resultList({ heading: { text: 'Profile A · current settings' }, lines: [...matcherLines(profiles.A, 'A'), ...metricLines(profiles.A.aggregate)] }),
        profiles.B
            ? resultList({ heading: { text: `Profile B · ${profiles.B.name ?? 'overrides'}` }, lines: [...matcherLines(profiles.B, 'B'), ...metricLines(profiles.B.aggregate)] })
            : '',
        comparison
            ? resultList({ heading: { text: `Comparison · B − A (K=${report.k})` }, lines: deltaLines(comparison) })
            : '',
        `<h4 class="vfx-group-title">Per-question results</h4>`,
        perQueryTableMarkup(report),
    ].join('');
}

/**
 * A short error block for the result slot: a title and every issue found.
 *
 * @param {{title?: string, issues?: string[]}} params
 * @returns {string}
 */
export function errorMarkup({ title = 'Cannot run', issues = [] } = {}) {
    return notice({ status: 'danger', name: title })
        + (issues.length ? resultList({ lines: issues.map(issue => ({ name: issue, status: 'danger' })) }) : '');
}
