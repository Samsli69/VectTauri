/**
 * ============================================================================
 * VECTFOX COLLECTION EXPORT/IMPORT
 * ============================================================================
 * Handles exporting collections to portable JSON files and importing them back.
 *
 * Exports include:
 * - Full chunk text and metadata
 * - Vector embeddings (for direct import without re-embedding)
 * - Embedding source/model info (so user knows what settings to use)
 *
 * On import, if user's settings match the export's source/model, vectors are
 * imported directly. Otherwise, user is warned to switch settings.
 *
 * @author Kritblade
 * ============================================================================
 */

import { getContext } from '../../sillytavern/chat.js';
import { getRequestHeaders } from '../../sillytavern/requests.js';
import { saveSettingsDebounced } from '../../sillytavern/settings.js';
import { getStringHash } from '../../sillytavern/identifiers.js';
import { copiedPointId, getBackend, getSavedHashes, insertVectorItems, purgeVectorIndex, qdrantTarget } from '../vector-backend/index.js';
import {
    getCollectionMeta,
    setCollectionMeta,
    clearCollectionLock,
    getCollectionCharacterLockCount,
    getCollectionLockCount,
    getEffectiveScope,
} from './collection-metadata.js';
import {
    clearStateOfDeletedOrImportedCollection,
    collectionNameOf,
    discoveredIndexesOf,
    registerCollection,
} from './collection-loader.js';
import {
    chunkMetadataAudit,
    entityLoreOfFile,
    importSettingsWarnings,
    pinnedHashesOfFile,
    sanitizedChunkMetadata,
    storyArcListsOfFile,
    typedNameOfFile,
} from './collection-import-core.js';
import { retiredContentKindOf } from './retired-content-collections-core.js';
import { accountHandlesOf } from './collection-ownership-core.js';
import { accountPersonaNames } from '../../sillytavern/personas.js';
import { COLLECTION_PREFIXES, buildRegistryKey, normalizeBackendForId, remapCollectionIdToBackend, remapCollectionIdToHandle, sanitizeHandleId } from '../../shared/collection-ids.js';
import { getModelField, getModelFromSettings } from '../embedding/index.js';
import { progressTracker } from '../../shared/progress-tracker.js';
import { log } from '../../sillytavern/log.js';
import { formatBytes, utf8ByteLength } from '../../shared/byte-size.js';
import { exportFileHeader } from '../../shared/export-file-header.js';
import { MAX_PNG_PAYLOAD_BYTES } from './png-export.js';

// ============================================================================
// HELPERS
// ============================================================================

// Scope resolution: getEffectiveScope in src/features/collections/collection-metadata.js, the single
// source of truth — see Doc/technical/collection_helper.md (scope handling).

// ============================================================================
// CONSTANTS
// ============================================================================

/** File extension for VectFox exports */
export const EXPORT_FILE_EXTENSION = '.vectfox.json';

/** Whether a value read from a file (or given to an import) is an object of fields, never a list: the guard every read of a file's fields takes first, so a file of any JSON shape gives errors rather than a throw. */
const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Why a file of several collections cannot be imported as one collection: an import writes one collection (importCollection, readImportTarget), and no file this feature writes holds several. */
const SEVERAL_COLLECTIONS_REFUSAL = 'This export file holds several collections, so it cannot be imported as one collection. Import each collection from a file of its own.';

/** Chunks one export read asks for at most. An export that returns this many may be truncated (a collection of
 * exactly this size is reported truncated too — the false positive is accepted rather than silent loss). */
const EXPORT_CHUNK_LIMIT = 50000;

/** How long a Similharity answer may take before a chunks read is given up, aligned on the built-in Qdrant path's
 * 60 s request timeout (builtin-qdrant.js). This read is handed no caller's signal. */
const PLUGIN_FETCH_TIMEOUT_MS = 60_000;

/**
 * The bytes an export's JSON takes, the way each format writes it: pretty-printed for the `.vectfox.json` download,
 * compact for the JSON text a PNG card embeds. A collection's chunks are summed one by one, so an export near the
 * 400 MiB import cap is measured without first building its whole string in memory; any other shape is serialized
 * whole, as the file would be.
 *
 * @param {object} exportData - The export object
 * @param {{pretty?: boolean}} [options] - pretty: the download's 2-space JSON (true), else the PNG's compact JSON
 * @returns {number} UTF-8 bytes of the JSON text
 */
export function serializedExportBytes(exportData, { pretty = true } = {}) {
    const chunks = Array.isArray(exportData?.chunks) ? exportData.chunks : null;
    if (!chunks) return utf8ByteLength(JSON.stringify(exportData, null, pretty ? 2 : 0));
    // What the root file weighs with its chunks list emptied: its header, settings, stats and the `"chunks": []`.
    const skeleton = { ...exportData, chunks: [] };
    const skeletonBytes = utf8ByteLength(JSON.stringify(skeleton, null, pretty ? 2 : 0));
    let chunksBytes = 0;
    for (const chunk of chunks) {
        const text = JSON.stringify(chunk, null, pretty ? 2 : 0) ?? 'null';
        // Inside the file each chunk sits at four spaces of indentation: every one of its lines gains four spaces.
        chunksBytes += utf8ByteLength(text) + (pretty ? 4 * (text.split('\n').length) : 0);
    }
    // `[]` becomes `[`, the items, `]`: commas separate items; pretty JSON adds a newline after `[`, one before `]`
    // (the empty array already held `[` and `]`), and `,\n` between items — nothing for no item.
    const brackets = chunks.length === 0 ? 0 : (pretty ? 2 * chunks.length + 2 : chunks.length - 1);
    return skeletonBytes + chunksBytes + brackets;
}

/**
 * Why an export would be refused by the import, or '' when it fits. A JSON download is measured pretty-printed
 * against MAX_IMPORT_FILE_BYTES; a PNG card's embedded compact JSON against the smaller payload it can be read back
 * from. The two differ, so neither format's ceiling is applied to the other.
 *
 * @param {object} exportData - The export object
 * @param {{format?: 'json'|'png', maxBytes?: number}} [options] - format: the download the caller prepares; maxBytes
 *   overrides the format's ceiling (tests, and a caller with its own limit)
 * @returns {{bytes: number, limit: number, problem: string}} problem: why an import would refuse it, '' when it fits
 */
export function exportSizeLimitProblem(exportData, { format = 'json', maxBytes } = {}) {
    const isPng = format === 'png';
    const limit = maxBytes ?? (isPng ? MAX_PNG_PAYLOAD_BYTES : MAX_IMPORT_FILE_BYTES);
    const bytes = serializedExportBytes(exportData, { pretty: !isPng });
    if (bytes <= limit) return { bytes, limit, problem: '' };
    return {
        bytes,
        limit,
        problem: isPng
            ? `its data would take ${formatBytes(bytes)}, over the ${formatBytes(limit)} a PNG card can be imported from; export it as JSON instead`
            : `the file would take ${formatBytes(bytes)}, over the ${formatBytes(limit)} an import accepts; split the collection into smaller ones`,
    };
}

/** The refusal an export over its format's import ceiling gives, naming both sizes. */
function exportTooLargeError(bytes, limit) {
    return new Error(`This export is too large to import: the file would take ${formatBytes(bytes)}, over the ${formatBytes(limit)} an import accepts, so it was not downloaded.`);
}

/**
 * What an export file holds: 'collection' for a collection export, of one collection or several (`type: 'multi'`),
 * or the `type` a row's own file names, as a StoryArc links file and LoreBase's keys and vectors files do. The
 * Database Browser's Import a collection takes a collection file, and a LoreBase file into the lorebook it names, and
 * names the row that takes a StoryArc links file.
 * @param {unknown} data - Parsed JSON
 * @returns {string}
 */
export function exportFileKind(data) {
    return typeof data?.type === 'string' && data.type !== 'multi' ? data.type : 'collection';
}

// Backend-name helpers (normalizeBackendForId, remapCollectionIdToBackend) come from
// src/shared/collection-ids.js, the single source of truth — see Doc/technical/collection_helper.md
// (single-source-of-truth rule).

// ============================================================================
// EXPORT FUNCTIONS
// ============================================================================

/**
 * Fetches chunks with vectors from the backend
 * @param {string} collectionId - Collection to fetch from
 * @param {object} settings - VectFox settings
 * @param {{source?: string, model?: string}} [index] - The collection's own source and model, from its discovery: the
 *   Standard backend keeps one index per model, so a collection embedded with another model is read in its own
 * @returns {Promise<Array>} Chunks with vectors
 */
async function fetchChunksWithVectors(collectionId, settings, index = {}) {
    const backendName = settings.vector_backend || 'standard';
    const target = backendName === 'qdrant' ? qdrantTarget(collectionId, settings) : { collectionId, filters: {} };
    // The collection's own index when the caller names it, else the embedding model set now.
    const source = index.source || settings.embedding_provider || 'transformers';
    const model = index.source ? index.model || '' : getModelFromSettings(settings);
    const response = await fetch('/api/plugins/similharity/chunks/list', {
        method: 'POST',
        headers: getRequestHeaders(),
        signal: AbortSignal.timeout(PLUGIN_FETCH_TIMEOUT_MS),
        body: JSON.stringify({
            backend: backendName === 'standard' ? 'vectra' : backendName,
            collectionId: target.collectionId,
            filters: target.filters,
            source,
            model,
            limit: EXPORT_CHUNK_LIMIT, // High limit to get all chunks; EXPORT_CHUNK_LIMIT is where exports say so
            includeVectors: true, // Include the actual embedding vectors
            // Qdrant scroll batch — pure read, no indexing overhead, so push past the
            // default 100 to amortize round-trip latency. 500 keeps each scroll well
            // under Qdrant's 16-32 MB/request target even for 4096-dim + long text.
            scrollLimit: 500,
        }),
    });

    if (!response.ok) {
        // The status rides on the error so a snapshot caller can tell an absent collection (404, nothing to
        // restore) from a real read failure without parsing the message.
        throw Object.assign(new Error(`Failed to fetch chunks: ${response.status} ${response.statusText}`), { status: response.status });
    }

    const data = await response.json();
    if (!data.success || !data.items) {
        throw new Error('Invalid response from chunks API');
    }

    return data.items;
}

