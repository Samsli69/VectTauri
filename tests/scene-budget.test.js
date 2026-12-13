import { describe, it, expect, beforeEach, vi } from 'vitest';
vi.mock('../src/sillytavern/log.js', () => ({ log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
import { indexCollectionEvents, forgetIndexedEvents } from '../src/features/eventbase/eventbase-subject-index.js';
import { hashSourceMessage } from '../src/features/eventbase/eventbase-message-hash.js';
import { readSceneSignals } from '../src/features/eventbase/scene-budget.js';

const say = (name, mes, is_user = false) => ({ name, mes, is_user, is_system: false });

/** A chat of `count` filler messages between the narrator and the player. */
function chat(count) {
    return Array.from({ length: count }, (_, i) => (i % 2 ? say('Narrator', `The road goes on, part ${i}.`) : say('Ray', `I keep walking, step ${i}.`, true)));
}

/** An event recorded from messages start..end of `messages`, with the source fields branch checks read. */
function recorded(messages, event_id, start, end, extra) {
    const ids = Array.from({ length: end - start + 1 }, (_, i) => start + i);
    return {
        event_id, event_type: 'dialogue', characters: ['Elena'], source_window_start: start, source_window_end: end,
        source_message_ids: ids, source_message_hashes: ids.map(i => hashSourceMessage(messages[i])), ...extra,
    };
}

const read = (messages, extra = {}) => readSceneSignals({ messages, collectionId: 'chat', personaNames: ['Ray'], merges: {}, ...extra });

describe('scene signals', () => {
    beforeEach(() => forgetIndexedEvents('chat', null));

    it('hears a recall in one explicit story date', () => {
        const messages = [...chat(4), say('Ray', 'What happened on 1577-08-17?', true)];
        indexCollectionEvents('chat', [recorded(messages, 'a', 0, 1)]);
        expect(read(messages).recall).toBe(true);
        messages[4] = say('Ray', 'Between 1577-08-17 and 1577-08-19, who left?', true);
        expect(read(messages).recall).toBe(false);
    });

    it('hears a recall in an open thread named by the player, not in a closed one', () => {
        const messages = [...chat(6), say('Ray', 'Elena, about the debt to Marc — pay it now.', true)];
        indexCollectionEvents('chat', [recorded(messages, 'a', 0, 1, { open_threads: ['The debt to Marc'] })]);
        expect(read(messages).recall).toBe(true);
        indexCollectionEvents('chat', [
            recorded(messages, 'a', 0, 1, { open_threads: ['The debt to Marc'] }),
            recorded(messages, 'b', 2, 3, { resolved_threads: ['The debt to Marc'] }),
        ]);
        expect(read(messages).recall).toBe(false);
    });

    it('sees a known character come back after twenty messages away', () => {
        const messages = [say('Narrator', 'Mira waves goodbye.'), ...chat(29), say('Narrator', 'The door opens: Mira is back.')];
        indexCollectionEvents('chat', [recorded(messages, 'a', 0, 1, { characters: ['Mira'] })]);
        expect(read(messages).returning).toEqual(['Mira']);
    });

    it('does not call a name back in a short chat', () => {
        const messages = [say('Narrator', 'Mira waves goodbye.'), ...chat(8), say('Narrator', 'Mira is back.')];
        indexCollectionEvents('chat', [recorded(messages, 'a', 0, 1, { characters: ['Mira'] })]);
        expect(read(messages).returning).toEqual([]);
    });

    it('never counts the player persona as returning', () => {
        const messages = [...chat(30).map(m => ({ ...m, mes: 'Silence.', name: 'Narrator', is_user: false })), say('Narrator', 'Ray looks up.')];
        indexCollectionEvents('chat', [recorded(messages, 'a', 0, 1, { characters: ['Ray'] })]);
        expect(read(messages).returning).toEqual([]);
    });

    it('sees a known place other than where the last event happened', () => {
        const messages = [...chat(6), say('Narrator', 'They reach the Harbor Inn at dusk.')];
        indexCollectionEvents('chat', [
            recorded(messages, 'a', 0, 1, { locations: ['Harbor Inn'] }),
            recorded(messages, 'b', 4, 5, { locations: ['Vell'] }),
        ]);
        expect(read(messages).newPlace).toBe('Harbor Inn');
        messages[6] = say('Narrator', 'They linger in Vell.');
        expect(read(messages).newPlace).toBeNull();
    });

    it('gives no signal without a collection or an index', () => {
        const messages = chat(4);
        expect(read(messages, { collectionId: null })).toEqual({ recall: false, returning: [], newPlace: null });
        expect(read(messages, { collectionId: 'missing' })).toEqual({ recall: false, returning: [], newPlace: null });
    });
});
