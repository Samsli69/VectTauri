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

    it('an event with neither hashes nor a window matches its own label', () => {
        const old = { event_id: 'old1', event_type: 'other', summary: 'Tav meets Dammon' };
        expect(compareEvent(old, fingerprintOf(old), DEFAULT_MATCHING)).toMatchObject({ matches: true, sharesMessages: true });
        expect(compareEvent({ ...old, event_id: 'old2' }, fingerprintOf(old), DEFAULT_MATCHING).failed).toBe('messages');
        const row = evaluateMatchedQuestion({ id: 'q', query: 'x', expectedEventIds: ['old1'] }, [old], {
            k: 10, labels: new Map([['old1', fingerprintOf(old)]]), collectionEvents: [old], matching: DEFAULT_MATCHING,
        });
        expect(row).toMatchObject({ recallAtK: 1, exactRecallAtK: 1, misses: [] });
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

    it('a near miss is any stored event on the messages that qualifies, not only the closest', () => {
        const sale = ev('L', 'transaction', 'Tav sells the breastplate to the merchant for gold', ['h9'], 9, 9);
        const talk = ev('B1', 'dialogue', 'Tav and a merchant haggle over a breastplate', ['h9'], 9, 9);
        const deal = ev('B2', 'transaction', 'Tav trades his old breastplate with a merchant', ['h9'], 9, 9);
        const fp = fingerprintOf(sale);
        const overlapTalk = summaryOverlap(talk.summary, sale.summary);
        const overlapDeal = summaryOverlap(deal.summary, sale.summary);
        expect(overlapTalk).toBeLessThan(0.5);
        expect(overlapDeal).toBeLessThan(overlapTalk);
        expect(overlapDeal).toBeGreaterThanOrEqual(0.35);
        const [miss] = evaluateMatchedQuestion({ id: 'q', query: 'x', expectedEventIds: ['L'] }, [], {
            k: 10, labels: new Map([['L', fp]]), collectionEvents: [talk, deal], matching: DEFAULT_MATCHING,
        }).misses;
        expect(miss).toMatchObject({ reason: 'not-stored', isNearMiss: true, closest: { eventId: 'B2', failed: 'summary' } });
    });

    it('a stored-not-found miss names the stored event that matches', () => {
        const retold = ev('B3x', 'dialogue', 'Tav sells the dwarven breastplate to Arabella', ['h50', 'h51'], 50, 51);
        const kept = ev('B3k', 'item_lost', 'Tav sells his dwarven breastplate to Arabella', ['h50', 'h51'], 50, 51);
        const [miss] = score([B1], [B1, retold, kept]).misses;
        expect(miss).toMatchObject({ reason: 'stored-not-found', closest: { eventId: 'B3k', failed: null } });
    });

    it('each miss carries the label summary beside the closest', () => {
        const [miss] = score([B1], [B1, B3]).misses;
        expect(miss.labelSummary).toBe(A3.summary);
        expect(score([B1], [B1]).misses[0].labelSummary).toBe(A3.summary);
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

    it('a stale label injected with its replacement is resolved, not a false supersession', () => {
        const q = { id: 'q', query: 'x', expectedEventIds: ['A3'], forbiddenEventIds: [], staleEventIds: ['A1'] };
        const options = { k: 10, labels, collectionEvents: [B1, B3], matching: DEFAULT_MATCHING };
        const raw = evaluateMatchedQuestion(q, [B1, B3], options);
        expect(raw.staleInjectedIds).toEqual(['A1']);
        expect(raw.falseSupersessionCount).toBe(1);
        const resolved = evaluateMatchedQuestion(q, [B1, B3], { ...options, resolvedEventIds: ['A1'] });
        expect(resolved.staleInjectedIds).toEqual(['A1']);
        expect(resolved.resolvedStaleInjectedIds).toEqual(['A1']);
        expect(resolved.unresolvedStaleInjectedIds).toEqual([]);
        expect(resolved.falseSupersessionCount).toBe(0);
        expect(resolved.falseSupersessionRate).toBe(0);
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
        expect(sameChatShare([{ source_message_hashes: [11, 12] }, { source_message_hashes: ['11', 'nope'] }, { summary: 'old' }], ['11', '12']))
            .toEqual({ checked: 2, found: 1, share: 0.5 });
        expect(sameChatShare([{ summary: 'old' }], ['11']).share).toBeNull();
    });
});

describe('cost of explaining misses', () => {
    it('reads each stored event once, however many questions miss', () => {
        let reads = 0;
        const stored = Array.from({ length: 2000 }, (_, i) => {
            const event = { event_id: `s${i}`, event_type: 'other', source_message_hashes: [`m${i}`] };
            Object.defineProperty(event, 'summary', { get() { reads++; return `Stored event number ${i}`; }, enumerable: true });
            return event;
        });
        const labelled = Array.from({ length: 30 }, (_, i) => ev(`L${i}`, 'item_lost', `Tav loses item ${i}`, [`x${i}`, 'm7'], 0, 0));
        const labelMap = new Map(labelled.map(event => [event.event_id, fingerprintOf(event)]));
        for (const label of labelled) {
            const row = evaluateMatchedQuestion({ id: label.event_id, query: 'x', expectedEventIds: [label.event_id] }, [], {
                k: 10, labels: labelMap, collectionEvents: stored, matching: DEFAULT_MATCHING,
            });
            expect(row.misses[0]).toMatchObject({ reason: 'not-stored', closest: { eventId: 's7' } });
        }
        expect(reads).toBeLessThanOrEqual(stored.length + 30);
    });
});
