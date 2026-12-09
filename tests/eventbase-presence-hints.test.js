import { describe, it, expect } from 'vitest';
import { formatEventsForInjectionDetailed, formatStoryArcForInjection } from '../src/shared/eventbase-injection-core.js';

const talk = { event_id: 't', event_type: 'dialogue_significant', text: '[dialogue_significant] Marc tells Elena the plan', characters: ['Marc', 'Elena'], source_window_start: 8, source_window_end: 10, importance: 70 };
const fight = { event_id: 'f', event_type: 'combat', text: '[combat] Wolves attack the camp', characters: ['Aria', 'Marc'], source_window_start: 20, source_window_end: 22, importance: 50 };
// Ranked order: the fight first, so the presentation re-sort moves the talk ahead of it.
const events = () => [fight, talk];
const marks = () => [null, ['Aria', 'Bram']];
const NOTE = 'not_present';

describe('presence hints in the memory block', () => {
    it('adds a not_present line in dense text and a field in JSON', () => {
        const dense = formatEventsForInjectionDetailed(events(), { eventbase_injection_format: 'densetext' }, { notPresent: marks() }).text;
        const talkBlock = dense.split('\n\n').find(block => block.includes('Marc tells'));
        const fightBlock = dense.split('\n\n').find(block => block.includes('Wolves'));
        expect(talkBlock).toContain('\nnot_present: Aria, Bram (may not know this)\n');
        expect(fightBlock).not.toMatch(/^not_present: /m);

        const json = formatEventsForInjectionDetailed(events(), { eventbase_injection_format: 'jsonarray' }, { notPresent: marks() }).text;
        const parsed = JSON.parse(json.slice(json.indexOf('[')));
        expect(parsed.find(e => e.summary.includes('Marc tells')).not_present).toBe('Aria, Bram (may not know this)');
        expect('not_present' in parsed.find(e => e.summary.includes('Wolves'))).toBe(false);
    });

    it('adds the mention to summary-only and StoryArc lines, after an outdated mark', () => {
        const summary = formatEventsForInjectionDetailed(events(), { eventbase_injection_format: 'summaryonly' }, { notPresent: marks(), changedSince: [null, 40] }).text;
        expect(summary).toContain('summary: Marc tells Elena the plan (changed since msg 40, may be outdated) (Aria, Bram not named in it, may not know)\n');
        expect(summary).toContain('summary: Wolves attack the camp\n');

        const arc = formatStoryArcForInjection(events(), 'chain', [], { notPresent: marks() }).text;
        expect(arc.split('\n').find(line => line.includes('Marc tells')).endsWith(' (Aria, Bram not named in it, may not know)')).toBe(true);
        expect(arc.split('\n').find(line => line.includes('Wolves'))).not.toContain('not named');
        expect(arc.split('\n')[0]).toContain(NOTE);
    });

    it('explains the mark in the header only when an event carries it', () => {
        for (const format of ['densetext', 'summaryonly', 'jsonarray']) {
            const marked = formatEventsForInjectionDetailed(events(), { eventbase_injection_format: format }, { notPresent: marks() }).text;
            const plain = formatEventsForInjectionDetailed(events(), { eventbase_injection_format: format }, { notPresent: [null, null] }).text;
            expect(marked.split('\n')[0]).toContain(NOTE);
            expect(plain.split('\n')[0]).not.toContain(NOTE);
        }
    });

    it('leaves the block identical with no marks', () => {
        for (const format of ['densetext', 'summaryonly', 'jsonarray']) {
            const settings = { eventbase_injection_format: format };
            const today = formatEventsForInjectionDetailed(events(), settings).text;
            expect(formatEventsForInjectionDetailed(events(), settings, { notPresent: [null, null] }).text).toBe(today);
        }
        const arcToday = formatStoryArcForInjection(events(), 'scene').text;
        expect(formatStoryArcForInjection(events(), 'scene', [], { notPresent: [null, null] }).text).toBe(arcToday);
    });
});
