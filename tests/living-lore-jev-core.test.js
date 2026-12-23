/**
 * What Jev is asked for the living lorebook, and what its answers decide (src/features/living-lore/living-lore-jev-core.js).
 *
 * Names are made up and match no story.
 */
import { describe, expect, it, vi } from 'vitest';
// The real thinking-block reader (withoutThinking), without loading the host modules the LLM provider needs.
vi.mock('../src/features/llm-provider/index.js', async () => {
    const parser = await vi.importActual('../src/features/llm-provider/llm-provider-call.js');
    return { withoutThinking: parser.withoutThinking };
});
vi.mock('../src/sillytavern/log.js', () => ({ log: { lifecycle: vi.fn(), verbose: vi.fn(), trace: vi.fn(), warn: vi.fn(), error: vi.fn(), domain: vi.fn(), enabled: () => false } }));
vi.mock('../src/sillytavern/requests.js', () => ({ getRequestHeaders: () => ({}) }));
import { CHANGE_CUT, changeQuestions, changeScore, isWorthAnEdit, provenEdits, worthQuestions } from '../src/features/living-lore/living-lore-jev-core.js';
import { checkedQuestions } from '../src/features/vector-backend/builtin-decisions.js';

// Only the shape of the questions is checked, so no key is read.
vi.mock('../src/features/vector-backend/builtin-credentials.js', () => ({ KEY_SLOTS: {}, resolveBuiltinKey: vi.fn() }));

const SHOWN = { title: 'King Aldric', body: 'King Aldric rules.\nHe is kind.', eventLines: ['Aldric laughed.', 'Aldric died.'], sameNames: [['Aldric', 'Harbor King']] };
const change = extra => ({ before: 'King Aldric rules.', after: 'King Aldric is dead.', why: 'He died.', events: ['Aldric died.'], ...extra });

describe('whether an entry is worth an edit', () => {
    it('is asked of each event and of all together, on what the writing model is shown', () => {
        const { state, questions } = worthQuestions(SHOWN);
        expect(state).toContain('<entry>\nKing Aldric rules.\nHe is kind.\n</entry>');
        expect(state).toContain('1. Aldric laughed.\n2. Aldric died.');
        expect(state).toContain('one and the same: Aldric, Harbor King.');
        expect(Object.keys(questions)).toEqual(['all', 'n1', 'n2']);
        expect(questions.n2.instructions).toContain('event 2');
        expect(checkedQuestions(questions)).toEqual(questions);
    });

    it('is a yes once any answer passes 0.25', () => {
        expect(isWorthAnEdit({ all: 0.25, n1: 0.1, n2: 0.02 })).toBe(false);
        expect(isWorthAnEdit({ all: 0.1, n1: 0.1, n2: 0.26 })).toBe(true);
        expect(isWorthAnEdit({ all: 0.9, n1: 0, n2: 0 })).toBe(true);
    });
});

describe('what both models read', () => {
    it('says who a macro stands for, only where the entry holds it', () => {
        const macros = [['{{user}}', 'Wren'], ['{{char}}', 'Brann']];
        const { state } = worthQuestions({ ...SHOWN, body: 'Aldric serves {{User}}.', macros });
        expect(state).toContain('In the entry, {{user}} is Wren.');
        expect(state).not.toContain('Brann');
        expect(worthQuestions({ ...SHOWN, macros }).state).not.toContain('Wren');
    });

    it('puts the entry above the events from before it, for Jev too', () => {
        for (const asked of [worthQuestions, shown => changeQuestions(shown, { changes: [change()], edits: [{ events: [2] }] })]) {
            expect(asked({ ...SHOWN, earlierCount: 2 }).state).toContain('Where they disagree, the entry is how things stand now');
            expect(asked(SHOWN).state).not.toContain('Where they disagree');
        }
    });
});

describe('whether a change is proven', () => {
    const asked = (shown, changes, events = [2]) => changeQuestions(shown, { changes, edits: changes.map(() => ({ events })) });
    const kept = (yes, ...changes) => provenEdits(yes, { changes, edits: changes.map((_, index) => index + 1) });


    it('is asked of each change, with the numbers of its events, what goes out and what comes in', () => {
        const { state, questions } = asked(SHOWN, [change(), change({ before: '', after: 'Ysolde rules.' }), change({ after: '' })]);
        expect(state).toContain('2. Aldric died.');
        expect(state).toContain('Change 1, resting on event 2:\n<out>King Aldric rules.</out>\n<in>King Aldric is dead.</in>');
        expect(state).toContain('Change 2, resting on event 2:\n<out></out>\n<in>Ysolde rules.</in>');
        // A line added takes nothing out, so nothing true can be lost.
        expect(Object.keys(questions)).toEqual(['proven1', 'lost1', 'proven2', 'proven3', 'lost3']);
        expect(questions.proven3.instructions).toContain('takes out');
        expect(checkedQuestions(questions)).toEqual(questions);
    });

    it('names its events by the numbers the edit gave, even when two read the same', () => {
        const { state } = asked({ ...SHOWN, eventLines: ['Ysolde rules.', 'Aldric rules.', 'Ysolde rules.'] }, [change({ events: ['Ysolde rules.'] })], [3, '2']);
        expect(state).toContain('Change 1, resting on events 3, 2:');
    });

    it('needs its proof at 0.5 or more, and nothing true lost above 0.5', () => {
        expect(kept({ proven1: 0.5, lost1: 0.5 }, change())).toEqual([1]);
        expect(kept({ proven1: 0.49, lost1: 0 }, change())).toEqual([]);
        expect(kept({ proven1: 0.99, lost1: 0.51 }, change())).toEqual([]);
        expect(kept({ proven1: 0.7 }, change({ before: '' }))).toEqual([1]);
    });

    it('is one score held against the cut, so what a trial shows is what moving the cut would do', () => {
        expect(changeScore({ proven1: 0.9, lost1: 0.65 }, change(), 1)).toBeCloseTo(0.35);
        expect(changeScore({ proven1: 0.6, lost1: 0.1 }, change(), 1)).toBe(0.6);
        expect(changeScore({ proven2: 0.6 }, change({ before: '' }), 2)).toBe(0.6);
        for (const yes of [{ proven1: 0.5, lost1: 0.2 }, { proven1: 0.4, lost1: 0.2 }, { proven1: 0.9, lost1: 0.8 }]) {
            expect(kept(yes, change()).length === 1).toBe(changeScore(yes, change(), 1) >= CHANGE_CUT);
        }
    });

    it('is a no for an answer that is missing', () => {
        expect(kept({ proven1: 0.9 }, change())).toEqual([]);
        expect(kept({}, change({ before: '' }))).toEqual([]);
    });

    it('goes in without a refused line added, and never without a refused correction, which the others would contradict', () => {
        const added = change({ before: '', after: 'Ysolde rules.' });
        expect(kept({ proven1: 0.9, lost1: 0, proven2: 0.1 }, change(), added)).toEqual([1]);
        expect(kept({ proven1: 0.1, lost1: 0, proven2: 0.9 }, change(), added)).toEqual([]);
    });
});
