/**
 * VectTauri's toasts go through src/shared/toast.js so outside text (a lorebook
 * name, a server error) is shown as text, never as HTML — stock toastr renders
 * the message as HTML unless its escapeHtml option is on, and VectTauri does
 * not set that global (other extensions share the page). The wrapper only
 * neutralizes &, < and > in message and title, and only when the host toastr
 * is not already escaping.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { toast } from '../src/shared/toast.js';
import { codeOnly, jsFilesUnder, relativePath } from './code-scan.mjs';

let fake;
beforeEach(() => {
    fake = { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() };
    vi.stubGlobal('toastr', fake);
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('toast wrapper', () => {
    it('neutralizes HTML metacharacters in message and title', () => {
        toast.error('<img src=x onerror="alert(1)"> failed', 'Book <b>name</b>');
        expect(fake.error).toHaveBeenCalledWith(
            '&lt;img src=x onerror="alert(1)"&gt; failed',
            'Book &lt;b&gt;name&lt;/b&gt;',
        );
    });

    it('escapes ampersands first, so existing entities stay literal', () => {
        toast.info('a &lt; b & c', 'T');
        expect(fake.info).toHaveBeenCalledWith('a &amp;lt; b &amp; c', 'T');
    });

    it('leaves quotes, apostrophes and slashes alone (they are safe in element text)', () => {
        toast.warning(`Qdrant's "/data" isn't ready`, 'VectFox — Qdrant\'s data');
        expect(fake.warning).toHaveBeenCalledWith(`Qdrant's "/data" isn't ready`, 'VectFox — Qdrant\'s data');
    });

    it('does not escape when the host toastr already escapes (escapeHtml on)', () => {
        fake.options = { escapeHtml: true };
        toast.error('<b>raw</b>', 'T');
        expect(fake.error).toHaveBeenCalledWith('<b>raw</b>', 'T');
    });

    it('passes caller options through unchanged, and keeps arity when none are given', () => {
        toast.error('boom', 'T', { timeOut: 0 });
        expect(fake.error).toHaveBeenCalledWith('boom', 'T', { timeOut: 0 });
        toast.info('one arg only');
        expect(fake.info).toHaveBeenCalledTimes(1);
        expect(fake.info.mock.calls[0]).toHaveLength(1);
    });

    it('does nothing (and does not throw) when toastr is absent', () => {
        vi.unstubAllGlobals();
        expect(() => toast.error('boom', 'T')).not.toThrow();
    });
});

describe('direct toastr calls', () => {
    const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

    it('never appear in src/: every toast goes through the shared wrapper', () => {
        const offenders = [];
        for (const file of jsFilesUnder(SRC)) {
            const relative = relativePath(SRC, file);
            if (relative === 'shared/toast.js') continue;
            codeOnly(readFileSync(file, 'utf8')).split('\n').forEach((line, index) => {
                if (/\btoastr\b/.test(line)) offenders.push(`${relative}:${index + 1}`);
            });
        }
        expect(offenders).toEqual([]);
    });

    it('ignores comments and strings, which may name toastr, and keeps the code that uses it', () => {
        const source = "// toastr.warning('commented out')\nconst text = 'toastr.warning in a string';\n/* globalThis.toastr */\nshowLeftOutLoreToast('done');\n";
        expect(codeOnly(source)).not.toMatch(/\btoastr\b/);
        expect(codeOnly("toastr.warning('raw')\n")).toMatch(/\btoastr\b/);
        expect(codeOnly("globalThis.toastr?.warning('raw')\n")).toMatch(/\btoastr\b/);
    });
});
