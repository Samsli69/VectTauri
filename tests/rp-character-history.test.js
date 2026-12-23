import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../src/sillytavern/log.js', () => ({
    log: { enabled: () => false, domainEnabled: () => false, verbose: vi.fn(), lifecycle: vi.fn(), trace: vi.fn() },
}));
import { formatRetrievedMemories } from '../src/features/eventbase/eventbase-memory-block.js';
import { addIndexedEvents, forgetIndexedEvents, indexCollectionEvents } from '../src/features/eventbase/eventbase-subject-index.js';
import { characterLedger } from '../src/shared/rp-social.js';
import { loreConflicts } from '../src/shared/lore-conflicts.js';
import { semanticReport } from '../src/shared/rp-semantic.js';

const ownCollection = { collectionId: 'mine', registryKey: 'qdrant:mine' };
const chat = Array.from({ length: 10 }, (_, hash) => ({ hash }));
const observed = (position, text, overrides = {}) => ({
    event_id: 'episode-' + position, _sortFrame: 'mine', state_basis: 'observed', source_window_start: position,
    source_window_end: position, source_message_ids: [position], source_message_hashes: [String(position)],
    text, characters: ['Ana', 'Bo'], event_type: 'relationship_change', ...overrides,
});
const prompt = (event, sourceChat = chat) => formatRetrievedMemories({
    ownCollection, sourceChat, events: [event], settings: { eventbase_state_hints: true },
}).text;
afterEach(() => forgetIndexedEvents('mine', null));

it('updates directed feelings with evidence outside the selected memories and restores them on swipe or removal', () => {
    const source = observed(1, 'They argue. Ana a peur de Bo.');
    const newer = observed(2, 'Ana no longer fears Bo. She steps closer.');
    indexCollectionEvents('mine', [
        newer, source, observed(3, 'Bo fears Ana.'), observed(4, 'Ana aime Bo.'),
        observed(5, 'Ana fears Bo.', { state_basis: 'report' }),
        observed(6, 'Ana fears Bo.', { informed_characters: ['Ana'] }),
    ]);
    const rendered = prompt(source);
    expect(rendered).toContain('Ana → Bo: Fear then');
    expect(rendered).toContain('Later evidence at msg 2: Fear subsided');
    expect(rendered).not.toContain('steps closer');
    expect(prompt(newer)).toContain('Prior evidence at msg 1: Fear.');
    expect(prompt(source, chat.map(m => m.hash === 2 ? { hash: 123 } : m))).not.toContain('Fear subsided');
    forgetIndexedEvents('mine', [newer.event_id]);
    expect(prompt(source)).not.toContain('Fear subsided');
    addIndexedEvents('mine', [newer]);
    expect(prompt(source)).toContain('Fear subsided');
    expect(source).not.toHaveProperty('state_hints');
});

it('treats conflicting simultaneous changes and flashbacks as uncertain', () => {
    const source = observed(1, 'Ana trusts Bo.', { DateTime: '1800-01-01' });
    indexCollectionEvents('mine', [source, observed(2, 'Ana distrusts Bo.', { DateTime: '1799-01-01' })]);
    expect(prompt(source)).not.toContain('Distrust');
    addIndexedEvents('mine', [
        observed(3, 'Ana trusts Bo.'),
        observed(3, 'Ana distrusts Bo.', { event_id: 'other' }),
    ]);
    expect(prompt(source)).toContain('Conflicting feelings');
});

it('tracks confirmed recipients separately from reports, guesses and reused thread names', () => {
    const disclosure = (i, person, patch) => observed(i, 'Sensitive detail.', {
        characters: [person, 'Bystander'], open_threads: ['letter'], informed_characters: [person], ...patch,
    });
    const first = disclosure(1, 'Ana');
    const events = [
        first, disclosure(2, 'Bo'), disclosure(3, 'Cy', { state_basis: 'report' }),
        disclosure(4, 'Dan', { resolved_threads: ['letter'], open_threads: [] }), disclosure(5, 'Eli'),
    ];
    indexCollectionEvents('mine', events);
    expect(prompt(first)).toContain('Informed then: Ana. Informed later: Bo (msg 2), Dan (msg 4). Others need separate evidence.');
    expect(prompt(first, chat.slice(0, 2))).not.toContain('Informed later');
    // Told in every format, with the state cues off too; never on another chat's event of the same thread.
    const inStoryArc = formatRetrievedMemories({ ownCollection, sourceChat: chat, events: [first], settings: {}, storyArcShape: 'scene' }).text;
    expect(inStoryArc).toContain('(Informed then: Ana. Informed later: Bo (msg 2), Dan (msg 4). Others need separate evidence.)');
    expect(prompt({ ...first, _sortFrame: 'other' })).toContain('Informed then: Ana. Others need separate evidence.');
    expect(first).not.toHaveProperty('_informedLater');
    const rows = characterLedger([...events, observed(6, 'Bo witnesses a ceremony.'), observed(7, 'Ana believes a rumor.')]);
    expect(rows).toContainEqual({ text: 'Bo', name: 'Private information · msg 2' });
    expect(rows).toContainEqual({ text: 'Bo', name: 'witness · msg 6' });
    expect(JSON.stringify(rows)).not.toMatch(/Cy|Bystander|Sensitive|letter|rumor/);
});

