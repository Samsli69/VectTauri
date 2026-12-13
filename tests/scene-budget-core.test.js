import { describe, it, expect } from 'vitest';
import { baseBudgetTokens, capLoreTokens, fixedTokens, sceneProfile, planCaps, retrievalLimits, pairBoost } from '../src/shared/scene-budget-core.js';

describe('scene budget core', () => {
    it('keeps 15% of a 64k window when the fixed part leaves room', () => {
        expect(baseBudgetTokens(65536, 30000)).toBe(9830);
    });
    it('shrinks to 40% of the free room under a large preset', () => {
        expect(baseBudgetTokens(65536, 50000)).toBe(6214);
    });
    it('falls back to 15% without a measured fixed part', () => {
        expect(baseBudgetTokens(65536, null)).toBe(9830);
    });
    it('never goes negative when the fixed part exceeds the window', () => {
        expect(baseBudgetTokens(8192, 20000)).toBe(0);
    });
    it('measures the fixed part from the host totals', () => {
        const report = { total: 40000, history: 12000, blocks: { eventBase: 2000, recap: 1000, pins: null, state: 0, lore: 500 } };
        expect(fixedTokens(report, { blocksInHistory: false })).toBe(25750);  // lore stays in, the others count three quarters
        expect(fixedTokens(report, { blocksInHistory: true })).toBe(28000);
        expect(fixedTokens({ total: null, history: 1, blocks: {} }, { blocksInHistory: false })).toBeNull();
        expect(fixedTokens(null, { blocksInHistory: false })).toBeNull();
    });
    it('scores the scene', () => {
        expect(sceneProfile({ recall: false, returning: [], newPlace: null })).toMatchObject({ profile: 'continuity', factor: 0.6 });
        expect(sceneProfile({ recall: true, returning: ['Mira'], newPlace: null })).toMatchObject({ profile: 'recall', factor: 1.5 });
        expect(sceneProfile({ recall: false, returning: [], newPlace: 'Vell' })).toMatchObject({ profile: 'place', factor: 1.25 });
        expect(sceneProfile({ recall: true, returning: ['Mira'], newPlace: 'Vell' }).factor).toBe(1.5);
    });
    it('gives a reason for each signal', () => {
        expect(sceneProfile({ recall: true, returning: ['Mira'], newPlace: 'Vell' }).reasons)
            .toEqual(['Recall: the player names a past thread or date', 'Returning: Mira', 'New place: Vell']);
        expect(sceneProfile({ recall: false, returning: [], newPlace: null }).reasons).toEqual(['Continuity: no signal']);
    });
    it('names the date or thread recalled and how long each character was away', () => {
        expect(sceneProfile({ recall: true, recallOf: 'thread “The debt to Marc”', returning: ['Mira', 'Bo'], away: { Mira: 29 }, newPlace: null }).reasons)
            .toEqual(['Recall: thread “The debt to Marc”', 'Returning: Mira (away 29 messages), Bo']);
    });

    it('prioritizes an explicit recall, then a confirmed return, a place, and the group', () => {
        const group = { group: ['Mira', 'Bo'], newPlace: null, returning: [], recall: false };
        expect(sceneProfile(group)).toEqual({ profile: 'group', factor: 1.25, reasons: ['Group: Mira, Bo'] });
        const place = { ...group, newPlace: 'Vell' };
        expect(sceneProfile(place).profile).toBe('place');
        const reunion = { ...place, returning: ['Mira'], away: { Mira: 35 } };
        expect(sceneProfile(reunion)).toMatchObject({ profile: 'reunion', factor: 1.5 });
        expect(sceneProfile({ ...reunion, recall: true }).profile).toBe('recall');
        expect(sceneProfile({ ...reunion, away: {} }).profile).toBe('recall');
    });
    it('reserves more state for groups and more past events for reunions', () => {
        expect(planCaps(10000, 'group')).toEqual({ eventBase: 2500, recap: 2500, pins: 1500, state: 2500, lore: 1000 });
        expect(planCaps(10000, 'reunion')).toEqual({ eventBase: 4500, recap: 1000, pins: 1500, state: 2000, lore: 1000 });
    });
    it('splits the budget by profile', () => {
        expect(planCaps(10000, 'recall')).toEqual({ eventBase: 4500, recap: 1000, pins: 1500, state: 1000, lore: 2000 });
    });
    it('limits retrieval to the scene budget', () => {
        const budget = { allocate: false, contextSize: 65536, fixed: null, baseTokens: 9830, factor: 1, totalBytes: 29490 };
        expect(retrievalLimits(budget, 0.5)).toEqual({ sharedBytes: 29490, localBytes: 10500 });
        expect(retrievalLimits(budget, 0.9)).toEqual({ sharedBytes: 36862, localBytes: 13125 });
    });
    it('adds no relevance bonus past the factor ceiling', () => {
        const budget = { allocate: false, contextSize: 65536, fixed: null, baseTokens: 9830, factor: 1.5, totalBytes: 44235 };
        expect(retrievalLimits(budget, 0.9)).toEqual(retrievalLimits(budget, 0.1));
    });
    it('leaves the remainder to finalize when blocks are allocated', () => {
        const budget = { allocate: true, contextSize: 65536, fixed: null, baseTokens: 9830, factor: 1, totalBytes: 29490 };
        expect(retrievalLimits(budget, 0.1)).toEqual({ sharedBytes: 29490, localBytes: null });
    });
    it('caps the lore budget by its share, never above the setting', () => {
        expect(capLoreTokens(6000, { caps: { lore: 1200 } })).toBe(400);
        expect(capLoreTokens(300, { caps: { lore: 1200 } })).toBe(300);
        expect(capLoreTokens(6000, null)).toBe(6000);
        expect(capLoreTokens(6000, { caps: null })).toBe(6000);
    });
});

describe('the one-on-one profile', () => {
    const pair = { names: ['Ray', 'Mira'], spellings: [['Ray'], ['Mira', 'Mira Vell']] };
    const quiet = { recall: false, returning: [], newPlace: null };
    it('takes the dialogue profile when the pair is the only signal', () => {
        expect(sceneProfile({ ...quiet, pair })).toEqual({ profile: 'dialogue', factor: 1.25, reasons: ['One-on-one: Ray and Mira'] });
    });
    it('leaves a new place or a recall their profile, the pair adding its signal', () => {
        expect(sceneProfile({ ...quiet, newPlace: 'Vell', pair })).toEqual({
            profile: 'place', factor: 1.5, reasons: ['New place: Vell', 'One-on-one: Ray and Mira'],
        });
        expect(sceneProfile({ ...quiet, recall: true, pair }).profile).toBe('recall');
    });
    it('splits a dialogue budget towards the memories', () => {
        expect(planCaps(10000, 'dialogue')).toEqual({ eventBase: 4000, recap: 2000, pins: 1500, state: 1500, lore: 1000 });
    });
    it('favors an event that names both, the more for a relationship one', () => {
        expect(pairBoost({ characters: ['Ray', 'mira vell'], event_type: 'travel' }, pair)).toBe(0.10);
        expect(pairBoost({ characters: ['Ray', 'mira vell'], event_type: 'promise_or_oath' }, pair)).toBe(0.20);
    });
    it('gives no bonus to an event that names only one of them, or without a pair', () => {
        expect(pairBoost({ characters: ['Mira'], event_type: 'relationship_change' }, pair)).toBe(0);
        expect(pairBoost({ characters: ['Ray', 'Mira'], event_type: 'betrayal' }, null)).toBe(0);
        expect(pairBoost({ event_type: 'betrayal' }, pair)).toBe(0);
    });
});