/**
 * Fetches every chunk of a collection in the portable shape that export files
 * store and the import path inserts: `{ hash, text, index, vector, metadata }`.
 *
 * Qdrant returns `vector` as a plain array for unnamed-vector collections, but as
 * `{ '': [dense], text_sparse: {indices, values} }` for named-vector collections
 * (nativeSparse). The dense array is unwrapped so the import side
 * (`Array.isArray`) accepts it and inserts without re-embedding; the sparse
 * vector is recomputed from the text on insert. `vector` is null when the
 * backend returned none.
 *
 * @param {string} collectionId - Collection to fetch from
 * @param {object} settings - VectFox settings
 * @param {{source?: string, model?: string}} [index] - The collection's own source and model (fetchChunksWithVectors)
 * @returns {Promise<Array<{ hash: number|string, text: string, index: number, vector: number[]|null, metadata: object }>>}
 */
export async function fetchPortableChunks(collectionId, settings, index = {}) {
    const rawChunks = await fetchChunksWithVectors(collectionId, settings, index);
    return rawChunks.map(item => {
        const meta = item.metadata || item;
        let rawVector = item.vector || meta.vector || null;
        if (rawVector && typeof rawVector === 'object' && !Array.isArray(rawVector)) {
            rawVector = rawVector[''] ?? null;
        }
        return {
            hash: meta.hash || item.hash,
            text: meta.text || item.text || '',
            index: meta.index ?? item.index,
            vector: rawVector,
            metadata: {
                ...meta,
                keywords: meta.keywords || [],
            },
        };
    });
}

/**
 * Whether a collection's vectors live in Qdrant, and so in one of the two layouts "One shared collection" can have
 * written them in: the shared collection or a collection of its own.
 *
 * @param {object} settings - VectFox settings
 * @returns {boolean}
 */
function isQdrantBackend(settings) {
    return (settings.vector_backend || 'standard') === 'qdrant';
}

/**
 * The settings for the other Qdrant layout than the one "One shared collection" points at now: a collection written
 * before the option was switched still sits there, and deleteCollection purges it too (`_isDeletedEverywhere`).
 *
 * @param {object} settings - VectFox settings
 * @returns {object}
 */
function otherQdrantLayoutSettings(settings) {
    return { ...settings, qdrant_multitenancy: !settings.qdrant_multitenancy, qdrant_shared_collection: null };
}

/**
 * The settings for reading or restoring one Standard index discovery named ({source, model}). The current embedding
 * source and model read with the settings as they are; another index is named by its provider and model field, with
 * no current connection profile (a profile names the server and model of the settings' own index). Sources whose
 * model only a connection profile names (llama.cpp, KoboldCPP, Custom) cannot be named this way: null.
 *
 * @param {object} settings - VectFox settings
 * @param {{source: string, model: string}} index - A discovered Standard index
 * @returns {object|null}
 */
function settingsForIndex(settings, index) {
    if (!index?.source) return settings;
    if (index.source === settings.embedding_provider
        && (index.model || '') === (getModelFromSettings(settings) || '')) return settings;
    const { embedding_connection_profile_id: _profileId, ...manualSettings } = settings;
    const modelField = getModelField(index.source);
    if (modelField) return { ...manualSettings, embedding_provider: index.source, [modelField]: index.model || '' };
    if (index.source === 'transformers') return { ...manualSettings, embedding_provider: 'transformers' };
    return null;
}

/**
 * The Standard indexes discovery last found for the collection an import writes over: every {source, models} folder
 * holding it, so the snapshot, the confirm and the purge cover them all. The plugin reports the Standard backend as
 * 'vectra' or 'standard', while buildRegistryKey names it 'vectra' for the settings: try both forms.
 *
 * @param {string} collectionId - Bare collection ID
 * @param {string} registryKey - "backend:id" the import writes metadata under
 * @returns {Array<{source: string, models: object[]}>}
 */
function discoveredImportSourcesOf(collectionId, registryKey) {
    const found = discoveredIndexesOf(registryKey)
        ?? discoveredIndexesOf(`standard:${collectionId}`)
        ?? discoveredIndexesOf(`vectra:${collectionId}`);
    return (found?.sources ?? []).filter(entry => entry && typeof entry.source === 'string' && entry.source);
}

/**
 * Every place an overwrite import reads the collection it replaces from: both Qdrant layouts for a Qdrant
 * collection (the current one first), every discovered Standard index for a Standard collection, else the one place
 * the current settings name.
 *
 * @param {object} settings - VectFox settings
 * @param {Array<{source: string, models: object[]}>} [discoveredSources] - The target's discovered Standard indexes
 * @returns {Array<{settings: object, index: {source?: string, model?: string}}>}
 */
function importReadPlaces(settings, discoveredSources = []) {
    if (isQdrantBackend(settings)) {
        return [
            { settings, index: {} },
            { settings: otherQdrantLayoutSettings(settings), index: {} },
        ];
    }
    if (discoveredSources.length === 0) return [{ settings, index: {} }];
    return discoveredSources.flatMap(({ source, models }) => {
        const foundModels = Array.isArray(models) && models.length > 0 ? models : [null];
        return foundModels.map(model => ({ settings, index: { source, model: model?.path ?? '' } }));
    });
}

/**
 * The settings for an overwrite import's purge: both Qdrant layouts for a Qdrant collection, as deleteCollection
 * purges them (`_isDeletedEverywhere`), or every discovered Standard index (`_discoveredSources`).
 *
 * @param {object} settings - VectFox settings
 * @param {Array<{source: string, models: object[]}>} [discoveredSources] - The target's discovered Standard indexes
 * @returns {object}
 */
function importPurgeSettings(settings, discoveredSources = []) {
    if (isQdrantBackend(settings)) return { ...settings, _isDeletedEverywhere: true };
    return discoveredSources.length > 0 ? { ...settings, _discoveredSources: discoveredSources } : settings;
}

/**
 * The hashes one place holds, through the backend when the index can be named through settings, or by reading the
 * index directly for a profile-only source settings cannot name.
 *
 * @param {string} collectionId - Collection to count
 * @param {object} settings - VectFox settings
 * @param {{settings: object, index: {source?: string, model?: string}}} place - Place to read
 * @returns {Promise<Array>}
 */
async function countHashesAtPlace(collectionId, settings, place) {
    const readSettings = place.index.source ? settingsForIndex(settings, place.index) : place.settings;
    if (readSettings) return getSavedHashes(collectionId, readSettings);
    const chunks = await fetchPortableChunks(collectionId, place.settings, place.index);
    return chunks.filter(chunk => chunk.text && chunk.text.trim()).map(chunk => chunk.hash);
}

/**
 * Distinct chunk hashes the collection holds where an overwrite import replaces it: across both Qdrant layouts for a
 * Qdrant collection or every discovered Standard index, the same chunk in two places counting once, so the confirm
 * states what the import really deletes.
 *
 * @param {string} collectionId - Collection to count
 * @param {object} settings - VectFox settings
 * @param {Array<{source: string, models: object[]}>} [discoveredSources] - The target's discovered Standard indexes
 * @returns {Promise<number>}
 */
async function countChunksForImport(collectionId, settings, discoveredSources = []) {
    const places = importReadPlaces(settings, discoveredSources);
    if (places.length === 1) return (await countHashesAtPlace(collectionId, settings, places[0])).length;
    const hashes = new Set();
    for (const place of places) {
        for (const hash of await countHashesAtPlace(collectionId, place.settings, place)) hashes.add(hash);
    }
    return hashes.size;
}

/**
 * The snapshot an overwrite import takes of the collection it is about to purge, through the same read an export
 * makes, across every place that collection can hold points: both Qdrant layouts, or every discovered Standard index.
 * One chunk found in two places is kept once, under the first place that holds it, and put back there (a Standard
 * index whose source only a profile can name, which settings cannot target, falls back to the current settings). An
 * absent collection (404, or the empty answer the built-in transports give for one) snapshots empty — there is nothing
 * to restore — while a real capture error propagates, and the import aborts before it purges.
 *
 * @param {string} collectionId - Collection to snapshot
 * @param {object} settings - VectFox settings
 * @param {Array<{source: string, models: object[]}>} [discoveredSources] - The target's discovered Standard indexes
 * @returns {Promise<{chunks: Array, parts: Array<{settings: object, chunks: Array}>, rawCount: number}>} The
 *   collection's content points in the portable chunk shape, grouped by the place they are restored to, and how many
 *   points the capped read of one place returned before filtering (the most of any). The raw count is what the caller
 *   checks against the export limit: the read is capped on raw points, so filtering first would let a
 *   truncated snapshot under the limit hide behind its sentinel (raw 50 000 − sentinel = 49 999 content).
 */
async function captureRollbackSnapshot(collectionId, settings, discoveredSources = []) {
    const parts = [];
    const seen = new Set();
    let rawCount = 0;
    for (const place of importReadPlaces(settings, discoveredSources)) {
        let chunks;
        try {
            chunks = await fetchPortableChunks(collectionId, place.settings, place.index);
        } catch (error) {
            if (error?.status === 404) continue;
            throw error;
        }
        rawCount = Math.max(rawCount, chunks.length);
        const restoreSettings = place.index.source ? (settingsForIndex(settings, place.index) ?? settings) : place.settings;
        const part = [];
        for (const chunk of chunks) {
            // The backend's sentinel/metadata point rides along the read with no text or hash; it is not content,
            // the insert path rewrites it, and reinserting it as a chunk would fail on its missing hash.
            if (!(chunk.text && chunk.text.trim())) continue;
            const key = chunk.hash !== undefined && chunk.hash !== null
                ? `h:${chunk.hash}`
                : `t:${chunk.text}\u001f${chunk.index}`;
            if (seen.has(key)) continue;
            seen.add(key);
            part.push(chunk);
        }
        if (part.length > 0) parts.push({ settings: restoreSettings, chunks: part });
    }
    return { chunks: parts.flatMap(part => part.chunks), parts, rawCount };
}

// Where an import tries the embedding server (proveSnapshotRestorable). Discovery skips IDs with this prefix
// (getCollectionFilterReason), so one a failed purge leaves behind never shows as a collection.
const EMBEDDING_TRIAL_COLLECTION_ID = '__vectfox_import_embedding_trial';

