// Offline replay. Real BM25 over the entire synthetic history substitutes for the
// provider's nearest-neighbour search. Keep production reranking, live selection,
// branch checks, subject and thread indexes, budget and prompt formatting.
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { BM25Scorer } from '../src/features/keyword-search/bm25-scorer.js';
import { hashSourceMessage } from '../src/features/eventbase/eventbase-message-hash.js';
import { formatRetrievedMemories } from '../src/features/eventbase/eventbase-memory-block.js';
import { retrieveEvents } from '../src/features/eventbase/eventbase-retrieval.js';
import { forgetIndexedEvents, indexCollectionEvents } from '../src/features/eventbase/eventbase-subject-index.js';
import { startTimedRun } from '../src/shared/timed-run.js';

const queryCollection = vi.hoisted(() => vi.fn());
vi.mock('../src/features/vector-backend/index.js', () => ({
    getBackend: async () => null, getQueryVector: async () => null, queryCollection,
}));
vi.mock('../src/features/embedding/index.js', () => ({ searchPieces: text => [text], embeddingProviderLabel: () => 'Offline BM25' }));
vi.mock('../src/features/collections/index.js', () => ({}));
vi.mock('../src/features/eventbase/story-arc-entities.js', () => ({}));
vi.mock('../src/shared/collection-ids.js', () => ({
    getChatUUID: () => 'long', parseRegistryKey: () => ({ collectionId: 'long' }), resolveBackendForCollection: () => ({ backend: 'qdrant' }),
}));
vi.mock('../src/shared/similharity-plugin.js', () => ({}));
vi.mock('../src/sillytavern/chat.js', () => ({}));
vi.mock('../src/sillytavern/settings.js', () => ({ extension_settings: {} }));
vi.mock('../src/sillytavern/log.js', () => ({
    log: { enabled: () => false, domainEnabled: () => false, verbose() {}, lifecycle() {}, trace() {}, warn() {} },
}));

const ownCollection = { collectionId: 'long', registryKey: 'qdrant:long' };
const report = [];
const encoder = new TextEncoder();
const scenarios = [
    { query: 'Market astronomer secret', id: 'secret', field: 'not_present', contains: 'Cy' },
    { query: 'Market betrayal at the docks', id: 'betrayal', field: 'state_hints', contains: 'Reconciled' },
    { query: 'Market wrist fracture', id: 'injury', field: 'state_hints', contains: 'Cast removed' },
    { query: 'Market antique key', id: 'key', field: 'state_hints', contains: 'Bo acquired Key' },
    { query: 'Return the compass', id: 'promise', field: 'thread_status', contains: 'Pending' },
    { query: 'Market wedding plans', id: 'wedding', field: 'thread_status', contains: 'Pending' },
    { query: 'Market counterfeit emerald', id: 'lie', field: 'state_hints', contains: 'Unconfirmed' },
];

function history(length) {
    const chat = [];
    const records = [];
    // Two messages per extraction window. Introduce the seven memories early.
    function record(id, type, text, fields = {}) {
        const start = chat.length;
        chat.push({ name: 'Player', mes: `Day ${start / 2 + 1}.` }, { name: 'Narrator', mes: text });
        records.push({
            event_id: id, event_type: type, text, characters: ['Ana', 'Bo'], importance: 8,
            source_window_start: start, source_window_end: start + 1,
            source_message_ids: [start, start + 1], source_message_hashes: chat.slice(-2).map(hashSourceMessage),
            ...fields,
        });
    }
    record('secret', 'dialogue_significant', 'Ana confides an astronomer secret about Cy to Bo.', {
        characters: ['Ana', 'Bo', 'Cy'], informed_characters: ['Ana', 'Bo'],
    });
    record('betrayal', 'betrayal', 'Bo commits a betrayal at the docks.');
    record('injury', 'character_state_change', 'Ana suffers a wrist fracture.', { characters: ['Ana'] });
    record('key', 'item_acquired', 'Ana takes an antique key.', { characters: ['Ana'], items: ['Key'] });
    record('promise', 'promise_or_oath', 'Ana agrees to return the compass after the long expedition across the northern glaciers.', {
        open_threads: ['Return the compass'], importance: 3,
    });
    record('wedding', 'promise_or_oath', 'They make wedding plans.', { open_threads: ['Wedding'] });
    record('lie', 'item_lost', 'Bo lies about losing a counterfeit emerald.', { state_basis: 'report', characters: ['Bo'], items: ['Emerald'] });
    while (chat.length < length - 18) {
        const step = chat.length;
        record('market-' + step, 'travel', `Visitor ${step} explores market street ${step}.`, { characters: ['Guest ' + step % 29], importance: 4 });
    }
    // Four stronger lexical matches compete for three seats with the old promise.
    for (const [type, word] of [['discovery', 'dial'], ['travel', 'road'], ['other', 'box'], ['combat', 'shield']]) {
        record('noise-' + word, type, `Return the compass ${word}.`, { characters: ['Visitor'] });
    }
    record('peace', 'relationship_change', 'They forgive each other.', { result: 'Reconciled at last.', state_basis: 'observed' });
    record('recovery', 'character_state_change', 'The doctor clears Ana.', {
        characters: ['Ana'], result: 'Cast removed.', state_basis: 'observed',
    });
    record('transfer', 'item_acquired', 'Bo accepts the gift.', { characters: ['Bo'], items: ['Key'], state_basis: 'observed' });
    record('cancel', 'other', 'The ceremony is cancelled.', { resolved_threads: ['Wedding'] });
    // The old answer still sits in the index while a swipe changes its source.
    const original = chat.at(-1);
    chat[chat.length - 1] = { ...original, mes: 'They book the chapel.' };
    record('end', 'other', 'Cy arrives.', { characters: ['Cy'] });
    return { chat, records, original };
}

