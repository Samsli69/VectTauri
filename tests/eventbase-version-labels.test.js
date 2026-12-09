import { describe, it, expect } from 'vitest';
import { formatEventsForInjectionDetailed, formatStoryArcForInjection } from '../src/shared/eventbase-injection-core.js';
import { changedSinceLabels } from '../src/features/eventbase/eventbase-subject-keys-core.js';

const oath = { event_id: 'o', event_type: 'promise_or_oath', text: '[promise_or_oath] Marc swears to protect Elena', characters: ['Elena', 'Marc'], source_window_start: 8, source_window_end: 10, importance: 70 };
const fight = { event_id: 'f', event_type: 'combat', text: '[combat] Wolves attack the camp', characters: ['Marc'], source_window_start: 20, source_window_end: 22, importance: 50 };
// Ranked order: the fight first, so the presentation re-sort moves the oath ahead of it.
const events = () => [fight, oath];
const labelsFor = () => [null, 40];
const NOTE = 'a later event about the same people or item exists at msg N';

describe('outdated-event labels in the memory block', () => {
    it('adds a changed_since line in dense text and a field in JSON', () => {
        const dense = formatEventsForInjectionDetailed(events(), { eventbase_injection_format: 'densetext' }, { changedSince: labelsFor() }).text;
        const oathBlock = dense.split('\n\n').find(block => block.includes('Marc swears'));
        const fightBlock = dense.split('\n\n').find(block => block.includes('Wolves'));
        expect(oathBlock).toContain('changed_since: msg 40 (may be outdated)');
        expect(fightBlock).not.toContain('changed_since');

        const json = formatEventsForInjectionDetailed(events(), { eventbase_injection_format: 'jsonarray' }, { changedSince: labelsFor() }).text;
        const parsed = JSON.parse(json.slice(json.indexOf('[')));
        expect(parsed.find(e => e.summary.includes('Marc swears')).changed_since).toBe('msg 40 (may be outdated)');
        expect('changed_since' in parsed.find(e => e.summary.includes('Wolves'))).toBe(false);
    });

    it('adds the mention to summary-only and StoryArc lines', () => {
        const summary = formatEventsForInjectionDetailed(events(), { eventbase_injection_format: 'summaryonly' }, { changedSince: labelsFor() }).text;
        expect(summary).toContain('summary: Marc swears to protect Elena (changed since msg 40, may be outdated)');
        expect(summary).toContain('summary: Wolves attack the camp\n');

        const arc = formatStoryArcForInjection(events(), 'chain', [], { changedSince: labelsFor() }).text;
        const oathLine = arc.split('\n').find(line => line.includes('Marc swears'));
        expect(oathLine.endsWith(' (changed since msg 40, may be outdated)')).toBe(true);
        expect(arc.split('\n').find(line => line.includes('Wolves'))).not.toContain('changed since');
        expect(arc.split('\n')[0]).toContain(NOTE);
    });

    it('adds the header sentence only when an event is labelled', () => {
        for (const format of ['densetext', 'summaryonly', 'jsonarray']) {
            const labelled = formatEventsForInjectionDetailed(events(), { eventbase_injection_format: format }, { changedSince: labelsFor() }).text;
            const plain = formatEventsForInjectionDetailed(events(), { eventbase_injection_format: format }, { changedSince: [null, null] }).text;
            expect(labelled.split('\n')[0]).toContain(NOTE);
            expect(plain.split('\n')[0]).not.toContain(NOTE);
        }
    });

    it('leaves the block identical with no labels', () => {
        for (const format of ['densetext', 'summaryonly', 'jsonarray']) {
            const settings = { eventbase_injection_format: format };
            const today = formatEventsForInjectionDetailed(events(), settings).text;
            expect(formatEventsForInjectionDetailed(events(), settings, { changedSince: [null, null] }).text).toBe(today);
            expect(formatEventsForInjectionDetailed(events(), settings, {}).text).toBe(today);
        }
        const arcToday = formatStoryArcForInjection(events(), 'scene').text;
        expect(formatStoryArcForInjection(events(), 'scene', [], { changedSince: [null, null] }).text).toBe(arcToday);
    });

    it('labels from the block alone when the index is empty', () => {
        const betrayal = { event_id: 'b', event_type: 'betrayal', text: '[betrayal] Marc betrays Elena', characters: ['Marc', 'Elena'], source_window_start: 28, source_window_end: 30, importance: 80 };
        const block = [betrayal, oath];
        const changedSince = changedSinceLabels(block, () => null);
        expect(changedSince).toEqual([null, 30]);
        const dense = formatEventsForInjectionDetailed(block, {}, { changedSince }).text;
        expect(dense).toContain('changed_since: msg 30 (may be outdated)');
        expect(dense.match(/^changed_since: /gm)).toHaveLength(1);
    });
});