/**
 * Proves a rollback could put a snapshot back, before the collection it was taken of is purged. A Standard collection
 * whose vectors SillyTavern's own store keeps (Ollama, Transformers) reads back without them, so restoring it embeds
 * every chunk again: with the embedding server down, the purge would lose it for good. Each part of the snapshot is
 * proven with its own settings, the ones the rollback puts it back with: an old index whose provider cannot embed
 * again fails the proof before anything is purged instead of being lost. One such chunk per part goes through the
 * insert a rollback makes, into a collection of its own. A part that holds its vectors needs no server.
 *
 * @param {Array<{settings: object, chunks: Array}>} parts - The snapshot's parts (captureRollbackSnapshot)
 * @throws {Error} When a part's chunk cannot be embedded
 */
async function proveSnapshotRestorable(parts) {
    for (const part of parts) {
        const unembedded = part.chunks.find(chunk => !Array.isArray(chunk.vector));
        if (!unembedded) continue;
        try {
            await insertChunksWithVectors(EMBEDDING_TRIAL_COLLECTION_ID, [unembedded], part.settings);
        } finally {
            await purgeVectorIndex(EMBEDDING_TRIAL_COLLECTION_ID, part.settings);
        }
    }
}

// How an export works out the windows read it writes for EventBase's pointer: index.js hands it EventBase's
// windowsReadForExport at startup, so this feature does not import eventbase.
let eventBaseWindowsForExport = null;

/**
 * Sets how an export works out the windows read it writes for EventBase's pointer.
 * @param {(recordWindows: string[], chunks: object[]) => string[]} windowsRead
 */
export function setEventBaseWindowsForExport(windowsRead) {
    eventBaseWindowsForExport = windowsRead;
}

/**
 * EventBase's pointer as a file carries it: every window read, the record's and those the exported events show, so
 * the file stands on its own on any backend, and no trim mark, as the imported record lists them all. A refused
 * end-of-chat purge stays behind too: it names this chat's deleted end, not the collection's state on another account,
 * and so does a pending automatic link retry wait, which is local and time-bound.
 *
 * @param {object} progress - The collection's eventbaseProgress
 * @param {object[]} chunks - The exported points
 * @returns {object}
 */
function exportedEventBaseProgress(progress, chunks) {
    if (!eventBaseWindowsForExport) throw new Error('no windows-read function set: index.js calls setEventBaseWindowsForExport() at startup');
    const parts = { ...progress };
    delete parts.isTrimmed;
    delete parts.deletedTailRefusal;
    delete parts.autoLinkRetry;
    const extractedWindows = eventBaseWindowsForExport(parts.extractedWindows ?? [], chunks);
    if (extractedWindows.length > 0) parts.extractedWindows = extractedWindows;
    return parts;
}

/**
 * Exports a single collection to a portable JSON format (includes vectors)
 * @param {string} collectionId - The collection to export
 * @param {object} settings - VectFox settings
 * @param {object} collectionInfo - Optional collection info (backend, source, model)
 * @returns {Promise<object>} Export data object
 */
export async function exportCollection(collectionId, settings, collectionInfo = {}) {
    if (!collectionInfo.quiet) progressTracker.show('Exporting Collection', 3, 'Steps');
    if (!collectionInfo.quiet) progressTracker.updateCurrentItem(collectionId);

    // Use collection-specific settings if provided (for multi-backend support). The collection's own source and
    // model, when the caller discovered them, name the index the chunks are read from: the Standard backend keeps one
    // index per model, and the settings name the model set now.
    const exportSettings = {
        ...settings,
        vector_backend: collectionInfo.backend || settings.vector_backend,
    };
    const exportIndex = { source: collectionInfo.source, model: collectionInfo.model };

    try {
        // Step 1: Get collection metadata
        if (!collectionInfo.quiet) progressTracker.updateProgress(1, 'Loading metadata...');
        // Metadata (display name, StoryArc's lists, …) lives under the
        // registry-key form; callers pass the bare ID.
        const collectionMeta = getCollectionMeta(buildRegistryKey(collectionId, exportSettings));

        // Step 2: Get all chunks WITH vectors
        if (!collectionInfo.quiet) progressTracker.updateProgress(2, 'Loading chunks and vectors...');
        const chunks = await fetchPortableChunks(collectionId, exportSettings, exportIndex);
        // At the limit the read may have stopped short of the whole collection: say so on the file and to the
        // user, rather than presenting a partial export as complete.
        const truncated = chunks.length >= EXPORT_CHUNK_LIMIT;
        if (truncated) {
            log.warn(`VectFox Export: ${collectionId} reached the ${EXPORT_CHUNK_LIMIT}-chunk export limit, so this export may be truncated and missing chunks beyond the limit.`);
        }

        if (!collectionInfo.quiet) progressTracker.updateChunks(chunks.length);

        // Step 3: Build export object
        if (!collectionInfo.quiet) progressTracker.updateProgress(3, 'Building export...');

        // Get vector dimension from first chunk that has a vector
        const sampleVector = chunks.find(c => c.vector)?.vector;
        const vectorDimension = sampleVector ? sampleVector.length : null;
        const chunksWithVectors = chunks.filter(c => c.vector).length;

        // Header provenance (Lot A W2): the header declares the model the CARRIED VECTORS
        // were made by, read from the chunks' own poinçons — never the current settings'
        // model, which used to let an importer reuse another model's vectors under its
        // own label forever. Every vector chunk stamped with one same pair declares it;
        // mixed or partly stamped chunks declare none ('') — canUseVectors then cannot
        // match on source and the import re-embeds, rather than trusting a claim nobody
        // attested. Legacy chunks carrying no poinçon at all fall back to
        // the CALLER's discovered source/model for this collection (collectionInfo, from
        // the backend scan — not the settings): a discovered source with model '' keeps
        // the pre-existing empty-model import acceptance, without inventing a model.
        const vectorChunks = chunks.filter(c => c.vector);
        const poincons = vectorChunks.map(chunk => {
            const meta = chunk.metadata || {};
            return typeof meta.embeddingModel === 'string' && meta.embeddingModel
                ? { source: typeof meta.embeddingSource === 'string' ? meta.embeddingSource : '', model: meta.embeddingModel }
                : null;
        });
        let headerEmbedding;
        if (vectorChunks.length > 0 && poincons.every(Boolean)) {
            const distinct = [...new Map(poincons.map(p => [`${p.source}\u001f${p.model}`, p])).values()];
            headerEmbedding = distinct.length === 1 ? distinct[0] : { source: '', model: '' };
        } else if (vectorChunks.length > 0 && poincons.some(Boolean)) {
            // Partiellement tamponnés : les uns attestent un modèle, les autres rien —
            // aucun modèle ne peut être déclaré pour l'ensemble.
            headerEmbedding = { source: '', model: '' };
        } else {
            headerEmbedding = { source: collectionInfo.source || '', model: collectionInfo.model || '' };
        }

        const exportData = {
            ...exportFileHeader(),

            // Embedding info - CRITICAL for import compatibility
            // NOTE: source + model must match for vectors to be compatible
            // backend is just storage location - vectors work across backends
            embedding: {
                source: headerEmbedding.source,
                model: headerEmbedding.model,
                backend: exportSettings.vector_backend || 'standard', // For reference only
                dimension: vectorDimension,
                hasVectors: chunksWithVectors > 0,
            },

            // Collection info
            collection: {
                id: collectionId,
                name: collectionMeta.displayName || collectionId,
                description: collectionMeta.description || '',
                contentType: collectionMeta.contentType || detectContentType(collectionId),
                // collectionMeta.scope is auto-resolved by getCollectionMeta
                // — see Doc/technical/collection_helper.md (scope handling).
                scope: collectionMeta.scope,
                tags: collectionMeta.tags || [],
                color: collectionMeta.color,
                createdAt: collectionMeta.createdAt,
            },

            // Settings that affect behavior
            settings: {
                // StoryArc's merged entity names, and the names its Entity tab hides
                storyEntityMerges: collectionMeta.storyEntityMerges || {},
                storyEntityHiddenNames: collectionMeta.storyEntityHiddenNames || [],
                // Merge suggestions the user refused, so StoryArc never offers them again
                storyEntityDismissedMerges: collectionMeta.storyEntityDismissedMerges || [],
                // EventBase's pointer, how far it has read the chat into this collection, so its import carries on from there
                ...(collectionMeta.eventbaseProgress ? { eventbaseProgress: exportedEventBaseProgress(collectionMeta.eventbaseProgress, chunks) } : {}),
                // Entity-Lore's record of the entries written from these events, and of the names it checked
                ...(collectionMeta.entityLore ? { entityLore: collectionMeta.entityLore } : {}),
                // The events pinned to Core Facts, by the hash an import stores each under again. Always written, an
                // empty list included, so importing over a collection clears the pins the file carries none of; a
                // file from before this field reads undefined and leaves the collection's own pins.
                pinnedEventHashes: collectionMeta.pinnedEventHashes || [],
            },

            // Chunks (text + metadata + vectors)
            chunks: chunks,

            // Whether the read reached the export limit, so the file may hold only part of the collection
            truncated,

            // Stats
            stats: {
                chunkCount: chunks.length,
                truncated,
                chunksWithVectors,
                hasText: chunks.filter(c => c.text).length,
                hasKeywords: chunks.filter(c => c.metadata?.keywords?.length > 0).length,
            },
        };

        // The caller names the format it prepares (JSON download, PNG card): an export an import would refuse is
        // refused here, before download, rather than written as a file the import rejects. Each format is measured
        // as it is written — pretty JSON against the import file cap, compact PNG payload against its read-back cap.
        const format = collectionInfo.format === 'png' ? 'png' : collectionInfo.format === 'json' ? 'json' : null;
        if (format) {
            const { problem } = exportSizeLimitProblem(exportData, { format, maxBytes: collectionInfo.maxExportBytes });
            if (problem) throw new Error(`Export refused: ${problem}.`);
        }

        if (!collectionInfo.quiet) progressTracker.complete(true, `Exported ${chunks.length} chunks${truncated ? ' (truncated at the export limit)' : ''}`);
        return exportData;

    } catch (error) {
        if (!collectionInfo.quiet) progressTracker.addError(error.message);
        if (!collectionInfo.quiet) progressTracker.complete(false, 'Export failed');
        throw error;
    }
}

