/**
 * The WorldInfo page's LoreBase bench card, as markup: the card itself on the LoreBase tester tab, the checklist of
 * labels the user corrects, and a run's report. Pure string builders; lorebase-bench-card.js paints them.
 */
import {
    button, controlRow, emptyState, field, fieldLabel, groupTitle, hint, input, listRow, notice, resultList, select, selectOption,
    statusPill, textarea,
} from '../../shared/gui-dna/gui-dna-core.js';
import { buttonWithId, cardHeader } from '../../shared/gui-dna/panel-page-genes.js';
import { escapeHtml, escapeHtmlAttribute } from '../../shared/html-escape.js';
import { formatDelta, formatNumber, formatPercent } from '../../shared/lab-report.js';

/** The card's elements, by the ids lorebase-bench-card.js wires. */
export const BENCH_ID = Object.freeze({
    card: 'VectFox_lorebase_bench_card',
    scenes: 'VectFox_lorebase_bench_scenes',
    propose: 'VectFox_lorebase_bench_propose',
    checklist: 'VectFox_lorebase_bench_checklist',
    exportDataset: 'VectFox_lorebase_bench_export_dataset',
    load: 'VectFox_lorebase_bench_load',
    loadTester: 'VectFox_lorebase_bench_load_tester',
    overrides: 'VectFox_lorebase_bench_overrides',
    run: 'VectFox_lorebase_bench_run',
    tune: 'VectFox_lorebase_bench_tune',
    stop: 'VectFox_lorebase_bench_stop',
    exportReport: 'VectFox_lorebase_bench_export_report',
    status: 'VectFox_lorebase_bench_status',
    result: 'VectFox_lorebase_bench_result',
});

const SOURCE_PILLS = Object.freeze({ keys: 'Keys', jev: 'Jev', high: 'Luna', added: 'Added' });
const OUTCOME_PILLS = Object.freeze({ better: ['Better', 'success'], worse: ['Worse', 'warning'], same: ['Same', 'neutral'] });
const ACCURACY_NAMES = Object.freeze({ fast: 'Fast and Cheap [Jev]', accurate: 'Accurate and Fast [Jev]', high: 'High Accuracy' });
const accuracyNameOf = value => ACCURACY_NAMES[value] ?? ACCURACY_NAMES.high;
const isJevChoice = value => value === 'fast' || value === 'accurate';
/** Why Tune refuses on Accurate and Fast [Jev], as lorebase-bench-tune-core.js words it for tuneBench. */
export const TUNE_ACCURATE_REFUSAL = 'Tune is not available on Accurate and Fast [Jev]: its second Jev call picks the parts each reply uses, so a whole-entry re-score would measure the wrong thing. Compare Lore budgets with Profile B overrides, or use Tune on Fast and Cheap [Jev] or High Accuracy.';

const esc = value => escapeHtml(String(value ?? ''));

const STYLE = `
.vfx-lorebase-bench-scroll { overflow-x: auto; }
.vfx-lorebase-bench-table { width: 100%; border-collapse: collapse; font-size: 0.9em; }
.vfx-lorebase-bench-table th, .vfx-lorebase-bench-table td { padding: 4px 6px; border-bottom: 1px solid var(--vfx-border); text-align: left; vertical-align: top; }
.vfx-lorebase-bench-num { font-variant-numeric: tabular-nums; white-space: nowrap; }
.vfx-lorebase-bench-sub { display: block; color: var(--vfx-text-muted); overflow-wrap: anywhere; }
`;

