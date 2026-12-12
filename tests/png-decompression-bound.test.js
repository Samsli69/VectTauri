/**
 * The PNG zTXt decompression bound (src/features/collections/png-export.js): a tiny zTXt chunk must not expand
 * without limit in memory. The 128 MiB ceiling is absolute (not a ratio of the compressed size), and a chunk
 * whose declared length runs past the end of the file is a clean parse error, not a silent truncation.
 *
 * The ceiling case never allocates the payload it describes: the fake DecompressionStream hands out chunk
 * objects that only carry a (large) length, counts the theoretical bytes, and hard-stops after 200 MiB per
 * stream. Against the unbounded code it therefore fails by count alone — two streams consumed, ~416 MiB
 * theoretical — without a real zip bomb ever being materialised.
 */

import { deflateRawSync } from 'node:zlib';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ logWarn: vi.fn(), logError: vi.fn() }));

vi.mock('../src/sillytavern/log.js', () => ({
    log: {
        warn: (...args) => host.logWarn(...args),
        error: (...args) => host.logError(...args),
        lifecycle: vi.fn(),
        verbose: vi.fn(),
        trace: vi.fn(),
    },
}));

const { extractDataFromPNG } = await import('../src/features/collections/png-export.js');

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const CEILING = 128 * 1024 * 1024;
const CHUNK = 16 * 1024 * 1024;

function concat(...parts) {
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

function chunk(type, data) {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length, false);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    return out; // CRC left zero: parseChunks does not verify it
}

function pngWithZtxt(compressed) {
    const data = concat(
        new TextEncoder().encode('VectFox'),
        new Uint8Array([0, 0]), // null separator + compression method 0 (deflate)
        compressed,
    );
    return concat(PNG_SIGNATURE, chunk('zTXt', data), chunk('IEND', new Uint8Array(0)));
}

function stubCountingDecompressionStream() {
    const state = { produced: 0, streams: 0, cancelled: false };
    const HARD_STOP = 200 * 1024 * 1024;
    vi.stubGlobal('DecompressionStream', class {
        constructor() {
            state.streams += 1;
            let streamProduced = 0;
            this.writable = { getWriter: () => ({ write: async () => {}, close: async () => {} }) };
            this.readable = {
                getReader: () => ({
                    read: async () => {
                        streamProduced += CHUNK;
                        state.produced += CHUNK;
                        if (streamProduced > HARD_STOP) throw new Error('fake stream hard stop');
                        // Only the length is real; the bytes are never materialised.
                        return { done: false, value: { length: CHUNK } };
                    },
                    cancel: async () => { state.cancelled = true; },
                }),
            };
        }
    });
    return state;
}

beforeEach(() => {
    host.logWarn.mockClear();
    host.logError.mockClear();
    vi.unstubAllGlobals();
});

describe('PNG zTXt decompression bound', () => {
    it('still extracts a small payload through the real DecompressionStream', async () => {
        const payload = { type: 'collection', collection: { name: 'harbor' } };
        const png = pngWithZtxt(deflateRawSync(JSON.stringify(payload)));
        await expect(extractDataFromPNG(png)).resolves.toEqual(payload);
    });

    it('stops at the 128 MiB ceiling instead of consuming the whole expansion, with a clean error', async () => {
        const state = stubCountingDecompressionStream();
        const png = pngWithZtxt(deflateRawSync('{}'));

        const result = await extractDataFromPNG(png);

        expect(result).toBeNull();
        // Stopped at the ceiling (plus the chunk that crossed it), not at the fake's 200 MiB hard stop.
        expect(state.produced).toBeLessThanOrEqual(CEILING + CHUNK);
        expect(state.cancelled).toBe(true);
        // A ceiling error is final: no second, zlib-wrapped, unbounded attempt.
        expect(state.streams).toBe(1);
        expect(host.logWarn.mock.calls.flat().map(String).join(' ')).toMatch(/128/);
    });

    it('rejects a chunk whose declared length runs past the end of the file', async () => {
        const lying = new Uint8Array(12);
        const view = new DataView(lying.buffer);
        view.setUint32(0, 1_000_100, false); // declares ~1 MB of data...
        lying.set(new TextEncoder().encode('zTXt'), 4);
        const png = concat(PNG_SIGNATURE, lying); // ...but the file ends right after the header

        await expect(extractDataFromPNG(png)).rejects.toThrow(/truncated|invalid png chunk/i);
    });

    it('rejects a file that ends inside a chunk header', async () => {
        const png = concat(PNG_SIGNATURE, new Uint8Array([0, 0, 0]));

        await expect(extractDataFromPNG(png)).rejects.toThrow(/truncated|invalid png chunk/i);
    });
});
