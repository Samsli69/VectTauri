/**
 * Each model connection's queue (src/features/llm-provider/model-call-queue.js): the saved Rate limit holds on each
 * connection apart, a profile, OpenRouter, or a vLLM or Custom server at its URL, so calls on one never wait for
 * another's; calls no one waits on leave 7 places of the window for the urgent calls of a reply — one turn's whole
 * peak on one connection (3 extraction windows of a batch + router/thread pick/block cut or the planner + LoreBase's
 * pick) — and the limit is read from the saved settings each time a call may start. A fresh install defaults the
 * limit to 60 calls per 60-second window.
 */

import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const savedSettings = vi.hoisted(() => ({ vecttauri: {} }));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: savedSettings }));
vi.mock('../src/sillytavern/log.js', () => ({ log: new Proxy({}, { get: () => () => {} }) }));

const { modelCallQueueOf } = await import('../src/features/llm-provider/model-call-queue.js');

/** Sends calls no one waits on until the queue lets no more start: how many started. */
async function startedOf(queue, count) {
    let started = 0;
    for (let call = 0; call < count; call++) void queue.run(async () => { started++; });
    await vi.advanceTimersByTimeAsync(0);
    return started;
}

beforeEach(() => {
    vi.useFakeTimers();
    savedSettings.vecttauri = { generation_rate_limit_calls: 20, generation_rate_limit_interval: 60 };
});

afterEach(() => vi.useRealTimers());

describe('the queue of a connection', () => {
    it('is one for every call on the same connection, whichever feature sends it', () => {
        expect(modelCallQueueOf({ provider: 'openrouter', model: 'a/model' })).toBe(modelCallQueueOf({ provider: 'OpenRouter', model: 'b/model' }));
        expect(modelCallQueueOf({ provider: 'connection_profile', connectionProfileId: 'p-luna' })).toBe(modelCallQueueOf({ provider: 'connection_profile', connectionProfileId: 'p-luna', model: 'gpt-6-luna' }));
        expect(modelCallQueueOf({ provider: 'vllm', vllmUrl: 'http://127.0.0.1:8000 ' })).toBe(modelCallQueueOf({ provider: 'vllm', vllmUrl: 'http://127.0.0.1:8000' }));
    });

    it('a fresh install defaults to 60 model calls per 60-second window', () => {
        const indexSource = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
        expect(indexSource).toMatch(/generation_rate_limit_calls:\s*60,/);
        expect(indexSource).toMatch(/generation_rate_limit_interval:\s*60,\s*\/\/ seconds/);
    });

    it('is its own for each profile and each server, so a full window on one holds back no call on another', async () => {
        const busy = modelCallQueueOf({ provider: 'connection_profile', connectionProfileId: 'p-busy' });
        // 20 calls a window minus the 7 places kept for a reply's urgent calls (see the derivation below).
        expect(await startedOf(busy, 30)).toBe(13);

        for (const other of [
            modelCallQueueOf({ provider: 'connection_profile', connectionProfileId: 'p-quiet' }),
            modelCallQueueOf({ provider: 'vllm', vllmUrl: 'http://192.168.1.20:8000' }),
        ]) {
            expect(await startedOf(other, 1)).toBe(1);
        }
    });

    it('leaves 7 places of the window to the urgent calls of a reply, which start at once', async () => {
        const queue = modelCallQueueOf({ provider: 'connection_profile', connectionProfileId: 'p-links-pass' });
        expect(await startedOf(queue, 30)).toBe(13);

        // One turn's peak on one connection, derived from the call sites: an extraction batch slices up to
        // parallelWindows windows (3 by default), then StoryArc's router with at most one thread pick and one
        // block cut (the planner alone replaces the router when StoryArc is off), and LoreBase's pick: 3+1+2+1 = 7.
        const turnPeak = [
            'extraction window 1', 'extraction window 2', 'extraction window 3',
            "StoryArc's router", "StoryArc's thread pick", "StoryArc's block cut",
            "LoreBase's pick",
        ];
        const urgent = await Promise.all(turnPeak.map(name => queue.run(async () => name, { isUrgent: true })));
        expect(urgent).toEqual(turnPeak);
    });

    it('reads the saved limit each time a call may start, and limits nothing at 0', async () => {
        savedSettings.vecttauri = { generation_rate_limit_calls: 0, generation_rate_limit_interval: 60 };
        expect(await startedOf(modelCallQueueOf({ provider: 'connection_profile', connectionProfileId: 'p-no-limit' }), 50)).toBe(50);
    });
});