/**
 * Downloads export data as a JSON file
 * @param {object} exportData - The export data object, or a ready Blob
 * @param {string} filename - Optional filename (without extension)
 * @param {{maxImportBytes?: number}} [options] - maxImportBytes overrides MAX_IMPORT_FILE_BYTES (tests and callers
 *   with their own ceiling)
 * @throws {Error} When the file would exceed the import ceiling, so no file is written that an import would refuse
 */
export function downloadExport(exportData, filename = null, { maxImportBytes = MAX_IMPORT_FILE_BYTES } = {}) {
    const defaultName = exportData.type === 'multi'
        ? `vectfox-export-${exportData.stats.totalCollections}-collections`
        : `vectfox-${exportData.collection?.id || 'collection'}`;

    const rawName = filename || defaultName;
    // Strip emojis, colons, and other characters that are invalid or ugly in filenames.
    // Preserves letters (including CJK), digits, hyphens, dots, and underscores.
    const sanitized = String(rawName)
        .replace(/\p{Emoji_Presentation}|\p{Extended_Pictographic}/gu, '')
        // eslint-disable-next-line no-control-regex -- control characters are not allowed in file names
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
        .replace(/\s+/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '')
        .substring(0, 120)
        || defaultName;

    const finalFilename = sanitized + EXPORT_FILE_EXTENSION;

    let blob;
    if (exportData instanceof Blob) {
        if (exportData.size > maxImportBytes) throw exportTooLargeError(exportData.size, maxImportBytes);
        blob = exportData;
    } else {
        // The JSON the file holds, measured before the Blob and the download it would produce: a file an import
        // would refuse (its size cap) is not offered.
        const json = JSON.stringify(exportData, null, 2);
        const bytes = utf8ByteLength(json);
        if (bytes > maxImportBytes) throw exportTooLargeError(bytes, maxImportBytes);
        blob = new Blob([json], { type: 'application/json' });
    }
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = finalFilename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    log.lifecycle(`VectFox Export: Downloaded ${finalFilename}`);
}

// ============================================================================
// IMPORT FUNCTIONS
// ============================================================================

/**
 * Validates an import file structure and checks embedding compatibility
 * @param {object} data - Parsed JSON data
 * @param {object} currentSettings - Current VectFox settings (to check compatibility)
 * @returns {{ valid: boolean, errors: string[], warnings: string[], compatible: boolean, embeddingInfo: object }}
 */
export function validateImportData(data, currentSettings = {}) {
    const errors = [];
    const warnings = [];
    const settings = isPlainObject(currentSettings) ? currentSettings : {};
    const emptyStats = { collectionCount: 0, totalChunks: 0, chunksWithVectors: 0 };

    // A file may be any JSON a person picked, so every read below takes a shape guard first: whatever shape it
    // has not, it is an error here, never a throw (the Database Browser validates after reading, before asking).
    if (!isPlainObject(data)) {
        return {
            valid: false,
            errors: ['Export file is not an object'],
            warnings,
            compatible: true,
            embeddingInfo: null,
            truncated: false,
            stats: emptyStats,
        };
    }

    // Check version
    if (data.version === undefined || data.version === null || data.version === '') {
        errors.push('Missing version field');
    } else if (typeof data.version !== 'string') {
        errors.push('Version field is not a string');
    } else if (!data.version.startsWith('1.')) {
        warnings.push(`Export version ${data.version} may not be fully compatible`);
    }

    // Check for collections. A file of several collections is read collection by collection below, each refused
    // for its own reasons, and refused whole at the end: an import writes one collection, so a several-collection
    // file validated clean here would only fail later with no collection ID at all.
    const isMulti = data.type === 'multi';
    const collections = isMulti ? (Array.isArray(data.collections) ? data.collections : []) : [data];

    if (collections.length === 0) {
        errors.push('No collections found in export file');
    }

    // Check embedding compatibility
    let embeddingInfo = null;
    let compatible = true;
    let truncated = false;

    for (const [place, col] of collections.entries()) {
        if (!isPlainObject(col)) {
            errors.push(`Collection ${place + 1} is not an object`);
            continue;
        }
        const collectionId = isPlainObject(col.collection) ? col.collection.id : undefined;
        const label = typeof collectionId === 'string' && collectionId ? collectionId : 'unknown';
        if (typeof collectionId !== 'string' || !collectionId) {
            errors.push('Collection missing ID');
        } else if (retiredContentKindOf(collectionId, col.collection.contentType)) {
            errors.push(`${collectionId}: Vectorize Content no longer reads character cards, documents, web pages, wikis or YouTube, so VectFox does not import their collections.`);
        }

        if (col.truncated === true || (isPlainObject(col.stats) && col.stats.truncated === true)) {
            truncated = true;
            warnings.push(`${label}: this export is truncated at the export limit, so it may hold only part of its collection`);
        }

        if (col.settings !== undefined && col.settings !== null) {
            if (!isPlainObject(col.settings)) {
                errors.push(`${label}: its settings are not an object`);
            } else {
                for (const clause of importSettingsWarnings(col.settings)) {
                    warnings.push(`${label}: ${clause}`);
                }
            }
        }

        let vectorDimension = null;
        let hasVectors = false;
        if (!Array.isArray(col.chunks)) {
            errors.push(`Collection ${label} has no chunks array`);
        } else {
            let chunksWithoutText = 0;
            let badTextCount = 0;
            let badChunkCount = 0;
            let badHashCount = 0;
            let badIndexCount = 0;
            let badVectorCount = 0;
            let mixedDimensionCount = 0;
            let repeatedEventIdCount = 0;
            const seenEventIds = new Set();
            const metadataErrorCounts = new Map();
            const metadataWarningCounts = new Map();
            const countClause = (counts, clause) => counts.set(clause, (counts.get(clause) ?? 0) + 1);

            for (const chunk of col.chunks) {
                if (!isPlainObject(chunk)) {
                    badChunkCount += 1;
                    continue;
                }
                if (typeof chunk.text === 'string') {
                    if (!chunk.text.trim()) chunksWithoutText += 1;
                } else if (chunk.text) {
                    badTextCount += 1;
                } else {
                    chunksWithoutText += 1;
                }
                if (chunk.hash !== undefined
                    && !(Number.isSafeInteger(chunk.hash) || (typeof chunk.hash === 'string' && chunk.hash !== ''))) {
                    badHashCount += 1;
                }
                if (chunk.index !== undefined && chunk.index !== null && !Number.isFinite(chunk.index)) badIndexCount += 1;
                if (chunk.vector !== undefined && chunk.vector !== null) {
                    if (!Array.isArray(chunk.vector) || chunk.vector.length === 0 || chunk.vector.length > MAX_IMPORT_VECTOR_DIMENSION || !chunk.vector.every(v => Number.isFinite(v))) {
                        badVectorCount += 1;
                    } else {
                        hasVectors = true;
                        if (vectorDimension === null) vectorDimension = chunk.vector.length;
                        else if (chunk.vector.length !== vectorDimension) mixedDimensionCount += 1;
                    }
                }
                const audit = chunkMetadataAudit(chunk.metadata);
                for (const clause of audit.errors) countClause(metadataErrorCounts, clause);
                for (const clause of audit.warnings) countClause(metadataWarningCounts, clause);
                const eventId = isPlainObject(chunk.metadata) && typeof chunk.metadata.event_id === 'string' && chunk.metadata.event_id
                    ? chunk.metadata.event_id : null;
                if (eventId) {
                    if (seenEventIds.has(eventId)) repeatedEventIdCount += 1;
                    else seenEventIds.add(eventId);
                }
            }

            if (badChunkCount > 0) errors.push(`${label}: ${badChunkCount} ${badChunkCount === 1 ? 'chunk is' : 'chunks are'} not an object`);
            if (badTextCount > 0) errors.push(`${label}: ${badTextCount} ${badTextCount === 1 ? 'chunk holds' : 'chunks hold'} a text that is not a string`);
            if (chunksWithoutText > 0) {
                warnings.push(`${label}: ${chunksWithoutText} chunks have no text (will be skipped)`);
            }
            for (const [clause, count] of metadataErrorCounts) {
                errors.push(`${label}: ${count} ${count === 1 ? 'chunk holds' : 'chunks hold'} ${clause}`);
            }
            for (const [clause, count] of metadataWarningCounts) {
                warnings.push(`${label}: ${count} ${count === 1 ? 'chunk has' : 'chunks have'} ${clause}, and is imported as a plain chunk`);
            }
            if (repeatedEventIdCount > 0) {
                errors.push(`${label}: ${repeatedEventIdCount} ${repeatedEventIdCount === 1 ? 'chunk repeats' : 'chunks repeat'} an event_id another chunk already carries, which would overwrite it by name`);
            }
            if (badHashCount > 0) errors.push(`${label}: ${badHashCount} ${badHashCount === 1 ? 'chunk holds' : 'chunks hold'} a hash that is not a whole number`);
            if (badIndexCount > 0) errors.push(`${label}: ${badIndexCount} ${badIndexCount === 1 ? 'chunk holds' : 'chunks hold'} an index that is not a number`);
            if (badVectorCount > 0) errors.push(`${label}: ${badVectorCount} ${badVectorCount === 1 ? 'chunk holds' : 'chunks hold'} a vector that is not a list of numbers`);
            if (mixedDimensionCount > 0) {
                errors.push(`${label}: ${mixedDimensionCount} ${mixedDimensionCount === 1 ? 'chunk holds' : 'chunks hold'} a vector of a different dimension than the first, so the file's vectors do not agree`);
            }
        }

        // Check embedding info: its declared source and model as strings, its dimension a whole number the
        // chunks' vectors match — a vector is taken as its declared model's only on that coherence.
        if (col.embedding !== undefined && col.embedding !== null) {
            if (!isPlainObject(col.embedding)) {
                errors.push(`${label}: its embedding info is not an object`);
            } else {
                embeddingInfo = col.embedding;
                if (col.embedding.source !== undefined && typeof col.embedding.source !== 'string') {
                    errors.push(`${label}: its embedding source is not a string`);
                }
                if (col.embedding.model !== undefined && typeof col.embedding.model !== 'string') {
                    errors.push(`${label}: its embedding model is not a string`);
                }
                if (col.embedding.dimension !== undefined && col.embedding.dimension !== null) {
                    if (!Number.isSafeInteger(col.embedding.dimension) || col.embedding.dimension <= 0) {
                        errors.push(`${label}: its declared embedding dimension is not a whole number`);
                    } else if (vectorDimension !== null && col.embedding.dimension !== vectorDimension) {
                        errors.push(`${label}: its declared embedding dimension (${col.embedding.dimension}) does not match its chunks' vectors (${vectorDimension})`);
                    }
                }

                if (hasVectors && settings.embedding_provider) {
                    // Check if current settings match export
                    const currentModel = getModelFromSettings(settings);
                    const sourceMatch = col.embedding.source === settings.embedding_provider;
                    const modelMatch = !col.embedding.model || !currentModel ||
                        col.embedding.model === currentModel;

                    if (!sourceMatch || !modelMatch) {
                        compatible = false;
                        warnings.push(
                            `Embedding mismatch: Export used ${col.embedding.source}/${col.embedding.model || 'default'}, ` +
                            `but you're using ${settings.embedding_provider}/${currentModel || 'default'}. ` +
                            `Switch your settings to match, or vectors will be re-embedded.`
                        );
                    }
                }
            }
        }
    }

    if (isMulti && collections.length > 0) {
        errors.push(SEVERAL_COLLECTIONS_REFUSAL);
    }

    const plainCollections = collections.filter(isPlainObject);
    return {
        valid: errors.length === 0,
        errors,
        warnings,
        compatible,
        embeddingInfo,
        truncated,
        stats: {
            collectionCount: collections.length,
            totalChunks: plainCollections.reduce((sum, c) => sum + (Array.isArray(c.chunks) ? c.chunks.length : 0), 0),
            chunksWithVectors: plainCollections.reduce((sum, c) =>
                sum + (Array.isArray(c.chunks) ? c.chunks.filter(ch => isPlainObject(ch) && ch.vector).length : 0), 0),
        },
    };
}

