import { describe, it, expect, beforeEach, vi } from 'vitest';
vi.mock('../src/sillytavern/log.js', () => ({ log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const host = vi.hoisted(() => ({ report: null, messages: [], inUse: { collection: null } }));
vi.mock('../src/shared/context-report.js', () => ({ contextReport: () => host.report }));
vi.mock('../src/shared/chat-messages.js', () => ({ storyMessages: () => host.messages }));
vi.mock('../src/features/eventbase/eventbase-chat-collections.js', () => ({ collectionInUse: () => host.inUse }));
vi.mock('../src/sillytavern/personas.js', () => ({ accountPersonaNames: () => ['Ray'] }));
vi.mock('../src/features/eventbase/story-arc-entities.js', () => ({ readEntityMerges: () => ({}) }));
vi.mock('../src/sillytavern/prompt-injection.js', () => ({ extension_prompt_types: { IN_PROMPT: 0, IN_CHAT: 1 } }));
import { indexCollectionEvents, forgetIndexedEvents } from '../src/features/eventbase/eventbase-subject-index.js';
import { hashSourceMessage } from '../src/features/eventbase/eventbase-message-hash.js';
import { planSceneBudget, readSceneSignals, withSceneBudget } from '../src/features/eventbase/scene-budget.js';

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
        expect(read(messages)).toMatchObject({ recall: true, recallOf: 'date 1577-08-17' });
        messages[4] = say('Ray', 'Between 1577-08-17 and 1577-08-19, who left?', true);
        expect(read(messages).recall).toBe(false);
    });

    it('hears a recall in an open thread named by the player, not in a closed one', () => {
        const messages = [...chat(6), say('Ray', 'Elena, about the debt to Marc — pay it now.', true)];
        indexCollectionEvents('chat', [recorded(messages, 'a', 0, 1, { open_threads: ['The debt to Marc'] })]);
        expect(read(messages)).toMatchObject({ recall: true, recallOf: 'thread “The debt to Marc”' });
        indexCollectionEvents('chat', [
            recorded(messages, 'a', 0, 1, { open_threads: ['The debt to Marc'] }),
            recorded(messages, 'b', 2, 3, { resolved_threads: ['The debt to Marc'] }),
        ]);
        expect(read(messages).recall).toBe(false);
    });

    it('hears no recall in a bare name or a word hidden inside another', () => {
        const messages = [...chat(6), say('Ray', 'Mira keeps training toward the north.', true)];
        indexCollectionEvents('chat', [recorded(messages, 'a', 0, 1, { characters: ['Mira'], open_threads: ['Mira', 'rain'] })]);
        expect(read(messages).recall).toBe(false);
    });

    it('sees a known character come back after twenty messages away', () => {
        const messages = [say('Narrator', 'Mira waves goodbye.'), ...chat(29), say('Narrator', 'The door opens: Mira is back.')];
        indexCollectionEvents('chat', [recorded(messages, 'a', 0, 1, { characters: ['Mira'] })]);
        expect(read(messages)).toMatchObject({ returning: ['Mira'], away: { Mira: 29 } });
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
        expect(read(messages, { collectionId: null })).toEqual({ recall: false, recallOf: null, returning: [], away: {}, newPlace: null, pair: null });
        expect(read(messages, { collectionId: 'missing' })).toEqual({ recall: false, recallOf: null, returning: [], away: {}, newPlace: null, pair: null });
    });
});

