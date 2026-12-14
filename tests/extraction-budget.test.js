import { it, expect, vi } from 'vitest';
import { planPromptParts, extractionLimits } from '../src/shared/extraction-budget.js';
import { extractionModelDetails } from '../src/shared/extraction-model.js';

it('keeps output separate from the automatic or explicit extraction context', () => {
    const settings = { _extractionContext: 1000000, eventbase_max_tokens: 8192, max_context: 65536 };
    expect(extractionLimits(settings).target).toBe(991808);
    expect(extractionLimits({ ...settings, eventbase_context_tokens: 65536 }).target).toBe(57344);
    expect(extractionLimits({ ...settings, eventbase_input_tokens: 16000 }).target).toBe(16000);
    expect(extractionLimits({ max_context: 65536 }).target).toBe(Infinity);
});

it('packs contiguous parts and keeps one oversize message whole', async () => {
    const sizes = [4, 3, 5, 6, 9, 2, 1];
    const parts = await planPromptParts(sizes.length, { eventbase_input_tokens: 8 },
        (i, j) => sizes.slice(i, j + 1), async rows => rows.reduce((a, b) => a + b));
    expect(parts.map(p => [p.start, p.end, p.inputTokens])).toEqual([[0, 1, 7], [2, 2, 5], [3, 3, 6], [4, 4, 9], [5, 6, 3]]);
    expect(parts[3]).toMatchObject({ oversize: true, exceedsContext: false });
});

it('marks fallback estimates and stops cancelled counts', async () => {
    const fail = vi.fn().mockRejectedValue(new Error('offline'));
    expect(await planPromptParts(2, {}, () => '世界', fail)).toMatchObject([{ estimated: true, inputTokens: 2 }]);
    const controller = new AbortController();
    controller.abort();
    await expect(planPromptParts(2, {}, () => '', fail, controller.signal)).rejects.toThrow();
    expect(fail).toHaveBeenCalledTimes(1);
});

it('uses only exact catalogue matches, converts per-token prices and checks request flags', () => {
    const row = { id: 'm', context_length: 1000000, pricing: { prompt: '0.000002', completion: '0.000004' },
        supported_parameters: ['max_completion_tokens'], top_provider: { max_completion_tokens: 1000 } };
    const request = { model: 'm', catalogue: [row], source: 'openrouter', maxTokens: 2048,
        style: { reasoningEffort: 'none', sendTemperature: true, tokenLimitParameter: 'max_tokens' } };
    const info = extractionModelDetails(request);
    expect(info).toMatchObject({ context: 1000000, inputPrice: 2, outputPrice: 4, effort: 'none' });
    expect(info.warnings.join(' ')).toMatch(/1000.*Reasoning.*Temperature.*max_completion_tokens.*2048/);
    expect(extractionModelDetails({ ...request, model: 'missing' })).toMatchObject({ context: null, inputPrice: null });
    expect(extractionModelDetails({ ...request, source: 'custom' }).inputPrice).toBeNull();
});
