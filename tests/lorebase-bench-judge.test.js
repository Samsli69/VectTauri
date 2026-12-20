/**
 * The LoreBase bench's judge call (src/features/lorebase/lorebase-bench-judge.js): its time limit, which leaves room to
 * read up to 30 whole entries, and the Stop signal it passes on.
 */
import { describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => []);
vi.mock('../src/features/lorebase/lorebase-connection.js', () => ({
    askTextOnLoreBase: (connection, options) => {
        calls.push(options);
        return async () => '{"verdicts":[{"number":1,"needed":true,"why":"Asked."}]}';
    },
}));

const { judgeScene } = await import('../src/features/lorebase/lorebase-bench-judge.js');
const { KEYS_CALL_TIMEOUT_MS } = await import('../src/features/lorebase/lorebase-keys-core.js');

describe('judgeScene', () => {
    it('gives the judge as long as a keys call, passes Stop on, and reads its answer', async () => {
        const controller = new AbortController();
        const answer = await judgeScene({ connection: { ok: true }, sceneText: 'Wren: Who keeps the lamp?', candidates: [{ title: 'Lamp', text: 'It burns.' }], signal: controller.signal });
        expect(calls[0]).toMatchObject({ timeoutMs: KEYS_CALL_TIMEOUT_MS, signal: controller.signal });
        expect(answer.verdicts.get(1)).toEqual({ needed: true, why: 'Asked.' });
    });
});