/** The LoreBase bench card, on the LoreBase tester tab. Scenes gets its value and limits when the card is wired. */
export function loreBaseBenchCard() {
    return `<section id="${BENCH_ID.card}" class="vfx-card"><style>${STYLE}</style>
        ${cardHeader({ icon: 'fa-scale-balanced', title: 'LoreBase bench', description: 'Labels what scenes of this chat needed, then scores the pick.' })}
        <div class="vfx-card-body vfx-stack">
            ${field([
                fieldLabel({ text: 'Scenes', forId: BENCH_ID.scenes }),
                controlRow([
                    input({ id: BENCH_ID.scenes, type: 'number', min: 1, step: 1, title: 'Scenes' }),
                    buttonWithId({ id: BENCH_ID.propose, text: 'Propose labels', icon: 'fa-wand-magic-sparkles' }),
                ]),
                hint({ text: "How many of this chat's user messages to label, spread evenly." }),
                hint({ text: 'The judge is the LoreBase model, as High Accuracy: its marks are only proposals.' }),
            ])}
            <div id="${BENCH_ID.checklist}"></div>
            ${controlRow([
                buttonWithId({ id: BENCH_ID.exportDataset, text: 'Export dataset', icon: 'fa-file-export' }),
                buttonWithId({ id: BENCH_ID.load, text: 'Load dataset', icon: 'fa-file-import' }),
                buttonWithId({ id: BENCH_ID.loadTester, text: 'Tester labels', icon: 'fa-tags' }),
            ])}
            ${field([
                fieldLabel({ text: 'Profile B overrides', forId: BENCH_ID.overrides }),
                textarea({ id: BENCH_ID.overrides, rows: 3, isCode: true, title: 'Profile B overrides' }),
                hint({ text: 'Optional: settings JSON for profile B, such as {"lorebase_accuracy":"fast"}.' }),
            ])}
            ${controlRow([
                buttonWithId({ id: BENCH_ID.run, text: 'Run', icon: 'fa-play', isPrimary: true }),
                buttonWithId({ id: BENCH_ID.tune, text: 'Tune', icon: 'fa-sliders' }),
                buttonWithId({ id: BENCH_ID.stop, text: 'Stop', icon: 'fa-stop' }),
                buttonWithId({ id: BENCH_ID.exportReport, text: 'Export report', icon: 'fa-file-export' }),
            ])}
            <p id="${BENCH_ID.status}" class="vfx-hint">Ready.</p>
            <div id="${BENCH_ID.result}"></div>
        </div>
    </section>`;
}

function checkbox(sceneIndex, candidateIndex, isChecked) {
    return `<input type="checkbox" class="vfx-check" title="Needed" aria-label="Needed"`
        + ` data-bench-check="${escapeHtmlAttribute(`${sceneIndex}/${candidateIndex}`)}"${isChecked ? ' checked' : ''}>`;
}

function candidateRow(candidate, sceneIndex, candidateIndex) {
    const sub = [{ text: 'Lorebook', name: candidate.book }];
    if (candidate.why) sub.push({ text: 'Judge', name: candidate.why });
    return listRow({
        icon: 'fa-book',
        name: candidate.title || `entry ${candidate.uid}`,
        sub,
        pills: candidate.sources.map(source => statusPill({ text: SOURCE_PILLS[source] ?? source, status: source === 'keys' ? 'neutral' : 'accent' })),
        actions: [checkbox(sceneIndex, candidateIndex, candidate.isChecked)],
    });
}

const entryKeyOf = entry => `${entry.book}/${entry.uid}`;

function addEntryControls(scene, sceneIndex, entries) {
    const listed = new Set(scene.candidates.flatMap(candidate => (candidate.group ?? [candidate]).map(entryKeyOf)));
    const options = entries
        .map((entry, index) => ({ entry, index }))
        .filter(({ entry }) => !listed.has(entryKeyOf(entry)))
        .map(({ entry, index }) => selectOption({ value: String(index), name: `${entry.title} (${entry.book})` }));
    if (!options.length) return [];
    return [
        select({ id: `VectFox_lorebase_bench_add_${sceneIndex}`, title: 'Entry to add', options, data: { 'bench-add-scene': sceneIndex } }),
        button({ text: 'Add an entry', icon: 'fa-plus', data: { 'bench-action': 'add', 'bench-scene': sceneIndex } }),
    ];
}

/** The scene's messages, folded under its last one, for a proposal (a loaded dataset holds only the last). */
function sceneMessagesMarkup(scene, sceneIndex) {
    if (!scene.messages?.length) return '';
    const lines = scene.messages.map(message => `<p class="vfx-lorebase-bench-sub">${esc(message.name)}: ${esc(message.text)}</p>`).join('');
    return `<details class="vfx-lorebase-bench-messages" data-bench-scene-messages="${sceneIndex}">`
        + `<summary data-i18n="The scene's messages">The scene's messages</summary>${lines}</details>`;
}

function sceneMarkup(scene, sceneIndex, entries) {
    const title = groupTitle({ icon: 'fa-comment', name: `#${scene.messageIndex}: ${scene.lastUserMessage}` })
        + sceneMessagesMarkup(scene, sceneIndex);
    const skip = button({ text: scene.isSkipped ? 'Include' : 'Skip', kind: 'quiet', data: { 'bench-action': 'skip', 'bench-scene': sceneIndex } });
    if (scene.isSkipped) return `<div class="vfx-stack">${title}${controlRow([statusPill({ text: 'Skipped' }), skip])}</div>`;
    const rows = scene.candidates.length
        ? scene.candidates.map((candidate, index) => candidateRow(candidate, sceneIndex, index)).join('')
        : emptyState({ icon: 'fa-circle-info', text: 'No candidate for this scene.' });
    const capped = scene.isCapped ? hint({ text: 'Only the first 30 candidates are listed.' }) : '';
    return `<div class="vfx-stack">${title}${rows}${capped}${controlRow([...addEntryControls(scene, sceneIndex, entries), skip])}</div>`;
}

