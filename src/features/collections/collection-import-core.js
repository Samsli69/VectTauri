/**
 * What an import of a collection file writes over, worked out before the Database Browser's Import a collection asks.
 * An import puts the file's collection in place of the one here with its ID (importCollection): its chunks, the
 * StoryArc lists and Entity-Lore record the file carries, its name, its locks, its auto-sync and its pause. These say
 * what a collection here loses, and what it keeps because the file carries none: an older VectFox exported fewer
 * StoryArc lists, and 3.6 none. Pure: collection-export.js reads the collection here, and imports.
 *
 * A file may come from anywhere, so what it carries is read by shape here, the one place an import takes its lists,
 * its Entity-Lore record and a chunk's metadata from: only the fields and entries of the shape their readers assume
 * (the merges and hidden names StoryArc reads back, an Entity-Lore entry as readEntityLoreRecord and its writers
 * make it, a chunk's metadata as the event writers store it) are kept, in the spirit of eventbaseProgress's filtered
 * parts and of the links and LoreBase files, which refuse or leave out what has not their shape. The readers' own
 * modules (eventbase, entity-lore) import this feature, so their predicates cannot be imported from here without a
 * cycle; the shapes are repeated below, each naming the module it repeats, and depcruise keeps the features apart.
 */
import { parseCollectionId } from '../../shared/collection-ids.js';
import { evolutionOf } from '../../shared/character-evolution.js';
import { counted } from '../../shared/counted.js';

const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isNameText = value => typeof value === 'string' && Boolean(value.trim());
const stringNamesOf = value => (Array.isArray(value) ? value.filter(name => typeof name === 'string') : []);

// The categories and word kinds StoryArc reads (ENTITY_CATEGORIES, WORD_KINDS in story-arc-entity-core.js): only
// entries with one of those values are kept from a file.
const CATEGORY_VALUES = new Set(['people', 'locations', 'concepts']);
const WORD_KIND_VALUES = new Set(['name', 'everyday_word']);
const stringValuesOf = (value, allowed) => {
    if (!isPlainObject(value)) return {};
    const entries = Object.entries(value).filter(([, each]) => typeof each === 'string' && (!allowed || allowed.has(each)));
    return Object.fromEntries(entries);
};

const mergesOfFile = value => {
    if (!isPlainObject(value)) return {};
    const merges = {};
    for (const [kept, others] of Object.entries(value)) {
        if (Array.isArray(others)) merges[kept] = stringNamesOf(others);
    }
    return merges;
};

// Each Merge into another name on StoryArc's Entity tab folds one name into the one kept.
const mergedNameCount = merges => Object.values(merges ?? {}).reduce((sum, others) => sum + (Array.isArray(others) ? others.length : 0), 0);
const hiddenNameCount = hiddenNames => (Array.isArray(hiddenNames) ? hiddenNames.length : 0);
const nameCountByKey = valuesByName => Object.keys(valuesByName ?? {}).length;
const dismissedMergeCount = dismissedMerges => (Array.isArray(dismissedMerges) ? dismissedMerges.filter(pair => typeof pair === 'string').length : 0);

/**
 * StoryArc's lists of a collection's names, which its record and a file's `settings` hold under the same fields: the
 * field of each, an empty one, how many names one holds, and what the Entity tab shows those names as, in the order the
 * confirm says them. Export, import and a branch's copy carry every list here (storyArcListsIn).
 */
const STORY_ARC_LISTS = Object.freeze([
    { field: 'storyEntityMerges', emptyList: {}, countNames: mergedNameCount, namesAre: 'merged into another' },
    { field: 'storyEntityCategories', emptyList: {}, countNames: nameCountByKey, namesAre: 'put in another category' },
    { field: 'storyEntityWordKinds', emptyList: {}, countNames: nameCountByKey, namesAre: 'sorted from everyday words' },
    { field: 'storyEntityWordKindsByUser', emptyList: {}, countNames: nameCountByKey, namesAre: 'sorted by hand' },
    { field: 'storyEntityHiddenNames', emptyList: [], countNames: hiddenNameCount, namesAre: 'hidden' },
]);