describe('one-on-one scene', () => {
    beforeEach(() => forgetIndexedEvents('chat', null));
    const known = (messages, characters) => indexCollectionEvents('chat', [recorded(messages, 'a', 0, 1, { characters })]);

    it('sees a one-on-one when the narrator names a single known character beside the player', () => {
        const messages = [...chat(4), say('Narrator', 'Mira sits by the fire and smiles.'), say('Ray', 'I sit beside her.', true)];
        known(messages, ['Mira', 'Bo', 'Ray']);
        expect(read(messages).pair).toEqual({ names: ['Ray', 'Mira'], spellings: [['Ray'], ['Mira']] });
    });

    it('sees none when two known characters are there, or none at all', () => {
        const messages = [...chat(4), say('Narrator', 'Mira and Bo walk into the inn.'), say('Ray', 'I follow them.', true)];
        known(messages, ['Mira', 'Bo']);
        expect(read(messages).pair).toBeNull();
        messages[4] = say('Narrator', 'The forest is silent.');
        expect(read(messages).pair).toBeNull();
    });

    it('counts a known character who speaks, but not one named only before the last six messages', () => {
        const spoken = [...chat(4), say('Mira', 'Sit with me.'), say('Ray', 'Gladly.', true)];
        known(spoken, ['Mira']);
        expect(read(spoken).pair?.names).toEqual(['Ray', 'Mira']);
        const earlier = [say('Narrator', 'Mira leaves.'), ...chat(6)];
        known(earlier, ['Mira']);
        expect(read(earlier).pair).toBeNull();
    });

    it('needs the player in the scene, and ignores system messages', () => {
        const narrated = Array.from({ length: 6 }, () => say('Narrator', 'Mira hums a tune.'));
        known(narrated, ['Mira']);
        expect(read(narrated).pair).toBeNull();
        const noted = [...chat(3), say('Narrator', 'Mira smiles.'), { ...say('System', 'Bo joined.'), is_system: true }, say('Ray', 'Hi.', true)];
        known(noted, ['Mira', 'Bo']);
        expect(read(noted).pair?.names).toEqual(['Ray', 'Mira']);
    });

    it('reads a one-word name only where it is written with its capital, not as a common word', () => {
        const messages = [...chat(4), say('Narrator', 'Mira smiles: “I will stay, with hope.”'), say('Ray', 'Then I will too.', true)];
        known(messages, ['Mira', 'Will', 'Hope']);
        expect(read(messages).pair?.names).toEqual(['Ray', 'Mira']);
        messages[4] = say('Narrator', 'Then Will waves from the door, and Mira smiles.');
        expect(read(messages).pair).toBeNull();
    });

    describe('a name the chat also writes as a common word, at the start of a sentence', () => {
        // "will" is a common word in this chat: the player's last message writes it in lower case.
        const scene = narration => {
            const messages = [...chat(4), say('Narrator', narration), say('Ray', 'I will.', true)];
            known(messages, ['Mira', 'Will', 'Hope']);
            return read(messages).pair?.names ?? null;
        };

        it('reads no name in a verb that opens a sentence or a quote', () => {
            expect(scene('Mira smiles. Will you stay? she asks.')).toEqual(['Ray', 'Mira']);
            expect(scene('Mira looks up. “Will you stay?”')).toEqual(['Ray', 'Mira']);
        });

        it('reads a name called, followed by punctuation', () => {
            expect(scene('Will, you come? Mira asks.')).toBeNull();
            expect(scene('« Will, viens ! »')).toEqual(['Ray', 'Will']);
            expect(scene('Will! Wait for me.')).toEqual(['Ray', 'Will']);
            expect(scene('Will’s sword lies on the table.')).toEqual(['Ray', 'Will']);
        });

        it('reads a name with its capital inside a sentence', () => {
            expect(scene('Is that you, Will?')).toEqual(['Ray', 'Will']);
        });

        it('keeps an ordinary name at the start of a sentence, and misses one only the sense tells', () => {
            expect(scene('Mira smiles.')).toEqual(['Ray', 'Mira']);
            // "hope" is not written in lower case here, so Hope is an ordinary name.
            expect(scene('Hope is my daughter.')).toEqual(['Ray', 'Hope']);
            // Once the chat writes "hope" in lower case, the sentence could be either: it is not read as a name.
            const messages = [...chat(4), say('Narrator', 'Hope is my daughter.'), say('Ray', 'There is still hope.', true)];
            known(messages, ['Hope']);
            expect(read(messages).pair).toBeNull();
        });
    });

    it('sees a one-on-one when only the player writes, naming a single known character', () => {
        const messages = [...chat(4), say('Ray', 'Mira, wait for me!', true), say('Ray', 'I run after her.', true)];
        known(messages, ['Mira', 'Bo']);
        expect(read(messages).pair?.names).toEqual(['Ray', 'Mira']);
        messages[4] = say('Ray', 'Nobody answers.', true);
        expect(read(messages).pair).toBeNull();
    });

    it('knows the player by every persona of the account, so events under an earlier one still count', () => {
        const messages = [...chat(4), say('Narrator', 'Mira pours the tea.'), say('Ray', 'Thank you.', true)];
        known(messages, ['Mira']);
        const { pair } = read(messages, { personaNames: ['Ray', 'Raymond'] });
        expect(pair.names).toEqual(['Ray', 'Mira']);
        expect(pair.spellings[0]).toEqual(expect.arrayContaining(['Ray', 'Raymond']));
    });

    it('knows a merged character by any of their names', () => {
        const messages = [...chat(4), say('Narrator', 'Mira Vell pours the tea.'), say('Ray', 'Thank you.', true)];
        known(messages, ['Mira Vell']);
        const { pair } = read(messages, { merges: { Mira: ['Mira Vell'] } });
        expect(pair.names).toEqual(['Ray', 'Mira']);
        expect(pair.spellings[1]).toEqual(expect.arrayContaining(['Mira', 'Mira Vell']));
    });
});

