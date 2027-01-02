/**
 * What an import of a collection file writes over in the collection here with its ID, and what of it stays because
 * the file carries none (collection-import-core.js). The Database Browser's Import a collection shows both before it
 * asks, so no import replaces anything without saying so. A file from VectFox 3.6 and earlier carries no StoryArc
 * lists, and one from before 4.1.57 only the merges and the hidden names: a list it lacks leaves the collection's own.
 */
import { describe, it, expect, vi } from 'vitest';
import {
    chunkMetadataAudit,
    describeImportOverCollection,
    entityLoreOfFile,
    importSettingsWarnings,
    sanitizedChunkMetadata,
    storyArcListsIn,
    storyArcListsLine,
    typedNameOfFile,
} from '../src/features/collections/collection-import-core.js';

// The host modules shared/collection-ids.js loads, which tells a collection ID from a typed name.
vi.mock('../src/sillytavern/chat.js', () => ({ getContext: vi.fn(() => ({})), getCurrentChatId: vi.fn(), chat_metadata: {} }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { error: vi.fn(), warn: vi.fn(), lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn() } }));

// The settings block VectFox 3.6 writes into every collection file: no StoryArc lists.
const RELEASED_FILE_SETTINGS = {
    alwaysActive: false,
    triggers: [],
    triggerMatchMode: 'any',
    triggerCaseSensitive: false,
    triggerScanDepth: 5,
    conditions: { enabled: false, logic: 'AND', rules: [] },
    temporalDecay: { enabled: false, mode: 'exponential', halfLife: 50, linearRate: 0.01, minRelevance: 0.3 },
};
const FILE_SETTINGS = {
    storyEntityMerges: { Rose: ['Rosie', 'Miss Rose'] },
    storyEntityCategories: { 'harbor guild': 'concepts' },
    storyEntityWordKinds: { rose: 'name', captain: 'everyday_word', deck: 'everyday_word' },
    storyEntityWordKindsByUser: { captain: 'name' },
    storyEntityHiddenNames: ['Waitress'],
};
const EMPTY_LISTS = { storyEntityMerges: {}, storyEntityCategories: {}, storyEntityWordKinds: {}, storyEntityWordKindsByUser: {}, storyEntityHiddenNames: [] };
const EMPTY_META = { enabled: true, autoSync: false, displayName: null, ...EMPTY_LISTS };
const NOTHING_HERE = { chunkCount: 0, hasStoryLinks: false, meta: EMPTY_META, chatLockCount: 0, characterLockCount: 0 };
const MERGES_HERE = { Tamsin: ['Tam'], Heron: ['the captain', 'Captain Heron'] };
const LISTS_HERE = {
    storyEntityMerges: MERGES_HERE,
    storyEntityCategories: { heron: 'people', gull: 'concepts' },
    storyEntityWordKinds: { tamsin: 'name', heron: 'name', gull: 'name', pier: 'everyday_word' },
    storyEntityWordKindsByUser: { pier: 'name', gull: 'everyday_word', mate: 'everyday_word' },
    storyEntityHiddenNames: ['Guard', 'Sailor'],
};

