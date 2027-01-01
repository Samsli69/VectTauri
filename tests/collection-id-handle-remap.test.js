/**
 * Tests for remapCollectionIdToHandle, isCollectionIdOfHandle and sanitizeHandleId (src/shared/collection-ids.js).
 *
 * These exercise the REAL implementation, so the SillyTavern host modules that
 * collection-ids.js imports must be stubbed. The deep relative specifiers below
 * resolve to the same module ids from /tests/ as from /core/ (both are direct
 * children of the repo root) — same trick used by world-info-integration.test.js.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../../extensions.js', () => ({
    getContext: vi.fn(() => ({ name1: 'user' })),
}));
vi.mock('../../../../../script.js', () => ({
    getCurrentChatId: vi.fn(() => null),
    chat_metadata: {},
}));
vi.mock('../src/sillytavern/log.js', () => ({
    log: new Proxy({}, { get: () => () => {} }),
}));

import { buildEventBaseCollectionId, isCollectionIdOfHandle, parseCollectionId, remapCollectionIdToHandle, sanitizeHandleId, sanitizeNameSegment, sanitizeIdSegment } from '../src/shared/collection-ids.js';
import { getContext } from '../../../../extensions.js';
import { utf8ByteLength } from '../src/shared/byte-size.js';

describe('sanitizeIdSegment (primitive)', () => {
    it('does not edge-trim or apply fallback by default', () => {
        expect(sanitizeIdSegment('!hello!', { maxLen: 50 })).toBe('_hello_');
        expect(sanitizeIdSegment('', { maxLen: 50 })).toBe('');
    });
    it('edge-trims and applies fallback when asked', () => {
        expect(sanitizeIdSegment('!hello!', { maxLen: 50, trim: true })).toBe('hello');
        expect(sanitizeIdSegment('!!!', { maxLen: 50, trim: true, fallback: 'x' })).toBe('x');
    });
    it('sanitizeHandleId === sanitizeIdSegment(name, {maxLen:30, trim, fallback:user}) for handles that fit', () => {
        for (const n of ['Wanderer Kai', '  Heron!  ', '', '旅人']) {
            expect(sanitizeHandleId(n)).toBe(sanitizeIdSegment(n, { maxLen: 30, trim: true, fallback: 'user' }));
        }
    });
});

describe('sanitizeNameSegment', () => {
    it('keeps positional underscores (no edge-trim) and caps length', () => {
        expect(sanitizeNameSegment('  My Lorebook  ', 50)).toBe('_my_lorebook_');
        expect(sanitizeNameSegment('x'.repeat(80), 50)).toBe('x'.repeat(50));
    });
    it('returns empty string for empty input (no word fallback)', () => {
        expect(sanitizeNameSegment('', 50)).toBe('');
        expect(sanitizeNameSegment(null, 50)).toBe('');
    });
});

describe('sanitizeHandleId', () => {
    it('lowercases, joins non-alphanumerics with underscore, trims edges', () => {
        expect(sanitizeHandleId('Wanderer Kai')).toBe('wanderer_kai');
        expect(sanitizeHandleId('  Heron!  ')).toBe('heron');
    });
    it('falls back to "user" for empty/nullish input', () => {
        expect(sanitizeHandleId('')).toBe('user');
        expect(sanitizeHandleId(null)).toBe('user');
        expect(sanitizeHandleId(undefined)).toBe('user');
    });
    it('preserves non-latin scripts (NFC), bounds long handles in bytes and keeps names sharing a prefix apart', () => {
        expect(sanitizeHandleId('旅人')).toBe('旅人');
        expect(sanitizeHandleId('a'.repeat(40))).not.toBe('a'.repeat(30));
        expect(sanitizeHandleId('a'.repeat(40)).length).toBeLessThanOrEqual(30);
        expect(sanitizeHandleId('a'.repeat(39) + 'b')).not.toBe(sanitizeHandleId('a'.repeat(40)));
        const longJapanese = sanitizeHandleId('旅'.repeat(40));
        expect(utf8ByteLength(longJapanese)).toBeLessThanOrEqual(30);
        expect(sanitizeHandleId('旅'.repeat(39) + '風')).not.toBe(longJapanese);
    });
});

describe('long persona and character names', () => {
    const LONG_CHAT_ID = 'harbor-night-2026-12-22-at-18h30m12s-copy-of-a-long-chat-file-name';

    it('keeps a long persona and character ID under 255 bytes, unique, parseable and still the handle\'s', () => {
        getContext.mockReturnValue({ name1: '旅'.repeat(40), name2: '風'.repeat(40) });
        try {
            const id = buildEventBaseCollectionId(LONG_CHAT_ID, 'standard');
            expect(utf8ByteLength(id)).toBeLessThanOrEqual(255);
            expect(parseCollectionId(id).chatUUID).toBe(LONG_CHAT_ID);
            expect(isCollectionIdOfHandle(id, sanitizeHandleId('旅'.repeat(40)))).toBe(true);

            getContext.mockReturnValue({ name1: '旅'.repeat(40), name2: '風'.repeat(39) + '雨' });
            const other = buildEventBaseCollectionId(LONG_CHAT_ID, 'standard');
            expect(other).not.toBe(id);
            expect(utf8ByteLength(other)).toBeLessThanOrEqual(255);
        } finally {
            getContext.mockReturnValue({ name1: 'user' });
        }
    });
});

describe('remapCollectionIdToHandle', () => {
    it('rewrites the handle segment after a backend segment', () => {
        expect(
            remapCollectionIdToHandle('vf_eventbase_qdrant_wanderer_mychat_uuid123', 'heron'),
        ).toBe('vf_eventbase_qdrant_heron_mychat_uuid123');
    });

    it('rewrites the handle segment in a legacy (no-backend) ID', () => {
        expect(
            remapCollectionIdToHandle('vf_eventbase_wanderer_mychat_uuid123', 'heron'),
        ).toBe('vf_eventbase_heron_mychat_uuid123');
    });

    it('sanitizes the target handle before substituting', () => {
        expect(
            remapCollectionIdToHandle('vf_lorebook_standard_wanderer_world_123', 'Heron King!'),
        ).toBe('vf_lorebook_standard_heron_king_world_123');
    });

    it('is a no-op when the handle already matches', () => {
        const id = 'vf_eventbase_qdrant_heron_mychat_uuid123';
        expect(remapCollectionIdToHandle(id, 'heron')).toBe(id);
    });

    it('is a no-op when a handle that holds underscores already matches', () => {
        const id = 'vf_eventbase_qdrant_mary_jane_tamsin_uuid123';
        expect(remapCollectionIdToHandle(id, 'Mary Jane')).toBe(id);
    });

    it('leaves unknown-format IDs untouched', () => {
        expect(remapCollectionIdToHandle('legacy_collection_42', 'heron')).toBe('legacy_collection_42');
        expect(remapCollectionIdToHandle('', 'heron')).toBe('');
    });

    it('does not corrupt the char/uuid tail when remapping', () => {
        // char name itself contains underscores — only the handle segment must change
        const out = remapCollectionIdToHandle('vf_eventbase_qdrant_wanderer_my_long_char_name_999', 'heron');
        expect(out).toBe('vf_eventbase_qdrant_heron_my_long_char_name_999');
    });

    it('replaces a known longer handle whole when importing under its shorter persona (COL2-02)', () => {
        const known = ['sam', 'sam_ashina'];
        const underSamAshina = 'vf_eventbase_qdrant_sam_ashina_tamsin_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
        expect(remapCollectionIdToHandle(underSamAshina, 'sam', known))
            .toBe('vf_eventbase_qdrant_sam_tamsin_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa');
        // 'sam' ID moved under the longer persona takes the whole shorter handle, not just its first letters.
        expect(remapCollectionIdToHandle('vf_eventbase_qdrant_sam_tamsin_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa', 'Sam Ashina', known))
            .toBe(underSamAshina);
        // The longer handle already matching is a no-op, and another unknown handle still moves.
        expect(remapCollectionIdToHandle(underSamAshina, 'Sam Ashina', known)).toBe(underSamAshina);
        expect(remapCollectionIdToHandle('vf_eventbase_qdrant_orrin_tamsin_aaaaaaaa', 'sam', known))
            .toBe('vf_eventbase_qdrant_sam_tamsin_aaaaaaaa');
    });
});

describe('isCollectionIdOfHandle', () => {
    it('reads the handle after the prefix and the optional backend', () => {
        expect(isCollectionIdOfHandle('vf_eventbase_qdrant_wren_harbor_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa', 'wren')).toBe(true);
        expect(isCollectionIdOfHandle('vf_eventbase_wren_harbor_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa', 'wren')).toBe(true);
        expect(isCollectionIdOfHandle('vf_archiveevent_standard_wren_harbor_bbbbbbbb', 'wren')).toBe(true);
        expect(isCollectionIdOfHandle('vf_eventbase_qdrant_orrin_harbor_aaaaaaaa', 'wren')).toBe(false);
    });

    it('takes a handle that holds underscores whole, and never matches one only by its start', () => {
        expect(isCollectionIdOfHandle('vf_eventbase_qdrant_wren_keeper_harbor_aaaaaaaa', sanitizeHandleId('Wren Keeper'))).toBe(true);
        expect(isCollectionIdOfHandle('vf_eventbase_qdrant_wrenna_harbor_aaaaaaaa', 'wren')).toBe(false);
    });

    it('gives an ID that starts with two known handles to the longer one', () => {
        const samAshina = 'vf_eventbase_qdrant_sam_ashina_tamsin_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
        const sam = 'vf_eventbase_qdrant_sam_tamsin_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
        expect(isCollectionIdOfHandle(samAshina, 'sam', ['sam', 'sam_ashina'])).toBe(false);
        expect(isCollectionIdOfHandle(samAshina, 'sam_ashina', ['sam', 'sam_ashina'])).toBe(true);
        expect(isCollectionIdOfHandle(sam, 'sam', ['sam', 'sam_ashina'])).toBe(true);
        expect(isCollectionIdOfHandle(sam, 'sam_ashina', ['sam', 'sam_ashina'])).toBe(false);
        // With no longer known handle the ID alone cannot tell: the start decides, as before.
        expect(isCollectionIdOfHandle(samAshina, 'sam')).toBe(true);
    });

    it('reads no handle, so no owner, in an ID with no VectFox prefix, and none for no handle', () => {
        expect(isCollectionIdOfHandle('vecttauri_main', 'wren')).toBe(false);
        expect(isCollectionIdOfHandle('vf_eventbase_qdrant_wren_harbor_aaaaaaaa', '')).toBe(false);
        expect(isCollectionIdOfHandle(undefined, 'wren')).toBe(false);
    });
});
