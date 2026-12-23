/**
 * Diagnostics check for SillyTavern's own Vector Storage chat search
 * (configuration-checks.js, checkVectorStorageChatSearch): it warns while Vector Storage is on for chats and passes
 * otherwise, and never turns anything off.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/features/collections/index.js', () => ({ isCollectionEnabled: () => true, getCollectionRegistry: () => [] }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: vi.fn() } }));

const { checkVectorStorageChatSearch } = await import('../src/features/diagnostics/configuration-checks.js');

let extensionSettings;

beforeEach(() => {
    extensionSettings = { disabledExtensions: [], vectors: { enabled_world_info: false, enabled_chats: false } };
    globalThis.SillyTavern = { getContext: () => ({ extensionSettings }) };
});

describe('Vector Storage chat search check', () => {
    it('warns while Vector Storage searches chats and names the way out', () => {
        extensionSettings.vectors.enabled_chats = true;
        const result = checkVectorStorageChatSearch();
        expect(result).toMatchObject({ name: 'Vector Storage chat search', status: 'warning', category: 'configuration' });
        expect(result.message).toContain('Enabled for Chat');
    });

    it('passes when the chat search is off, Vector Storage is disabled, or no host is loaded', () => {
        expect(checkVectorStorageChatSearch()).toMatchObject({ status: 'pass' });
        extensionSettings.vectors.enabled_chats = true;
        extensionSettings.disabledExtensions = ['vectors'];
        expect(checkVectorStorageChatSearch()).toMatchObject({ status: 'pass' });
        delete globalThis.SillyTavern;
        expect(checkVectorStorageChatSearch()).toMatchObject({ status: 'pass' });
    });
});
