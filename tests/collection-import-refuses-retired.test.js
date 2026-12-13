/**
 * An import refuses a collection from a source Vectorize Content no longer reads (validateImportData in
 * src/features/collections/collection-export.js, §4.5 of
 * InternalProject/Vectfox/plans/executed/lorebook-semantic-overhaul-passage-index.md): an export of a character card's, a
 * document's, a web page's, a wiki's or a YouTube transcript's collection, known by its ID or by the type the export
 * carries, gives an error, so the Database Browser imports nothing from the file; an EventBase export gives none.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({ 'Content-Type': 'application/json' }) }));
vi.mock('../src/sillytavern/log.js', () => ({ log: new Proxy({}, { get: () => () => {} }) }));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: { vecttauri: {} }, saveSettingsDebounced: vi.fn(), saveSettings: vi.fn() }));
vi.mock('../src/sillytavern/chat.js', () => ({ getContext: () => ({}), getCurrentChatId: () => 'chat-1', chat_metadata: {} }));
vi.mock('../src/sillytavern/secrets.js', () => ({ SECRET_KEYS: {}, secret_state: {} }));
vi.mock('../src/sillytavern/connection-settings.js', () => ({}));
vi.mock('../../../../utils.js', () => ({}));
vi.mock('../../../../popup.js', () => ({}));
vi.mock('\0sillytavern-host:/scripts/extensions.js', () => ({ extension_settings: {} }));
vi.mock('\0sillytavern-host:/script.js', () => ({ getRequestHeaders: () => ({}) }));
vi.mock('\0sillytavern-host:/extensions.js', () => ({ extension_settings: { vecttauri: {} } }));
vi.mock('\0sillytavern-host:/utils.js', () => ({ getStringHash: text => String(text).length }));
vi.mock('\0sillytavern-host:/popup.js', () => ({}));

const { getExportInfo, validateImportData } = await import('../src/features/collections/collection-export.js');

const SETTINGS = { vector_backend: 'qdrant', embedding_provider: 'openrouter' };
const REFUSAL = 'Vectorize Content no longer reads character cards, documents, web pages, wikis or YouTube, so VectFox does not import their collections.';

/** One collection's export file, as exportCollection writes it, without vectors. */
const exportOf = collection => ({
    version: '1.0.0',
    embedding: { source: 'openrouter', model: 'baai/bge-m3', backend: 'qdrant', dimension: null, hasVectors: false },
    collection: { name: 'Harbor', ...collection },
    settings: {},
    chunks: [{ hash: 52001, index: 0, text: 'Keeper Orrin trims the lamp.', metadata: {} }],
});

describe('importing a collection from a retired source', () => {
    it('refuses a character card\'s or a document\'s collection by its ID', () => {
        for (const id of ['vf_character_qdrant_wren_keeper_orrin_1700000000000', 'vf_document_qdrant_wren_tide_tables_1700000000000']) {
            const validation = validateImportData(exportOf({ id }), SETTINGS);
            expect(validation.valid, id).toBe(false);
            expect(validation.errors, id).toEqual([`${id}: ${REFUSAL}`]);
        }
    });

    it('refuses a collection whose export carries the type of a retired source', () => {
        for (const contentType of ['character', 'persona', 'document', 'url', 'wiki', 'youtube', 'file']) {
            const validation = validateImportData(exportOf({ id: 'harbor_notes', contentType }), SETTINGS);
            expect(validation.valid, contentType).toBe(false);
            expect(validation.errors, contentType).toEqual([`harbor_notes: ${REFUSAL}`]);
        }
    });

    it('refuses a file of several collections when one of them is from a retired source', () => {
        const file = {
            version: '1.0.0',
            type: 'multi',
            collections: [exportOf({ id: 'vf_eventbase_qdrant_wren_harbor_1', contentType: 'chat' }), exportOf({ id: 'vf_document_wren_tide_tables_1690000000000', contentType: 'document' })],
        };
        const validation = validateImportData(file, SETTINGS);
        expect(validation.valid).toBe(false);
        expect(validation.errors).toContainEqual(`vf_document_wren_tide_tables_1690000000000: ${REFUSAL}`);
    });

    it('takes an EventBase export', () => {
        const validation = validateImportData(exportOf({ id: 'vf_eventbase_qdrant_wren_harbor_1', contentType: 'chat' }), SETTINGS);
        expect(validation).toMatchObject({ valid: true, errors: [], warnings: [] });
    });
});

