/**
 * Content dumps belong at log.trace, gated by verbosity (src/sillytavern/log.js: a line's level is chosen by
 * what it holds — the fact at warn/verbose, the content at trace). These three sites once printed chat/LLM
 * content in always-on warn lines; the fact stays, the dump moves. Textual scan: every line carrying one of
 * the dump markers must be a log.trace line.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dumpSites = [
    {
        file: 'src/features/vector-backend/standard.js',
        marker: 'bodyJson.slice(0, 1000)',
        what: 'the oversized insert body dump',
    },
    {
        file: 'src/features/eventbase/eventbase-extractor.js',
        marker: 'Full raw reply',
        what: 'the full raw LLM reply dump',
    },
    {
        file: 'src/features/llm-provider/llm-provider-call.js',
        marker: 'Raw body:',
        what: 'the raw response body dump',
    },
];

describe('content dumps are not logged at warn', () => {
    for (const { file, marker, what } of dumpSites) {
        it(`${what} in ${file} is a trace line, never a warn line`, () => {
            const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
            const markerLines = source.split('\n').filter(line => line.includes(marker));
            expect(markerLines.length, `the ${what} should still exist, at trace`).toBeGreaterThan(0);
            for (const line of markerLines) {
                expect(line, line.trim()).toContain('log.trace(');
                expect(line, line.trim()).not.toContain('log.warn(');
            }
        });
    }
});
