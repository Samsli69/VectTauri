/**
 * The chat's bench labels written from a tester report (src/features/lorebase/lorebase-bench-labels.js): the label is
 * stored in chat metadata, and a cap that leaves entries or older labels out warns the user instead of staying silent.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ scenes: [], save: null }));

vi.mock('../src/sillytavern/chat.js', () => ({
    getContext: () => ({ chatMetadata: { vectfox_lorebase_bench_labels: host.scenes } }),
    getCurrentChatId: () => 'chat-a',
    saveChatMetadataField: vi.fn(async (key, value) => {
        host.scenes = value;
        host.save?.(key, value);
    }),
}));
vi.mock('../src/shared/toast.js', () => ({ toast: { warning: vi.fn() } }));

const { toast } = await import('../src/shared/toast.js');
const { labelReportForBench, testerLabelsHere } = await import('../src/features/lorebase/lorebase-bench-labels.js');

const pick = uid => ({ bookName: 'book', uid, title: `Entry ${uid}`, isSent: uid % 2 === 0 });
const report = (count, sceneIndex = 10) => ({
    sceneIndex,
    lastUserMessage: 'Where is the key?',
    failure: null,
    picks: Array.from({ length: count }, (_, i) => pick(i + 1)),
    skipped: [],
});

beforeEach(() => {
    host.scenes = [];
    vi.clearAllMocks();
});

describe('Label for the bench', () => {
    it('keeps a scene under the caps without warning and reads it back for the bench', async () => {
        expect(await labelReportForBench(report(3))).toBe(1);
        expect(toast.warning).not.toHaveBeenCalled();
        expect(host.save).toBeNull();
        const labels = testerLabelsHere();
        expect(labels.chatId).toBe('chat-a');
        expect(labels.entries.map(entry => entry.uid)).toEqual([1, 2, 3]);
        expect(labels.scenes[0].candidates.filter(candidate => candidate.isChecked).map(candidate => candidate.uid)).toEqual([2]);
    });

    it('keeps the picks first and warns when entries over 50 are left out', async () => {
        expect(await labelReportForBench(report(60))).toBe(1);
        const stored = host.scenes[0];
        expect(stored.entries).toHaveLength(50);
        expect(stored.entriesOmitted).toBe(10);
        expect(toast.warning).toHaveBeenCalledWith(
            expect.stringMatching(/left out|cap|50/),
            'VectFox — LoreBase bench',
            expect.objectContaining({ timeOut: 15000 }),
        );
    });
});
