/**
 * The window record grows by appending, not by copying: marking a window read pushes its
 * fingerprint onto the array the collection's pointer already holds, so the record keeps every
 * window it kept before, in order, without rebuilding itself once per window. A reload still
 * restores the same windows, the trim still drops the windows the events show and still marks
 * the record trimmed, and none of it needs the built-in store (so it works outside TauriTavern).
 *
 * Runs the real store and the real records, with only the host and the backend faked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: {} },
    getContext: vi.fn(() => ({ name1: 'Wren', name2: 'Keeper', chat: [] })),
}));
vi.mock('../../../../../script.js', () => ({
    characters: [],
    saveSettingsDebounced: vi.fn(),
    getRequestHeaders: vi.fn(() => ({})),
    getCurrentChatId: vi.fn(() => 'Harbor Night'),
}));
vi.mock('../../../../utils.js', () => ({}));
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../../../../textgen-settings.js', () => ({}));
vi.mock('../../../../popup.js', () => ({}));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), enabled: () => false },
}));
const backend = vi.hoisted(() => ({ listChunks: vi.fn() }));
vi.mock('../src/features/vector-backend/index.js', () => ({
    clearCollectionMetadataCache: vi.fn(),
    insertVectorItems: vi.fn(),
    deleteVectorItems: vi.fn(),
    purgeVectorIndex: vi.fn(),
    encodeSparseVector: vi.fn(),
    getSavedHashes: vi.fn(),
    getBackend: vi.fn(async () => backend),
    setInsertedCollectionRegistrar: vi.fn(),
}));

import { extension_settings } from '../../../../extensions.js';
import { saveSettingsDebounced } from '../../../../../script.js';
import {
    countUnreadMessages,
    isWindowAlreadyExtracted,
    loadEventWindows,
    markWindowExtracted,
    readEventBaseProgress,
    windowFingerprint,
    windowsReadOf,
    writeEventBaseProgress,
} from '../src/features/eventbase/eventbase-store.js';

const CHAT_UUID = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const SETTINGS = { vector_backend: 'qdrant' };
let collectionNumber = 0;

/** A collection of the chat no test used yet: what is loaded of a collection is held per page load. */
function freshCollection() {
    collectionNumber += 1;
    const collectionId = `vf_eventbase_qdrant_wren_keeper${collectionNumber}_${CHAT_UUID}`;
    return { collectionId, registryKey: `qdrant:${collectionId}` };
}

/** The collection's pointer as the settings hold it, not as readEventBaseProgress merges it. */
const storedPointerOf = registryKey => extension_settings.vecttauri.collections[registryKey]?.eventbaseProgress;

/** A window of two messages, numbered from one: [1, 2], [3, 4], ... */
const windowAt = number => [2 * number - 1, 2 * number];

/** A stored event of the window holding these messages, as the listing gives it. */
const eventPoint = (hash, messageHashes) => ({ hash, text: 'an event', metadata: { eventbase: true, event_id: `event-${hash}`, source_message_hashes: messageHashes } });

/** The listing answers these points, in one page. */
function listingHolds(points) {
    backend.listChunks.mockImplementation(async () => ({ items: points, total: points.length, hasMore: false }));
}

beforeEach(() => {
    vi.clearAllMocks();
    extension_settings.vecttauri = { collections: {} };
});

describe('the record after many windows are marked', () => {
    it('reports every window read, in the order it was read, as the one array did', () => {
        const { registryKey } = freshCollection();
        const windows = Array.from({ length: 120 }, (_, index) => windowAt(index + 1));

        for (const window of windows) markWindowExtracted(window, registryKey);

        const fingerprints = windows.map(windowFingerprint);
        expect(readEventBaseProgress(registryKey)).toEqual({ extractedWindows: fingerprints });
        expect(windowsReadOf(registryKey)).toEqual(fingerprints);
        for (const window of windows) expect(isWindowAlreadyExtracted(window, registryKey)).toBe(true);
        // A window of another size whose messages were all read in the two-message windows.
        expect(isWindowAlreadyExtracted([1, 2, 3, 4], registryKey)).toBe(true);
        expect(countUnreadMessages([1, 2, 3, 4, 241], registryKey)).toBe(1);
    });

    it('does not mark a window read twice, and asks for no save for it', () => {
        const { registryKey } = freshCollection();

        markWindowExtracted([11, 12], registryKey);
        markWindowExtracted([12, 11], registryKey);

        expect(readEventBaseProgress(registryKey).extractedWindows).toEqual(['11,12']);
        expect(saveSettingsDebounced).toHaveBeenCalledTimes(1);
    });
});