/**
 * The labels to check: the notes of the proposal, then each scene with its candidates, their sources and the judge's
 * reason, a box for each, Add an entry and Skip.
 * @param {{scenes: object[], notes: string[], entries: Array<{book: string, uid: number, title: string}>}} labels
 * @returns {string}
 */
export function benchChecklistMarkup(labels) {
    return `<div class="vfx-stack">${benchNotesMarkup(labels.notes)}${labels.scenes.map((scene, index) => sceneMarkup(scene, index, labels.entries)).join('')}</div>`;
}

/**
 * A proposal's notes: a source or the judge that did not run, a pick or a judge answer that failed.
 * @param {string[]} notes
 * @returns {string}
 */
export function benchNotesMarkup(notes) {
    return notes.map(note => notice({ status: 'warning', name: note })).join('');
}

/**
 * Why the dataset or a run failed, with every problem found.
 * @param {{title: string, issues?: string[]}} error
 * @returns {string}
 */
export function benchErrorMarkup({ title, issues = [] }) {
    return resultList({ heading: { name: title }, lines: issues.map(issue => ({ name: issue, status: 'danger' })) });
}

function profileLines(aggregate) {
    return [
        { text: 'Precision', name: formatPercent(aggregate.precision) },
        { text: 'Recall', name: formatPercent(aggregate.recall) },
        { text: 'F2', name: formatPercent(aggregate.f2) },
        { text: 'Recall before the Lore budget', name: formatPercent(aggregate.pickedRecall) },
        { text: 'Micro recall', name: formatPercent(aggregate.microRecall) },
        { text: 'Average entries sent', name: formatNumber(aggregate.avgEntriesSent, 1) },
        { text: 'Average tokens sent', name: formatNumber(aggregate.avgTokensSent, 0) },
        { text: 'Average seconds', name: formatNumber(aggregate.avgSeconds, 1) },
        { text: 'Failed scenes', name: String(aggregate.failedScenes), ...(aggregate.failedScenes ? { status: 'warning' } : {}) },
    ];
}

function profileMarkup(profile, key) {
    return resultList({ heading: { text: `Profile ${key}`, name: `${profile.name}, ${accuracyNameOf(profile.accuracy)}` }, lines: profileLines(profile.aggregate) });
}

function deltaMarkup({ deltas, summary }) {
    const line = (text, value, isLowerBetter = false) => {
        const better = isLowerBetter ? value < 0 : value > 0;
        const worse = isLowerBetter ? value > 0 : value < 0;
        return { text, name: formatDelta(value, isLowerBetter ? 0 : 3), ...(better ? { status: 'success' } : worse ? { status: 'warning' } : {}) };
    };
    return resultList({
        heading: { text: 'B against A' },
        lines: [
            { text: 'Better / worse / same', name: `${summary.better} / ${summary.worse} / ${summary.same}` },
            line('Δ Recall', deltas.recall),
            line('Δ Precision', deltas.precision),
            line('Δ F2', deltas.f2),
            line('Δ Average tokens sent', deltas.avgTokensSent, true),
        ],
    });
}

const titles = entries => entries.map(entry => entry.title || `entry ${entry.uid}`).join(', ');

function rowLines(row, prefix) {
    const lines = [];
    if (row.failure) lines.push(`${prefix}failed: ${row.failure}`);
    if (row.missed.length) lines.push(`${prefix}missed: ${titles(row.missed)}`);
    if (row.extra.length) lines.push(`${prefix}extra: ${titles(row.extra)}`);
    return lines.map(line => `<small class="vfx-lorebase-bench-sub">${esc(line)}</small>`).join('');
}

const numberCell = text => `<td class="vfx-lorebase-bench-num">${esc(text)}</td>`;
const profileCells = row => numberCell(String(row.entriesSent)) + numberCell(formatPercent(row.recall)) + numberCell(formatPercent(row.precision));