/**
 * StoryArc's lists in a collection's record or in a file's `settings`, as a file, an import or a branch's copy takes
 * them: copies, so no collection shares a list with another. An entry of another shape is left out and a list that is
 * not one reads empty, so nothing stored can throw the next StoryArc reading over (story-arc-entity-core.js reads every
 * other name's `toLowerCase()`). A list it lacks is left out, so the collection an import writes over keeps its own,
 * as VectFox 3.6 and earlier exported none, and an export from before refused merge suggestions were carried in a file
 * has no list for them.
 *
 * @param {object|undefined} record - From getCollectionMeta, or a file's `settings`
 * @returns {{storyEntityMerges?: object, storyEntityCategories?: object, storyEntityWordKinds?: object,
 *   storyEntityWordKindsByUser?: object, storyEntityHiddenNames?: string[], storyEntityDismissedMerges?: string[]}}
 */
export function storyArcListsIn(record) {
    if (!record || typeof record !== 'object') return {};
    const sanitizerByField = {
        storyEntityMerges: mergesOfFile,
        storyEntityCategories: value => stringValuesOf(value, CATEGORY_VALUES),
        storyEntityWordKinds: value => stringValuesOf(value, WORD_KIND_VALUES),
        storyEntityWordKindsByUser: value => stringValuesOf(value, WORD_KIND_VALUES),
        storyEntityHiddenNames: stringNamesOf,
        storyEntityDismissedMerges: stringNamesOf,
    };
    return Object.fromEntries(['storyEntityMerges', 'storyEntityCategories', 'storyEntityWordKinds', 'storyEntityWordKindsByUser', 'storyEntityHiddenNames', 'storyEntityDismissedMerges']
        .filter(field => Object.hasOwn(record, field))
        .map(field => [field, sanitizerByField[field](record[field])]));
}

/**
 * The events pinned to Core Facts a file carries, by the hash each is stored under: undefined when it carries none, so
 * the collection's own stay.
 *
 * @param {object|undefined} fileSettings - The file's `settings`
 * @returns {number[]|undefined}
 */
export function pinnedHashesOfFile(fileSettings) {
    if (!Array.isArray(fileSettings?.pinnedEventHashes)) return undefined;
    return fileSettings.pinnedEventHashes.filter(Number.isSafeInteger);
}

/**
 * The name a file gives its collection when someone typed one. An export of a collection with no typed name carries
 * its ID as the name, so no ID is a typed name: neither the file's, nor the one it is imported under, nor any other
 * VectFox collection ID (parseCollectionId), as a file whose ID was changed by hand still carries the old one as its
 * name. With none, the imported collection shows the automatic name.
 *
 * @param {object|undefined} sourceCollection - The file's `collection`
 * @param {string} sourceId - The ID it is imported under, before it moves to this backend and account
 * @returns {string|undefined}
 */
export function typedNameOfFile(sourceCollection, sourceId) {
    const name = sourceCollection?.name;
    if (!name || typeof name !== 'string' || name === sourceCollection.id || name === sourceId) return undefined;
    return parseCollectionId(name).format === 'vectfox' ? undefined : name;
}

// ============================================================================
// Entity-Lore's record, as a file carries it
// ============================================================================

// The record's entry states and names-changed marks (RECORD_STATE and NAMES_CHANGED_BY in entity-lore-core.js).
const ENTITY_LORE_ENTRY_STATES = new Set(['written', 'not_named', 'named_by_user', 'same_as', 'deleted', 'in_lorebook']);
const ENTITY_LORE_NAMES_CHANGED_BY = new Set(['merge', 'match', 'split', 'allow_again']);
const isEntityLoreUid = uid => (typeof uid === 'string' && uid !== '') || (typeof uid === 'number' && Number.isFinite(uid));

