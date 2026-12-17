// tools/check-coverage-floors.mjs — per-file coverage floors for VectTauri's critical modules.
//
// The global thresholds in vitest.config.js are anti-regression floors on the whole first-party tree.
// They cannot see one module fall: settings-panel.js (989 instrumented lines, 0% covered) moves the
// overall line average by about four points, and 17 files of 50+ instrumented lines sat under the
// line floor on 2026-12-17. This script reads the lcov report `vitest run --coverage` writes and holds
// the modules on the critical paths (retrieval, BM25, budgets, store, backends, import/export, LLM
// ledger, trace, queues) to floors of their own.
//
// Floors are calibrated on the measurement of 2026-12-17 (Node 24.12.0, `npx vitest run --coverage`):
// floor = floor(measured - 2), i.e. about two points of margin, rounded down to an integer. They are
// anti-regression floors, not targets: raise them when the module gains tests, never lower them to
// make a regression pass.
//
// Measured / covered UI and mountless modules are listed in REPORT_ONLY below: printed on every run so
// the gap stays visible, never gated. settings-panel.js is 0% today because its handlers have no DOM
// mount seam; a floor there would be either a lie or a wall.
//
// Run through `npm run test:coverage` (coverage report first, then this check) or directly:
//   npm run check:coverage-floors
//   node tools/check-coverage-floors.mjs [lcov-file]

import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Critical modules and their floors, in percent. Each `lines` and `branches` value is
 * floor(measured - 2) from the 2026-12-17 coverage report; the comment at the end of each line is
 * the measured lines / branches pair. `branches: null` means the module has no meaningful branch
 * coverage yet (builtin-transport: 2/16 lines, 0/16 branches, no direct test).
 */
