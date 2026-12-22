/**
 * "Last retrieval" popup: which events the most recent generation retrieved,
 * the score components behind each, and why near misses were dropped.
 */
import { getCurrentChatId } from '../../sillytavern/chat.js';
import { openVectTauriPopup } from '../../sillytavern/vecttauri-popup.js';
import { getChatUUID } from '../../shared/collection-ids.js';
import { escapeHtml } from '../../shared/html-escape.js';
import { getLastRetrievalTrace } from '../../shared/retrieval-trace.js';

const STATUS_LABELS = {
    injected: 'Injected',
    below_top_k: 'Below top-K',
    below_min_importance: 'Below min importance',
    deduped: 'Deduped',
    filtered_other: 'Filtered (in context)',
    already_core_fact: 'Already a Core Fact',
    ceded_to_recall: 'Gave its seat to a matching thread or story date',
    ceded_to_variety: 'Gave its seat to another event type (Event variety)',
    trimmed_by_budget: 'Trimmed by formatting or budget',
    replaced_by_story_arc: 'Replaced by StoryArc',
};

const esc = (value) => escapeHtml(String(value ?? ''));
const fmt = (value, digits = 3) => (typeof value === 'number' ? value.toFixed(digits) : '—');

function bytesText(value) {
    return typeof value === 'number' && Number.isFinite(value)
        ? `${Math.max(0, Math.round(value)).toLocaleString('en-US')} B`
        : '—';
}

/**
 * One line for the popup's meta area: what the search injected and, once the trace was
 * finalized after formatting and the optional shared-budget finalize, the real injected
 * count, the final block's UTF-8 bytes, whether the shared budget produced it and how many
 * events the formatting/budget left out. A provisional trace says so.
 *
 * @param {object|null} trace
 * @returns {string}
 */
export function traceResultLine(trace) {
    if (!trace || typeof trace !== 'object') return '';
    const counted = `${trace.injectedCount ?? 0} injected of ${trace.totalCandidates ?? 0} candidate(s)${trace.truncated ? ' (list capped)' : ''}`;
    if (trace.finalized !== true) return `${counted} · before formatting/budget`;
    const dropped = Number.isFinite(trace.budgetDroppedCount) ? trace.budgetDroppedCount : 0;
    return [
        counted,
        `${bytesText(trace.injectedBytes)} final block`,
        trace.sharedBudgetFinalized === true ? 'shared budget finalized' : 'shared budget not used',
        ...(dropped > 0 ? [`${dropped} dropped by budget`] : []),
    ].join(' · ');
}

function componentsText(components) {
    if (!components) return '—';
    const adjustments = (components.pair ? ` + pair ${fmt(components.pair)}` : '')
        + (components.age ? ` − age ${fmt(components.age)}` : '');
    if (components.formula != null) {
        return `formula ${fmt(components.formula)}${components.anchor ? ` + anchor ${fmt(components.anchor)}` : ''}${adjustments}`;
    }
    return [['cos', components.cosine], ['imp', components.importance], ['pst', components.persist], ['rec', components.recency], ['anc', components.anchor]]
        .map(([key, value]) => `${key} ${fmt(value)}`)
        .join(' · ') + adjustments;
}

/** @returns {string} table rows for the candidates that pass the filter */
export function renderTraceRows(trace, { text = '', onlyDropped = false, strategy = '' } = {}) {
    const needle = String(text || '').trim().toLowerCase();
    let candidates = trace?.candidates || [];
    if (['cosine', 'importance', 'position'].includes(strategy)) {
        const eligible = ['injected', 'below_top_k', 'ceded_to_variety', 'ceded_to_recall'];
        candidates = candidates.filter(row => eligible.includes(row.status) && Number.isFinite(row[strategy]))
            .sort((a, b) => b[strategy] - a[strategy])
            .map((row, i) => ({ ...row, simulated: i + 1 }));
    }
    const rows = candidates.filter(row => {
        if (onlyDropped && row.status === 'injected') return false;
        if (!needle) return true;
        return `${row.summary} ${row.key} ${row.eventType || ''}`.toLowerCase().includes(needle);
    });
    if (!rows.length) {
        return '<tr><td colspan="6" class="vfx-trace-empty">No candidates match the current filter.</td></tr>';
    }
    return rows.map(row => `<tr>
        <td>${row.rank ?? '—'}${row.simulated ? ' → ' + row.simulated : ''}</td>
        <td><span class="vfx-badge vfx-trace-status vfx-trace-${esc(row.status)}" title="${esc(row.note || '')}">${esc(STATUS_LABELS[row.status] || row.status)}</span></td>
        <td>${fmt(row.finalScore)}</td>
        <td>${esc(componentsText(row.components))}</td>
        <td>${row.importance ?? '—'}</td>
        <td class="vfx-trace-summary">${esc(row.summary)}${row.eventType ? ` <small class="vfx-trace-type">[${esc(row.eventType)}]</small>` : ''}</td>
    </tr>`).join('');
}

