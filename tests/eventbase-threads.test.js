import { afterEach, describe, expect, it } from 'vitest';
import { buildEmbedText, parseEmbedText, validateEvent } from '../src/features/eventbase/eventbase-schema.js';
import {
    addIndexedEvents, closeCollectionListing, forgetIndexedEvents, indexCollectionEvents,
    startCollectionListing, threadDisclosures, withThreadStatus,
} from '../src/features/eventbase/eventbase-subject-index.js';

const debt = 'Dette de Zoé envers Max';
const oath = 'Promesse du phare';
const secret = 'La lettre de Zoé';
const origin = Object.freeze({ event_id: 'start', source_window_end: 6, open_threads: [debt, oath] });
const paid = { event_id: 'paid', source_window_end: 106, resolved_threads: [' DETTE de  Zoe\u0301 envers Max '] };
const status = (event = origin) => withThreadStatus([event], 'chat', 'registry:chat')[0];

describe('persistent thread evidence', () => {
    afterEach(() => forgetIndexedEvents('chat', null));

    it('preserves explicit resolution through validation and metadata-free readback', () => {
        const { event } = validateEvent({ ...paid, summary: 'Zoé a payé.', event_type: 'other', importance: 5 });
        expect(event.resolved_threads).toEqual([paid.resolved_threads[0].trim()]);
        expect(parseEmbedText(buildEmbedText(event)).resolved_threads).toEqual(event.resolved_threads);
    });

    it('does not close a thread on contradictory or malformed evidence', () => {
        const { event } = validateEvent({ summary: 'En cours', open_threads: [debt], resolved_threads: [debt.toUpperCase(), null, {}, 5] });
        expect(event.resolved_threads).toBeUndefined();
    });

    it('annotates just the matching obligation with its resolution, without changing stored data', () => {
        indexCollectionEvents('chat', [paid, origin]);
        expect(status()).toMatchObject({
            open_threads: [oath],
            thread_status: [`Resolved at msg 106: ${debt}`, `Pending at msg 6, no recorded closure: ${oath}`],
        });
        expect(status(paid).thread_status).toEqual(['Resolved at msg 106: DETTE de Zoé envers Max'.normalize('NFD')]);
        expect(origin.open_threads).toEqual([debt, oath]);
    });

    it('requires a later window, distinguishes relaunches and keeps foreign branches untouched', () => {
        const again = { ...origin, event_id: 'again', source_window_end: 106 };
        indexCollectionEvents('chat', [origin, paid, again]);
        expect(status(again).open_threads).toEqual([debt, oath]);
        expect(status({ ...origin, _sortFrame: 'other' }).thread_status).toBeUndefined();
        expect(status({ ...origin, _sortFrame: 'registry:chat' }).open_threads).toEqual([oath]);
        expect(status({ ...origin, _sortFrame: 'chat' }).open_threads).toEqual([oath]);
        expect(status({ ...origin, event_id: 'lost' }).thread_status).toBeUndefined();
    });

    it('restores a thread after swipe deletion, edit, reload or whole collection reset', () => {
        indexCollectionEvents('chat', [origin, paid]);
        forgetIndexedEvents('chat', ['paid']);
        expect(status().open_threads).toEqual([debt, oath]);
        addIndexedEvents('chat', [paid]);
        expect(status().open_threads).toEqual([oath]);
        addIndexedEvents('chat', [{ ...paid, resolved_threads: [oath] }]);
        expect(status().open_threads).toEqual([debt]);
        indexCollectionEvents('chat', [origin]);
        expect(status().open_threads).toEqual([debt, oath]);
        forgetIndexedEvents('chat', null);
        expect(status()).toBe(origin);
    });

    it('replays edits during the collection read that rebuilt the index', () => {
        const listing = startCollectionListing('chat');
        try {
            addIndexedEvents('chat', [paid]);
            indexCollectionEvents('chat', [origin], listing);
            expect(status().open_threads).toEqual([oath]);
        } finally {
            closeCollectionListing(listing);
        }
    });

    it('keeps only explicit single-thread disclosures up to the first settlement on the same branch', () => {
        const tells = (position, name) => ({
            event_id: name, source_window_end: position, informed_characters: [name], open_threads: [secret],
        });
        indexCollectionEvents('chat', [
            tells(6, 'Ana'), tells(15, 'Bo'), { ...tells(18, 'Cy'), open_threads: [secret, debt] },
            { ...tells(27, 'Dan'), open_threads: [], resolved_threads: [secret] }, tells(60, 'Elle'),
        ]);
        expect(threadDisclosures('chat', secret, 6)).toEqual([{ name: 'Bo', position: 15, isSure: false }, { name: 'Dan', position: 27, isSure: false }]);
        expect(threadDisclosures('other', secret, 6)).toEqual([]);
        expect(threadDisclosures('chat', secret, undefined)).toEqual([]);
        forgetIndexedEvents('chat', ['Dan', 'Elle']);
        expect(threadDisclosures('chat', secret, 6).map(({ name }) => name)).toEqual(['Bo']);
    });
});
