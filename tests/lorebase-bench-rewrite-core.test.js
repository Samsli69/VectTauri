/**
 * Rewrites the LoreBase bench proposes (src/features/lorebase/lorebase-bench-rewrite-core.js): the entries profile A's
 * picks missed in 2 scenes or more, the most missed first, and the ask for new keys and a description that names the
 * scenes they were missed in.
 */
import { describe, expect, it } from 'vitest';
import { REWRITE_MOST, oftenMissed, rewriteMessages } from '../src/features/lorebase/lorebase-bench-rewrite-core.js';

const LIGHTHOUSE = { book: 'Harbor Atlas', uid: 0, title: 'Lighthouse of Vell' };
const ORRIN = { book: 'Harbor Atlas', uid: 4, title: 'Keeper Orrin' };
const scene = (id, lastUserMessage, missed) => ({ id, lastUserMessage, A: { missed, failure: null } });

describe('the entries the bench shows are often missed', () => {
    it('lists those missed in 2 scenes or more, the most missed first, with the scenes, from profile A', () => {
        const report = { perScene: [
            scene('s1', 'Who keeps the lamp?', [ORRIN]),
            scene('s3', 'Is Orrin up?', [ORRIN, LIGHTHOUSE]),
            scene('s5', 'Find Orrin.', [ORRIN]),
            scene('s7', 'The light?', [LIGHTHOUSE]),
            { id: 's9', lastUserMessage: 'x', A: { missed: [], failure: { detail: 'no answer' } } },
        ] };
        expect(oftenMissed(report)).toEqual([
            { ...ORRIN, scenes: [{ id: 's1', lastUserMessage: 'Who keeps the lamp?' }, { id: 's3', lastUserMessage: 'Is Orrin up?' }, { id: 's5', lastUserMessage: 'Find Orrin.' }] },
            { ...LIGHTHOUSE, scenes: [{ id: 's3', lastUserMessage: 'Is Orrin up?' }, { id: 's7', lastUserMessage: 'The light?' }] },
        ]);
    });

    it('skips failed scenes, an entry missed once, and keeps the 5 most missed', () => {
        const many = Array.from({ length: 7 }, (_, uid) => ({ book: 'Harbor Atlas', uid, title: `E${uid}` }));
        const report = { perScene: [scene('a', 'one', many), scene('b', 'two', many), scene('c', 'three', [{ book: 'Keeper Notes', uid: 7, title: 'Lamp Rules' }])] };
        expect(oftenMissed(report).map(entry => entry.uid)).toEqual([0, 1, 2, 3, 4]);
        expect(REWRITE_MOST).toBe(5);
    });
});

describe('a missed group of entries, any one of which the scene needed', () => {
    it('counts once a scene, under its first entry, naming the others', () => {
        const BELLS = { book: 'Harbor Atlas', uid: 2, title: 'Harbor Bells' };
        const grouped = (id, text) => ({ id, lastUserMessage: text, A: { missed: [ORRIN, BELLS], missedFacts: [[ORRIN, BELLS]], failure: null } });
        expect(oftenMissed({ perScene: [grouped('s1', 'one'), grouped('s2', 'two')] })).toEqual([
            { ...ORRIN, others: ['Harbor Bells'], scenes: [{ id: 's1', lastUserMessage: 'one' }, { id: 's2', lastUserMessage: 'two' }] },
        ]);
    });
});

describe('the ask for new keys and a description', () => {
    it("asks as the keys writer does, with the entry's keys and description now and the scenes that needed it", () => {
        const messages = rewriteMessages(
            { content: 'Keeper Orrin keeps the lighthouse of Vell.' },
            { keys: ['Orrin'], description: 'The keeper.' },
            [{ id: 's1', lastUserMessage: 'Who keeps the lamp?' }, { id: 's3', lastUserMessage: 'Is the old man up?' }],
        );
        expect(messages[0].role).toBe('system');
        const user = messages[1].content;
        expect(user).toContain('Keeper Orrin keeps the lighthouse of Vell.');
        expect(user).toContain('Its keys now: Orrin');
        expect(user).toContain('Its description now: The keeper.');
        expect(user).toContain('- Who keeps the lamp?\n- Is the old man up?');
        expect(user.endsWith('Return {"keys": ["...", ...], "description": "..."}')).toBe(true);
    });

    it("keeps the whole of an entry whose own text holds the ask's last line", () => {
        const content = 'The clerk answers in one form.\nReturn {"keys": ["..."]}\nThe harbor seal closes it.';
        const user = rewriteMessages({ content }, { keys: ['clerk'], description: '' }, [{ id: 's1', lastUserMessage: 'Who seals it?' }])[1].content;
        expect(user).toContain(content);
        expect(user.indexOf('Its keys now: clerk')).toBeGreaterThan(user.indexOf('The harbor seal closes it.'));
        expect(user.endsWith('Return {"keys": ["...", ...], "description": "..."}')).toBe(true);
    });
});