/** Open the Last retrieval popup for the current chat. * @param {object|null} [shown] - The trace to show, rather than the chat's latest
 */
export async function openRetrievalInspector(shown = null) {
    const trace = shown ?? getLastRetrievalTrace(getChatUUID() || getCurrentChatId() || '');
    if (!trace) {
        const empty = document.createElement('div');
        empty.className = 'vfx-trace';
        empty.innerHTML = '<h3 class="vfx-trace-title">Last retrieval</h3>'
            + '<p class="vfx-hint">No retrieval yet for this chat. Send a message, then reopen this panel.</p>';
        await openVectTauriPopup(empty);
        return;
    }

    const when = new Date(trace.ts).toLocaleTimeString();
    const mode = trace.rerank === 'native' ? 'native (Qdrant) rerank' : trace.rerank === 'mixed' ? 'native + JS rerank' : 'JS rerank pipeline';
    const root = document.createElement('div');
    root.className = 'vfx-trace';
    root.innerHTML = `<h3 class="vfx-trace-title">Last retrieval</h3>
        <p class="vfx-trace-meta">${when} · backend <strong>${esc(trace.backend)}</strong> · ${esc(mode)}${trace.agentic ? ' · agentic' : ''} · ${esc(traceResultLine(trace))}</p>
        ${Array.isArray(trace.budgetDroppedKeys) && trace.budgetDroppedKeys.length ? `<p class="vfx-hint">Dropped by budget: ${esc(trace.budgetDroppedKeys.join(', '))}</p>` : ''}
        <p class="vfx-trace-meta">Query: <em>${esc(trace.query) || '(empty)'}</em></p>
        <div class="vfx-trace-filters">
            <input type="text" class="vfx-input vfx-trace-filter" data-role="filter" placeholder="Filter by text / event id" />
            <label class="vfx-switch-desc"><input type="checkbox" data-role="dropped" /><span>Show only dropped</span></label>
        </div>
        <label>Compare ranks
            <select class="vfx-input" data-role="strategy">
                <option value="">Original</option><option value="cosine">Similarity</option>
                <option value="importance">Importance</option><option value="position">Message position</option>
            </select>
        </label>
        <p class="vfx-hint">Offline ranks use available data. Original scores stay visible. Positions are per chat.</p>
        <div class="vfx-trace-scroll">
            <table class="vfx-trace-table">
                <thead><tr><th>#</th><th>Status</th><th>Score</th><th>Components</th><th>Imp</th><th>Summary</th></tr></thead>
                <tbody data-role="rows"></tbody>
            </table>
        </div>
        <p class="vfx-hint">Missing event? It was never stored, ranked low, or ignored by the model.</p>`;

    const rowTarget = root.querySelector('[data-role="rows"]');
    const filter = root.querySelector('[data-role="filter"]');
    const dropped = root.querySelector('[data-role="dropped"]');
    const strategy = root.querySelector('[data-role="strategy"]');
    const refresh = () => { rowTarget.innerHTML = renderTraceRows(trace, { strategy: strategy.value, text: filter.value, onlyDropped: dropped.checked }); };
    filter.addEventListener('input', refresh);
    dropped.addEventListener('change', refresh);
    strategy.addEventListener('change', refresh);
    refresh();

    await openVectTauriPopup(root);
}