/**
 * Inserts chunks that carry their vectors, an import's or a fork's copy, through the backend's own insert (the
 * Standard or the Qdrant backend's insertVectorItems): the one route every write to that backend takes. So a copy is
 * stored as a live write stores it, its vectors and payload kept, and fails only where every write fails. Batches of
 * 100 keep a Qdrant request well under its 32 MB limit with 4096-dimension vectors, and give the progress panel its
 * steps. Takes the portable chunk shape returned by {@link fetchPortableChunks}.
 * @param {string} collectionId - Collection to insert into
 * @param {Array} chunks - Chunks with vectors
 * @param {object} settings - VectFox settings
 * @param {Function} [onBatchProgress] - Called after each batch: (insertedSoFar, total)
 * @param {AbortSignal} [abortSignal] - Cancel between batches
 */
export async function insertChunksWithVectors(collectionId, chunks, settings, onBatchProgress, abortSignal = null) {
    const backend = await getBackend(settings);
    const BATCH_SIZE = 100;
    const items = chunks.map(chunk => {
        // A copy keeps its source's hash: in the shared collection it is stored under an ID of this collection.
        const id = copiedPointId(collectionId, chunk.hash, settings);
        return {
            ...(id ? { id } : {}),
            hash: chunk.hash,
            text: chunk.text,
            index: chunk.index,
            vector: chunk.vector,
            metadata: chunk.metadata || {},
        };
    });

    let inserted = 0;
    for (let i = 0; i < items.length; i += BATCH_SIZE) {
        if (abortSignal?.aborted) {
            throw Object.assign(new Error('Import stopped by user'), { name: 'AbortError' });
        }
        const batch = items.slice(i, i + BATCH_SIZE);
        await backend.insertVectorItems(collectionId, batch, settings, abortSignal);
        inserted += batch.length;
        if (typeof onBatchProgress === 'function') {
            onBatchProgress(inserted, items.length);
        }
    }

    // The backend's insert clears no corpus-IDF cache: vector-api.js's insertVectorItems, which a live write calls
    // it through, does. So it is cleared here, and the next BM25 query rebuilds with the inserted chunks counted in df.
    // Best-effort + dynamic import — failure must not break the import flow.
    if (chunks.length > 0) {
        try {
            const mod = await import('../vector-backend/index.js');
            mod.clearCorpusStatsCache(collectionId);
        } catch (err) {
            log.warn(`VectFox Import: corpus-stats cache clear failed for ${collectionId} (BM25 stats stay stale until the next rebuild):`, err);
        }
    }
}

/**
 * The collection an import writes to: the file's ID, or the one given, with both of its identity segments moved to
 * this setup:
 *   backend — e.g. vf_eventbase_qdrant_wanderer_... → vf_eventbase_standard_wanderer_...
 *   handle  — e.g. vf_eventbase_standard_wanderer_... → vf_eventbase_standard_heron_...
 * Without the handle move the collection keeps the exporter's persona, and the Database Browser's persona filter
 * hides it from the importing user (creatorHandle never matches); importCollection stamps creatorHandle too.
 * Its metadata goes under the registry-key form ("backend:id"), the key setCollectionLock, cleanupOrphanedMeta and
 * the loader's ensureCollectionMeta use: at the bare ID it would land in a bucket the orphan cleanup removes at once.
 *
 * @param {object} exportData - Single collection export data
 * @param {object} settings - VectFox settings
 * @param {string} [givenId] - An ID to import under instead of the file's
 * @returns {{sourceId: string, collectionId: string, registryKey: string}}
 * @throws {Error} When neither the file nor the caller gives an ID
 */
function importTargetOf(exportData, settings, givenId) {
    if (!isPlainObject(exportData)) throw new Error('Import file is not an object');
    if (exportData.type === 'multi') throw new Error(SEVERAL_COLLECTIONS_REFUSAL);
    const sourceId = givenId || exportData.collection?.id;
    if (!sourceId) throw new Error('No collection ID specified');
    const backendMoved = remapCollectionIdToBackend(sourceId, normalizeBackendForId(settings.vector_backend));
    const collectionId = remapCollectionIdToHandle(backendMoved, sanitizeHandleId(getContext()?.name1), knownPersonaHandles());
    return { sourceId, collectionId, registryKey: buildRegistryKey(collectionId, settings) };
}

/**
 * Every persona handle of the open account, so an import moving a collection under the importing persona also
 * recognises a longer known handle as its source ('sam_ashina' imported under 'sam').
 *
 * @returns {string[]}
 */
function knownPersonaHandles() {
    try {
        return [...accountHandlesOf(accountPersonaNames())];
    } catch (error) {
        log.warn('VectFox Import: could not read the account\'s persona names:', error?.message);
        return [];
    }
}

/**
 * The collection here that importing a file writes over, read before the Database Browser asks: its chunk count from
 * the backend, its record, its name and its locks, with what of the file decides what it keeps
 * (describeImportOverCollection, collection-import-core.js). A count the backend refuses is null, and logged.
 *
 * @param {object} exportData - Single collection export data
 * @param {object} settings - VectFox settings
 * @returns {Promise<{collectionId: string, registryKey: string, here: {name: string, chunkCount: number|null,
 *     meta: object, chatLockCount: number, characterLockCount: number}, file: {settings?: object, typedName?: string}}>}
 * @throws {Error} When the file gives no ID
 */
export async function readImportTarget(exportData, settings) {
    const { sourceId, collectionId, registryKey } = importTargetOf(exportData, settings);
    const discoveredSources = discoveredImportSourcesOf(collectionId, registryKey);
    let chunkCount = null;
    try {
        chunkCount = await countChunksForImport(collectionId, settings, discoveredSources);
    } catch (error) {
        log.warn(`VectFox Import: could not count the chunks of ${collectionId}, which an import replaces:`, error);
    }
    return {
        collectionId,
        registryKey,
        here: {
            name: collectionNameOf(registryKey),
            chunkCount,
            meta: getCollectionMeta(registryKey),
            chatLockCount: getCollectionLockCount(registryKey),
            characterLockCount: getCollectionCharacterLockCount(registryKey),
        },
        file: { settings: exportData.settings, typedName: typedNameOfFile(exportData.collection, sourceId) },
    };
}

/**
 * Imports a collection from export data
 * Uses pre-computed vectors if available and settings match, otherwise re-embeds
 * The collection's EventBase pointer goes first; a whole import writes the file's, so the collection carries on
 * from it, and a file with none leaves none, so its next read reports what the collection holds now.
 * StoryArc's lists the file carries replace the collection's; one it lacks leaves the collection's as it is, as a
 * file from VectFox 3.6 or earlier carries none (storyArcListsOfFile).
 *
 * @param {object} exportData - Single collection export data (or one item from multi-export)
 * @param {object} settings - VectFox settings
 * @param {object} options - Import options
 * @param {string} options.collectionId - Override collection ID (for rename/duplicate)
 * @param {boolean} options.overwrite - If true, purge existing collection first
 * @param {boolean} options.forceReembed - If true, re-embed even if vectors exist
 * @returns {Promise<{ success: boolean, collectionId: string, chunkCount: number, duplicateChunkCount: number, truncated: boolean, usedVectors: boolean, errors: string[] }>} chunkCount is the chunks written (each hash once); duplicateChunkCount the file's chunks left out under a hash already imported; truncated whether the file says it is a truncated export
 */
