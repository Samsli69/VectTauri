/**
 * Tests: backend-first read of per-chunk metadata (plugin / Qdrant paths).
 *
 * Design: the vector backend (Vectra-via-plugin / Qdrant) is the source of truth for
 * per-chunk fields (name, context, xmlTag, position, depth, keywords, conditions,
 * enabled, chunkLinks). extension_settings is a legacy read-time fallback only.
 * See plans/chunk-metadata-read-source-fix.md.
 *
 * Coverage:
 *  - processChunkLinks with the unified visualizer shape (chunkLinks / { targetHash, mode })
 *    — imported REAL from core/conditional-activation.js.
 */

import { describe, it, expect, vi } from 'vitest';

const mockSettings = vi.hoisted(() => ({ vecttauri: {} }));
vi.mock('../../../../extensions.js', () => ({ extension_settings: mockSettings }));
vi.mock('../../../../../script.js', () => ({ saveSettingsDebounced: vi.fn() }));

import { processChunkLinks } from '../core/conditional-activation.js';

// ---------------------------------------------------------------------------
// Links: unified shape (chunkLinks / { targetHash, mode }) — REAL function
// ---------------------------------------------------------------------------
describe('processChunkLinks — unified visualizer shape (chunkLinks/{targetHash,mode})', () => {
    it('soft link boosts the target chunk', () => {
        const chunks = [{ hash: 1001, score: 0.8 }, { hash: 1002, score: 0.6 }];
        const map = { 1001: { chunkLinks: [{ targetHash: '1002', mode: 'soft' }] }, 1002: {} };
        const res = processChunkLinks(chunks, map, 0.15);
        const target = res.chunks.find(c => c.hash === 1002);
        expect(target.softLinked).toBe(true);
        expect(target.score).toBeGreaterThan(0.6);
    });

    it('force link surfaces a missing target', () => {
        const chunks = [{ hash: 2001, score: 0.8 }];
        const map = { 2001: { chunkLinks: [{ targetHash: '2002', mode: 'force' }] } };
        const res = processChunkLinks(chunks, map, 0.15);
        expect(res.missingHardLinks).toContain(2002);
    });

    it('ignores the OLD shape (links/{target,type}) — confirms the migration took effect', () => {
        const chunks = [{ hash: 3001, score: 0.8 }, { hash: 3002, score: 0.6 }];
        const map = { 3001: { links: [{ target: '3002', type: 'soft' }] }, 3002: {} };
        const res = processChunkLinks(chunks, map, 0.15);
        const target = res.chunks.find(c => c.hash === 3002);
        expect(target.softLinked).toBeFalsy();
        expect(target.score).toBe(0.6);
    });

    it('no links → chunks pass through unchanged', () => {
        const chunks = [{ hash: 4001, score: 0.5 }];
        const res = processChunkLinks(chunks, {}, 0.15);
        expect(res.chunks[0].score).toBe(0.5);
        expect(res.missingHardLinks).toEqual([]);
    });
});