/**
 * One entry of a file's Entity-Lore record, as its writers make it (entity-lore-core.js): its state, and the fields
 * that state carries — a written entry's uid as a string, the count and place it was written at and its text's hash,
 * a same-as entry's name, a lorebook entry's book, uid and title. readEntityLoreRecord keeps an entry on its state
 * alone, so this is stricter at the border: a written or lorebook entry without a uid that can be held, or a lorebook
 * entry without its book and title, is left out whole (it would otherwise declare a name written for a uid nobody
 * holds, and Entity-Lore would skip a write that is due), and a field of another shape is left out of an entry kept.
 * @param {unknown} entry
 * @returns {object|undefined} The entry to store, or undefined when it has not the shape of any entry
 */
function entityLoreEntryOfFile(entry) {
    if (!isPlainObject(entry) || !ENTITY_LORE_ENTRY_STATES.has(entry.state)) return undefined;
    if ((entry.state === 'written' || entry.state === 'in_lorebook') && !isEntityLoreUid(entry.uid)) return undefined;
    if (entry.state === 'in_lorebook' && (typeof entry.bookName !== 'string' || typeof entry.title !== 'string')) return undefined;
    const kept = { state: entry.state };
    if (isEntityLoreUid(entry.uid)) kept.uid = String(entry.uid);
    if (typeof entry.writtenAtEvents === 'number' && Number.isFinite(entry.writtenAtEvents)) kept.writtenAtEvents = entry.writtenAtEvents;
    if (typeof entry.lastReadEventSortKey === 'number' && Number.isFinite(entry.lastReadEventSortKey)) kept.lastReadEventSortKey = entry.lastReadEventSortKey;
    if (typeof entry.contentHash === 'string') kept.contentHash = entry.contentHash;
    if (typeof entry.sameAs === 'string') kept.sameAs = entry.sameAs;
    if (typeof entry.bookName === 'string') kept.bookName = entry.bookName;
    if (typeof entry.title === 'string') kept.title = entry.title;
    if (entry.isNamedByUser === true) kept.isNamedByUser = true;
    if (ENTITY_LORE_NAMES_CHANGED_BY.has(entry.namesChangedBy)) kept.namesChangedBy = entry.namesChangedBy;
    return kept;
}

/**
 * Entity-Lore's record a file carries, as importCollection writes it: the fields it has, each of the shape
 * readEntityLoreRecord reads (entity-lore-core.js) — a book name as a string, entries as entityLoreEntryOfFile
 * keeps them, locked names and kept-apart pairs as names. A record that is not an object gives none, so the
 * collection's own record stays, as when the file carries none.
 *
 * @param {object|undefined} fileSettings - The file's `settings`
 * @returns {{bookName?: string, entries?: object, lockedNames?: string[], keptApart?: {name: string, from: string}[]}|undefined}
 */
export function entityLoreOfFile(fileSettings) {
    if (!fileSettings || typeof fileSettings !== 'object') return undefined;
    const value = fileSettings.entityLore;
    if (!isPlainObject(value)) return undefined;
    const record = {};
    if (typeof value.bookName === 'string') record.bookName = value.bookName;
    if (isPlainObject(value.entries)) {
        const entries = {};
        for (const [name, entry] of Object.entries(value.entries)) {
            const kept = entityLoreEntryOfFile(entry);
            if (kept) entries[name] = kept;
        }
        record.entries = entries;
    }
    if (Array.isArray(value.lockedNames)) record.lockedNames = value.lockedNames.filter(isNameText);
    if (Array.isArray(value.keptApart)) {
        record.keptApart = value.keptApart
            .filter(pair => isPlainObject(pair) && isNameText(pair.name) && isNameText(pair.from))
            .map(({ name, from }) => ({ name, from }));
    }
    return record;
}

