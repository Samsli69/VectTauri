/**
 * The PNG zTXt decompression bound (src/features/collections/png-export.js): a tiny zTXt chunk must not expand
 * without limit in memory. The 128 MiB ceiling is absolute (not a ratio of the compressed size), and a chunk
 * whose declared length runs past the end of the file is a clean parse error, not a silent truncation.
 *
 * The ceiling is a per-FILE budget, not only a per-attempt one: every text chunk's output (decompressed zTXt
 * bytes, raw tEXt bytes, and iTXt bytes even though iTXt is never parsed) draws on the same 128 MiB, so ten
 * chunks that each pass alone still stop together, and one oversized uncompressed tEXt chunk fails cleanly
 * instead of being decoded at full size.
 *
 * The ceiling cases never allocate the payloads they describe: the fake DecompressionStream hands out chunk
 * objects that only carry a (large) length, counts the theoretical bytes, and hard-stops after 200 MiB per
 * stream. Against the unbounded code it therefore fails by count alone — two streams consumed, ~416 MiB
 * theoretical — without a real zip bomb ever being materialised. The tEXt/iTXt cases use a PNG whose buffer
 * is lazily zero-backed (pages never touched past the header) and whose chunk-data slices are theoretical
 * objects carrying only a length.
 */

import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const { embedDataInPNG, extractDataFromPNG } = await import('../src/features/collections/png-export.js');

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

function pngWithZtxtChunks(count, compressed) {
    const data = concat(
        new TextEncoder().encode('VectFox'),
        new Uint8Array([0, 0]), // null separator + compression method 0 (deflate)
        compressed,
    );
    const parts = [PNG_SIGNATURE];
    for (let i = 0; i < count; i++) parts.push(chunk('zTXt', data));
    parts.push(chunk('IEND', new Uint8Array(0)));
    return concat(...parts);
}

/**
 * Chunk data that only carries its (theoretical) length: the 'VectFox' keyword and its null separator are
 * real so the keyword scan runs, every other byte is a length the budget must reject before any decode.
 */
function theoreticalTextData(length) {
    const keyword = new TextEncoder().encode('VectFox');
    const data = { length };
    keyword.forEach((byte, index) => { data[index] = byte; });
    data[keyword.length] = 0; // null separator
    data.slice = (start, end) => {
        const stop = end ?? length;
        if (stop <= keyword.length + 1) {
            const out = new Uint8Array(stop - start);
            for (let i = start; i < stop; i++) out[i - start] = i < keyword.length ? keyword[i] : 0;
            return out;
        }
        return { length: stop - start };
    };
    return data;
}

/**
 * A PNG holding one text chunk of `dataLength` theoretical bytes. The backing store is a lazily zero-backed
 * typed array whose pages past the header are never touched: parseChunks sees a genuinely declared length
 * that fits the file, but slice() hands back length-only objects instead of copying the chunk.
 */
class TheoreticalPngData extends Uint8Array {
    slice(start, end) {
        if (end - start === 4) return super.slice(start, end); // the chunk type, read by parseChunks
        return theoreticalTextData(end - start);
    }
}

function pngWithTheoreticalTextChunk(type, dataLength) {
    const png = new TheoreticalPngData(8 + 12 + dataLength);
    png.set(PNG_SIGNATURE, 0);
    new DataView(png.buffer, png.byteOffset).setUint32(8, dataLength, false);
    png.set(new TextEncoder().encode(type), 12);
    return png;
}