describe('storyArcListsIn', () => {
    it('gives the lists a file or a record holds, as they are, and nothing else of it', () => {
        expect(storyArcListsIn(FILE_SETTINGS)).toEqual(FILE_SETTINGS);
        expect(storyArcListsIn({ ...EMPTY_META, entityLore: {} })).toEqual(EMPTY_LISTS);
    });

    it('leaves out a list a file lacks, as a file VectFox 3.6 made lacks them all', () => {
        expect(storyArcListsIn(RELEASED_FILE_SETTINGS)).toEqual({});
        expect(storyArcListsIn({ storyEntityMerges: { Rose: ['Rosie'] } })).toEqual({ storyEntityMerges: { Rose: ['Rosie'] } });
        expect(storyArcListsIn(undefined)).toEqual({});
    });

    it('reads a list the file holds as null as an empty one', () => {
        expect(storyArcListsIn(Object.fromEntries(Object.keys(EMPTY_LISTS).map(field => [field, null])))).toEqual(EMPTY_LISTS);
    });

    it('gives copies, so a change to one collection\'s list never reaches another\'s, or the next one made empty', () => {
        const copy = storyArcListsIn(FILE_SETTINGS);
        copy.storyEntityMerges.Rose.push('Rosalind');
        storyArcListsIn({ storyEntityMerges: null }).storyEntityMerges.Heron = ['the captain'];
        expect(FILE_SETTINGS.storyEntityMerges).toEqual({ Rose: ['Rosie', 'Miss Rose'] });
        expect(storyArcListsIn({ storyEntityMerges: null })).toEqual({ storyEntityMerges: {} });
    });

    // A shared file's lists are stored as they are read here, and StoryArc reads them back assuming every value is a
    // list of names (story-arc-entity-core.js): a form that is not is left out or emptied, never stored to throw later.
    it('empties a merges list that is not an object of name lists, and leaves out the entries that are not', () => {
        expect(storyArcListsIn({ storyEntityMerges: 'Rose' }).storyEntityMerges).toEqual({});
        expect(storyArcListsIn({ storyEntityMerges: ['Rosie'] }).storyEntityMerges).toEqual({});
        expect(storyArcListsIn({ storyEntityMerges: { Rose: 'Rosie', Tam: ['Tamara'], Heron: [] } }).storyEntityMerges)
            .toEqual({ Tam: ['Tamara'], Heron: [] });
    });

    it('keeps only the names in a merges list, each entry with its names as strings', () => {
        expect(storyArcListsIn({ storyEntityMerges: { Rose: ['Rosie', 123, null, 'Miss Rose'], Tam: [123] } }).storyEntityMerges)
            .toEqual({ Rose: ['Rosie', 'Miss Rose'], Tam: [] });
    });

    it('empties a hidden-names list that is not a list, and keeps only its names when it is', () => {
        expect(storyArcListsIn({ storyEntityHiddenNames: 'Waitress' }).storyEntityHiddenNames).toEqual([]);
        expect(storyArcListsIn({ storyEntityHiddenNames: [123, 'Guard', null, {}, 'Sailor'] }).storyEntityHiddenNames).toEqual(['Guard', 'Sailor']);
    });

    it('reads the refused merge suggestions a file carries, keeping only their pairs of names and leaving an old file\'s absence as absence', () => {
        expect(storyArcListsIn({ storyEntityDismissedMerges: ['Rose\u0000Rosie', 'Guard\u0000Sailor'] }))
            .toEqual({ storyEntityDismissedMerges: ['Rose\u0000Rosie', 'Guard\u0000Sailor'] });
        expect(storyArcListsIn({ storyEntityDismissedMerges: [123, 'Rose\u0000Rosie', null, {}] }).storyEntityDismissedMerges)
            .toEqual(['Rose\u0000Rosie']);
        expect(storyArcListsIn({ storyEntityDismissedMerges: 'Rose' }).storyEntityDismissedMerges).toEqual([]);
        expect(storyArcListsIn({ storyEntityMerges: { Rose: ['Rosie'] } })).not.toHaveProperty('storyEntityDismissedMerges');
    });
});