/**
 * What is wrong with the shape of a file's settings an import writes (StoryArc's lists, Entity-Lore's record), in
 * clauses for validateImportData's warnings: the import writes only what has its shape (storyArcListsIn,
 * entityLoreOfFile above), so a list or record it leaves out is said here, before the import asks.
 *
 * @param {object} fileSettings - The file's `settings`, an object
 * @returns {string[]} Warning clauses, each naming its field
 */
export function importSettingsWarnings(fileSettings) {
    const warnings = [];
    if (Object.hasOwn(fileSettings, 'storyEntityMerges') && fileSettings.storyEntityMerges != null) {
        const merges = fileSettings.storyEntityMerges;
        const malformed = !isPlainObject(merges)
            || Object.values(merges).some(others => !Array.isArray(others) || others.some(name => typeof name !== 'string'));
        if (malformed) warnings.push('its storyEntityMerges hold entries that are not lists of names, so only the names are imported');
    }
    if (Object.hasOwn(fileSettings, 'storyEntityHiddenNames') && fileSettings.storyEntityHiddenNames != null) {
        const hiddenNames = fileSettings.storyEntityHiddenNames;
        if (!Array.isArray(hiddenNames) || hiddenNames.some(name => typeof name !== 'string')) {
            warnings.push('its storyEntityHiddenNames are not a list of names, so only the names are imported');
        }
    }
    if (Object.hasOwn(fileSettings, 'storyEntityDismissedMerges') && fileSettings.storyEntityDismissedMerges != null) {
        const dismissedMerges = fileSettings.storyEntityDismissedMerges;
        if (!Array.isArray(dismissedMerges) || dismissedMerges.some(pair => typeof pair !== 'string')) {
            warnings.push('its storyEntityDismissedMerges are not a list of pairs of names, so only the pairs are imported');
        }
    }
    if (Object.hasOwn(fileSettings, 'entityLore') && fileSettings.entityLore != null) {
        const value = fileSettings.entityLore;
        if (!isPlainObject(value)) {
            warnings.push("its Entity-Lore record is not an object, so the collection here keeps its own");
        } else {
            if (Object.hasOwn(value, 'entries') && !isPlainObject(value.entries)) {
                warnings.push('its Entity-Lore entries are not an object, so none of them is imported');
            } else if (isPlainObject(value.entries)) {
                const droppedCount = Object.values(value.entries).filter(entry => !entityLoreEntryOfFile(entry)).length;
                if (droppedCount) {
                    warnings.push(`${counted(droppedCount, 'entry', 'entries')} of its Entity-Lore record ${droppedCount === 1 ? 'is' : 'are'} not ${droppedCount === 1 ? 'a record' : 'records'} that can be kept and ${droppedCount === 1 ? 'is' : 'are'} left out`);
                }
            }
            if (Object.hasOwn(value, 'lockedNames') && !(Array.isArray(value.lockedNames) && value.lockedNames.every(isNameText))) {
                warnings.push('its Entity-Lore locked names hold entries that are not names, so only the names are imported');
            }
            if (Object.hasOwn(value, 'keptApart') && !(Array.isArray(value.keptApart)
                && value.keptApart.every(pair => isPlainObject(pair) && isNameText(pair.name) && isNameText(pair.from)))) {
                warnings.push('its Entity-Lore kept-apart pairs hold entries that are not pairs of names, so only the pairs of names are imported');
            }
        }
    }
    return warnings;
}

// ============================================================================
// A chunk's metadata, as a file carries it
// ============================================================================

// The link types a stored link can hold (STORY_LINK_TYPE in story-arc-links-core.js), and the marks a name's
// sub_tags can carry are kept as written: what is checked here is the shape, each entry a link of that shape.
const STORY_LINK_TYPES_OF_FILE = new Set(['continues', 'caused_by', 'reveals']);
const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value);
const isWholeNumberOfFile = value => Number.isSafeInteger(value) && value >= 0;