export async function importCollection(exportData, settings, options = {}) {
    if (!isPlainObject(exportData)) throw new Error('Import file is not an object');
    if (exportData.type === 'multi') throw new Error(SEVERAL_COLLECTIONS_REFUSAL);
    const sourceCollection = isPlainObject(exportData.collection) ? exportData.collection : {};
    const { sourceId, collectionId, registryKey } = importTargetOf(exportData, settings, options.collectionId);
    const targetHandle = sanitizeHandleId(getContext()?.name1);
    // Every discovered Standard index of the collection here, and the purge settings covering both Qdrant layouts or
    // those indexes: the overwrite replaces the collection wherever it sits, as deleteCollection deletes it.
    const discoveredSources = discoveredImportSourcesOf(collectionId, registryKey);
    const purgeSettings = importPurgeSettings(settings, discoveredSources);
    if (collectionId !== sourceId) {
        const srcLabel = normalizeBackendForId(exportData.embedding?.backend || '?');
        log.verbose(`VectFox Import: remapped collection ID (backend ${srcLabel} → ${normalizeBackendForId(settings.vector_backend)}, handle → ${targetHandle}): "${sourceId}" → "${collectionId}"`);
    }

    const chunks = Array.isArray(exportData.chunks) ? exportData.chunks : [];
    // A chunk of a file is read by shape here too, not only in validateImportData: anything that is not an object
    // with a string text is no chunk, so a direct caller gets the refusal below rather than a trim() on a number.
    const validChunks = chunks.filter(c => isPlainObject(c) && typeof c.text === 'string' && c.text.trim());

    if (validChunks.length === 0) {
        throw new Error('No valid chunks to import (all chunks missing text)');
    }

    // ─── H-3 mitigation ───────────────────────────────────────────────────
    // Reject imports that carry payloads which would cause passive harm
    // post-import: NaN/Infinity vectors produce NaN similarity scores and
    // silently break retrieval.
    //
    // Vector validation: any non-finite component (NaN, ±Infinity) would
    // pollute similarity calculations downstream. Reject the whole import
    // if any vector contains one — better than silently storing broken
    // vectors and watching retrieval scores come back as NaN. No magnitude
    // bound — providers vary, normalization is provider-specific.
    //
    // Also enforce vector-dimension consistency across all chunks: Qdrant
    // rejects dim-mismatch at insert time (reactive), but Standard/Vectra
    // accepts whatever it's given, so a mixed-dim import would silently
    // corrupt every subsequent cosine query with no clear error pointing
    // at the cause. Catch it here once, with an actionable message.
    let importDim = null;
    for (let i = 0; i < validChunks.length; i++) {
        const v = validChunks[i].vector;
        if (!v || !Array.isArray(v)) continue; // skip — will be re-embedded
        for (let j = 0; j < v.length; j++) {
            if (!Number.isFinite(v[j])) {
                throw new Error(`Chunk ${i} vector has non-finite component at index ${j} (value: ${v[j]}). Refusing to import.`);
            }
        }
        if (v.length > MAX_IMPORT_VECTOR_DIMENSION) {
            throw new Error(
                `Chunk ${i} vector has dimension ${v.length}, past the ${MAX_IMPORT_VECTOR_DIMENSION} any real embedding model writes. Refusing to import.`
            );
        }
        if (importDim === null) {
            importDim = v.length;
        } else if (v.length !== importDim) {
            throw new Error(
                `Vector dimension mismatch: chunk 0 has dim=${importDim}, ` +
                `chunk ${i} has dim=${v.length}. All vectors in an import must share one dimension. ` +
                `Refusing to import.`
            );
        }
    }
    // ─── end H-3 mitigations ──────────────────────────────────────────────

    // Check if we can use pre-computed vectors
    const embeddingInfo = exportData.embedding || {};
    const chunksWithVectors = validChunks.filter(c => c.vector && Array.isArray(c.vector));
    const canUseVectors = !options.forceReembed &&
        chunksWithVectors.length === validChunks.length &&
        embeddingInfo.source === settings.embedding_provider &&
        (!embeddingInfo.model || !getModelFromSettings(settings) || embeddingInfo.model === getModelFromSettings(settings));

    const totalSteps = 4;
    progressTracker.show('Importing Collection', totalSteps, 'Steps');
    progressTracker.updateCurrentItem(collectionId);
    progressTracker.updateChunks(validChunks.length);

    const abortController = new AbortController();
    progressTracker.setCancelHandler(() => abortController.abort('user-stop'));

    const errors = [];

    // An overwrite import snapshots what it replaces before it purges, and puts that snapshot back on failure or
    // stop. Null until the snapshot is captured; rollbackSnapshot stays null when nothing was purged, so a
    // failure before the purge puts back no points (there is nothing to restore) — its pointer still comes back
    // below, deleted at step 1 over content that was never purged.
    let rollbackSnapshot = null;
    let purgeAttempted = false;
    // The collection's EventBase pointer, copied before step 1 deletes it. A rollback that puts the original
    // points back but leaves the pointer deleted loses the auto-sync marker, window size, unfinished windows
    // and tip with them, so the pointer is restored wherever the original content is: after a successful
    // rollback, and after an abort before anything was purged (the collection then never lost it in effect).
    let eventbaseProgressSnapshot = undefined;
    let eventbaseProgressCaptured = false;
    const restoreEventbaseProgressSnapshot = () => {
        if (!eventbaseProgressCaptured) return;
        setCollectionMeta(registryKey, { eventbaseProgress: copyEventbaseProgress(eventbaseProgressSnapshot) });
    };
    const restoreRollbackSnapshot = async () => {
        const purged = await purgeVectorIndex(collectionId, purgeSettings);
        if (purged === false) throw new Error(`purging the partial import of ${collectionId} failed`);
        for (const part of rollbackSnapshot.parts) {
            if (part.chunks.length === 0) continue;
            // No abort signal: the restore runs even when the user stopped the import itself. Each part goes back
            // where its points were read from: the current layout, or the other Qdrant layout a collection written
            // before "One shared collection" was switched still sits in.
            await insertChunksWithVectors(collectionId, part.chunks, part.settings);
        }
    };

    try {
        // Step 1: Handle existing collection
        progressTracker.updateProgress(1, 'Preparing collection...');

        if (options.overwrite) {
            try {
                const snapshot = await captureRollbackSnapshot(collectionId, settings, discoveredSources);
                rollbackSnapshot = snapshot;
            } catch (error) {
                throw new Error(`Import aborted before purging ${collectionId}: the rollback snapshot of the existing collection could not be captured (${error.message}), so it was left untouched.`);
            }
            if (rollbackSnapshot.rawCount >= EXPORT_CHUNK_LIMIT || rollbackSnapshot.chunks.length >= EXPORT_CHUNK_LIMIT) {
                throw new Error(`Import refused: ${collectionId} holds at least ${EXPORT_CHUNK_LIMIT} chunks, so the rollback snapshot taken before purging would be truncated and the original content could not be restored on failure. Nothing was purged.`);
            }
            try {
                await proveSnapshotRestorable(rollbackSnapshot.parts);
            } catch (error) {
                throw new Error(`Import aborted before purging ${collectionId}: its chunks could not be embedded again if the import failed (${error.message}), so it was left untouched.`);
            }
            if (abortController.signal.aborted) {
                throw Object.assign(new Error('Import stopped by user'), { name: 'AbortError' });
            }
        }

        // The record a replaced collection left keeps its fields through setCollectionMeta's merge, but its
        // EventBase pointer describes events this import replaces: it goes now, and only a whole import writes the
        // file's. It is copied first (its window lists are mutated in place elsewhere) so a rollback — or an
        // abort before the purge — can put it back with the content it describes.
        eventbaseProgressSnapshot = copyEventbaseProgress(getCollectionMeta(registryKey).eventbaseProgress);
        eventbaseProgressCaptured = true;
        if (eventbaseProgressSnapshot) setCollectionMeta(registryKey, { eventbaseProgress: undefined });

        if (options.overwrite) {
            // The purge facade never throws: it returns false when the backend could not delete (vector-api.js),
            // so its return value is the signal — the same test the rollback makes. Proceeding past a failed
            // purge would insert this file's chunks over the collection's old points and report a merge as an
            // overwrite, so abort instead while the original collection is still intact. purgeAttempted is set
            // only once the purge has happened, so this abort takes the nothing-was-purged path in the catch
            // below (pointer restored, no rollback purge).
            let purged;
            try {
                purged = await purgeVectorIndex(collectionId, purgeSettings);
            } catch (e) {
                throw new Error(`Import aborted: purging ${collectionId} failed (${e.message}), so the existing collection was left untouched and no chunks were imported.`);
            }
            if (purged === false) {
                throw new Error(`Import aborted: purging ${collectionId} failed, so the existing collection was left untouched and no chunks were imported.`);
            }
            purgeAttempted = true;
            log.verbose(`VectFox Import: Purged existing collection ${collectionId}`);
        }

        if (abortController.signal.aborted) {
            throw Object.assign(new Error('Import stopped by user'), { name: 'AbortError' });
        }

        // Step 2: Prepare chunks
        progressTracker.updateProgress(2, 'Preparing chunks...');

        // Each chunk keeps the hash it was exported with, the ID its collection stored it under: an EventBase event's
        // is its event ID's (eventPointHash), by which an edit or a read naming the event finds it. A chunk the file
        // gives no hash takes its text's. Its metadata is the file's fields of the shape their readers assume, and
        // no others (sanitizedChunkMetadata, collection-import-core.js), so a shared file's story_links, keywords or
        // event marker can neither be stored as they came nor throw the next reading over; an event_id another chunk
        // already carries is left off the later chunk, its text kept. Two chunks under one hash are one point, the
        // second overwriting the first at insert: each hash is written once, its last chunk, and the duplicates
        // left out are counted for the result.
        const seenEventIds = new Set();
        const sanitizedChunks = validChunks.map((chunk, index) => {
            const metadata = sanitizedChunkMetadata(chunk.metadata);
            if (metadata.event_id) {
                if (seenEventIds.has(metadata.event_id)) {
                    delete metadata.event_id;
                    delete metadata.eventbase;
                } else {
                    seenEventIds.add(metadata.event_id);
                }
            }
            return {
                text: chunk.text,
                index: Number.isFinite(chunk.index) ? chunk.index : index,
                hash: Number.isSafeInteger(chunk.hash) ? chunk.hash : getStringHash(chunk.text),
                vector: canUseVectors ? chunk.vector : undefined,
                metadata,
            };
        });
        const chunkByHash = new Map();
        for (const prepared of sanitizedChunks) chunkByHash.set(prepared.hash, prepared);
        const preparedChunks = [...chunkByHash.values()];
        const duplicateChunkCount = sanitizedChunks.length - preparedChunks.length;

        // Step 3: Insert chunks
        if (canUseVectors) {
            // Direct insert with pre-computed vectors (fast!)
            progressTracker.updateEmbeddingProgress(0, preparedChunks.length);
            progressTracker.updateProgress(3, `Inserting ${preparedChunks.length} chunks (using existing vectors)...`);
            try {
                await insertChunksWithVectors(collectionId, preparedChunks, settings, (done, total) => {
                    progressTracker.updateEmbeddingProgress(done, total);
                }, abortController.signal);
                log.lifecycle(`VectFox Import: Inserted ${preparedChunks.length} chunks with pre-computed vectors`);
            } catch (error) {
                if (error?.name === 'AbortError') throw error;
                throw new Error(`Failed to insert chunks: ${error.message}`);
            }
        } else {
            // Need to embed (slow)
            progressTracker.updateProgress(3, `Embedding ${preparedChunks.length} chunks...`);
            try {
                // In the shared collection each is stored under an ID of this collection, as insertChunksWithVectors
                // stores a copy.
                const chunksWithIds = preparedChunks.map(chunk => {
                    const id = copiedPointId(collectionId, chunk.hash, settings);
                    return id ? { ...chunk, id } : chunk;
                });
                await insertVectorItems(collectionId, chunksWithIds, settings, null, abortController.signal);
                log.lifecycle(`VectFox Import: Embedded and inserted ${preparedChunks.length} chunks`);
            } catch (error) {
                if (error?.name === 'AbortError') throw error;
                throw new Error(`Failed to embed chunks: ${error.message}`);
            }
        }

        // Step 4: Save metadata
        progressTracker.updateProgress(4, 'Saving metadata...');

        // Import is treated as a conversion → activation state must start fresh.
        // Clear the chat locks of a prior collection with the same ID first, so the
        // chat_lock_index reverse map stays consistent; its character locks and autoSync
        // are zeroed via importedMeta below.
        clearCollectionLock(registryKey);

        // Collection-level metadata
        // The model index the imported chunks are written under: the file's own when its vectors are reused (they only
        // are when it matches the settings), else the settings' model the re-embed uses. A record left naming an old
        // index would make loadAllCollections select that old index right after the import, which the purge emptied.
        const importedModel = canUseVectors && embeddingInfo.model ? embeddingInfo.model : getModelFromSettings(settings);
        const importedMeta = {
            enabled: true,
            // Only a name the user typed is kept; without one the loader shows the automatic name.
            displayName: typedNameOfFile(sourceCollection, sourceId),
            description: sourceCollection.description || '',
            // Import side: sourceCollection comes from the export file payload
            // (not getCollectionMeta), so its scope is untrusted. Use the
            // canonical resolver explicitly. See Doc/technical/collection_helper.md.
            scope: getEffectiveScope(collectionId, sourceCollection),
            tags: sourceCollection.tags || [],
            color: sourceCollection.color,
            // The file's own content type, or for a file that carries none or the 'unknown' sentinel (older exports of
            // archive collections), the one its ID names: an archive event collection stays archive_event.
            contentType: contentTypeOfFile(sourceCollection, collectionId),
            createdAt: new Date().toISOString(),
            importedFrom: exportData.exportDate,
            importedAt: new Date().toISOString(),
            // Re-home under the importing persona: the ID handle was rewritten above,
            // but stamp creatorHandle explicitly too so ownership is authoritative and
            // doesn't depend on registerCollection's name-parse heuristic.
            creatorHandle: targetHandle,
            // Standard keeps one index per model: point the record at the model this import wrote, so the loader does
            // not keep selecting an old index the purge removed.
            ...(isQdrantBackend(settings) ? {} : { preferredModel: importedModel || undefined }),
            // Convert = unchecked: no character lock, auto-sync off.
            lockedToCharacterIds: [],
            autoSync: false,
        };

        // Merge with exported settings
        if (exportData.settings) {
            // StoryArc's lists as the file carries them; a list it lacks leaves the collection's (storyArcListsOfFile).
            Object.assign(importedMeta, storyArcListsOfFile(exportData.settings));
            // Entity-Lore's record goes with the events it was counted from, of the shape its reader assumes
            // (entityLoreOfFile, collection-import-core.js); a book the importing account lacks starts it over. A
            // record that is not an object writes none, so the collection's own record stands.
            const entityLore = entityLoreOfFile(exportData.settings);
            if (entityLore) importedMeta.entityLore = entityLore;
            const pinnedHashes = pinnedHashesOfFile(exportData.settings);
            if (pinnedHashes) importedMeta.pinnedEventHashes = pinnedHashes.filter(hash => chunkByHash.has(hash));
            // Every chunk is in, so the collection carries on from the file's pointer. A file made before
            // EventBase's pointer was exported has none: the collection's first run then carries on from the
            // furthest window stored.
            const eventbaseProgress = eventBaseProgressOfFile(exportData.settings.eventbaseProgress);
            if (eventbaseProgress) importedMeta.eventbaseProgress = eventbaseProgress;
        }

        setCollectionMeta(registryKey, importedMeta);

        // Register collection with backend prefix so parseRegistryKey resolves the right backend
        registerCollection(registryKey);
        saveSettingsDebounced();

        const duplicateWords = duplicateChunkCount
            ? `, ${duplicateChunkCount} duplicate${duplicateChunkCount === 1 ? '' : 's'} under a hash already imported left out`
            : '';
        const statusMsg = canUseVectors
            ? `Imported ${preparedChunks.length} chunks (used existing vectors)${duplicateWords}`
            : `Imported ${preparedChunks.length} chunks (re-embedded)${duplicateWords}`;
        progressTracker.complete(true, statusMsg);

        return {
            success: true,
            collectionId,
            chunkCount: preparedChunks.length,
            duplicateChunkCount,
            truncated: exportData.truncated === true || (isPlainObject(exportData.stats) && exportData.stats.truncated === true),
            usedVectors: canUseVectors,
            errors,
        };

    } catch (error) {
        const isStopped = error?.name === 'AbortError' || String(error?.message || '').toLowerCase().includes('stopped by user');
        // What the user is told: the import's own error, and with it a rollback that lost the original content.
        let reported = error;
        if (rollbackSnapshot !== null && purgeAttempted) {
            // The overwrite purged the original collection and the import then failed or was stopped: purge the
            // partial import and put the snapshot back, so the original content is what remains. The restore is
            // retried a few times because the failure that stopped the import (a server going away) can still be
            // in flight when the rollback starts; each attempt purges first, so a partial restore is redone from
            // the snapshot. A rollback that itself fails is told to the user with the import's own error: a stop
            // that lost the original content is a failure, not a stop.
            let restored = false;
            let rollbackError = null;
            for (let attempt = 0; attempt < 3 && !restored; attempt++) {
                try {
                    await restoreRollbackSnapshot();
                    restored = true;
                } catch (error2) {
                    rollbackError = error2;
                    if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 2000));
                }
            }
            if (restored) {
                log.lifecycle(`VectFox Import: restored the original content of ${collectionId} after the failed import`);
                // The points are the original collection's again, so its EventBase pointer — deleted before
                // the purge — belongs back too; left deleted, the collection would re-read its windows from
                // the restored content instead of carrying on where it left off.
                try {
                    restoreEventbaseProgressSnapshot();
                } catch (restoreError) {
                    log.warn(`VectFox Import: the original content of ${collectionId} was restored, but its EventBase pointer could not be put back:`, restoreError);
                }
            } else {
                log.warn(`VectFox Import: rollback of ${collectionId} failed, so it may hold part of the import instead of its original content:`, rollbackError);
                if (rollbackSnapshot.chunks.length > 0) {
                    reported = new Error(`${isStopped ? 'The import was stopped' : error.message}. The original content of ${collectionId} could not be put back (${rollbackError.message}), so the collection may be empty or hold part of the import.`, { cause: error });
                }
            }
        } else if (!purgeAttempted && (options.overwrite || !isStopped)) {
            // Nothing was purged — a failed initial purge, or a failure or a stop before step 1's purge: the
            // original collection still stands as it was, points and pointer alike, so put the pointer deleted at
            // step 1 back. (A stopped import that overwrites nothing keeps the cleanup below: it may have
            // written part of its chunks.)
            restoreEventbaseProgressSnapshot();
        } else if (isStopped) {
            // Best-effort cleanup: a partial batch may have been written. Purge again so the user doesn't end up with
            // a half-imported collection.
            try {
                await purgeVectorIndex(collectionId, settings);
            } catch (cleanupErr) {
                log.warn(`VectFox Import: purging "${collectionId}" after the stop failed, so it may hold part of the import:`, cleanupErr);
            }
        }
        if (isStopped && reported === error) {
            progressTracker.complete(false, 'Import stopped');
        } else {
            progressTracker.addError(reported.message);
            progressTracker.complete(false, 'Import failed');
        }
        throw reported;
    } finally {
        // Whatever the outcome, what is held in memory of the collection no longer matches it: its record
        // holds the file's pointer after a whole import, the restored original's after a rollback, and none
        // after a failed or stopped one whose rollback could not run.
        clearStateOfDeletedOrImportedCollection(collectionId);
        progressTracker.clearCancelHandler();
    }
}