export const FLOORS = [
    // Retrieval & EventBase — measured lines / branches on 2026-12-17.
    { file: 'src/features/eventbase/eventbase-retrieval.js', lines: 75, branches: 69 },       // 79.8 / 74.2
    { file: 'src/features/eventbase/eventbase-memory-block.js', lines: 96, branches: 88 },    // 98.9 / 90.8
    { file: 'src/features/eventbase/agentic-retrieval.js', lines: 85, branches: 72 },         // 87.6 / 74.9
    { file: 'src/features/eventbase/eventbase-store.js', lines: 85, branches: 72 },           // 88.3 / 75.7
    { file: 'src/features/eventbase/eventbase-workflow.js', lines: 88, branches: 82 },        // 90.2 / 84.0
    { file: 'src/features/eventbase/eventbase-reply.js', lines: 91, branches: 88 },           // 93.6 / 90.7
    { file: 'src/features/eventbase/eventbase-chat-sync.js', lines: 84, branches: 79 },       // 86.5 / 81.4
    { file: 'src/features/eventbase/eventbase-deleted-messages-core.js', lines: 98, branches: 92 }, // 100.0 / 94.9
    { file: 'src/features/eventbase/scene-budget.js', lines: 96, branches: 86 },              // 98.1 / 88.4
    { file: 'src/shared/scene-budget-core.js', lines: 98, branches: 94 },                     // 100.0 / 96.2
    { file: 'src/shared/eventbase-injection-core.js', lines: 97, branches: 95 },              // 99.2 / 97.1

    // BM25 & sparse keyword path.
    { file: 'src/features/keyword-search/bm25-scorer.js', lines: 71, branches: 70 },          // 73.6 / 72.7
    { file: 'src/features/keyword-search/query-keyword-extractor.js', lines: 86, branches: 66 }, // 88.5 / 68.2
    { file: 'src/features/vector-backend/corpus-stats.js', lines: 95, branches: 77 },         // 97.0 / 79.1

    // Budgets, trace & queues.
    { file: 'src/shared/retrieval-budget.js', lines: 98, branches: 98 },                      // 100.0 / 100.0
    { file: 'src/shared/extraction-budget.js', lines: 98, branches: 98 },                     // 100.0 / 100.0
    { file: 'src/shared/retrieval-trace.js', lines: 98, branches: 96 },                       // 100.0 / 98.7
    { file: 'src/shared/timed-run.js', lines: 97, branches: 92 },                             // 99.2 / 94.5
    { file: 'src/shared/call-queue.js', lines: 96, branches: 91 },                            // 98.6 / 93.0
    { file: 'src/shared/context-report.js', lines: 98, branches: 87 },                        // 100.0 / 89.5
    { file: 'src/shared/progress-tracker.js', lines: 92, branches: 76 },                      // 94.7 / 78.4

    // Backends & store.
    { file: 'src/features/vector-backend/builtin-store.js', lines: 96, branches: 80 },        // 98.3 / 82.8
    { file: 'src/features/vector-backend/builtin-qdrant.js', lines: 88, branches: 75 },       // 90.3 / 77.1
    { file: 'src/features/vector-backend/qdrant.js', lines: 81, branches: 70 },               // 83.4 / 72.9
    { file: 'src/features/vector-backend/standard.js', lines: 65, branches: 64 },             // 67.5 / 66.8
    { file: 'src/features/vector-backend/vector-api.js', lines: 80, branches: 55 },           // 82.6 / 57.5
    { file: 'src/features/vector-backend/builtin-similharity.js', lines: 92, branches: 76 },  // 94.2 / 78.1
    { file: 'src/features/vector-backend/builtin-credentials.js', lines: 92, branches: 81 },  // 94.1 / 83.9
    { file: 'src/features/vector-backend/builtin-safety.js', lines: 91, branches: 71 },       // 93.0 / 73.5
    { file: 'src/features/vector-backend/builtin-transport.js', lines: 10, branches: null },  // 12.5 / 0.0 — known gap: no direct test
    { file: 'src/features/vector-backend/hybrid-search.js', lines: 90, branches: 79 },        // 92.2 / 81.5
    { file: 'src/features/vector-backend/embedding-cache.js', lines: 89, branches: 73 },      // 91.8 / 75.5
    { file: 'src/features/vector-backend/backend-registry.js', lines: 58, branches: 48 },     // 60.8 / 50.0
    { file: 'src/shared/server-error-text.js', lines: 98, branches: 98 },                     // 100.0 / 100.0

    // Import & export.
    { file: 'src/features/collections/collection-import-core.js', lines: 90, branches: 82 },  // 92.6 / 84.7
    { file: 'src/features/collections/collection-export.js', lines: 81, branches: 74 },       // 83.8 / 76.9
    { file: 'src/features/collections/collection-loader.js', lines: 81, branches: 71 },       // 83.4 / 73.4
    { file: 'src/features/collections/png-export.js', lines: 27, branches: 43 },              // 29.9 / 45.3

    // LLM ledger & connection profiles.
    { file: 'src/features/llm-provider/model-spending.js', lines: 92, branches: 82 },         // 94.0 / 84.7
    { file: 'src/features/llm-provider/llm-provider-call.js', lines: 96, branches: 86 },      // 98.9 / 88.9
    { file: 'src/features/llm-provider/llm-call-report.js', lines: 98, branches: 95 },        // 100.0 / 97.4
    { file: 'src/features/llm-provider/connection-profile-core.js', lines: 98, branches: 89 }, // 100.0 / 91.9
    { file: 'src/features/llm-provider/model-call-queue.js', lines: 98, branches: 85 },       // 100.0 / 87.5

    // Recall Lab (Phase 0, 2026-12-17): labelled retrieval bench, runner and dialog.
    { file: 'src/features/recall-lab/recall-lab-core.js', lines: 87, branches: 81 },          // 89.7 / 83.8
    { file: 'src/features/recall-lab/recall-lab-runner.js', lines: 96, branches: 84 },        // 98.5 / 86.7
    { file: 'src/features/recall-lab/recall-lab-eventbase.js', lines: 98, branches: 82 },     // 100.0 / 84.2
    { file: 'src/features/recall-lab/recall-lab-markup.js', lines: 98, branches: 66 },        // 100.0 / 68.4
    { file: 'src/features/recall-lab/recall-lab-ui.js', lines: 95, branches: 68 },            // 97.2 / 70.2
];

