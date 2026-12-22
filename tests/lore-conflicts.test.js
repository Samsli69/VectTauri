import { describe, expect, it } from 'vitest';
import { loreConflicts } from '../src/shared/lore-conflicts.js';

describe('possible canon conflicts', () => {
    it('matches explicit opposing states by full name, across languages, once per event', () => {
        const world = 'Éléna Val est morte.\nMarcus is alive.';
        expect(loreConflicts([
            'Éléna is alive.', 'Éléna Val is alive. Marcus est mort.', 'Marcus est mort.',
        ], world)).toEqual([{ rank: 2, kind: 'Alive or dead' }, { rank: 3, kind: 'Alive or dead' }]);
    });

    it('compares named capitals only for the same realm and never emits story text', () => {
        expect(loreConflicts([
            'The capital of Asteria is New Haven.', 'La capitale de Telmar est Valoria.',
            'La capitale d’Asteria est Valoria.',
        ], 'La capitale d’Asteria est New Haven.')).toEqual([{ rank: 3, kind: 'Capital city' }]);
    });

    it('keeps state changes distinct from contradictions', () => {
        expect(loreConflicts(['Ana is married.', 'Ana married Bo.', 'Ana épouse Bo.'], 'Ana est célibataire.'))
            .toEqual([{ rank: 1, kind: 'Marital status' }]);
    });

    it('ignores ambiguous canon, pronouns, negatives, reported speech, questions and past states', () => {
        expect(loreConflicts([
            'Ana is dead.', 'He is dead.', 'Bo is not dead.', 'Mira thinks Bo is dead.',
            'Bo est mort ?', 'Bo was dead.', 'Bo est mort selon Mira.', '« Bo est mort. »',
        ], 'Ana is alive. Ana is dead. He is alive. Bo est vivant.')).toEqual([]);
    });

    it('ignores unavailable inputs and facts beyond bounded windows', () => {
        expect(loreConflicts(null, 'Ana is dead.')).toEqual([]);
        expect(loreConflicts(['Ana is alive.'], null)).toEqual([]);
        expect(loreConflicts([null, ' '.repeat(2000) + 'Ana is alive.'], 'Ana is dead.')).toEqual([]);
        expect(loreConflicts(Array(100).fill('').concat('Ana is alive.'), 'Ana is dead.')).toEqual([]);
        expect(loreConflicts(['Ana is alive.'], ' '.repeat(200000) + 'Ana is dead.')).toEqual([]);
    });

    it("reads distrust before a name that takes d'", () => {
        expect(loreConflicts(['Bo se méfie d’Ana.', "Marc se méfie d'Ana."], 'Bo trusts Ana.')).toEqual([{ rank: 1, kind: 'Trust' }]);
    });
});