// ============================================================================
// HELPERS
// ============================================================================

const isWindowFingerprintList = value => Array.isArray(value) && value.every(fingerprint => typeof fingerprint === 'string');
const isMessageCount = value => Number.isInteger(value) && value >= 0;

/**
 * The parts of an EventBase pointer a file carries that have their shape (the parts of `eventbaseProgress` in
 * eventbase-store.js): message counts for the tip, the auto-sync marker and the window size, and lists of window
 * fingerprints for the windows read and those that failed. Anything else in the file is left out: a refused
 * end-of-chat purge and a pending link retry wait, which belong to the exporting chat, and the emptied flag.
 *
 * @param {unknown} value - `settings.eventbaseProgress` of an export file
 * @returns {object|undefined} The pointer to write, or undefined when the file has none
 */
function eventBaseProgressOfFile(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const progress = {};
    if (isMessageCount(value.vectorizationTip)) progress.vectorizationTip = value.vectorizationTip;
    if (isWindowFingerprintList(value.extractedWindows)) progress.extractedWindows = [...value.extractedWindows];
    if (isWindowFingerprintList(value.unfinishedWindows) && value.unfinishedWindows.length) progress.unfinishedWindows = [...value.unfinishedWindows];
    if (isMessageCount(value.autoSyncStartMarker)) {
        progress.autoSyncStartMarker = value.autoSyncStartMarker;
        if (value.autoSyncFromHere === true) progress.autoSyncFromHere = true;
    }
    if (Number.isInteger(value.windowSize) && value.windowSize > 0) progress.windowSize = value.windowSize;
    return Object.keys(progress).length ? progress : undefined;
}

