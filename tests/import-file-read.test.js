/**
 * readImportFile (collection-export.js): a picked file is read progressively
 * (streamed, with progress and cancellation) instead of one blocking
 * FileReader + JSON.parse on the main thread. Where Worker is unavailable
 * (tests, older WebViews) parsing falls back to the main thread with the same
 * result. Vector dimensions past any real embedding model are refused in
 * validation and import, so a hostile shared file cannot park absurd vectors.
 */
import { describe, it, expect, vi } from 'vitest';

// Same host fakes as collection-export-eventbase-pointer.test.js: the export
// module's import graph reaches the SillyTavern host modules and the backend.
vi.mock('../../../../extensions.js', () => ({
    extension_settings: { vecttauri: {} },
    getContext: vi.fn(() => ({ name1: 'Heron', name2: 'Tamsin', chat: [] })),
}));
vi.mock('../../../../../script.js', () => ({
    characters: [],
    saveSettingsDebounced: vi.fn(),
    getRequestHeaders: vi.fn(() => ({})),
    getCurrentChatId: vi.fn(() => 'chat.jsonl'),
}));
vi.mock('../../../../utils.js', () => ({ getStringHash: vi.fn(text => text.length) }));
vi.mock('../../../../openai.js', () => ({}));
vi.mock('../../../../secrets.js', () => ({ SECRET_KEYS: {} }));
vi.mock('../../../../textgen-settings.js', () => ({}));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), enabled: () => false },
}));
vi.mock('../src/shared/progress-tracker.js', () => ({
    progressTracker: {
        show: vi.fn(), updateCurrentItem: vi.fn(), updateChunks: vi.fn(),
        updateProgress: vi.fn(), updateEmbeddingProgress: vi.fn(),
        setCancelHandler: vi.fn(), clearCancelHandler: vi.fn(),
        complete: vi.fn(), addError: vi.fn(),
    },
}));
vi.mock('../src/features/vector-backend/index.js', async () => ({
    clearCollectionMetadataCache: vi.fn(),
    insertVectorItems: vi.fn(),
    purgeVectorIndex: vi.fn(),
    textWithKeywordSuffix: vi.fn(text => text),
    encodeSparseVector: vi.fn(),
    getSavedHashes: vi.fn(),
    getBackend: vi.fn(),
    setInsertedCollectionRegistrar: vi.fn(),
    qdrantTarget: (await import('../src/features/vector-backend/qdrant-target.js')).qdrantTarget,
    copiedPointId: (await import('../src/features/vector-backend/qdrant-target.js')).copiedPointId,
}));

import {
    readImportFile,
    validateImportData,
    MAX_IMPORT_VECTOR_DIMENSION,
} from '../src/features/collections/collection-export.js';

const jsonFile = (data, name = 'collection.json') =>
    new File([JSON.stringify(data)], name, { type: 'application/json' });

const fakeChunkedFile = (text, chunkSize = 4) => ({
    size: new TextEncoder().encode(text).length,
    name: 'fake.json',
    stream() {
        const bytes = new TextEncoder().encode(text);
        let offset = 0;
        return new ReadableStream({
            pull(controller) {
                if (offset >= bytes.length) return controller.close();
                controller.enqueue(bytes.slice(offset, offset + chunkSize));
                offset += chunkSize;
            },
        });
    },
});

describe('readImportFile', () => {
    it('parses a real File and reports streamed progress', async () => {
        const data = { version: '1.0', chunks: [{ text: 'memory', hash: 1 }] };
        const progress = [];
        const parsed = await readImportFile(jsonFile(data), {
            onProgress: ({ loaded, total }) => progress.push([loaded, total]),
        });
        expect(parsed).toEqual(data);
        expect(progress.length).toBeGreaterThan(0);
        expect(progress[progress.length - 1][0]).toBe(progress[progress.length - 1][1]);
    });

    it('reads a duck-typed chunked stream progressively', async () => {
        const data = { hello: 'world', n: 42 };
        const progress = [];
        const parsed = await readImportFile(fakeChunkedFile(JSON.stringify(data)), {
            onProgress: ({ loaded }) => progress.push(loaded),
        });
        expect(parsed).toEqual(data);
        expect(progress.length).toBeGreaterThan(1);
        expect(progress).toEqual([...progress].sort((a, b) => a - b));
    });

    it('rejects with AbortError when the signal fires mid-read', async () => {
        const controller = new AbortController();
        const slowFile = {
            size: 100,
            name: 'slow.json',
            stream() {
                let sent = false;
                return new ReadableStream({
                    pull(c) {
                        if (!sent) {
                            sent = true;
                            controller.abort();
                            c.enqueue(new TextEncoder().encode('{"a":'));
                            return;
                        }
                        return new Promise(() => {}); // never ends on its own
                    },
                });
            },
        };
        await expect(readImportFile(slowFile, { signal: controller.signal }))
            .rejects.toMatchObject({ name: 'AbortError' });
    });

    it('rejects invalid JSON as before', async () => {
        await expect(readImportFile(new File(['not json'], 'x.json'))).rejects.toThrow(/Invalid JSON/);
    });
});

describe('import vector dimension bound', () => {
    const exportWithDim = dim => ({
        version: '1.0',
        collection: { id: 'vf_test_dim' },
        chunks: [{ text: 'x', hash: 1, vector: new Array(dim).fill(0.1) }],
        embedding: { source: 'custom', model: 'm', dimension: dim },
    });

    it('accepts dimensions of real embedding models (4096)', () => {
        const result = validateImportData(exportWithDim(4096), {});
        expect(result.errors.join(' ')).not.toMatch(/dimension|vector/i);
    });

    it(`refuses vectors past the bound (${MAX_IMPORT_VECTOR_DIMENSION})`, () => {
        const result = validateImportData(exportWithDim(MAX_IMPORT_VECTOR_DIMENSION + 1), {});
        expect(result.valid).toBe(false);
        expect(result.errors.join(' ')).toMatch(/vector|dimension/i);
    });
});