describe('marking a window does not copy the record', () => {
    it('appends to the array the settings hold and to the pointer that holds it', () => {
        const { registryKey } = freshCollection();
        markWindowExtracted(windowAt(1), registryKey);
        const pointerBefore = storedPointerOf(registryKey);
        const recordBefore = pointerBefore.extractedWindows;

        for (let number = 2; number <= 100; number += 1) {
            markWindowExtracted(windowAt(number), registryKey);
            // The same array and the same pointer, one window longer: nothing was rebuilt in its place.
            expect(storedPointerOf(registryKey)).toBe(pointerBefore);
            expect(pointerBefore.extractedWindows).toBe(recordBefore);
        }

        expect(recordBefore).toHaveLength(100);
        expect(recordBefore.at(-1)).toBe(windowFingerprint(windowAt(100)));
        // The write is still asked for once per window, and debounced by the settings store.
        expect(saveSettingsDebounced).toHaveBeenCalledTimes(100);
    });

    it('keeps one copy of the record in the settings, not one more per window', () => {
        const { registryKey } = freshCollection();
        for (let number = 1; number <= 50; number += 1) markWindowExtracted(windowAt(number), registryKey);

        const persisted = JSON.parse(JSON.stringify(extension_settings.vecttauri.collections[registryKey]));
        const fingerprints = Array.from({ length: 50 }, (_, index) => windowFingerprint(windowAt(index + 1)));
        expect(persisted.eventbaseProgress.extractedWindows).toEqual(fingerprints);
        // The pointer holds the one window list, not a list beside a growing copy of it.
        expect(Object.values(persisted.eventbaseProgress).filter(Array.isArray)).toHaveLength(1);
    });

    it('appends to a record written by an import or an older version, without changing what it holds', () => {
        const { registryKey } = freshCollection();
        writeEventBaseProgress(registryKey, { extractedWindows: ['11,12', '13,14'] });

        markWindowExtracted([15, 16], registryKey);

        expect(readEventBaseProgress(registryKey)).toEqual({ extractedWindows: ['11,12', '13,14', '15,16'] });
        expect(isWindowAlreadyExtracted([15, 16], registryKey)).toBe(true);
    });
});

describe('a reload', () => {
    it('restores the same windows from the settings, and appending goes on from there', () => {
        const { registryKey } = freshCollection();
        const fingerprints = [];
        for (let number = 1; number <= 40; number += 1) {
            markWindowExtracted(windowAt(number), registryKey);
            fingerprints.push(windowFingerprint(windowAt(number)));
        }

        // As a page reload leaves it: the settings JSON is read back into fresh objects.
        extension_settings.vecttauri.collections = JSON.parse(JSON.stringify(extension_settings.vecttauri.collections));

        expect(readEventBaseProgress(registryKey)).toEqual({ extractedWindows: fingerprints });
        for (let number = 1; number <= 40; number += 1) expect(isWindowAlreadyExtracted(windowAt(number), registryKey)).toBe(true);

        markWindowExtracted(windowAt(41), registryKey);
        expect(readEventBaseProgress(registryKey).extractedWindows).toEqual([...fingerprints, windowFingerprint(windowAt(41))]);
    });

    it('needs no built-in store: the record is kept in the settings, as it is outside TauriTavern', () => {
        const { registryKey } = freshCollection();

        markWindowExtracted([11, 12], registryKey);
        markWindowExtracted([13, 14], registryKey);

        expect(extension_settings.vecttauri.builtinStores).toBeUndefined();
        expect(readEventBaseProgress(registryKey)).toEqual({ extractedWindows: ['11,12', '13,14'] });
    });
});

describe('the trim over an appended record', () => {
    it('drops the windows the events show, keeps the rest in order, and marks the record trimmed', async () => {
        const { registryKey } = freshCollection();
        for (const number of [1, 2, 3]) markWindowExtracted(windowAt(number), registryKey);
        listingHolds([eventPoint(1, [1, 2])]);

        await loadEventWindows(registryKey, SETTINGS);

        expect(readEventBaseProgress(registryKey)).toEqual({ extractedWindows: ['3,4', '5,6'], isTrimmed: true });
        expect(isWindowAlreadyExtracted([1, 2], registryKey)).toBe(true);
        expect(isWindowAlreadyExtracted([3, 4], registryKey)).toBe(true);
        expect(isWindowAlreadyExtracted([5, 6], registryKey)).toBe(true);
    });

    it('leaves the record untouched and unmarked when the events show none of its windows', async () => {
        const { registryKey } = freshCollection();
        markWindowExtracted([11, 12], registryKey);
        const recordBefore = readEventBaseProgress(registryKey).extractedWindows;
        listingHolds([eventPoint(1, [21, 22])]);

        await loadEventWindows(registryKey, SETTINGS);

        expect(readEventBaseProgress(registryKey)).toEqual({ extractedWindows: ['11,12'] });
        expect(readEventBaseProgress(registryKey).extractedWindows).toBe(recordBefore);
    });

    it('drops every window when the events show them all, and keeps the trim mark', async () => {
        const { registryKey } = freshCollection();
        markWindowExtracted([11, 12], registryKey);
        listingHolds([eventPoint(1, [11, 12])]);

        await loadEventWindows(registryKey, SETTINGS);

        expect(readEventBaseProgress(registryKey)).toEqual({ isTrimmed: true });
        expect(isWindowAlreadyExtracted([11, 12], registryKey)).toBe(true);
    });
});