// The fields a chunk's stored metadata carries and their shapes, by writer: an event's fields as EventBase stores
// them (eventbase-schema.js's event and eventbase-store.js's marker, with the ingestion fields its extractor adds),
// the payload fields every backend stamps (the built-in Qdrant's payload, lorebase-vectors.js's points), and a
// fork's chat_uuid (eventbase-fork-core.js). A field not listed here is not copied, and neither are a point's text
// and hash, which a point carries beside its metadata and the insert stamps from the chunk itself.
const METADATA_STRING_FIELDS = [
    'event_type', 'state_basis', 'scene_time', 'cause', 'result', 'summary', 'content_type', 'type', 'sourceId',
    'characterName', 'chatId', 'embeddingSource', 'embeddingModel', 'lorebookName', 'chat_uuid', 'source_datetime',
    'sensory_detail', 'habit',
];
// An updates link is null once the event it named is gone (updatesMovedToReplacements), and a chunk's name once the
// Chunk Visualizer clears it.
const METADATA_STRING_OR_NULL_FIELDS = ['DateTime', 'real_world_date', 'updates', 'name'];
const METADATA_NUMBER_FIELDS = [
    'importance', 'created_at', 'edited_at', 'read_started_at', 'timestamp', 'schema_version', 'eventbase_schema_version', 'partNumber',
];
const METADATA_WHOLE_NUMBER_FIELDS = [
    'source_window_start', 'source_window_end', 'window_event_order', 'timeline_sort_key', 'change_number',
];
const METADATA_BOOLEAN_FIELDS = ['should_persist', 'isSummaryChunk'];
const METADATA_STRING_LIST_FIELDS = ['characters', 'informed_characters', 'locations', 'items', 'concepts', 'open_threads', 'resolved_threads', 'factions'];

/**
 * A chunk's metadata as a file carries it, read once: the metadata to store — only the fields above, each of the
 * shape its readers assume — with what is wrong with the rest, as clauses for validateImportData. A field of
 * another shape is left out of the stored metadata and named as an error here, so a file is refused whole for one
 * (as a links file is) rather than written in part; the eventbase marker on a chunk with no event_id to name it is
 * a warning, and that chunk is stored as a plain chunk. Nothing here throws, on any metadata.
 *
 * @param {unknown} metadata - A chunk's `metadata`
 * @returns {{sanitized: object, errors: string[], warnings: string[]}}
 */
