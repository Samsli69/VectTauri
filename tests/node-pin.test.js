/**
 * Phase 0 base lock: Node 24 is pinned for local runs and CI, the coverage report runs the per-file
 * floors after the global thresholds, the production dependency audit runs before tests, and both RP
 * browser replays are wired (Chromium required; WebKitGTK experimental until it is green on the
 * runner). Also checks the floors script itself: critical modules are gated, the uncovered UI files
 * are reported and never gated, and a synthetic lcov passes or fails where it should.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FLOORS, REPORT_ONLY, evaluateFloors, parseLcov } from '../tools/check-coverage-floors.mjs';

const read = (relativePath) => readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');
const packageJson = JSON.parse(read('package.json'));
const workflow = read('.github/workflows/phase0-ci.yml');
const gitignore = read('.gitignore');

/** One representative module for each critical area the floors must gate. */
const GATED_REPRESENTATIVES = [
    'src/features/eventbase/eventbase-retrieval.js',
    'src/features/eventbase/eventbase-deleted-messages-core.js',
    'src/features/keyword-search/bm25-scorer.js',
    'src/shared/scene-budget-core.js',
    'src/features/vector-backend/builtin-store.js',
    'src/features/vector-backend/builtin-qdrant.js',
    'src/features/collections/collection-import-core.js',
    'src/features/llm-provider/model-spending.js',
    'src/shared/timed-run.js',
    'src/shared/call-queue.js',
    'src/features/recall-lab/recall-lab-core.js',
    'src/features/recall-lab/recall-lab-runner.js',
];

describe('Node 24 is pinned and carried by the tooling', () => {
    it('.nvmrc asks for Node 24, engines requires >=24, and the licence matches LICENSE (AGPL-3.0)', () => {
        expect(read('.nvmrc').trim()).toBe('24');
        expect(packageJson.engines?.node).toBe('>=24');
        expect(packageJson.license).toBe('AGPL-3.0-only');
    });

    it('test:coverage applies the global thresholds and then the per-file floors', () => {
        expect(packageJson.scripts['check:coverage-floors']).toBe('node tools/check-coverage-floors.mjs');
        expect(packageJson.scripts['test:coverage']).toMatch(/^vitest run --coverage\s*&&\s*npm run check:coverage-floors$/);
    });

    it('the generated coverage report is git-ignored', () => {
        expect(gitignore).toMatch(/^coverage\/$/m);
    });
});

describe('CI runs the production audit, the coverage floors and both RP replays', () => {
    it('pins Node 24 on every job that sets it up', () => {
        const versions = [...workflow.matchAll(/node-version:\s*'([^']+)'/g)].map(match => match[1]);
        expect(versions.length).toBeGreaterThanOrEqual(2);
        expect(new Set(versions)).toEqual(new Set(['24']));
    });

    it('audits production dependencies and runs the coverage command that includes the floors', () => {
        expect(workflow).toMatch(/npm audit --omit=dev --audit-level=high/);
        expect(workflow).toContain('npm run test:coverage');
        expect(workflow).toContain('npm run test:rp:chromium');
    });

    it('runs the WebKitGTK replay headless through xvfb-run (experimental, non-blocking)', () => {
        expect(workflow).toContain('xvfb-run -a');
        expect(workflow).toContain('npm run test:rp:webkit');
        expect(workflow).toMatch(/gir1\.2-webkit2-4\.1/);
        // The headless path has not been validated on the runner yet: it must not fail the workflow.
        const webkitJob = workflow.slice(workflow.indexOf('webkit-replay:'));
        expect(webkitJob).toMatch(/continue-on-error:\s*true/);
    });
});

describe('per-file coverage floors', () => {
    it('gate the critical modules, report the uncovered UI files, and never gate settings-panel.js', () => {
        const gated = FLOORS.map(floor => floor.file);
        expect(new Set(gated).size).toBe(gated.length);
        expect(gated.length).toBeGreaterThanOrEqual(30);
        for (const file of GATED_REPRESENTATIVES) expect(gated, file).toContain(file);

        const reported = REPORT_ONLY.map(entry => entry.file);
        expect(reported).toContain('src/features/settings-panel/settings-panel.js');
        expect(gated).not.toContain('src/features/settings-panel/settings-panel.js');
        expect(gated.filter(file => reported.includes(file))).toEqual([]);

        for (const floor of FLOORS) {
            expect(floor.lines, floor.file).toBeGreaterThanOrEqual(0);
            expect(floor.lines, floor.file).toBeLessThanOrEqual(100);
            if (floor.branches !== null) {
                expect(floor.branches, floor.file).toBeGreaterThanOrEqual(0);
                expect(floor.branches, floor.file).toBeLessThanOrEqual(100);
            }
        }
    });

    it('parses lcov records, normalising ./ and absolute SF paths to repo-relative ones', () => {
        const records = parseLcov([
            'SF:./src/features/keyword-search/bm25-scorer.js',
            'LF:10',
            'LH:8',
            'BRF:10',
            'BRH:7',
            'FNF:4',
            'FNH:3',
            'end_of_record',
        ].join('\n'));
        expect(records.get('src/features/keyword-search/bm25-scorer.js')).toMatchObject({
            linesFound: 10,
            linesHit: 8,
            branchesFound: 10,
            branchesHit: 7,
            functionsFound: 4,
            functionsHit: 3,
        });
    });

    it('passes at the floor, fails under it or when the file vanishes, and skips a null branch floor', () => {
        const records = parseLcov([
            'SF:src/features/keyword-search/bm25-scorer.js',
            'LF:10', 'LH:8', 'BRF:10', 'BRH:7', 'end_of_record',
            'SF:src/shared/retrieval-budget.js',
            'LF:10', 'LH:5', 'BRF:10', 'BRH:10', 'end_of_record',
            'SF:src/features/vector-backend/builtin-transport.js',
            'LF:16', 'LH:2', 'BRF:16', 'BRH:0', 'end_of_record',
        ].join('\n'));
        const floors = [
            { file: 'src/features/keyword-search/bm25-scorer.js', lines: 80, branches: 70 },
            { file: 'src/shared/retrieval-budget.js', lines: 70, branches: 70 },
            { file: 'src/features/vector-backend/builtin-transport.js', lines: 10, branches: null },
            { file: 'src/shared/missing-from-report.js', lines: 10, branches: 10 },
        ];
        const [pass, underLineFloor, noBranchFloor, missing] = evaluateFloors(records, floors);
        expect(pass).toMatchObject({ ok: true, lineOk: true, branchOk: true });
        expect(pass.measuredLines).toBeCloseTo(80, 5);
        expect(pass.measuredBranches).toBeCloseTo(70, 5);
        expect(underLineFloor).toMatchObject({ ok: false, lineOk: false, branchOk: true });
        expect(noBranchFloor).toMatchObject({ ok: true, branchOk: true });
        expect(noBranchFloor.measuredBranches).toBe(0);
        expect(missing.ok).toBeUndefined();
        expect(missing.error).toMatch(/missing from the lcov report/);
    });
});