describe('scene budget plan', () => {
    const on = { eventbase_scene_budget: true, position: 0 };
    const report = { total: 40000, history: 12000, blocks: { eventBase: 2000, recap: 1000, pins: null, state: 0, lore: 500 } };
    beforeEach(() => {
        forgetIndexedEvents('chat', null);
        host.report = null;
        host.messages = chat(4);
        host.inUse = { collection: { collectionId: 'chat', registryKey: 'qdrant:chat' } };
        indexCollectionEvents('chat', [recorded(host.messages, 'a', 0, 1)]);
    });

    it('plans nothing while the switch is off or without a window', () => {
        expect(planSceneBudget({ eventbase_scene_budget: false }, 65536)).toBeNull();
        expect(planSceneBudget(on, 0)).toBeNull();
    });

    it.each([
        [8192, 8, 500], [16000, 16, 1000], [32000, 32, 2000], [61440, 64, 3500], [131072, 128, 6000],
        [196608, 128, 6000], [196609, 256, 9000], [262144, 256, 9000], [524288, 512, 12000],
        [786432, 512, 12000], [1000000, 1024, 15000], [1048576, 1024, 15000], [2097152, 1024, 15000],
    ])('profiles %i input tokens', (input, size, events) => {
        const settings = { eventbase_context_profile: true };
        const budget = planSceneBudget(settings, input);
        expect(budget.contextProfile).toBe(size);
        expect(budget.caps.eventBase).toBe(events * 3);
        expect(withSceneBudget(settings, budget).eventbase_shared_budget).toBe(true);
        expect(settings).toEqual({ eventbase_context_profile: true });
    });

    it('caps the 1M profile without raising the LoreBase limit', () => {
        const budget = planSceneBudget({ eventbase_context_profile: true }, 1048576);
        expect(budget.reasons).toContain('Automatic context profile · 1M');
        expect(budget.caps).toEqual({ eventBase: 45000, lore: 36000, recap: 24000, pins: 9000, state: 9000 });
        expect(budget.totalBytes).toBe(41000 * 3);
    });

    it('keeps tighter scene shares and skips unknown allowances', () => {
        const settings = { ...on, eventbase_block_allocation: true, eventbase_context_profile: true };
        expect(planSceneBudget(settings, NaN)).toBeNull();
        const budget = planSceneBudget(settings, 65536);
        expect(budget.caps.lore).toBeLessThan(6000 * 3);
        expect(budget.caps.recap).toBeLessThanOrEqual(2000 * 3);
    });

    it('falls back to 15% of the window without a report of this chat', () => {
        expect(planSceneBudget(on, 65536)).toMatchObject({ fixed: null, baseTokens: 9830, profile: 'continuity', factor: 0.6, totalBytes: 5898 * 3, allocate: false, caps: null });
    });

    it('measures the fixed part from the last reply, its blocks outside the chat', () => {
        host.report = report;
        expect(planSceneBudget(on, 65536).fixed).toBe(25750);
        expect(planSceneBudget({ ...on, position: 1 }, 65536).fixed).toBe(28000);
    });

    it('splits the budget between blocks once allocation is on', () => {
        const budget = planSceneBudget({ ...on, eventbase_block_allocation: true }, 65536);
        expect(budget.caps).toEqual({ eventBase: 3538, recap: 6192, pins: 2654, state: 2654, lore: 2654 });
    });

    it('counts a group only after persona exclusions and alias merges', () => {
        host.messages = [...chat(4), say('Mira', 'Vell and Bo are here.'), say('Ray', 'Welcome.', true)];
        indexCollectionEvents('chat', [recorded(host.messages, 'a', 0, 1, { characters: ['Mira', 'Bo', 'Ray', 'Vell'] })]);
        expect(planSceneBudget(on, 65536)).toMatchObject({ profile: 'group', pair: null });
        const merged = read(host.messages, { merges: { Mira: ['Vell'] }, personaNames: ['Ray', 'Bo'] });
        expect(merged.pair.names).toEqual(['Ray', 'Mira']);
        expect(merged.group).toBeUndefined();
    });

    it('retains the pair boost when the dialogue is a reunion', () => {
        host.messages = [say('Mira', 'Goodbye.'), ...chat(25), say('Mira', 'Hello again.'), say('Ray', 'I missed you.', true)];
        indexCollectionEvents('chat', [recorded(host.messages, 'a', 0, 1, { characters: ['Mira'] })]);
        expect(planSceneBudget(on, 65536)).toMatchObject({ profile: 'reunion', factor: 1.5, pair: { names: ['Ray', 'Mira'] } });
    });

    it('plans a dialogue budget in a one-on-one', () => {
        host.messages = [...chat(4), say('Narrator', 'Mira takes your hand.'), say('Ray', 'I hold it.', true)];
        indexCollectionEvents('chat', [recorded(host.messages, 'a', 0, 1, { characters: ['Mira'] })]);
        expect(planSceneBudget(on, 65536)).toMatchObject({ profile: 'dialogue', factor: 1.25, pair: { names: ['Ray', 'Mira'] } });
    });

    it('plans with no signal when the chat has no collection in use', () => {
        host.inUse = { collection: null };
        expect(planSceneBudget(on, 65536)).toMatchObject({ profile: 'continuity' });
    });

    it('lends a copy of the settings, never the settings themselves', () => {
        const settings = { ...on };
        const budget = planSceneBudget(settings, 65536);
        const copy = withSceneBudget(settings, budget);
        expect(copy._sceneBudget).toBe(budget);
        expect(settings._sceneBudget).toBeUndefined();
        expect(withSceneBudget(settings, null)).toBe(settings);
    });

    it('lends finalize the shared budget once blocks are allocated', () => {
        const budget = planSceneBudget({ ...on, eventbase_block_allocation: true }, 65536);
        const copy = withSceneBudget({ ...on, eventbase_block_allocation: true }, budget);
        expect(copy.eventbase_shared_budget).toBe(true);
        expect(copy.eventbase_adaptive_budget).toBeUndefined();
    });

    it('trims retrieved events by the scene even with both budgets off', () => {
        const budget = planSceneBudget(on, 65536);
        expect(withSceneBudget({ ...on }, budget).eventbase_adaptive_budget).toBe(true);
        expect(withSceneBudget({ ...on, eventbase_shared_budget: true }, budget).eventbase_adaptive_budget).toBeUndefined();
    });
});