describe('typedNameOfFile', () => {
    it('gives the name someone typed', () => {
        expect(typedNameOfFile({ id: 'vf_eventbase_a', name: 'Tamsin at sea' }, 'vf_eventbase_a')).toBe('Tamsin at sea');
    });

    it('gives none when the file carries the ID as the name, or the ID it is imported under', () => {
        expect(typedNameOfFile({ id: 'vf_eventbase_a', name: 'vf_eventbase_a' }, 'vf_eventbase_a')).toBeUndefined();
        expect(typedNameOfFile({ id: 'vf_eventbase_a', name: 'vf_eventbase_b' }, 'vf_eventbase_b')).toBeUndefined();
        expect(typedNameOfFile(undefined, 'vf_eventbase_a')).toBeUndefined();
    });

    it('gives none when the name a file carries is not a string', () => {
        expect(typedNameOfFile({ id: 'vf_eventbase_a', name: 123 }, 'vf_eventbase_a')).toBeUndefined();
        expect(typedNameOfFile({ id: 'vf_eventbase_a', name: { text: 'Tamsin' } }, 'vf_eventbase_a')).toBeUndefined();
    });

    it('gives none when the name is another collection ID, as a file whose ID was changed by hand still carries the old one', () => {
        const parentId = 'vf_eventbase_standard_heron_tamsin_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
        const branchId = 'vf_eventbase_standard_heron_tamsin_bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
        expect(typedNameOfFile({ id: branchId, name: parentId }, branchId)).toBeUndefined();
        expect(typedNameOfFile({ id: 'vf_lorebook_tamsin', name: 'vf_lorebook_heron' }, 'vf_lorebook_tamsin')).toBeUndefined();
        expect(typedNameOfFile({ id: branchId, name: 'Tamsin, the branch at the lighthouse' }, branchId)).toBe('Tamsin, the branch at the lighthouse');
    });
});

describe('storyArcListsLine', () => {
    it('counts the names of each list the file carries', () => {
        expect(storyArcListsLine(FILE_SETTINGS)).toEqual({
            text: "StoryArc's Entity tab:",
            name: '2 names merged into another, 1 name put in another category, 3 names sorted from everyday words, 1 name sorted by hand, 1 name hidden',
        });
        expect(storyArcListsLine({ storyEntityMerges: { Rose: ['Rosie'] }, storyEntityHiddenNames: [] })).toEqual({ text: "StoryArc's Entity tab:", name: '1 name merged into another' });
    });

    it('counts the refused merge suggestions a file carries', () => {
        expect(storyArcListsLine({ ...FILE_SETTINGS, storyEntityDismissedMerges: ['Rose\u0000Rosie', 'Guard\u0000Sailor'] }))
            .toEqual({ text: "StoryArc's Entity tab:", name: '2 names merged into another, 1 name put in another category, 3 names sorted from everyday words, 1 name sorted by hand, 1 name hidden, 2 merge suggestions refused' });
        expect(storyArcListsLine({ storyEntityDismissedMerges: ['Rose\u0000Rosie'] }))
            .toEqual({ text: "StoryArc's Entity tab:", name: '1 merge suggestion refused' });
    });

    it('says nothing of a file that carries no lists, or lists with no name', () => {
        expect(storyArcListsLine(RELEASED_FILE_SETTINGS)).toBeNull();
        expect(storyArcListsLine({ storyEntityMerges: {}, storyEntityHiddenNames: [] })).toBeNull();
        expect(storyArcListsLine({ storyEntityMerges: {}, storyEntityHiddenNames: [], storyEntityDismissedMerges: [] })).toBeNull();
        expect(storyArcListsLine(EMPTY_LISTS)).toBeNull();
    });
});

