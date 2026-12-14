/**
 * Model-picker fetches and option rendering in settings-panel.js.
 *
 * Static source tests (the pattern bm25-scorer.test.js and the dead-code
 * contract use): the panel's click handlers have no DOM mount seam — importing
 * settings-panel.js pulls the whole SillyTavern host graph, and the existing
 * panel tests mock the panel instead of mounting it — so the timeout and
 * escaping contracts are asserted on the source the handlers run.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(path.join(root, 'src/features/settings-panel/settings-panel.js'), 'utf8');

describe('model-picker fetches are time-bounded', () => {
    it('bounds every OpenRouter model-list fetch (summarize picker and both embedding-picker fetches)', () => {
        const lines = source.split('\n').filter(line => line.includes("fetch('https://openrouter.ai/api/v1/models"));
        expect(lines.length).toBe(3);
        for (const line of lines) {
            expect(line, line.trim()).toContain('signal: AbortSignal.timeout(15_000)');
        }
    });

    it('bounds the vLLM status fetch through a 15s signal', () => {
        const start = source.indexOf("fetch('/api/backends/chat-completions/status'");
        expect(start).toBeGreaterThan(-1);
        expect(source.slice(start, start + 400)).toContain('signal: AbortSignal.timeout(15_000)');
    });
});

describe('embedding-picker option rendering is shared and attribute-escaped', () => {
    it('builds the toggle label in one place only', () => {
        expect(source.match(/Showing all models/g) || []).toHaveLength(1);
        expect(source.match(/Showing embedding models/g) || []).toHaveLength(1);
    });

    it('renders through one shared helper used by the click and toggle handlers', () => {
        expect(source).toMatch(/const renderOpenRouterModelOptions = \(/);
        // Call sites: both click-handler branches and the "__toggle__" change handler.
        expect(source.match(/renderOpenRouterModelOptions\(/g) || []).toHaveLength(3);
    });

    it('escapes option values as attributes instead of text-node HTML', () => {
        expect(source).toContain("from '../../shared/html-escape.js'");
        expect(source).toContain('escapeHtmlAttribute(m.id)');
        expect(source).not.toContain("$('<div>').text(m.id)");
        expect(source).not.toContain("$('<div>').text(m.label)");
    });
});