/**
 * Uncovered or mountless modules reported on every run, never gated. Measured values are the
 * 2026-12-17 report; `why` says where the gap comes from, so it is not mistaken for a floor.
 */
export const REPORT_ONLY = [
    { file: 'src/features/settings-panel/settings-panel.js', why: 'UI wiring — no DOM mount seam; handlers are source-tested or mocked' },
    { file: 'src/features/eventbase/story-arc-web.js', why: 'canvas rendering (force-graph) — browser-only' },
    { file: 'src/features/database-browser/size-inspector.js', why: 'UI, not mounted' },
    { file: 'src/features/database-browser/database-browser.js', why: 'UI, not fully mounted' },
    { file: 'src/features/settings-panel/local-backups.js', why: 'IndexedDB — exercised by the rp-browser fixture only' },
    { file: 'src/features/diagnostics/production-tests.js', why: 'destructive diagnostics' },
    { file: 'src/features/eventbase/eventbase-fork.js', why: 'interactive fork UI' },
    { file: 'src/features/settings-panel/rp-options.js', why: 'RP options UI' },
    { file: 'src/features/collections/retired-content-collections.js', why: 'startup purge' },
    { file: 'src/features/diagnostics/configuration-checks.js', why: 'diagnostics checks' },
];

function normalizeFile(file) {
    const posix = file.replaceAll('\\', '/');
    const absolute = posix.startsWith('/') ? posix : resolve(repoRoot, posix);
    const relativeToRepo = relative(repoRoot, absolute).replaceAll('\\', '/');
    return relativeToRepo.startsWith('..') ? posix : relativeToRepo;
}

/**
 * Read an lcov report into `Map<file, {linesFound, linesHit, branchesFound, branchesHit, ...}>`.
 * Files are normalised to repo-relative POSIX paths, so an absolute SF path works too.
 *
 * @param {string} text - The lcov.info content
 * @returns {Map<string, {linesFound: number, linesHit: number, branchesFound: number, branchesHit: number, functionsFound: number, functionsHit: number}>}
 */
export function parseLcov(text) {
    const records = new Map();
    let current = null;
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (line.startsWith('SF:')) {
            current = {
                linesFound: 0, linesHit: 0,
                branchesFound: 0, branchesHit: 0,
                functionsFound: 0, functionsHit: 0,
            };
            records.set(normalizeFile(line.slice(3)), current);
            continue;
        }
        if (line === 'end_of_record') {
            current = null;
            continue;
        }
        if (!current) continue;
        const match = /^(LF|LH|BRF|BRH|FNF|FNH):(\d+)$/.exec(line);
        if (!match) continue;
        const field = { LF: 'linesFound', LH: 'linesHit', BRF: 'branchesFound', BRH: 'branchesHit', FNF: 'functionsFound', FNH: 'functionsHit' }[match[1]];
        current[field] = Number(match[2]);
    }
    return records;
}

const percentOf = (hit, found) => (found > 0 ? (hit / found) * 100 : null);

/**
 * Check each floor against the parsed report. Pure, so tests can exercise pass/fail paths without a
 * coverage run; returns one row per floor with measured values, booleans and a missing-file error.
 *
 * @param {Map<string, object>} records - Result of parseLcov
 * @param {typeof FLOORS} floors - The floors to check
 */