describe('describeImportOverCollection', () => {
    it('replaces and keeps nothing when no collection here has the ID', () => {
        expect(describeImportOverCollection(NOTHING_HERE, { settings: FILE_SETTINGS })).toEqual({ replaced: [], kept: [] });
        expect(describeImportOverCollection(NOTHING_HERE, { settings: RELEASED_FILE_SETTINGS })).toEqual({ replaced: [], kept: [] });
    });

    it('names the pinned events the file replaces, and says they are kept when it carries none', () => {
        const here = { ...NOTHING_HERE, meta: { pinnedEventHashes: [1, 2] } };
        expect(describeImportOverCollection(here, { settings: { ...RELEASED_FILE_SETTINGS, pinnedEventHashes: [3] } }).replaced)
            .toEqual([{ text: 'Events pinned to Core Facts:', name: "2, with the file's 1" }]);
        expect(describeImportOverCollection(here, { settings: RELEASED_FILE_SETTINGS }).kept)
            .toEqual([{ text: 'Kept, as the file carries none:', name: '2 pinned events' }]);
    });

    it('names everything of the collection here that the import writes over', () => {
        const here = {
            chunkCount: 1100,
            hasStoryLinks: true,
            meta: {
                ...EMPTY_META,
                enabled: false,
                autoSync: true,
                displayName: 'Tamsin, first voyage',
                ...LISTS_HERE,
                entityLore: { bookName: 'VectFox NPCs - Tamsin', entries: {} },
            },
            chatLockCount: 2,
            characterLockCount: 1,
        };
        const file = { settings: { ...FILE_SETTINGS, entityLore: { bookName: 'VectFox NPCs - Tamsin', entries: {} } }, typedName: 'Tamsin at sea' };

        expect(describeImportOverCollection(here, file)).toEqual({
            replaced: [
                { text: 'Deleted:', name: '1100 chunks, with the StoryArc links of their events' },
                { text: "Names merged into another on StoryArc's Entity tab:", name: "3, with the file's 2" },
                { text: "Names put in another category on StoryArc's Entity tab:", name: "2, with the file's 1" },
                { text: "Names sorted from everyday words on StoryArc's Entity tab:", name: "4, with the file's 3" },
                { text: "Names sorted by hand on StoryArc's Entity tab:", name: "3, with the file's 1" },
                { text: "Names hidden on StoryArc's Entity tab:", name: "2, with the file's 1" },
                { text: "Entity-Lore's record of the entries it wrote:", name: "with the file's" },
                { text: 'Name:', name: 'Tamsin, first voyage, with Tamsin at sea' },
                { text: 'Locked to:', name: '2 chats and 1 character, unlocked' },
                { text: 'Auto-sync:', name: 'on, turned off' },
                { text: 'Paused:', name: 'yes, resumed' },
            ],
            kept: [],
        });
    });

    it("keeps the StoryArc lists here when the file carries none, as a file VectFox 3.6 made, and says so", () => {
        const here = { ...NOTHING_HERE, chunkCount: 40, meta: { ...EMPTY_META, ...LISTS_HERE } };

        expect(describeImportOverCollection(here, { settings: RELEASED_FILE_SETTINGS })).toEqual({
            replaced: [{ text: 'Deleted:', name: '40 chunks' }],
            kept: [{
                text: 'Kept, as the file carries none:',
                name: '3 names merged into another, 2 names put in another category, 4 names sorted from everyday words, 3 names sorted by hand, 2 names hidden',
            }],
        });
    });

    it('names the refused merge suggestions the import replaces, and keeps the collection\'s own when the file carries none', () => {
        const here = { ...NOTHING_HERE, meta: { ...EMPTY_META, storyEntityDismissedMerges: ['Rose\u0000Rosie', 'Guard\u0000Sailor'] } };
        expect(describeImportOverCollection(here, { settings: { ...RELEASED_FILE_SETTINGS, storyEntityDismissedMerges: ['Rose\u0000Rosie'] } }).replaced)
            .toEqual([{ text: "Merge suggestions refused on StoryArc's Entity tab:", name: "2, with the file's 1" }]);
        expect(describeImportOverCollection(here, { settings: { storyEntityDismissedMerges: [] } }).replaced)
            .toEqual([{ text: "Merge suggestions refused on StoryArc's Entity tab:", name: "2, with the file's 0" }]);

        const kept = describeImportOverCollection(here, { settings: RELEASED_FILE_SETTINGS }).kept;
        expect(kept).toEqual([{ text: 'Kept, as the file carries none:', name: '2 merge suggestions refused' }]);

        // A file whose other lists are imported still keeps the refused suggestions it carries none of.
        expect(describeImportOverCollection(here, { settings: FILE_SETTINGS }).kept)
            .toEqual([{ text: 'Kept, as the file carries none:', name: '2 merge suggestions refused' }]);
    });

    it('replaces the lists a file carries, empty ones too, and keeps those it lacks', () => {
        const here = { ...NOTHING_HERE, meta: { ...EMPTY_META, ...LISTS_HERE } };

        expect(describeImportOverCollection(here, { settings: { storyEntityMerges: {}, storyEntityHiddenNames: ['Waitress'] } })).toEqual({
            replaced: [
                { text: "Names merged into another on StoryArc's Entity tab:", name: "3, with the file's 0" },
                { text: "Names hidden on StoryArc's Entity tab:", name: "2, with the file's 1" },
            ],
            kept: [{ text: 'Kept, as the file carries none:', name: '2 names put in another category, 4 names sorted from everyday words, 3 names sorted by hand' }],
        });
        expect(here.meta).toEqual({ ...EMPTY_META, ...LISTS_HERE });
    });

    it("keeps Entity-Lore's record here when the file carries none", () => {
        const here = { ...NOTHING_HERE, meta: { ...EMPTY_META, entityLore: { bookName: 'VectFox NPCs - Tamsin', entries: {} } } };

        expect(describeImportOverCollection(here, { settings: FILE_SETTINGS }).kept).toEqual([
            { text: 'Kept, as the file carries none:', name: "Entity-Lore's record of the entries it wrote" },
        ]);
    });

    it('says the chunks here could not be counted when the backend refused', () => {
        expect(describeImportOverCollection({ ...NOTHING_HERE, chunkCount: null }, { settings: FILE_SETTINGS }).replaced).toEqual([
            { text: 'Deleted:', name: 'any chunks it holds, which the backend could not count (see the console)' },
        ]);
    });

    it('names no name change when the file carries the same name, and the automatic name when it carries none', () => {
        const here = { ...NOTHING_HERE, meta: { ...EMPTY_META, displayName: 'Tamsin at sea' } };

        expect(describeImportOverCollection(here, { settings: FILE_SETTINGS, typedName: 'Tamsin at sea' }).replaced).toEqual([]);
        expect(describeImportOverCollection(here, { settings: FILE_SETTINGS }).replaced).toEqual([
            { text: 'Name:', name: 'Tamsin at sea, with the automatic name' },
        ]);
    });

    // A record that is not an object replaces nothing: the import writes none, so the collection's own is kept,
    // and the confirm must say kept, not replaced "with the file's".
    it("keeps Entity-Lore's record here when the file's is not a record", () => {
        const here = { ...NOTHING_HERE, meta: { ...EMPTY_META, entityLore: { bookName: 'VectFox NPCs - Tamsin', entries: {} } } };

        const { replaced, kept } = describeImportOverCollection(here, { settings: { ...FILE_SETTINGS, entityLore: 'not a record' } });

        expect(replaced.map(line => line.text)).not.toContain("Entity-Lore's record of the entries it wrote:");
        expect(kept).toEqual([{ text: 'Kept, as the file carries none:', name: "Entity-Lore's record of the entries it wrote" }]);
    });
});

