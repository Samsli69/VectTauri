/** The Query Tester's run: EventBase's dry search, then the exact quotes a reply would add to what it found. */
import { expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({
    settings: { eventbase_exact_quotes: true, eventbase_score_threshold: 0.3 },
    search: vi.fn(async () => ({ injectionText: 'A memory.' })),
    quotes: vi.fn(async () => ({ text: 'A quote.', compared: null })),
}));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: { vecttauri: host.settings } }));
vi.mock('../src/shared/chat-messages.js', () => ({ chatMessages: () => [] }));
vi.mock('../src/features/eventbase/index.js', () => ({ previewEventBaseRetrieval: host.search, previewExactQuotes: host.quotes }));

const { runQueryTest } = await import('../src/features/diagnostics/query-tester.js');

it('looks for quotes beside the memory this very search found, and for none with Quote exact words off', async () => {
    expect(await runQueryTest('Où est la clé ?')).toEqual({ eventBase: { injectionText: 'A memory.' }, eventBaseThreshold: 0.3, quotes: { text: 'A quote.', compared: null } });
    expect(host.quotes).toHaveBeenCalledExactlyOnceWith('Où est la clé ?', host.settings, 'A memory.');

    host.settings.eventbase_exact_quotes = false;
    expect((await runQueryTest('Où est la clé ?')).quotes).toBeNull();
    expect(host.quotes).toHaveBeenCalledTimes(1);
});