it('names who was told later when the extractor gave no basis, and the first eight of a crowd', () => {
    const told = (i, people, patch) => observed(i, 'Sensitive detail.', {
        characters: people, open_threads: ['letter'], informed_characters: people, state_basis: undefined, ...patch,
    });
    const first = told(1, ['Ana']);
    const crowd = Array.from({ length: 11 }, (_, i) => 'NPC' + i);
    indexCollectionEvents('mine', [first, told(2, ['ana', 'Bo']), told(3, ['Cy'], { state_basis: 'belief' }), told(4, ['Bo', 'Dan'])]);
    expect(prompt(first)).toContain('Informed then: Ana. Informed later: Bo (msg 2), Dan (msg 4). Others need separate evidence.');
    addIndexedEvents('mine', [told(5, crowd)]);
    expect(prompt(first)).toContain('NPC5 (msg 5), 5 more. Others need separate evidence.');
});

it('names nobody as told later by an edited record, whose first basis is lost, and one person once whatever the case', () => {
    const told = (i, person, patch) => observed(i, 'Sensitive detail.', {
        characters: [person], open_threads: ['letter'], informed_characters: [person], ...patch,
    });
    const first = told(1, 'Ana');
    indexCollectionEvents('mine', [first, told(2, 'Bo'), told(3, 'Cy', { state_basis: 'edited' }), told(5, 'bo')]);
    expect(prompt(first)).toContain('Informed then: Ana. Informed later: Bo (msg 2). Others need separate evidence.');
});

it('counts the names StoryArc merged as one person among those told later', () => {
    const told = (i, person) => observed(i, 'Sensitive detail.', { characters: [person], open_threads: ['letter'], informed_characters: [person] });
    const first = told(1, 'Aria');
    indexCollectionEvents('mine', [first, told(2, 'the Queen'), told(3, 'Captain Bo'), told(4, 'Bo')]);
    const line = extra => formatRetrievedMemories({ ownCollection, sourceChat: chat, events: [first], settings: {}, ...extra }).text;
    const merges = { Aria: ['The Queen'], Bo: ['Captain Bo'] };
    expect(line({ merges })).toContain('Informed then: Aria. Informed later: Bo (msg 3). Others need separate evidence.');
    expect(line({ merges, storyArcShape: 'scene' })).toContain('Informed then: Aria. Informed later: Bo (msg 3). Others need separate evidence.');
    expect(line({})).toContain('Informed later: the Queen (msg 2), Captain Bo (msg 3), Bo (msg 4).');
});

it('says the same of an edited private event with the state cues on or off, once', () => {
    const first = observed(1, 'Sensitive detail.', { open_threads: ['letter'], informed_characters: ['Ana'], state_basis: 'edited' });
    indexCollectionEvents('mine', [first, observed(2, 'Sensitive detail.', { open_threads: ['letter'], informed_characters: ['Bo'] })]);
    for (const isOn of [true, false]) {
        const { text } = formatRetrievedMemories({ ownCollection, sourceChat: chat, events: [first], settings: { eventbase_state_hints: isOn } });
        expect(text).toContain('Edited audience: Ana. Verify against the story. Informed later: Bo (msg 2). Others need separate evidence.');
        expect(text.match(/Edited audience/g)).toHaveLength(1);
    }
});

it('says of a private rumour or belief that it is one, in every format, and nothing more of a private fact', () => {
    const whispered = basis => observed(1, 'Ana whispers to Bo that the duke is dead.', { event_type: 'revelation', informed_characters: ['Ana', 'Bo'], state_basis: basis });
    const shapes = [{ settings: {} }, { settings: { eventbase_injection_format: 'densetext', eventbase_state_hints: true } }, { settings: {}, storyArcShape: 'chain' }];
    for (const shape of shapes) {
        const text = basis => formatRetrievedMemories({ ownCollection, sourceChat: chat, events: [whispered(basis)], ...shape }).text;
        expect(text('report')).toContain('Informed then: Ana, Bo. Reported account. Unconfirmed. Others need separate evidence.');
        expect(text('belief')).toContain('Informed then: Ana, Bo. Character belief. May be mistaken. Others need separate evidence.');
        expect(text('observed')).toContain('Informed then: Ana, Bo. Others need separate evidence.');
    }
});