function analyzeChunkMetadata(metadata) {
    const errors = [];
    const warnings = [];
    const sanitized = {};
    if (metadata === undefined) return { sanitized, errors, warnings };
    if (!isPlainObject(metadata)) {
        errors.push('metadata that is not an object');
        return { sanitized, errors, warnings };
    }

    for (const field of METADATA_STRING_FIELDS) {
        if (!Object.hasOwn(metadata, field)) continue;
        if (typeof metadata[field] === 'string') sanitized[field] = metadata[field];
        else errors.push(`a ${field} that is not a string`);
    }
    for (const field of METADATA_STRING_OR_NULL_FIELDS) {
        if (!Object.hasOwn(metadata, field)) continue;
        if (typeof metadata[field] === 'string' || metadata[field] === null) sanitized[field] = metadata[field];
        else errors.push(`a ${field} that is not a string`);
    }
    for (const field of METADATA_NUMBER_FIELDS) {
        if (!Object.hasOwn(metadata, field)) continue;
        if (isFiniteNumber(metadata[field])) sanitized[field] = metadata[field];
        else errors.push(`a ${field} that is not a number`);
    }
    for (const field of METADATA_WHOLE_NUMBER_FIELDS) {
        if (!Object.hasOwn(metadata, field)) continue;
        if (isWholeNumberOfFile(metadata[field])) sanitized[field] = metadata[field];
        else errors.push(`a ${field} that is not a whole number`);
    }
    for (const field of METADATA_BOOLEAN_FIELDS) {
        if (!Object.hasOwn(metadata, field)) continue;
        if (typeof metadata[field] === 'boolean') sanitized[field] = metadata[field];
        else errors.push(`a ${field} that is not true or false`);
    }
    if (Object.hasOwn(metadata, 'messageIndex')) {
        if (isFiniteNumber(metadata.messageIndex) || metadata.messageIndex === null) sanitized.messageIndex = metadata.messageIndex;
        else errors.push('a messageIndex that is not a number');
    }
    if (Object.hasOwn(metadata, 'parentHash')) {
        if (isFiniteNumber(metadata.parentHash) || typeof metadata.parentHash === 'string' || metadata.parentHash === null) sanitized.parentHash = metadata.parentHash;
        else errors.push('a parentHash that is not a string or a number');
    }
    if (Object.hasOwn(metadata, 'entryUid')) {
        if (typeof metadata.entryUid === 'string' || isFiniteNumber(metadata.entryUid)) sanitized.entryUid = metadata.entryUid;
        else errors.push('an entryUid that is not a string or a number');
    }
    if (Object.hasOwn(metadata, 'conditions')) {
        if (isPlainObject(metadata.conditions) || metadata.conditions === null) sanitized.conditions = metadata.conditions;
        else errors.push('a conditions that is not an object');
    }

    for (const field of METADATA_STRING_LIST_FIELDS) {
        if (!Object.hasOwn(metadata, field)) continue;
        if (!Array.isArray(metadata[field])) {
            errors.push(`${field} that are not a list of names`);
            continue;
        }
        const names = stringNamesOf(metadata[field]);
        if (names.length !== metadata[field].length) errors.push(`${field} that hold a name that is not a string`);
        sanitized[field] = names;
    }
    if (Object.hasOwn(metadata, 'keywords')) {
        if (!Array.isArray(metadata.keywords)) {
            errors.push('keywords that are not a list of words');
        } else {
            const keywords = [];
            let malformed = false;
            for (const keyword of metadata.keywords) {
                if (typeof keyword === 'string') keywords.push(keyword);
                else if (isPlainObject(keyword) && typeof keyword.text === 'string') keywords.push({ text: keyword.text });
                else malformed = true;
            }
            if (malformed) errors.push('keywords that hold a word that is not a string');
            sanitized.keywords = keywords;
        }
    }
    if (Object.hasOwn(metadata, 'source_message_ids')) {
        if (!Array.isArray(metadata.source_message_ids)) {
            errors.push('source_message_ids that are not a list of ids');
        } else {
            const ids = metadata.source_message_ids.filter(Number.isSafeInteger);
            if (ids.length !== metadata.source_message_ids.length) errors.push('source_message_ids that hold an id that is not a whole number');
            sanitized.source_message_ids = ids;
        }
    }
    if (Object.hasOwn(metadata, 'source_message_hashes')) {
        if (!Array.isArray(metadata.source_message_hashes)) {
            errors.push('source_message_hashes that are not a list of hashes');
        } else {
            const hashes = metadata.source_message_hashes.filter(hash => typeof hash === 'string' || isFiniteNumber(hash));
            if (hashes.length !== metadata.source_message_hashes.length) errors.push('source_message_hashes that hold a hash that is not a string or a number');
            sanitized.source_message_hashes = hashes;
        }
    }
    if (Object.hasOwn(metadata, 'sub_tags')) {
        if (!isPlainObject(metadata.sub_tags)) {
            errors.push('a sub_tags that is not an object');
        } else {
            const subTags = {};
            let malformed = false;
            for (const [name, marks] of Object.entries(metadata.sub_tags)) {
                if (!Array.isArray(marks)) {
                    malformed = true;
                    continue;
                }
                const keptMarks = marks.filter(mark => typeof mark === 'string');
                if (keptMarks.length !== marks.length) malformed = true;
                subTags[name] = keptMarks;
            }
            if (malformed) errors.push('a sub_tags that holds marks that are not a list of names');
            sanitized.sub_tags = subTags;
        }
    }

    // Read as recall reads it: one its reader would not take changes nothing there, so it is left out and is no error.
    const evolution = evolutionOf(metadata);
    if (evolution) sanitized.evolution = evolution;

    if (Object.hasOwn(metadata, 'event_id')) {
        if (typeof metadata.event_id === 'string' && metadata.event_id !== '') sanitized.event_id = metadata.event_id;
        else errors.push('an event_id that is not a non-empty string');
    }
    if (Object.hasOwn(metadata, 'eventbase')) {
        if (metadata.eventbase === true) {
            if (sanitized.event_id) sanitized.eventbase = true;
            else warnings.push('the eventbase marker without an event_id');
        } else if (metadata.eventbase !== false) {
            errors.push('an eventbase marker that is not true or false');
        }
    }
    if (Object.hasOwn(metadata, 'story_links')) {
        if (metadata.story_links === null) {
            sanitized.story_links = null;
        } else if (!Array.isArray(metadata.story_links)) {
            errors.push('a story_links that is not a list of links');
        } else {
            const links = [];
            let malformed = false;
            for (const link of metadata.story_links) {
                if (isPlainObject(link) && typeof link.event_id === 'string' && link.event_id !== '' && STORY_LINK_TYPES_OF_FILE.has(link.type)) {
                    links.push({ event_id: link.event_id, type: link.type, thread: typeof link.thread === 'string' ? link.thread : '' });
                } else {
                    malformed = true;
                }
            }
            if (malformed) errors.push('a story_links that holds an entry that is not a link');
            // A list holding no link at all after the invalid ones are left out is no decision: the field is left
            // out whole, where an empty list the file wrote as decided stays decided.
            if (links.length > 0 || !malformed) sanitized.story_links = links;
        }
    }

    return { sanitized, errors, warnings };
}