describe('entityLoreOfFile', () => {
    it('gives none when the file carries no record, or one that is not an object', () => {
        expect(entityLoreOfFile(undefined)).toBeUndefined();
        expect(entityLoreOfFile({})).toBeUndefined();
        expect(entityLoreOfFile({ entityLore: 'not a record' })).toBeUndefined();
        expect(entityLoreOfFile({ entityLore: ['not a record'] })).toBeUndefined();
        expect(entityLoreOfFile({ entityLore: 42 })).toBeUndefined();
    });

    it('keeps a record as it is when every entry has its shape', () => {
        const record = {
            bookName: 'VectFox NPCs - Tamsin',
            entries: {
                Rose: { state: 'written', uid: '0', writtenAtEvents: 12, lastReadEventSortKey: 2619, contentHash: '42' },
                Waitress: { state: 'not_named' },
                Guard: { state: 'same_as', sameAs: 'Rose' },
                Sailor: { state: 'in_lorebook', bookName: 'Crew', uid: '7', title: 'Sailor' },
            },
            lockedNames: ['Rose'],
            keptApart: [{ name: 'Rose', from: 'Tam' }],
        };

        expect(entityLoreOfFile({ entityLore: record })).toEqual(record);
    });

    // readEntityLoreRecord (entity-lore-core.js) keeps an entry on its state alone, so a written entry whose uid is
    // an object would be stored and read as written for a uid nobody holds. An entry that cannot be read as its
    // state says is left out; a field of the wrong shape is left out of an entry kept.
    it('leaves out entries that are not records of a known state, or whose uid is not a number or a name', () => {
        const record = entityLoreOfFile({
            entityLore: {
                bookName: 'VectFox NPCs - Tamsin',
                entries: {
                    Rose: { state: 'written', uid: {}, writtenAtEvents: 12 },
                    Tam: { state: 'written', uid: 7, writtenAtEvents: 12, contentHash: '42' },
                    Heron: { state: 'bogus', uid: '1' },
                    Wren: 'written',
                    Sailor: { state: 'in_lorebook', bookName: 'Crew', uid: '3' },
                },
            },
        });

        expect(record.entries).toEqual({ Tam: { state: 'written', uid: '7', writtenAtEvents: 12, contentHash: '42' } });
        expect(record.bookName).toBe('VectFox NPCs - Tamsin');
    });

    it('leaves a field of the wrong shape out of an entry that is kept, and names nobody holds out of its lists', () => {
        const record = entityLoreOfFile({
            entityLore: {
                bookName: 42,
                entries: {
                    Rose: {
                        state: 'written', uid: '0', writtenAtEvents: '12', lastReadEventSortKey: 2619,
                        contentHash: 42, isNamedByUser: 'yes', namesChangedBy: 'merge', extra: { nested: true },
                    },
                    Tam: { state: 'same_as', sameAs: 42 },
                },
                lockedNames: [123, 'Rose', null, ' '],
                keptApart: [{ name: 'Rose', from: 'Tam' }, { name: 1, from: 'Tam' }, 'Rose'],
            },
        });

        expect(record).toEqual({
            entries: {
                Rose: { state: 'written', uid: '0', lastReadEventSortKey: 2619, namesChangedBy: 'merge' },
                Tam: { state: 'same_as' },
            },
            lockedNames: ['Rose'],
            keptApart: [{ name: 'Rose', from: 'Tam' }],
        });
    });
});