/**
 * A copy of an EventBase pointer kept across an import: its window lists are mutated in place elsewhere
 * (eventbase-store.js), so keeping the record's own arrays would let later writes rewrite the snapshot.
 *
 * @param {unknown} progress - `eventbaseProgress` of a collection record
 * @returns {object|undefined} The copy, or undefined when the record carries no pointer
 */
function copyEventbaseProgress(progress) {
    if (!progress || typeof progress !== 'object' || Array.isArray(progress)) return undefined;
    const copy = { ...progress };
    if (Array.isArray(progress.extractedWindows)) copy.extractedWindows = [...progress.extractedWindows];
    if (Array.isArray(progress.unfinishedWindows)) copy.unfinishedWindows = [...progress.unfinishedWindows];
    if (progress.deletedTailRefusal && typeof progress.deletedTailRefusal === 'object') {
        copy.deletedTailRefusal = { ...progress.deletedTailRefusal, eventKeys: [...(progress.deletedTailRefusal.eventKeys ?? [])] };
    }
    if (progress.autoLinkRetry && typeof progress.autoLinkRetry === 'object') copy.autoLinkRetry = { ...progress.autoLinkRetry };
    return copy;
}

/**
 * Detects content type from collection ID pattern
 * @param {string} collectionId
 * @returns {string}
 */
function detectContentType(collectionId) {
    const id = String(collectionId || '');
    if (id.includes('_archiveevent_') || id.startsWith(COLLECTION_PREFIXES.VECTFOX_ARCHIVE_EVENT)) {
        return 'archive_event';
    }
    if (id.includes('_chat_') || id.includes('_eventbase_')) {
        return 'chat';
    }
    return 'unknown';
}

/**
 * The content type a file's collection gets: its own when the file names one (other than the 'unknown' sentinel
 * older exports wrote for archive collections), else the one its ID gives when that is known, never 'unknown' for a
 * collection the ID identifies.
 *
 * @param {object} sourceCollection - The file's `collection`
 * @param {string} collectionId - The collection ID the import writes to
 * @returns {string|undefined}
 */
function contentTypeOfFile(sourceCollection, collectionId) {
    const fileType = sourceCollection.contentType;
    if (fileType && fileType !== 'unknown') return fileType;
    const detected = detectContentType(collectionId);
    return detected !== 'unknown' ? detected : fileType;
}

/** Upload size cap — generous enough for typical chat-history exports
 * (the largest collections we've seen in production are well under 100 MB
 * with vectors included). Caps the read's memory cost and the parse size. */
export const MAX_IMPORT_FILE_BYTES = 400 * 1024 * 1024; // 400 MB

/** Widest dense vector any real embedding model writes is far below this
 * (4096 in this repo's own examples); past it, a file's vectors are parked
 * garbage, not embeddings, and are refused before any insert. */
export const MAX_IMPORT_VECTOR_DIMENSION = 16384;

const abortErrorOf = signal => signal?.reason?.name === 'AbortError'
    ? signal.reason
    : Object.assign(new Error('Import stopped by user'), { name: 'AbortError' });

/**
 * Reads a picked file as text, streamed when the file offers a stream, with
 * progress per chunk — the page stays responsive and cancellable instead of
 * one blocking read. Falls back to FileReader's progress, then to a plain
 * `text()` read, for hosts without streams.
 * @param {File} file
 * @param {{signal?: AbortSignal|null, onProgress?: ((p: {loaded: number, total: number}) => void)|null}} [options]
 * @returns {Promise<string>}
 */
async function readFileTextProgressively(file, { signal = null, onProgress = null } = {}) {
    signal?.throwIfAborted();
    const total = Number(file?.size) || 0;
    if (typeof file?.stream === 'function') {
        const reader = file.stream().getReader();
        const onAbort = () => { reader.cancel().catch(() => {}); };
        signal?.addEventListener('abort', onAbort, { once: true });
        try {
            const decoder = new TextDecoder();
            const parts = [];
            let loaded = 0;
            for (;;) {
                const { done, value } = await reader.read();
                if (signal?.aborted) throw abortErrorOf(signal);
                if (done) break;
                loaded += value.byteLength;
                parts.push(decoder.decode(value, { stream: true }));
                onProgress?.({ loaded, total });
            }
            if (signal?.aborted) throw abortErrorOf(signal);
            parts.push(decoder.decode());
            return parts.join('');
        } finally {
            signal?.removeEventListener('abort', onAbort);
            reader.releaseLock();
        }
    }
    if (typeof FileReader === 'function') {
        return await new Promise((resolve, reject) => {
            const reader = new FileReader();
            const onAbort = () => reader.abort();
            signal?.addEventListener('abort', onAbort, { once: true });
            const settle = (done, value) => {
                signal?.removeEventListener('abort', onAbort);
                done(value);
            };
            reader.onprogress = event => onProgress?.({ loaded: event.loaded, total: event.total || total });
            reader.onload = () => settle(resolve, String(reader.result ?? ''));
            reader.onabort = () => settle(reject, abortErrorOf(signal));
            reader.onerror = () => settle(reject, new Error('Failed to read file'));
            reader.readAsText(file);
        });
    }
    const text = await file.text();
    onProgress?.({ loaded: total, total });
    return text;
}

/**
 * Parses import JSON off the main thread where a Worker exists, so a large
 * file's parse does not freeze the page; the worker is terminated on abort.
 * A worker that cannot start (host serving, tests) falls back to a
 * main-thread parse with the same result and error shape.
 * @param {string} text
 * @param {AbortSignal|null} signal
 * @returns {Promise<object>}
 */
async function parseImportJson(text, signal) {
    signal?.throwIfAborted();
    const parseHere = () => {
        try {
            return JSON.parse(text);
        } catch (error) {
            throw new Error('Invalid JSON file', { cause: error });
        }
    };
    if (typeof Worker !== 'function') return parseHere();
    let worker;
    try {
        worker = new Worker(new URL('./import-file-worker.js', import.meta.url), { type: 'module' });
    } catch {
        return parseHere();
    }
    return await new Promise((resolve, reject) => {
        let settled = false;
        const finish = (done, value) => {
            if (settled) return;
            settled = true;
            signal?.removeEventListener('abort', onAbort);
            worker.terminate();
            done(value);
        };
        const onAbort = () => finish(reject, abortErrorOf(signal));
        signal?.addEventListener('abort', onAbort, { once: true });
        worker.onmessage = event => {
            const { ok, data, error } = event.data ?? {};
            if (ok) finish(resolve, data);
            else finish(reject, new Error('Invalid JSON file', { cause: new Error(String(error ?? 'parse failed')) }));
        };
        // A worker that never starts (serving, CSP) must not lose the import:
        // fall back to parsing here.
        worker.onerror = () => {
            try {
                finish(resolve, parseHere());
            } catch (error) {
                finish(reject, error);
            }
        };
        worker.postMessage({ text });
    });
}

/**
 * Reads and parses an import file, progressively and cancellably; the parse
 * itself runs in a worker where one is available.
 * @param {File} file - File object from input
 * @param {{signal?: AbortSignal|null, onProgress?: ((p: {loaded: number, total: number}) => void)|null}} [options]
 * @returns {Promise<object>} Parsed JSON data
 */
export async function readImportFile(file, { signal = null, onProgress = null } = {}) {
    if (file?.size > MAX_IMPORT_FILE_BYTES) {
        throw new Error(
            `Import file too large: ${formatBytes(file.size)} exceeds the ${formatBytes(MAX_IMPORT_FILE_BYTES)} limit. ` +
            `Split the export into smaller batches.`
        );
    }
    const text = await readFileTextProgressively(file, { signal, onProgress });
    return parseImportJson(text, signal);
}

/**
 * Gets info about an export file without full import
 * @param {object} data - Parsed export data
 * @returns {object} Summary info
 */
export function getExportInfo(data) {
    // The Database Browser summarizes a file before it validates it, so this read takes the same shape guards
    // as validateImportData: a file of any JSON shape gives empty counts here, never a throw.
    const root = isPlainObject(data) ? data : {};
    const isMulti = root.type === 'multi';
    const collections = isMulti ? (Array.isArray(root.collections) ? root.collections : []) : [root];
    const plainCollections = collections.map(col => (isPlainObject(col) ? col : {}));
    const chunksOf = col => (Array.isArray(col.chunks) ? col.chunks : []);

    // Get embedding info from first collection
    const firstCollection = plainCollections[0] || {};
    const embeddingInfo = firstCollection.embedding || root.embedding || null;

    return {
        version: root.version,
        exportDate: root.exportDate,
        generator: root.generator,
        isMulti,
        collectionCount: collections.length,
        // Embedding info for compatibility check
        embedding: embeddingInfo,
        collections: plainCollections.map(c => ({
            id: isPlainObject(c.collection) ? c.collection.id : undefined,
            name: isPlainObject(c.collection) ? (c.collection.name || c.collection.id) : undefined,
            contentType: isPlainObject(c.collection) ? c.collection.contentType : undefined,
            scope: isPlainObject(c.collection) ? c.collection.scope : undefined,
            chunkCount: chunksOf(c).length,
            chunksWithVectors: chunksOf(c).filter(ch => isPlainObject(ch) && ch.vector).length,
            hasSettings: !!c.settings,
            embedding: c.embedding,
        })),
        totalChunks: plainCollections.reduce((sum, c) => sum + chunksOf(c).length, 0),
        totalChunksWithVectors: plainCollections.reduce((sum, c) =>
            sum + chunksOf(c).filter(ch => isPlainObject(ch) && ch.vector).length, 0),
    };
}