function sceneTable(report) {
    const hasB = Boolean(report.profiles.B);
    const profileHeads = key => `<th>${key} sent</th><th>${key} recall</th><th>${key} precision</th>`;
    const head = `<tr><th>Scene</th><th>Needed</th>${profileHeads('A')}${hasB ? `${profileHeads('B')}<th>B</th>` : ''}</tr>`;
    const rows = report.perScene.map(scene => {
        const outcome = hasB ? OUTCOME_PILLS[report.comparison.outcomes[scene.id]] : null;
        return `<tr><td><strong>#${esc(scene.messageIndex)}: ${esc(scene.lastUserMessage)}</strong>${rowLines(scene.A, hasB ? 'A ' : '')}${hasB ? rowLines(scene.B, 'B ') : ''}</td>`
            + `${numberCell(String(scene.neededCount))}${profileCells(scene.A)}`
            + `${hasB ? `${profileCells(scene.B)}<td>${outcome ? statusPill({ text: outcome[0], status: outcome[1] }) : ''}</td>` : ''}</tr>`;
    }).join('');
    return `<div class="vfx-lorebase-bench-scroll"><table class="vfx-lorebase-bench-table"><thead>${head}</thead><tbody>${rows}</tbody></table></div>`;
}

/**
 * A run's report: its warnings, each profile's figures, B against A, and each scene.
 * @param {object} report - From runBench
 * @returns {string}
 */
export function benchReportMarkup(report, missed = []) {
    const warnings = report.warnings.map(warning => notice({ status: 'warning', name: warning })).join('');
    const profiles = profileMarkup(report.profiles.A, 'A') + (report.profiles.B ? profileMarkup(report.profiles.B, 'B') + deltaMarkup(report.comparison) : '');
    return `<div class="vfx-stack">${warnings}${profiles}${sceneTable(report)}${oftenMissedMarkup(missed)}</div>`;
}

/** The entries profile A often missed (oftenMissed), each with Propose keys. */
function oftenMissedMarkup(missed) {
    if (!missed.length) return '';
    const rows = missed.map((entry, index) => listRow({
        icon: 'fa-book',
        name: entry.title || `entry ${entry.uid}`,
        sub: { name: `${entry.book} · missed in ${entry.scenes.length} scenes${entry.others?.length ? ` · or ${entry.others.join(', ')}` : ''}` },
        actions: [button({ text: 'Propose keys', icon: 'fa-wand-magic-sparkles', data: { 'bench-rewrite': index } })],
    })).join('');
    return groupTitle({ icon: 'fa-pen-to-square', text: 'Often missed' })
        + hint({ text: 'Missed by profile A in 2 scenes or more. Nothing is saved until you press Save.' })
        + rows;
}

/**
 * A Tune's report: each point of the grid with its F2, recall, precision and tokens sent, the best marked, and a button
 * that puts the best in profile B's overrides.
 * @param {{current: {pickLimit: number, loreBudget: number}, accuracy: string, calls: number,
 *   points: Array<{pickLimit: number, loreBudget: number, aggregate: object}>, best: object|null}} tune
 * @returns {string}
 */
export function tuneReportMarkup(tune) {
    const isBest = point => tune.best && point.pickLimit === tune.best.pickLimit && point.loreBudget === tune.best.loreBudget;
    const isCurrent = point => point.pickLimit === tune.current.pickLimit && point.loreBudget === tune.current.loreBudget;
    const label = point => (isJevChoice(tune.accuracy) ? `Lore budget ${point.loreBudget}` : `Pick limit ${point.pickLimit}, Lore budget ${point.loreBudget}`);
    const lines = tune.points.map(point => ({
        ...(isBest(point) ? { status: 'success' } : {}),
        text: `${label(point)}${isBest(point) ? ' · Best' : ''}${isCurrent(point) ? ' · Now' : ''}`,
        name: `F2 ${formatPercent(point.aggregate.f2)} · recall ${formatPercent(point.aggregate.recall)} · precision ${formatPercent(point.aggregate.precision)}`
            + ` · ${formatNumber(point.aggregate.avgTokensSent, 0)} tokens sent`,
    }));
    const best = tune.best
        ? controlRow([button({ text: 'Put the best in profile B', icon: 'fa-right-to-bracket', data: { 'bench-tune-best': '' } })])
        : notice({ status: 'warning', name: 'No point scored: every pick failed.' });
    return `<div class="vfx-stack">${groupTitle({ icon: 'fa-sliders', text: 'Tune' })}`
        + `${hint({ text: 'Each Lore budget is scored from the same picks. Your settings are unchanged.' })}`
        + `${resultList({ lines })}${best}</div>`;
}
