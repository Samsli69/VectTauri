import { describe, expect, it, vi } from 'vitest';
import { semanticReport } from '../src/shared/rp-semantic.js';

const summary = 'Sienna inhabits Valoria.';
const line = 'Sienna vit à Valoria.';
const settings = { embedding_provider: 'configured' };

describe('semantic diagnostics', () => {
    it('reports the strongest cosine by event rank and World Info line without returning text', async () => {
        const embed = vi.fn(async () => [[4, 0], [0, -3], [3, 1], [1, 0]]);
        const world = ['<VectLorebook>', 'An earlier passage.', '', line, '</VectLorebook>'].join('\n');
        const result = await semanticReport(['', summary, 'Unrelated memory.'], world, settings, embed);
        expect(embed).toHaveBeenCalledOnce();
        expect(embed).toHaveBeenCalledWith([summary, 'Unrelated memory.', 'An earlier passage.', line], settings, { signal: expect.any(AbortSignal) });
        expect(result).toEqual([{ text: 'Event #2 · World Info line 4', name: 'Cosine 1.000 · review' }]);
    });

    it('skips missing input, markup, overlong statements and identical-only samples before sending', async () => {
        const embed = vi.fn();
        for (const world of [null, '', '<LorebookName>', '界'.repeat(200), '{{macroName}}', summary]) {
            await semanticReport([summary], world, settings, embed);
        }
        await semanticReport([], line, settings, embed);
        expect(embed).not.toHaveBeenCalled();
    });

    it('bounds embedding work and removes duplicate text from the request', async () => {
        const summaries = Array.from({ length: 64 }, (_, i) => `An event numbered ${i}.`);
        const world = Array.from({ length: 256 }, (_, i) => `Lore passage ${i}.`).join('\n');
        const embed = vi.fn(async texts => texts.map((_, i) => i < 8 ? [1, 0] : [0, 1]));
        const result = await semanticReport(summaries, world, settings, embed);
        expect(embed.mock.calls[0][0]).toHaveLength(24);
        expect(result[0].name).toContain('No other passage');
        await semanticReport([summary, summary], line + '\n' + line, settings, embed);
        expect(embed.mock.calls[1][0]).toEqual([summary, line]);
    });

    it('does not expose failed provider payloads or score malformed vectors', async () => {
        for (const vectors of [[[1]], [[0], [1]], [[1, 0], [1]], [[1], [NaN]]]) {
            const result = await semanticReport([summary], line, settings, async () => vectors);
            expect(result[0].name).toMatch(/Incomplete|Incompatible/);
        }
        const result = await semanticReport([summary], line, settings, async () => { throw new Error(summary); });
        expect(result[0].name).toContain('Embedding failed');
        expect(JSON.stringify(result)).not.toContain('Sienna');
    });

    it('cancels the request and ignores a late result when the dialog is closed', async () => {
        const controller = new AbortController();
        const embed = vi.fn(() => new Promise(() => {}));
        const task = semanticReport([summary], line, settings, embed, { signal: controller.signal });
        controller.abort();
        expect(await task).toEqual([]);
        expect(embed.mock.calls[0][2].signal.aborted).toBe(true);
        await semanticReport([summary], line, settings, embed, { signal: controller.signal });
        expect(embed).toHaveBeenCalledOnce();
    });

    it('ends a stalled comparison even if the request ignores its signal', async () => {
        vi.useFakeTimers();
        try {
            const task = semanticReport([summary], line, settings, () => new Promise(() => {}));
            await vi.runAllTimersAsync();
            expect((await task)[0].name).toContain('Time limit');
        } finally {
            vi.useRealTimers();
        }
    });
});
