/**
 * The bench card's Propose keys (src/features/lorebase/lorebase-bench-rewrite.js): the entry as its book holds it,
 * what it has stored now beside what the model writes from the scenes it was missed in, stored only on Save.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const LIGHTHOUSE = { uid: 0, comment: 'Lighthouse of Vell', content: 'The lighthouse stands on the north cliff.' };
vi.mock('../src/sillytavern/world-info.js', () => ({ loadWorldInfo: vi.fn(async () => ({ entries: { 0: LIGHTHOUSE } })) }));
vi.mock('../src/features/lorebase/lorebase-keys.js', () => ({
    readBookKeyRecords: vi.fn(async () => ({ keys: { 0: ['lighthouse'] }, titles: {}, descriptions: { 0: 'The light.' } })),
    rewriteKeys: vi.fn(async () => ({ keys: ['lighthouse', 'the light', 'north cliff'], description: 'The lighthouse of Vell; when the light is asked about.' })),
    saveEditedKeys: vi.fn(async () => {}),
}));

const { rewriteKeys, saveEditedKeys } = await import('../src/features/lorebase/lorebase-keys.js');
const { keepRewrite, proposeRewrite } = await import('../src/features/lorebase/lorebase-bench-rewrite.js');
const scenes = [{ id: 's1', lastUserMessage: 'Is the light on?' }, { id: 's3', lastUserMessage: 'Look north.' }];

beforeEach(() => vi.clearAllMocks());

describe('Propose keys', () => {
    it('asks with what the entry has now and the scenes, and stores nothing', async () => {
        const { signal } = new AbortController();
        const proposal = await proposeRewrite({ book: 'Harbor Atlas', uid: 0, scenes }, { vector_backend: 'qdrant' }, { signal });
        expect(rewriteKeys).toHaveBeenCalledWith(LIGHTHOUSE, { keys: ['lighthouse'], description: 'The light.' }, scenes, { vector_backend: 'qdrant' }, { signal });
        expect(proposal.current).toEqual({ keys: ['lighthouse'], description: 'The light.' });
        expect(proposal.proposed.keys).toEqual(['lighthouse', 'the light', 'north cliff']);
        expect(saveEditedKeys).not.toHaveBeenCalled();
    });

    it('says when the entry is gone from its book', async () => {
        await expect(proposeRewrite({ book: 'Harbor Atlas', uid: 9, scenes }, {})).rejects.toThrow('Entry 9 is no longer in lorebook "Harbor Atlas".');
    });

    it('saves a proposal as the edit dialog does, and refuses one with no key', async () => {
        await keepRewrite('Harbor Atlas', LIGHTHOUSE, { keys: ['lighthouse'], description: 'New.' });
        expect(saveEditedKeys).toHaveBeenCalledWith('Harbor Atlas', LIGHTHOUSE, ['lighthouse'], 'New.');
        await expect(keepRewrite('Harbor Atlas', LIGHTHOUSE, { keys: [], description: '' })).rejects.toThrow('nothing to save');
    });

    it('refuses to save while LoreBase writes, storing nothing', async () => {
        const { setPanelWriting } = await import('../src/features/lorebase/lorebase-writing.js');
        setPanelWriting(true);
        try {
            await expect(keepRewrite('Harbor Atlas', LIGHTHOUSE, { keys: ['lighthouse'], description: 'New.' }))
                .rejects.toThrow('LoreBase is already writing keys or vectors; the progress panel shows them. Wait for it, or press Stop there.');
            expect(saveEditedKeys).not.toHaveBeenCalled();
        } finally {
            setPanelWriting(false);
        }
    });
});
