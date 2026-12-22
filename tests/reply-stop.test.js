/**
 * The signal a reply's memory steps end on when the user presses Stop (src/shared/reply-stop.js): it aborts on
 * SillyTavern's stop event while the reply is the last generation, not on the Stop of a quiet generation started since,
 * and hears nothing once the reply's steps are done.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ listeners: new Map() }));
vi.mock('../src/sillytavern/events.js', () => ({
    event_types: { GENERATION_AFTER_COMMANDS: 'after_commands', GENERATION_STOPPED: 'generation_stopped' },
    eventSource: {
        on: (name, handler) => host.listeners.set(name, [...(host.listeners.get(name) ?? []), handler]),
        removeListener: (name, handler) => host.listeners.set(name, (host.listeners.get(name) ?? []).filter(each => each !== handler)),
    },
}));

const { followGenerations } = await import('../src/shared/last-generation.js');
const { untilReplyStopped } = await import('../src/shared/reply-stop.js');
const emit = (name, ...args) => { for (const handler of host.listeners.get(name) ?? []) handler(...args); };

beforeEach(() => {
    host.listeners.clear();
    followGenerations();
    emit('after_commands', 'normal', {}, false);
});

describe("the reply's Stop", () => {
    it("aborts the steps' signal on Stop", async () => {
        const isStopped = await untilReplyStopped(async signal => {
            expect(signal.aborted).toBe(false);
            emit('generation_stopped');
            return signal.aborted;
        });
        expect(isStopped).toBe(true);
    });

    it('is not the Stop of a quiet generation started since', async () => {
        expect(await untilReplyStopped(async signal => {
            emit('after_commands', 'quiet', {}, false);
            emit('generation_stopped');
            return signal.aborted;
        })).toBe(false);
    });

    it('stops listening once the steps are done, failed ones too', async () => {
        await untilReplyStopped(async () => {});
        await expect(untilReplyStopped(async () => { throw new Error('no memory'); })).rejects.toThrow('no memory');
        expect(host.listeners.get('generation_stopped') ?? []).toEqual([]);
    });
});
