/**
 * escapeHtmlAttribute (src/shared/html-escape.js) shares escapeHtml's input contract: anything goes through
 * String(value ?? '') first, so a numeric uid lands in an attribute as its digits instead of vanishing to ''.
 */

import { describe, expect, it } from 'vitest';
import { escapeHtml, escapeHtmlAttribute } from '../src/shared/html-escape.js';

describe('escapeHtmlAttribute', () => {
    it('stringifies non-string values instead of returning empty', () => {
        expect(escapeHtmlAttribute(42)).toBe('42');
        expect(escapeHtmlAttribute(0)).toBe('0');
        expect(escapeHtmlAttribute(true)).toBe('true');
    });

    it('maps null and undefined to the empty string, like escapeHtml', () => {
        expect(escapeHtmlAttribute(null)).toBe('');
        expect(escapeHtmlAttribute(undefined)).toBe('');
        expect(escapeHtml(null)).toBe('');
    });

    it('still escapes the attribute specials in the stringified value', () => {
        expect(escapeHtmlAttribute('a"&<b>\'')).toBe('a&quot;&amp;&lt;b&gt;&#39;');
        expect(escapeHtmlAttribute('plain')).toBe('plain');
    });
});
