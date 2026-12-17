/**
 * Recall Lab's EventBase adapter (src/features/recall-lab/recall-lab-eventbase.js): the
 * preflight refuses a chat with no collection in use or a paused one, one question runs
 * the reply preview without injecting anything, and the preview's events map to event IDs
 * and UTF-8 bytes. Host modules are mocked; the seams are also injectable.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/features/eventbase/index.js', () => ({ collectionInUse: vi.fn(), previewEventBaseRetrieval: vi.fn() }));
vi.mock('../src/sillytavern/chat.js', () => ({ getContext: vi.fn() }));
vi.mock('../src/shared/chat-messages.js', () => ({ chatMessages: vi.fn() }));

const { createEventBaseAdapter } = await import('../src/features/recall-lab/recall-lab-eventbase.js');

const chat = [{ name: 'Ana', mes: 'Bonjour.' }];

describe('createEventBaseAdapter', () => {
    it('refuses a run without a chat, without a collection in use, or with a paused one', () => {
        const noChat = createEventBaseAdapter({ inUse: () => ({ collection: { collectionId: 'c' } }), readChat: () => [] });
        expect(noChat.preflight({})).toEqual({ ok: false, error: 'Open a chat before running Recall Lab.' });

        const noCollection = createEventBaseAdapter({ inUse: () => ({ collection: null }), readChat: () => chat });
        expect(noCollection.preflight({})).toEqual({ ok: false, error: 'This chat has no EventBase collection in use. Lock one in the Database Browser.' });

        const paused = createEventBaseAdapter({
            inUse: () => ({ collection: { collectionId: 'c', isPaused: true } }),
            readChat: () => chat,
        });
        expect(paused.preflight({})).toMatchObject({ ok: false, error: expect.stringContaining('paused') });
    });

    it('reports the collection in use on a ready chat', () => {
        const adapter = createEventBaseAdapter({
            inUse: () => ({ collection: { collectionId: 'col-1', name: 'Chat events', chatUUID: 'uuid-1', isPaused: false } }),
            readChat: () => chat,
        });
        expect(adapter.preflight({})).toEqual({ ok: true, chatId: 'uuid-1', collectionId: 'col-1', collectionName: 'Chat events' });
        expect(adapter.preflight({})).not.toHaveProperty('error');
    });

    it('runs one question through the preview without injecting, mapping events, bytes and failures', async () => {
        const preview = vi.fn(async () => ({
            injectionText: 'The following records describe past story events.\n<events>\nAna took the key.\n</events>',
            events: [
                { event_id: 'ev-1', text: 'Ana took the key.' },
                { _hash: 42, text: 'An event with no id.' },
                { event_id: 7, text: 'A numeric id.' },
                { text: 'No id nor hash.' },
            ],
            failureMessage: '',
        }));
        const readContext = () => ({ maxContext: 8192 });
        const adapter = createEventBaseAdapter({ preview, readChat: () => chat, readContext });
        const result = await adapter.runQuery({ id: 'q1', query: 'Where is the key?' }, { settings: { a: 1 }, contextSize: null });
        expect(preview).toHaveBeenCalledWith({
            chat,
            searchText: 'Where is the key?',
            settings: { a: 1 },
            testMessage: 'Where is the key?',
            isQuiet: true,
            contextSize: 8192,
        });
        expect(result.injectedEventIds).toEqual(['ev-1', '42', '7']);
        expect(result.injectedBytes).toBe(new TextEncoder().encode('The following records describe past story events.\n<events>\nAna took the key.\n</events>').length);
        expect(result.injectionText).toContain('Ana took the key.');
        expect(result.failureMessage).toBe('');
    });

    it('passes an explicit context size over the host one and tolerates empty previews', async () => {
        const preview = vi.fn(async () => ({ injectionText: null, events: [], failureMessage: 'timed out' }));
        const readContext = vi.fn(() => ({ maxContext: 8192 }));
        const adapter = createEventBaseAdapter({ preview, readChat: () => chat, readContext });
        const result = await adapter.runQuery({ query: 'q' }, { settings: {}, contextSize: 32768 });
        expect(preview.mock.calls[0][0].contextSize).toBe(32768);
        expect(readContext).not.toHaveBeenCalled();
        expect(result).toEqual({ injectedEventIds: [], injectedBytes: 0, injectionText: '', failureMessage: 'timed out' });
    });
});