describe('importSettingsWarnings', () => {
    it('warns of refused merge suggestions that are not a list of pairs of names, and of nothing else', () => {
        for (const settings of [
            { storyEntityDismissedMerges: 'Rose' },
            { storyEntityDismissedMerges: ['Rose\u0000Rosie', 42] },
            { storyEntityDismissedMerges: { Rose: ['Rosie'] } },
        ]) {
            expect(importSettingsWarnings(settings).join(' ')).toMatch(/storyEntityDismissedMerges/);
        }
        expect(importSettingsWarnings({ storyEntityDismissedMerges: ['Rose\u0000Rosie'] })).toEqual([]);
        expect(importSettingsWarnings(FILE_SETTINGS)).toEqual([]);
    });
});

describe('sanitizedChunkMetadata', () => {
    const legitEventMetadata = {
        eventbase: true,
        event_id: 'eb_1_10_0_abc',
        event_type: 'dialogue_significant',
        state_basis: 'belief',
        importance: 7,
        DateTime: '2026-01-01T00:00:00.000Z',
        scene_time: 'the third bell',
        cause: 'the gate opened',
        result: 'the guard turned',
        characters: ['Rose'],
        locations: ['the harbor'],
        items: ['a brass key'],
        concepts: ['the tide'],
        keywords: ['gate', { text: 'harbor' }],
        open_threads: ['who holds the key'],
        resolved_threads: ['who found the lock'],
        sub_tags: { Rose: ['title'] },
        should_persist: true,
        source_message_ids: [10, 11],
        source_message_hashes: [66, 'abc123'],
        source_window_start: 10,
        source_window_end: 11,
        window_event_order: 0,
        timeline_sort_key: 100000,
        created_at: 1767225600000,
        real_world_date: '2026-01-01T00:00:00.000Z',
        schema_version: 1.4,
        eventbase_schema_version: 1.4,
        change_number: 3,
        embeddingSource: 'openrouter',
        embeddingModel: 'baai/bge-m3',
        content_type: 'vf_eventbase_qdrant_heron_tamsin_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
        story_links: [{ event_id: 'eb_0_0_0_xyz', type: 'continues', thread: 'the gate' }],
    };

    it('keeps every field an event stored by EventBase carries, with its shape', () => {
        expect(sanitizedChunkMetadata(legitEventMetadata)).toEqual(legitEventMetadata);
    });

    // Each of these is written by a feature and read back: read_started_at by the purge of deleted messages, updates by
    // recall (null once its target is gone), evolution by the character changes, name by the Chunk Visualizer (null
    // once cleared).
    it('keeps the fields written after the event itself, and the ones cleared to null', () => {
        const metadata = {
            ...legitEventMetadata,
            state_basis: 'observed',
            source_datetime: '2026-01-01T00:30:00+05:00',
            sensory_detail: 'the smell of tar',
            habit: 'taps the rail',
            updates: 'eb_0_0_0_xyz',
            read_started_at: 1767225500000,
            evolution: { character: 'Rose', kind: 'change', after: 'trusts the guard', trigger: 'the rescue' },
            name: 'The gate opens',
        };
        expect(sanitizedChunkMetadata(metadata)).toEqual(metadata);
        expect(chunkMetadataAudit(metadata)).toEqual({ errors: [], warnings: [] });
        expect(sanitizedChunkMetadata({ updates: null, name: null })).toEqual({ updates: null, name: null });
        expect(chunkMetadataAudit({ updates: null, name: null }).errors).toEqual([]);
    });

    it('leaves out an evolution its reader would not take, without refusing the file', () => {
        for (const evolution of [{}, 'changed', { character: 'Tam', kind: 'change', after: 'trusts the guard' }]) {
            const metadata = { state_basis: 'observed', characters: ['Rose'], evolution };
            expect(sanitizedChunkMetadata(metadata)).toEqual({ state_basis: 'observed', characters: ['Rose'] });
            expect(chunkMetadataAudit(metadata).errors).toEqual([]);
        }
    });

    it('gives an empty metadata for one that is not an object', () => {
        for (const metadata of [undefined, null, 'words', 42, ['not', 'an', 'object']]) {
            expect(sanitizedChunkMetadata(metadata), String(metadata)).toEqual({});
        }
    });

    it('leaves out fields no writer stores, and the text and hash a point carries beside its metadata', () => {
        expect(sanitizedChunkMetadata({ sentinel: true, anything: { nested: true }, text: 'the words', hash: 99 })).toEqual({});
    });

    // StoryArc walks an event's links assuming each is a link (story-arc-links-core.js): one that is not a link of
    // the shape readStoryLinksFile keeps is left out, and a story_links that is not a list is left out whole.
    it('keeps only the links that are links, and none of a story_links that is not a list', () => {
        expect(sanitizedChunkMetadata({ story_links: 'abc' })).toEqual({});
        expect(sanitizedChunkMetadata({ story_links: {} })).toEqual({});
        expect(sanitizedChunkMetadata({ story_links: [null] })).toEqual({});
        expect(sanitizedChunkMetadata({
            story_links: [
                null,
                { event_id: 'kept', type: 'caused_by' },
                { event_id: '', type: 'continues', thread: 'the gate' },
                { event_id: 'unknown type', type: 'bogus', thread: 'the gate' },
                { event_id: 'kept too', type: 'reveals', thread: 42 },
            ],
        })).toEqual({
            story_links: [
                { event_id: 'kept', type: 'caused_by', thread: '' },
                { event_id: 'kept too', type: 'reveals', thread: '' },
            ],
        });
        expect(sanitizedChunkMetadata({ story_links: null })).toEqual({ story_links: null });
    });

    it('keeps only words as keywords, the older object form included, and none of a keywords that is not a list', () => {
        expect(sanitizedChunkMetadata({ keywords: 'gate harbor' })).toEqual({});
        expect(sanitizedChunkMetadata({ keywords: ['gate', 123, { text: 'harbor' }, null, { text: 9 }] }))
            .toEqual({ keywords: ['gate', { text: 'harbor' }] });
    });

    // The eventbase marker is what makes a chunk an event StoryArc reads (story-arc-retrieval.js): a chunk marked
    // an event with no event_id to name it by is imported as a plain chunk, its text kept.
    it('leaves the eventbase marker off a chunk with no event_id to name it, or a marker that is not true', () => {
        expect(sanitizedChunkMetadata({ eventbase: true, source_window_start: 10 })).toEqual({ source_window_start: 10 });
        expect(sanitizedChunkMetadata({ eventbase: true, event_id: 42 })).toEqual({});
        expect(sanitizedChunkMetadata({ eventbase: 1, event_id: 'eb_1' })).toEqual({ event_id: 'eb_1' });
        expect(sanitizedChunkMetadata({ eventbase: false, event_id: 'eb_1' })).toEqual({ event_id: 'eb_1' });
    });

    it('leaves a field of the wrong shape out, and keeps only the entries of its shape in a list field', () => {
        expect(sanitizedChunkMetadata({
            event_id: 42,
            importance: 'high',
            source_window_start: '10',
            source_window_end: 11.5,
            change_number: -1,
            characters: 'Rose',
            locations: ['the harbor', 7],
            sub_tags: { Rose: ['title', 7], Tam: 'title' },
            source_message_ids: [10, '11', 12.5],
            source_message_hashes: [66, 'abc', null],
            should_persist: 'yes',
        })).toEqual({
            locations: ['the harbor'],
            sub_tags: { Rose: ['title'] },
            source_message_ids: [10],
            source_message_hashes: [66, 'abc'],
        });
    });
});

