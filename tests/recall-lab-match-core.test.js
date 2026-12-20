/**
 * Recall Lab's fact matcher (src/features/recall-lab/recall-lab-match-core.js): an event of one extraction recognised
 * in another extraction of the same chat by its source messages, its type and its summary, with every miss explained.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_MATCHING } from '../src/features/recall-lab/recall-lab-core.js';
import {
    compareEvent,
    evaluateMatchedQuestion,
    fingerprintOf,
    sameChatShare,
    summaryOverlap,
    summaryWords,
} from '../src/features/recall-lab/recall-lab-match-core.js';
import { hashSourceMessage } from '../src/features/eventbase/eventbase-message-hash.js';

const ev = (id, type, summary, hashes, start, end) => ({
    event_id: id, event_type: type, summary, source_message_hashes: hashes, source_window_start: start, source_window_end: end,
});

// The breastplate story. Copy 1 (setting off) holds the purchase, its duplicate and the sale; copy 2 (on) skipped
// the duplicate as known and reworded the purchase a little.
const A1 = ev('A1', 'item_acquired', 'Tav buys the dwarven breastplate from Dammon', ['h20', 'h21'], 20, 21);
const A2 = ev('A2', 'item_acquired', 'Tav bought the dwarven breastplate from Dammon', ['h40', 'h41'], 40, 41);
const A3 = ev('A3', 'item_lost', 'Tav sells the dwarven breastplate to Arabella', ['h50', 'h51'], 50, 51);
const JOKE = ev('A4', 'dialogue', "Astarion laughs at Tav's armour choice", ['h20', 'h21'], 20, 21);
const B1 = ev('B1', 'item_acquired', 'Tav buys the dwarven breastplate from the smith Dammon', ['h20', 'h21'], 20, 21);
const B3 = ev('B3', 'item_lost', 'Tav sells the dwarven breastplate to Arabella', ['h50', 'h51'], 50, 51);
const labels = new Map([A1, A2, A3, JOKE].map(event => [event.event_id, fingerprintOf(event)]));
const question = { id: 'q', query: 'Does Tav own a breastplate?', expectedEventIds: [['A1', 'A2'], 'A3'] };
const score = (injected, stored, extra = {}) => evaluateMatchedQuestion({ ...question, ...extra }, injected, {
    k: 10, labels, collectionEvents: stored, matching: DEFAULT_MATCHING,
});

describe('summary words and overlap', () => {
    it('Dice overlap of 3+ letter words, accents kept', () => {
        expect(summaryOverlap('Tav achète la cuirasse', 'Tav a acheté la cuirasse')).toBeCloseTo(4 / 6);
        expect([...summaryWords('Élodie   rit, très fort!')]).toEqual(['élodie', 'rit', 'très', 'fort']);
    });

    it('summaryOverlap falls back to equal summaries when a side has no long word', () => {
        expect(summaryOverlap('Ai vu', 'ai  vu')).toBe(1);
        expect(summaryOverlap('Ai vu', 'On va')).toBe(0);
        expect(summaryOverlap('', '')).toBe(0);
    });
});

describe('fingerprints and comparison', () => {
    it('fingerprintOf uses the vector hash when the event has no event_id', () => {
        expect(fingerprintOf({ _hash: 42, summary: 's' }).eventId).toBe('42');
        expect(fingerprintOf({ hash: 7, summary: 's' }).eventId).toBe('7');
        expect(fingerprintOf(A1)).toMatchObject({ eventId: 'A1', eventType: 'item_acquired', hashes: ['h20', 'h21'], start: 20, end: 21 });
    });

    it('the sale does not match the purchase on the same messages', () => {
        const sellOnPurchase = { ...A3, source_message_hashes: ['h20', 'h21'] };
        expect(compareEvent(sellOnPurchase, fingerprintOf(A1), DEFAULT_MATCHING)).toMatchObject({ matches: false, failed: 'type' });
    });

    it('names the first criterion that fails', () => {
        expect(compareEvent(B3, fingerprintOf(A1), DEFAULT_MATCHING).failed).toBe('messages');
        expect(compareEvent(JOKE, fingerprintOf(A1), { ...DEFAULT_MATCHING, sameType: false }).failed).toBe('summary');
        expect(compareEvent(B1, fingerprintOf(A1), DEFAULT_MATCHING)).toMatchObject({ matches: true, failed: null });
    });

    it('events without hashes fall back to window overlap', () => {
        const fingerprint = fingerprintOf(ev('a', 'other', 'Tav buys armour', [], 20, 21));
        expect(compareEvent(ev('x', 'other', 'Tav buys armour', undefined, 21, 22), fingerprint, DEFAULT_MATCHING).matches).toBe(true);
        expect(compareEvent(ev('y', 'other', 'Tav buys armour', undefined, 22, 23), fingerprint, DEFAULT_MATCHING).matches).toBe(false);
    });
});

describe('scoring a question by facts', () => {
    it('a correct skip is not punished: the group is found by the earlier event', () => {
        const row = score([B1, B3], [B1, B3]);
        expect(row).toMatchObject({ expectedCount: 2, recallAtK: 1, mrr: 1, misses: [] });
        expect(row.injectedEventIds).toEqual(['B1', 'B3']);
    });

    it('a wrong skip of the sale reads not stored', () => {
        const row = score([B1], [B1]);
        expect(row.recallAtK).toBe(0.5);
        expect(row.misses).toEqual([expect.objectContaining({ fact: ['A3'], reason: 'not-stored', isNearMiss: false })]);
        expect(row.missedExpectedIds).toEqual(['A3']);
    });

    it('stored but not injected reads stored-not-found', () => {
        const row = score([B1], [B1, B3]);
        expect(row.misses).toEqual([expect.objectContaining({ fact: ['A3'], reason: 'stored-not-found', closest: expect.objectContaining({ eventId: 'B3', failed: null }) })]);
    });

    it('a reworded summary just under the threshold is a near miss', () => {
        const reworded = ev('B3r', 'item_lost', 'Tav sells his dwarven armour for coin', ['h50', 'h51'], 50, 51);
        const overlap = summaryOverlap(reworded.summary, A3.summary);
        expect(overlap).toBeLessThan(0.5);
        expect(overlap).toBeGreaterThanOrEqual(0.35);
        const [miss] = score([B1], [B1, reworded]).misses;
        expect(miss).toMatchObject({ reason: 'not-stored', isNearMiss: true, closest: { eventId: 'B3r', failed: 'summary' } });
    });

    it('the same summary under another type is a near miss too', () => {
        const retyped = { ...B3, event_id: 'B3t', event_type: 'other' };
        expect(score([B1], [B1, retyped]).misses[0]).toMatchObject({ isNearMiss: true, closest: { eventId: 'B3t', failed: 'type' } });
    });

    it('one injected event counts for one label, expected first on a tie', () => {
        const row = score([B3], [B3], { expectedEventIds: ['A3'], forbiddenEventIds: [], staleEventIds: [] });
        expect(row.recallAtK).toBe(1);
        const both = evaluateMatchedQuestion({ id: 'q', query: 'x', expectedEventIds: ['A3'], forbiddenEventIds: ['A3copy'] }, [B3], {
            k: 10, labels: new Map([...labels, ['A3copy', fingerprintOf({ ...A3, event_id: 'A3copy' })]]), collectionEvents: [B3], matching: DEFAULT_MATCHING,
        });
        expect(both).toMatchObject({ recallAtK: 1, contaminationCount: 0 });
    });

    it('two near-duplicates matching one forbidden label count once', () => {
        const row = evaluateMatchedQuestion({ id: 'q', query: 'x', expectedEventIds: ['A1'], forbiddenEventIds: ['A3'] }, [B3, { ...B3, event_id: 'B3b' }], {
            k: 10, labels, collectionEvents: [B3], matching: DEFAULT_MATCHING,
        });
        expect(row).toMatchObject({ contaminationCount: 1, contaminationRate: 1, forbiddenInjectedIds: ['A3'] });
    });

    it('calibration: an unlabelled duplicate found the fact', () => {
        const unlabelled = { ...A1, event_id: 'A1dup' };
        const row = evaluateMatchedQuestion({ id: 'q', query: 'x', expectedEventIds: ['A1'] }, [unlabelled], {
            k: 10, labels, collectionEvents: [A1, unlabelled], matching: DEFAULT_MATCHING,
        });
        expect(row).toMatchObject({ recallAtK: 1, exactRecallAtK: 0, foundByOtherEvent: 1 });
    });

    it('a stricter threshold from the dataset is honoured', () => {
        expect(evaluateMatchedQuestion(question, [B1, B3], { k: 10, labels, collectionEvents: [B1, B3], matching: { summaryThreshold: 0.99, sameType: true } }).recallAtK).toBe(0.5);
    });
});

describe('same-chat check', () => {
    it('sameChatShare counts events whose every source hash is in the chat', () => {
        const m0 = { name: 'Tav', mes: 'I buy it.', is_user: true };
        const m1 = { name: 'Dammon', mes: 'Fine steel.', is_user: false };
        const h = message => String(hashSourceMessage(message));
        expect(sameChatShare([{ source_message_hashes: [h(m0), h(m1)] }, { source_message_hashes: [h(m0), 'nope'] }, { summary: 'old' }], [m0, m1]))
            .toEqual({ checked: 2, found: 1, share: 0.5 });
        expect(sameChatShare([{ summary: 'old' }], [m0]).share).toBeNull();
    });
});