export function evaluateFloors(records, floors = FLOORS) {
    return floors.map((floor) => {
        const record = records.get(floor.file);
        if (!record) return { ...floor, error: 'file missing from the lcov report (renamed, removed or not instrumented)' };
        if (record.linesFound === 0) return { ...floor, error: 'no instrumented lines in the lcov report' };
        const measuredLines = percentOf(record.linesHit, record.linesFound);
        const measuredBranches = percentOf(record.branchesHit, record.branchesFound);
        const lineOk = measuredLines >= floor.lines;
        const branchOk = floor.branches === null || (measuredBranches !== null && measuredBranches >= floor.branches);
        return { ...floor, measuredLines, measuredBranches, lineOk, branchOk, ok: lineOk && branchOk, error: null };
    });
}

const pct = (value) => (value === null ? 'n/a' : `${value.toFixed(1)}%`);
const pad = (text, width) => String(text).padEnd(width);

function validateFloorsConfig() {
    const problems = [];
    const seen = new Set();
    for (const floor of FLOORS) {
        if (seen.has(floor.file)) problems.push(`duplicate floor for ${floor.file}`);
        seen.add(floor.file);
        if (!Number.isFinite(floor.lines) || floor.lines < 0 || floor.lines > 100) problems.push(`invalid lines floor for ${floor.file}: ${floor.lines}`);
        if (floor.branches !== null && (!Number.isFinite(floor.branches) || floor.branches < 0 || floor.branches > 100)) {
            problems.push(`invalid branches floor for ${floor.file}: ${floor.branches}`);
        }
    }
    for (const entry of REPORT_ONLY) {
        if (seen.has(entry.file)) problems.push(`${entry.file} is both gated and report-only`);
    }
    return problems;
}

function main() {
    const configProblems = validateFloorsConfig();
    if (configProblems.length) {
        configProblems.forEach(problem => console.error(`[coverage-floors] CONFIG: ${problem}`));
        process.exit(1);
    }

    const lcovPath = process.argv[2] ? resolve(process.cwd(), process.argv[2]) : resolve(repoRoot, 'coverage', 'lcov.info');
    if (!existsSync(lcovPath)) {
        console.error(`[coverage-floors] FAIL: ${relative(repoRoot, lcovPath) || lcovPath} not found. `
            + 'Run `npm run test:coverage`: it writes the report, then runs this check.');
        process.exit(1);
    }
    const records = parseLcov(readFileSync(lcovPath, 'utf8'));
    if (!records.size) {
        console.error(`[coverage-floors] FAIL: ${relative(repoRoot, lcovPath) || lcovPath} holds no SF records.`);
        process.exit(1);
    }
    const results = evaluateFloors(records);
    const failures = results.filter(row => !row.ok);

    console.log(`[coverage-floors] ${relative(repoRoot, lcovPath) || lcovPath}: ${records.size} files, ${FLOORS.length} critical modules gated`);
    for (const row of results) {
        if (row.error) {
            console.log(`  FAIL  ${row.file}: ${row.error}`);
            continue;
        }
        const status = row.ok ? 'OK  ' : 'FAIL';
        const branchFloor = row.branches === null ? 'n/a' : `${row.branches}%`;
        console.log(`  ${status}  lines ${pad(pct(row.measuredLines), 6)} (floor ${row.lines}%)  branches ${pad(pct(row.measuredBranches), 6)} (floor ${branchFloor})  ${row.file}`);
    }

    console.log('\nNot gated (UI / mountless modules; reported so the gap stays visible):');
    for (const entry of REPORT_ONLY) {
        const record = records.get(entry.file);
        const lines = record ? percentOf(record.linesHit, record.linesFound) : null;
        const branches = record ? percentOf(record.branchesHit, record.branchesFound) : null;
        console.log(`  lines ${pad(pct(lines), 6)} branches ${pad(pct(branches), 6)}  ${entry.file} — ${entry.why}`);
    }

    if (failures.length) {
        console.error(`\n[coverage-floors] FAIL: ${failures.length} of ${FLOORS.length} critical module(s) below floor or missing from the report.`);
        process.exit(1);
    }
    console.log(`\n[coverage-floors] OK: ${FLOORS.length} critical modules hold their floors; ${REPORT_ONLY.length} uncovered modules reported, not gated.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