describe('validating a file of any shape', () => {
    // The Database Browser reads a file and validates it before it asks, so neither may throw on the JSON a person
    // picked: every shape it does not take comes back as errors, and the summary as empty counts.
    const fileWith = (chunks, extra = {}) => ({
        version: '1.0.0',
        embedding: { source: 'openrouter', model: 'baai/bge-m3', backend: 'qdrant', dimension: null, hasVectors: false },
        collection: { id: 'vf_eventbase_qdrant_wren_harbor_1', name: 'Harbor', contentType: 'chat' },
        settings: {},
        chunks,
        ...extra,
    });
    const chunkWith = metadata => ({ hash: 52001, index: 0, text: 'Keeper Orrin trims the lamp.', metadata });

    it('refuses a file that is not an object, with errors and no throw', () => {
        for (const data of [null, undefined, 42, 'words', ['an array']]) {
            const validation = validateImportData(data, SETTINGS);
            expect(validation.valid, String(data)).toBe(false);
            expect(validation.errors.length, String(data)).toBeGreaterThan(0);
            expect(validation.stats).toEqual({ collectionCount: 0, totalChunks: 0, chunksWithVectors: 0 });
        }
    });

    it('refuses a version that is not a string, and warns of a newer major version as it did', () => {
        for (const version of [2, 1.5, {}, []]) {
            const validation = validateImportData({ ...fileWith([chunkWith({})]), version }, SETTINGS);
            expect(validation.valid, String(version)).toBe(false);
            expect(validation.errors.join(' '), String(version)).toMatch(/version/i);
        }
        const newer = validateImportData({ ...fileWith([chunkWith({})]), version: '2.0.0' }, SETTINGS);
        expect(newer.valid).toBe(true);
        expect(newer.warnings.join(' ')).toMatch(/version/i);
    });

    it('refuses a file of several collections as one collection, naming each collection it also refuses', () => {
        const validation = validateImportData(fileWith([chunkWith({})], { type: 'multi', collections: [fileWith([chunkWith({})])] }), SETTINGS);

        expect(validation.valid).toBe(false);
        expect(validation.errors.join(' ')).toMatch(/several collections|multi/i);
    });

    it('refuses a several-collections file whose collections are not a list, with no throw', () => {
        for (const collections of [{}, 'one', 42, null]) {
            const validation = validateImportData({ version: '1.0.0', type: 'multi', collections }, SETTINGS);
            expect(validation.valid, String(collections)).toBe(false);
            expect(validation.errors.join(' '), String(collections)).toMatch(/collections/i);
        }
    });

    it('refuses a chunk that is not an object, or whose text is not a string, with errors and no throw', () => {
        for (const chunks of [[null], ['words'], [42], [[chunkWith({})]]]) {
            const validation = validateImportData(fileWith(chunks), SETTINGS);
            expect(validation.valid, JSON.stringify(chunks)).toBe(false);
            expect(validation.errors.join(' '), JSON.stringify(chunks)).toMatch(/chunk/i);
        }
        for (const text of [123, {}, [], true]) {
            const validation = validateImportData(fileWith([{ ...chunkWith({}), text }]), SETTINGS);
            expect(validation.valid, String(text)).toBe(false);
            expect(validation.errors.join(' '), String(text)).toMatch(/text/i);
        }
    });

    it('warns of a chunk with no text, as it did, and takes the file', () => {
        const validation = validateImportData(fileWith([
            { ...chunkWith({}), text: '' },
            { ...chunkWith({}), text: '   ' },
            { hash: 52002, index: 1, metadata: {} },
        ]), SETTINGS);

        expect(validation.valid).toBe(true);
        expect(validation.warnings.join(' ')).toMatch(/3 chunks have no text/);
    });

    it('refuses a chunk whose metadata holds a story_links, keywords or event_id of the wrong shape', () => {
        for (const [metadata, shape] of [
            [{ story_links: 'abc' }, /story_links/],
            [{ story_links: [null] }, /story_links/],
            [{ story_links: [{ event_id: 'e', type: 'bogus' }] }, /story_links/],
            [{ keywords: 'gate harbor' }, /keywords/],
            [{ event_id: 42 }, /event_id/],
            [{ source_window_start: '10' }, /source_window_start/],
            ['not an object', /not an object/],
        ]) {
            const validation = validateImportData(fileWith([chunkWith(metadata)]), SETTINGS);
            expect(validation.valid, shape.source).toBe(false);
            expect(validation.errors.join(' '), shape.source).toMatch(shape);
        }
    });

    it('takes a chunk whose links are links, and warns of an event with no event_id to name it', () => {
        const linked = validateImportData(fileWith([chunkWith({
            eventbase: true, event_id: 'eb_1', story_links: [{ event_id: 'eb_0', type: 'continues', thread: 'the gate' }],
        })]), SETTINGS);
        expect(linked).toMatchObject({ valid: true, errors: [] });

        const phantom = validateImportData(fileWith([chunkWith({ eventbase: true, source_window_start: 10 })]), SETTINGS);
        expect(phantom.valid).toBe(true);
        expect(phantom.warnings.join(' ')).toMatch(/eventbase/);
    });

    it('refuses a file whose chunks repeat an event_id, which would overwrite each other by name', () => {
        const event = text => ({ ...chunkWith({ eventbase: true, event_id: 'eb_same' }), text });
        const validation = validateImportData(fileWith([event('one'), event('two')]), SETTINGS);

        expect(validation.valid).toBe(false);
        expect(validation.errors.join(' ')).toMatch(/event_id/);
    });

    it('refuses a chunk whose hash, index or vector is of the wrong shape, or whose vectors disagree in dimension', () => {
        for (const [chunk, shape] of [
            [{ ...chunkWith({}), hash: {} }, /hash/],
            [{ ...chunkWith({}), index: 'first' }, /index/],
            [{ ...chunkWith({}), vector: 'dense' }, /vector/],
            [{ ...chunkWith({}), vector: [0.1, 'wide'] }, /vector/],
        ]) {
            const validation = validateImportData(fileWith([chunk]), SETTINGS);
            expect(validation.valid, shape.source).toBe(false);
            expect(validation.errors.join(' '), shape.source).toMatch(shape);
        }

        const mixed = validateImportData(fileWith([
            { ...chunkWith({}), vector: [0.1, 0.2] },
            { ...chunkWith({}), hash: 52002, vector: [0.1, 0.2, 0.3] },
        ]), SETTINGS);
        expect(mixed.valid).toBe(false);
        expect(mixed.errors.join(' ')).toMatch(/dimension/);

        const declared = validateImportData({
            ...fileWith([{ ...chunkWith({}), vector: [0.1, 0.2] }]),
            embedding: { source: 'openrouter', model: 'baai/bge-m3', backend: 'qdrant', dimension: 3, hasVectors: true },
        }, SETTINGS);
        expect(declared.valid).toBe(false);
        expect(declared.errors.join(' ')).toMatch(/dimension/);
    });

    it('takes a file whose vectors match the dimension it declares, source and model with its settings', () => {
        const file = {
            ...fileWith([{ ...chunkWith({}), vector: [0.1, 0.2] }]),
            embedding: { source: 'openrouter', model: 'baai/bge-m3', backend: 'qdrant', dimension: 2, hasVectors: true },
        };

        expect(validateImportData(file, SETTINGS)).toMatchObject({ valid: true, errors: [], compatible: true });
    });

    it('warns of a truncated export, and says the file is truncated in its result', () => {
        const truncated = validateImportData(fileWith([chunkWith({})], { truncated: true }), SETTINGS);
        expect(truncated.valid).toBe(true);
        expect(truncated.truncated).toBe(true);
        expect(truncated.warnings.join(' ')).toMatch(/truncat/);

        const whole = validateImportData(fileWith([chunkWith({})]), SETTINGS);
        expect(whole.truncated).toBe(false);
    });

    it('warns of StoryArc lists and an Entity-Lore record of the wrong shape, which the import leaves out', () => {
        for (const [settings, shape] of [
            [{ storyEntityMerges: 'Rose' }, /merges/i],
            [{ storyEntityMerges: { Rose: 'Rosie' } }, /merges/i],
            [{ storyEntityHiddenNames: [123, null] }, /hidden/i],
            [{ storyEntityHiddenNames: 'Waitress' }, /hidden/i],
            [{ entityLore: 'not a record' }, /Entity-Lore/],
            [{ entityLore: { entries: { Rose: { state: 'written', uid: {} } } } }, /Entity-Lore/],
        ]) {
            const validation = validateImportData(fileWith([chunkWith({})], { settings }), SETTINGS);
            expect(validation.valid, shape.source).toBe(true);
            expect(validation.warnings.join(' '), shape.source).toMatch(shape);
        }
    });

    it('summarizes a file of any shape without throwing', () => {
        for (const data of [null, undefined, 42, 'words', [], { type: 'multi', collections: {} }, fileWith([null, 'words'])]) {
            expect(() => getExportInfo(data), String(data)).not.toThrow();
        }
        expect(getExportInfo(null)).toMatchObject({ isMulti: false, collectionCount: 1, totalChunks: 0, totalChunksWithVectors: 0 });
        expect(getExportInfo({ type: 'multi', collections: {} })).toMatchObject({ isMulti: true, collectionCount: 0, totalChunks: 0 });
        expect(getExportInfo(fileWith([null, { ...chunkWith({}), vector: [0.1] }]))).toMatchObject({ totalChunks: 2, totalChunksWithVectors: 1 });
    });
});
