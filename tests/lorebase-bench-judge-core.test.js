import { describe, it, expect } from 'vitest';
import { judgeMessages, readJudgeAnswer } from '../src/features/lorebase/lorebase-bench-judge-core.js';

describe('judgeMessages', () => {
    it('numbers each candidate with its title and whole text, after the scene', () => {
        const messages = judgeMessages('Wren: Who keeps the lamp tonight?', [
            { title: 'Lighthouse of Vell', text: 'A tall white tower.' },
            { title: 'Keeper Orrin', text: 'Orrin keeps the lamp.' },
        ]);
        expect(messages[0].role).toBe('system');
        expect(messages[0].content).toMatch(/next reply/);
        expect(messages[0].content).toMatch(/"verdicts"/);
        const user = messages[1].content;
        expect(user).toContain('Wren: Who keeps the lamp tonight?');
        expect(user.indexOf('1. Lighthouse of Vell')).toBeGreaterThan(user.indexOf('Who keeps'));
        expect(user.indexOf('2. Keeper Orrin')).toBeGreaterThan(user.indexOf('A tall white tower.'));
        expect(user).toContain('Orrin keeps the lamp.');
    });
});

describe('readJudgeAnswer', () => {
    it('reads JSON wrapped in prose or a code fence', () => {
        const fenced = 'Here you go:\n```json\n{"verdicts":[{"number":1,"needed":true,"why":"The keeper is asked about."}]}\n```';
        const result = readJudgeAnswer(fenced, 2);
        expect(result.isReadable).toBe(true);
        expect(result.verdicts.get(1)).toEqual({ needed: true, why: 'The keeper is asked about.' });
        expect(readJudgeAnswer('Sure. {"verdicts":[{"number":2,"needed":false,"why":"no"}]} Done.', 2).verdicts.get(2).needed).toBe(false);
    });

    it('ignores numbers outside the list and keeps the first verdict of a repeated number', () => {
        const answer = JSON.stringify({ verdicts: [
            { number: 0, needed: true, why: 'zero' },
            { number: 3, needed: true, why: 'too far' },
            { number: 1, needed: true, why: 'first' },
            { number: 1, needed: false, why: 'second' },
            { number: 2, needed: 'yes', why: 'not a boolean' },
        ] });
        const { verdicts } = readJudgeAnswer(answer, 2);
        expect([...verdicts.keys()]).toEqual([1]);
        expect(verdicts.get(1).why).toBe('first');
    });

    it('cuts a reason to 200 characters', () => {
        const answer = JSON.stringify({ verdicts: [{ number: 1, needed: true, why: 'w'.repeat(300) }] });
        expect(readJudgeAnswer(answer, 1).verdicts.get(1).why).toHaveLength(200);
    });

    it('says an answer without JSON is unreadable', () => {
        const result = readJudgeAnswer('I think entries one and two matter.', 2);
        expect(result.isReadable).toBe(false);
        expect(result.verdicts.size).toBe(0);
        expect(readJudgeAnswer('{"verdicts": "none"}', 2).isReadable).toBe(false);
    });
});

describe('a judge answer with no usable verdict (final review)', () => {
    it('reads numbers and booleans written as strings', () => {
        const { verdicts, isReadable } = readJudgeAnswer('{"verdicts":[{"number":"1","needed":"true","why":"Asked."},{"number":"2","needed":"false"}]}', 2);
        expect(isReadable).toBe(true);
        expect([...verdicts.entries()]).toEqual([[1, { needed: true, why: 'Asked.' }], [2, { needed: false, why: '' }]]);
    });

    it('counts an answer whose verdicts are all unusable as unreadable', () => {
        expect(readJudgeAnswer('{"verdicts":[{"number":9,"needed":true},{"number":1,"needed":"maybe"}]}', 2).isReadable).toBe(false);
    });
});