/**
 * A chunk's metadata as an import stores it: only the fields above, each of the shape its readers assume, and
 * nothing else (analyzeChunkMetadata). A chunk a file marks an event (eventbase) with no event_id to name it by is
 * stored as a plain chunk.
 *
 * @param {unknown} metadata - A chunk's `metadata`
 * @returns {object}
 */
export function sanitizedChunkMetadata(metadata) {
    return analyzeChunkMetadata(metadata).sanitized;
}

/**
 * What is wrong with the shape of a chunk's metadata in a file, as clauses for validateImportData: errors for a
 * field of another shape than its readers assume, warnings for a chunk marked an event with no event_id. Never
 * throws, on any metadata.
 *
 * @param {unknown} metadata - A chunk's `metadata`
 * @returns {{errors: string[], warnings: string[]}}
 */
export function chunkMetadataAudit(metadata) {
    const { errors, warnings } = analyzeChunkMetadata(metadata);
    return { errors, warnings };
}

/**
 * StoryArc's lists in words, or '' when they hold no name.
 * @param {object} lists - From storyArcListsIn
 * @returns {string}
 */
function storyArcListWords(lists) {
    const words = STORY_ARC_LISTS
        .map(({ field, countNames, namesAre }) => ({ count: countNames(lists[field]), namesAre }))
        .filter(({ count }) => count > 0)
        .map(({ count, namesAre }) => `${counted(count, 'name')} ${namesAre}`);
    const dismissedCount = dismissedMergeCount(lists.storyEntityDismissedMerges);
    if (dismissedCount) words.push(`${counted(dismissedCount, 'merge suggestion')} refused`);
    return words.join(', ');
}

/**
 * The confirm's line for StoryArc's lists a file carries, or null when it carries none, or they hold no name.
 * @param {object|undefined} fileSettings - The file's `settings`
 * @returns {{text: string, name: string}|null}
 */
export function storyArcListsLine(fileSettings) {
    const words = storyArcListWords(storyArcListsIn(fileSettings));
    return words ? { text: "StoryArc's Entity tab:", name: words } : null;
}