function stubCountingDecompressionStream({ readsPerStream = Infinity, sharedChunk = null } = {}) {
    const state = { produced: 0, streams: 0, cancelled: false };
    const HARD_STOP = 200 * 1024 * 1024;
    vi.stubGlobal('DecompressionStream', class {
        constructor() {
            state.streams += 1;
            let streamProduced = 0;
            let reads = 0;
            this.writable = { getWriter: () => ({ write: async () => {}, close: async () => {} }) };
            this.readable = {
                getReader: () => ({
                    read: async () => {
                        if (reads >= readsPerStream) return { done: true, value: undefined };
                        reads += 1;
                        streamProduced += CHUNK;
                        state.produced += CHUNK;
                        if (streamProduced > HARD_STOP) throw new Error('fake stream hard stop');
                        // Only the length is real; the bytes are never materialised. A shared real chunk
                        // (one 16 MiB buffer reused for every read) lets the copy into the result stay a
                        // plain memcpy when a finite stream is meant to finish under the ceiling.
                        return { done: false, value: sharedChunk ?? { length: CHUNK } };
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

afterEach(() => {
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

    it('bounds the total decompressed output across every zTXt chunk in the file, not only per attempt', async () => {
        // Each stream expands to CHUNK (16 MiB) and then ends: every chunk alone is far under the ceiling,
        // but ten of them total 160 MiB. The shared real chunk keeps each finished stream a memcpy of one
        // reused buffer, so the count — not an allocation — is what fails against the per-attempt code.
        const state = stubCountingDecompressionStream({ readsPerStream: 1, sharedChunk: new Uint8Array(CHUNK) });
        const png = pngWithZtxtChunks(10, deflateRawSync('{}'));

        const result = await extractDataFromPNG(png);

        expect(result).toBeNull();
        // Stopped at the per-file ceiling (plus the chunk that crossed it), not after all ten chunks.
        expect(state.produced).toBeLessThanOrEqual(CEILING + CHUNK);
        expect(state.cancelled).toBe(true);
        // The crossing chunk is the 9th: extraction stops there — no 10th attempt, no zlib-wrapped retry.
        expect(state.streams).toBe(9);
        expect(host.logWarn.mock.calls.flat().map(String).join(' ')).toMatch(/128/);
    });

    it('bounds an uncompressed tEXt chunk larger than the whole per-file budget', async () => {
        const png = pngWithTheoreticalTextChunk('tEXt', CEILING + 1024);

        const result = await extractDataFromPNG(png);

        expect(result).toBeNull();
        expect(host.logWarn.mock.calls.flat().map(String).join(' ')).toMatch(/128/);
    });

    it('counts iTXt chunks toward the per-file budget even though they are never parsed', async () => {
        const png = pngWithTheoreticalTextChunk('iTXt', CEILING + 1024);

        const result = await extractDataFromPNG(png);

        expect(result).toBeNull();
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

    it('refuses to write a PNG card it could not read back, naming the JSON export', async () => {
        const wide = '\u00e9'.repeat(1024 * 1024);
        const exportData = { chunks: Array.from({ length: 65 }, () => ({ text: wide })) };

        await expect(embedDataInPNG(exportData, PNG_SIGNATURE)).rejects.toThrow(/128 MiB.*JSON/);
    });
});

describe('PNG tEXt fallback when CompressionStream is unavailable', () => {
    function pngWithNoText() {
        return concat(PNG_SIGNATURE, chunk('IEND', new Uint8Array(0)));
    }

    it('writes and reads non-ASCII text back as UTF-8 instead of mojibake', async () => {
        vi.stubGlobal('CompressionStream', undefined);
        const payload = { type: 'collection', collection: { name: 'café — 東京 🐇' }, note: 'éàü' };

        const png = await embedDataInPNG(payload, pngWithNoText());

        expect(host.logWarn.mock.calls.flat().map(String).join(' ')).toMatch(/uncompressed tEXt/);
        await expect(extractDataFromPNG(png)).resolves.toEqual(payload);
    });

    it('writes a tEXt payload larger than the argument limit without a RangeError', async () => {
        vi.stubGlobal('CompressionStream', undefined);
        const payload = { type: 'collection', chunks: [{ text: 'a'.repeat(200 * 1024) }] };

        const png = await embedDataInPNG(payload, pngWithNoText());

        await expect(extractDataFromPNG(png)).resolves.toEqual(payload);
    });
});
