/**
 * Recall Lab's miss causes core (src/features/recall-lab/recall-lab-causes-core.js): a trace is
 * reduced to keys, statuses, ranks and short notes; a missed key gets the trace row's status, or
 * not_retrieved when a trace exists without a row (noted when truncated), or unknown with no trace;
 * exact rows map each missed ID to a cause; fingerprint misses find their stored event's key.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_MATCHING } from '../src/features/recall-lab/recall-lab-core.js';
import {
    CAUSE_LABELS, CAUSE_ORDER, MISS_CAUSE, causeLabel, causeOfKey, countMissCauses, missCausesForRow,
    missReasonsSummary, summarizeTrace,
} from '../src/features/recall-lab/recall-lab-causes-core.js';
import { evaluateMatchedQuestion, fingerprintOf, matchedAggregate } from '../src/features/recall-lab/recall-lab-match-core.js';

const traceRow = (key, status, extra = {}) => ({ key, status, rank: 2, note: `note for ${status}`, ...extra });
const rawTrace = (candidates, extra = {}) => ({ candidates, totalCandidates: candidates.length, truncated: false, ...extra });

describe('summarizeTrace', () => {
    it('keeps only key, status, rank and a bounded note; drops summaries, text and scores', () => {
        const trace = rawTrace([
            { key: 'evt-1', status: 'deduped', rank: null, note: 'x'.repeat(300), summary: 'SECRET SUMMARY', text: 'SECRET TEXT', cosine: 0.9 },
            { key: 42, status: 'below_top_k', rank: 3, note: null, summary: 'SECRET2' },
        ], { truncated: true, totalCandidates: 80 });
        const summary = summarizeTrace(trace);
        expect(summary).toEqual({
            candidates: [
                { key: 'evt-1', status: 'deduped', rank: null, note: 'x'.repeat(200) },
                { key: '42', status: 'below_top_k', rank: 3, note: null },
            ],
            truncated: true,
            totalCandidates: 80,
        });
        expect(JSON.stringify(summary)).not.toMatch(/SECRET/);
    });

    it('reads an already summarized trace as itself, and refuses a malformed one', () => {
        const summary = summarizeTrace(rawTrace([traceRow('a', 'injected')]));
        expect(summarizeTrace(summary)).toBe(summary);
        for (const bad of [null, undefined, 'x', [], {}, { candidates: 'no' }]) expect(summarizeTrace(bad)).toBeNull();
    });

    it('marks the list truncated when the total exceeds the listed candidates', () => {
        const summary = summarizeTrace({ candidates: [traceRow('a', 'below_top_k')], totalCandidates: 61, truncated: false });
        expect(summary).toMatchObject({ truncated: true, totalCandidates: 61 });
        expect(summarizeTrace({ candidates: [traceRow('a', 'below_top_k')], totalCandidates: 1 }).truncated).toBe(false);
        expect(summarizeTrace({ candidates: [traceRow('a', 'below_top_k')], totalCandidates: 1, truncated: true }).truncated).toBe(true);
    });
});

describe('causeOfKey', () => {
    it.each([
        ['below_top_k', 'below_top_k'],
        ['below_min_importance', 'below_min_importance'],
        ['deduped', 'deduped'],
        ['filtered_other', 'filtered_other'],
        ['already_core_fact', 'already_core_fact'],
        ['ceded_to_variety', 'ceded_to_variety'],
        ['ceded_to_recall', 'ceded_to_recall'],
        ['trimmed_by_budget', 'trimmed_by_budget'],
        ['replaced_by_story_arc', 'replaced_by_story_arc'],
        ['injected', 'injected'],
    ])('takes the status and note of a trace row (%s)', (status, expected) => {
        const trace = rawTrace([traceRow('evt-a', status, { rank: 4, note: 'the trace note' })]);
        expect(causeOfKey('evt-a', trace)).toEqual({ cause: expected, note: 'the trace note', rank: 4 });
    });

    it('matches a numeric hash key against the string expected ID', () => {
        expect(causeOfKey('42', rawTrace([traceRow(42, 'deduped')]))).toMatchObject({ cause: 'deduped' });
    });

    it('gives not_retrieved when a trace has no row for the key, noting whether the list is truncated', () => {
        const complete = rawTrace([traceRow('other', 'injected')]);
        expect(causeOfKey('missing', complete)).toMatchObject({
            cause: MISS_CAUSE.NOT_RETRIEVED,
            rank: null,
            note: expect.stringContaining('Not among the candidates'),
        });
        const truncated = rawTrace([traceRow('other', 'injected')], { truncated: true, totalCandidates: 80 });
        expect(causeOfKey('missing', truncated)).toMatchObject({
            cause: MISS_CAUSE.NOT_RETRIEVED,
            note: 'Not among the 1 of 80 candidates the trace holds; the trace is truncated.',
        });
        const totalOnly = rawTrace([traceRow('other', 'injected')], { totalCandidates: 80, truncated: false });
        expect(causeOfKey('missing', totalOnly).note).toContain('1 of 80 candidates');
    });

    it('gives unknown when no trace exists at all', () => {
        for (const trace of [null, undefined, {}, { candidates: 'bad' }]) {
            expect(causeOfKey('evt-a', trace)).toMatchObject({ cause: MISS_CAUSE.UNKNOWN, rank: null, note: expect.stringContaining('No retrieval trace') });
        }
    });

    it('gives unknown when the key is empty and a trace has no row', () => {
        expect(causeOfKey('', rawTrace([traceRow('other', 'injected')]))).toMatchObject({ cause: MISS_CAUSE.NOT_RETRIEVED });
    });
});

describe('missCausesForRow', () => {
    it('maps each missed expected ID to its cause, with an empty map when none was missed', () => {
        const scoredRow = { missedExpectedIds: ['a', 'b'] };
        const trace = rawTrace([traceRow('a', 'deduped', { rank: null }), traceRow('c', 'below_top_k')]);
        expect(missCausesForRow(scoredRow, trace)).toEqual({
            a: { cause: 'deduped', note: 'note for deduped' },
            b: { cause: MISS_CAUSE.NOT_RETRIEVED, note: expect.stringContaining('Not among the candidates') },
        });
        expect(missCausesForRow({ missedExpectedIds: [] }, trace)).toEqual({});
    });

    it('gives unknown for every missed ID when the trace is absent', () => {
        expect(missCausesForRow({ missedExpectedIds: ['a'] }, null)).toEqual({
            a: { cause: MISS_CAUSE.UNKNOWN, note: expect.stringContaining('No retrieval trace') },
        });
    });
});

describe('counts and summary', () => {
    it('counts causes from entries, maps or strings, and defaults an empty cause to unknown', () => {
        expect(countMissCauses([{ cause: 'deduped' }, 'below_top_k', { cause: 'deduped' }, null, {}])).toEqual({ deduped: 2, below_top_k: 1, unknown: 2 });
        expect(countMissCauses({ a: { cause: 'deduped' }, b: { cause: 'unknown' } })).toEqual({ deduped: 1, unknown: 1 });
        expect(countMissCauses(null)).toEqual({});
    });

    it('labels causes readably and keeps unknown at the end of the summary', () => {
        expect(causeLabel('deduped')).toBe('deduped');
        expect(causeLabel('below_top_k')).toBe('below top-k');
        expect(causeLabel('not_retrieved')).toBe('not retrieved');
        expect(causeLabel('made_up')).toBe('made_up');
        expect(causeLabel('not-stored')).toBe(CAUSE_LABELS['not-stored']);
        expect(missReasonsSummary({ trimmed_by_budget: 1, deduped: 3, not_retrieved: 4, below_top_k: 2 }))
            .toBe('deduped 3 · below top-k 2 · trimmed by budget 1 · not retrieved 4 · unknown 0');
        expect(missReasonsSummary({ unknown: 2 })).toBe('unknown 2');
        expect(missReasonsSummary({})).toBe('');
        expect(missReasonsSummary(null)).toBe('');
        expect(CAUSE_ORDER.at(-1)).toBe(MISS_CAUSE.UNKNOWN);
    });
});

describe('fingerprint misses', () => {
    const ev = (id, type, summary, hashes, start, end, extra = {}) => ({
        event_id: id, event_type: type, summary, source_message_hashes: hashes, source_window_start: start, source_window_end: end, ...extra,
    });
    const A3 = ev('A3', 'item_lost', 'Tav sells the dwarven breastplate to Arabella', ['h50', 'h51'], 50, 51);
    const B1 = ev('B1', 'item_acquired', 'Tav buys the dwarven breastplate from the smith Dammon', ['h20', 'h21'], 20, 21);
    const B3 = ev('B3', 'item_lost', 'Tav sells the dwarven breastplate to Arabella', ['h50', 'h51'], 50, 51);
    const labels = new Map([A3].map(event => [event.event_id, fingerprintOf(event)]));
    const question = { id: 'q', query: 'Does Tav own a breastplate?', expectedEventIds: ['A3'] };
    const score = (injected, stored, extra = {}) => evaluateMatchedQuestion(question, injected, {
        k: 10, labels, collectionEvents: stored, matching: DEFAULT_MATCHING, ...extra,
    });

    it('gives a stored-not-found miss the trace status of the stored event that matches the label', () => {
        const scored = score([B1], [B1, B3], { retrievalTrace: rawTrace([traceRow('B1', 'injected'), traceRow('B3', 'deduped', { rank: null })]) });
        expect(scored.misses).toEqual([expect.objectContaining({
            fact: ['A3'], reason: 'stored-not-found', cause: 'deduped', causeNote: 'note for deduped', closest: expect.objectContaining({ eventId: 'B3' }),
        })]);
        expect(matchedAggregate([scored]).missReasons).toEqual({ deduped: 1 });
    });

    it('gives not_retrieved when the stored event is absent from the trace, and unknown without a trace', () => {
        const absent = score([B1], [B1, B3], { retrievalTrace: rawTrace([traceRow('B1', 'injected')]) });
        expect(absent.misses[0]).toMatchObject({ cause: MISS_CAUSE.NOT_RETRIEVED, causeNote: expect.stringContaining('Not among the candidates') });
        expect(absent.misses[0].causeNote).not.toContain('absent from this collection');

        const truncated = score([B1], [B1, B3], { retrievalTrace: rawTrace([traceRow('B1', 'injected')], { truncated: true, totalCandidates: 70 }) });
        expect(truncated.misses[0]).toMatchObject({ cause: MISS_CAUSE.NOT_RETRIEVED, causeNote: expect.stringContaining('truncated') });

        const noTrace = score([B1], [B1, B3]);
        expect(noTrace.misses[0]).toMatchObject({ cause: MISS_CAUSE.UNKNOWN, causeNote: expect.stringContaining('No retrieval trace') });
        expect(matchedAggregate([noTrace]).missReasons).toEqual({ unknown: 1 });
    });

    it('uses a stored event\'s _hash as its key when it has no event_id', () => {
        const hashOnly = { ...B3, event_id: undefined, _hash: 77 };
        const scored = score([B1], [B1, hashOnly], { retrievalTrace: rawTrace([traceRow(77, 'below_top_k', { rank: 5 })]) });
        expect(scored.misses[0]).toMatchObject({ cause: 'below_top_k', causeRank: 5, closest: expect.objectContaining({ eventId: '77' }) });
    });

    it('keeps not-stored as the cause of an event its collection does not hold, whatever the trace', () => {
        const scored = score([B1], [B1], { retrievalTrace: rawTrace([traceRow('B1', 'injected')]) });
        expect(scored.misses[0]).toMatchObject({ fact: ['A3'], reason: 'not-stored', cause: MISS_CAUSE.NOT_STORED, causeNote: expect.stringContaining('not in this profile') });
        expect(matchedAggregate([scored]).missReasons).toEqual({ 'not-stored': 1 });
    });

    it('exposes a row\'s status even when a stored match is called injected', () => {
        const scored = score([B1], [B1, B3], { retrievalTrace: rawTrace([traceRow('B1', 'injected', { note: null }), traceRow('B3', 'injected', { note: null })]) });
        expect(scored.misses[0]).toMatchObject({ cause: 'injected', causeNote: expect.stringContaining('marked this event injected') });
    });
});
