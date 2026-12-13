import { beforeEach, expect, it, vi } from 'vitest';
import { chatBookNames, selectionInUseHere } from '../src/features/lorebase/lorebase-chat-books.js';
import { loadWorldInfo } from '../src/sillytavern/world-info.js';
import { loreHealth } from '../src/features/lorebase/lorebase-health.js';

vi.mock('../src/sillytavern/world-info.js', () => ({ loadWorldInfo: vi.fn() }));
vi.mock('../src/features/lorebase/lorebase-chat-books.js', () => ({ chatBookNames: vi.fn(), selectionInUseHere: vi.fn() }));

const report = async () => Object.fromEntries((await loreHealth()).map(({ text, name }) => [text, name]));
const entry = (uid, content, extra = {}) => ({ uid, comment: 'Harbor', content, ...extra });

beforeEach(() => {
    vi.resetAllMocks();
    chatBookNames.mockReturnValue(['First', 'Second', 'First']);
    selectionInUseHere.mockImplementation(name => name === 'First' ? { selectedEntries: ['0-2', '99'] } : null);
});

it('counts active selections, stale ids, manual review, recommendations and repeated bodies across chat books', async () => {
    const first = { entries: {
        0: entry(0, 'Private harbor lore.'),
        1: entry(1, 'Other lore', { disable: true }),
        2: entry(2, 'Only on cue', { keysecondary: ['dawn'] }),
        3: entry(3, 'A busy harbor full of ferries. '.repeat(400)),
    } };
    const copy = structuredClone(first);
    loadWorldInfo.mockResolvedValueOnce(first).mockResolvedValueOnce({ entries: {
        0: entry(0, ' Private harbor lore. '), 1: entry(1, 'A gate', { constant: true }), 2: entry(2, ''),
    } });
    const data = await report();
    expect(data).toMatchObject({
        'Lorebooks read': '2 / 2', 'Entries': '7', 'Selected here': '3', 'Selected but disabled or ineligible': '1',
        'Missing selected entries': '1', 'Selected entries to review': '1', 'Suggested additions': '1',
        'Disabled entries': '1', 'Long entries (≈ 1,000+ tokens)': '1', 'Duplicate bodies beyond the first copy': '1',
    });
    expect(JSON.stringify(data)).not.toContain('Private');
    expect(first).toEqual(copy);
    expect(loadWorldInfo).toHaveBeenCalledTimes(2);
});

it('keeps counting after an unavailable or malformed book without showing host errors', async () => {
    chatBookNames.mockReturnValue(['First', 'Second', 'Third']);
    loadWorldInfo.mockRejectedValueOnce(new Error('Private')).mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ entries: { 0: entry(0, 'Working book') } });
    const data = await report();
    expect(data).toMatchObject({ 'Lorebooks read': '1 / 3', 'Unread books excluded': '2', 'Entries': '1' });
    expect(JSON.stringify(data)).not.toContain('Private');
});

it('handles no active chat or no linked books without any reads', async () => {
    chatBookNames.mockImplementationOnce(() => { throw new Error('Unavailable'); }).mockReturnValueOnce([]);
    expect((await report()).Lorebooks).toContain('Could not list');
    expect((await report()).Lorebooks).toContain('No books');
    expect(loadWorldInfo).not.toHaveBeenCalled();
});