function prepare(records) {
    const bm25 = new BM25Scorer();
    bm25.indexDocuments(records);
    indexCollectionEvents(ownCollection.collectionId, records);
    queryCollection.mockImplementation(async (_, query, count) => {
        const hits = bm25.search(query, count).filter(hit => hit.score > 0);
        return {
            hashes: hits.map(hit => hit.index),
            metadata: hits.map(hit => ({ ...hit.document, score: hit.score / hits[0].score })),
        };
    });
}

async function replay(chat, query, enabled, shared = false) {
    const settings = {
        vector_backend: 'qdrant', eventbase_retrieval_top_k: 3, eventbase_injection_format: 'compactjson',
        eventbase_shared_budget: shared, eventbase_state_hints: enabled, eventbase_thread_recall: enabled, eventbase_adaptive_budget: enabled,
    };
    const { events } = await retrieveEvents({
        settings, searchText: query, keywordQuery: query, sourceChat: chat, chatLength: chat.length,
        liveCollectionIds: [ownCollection.registryKey], ownCollectionKey: ownCollection.registryKey,
        entityMerges: {}, run: startTimedRun({ name: 'RP replay', timeLimitMs: null }),
    });
    return formatRetrievedMemories({
        ownCollection, settings, events, contextSize: 8192, sourceChat: chat,
        shared: shared ? { ...ownCollection, usedBytes: 2300, recapIds: [], pinnedIds: [] } : undefined,
        scene: { speakerNames: ['Cy'], recentTexts: [chat.at(-1).mes, query], merges: {}, personaNames: [] },
    });
}

afterEach(() => {
    forgetIndexedEvents(ownCollection.collectionId, null);
    queryCollection.mockReset();
});
afterAll(() => {
    if (process.env.npm_lifecycle_event?.startsWith('test:rp')) console.table(report);
});

describe('long RP replay', () => {
    it.each([100, 500, 1000, 2500, 5000, 12000])('preserves seven continuity cues across %i messages', async length => {
        const { chat, records, original } = history(length);
        expect(chat).toHaveLength(length);
        const start = performance.now();
        prepare(records);
        const indexMs = performance.now() - start;
        // A positive control shows the same stored cancellation resolves the thread on its own branch.
        const old = chat.slice();
        old[old.length - 3] = original;
        expect((await replay(old, 'Market wedding plans', true)).text).toContain('Resolved at msg');
        for (const mode of ['baseline', 'hints + recall + budget', 'shared (2300 B reserved)']) {
            const enabled = mode !== 'baseline';
            const times = [];
            let hits = 0;
            let cues = 0;
            let bytes = 0;
            for (const { query, id, field, contains } of scenarios) {
                const expected = records.find(record => record.event_id === id);
                const before = queryCollection.mock.calls.length;
                let output;
                for (let i = 0; i < 3; i++) {
                    const then = performance.now();
                    const repeated = await replay(chat, query, enabled, mode.startsWith('shared'));
                    times.push(performance.now() - then);
                    if (output) expect(repeated.text).toBe(output.text);
                    output = repeated;
                }
                expect(queryCollection.mock.calls.length - before).toBe(3);
                const rows = JSON.parse(output.text.slice(output.text.indexOf('\n') + 1));
                const row = rows.find(entry => entry.message_order === expected.source_window_end);
                bytes += encoder.encode(output.text).length;
                if (row) hits++;
                if (String(row?.[field]).includes(contains)) cues++;
                if (id === 'wedding') expect(output.text).not.toMatch(/Resolved at msg|ceremony is cancelled/i);
                if (!enabled) continue;
                expect(row, id).toBeDefined();
                expect(String(row[field]), id).toContain(contains);
                const selected = output.selectedEvents.find(e => e.event_id === id);
                expect(selected, id).toBeDefined();
                if (id === 'promise') expect(selected._recallReason).toBe('thread');
            }
            times.sort((a, b) => a - b);
            report.push({
                messages: length, mode, hits, cues, bytes,
                indexMs: +indexMs.toFixed(2), p95Ms: +times[Math.ceil(times.length * 0.95) - 1].toFixed(2),
            });
        }
    });
});