/**
 * What importing a file writes over in the collection here with its ID, and what of that collection stays because the
 * file carries none, each as lines of the confirm. Both are empty when nothing here has the ID, or the collection that
 * has it holds nothing the import changes.
 *
 * @param {object} here - The collection here with the file's ID
 * @param {number|null} here.chunkCount - Its chunks; null when the backend could not count them
 * @param {boolean} here.hasStoryLinks - Whether its events can carry StoryArc links
 * @param {object} here.meta - Its record, as getCollectionMeta reads it
 * @param {number} here.chatLockCount - The chats it is locked to
 * @param {number} here.characterLockCount - The characters it is locked to
 * @param {{settings?: object, typedName?: string}} file - The file's `settings`, and the name typedNameOfFile gives it
 * @returns {{replaced: {text: string, name?: string}[], kept: {text: string, name: string}[]}}
 */
export function describeImportOverCollection(here, file) {
    const { meta } = here;
    const fileLists = storyArcListsIn(file.settings);
    const keptLists = storyArcListsIn(meta);
    const replaced = [];

    if (here.chunkCount === null) {
        replaced.push({ text: 'Deleted:', name: 'any chunks it holds, which the backend could not count (see the console)' });
    } else if (here.chunkCount > 0) {
        replaced.push({ text: 'Deleted:', name: `${counted(here.chunkCount, 'chunk')}${here.hasStoryLinks ? ', with the StoryArc links of their events' : ''}` });
    }
    for (const { field, countNames, namesAre } of STORY_ARC_LISTS) {
        if (!fileLists[field]) continue;
        delete keptLists[field];
        const hereCount = countNames(meta[field]);
        if (hereCount) replaced.push({ text: `Names ${namesAre} on StoryArc's Entity tab:`, name: `${hereCount}, with the file's ${countNames(fileLists[field])}` });
    }
    const hereDismissedCount = dismissedMergeCount(meta.storyEntityDismissedMerges);
    if (fileLists.storyEntityDismissedMerges !== undefined) delete keptLists.storyEntityDismissedMerges;
    if (hereDismissedCount && fileLists.storyEntityDismissedMerges) {
        replaced.push({ text: "Merge suggestions refused on StoryArc's Entity tab:", name: `${hereDismissedCount}, with the file's ${dismissedMergeCount(fileLists.storyEntityDismissedMerges)}` });
    }
    if (meta.entityLore && entityLoreOfFile(file.settings)) {
        replaced.push({ text: "Entity-Lore's record of the entries it wrote:", name: "with the file's" });
    }
    const herePinnedCount = meta.pinnedEventHashes?.length ?? 0;
    const filePins = pinnedHashesOfFile(file.settings);
    if (herePinnedCount && filePins) {
        replaced.push({ text: 'Events pinned to Core Facts:', name: `${herePinnedCount}, with the file's ${filePins.length}` });
    }
    if (meta.displayName && meta.displayName !== file.typedName) {
        replaced.push({ text: 'Name:', name: `${meta.displayName}, with ${file.typedName ?? 'the automatic name'}` });
    }
    const lockWords = [
        here.chatLockCount ? counted(here.chatLockCount, 'chat') : '',
        here.characterLockCount ? counted(here.characterLockCount, 'character') : '',
    ].filter(Boolean);
    if (lockWords.length) replaced.push({ text: 'Locked to:', name: `${lockWords.join(' and ')}, unlocked` });
    if (meta.autoSync) replaced.push({ text: 'Auto-sync:', name: 'on, turned off' });
    if (meta.enabled === false) replaced.push({ text: 'Paused:', name: 'yes, resumed' });

    const keptWords = [
        storyArcListWords(keptLists),
        meta.entityLore && !entityLoreOfFile(file.settings) ? "Entity-Lore's record of the entries it wrote" : '',
        herePinnedCount && !filePins ? counted(herePinnedCount, 'pinned event') : '',
    ].filter(Boolean);
    const kept = keptWords.length ? [{ text: 'Kept, as the file carries none:', name: keptWords.join(', ') }] : [];
    return { replaced, kept };
}
