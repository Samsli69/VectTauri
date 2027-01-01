import { describe, it, expect } from 'vitest';
import { extractionTimeoutMs, isExtractionTimeout } from '../src/shared/extraction-timeout.js';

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

describe('telling a host timeout from a caller cancellation', () => {
    const hostAbort = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });

    it('treats the host\'s AbortError and a TimeoutError as a request deadline', () => {
        expect(isExtractionTimeout(hostAbort)).toBe(true);
        expect(isExtractionTimeout(Object.assign(new Error('signal timed out'), { name: 'TimeoutError' }))).toBe(true);
        expect(isExtractionTimeout({ name: 'Error', message: 'request timed out' })).toBe(true);
        expect(isExtractionTimeout(new Error('HTTP 500 Internal Server Error'))).toBe(false);
    });

    it('never calls an aborted caller signal a timeout', () => {
        const caller = new AbortController();
        caller.abort(hostAbort);
        expect(isExtractionTimeout(hostAbort, caller.signal)).toBe(false);
        expect(isExtractionTimeout(new Error('request timed out'), caller.signal)).toBe(false);
        expect(isExtractionTimeout(hostAbort, new AbortController().signal)).toBe(true);
        expect(isExtractionTimeout(hostAbort, null)).toBe(true);
    });
});
