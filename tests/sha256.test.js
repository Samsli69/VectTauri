/**
 * Unit tests for src/shared/sha256.js — the SHA-256 the built-in Qdrant transport hashes LoreBase key IDs with where
 * the WebView has no crypto.subtle (plain http on a LAN address), so a key gets the same point ID there as anywhere.
 */

import { describe, it, expect } from 'vitest';
import { webcrypto } from 'node:crypto';
import { sha256 } from '../src/shared/sha256.js';

const encoder = new TextEncoder();
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');

describe('sha256', () => {
    it('gives the published digests of the standard test vectors', () => {
        expect(hex(sha256(encoder.encode('')))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
        expect(hex(sha256(encoder.encode('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
        expect(hex(sha256(encoder.encode('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))))
            .toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
        expect(hex(sha256(encoder.encode('a'.repeat(1_000_000)))))
            .toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
    });

    it('hashes text with characters outside ASCII by its UTF-8 bytes', () => {
        expect(hex(sha256(encoder.encode('é')))).toBe('4a99557e4033c3539de2eb65472017cad5f9557f7a0625a09f1c3f6e2ba69c4c');
        expect(hex(sha256(encoder.encode('日本語 ✓ 🐉')))).toBe('dc78329e6979001da362be34c02b6024294290ba0e3418882c1458a39f3cfc6e');
    });

    it('gives the same bytes as crypto.subtle on inputs of every padding length', async () => {
        const inputs = ['', 'abc', 'Alice\u0000Book\u00001', '魔法の本\u0000竜'];
        for (let length = 50; length <= 130; length++) inputs.push('x'.repeat(length));
        for (const input of inputs) {
            const bytes = encoder.encode(input);
            const expected = new Uint8Array(await webcrypto.subtle.digest('SHA-256', bytes));
            expect(hex(sha256(bytes)), JSON.stringify(input)).toBe(hex(expected));
        }
    });
});