it('resolves paraphrased facts, reversed ownership and directional relationships across languages', () => {
    const lore = 'Ana fait confiance à Bo. Améthyste appartient à Ana. Ana habite à Paris. Ana est libre.';
    expect(loreConflicts(['Ana distrusts Bo.', 'Bo distrusts Ana.', 'Bo owns Améthyste.', 'Ana resides in Lyon.', 'Ana is imprisoned.'], lore))
        .toEqual([{ rank: 1, kind: 'Trust' }, { rank: 3, kind: 'Ownership' }, { rank: 4, kind: 'Residence' }, { rank: 5, kind: 'Captivity' }]);
    expect(loreConflicts(['Ana distrusts Bo.'], lore + ' Ana se méfie de Bo.')).toEqual([]);
});

it('shows a lower scoring canon conflict alongside the closest semantic neighbour without returning prose', async () => {
    const world = 'Ana knows Bo.\nAna se méfie de Bo.';
    const rows = await semanticReport(['Ana trusts Bo.'], world, {}, async () => [[1, 0], [1, 0], [3, 1]]);
    expect(rows[0].name).toContain('Possible canon change · Trust');
    expect(rows[0].text).toContain('line 2');
    expect(rows[1].text).toContain('line 1');
    expect(JSON.stringify(rows)).not.toMatch(/Ana|Bo/);
});

it('matches only the same ability and excludes hedged assertions and conflicting lore for one subject', async () => {
    const world = 'Ana peut voler.\nAna ne peut pas voler.\nBo can swim.';
    const rows = await semanticReport(['Ana ne peut pas voler. Bo cannot swim.'], world, {}, async () => [[1, 0], [1, 0], [1, 0], [3, 1]]);
    expect(rows[0].name).toContain('Possible canon change · Ability');
    expect(rows[0].text).toContain('line 3');
    expect(loreConflicts(['Bo cannot fly.', 'Bo cannot swim if injured.', 'Bo cannot swim?'], world)).toEqual([]);
});

it('records each explicit witness once, without promoting questions or beliefs', () => {
    const event = observed(1, 'Ana a vu Bo. Bo a vu Ana. Ana a vu Bo. Cy a vu Bo? Dan croit Ana.', { characters: ['Ana', 'Bo', 'Cy', 'Dan'] });
    expect(characterLedger([event]).map(row => row.text)).toEqual(['Ana', 'Bo']);
    expect(prompt(event)).toContain('Ana · witness, Bo · witness');
});

it('includes the last informed character in a cast of forty', () => {
    const characters = Array.from({ length: 40 }, (_, i) => 'NPC' + i);
    const event = observed(1, 'Private.', { characters, informed_characters: ['NPC39'] });
    expect(characterLedger([event]).map(row => row.text)).toEqual(['NPC39']);
    expect(prompt(event)).toContain('Informed then: NPC39.');
});

it('keeps the most recent chronological change across a flashback and a return to the present', () => {
    const start = observed(1, 'Ana trusts Bo.', { DateTime: '1800-01-01' });
    const change = observed(2, 'Ana distrusts Bo.', { DateTime: '1801-01-01' });
    const flashback = observed(3, 'Ana trusts Bo.', { DateTime: '1799-01-01' });
    const now = observed(4, 'Ana distrusts Bo.', { DateTime: '1802-01-01' });
    indexCollectionEvents('mine', [flashback, start, change]);
    expect(prompt(start)).toContain('Later evidence at msg 2: Distrust');
    expect(prompt(flashback)).toContain('Possible flashback');
    addIndexedEvents('mine', [now]);
    expect(prompt(now)).not.toContain('Prior evidence at msg 3');
    expect(prompt(start)).toContain('Later evidence at msg 4: Distrust');
});

it('isolates verified memories, including sensory details, without changing stored events', () => {
    const event = observed(1, 'On the quay.', { habit: 'Taps twice', sensory_detail: 'Cold fog' });
    const settings = { eventbase_memory_tiers: true, eventbase_sensory_memory: true, eventbase_consolidate_memories: true, eventbase_branch_isolation: true };
    const events = [event, { ...event, event_id: 'copy' }, observed(2, 'Other chat', { _sortFrame: 'else' }), observed(3, 'Edited', { source_message_hashes: ['bad'] })];
    const result = formatRetrievedMemories({ events, sourceChat: chat, settings, ownCollection });
    expect(result.selectedEvents).toEqual([event]);
    expect(result.text).toContain('Cold fog');
    expect(result.text).toContain('immediate');
    expect(event.state_hints).toBeUndefined();
    expect(formatRetrievedMemories({ events, settings, ownCollection }).selectedEvents).toEqual([]);
});
