import { afterEach, expect, it, vi } from 'vitest';
import { buildExtractionPrompt, validateEvent } from '../src/features/eventbase/eventbase-schema.js';
import { addIndexedEvents, forgetIndexedEvents, indexCollectionEvents } from '../src/features/eventbase/eventbase-subject-index.js';
import { formatRetrievedMemories } from '../src/features/eventbase/eventbase-memory-block.js';
import { EvolutionHistory } from '../src/shared/character-evolution.js';
vi.mock('../src/sillytavern/log.js', () => ({ log: { enabled: () => false, domainEnabled: () => false, verbose: vi.fn() } }));

const ownCollection = { collectionId: 'mine', registryKey: 'qdrant:mine' };
const chat = Array.from({ length: 10 }, (_, hash) => ({ hash }));
const evolution = { character: 'Arthas', before: 'Protecteur', after: 'Impitoyable', kind: 'change',
    trigger: 'Deuillegivre', motivation: 'Vengeance', conviction: 'Vaincre à tout prix', conflict: 'Devoir et vengeance' };
function event(position, change = evolution, extra = {}) {
    const { event } = validateEvent({ event_type: 'decision', importance: 8, characters: ['Arthas'],
        summary: 'Arthas prend une décision.', state_basis: 'observed', evolution: change, ...extra });
    return { ...event, event_id: 'p' + position, _sortFrame: 'mine', text: 'Arthas poursuit sa quête.',
        source_window_start: position, source_window_end: position, source_message_ids: [position],
        source_message_hashes: [String(position)] };
}
const prompt = (row, options = {}) => formatRetrievedMemories({ events: [row], sourceChat: chat, ownCollection,
    settings: { eventbase_character_evolution: true }, ...options }).text;
afterEach(() => forgetIndexedEvents('mine', null));

it('only extends the built-in prompt when requested', () => {
    expect(buildExtractionPrompt('scene', 3)).not.toContain('- evolution:');
    expect(buildExtractionPrompt('scene', 3, '', 'intl', '', false, true)).toContain('- evolution:');
    expect(buildExtractionPrompt('scene', 3, 'custom {{text}}', 'intl', '', false, true)).toBe('custom scene');
});

it('preserves a motivated transformation and a later redemption without changing past evidence', () => {
    const past = event(0, null);
    const turn = event(1);
    expect(turn.evolution).toEqual(evolution);
    indexCollectionEvents('mine', [past, turn]);
    expect(prompt(past)).toContain('Impitoyable');
    expect(prompt(past, { storyArcShape: 'chain' })).toContain('Deuillegivre');
    const redemption = event(3, { ...evolution, kind: 'redemption', after: 'Repentant', trigger: 'Pardon' });
    addIndexedEvents('mine', [redemption]);
    expect(prompt(turn)).toContain('Repentant');
    expect(prompt(turn, { sourceChat: chat.map(m => m.hash === 3 ? { hash: 44 } : m) })).toContain('Impitoyable');
    expect(prompt(turn, { settings: {} })).not.toContain('Impitoyable');
    expect(prompt({ ...turn, _sortFrame: 'archive' })).not.toContain('Repentant');
    forgetIndexedEvents('mine', ['p3']);
    expect(prompt(past)).toContain('Impitoyable');
    expect(turn.evolution).toEqual(evolution);
    expect(turn).not.toHaveProperty('state_hints');
});

it('does not make a temporary action, a lie, an unexplained rupture or coercion into a permanent trait', () => {
    const changes = ['temporary', 'deception', 'unexplained', 'coercion'].map((kind, i) => event(i + 2, { ...evolution, kind, after: 'Soumis' }));
    indexCollectionEvents('mine', [event(1), ...changes]);
    for (const change of changes) expect(prompt(change)).toContain('Do not infer a lasting change');
    expect(prompt(event(0, null))).toContain('Impitoyable');
    expect(event(5, { character: 'Arthas', after: 'Cruel', kind: 'change' }).evolution.kind).toBe('unexplained');
});

it('discards unverified, private and malformed changes and marks a dated flashback', () => {
    for (const patch of [{ state_basis: 'belief' }, { state_basis: 'report' }, { informed_characters: ['Arthas'] },
        { characters: ['Uther'] }, { evolution: { ...evolution, after: 'x'.repeat(181) } }]) {
        expect(event(1, evolution, patch).evolution).toBeUndefined();
    }
    const rows = new EvolutionHistory();
    rows.add(event(1, evolution, { DateTime: '1801-01-01' }));
    rows.add(event(2, evolution, { DateTime: '1799-01-01' }));
    expect(rows.report()[0].text).toContain('Last observed change');
    expect(rows.report()[1].text).toContain('flashback');
    expect(rows.report()[0].name).toContain('Protecteur → Impitoyable');
});