describe('chunkMetadataAudit', () => {
    it('finds nothing to say of a metadata an event stored by EventBase carries', () => {
        expect(chunkMetadataAudit({ eventbase: true, event_id: 'eb_1', characters: ['Rose'], story_links: [] }))
            .toEqual({ errors: [], warnings: [] });
    });

    it('names a story_links, keywords or event_id of the wrong shape as an error, never a throw', () => {
        expect(chunkMetadataAudit({ story_links: 'abc' }).errors).toHaveLength(1);
        expect(chunkMetadataAudit({ story_links: 'abc' }).errors[0]).toMatch(/story_links/);
        expect(chunkMetadataAudit({ story_links: [null] }).errors[0]).toMatch(/story_links/);
        expect(chunkMetadataAudit({ keywords: 'gate' }).errors[0]).toMatch(/keywords/);
        expect(chunkMetadataAudit({ event_id: 42 }).errors[0]).toMatch(/event_id/);
        expect(chunkMetadataAudit('not an object').errors[0]).toMatch(/not an object/);
    });

    it('warns, without an error, of a chunk marked an event with no event_id', () => {
        const audit = chunkMetadataAudit({ eventbase: true, source_window_start: 10 });

        expect(audit.errors).toEqual([]);
        expect(audit.warnings).toHaveLength(1);
        expect(audit.warnings[0]).toMatch(/eventbase/);
    });
});
