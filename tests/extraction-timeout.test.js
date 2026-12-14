import { describe, it, expect } from 'vitest';
import { extractionTimeoutMs } from '../src/shared/extraction-timeout.js';

describe('adaptive timeout', () => {
    const route = { provider: 'custom', model: 'extractor' };
    const slow = { ...route, feature: 'eventbase', durationMs: 250000, outcome: 'ok' };
    const settings = { eventbase_timeout_ms: 65000, eventbase_adaptive_timeout_cap_ms: 180000 };

    it('respects the configured floor, optional ceiling and hard cap', () => {
        expect(extractionTimeoutMs({}, route, [slow])).toBe(60000);
        expect(extractionTimeoutMs(settings, route, [])).toBe(65000);
        expect(extractionTimeoutMs(settings, route, [slow])).toBe(180000);
        expect(extractionTimeoutMs({ ...settings, eventbase_adaptive_timeout_cap_ms: 10000 }, route, [slow])).toBe(65000);
        expect(extractionTimeoutMs({ ...settings, eventbase_adaptive_timeout_cap_ms: 500000 }, route, [slow])).toBe(300000);
    });

    it('forgets slow calls after eight successful or timed-out calls and ignores dissimilar traffic', () => {
        const history = [slow, ...Array(8).fill({ ...slow, durationMs: 10000 }), { ...slow, model: 'rp' },
            { ...slow, provider: 'other' }, { ...slow, outcome: 'cancelled' },
            { ...slow, outcome: 'failed' }, { ...slow, feature: 'lorebase' }];
        expect(extractionTimeoutMs(settings, route, history)).toBe(65000);
        history.push({ ...slow, outcome: 'timed-out', durationMs: 72000 });
        expect(extractionTimeoutMs(settings, route, history)).toBe(108000);
    });
});
