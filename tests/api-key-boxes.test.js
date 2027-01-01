/**
 * @vitest-environment jsdom
 *
 * VectFox's key boxes (src/features/settings-panel/api-key-boxes.js): a pasted key is saved in each slot its provider
 * uses, and a trash button deletes the key the provider uses now. SillyTavern's writeSecret answers null rather than
 * throwing when it did not save a key, and its deleteSecret answers nothing at all; TauriTavern rejects when the
 * request or the following key-list refresh fails, so that is handled as a failed save or delete. A box never reads
 * as saved or deleted when it is not. Every key box and trash button under src/features goes through that file.
 *
 * Also the start-up migration's rejected writes (src/shared/api-keys.js): the TauriTavern contract (§3.5) persists a
 * write before its refresh, so a rejection is checked against the key list and otherwise kept as saved.
 */
/* global document -- this file runs under the jsdom environment */

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import $ from 'jquery';

const host = vi.hoisted(() => ({
    writeSecret: vi.fn(),
    readSecretState: vi.fn(),
    deleteSecret: vi.fn(),
    confirmPopup: vi.fn(),
    logWarn: vi.fn(),
    canKeepBuiltinKeys: vi.fn(),
    hasBuiltinKey: vi.fn(),
    rememberBuiltinKey: vi.fn(),
    forgetBuiltinKey: vi.fn(),
    settings: {},
    extensionNames: [],
    // SillyTavern's secret_state as the page holds it, and the list its server holds, which readSecretState copies.
    secretState: {},
    serverState: {},
}));

vi.mock('../src/sillytavern/secrets.js', () => ({
    writeSecret: host.writeSecret,
    readSecretState: host.readSecretState,
    deleteSecret: host.deleteSecret,
    secret_state: host.secretState,
    SECRET_KEYS: { OPENROUTER: 'api_key_openrouter', CUSTOM: 'api_key_custom', VLLM: 'api_key_vllm' },
}));
vi.mock('../src/sillytavern/popup.js', () => ({ confirmPopup: host.confirmPopup }));
vi.mock('../src/sillytavern/log.js', () => ({ log: { warn: host.logWarn, verbose: () => {}, lifecycle: () => {}, error: () => {} } }));
vi.mock('../src/sillytavern/settings.js', () => ({
    get extension_settings() { return host.settings; },
    saveSettings: vi.fn(async () => {}),
}));
vi.mock('../src/sillytavern/installed-extensions.js', () => ({
    get extensionNames() { return host.extensionNames; },
}));
vi.mock('../src/shared/similharity-plugin.js', () => ({ checkPluginAvailable: vi.fn(async () => false) }));
vi.mock('../src/features/vector-backend/index.js', () => ({
    clearCollectionMetadataCache: vi.fn(),
    canKeepBuiltinKeys: host.canKeepBuiltinKeys,
    hasBuiltinKey: host.hasBuiltinKey,
    rememberBuiltinKey: host.rememberBuiltinKey,
    forgetBuiltinKey: host.forgetBuiltinKey,
}));

const toastr = { error: vi.fn(), warning: vi.fn(), success: vi.fn(), info: vi.fn() };
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const MADE_UP_KEY = 'made-up-key-for-a-test';

/** SillyTavern 1.19.0's list for a slot: each key's ID, masked value and label, the first one in use. */
const listed = (...ids) => ids.map((id, index) => ({ id, value: '*******abc', label: `key ${index + 1}`, active: index === 0 }));

function replaceWith(target, state) {
    for (const key of Object.keys(target)) delete target[key];
    Object.assign(target, JSON.parse(JSON.stringify(state)));
}

/** The page and SillyTavern's server both hold these keys. */
const holdKeys = (state) => {
    replaceWith(host.secretState, state);
    replaceWith(host.serverState, state);
};

/** A delete as SillyTavern 1.19.0's server makes it: by ID, the first key left becomes the one in use. */
async function deleteOnServer(slot, id) {
    const list = host.serverState[slot];
    if (!Array.isArray(list)) {
        host.serverState[slot] = null;
        return;
    }
    const index = list.findIndex(secret => (id ? secret.id === id : secret.active));
    if (index !== -1) list.splice(index, 1);
    if (list.length && !list.some(secret => secret.active)) list[0].active = true;
    if (!list.length) host.serverState[slot] = null;
}

describe('key boxes', () => {
    let boxes;
    let changed;

    beforeEach(async () => {
        vi.resetModules();
        vi.stubGlobal('$', $);
        vi.stubGlobal('toastr', toastr);
        for (const mock of [host.writeSecret, host.readSecretState, host.deleteSecret, host.confirmPopup, host.logWarn, host.canKeepBuiltinKeys, host.hasBuiltinKey, host.rememberBuiltinKey, host.forgetBuiltinKey, ...Object.values(toastr)]) mock.mockReset();
        host.settings = {};
        host.extensionNames = [];
        host.canKeepBuiltinKeys.mockReturnValue(false);
        host.hasBuiltinKey.mockResolvedValue(false);
        host.readSecretState.mockImplementation(async () => replaceWith(host.secretState, host.serverState));
        holdKeys({});
        $(document).off();
        document.body.innerHTML = '<input type="password" id="key_box" placeholder="Paste a key to save it">';
        boxes = await import('../src/features/settings-panel/api-key-boxes.js');
        // As the settings panel's display updaters do on a provider's event.
        changed = vi.fn(() => $('#key_box').attr('placeholder', 'Key saved'));
        $(document).on(`${boxes.VLLM_KEY_BOX.changedEvent} ${boxes.OPENROUTER_KEY_BOX.changedEvent}`, changed);
    });

    describe('saving a pasted key', () => {
        it('saves the key in every slot of its box, and says nothing more once SillyTavern saved it', async () => {
            host.writeSecret.mockResolvedValue('saved-id');
            expect(await boxes.saveKeyInSillyTavern(MADE_UP_KEY, boxes.VLLM_KEY_BOX)).toBe('saved');
            expect(host.writeSecret.mock.calls).toEqual([['api_key_custom', MADE_UP_KEY], ['api_key_vllm', MADE_UP_KEY]]);
            expect(host.rememberBuiltinKey.mock.calls).toEqual([['api_key_custom', MADE_UP_KEY], ['api_key_vllm', MADE_UP_KEY]]);
            expect(host.readSecretState).toHaveBeenCalledTimes(1);
            expect(toastr.error).not.toHaveBeenCalled();
            expect(toastr.warning).not.toHaveBeenCalled();
        });

        it('says the key was not saved when SillyTavern answers null, without the key', async () => {
            host.writeSecret.mockResolvedValue(null);
            expect(await boxes.saveKeyInSillyTavern(MADE_UP_KEY, boxes.OPENROUTER_KEY_BOX)).toBe('notSaved');
            expect(host.rememberBuiltinKey).not.toHaveBeenCalled();
            expect(toastr.error).toHaveBeenCalledWith('SillyTavern did not save your OpenRouter key. Paste it again to try once more.', 'Key not saved');
            expect(JSON.stringify([toastr.error.mock.calls, host.logWarn.mock.calls])).not.toContain(MADE_UP_KEY);
        });

        it('says which uses got the key when SillyTavern saved it in only some slots', async () => {
            host.writeSecret.mockResolvedValueOnce('saved-id').mockResolvedValueOnce(null);
            expect(await boxes.saveKeyInSillyTavern(MADE_UP_KEY, boxes.VLLM_KEY_BOX)).toBe('partlySaved');
            expect(toastr.warning).toHaveBeenCalledWith('SillyTavern saved your vLLM key for EventBase and Agent Mode, but not for embedding. Paste it again to save it for both.', 'Key partly saved');
            expect(toastr.error).not.toHaveBeenCalled();
        });

        it('takes a SillyTavern that answers nothing at all as saved, as before', async () => {
            host.writeSecret.mockResolvedValue(undefined);
            expect(await boxes.saveKeyInSillyTavern(MADE_UP_KEY, boxes.OPENROUTER_KEY_BOX)).toBe('saved');
            expect(toastr.error).not.toHaveBeenCalled();
        });

        it('leaves SillyTavern\'s key list alone for Qdrant\'s slot, which never appears in it', async () => {
            host.writeSecret.mockResolvedValue('saved-id');
            expect(await boxes.saveKeyInSillyTavern(MADE_UP_KEY, boxes.QDRANT_KEY_BOX)).toBe('saved');
            expect(host.writeSecret).toHaveBeenCalledWith('api_key_qdrant', MADE_UP_KEY);
            expect(host.readSecretState).not.toHaveBeenCalled();
        });

        it('treats a rejected write as not saved, still runs the other slots and the refresh, and logs no key', async () => {
            host.writeSecret.mockResolvedValueOnce('saved-id').mockRejectedValueOnce(new Error('write failed'));
            expect(await boxes.saveKeyInSillyTavern(MADE_UP_KEY, boxes.VLLM_KEY_BOX)).toBe('partlySaved');
            expect(host.rememberBuiltinKey.mock.calls).toEqual([['api_key_custom', MADE_UP_KEY]]);
            expect(host.readSecretState).toHaveBeenCalledTimes(1);
            expect(toastr.warning).toHaveBeenCalledWith('SillyTavern saved your vLLM key for EventBase and Agent Mode, but not for embedding. Paste it again to save it for both.', 'Key partly saved');
            expect(JSON.stringify([toastr.error.mock.calls, toastr.warning.mock.calls, host.logWarn.mock.calls])).not.toContain(MADE_UP_KEY);
        });

        it('says not saved when every write rejects, and still refreshes the key list', async () => {
            host.writeSecret.mockRejectedValue(new Error('host unavailable'));
            expect(await boxes.saveKeyInSillyTavern(MADE_UP_KEY, boxes.OPENROUTER_KEY_BOX)).toBe('notSaved');
            expect(host.rememberBuiltinKey).not.toHaveBeenCalled();
            expect(host.readSecretState).toHaveBeenCalledTimes(1);
            expect(toastr.error).toHaveBeenCalledWith('SillyTavern did not save your OpenRouter key. Paste it again to try once more.', 'Key not saved');
        });

        it('keeps a saved key saved when the key-list refresh rejects', async () => {
            host.writeSecret.mockResolvedValue('saved-id');
            host.readSecretState.mockRejectedValueOnce(new Error('refresh failed'));
            expect(await boxes.saveKeyInSillyTavern(MADE_UP_KEY, boxes.OPENROUTER_KEY_BOX)).toBe('saved');
            expect(host.rememberBuiltinKey).toHaveBeenCalledWith('api_key_openrouter', MADE_UP_KEY);
            expect(toastr.error).not.toHaveBeenCalled();
        });

        // Bug SEC-01: TauriTavern's writeSecret rejects when the refresh after a successful write fails (contract §3.5).
        // The key is saved: the box reports success instead of asking for the key again, which would write it twice.
        it('keeps a key saved when its host write persisted but the refresh rejected, the later key list showing it', async () => {
            host.writeSecret.mockImplementationOnce(async (slot) => {
                replaceWith(host.serverState, { [slot]: listed('saved-id') });
                throw new Error('Could not refresh API key state: offline');
            });
            expect(await boxes.saveKeyInSillyTavern(MADE_UP_KEY, boxes.OPENROUTER_KEY_BOX)).toBe('saved');
            expect(host.rememberBuiltinKey).toHaveBeenCalledWith('api_key_openrouter', MADE_UP_KEY);
            expect(toastr.error).not.toHaveBeenCalled();
            expect(toastr.warning).not.toHaveBeenCalled();
        });

        it('keeps a key saved when its host write rejected and the key list cannot be read either', async () => {
            host.writeSecret.mockImplementationOnce(async (slot) => {
                replaceWith(host.serverState, { [slot]: listed('saved-id') });
                throw new Error('Could not refresh API key state: offline');
            });
            host.readSecretState.mockRejectedValueOnce(new Error('Could not refresh API key state: offline'));
            expect(await boxes.saveKeyInSillyTavern(MADE_UP_KEY, boxes.OPENROUTER_KEY_BOX)).toBe('saved');
            expect(host.rememberBuiltinKey).toHaveBeenCalledWith('api_key_openrouter', MADE_UP_KEY);
            expect(toastr.error).not.toHaveBeenCalled();
        });

        it('counts a written key saved even when VectTauri\'s own copy could not be remembered', async () => {
            host.writeSecret.mockResolvedValue('saved-id');
            host.rememberBuiltinKey.mockRejectedValueOnce(new Error('store failed'));
            expect(await boxes.saveKeyInSillyTavern(MADE_UP_KEY, boxes.OPENROUTER_KEY_BOX)).toBe('saved');
            expect(toastr.error).not.toHaveBeenCalled();
            expect(host.logWarn).toHaveBeenCalled();
        });
    });

    describe('a wired box', () => {
        const paste = async (value) => {
            $('#key_box').val(value).trigger('change');
            await settle();
        };

        beforeEach(() => boxes.wireKeyBox('#key_box', boxes.VLLM_KEY_BOX));

        it('saves the trimmed key, empties itself and re-renders the provider\'s boxes', async () => {
            host.writeSecret.mockResolvedValue('saved-id');
            await paste(`  ${MADE_UP_KEY}  `);
            expect(host.writeSecret).toHaveBeenCalledWith('api_key_custom', MADE_UP_KEY);
            expect($('#key_box').val()).toBe('');
            expect(changed).toHaveBeenCalledTimes(1);
            expect($('#key_box').attr('placeholder')).toBe('Key saved');
        });

        it('reads "Not saved" when SillyTavern saved nothing, and re-renders nothing', async () => {
            host.writeSecret.mockResolvedValue(null);
            await paste(MADE_UP_KEY);
            expect($('#key_box').val()).toBe('');
            expect(changed).not.toHaveBeenCalled();
            expect($('#key_box').attr('placeholder')).toBe('Not saved. Paste the key again');
        });

        it('reads "Partly saved" after the re-render, when one slot saved it', async () => {
            host.writeSecret.mockResolvedValueOnce(null).mockResolvedValueOnce('saved-id');
            await paste(MADE_UP_KEY);
            expect(changed).toHaveBeenCalledTimes(1);
            expect($('#key_box').attr('placeholder')).toBe('Partly saved. Paste the key again');
        });

        it('does nothing for a box left empty', async () => {
            await paste('   ');
            expect(host.writeSecret).not.toHaveBeenCalled();
            expect(changed).not.toHaveBeenCalled();
        });

        it('reads "Not saved" when SillyTavern\'s write rejects, and re-renders nothing', async () => {
            host.writeSecret.mockRejectedValue(new Error('rejected'));
            await paste(MADE_UP_KEY);
            expect($('#key_box').val()).toBe('');
            expect(changed).not.toHaveBeenCalled();
            expect($('#key_box').attr('placeholder')).toBe('Not saved. Paste the key again');
        });
    });

    describe('a trash button', () => {
        beforeEach(() => host.confirmPopup.mockResolvedValue(true));

        it('asks nothing and deletes nothing when no key is saved', async () => {
            expect(await boxes.clearKeyBox(boxes.OPENROUTER_KEY_BOX)).toBe('nothingSaved');
            expect(host.confirmPopup).not.toHaveBeenCalled();
            expect(host.deleteSecret).not.toHaveBeenCalled();
        });

        it('deletes nothing when the confirm is cancelled', async () => {
            holdKeys({ api_key_openrouter: listed('openrouter-1') });
            host.confirmPopup.mockResolvedValue(false);
            expect(await boxes.clearKeyBox(boxes.OPENROUTER_KEY_BOX)).toBe('kept');
            expect(host.deleteSecret).not.toHaveBeenCalled();
        });

        it('deletes the key in use in each slot by its ID, and says nothing more once SillyTavern deleted it', async () => {
            holdKeys({ api_key_custom: listed('custom-1'), api_key_vllm: listed('vllm-1') });
            host.deleteSecret.mockImplementation(deleteOnServer);
            expect(await boxes.clearKeyBox(boxes.VLLM_KEY_BOX)).toBe('deleted');
            expect(host.deleteSecret.mock.calls).toEqual([['api_key_custom', 'custom-1'], ['api_key_vllm', 'vllm-1']]);
            expect(changed).toHaveBeenCalledTimes(1);
            expect(toastr.error).not.toHaveBeenCalled();
            expect(toastr.warning).not.toHaveBeenCalled();
        });

        it('counts the key as deleted when another key of the slot becomes the one in use', async () => {
            holdKeys({ api_key_openrouter: listed('openrouter-1', 'openrouter-2') });
            host.deleteSecret.mockImplementation(deleteOnServer);
            expect(await boxes.clearKeyBox(boxes.OPENROUTER_KEY_BOX)).toBe('deleted');
            expect(host.secretState.api_key_openrouter.map(secret => secret.id)).toEqual(['openrouter-2']);
        });

        it('says the key was not deleted when SillyTavern still lists it', async () => {
            holdKeys({ api_key_openrouter: listed('openrouter-1') });
            host.deleteSecret.mockResolvedValue(undefined);
            expect(await boxes.clearKeyBox(boxes.OPENROUTER_KEY_BOX)).toBe('notDeleted');
            expect(toastr.error).toHaveBeenCalledWith('SillyTavern did not delete your OpenRouter key. It is still saved. Try again.', 'Key not deleted');
            expect(changed).toHaveBeenCalledTimes(1);
        });

        it('says which uses lost the key when SillyTavern deleted it in only some slots', async () => {
            holdKeys({ api_key_custom: listed('custom-1'), api_key_vllm: listed('vllm-1') });
            host.deleteSecret.mockImplementation(async (slot, id) => { if (slot === 'api_key_vllm') await deleteOnServer(slot, id); });
            expect(await boxes.clearKeyBox(boxes.VLLM_KEY_BOX)).toBe('partlyDeleted');
            expect(toastr.warning).toHaveBeenCalledWith('SillyTavern deleted your vLLM key for embedding, but not for EventBase and Agent Mode. Try again to delete it for both.', 'Key partly deleted');
        });

        it('deletes only the slots that hold a key', async () => {
            holdKeys({ api_key_custom: null, api_key_vllm: listed('vllm-1') });
            host.deleteSecret.mockImplementation(deleteOnServer);
            expect(await boxes.clearKeyBox(boxes.VLLM_KEY_BOX)).toBe('deleted');
            expect(host.deleteSecret.mock.calls).toEqual([['api_key_vllm', 'vllm-1']]);
        });

        it('reads a SillyTavern list with no IDs by whether the slot still holds a key', async () => {
            holdKeys({ api_key_openrouter: true });
            host.deleteSecret.mockImplementation(deleteOnServer);
            expect(await boxes.clearKeyBox(boxes.OPENROUTER_KEY_BOX)).toBe('deleted');
            expect(host.deleteSecret).toHaveBeenCalledWith('api_key_openrouter', undefined);

            holdKeys({ api_key_openrouter: true });
            host.deleteSecret.mockReset().mockResolvedValue(undefined);
            expect(await boxes.clearKeyBox(boxes.OPENROUTER_KEY_BOX)).toBe('notDeleted');
        });

        it('reports the key as still saved when the clearing write rejects on a built-in key slot', async () => {
            holdKeys({ api_key_qdrant: listed('qdrant-1') });
            host.deleteSecret.mockImplementation(deleteOnServer);
            host.writeSecret.mockRejectedValue(new Error('clear failed'));
            expect(await boxes.clearKeyBox(boxes.QDRANT_KEY_BOX)).toBe('notDeleted');
            expect(toastr.error).toHaveBeenCalledWith('SillyTavern did not delete your Qdrant key. It is still saved. Try again.', 'Key not deleted');
            expect(JSON.stringify(host.logWarn.mock.calls)).not.toContain(MADE_UP_KEY);
        });

        it('reports not deleted when SillyTavern\'s deleteSecret rejects', async () => {
            holdKeys({ api_key_openrouter: listed('openrouter-1') });
            host.deleteSecret.mockRejectedValue(new Error('delete failed'));
            expect(await boxes.clearKeyBox(boxes.OPENROUTER_KEY_BOX)).toBe('notDeleted');
            expect(toastr.error).toHaveBeenCalledWith('SillyTavern did not delete your OpenRouter key. It is still saved. Try again.', 'Key not deleted');
        });

        // Bug SEC-01: deleteSecret rejects when the refresh after a successful delete fails; the delete landed, and
        // VectTauri's own copy of the key must be forgotten even though the key list still shows the deleted key.
        it('deletes the key and forgets VectTauri\'s copy when the host deleted it but its key-list refresh rejected', async () => {
            holdKeys({ api_key_openrouter: listed('openrouter-1') });
            host.deleteSecret.mockImplementation(async (slot, id) => {
                await deleteOnServer(slot, id);
                throw new Error('Could not refresh API key state: offline');
            });
            host.readSecretState.mockRejectedValueOnce(new Error('Could not refresh API key state: offline'));
            expect(await boxes.clearKeyBox(boxes.OPENROUTER_KEY_BOX)).toBe('deleted');
            expect(host.forgetBuiltinKey).toHaveBeenCalledWith('api_key_openrouter');
            expect(toastr.error).not.toHaveBeenCalled();
            expect(toastr.warning).not.toHaveBeenCalled();
        });

        it('deletes the key and forgets VectTauri\'s copy when a later key-list read shows it gone after a rejected delete', async () => {
            holdKeys({ api_key_openrouter: listed('openrouter-1') });
            host.deleteSecret.mockImplementation(async (slot, id) => {
                await deleteOnServer(slot, id);
                throw new Error('Could not refresh API key state: offline');
            });
            expect(await boxes.clearKeyBox(boxes.OPENROUTER_KEY_BOX)).toBe('deleted');
            expect(host.forgetBuiltinKey).toHaveBeenCalledWith('api_key_openrouter');
            expect(toastr.error).not.toHaveBeenCalled();
        });
    });

    describe('the legacy key migration', () => {
        const migrate = async (settings) => {
            host.settings = { vecttauri: settings };
            const { migrateLegacyApiKeys } = await import('../src/shared/api-keys.js');
            await migrateLegacyApiKeys();
        };

        it('keeps a migrated key saved, with no not-saved toast, when its host write persisted but the refresh rejected', async () => {
            host.writeSecret.mockImplementationOnce(async (slot) => {
                replaceWith(host.serverState, { [slot]: listed('saved-id') });
                throw new Error('Could not refresh API key state: offline');
            });
            await migrate({ openrouter_api_key: MADE_UP_KEY });
            expect(host.settings.vecttauri).toEqual({});
            expect(host.secretState.api_key_openrouter).toBeTruthy();
            expect(toastr.error).not.toHaveBeenCalled();
            expect(JSON.stringify(host.logWarn.mock.calls)).not.toContain(MADE_UP_KEY);
        });

        it('does not ask for a migrated key again when its host write rejected and the key list cannot be read', async () => {
            host.writeSecret.mockRejectedValueOnce(new Error('Could not refresh API key state: offline'));
            host.readSecretState.mockRejectedValue(new Error('Could not refresh API key state: offline'));
            await migrate({ openrouter_api_key: MADE_UP_KEY });
            expect(host.settings.vecttauri).toEqual({});
            expect(toastr.error).not.toHaveBeenCalled();
        });

        it('still asks for a migrated key again when the refreshed key list shows it was not saved', async () => {
            host.writeSecret.mockRejectedValueOnce(new Error('Could not save API key: server error'));
            await migrate({ openrouter_api_key: MADE_UP_KEY });
            expect(host.settings.vecttauri).toEqual({});
            expect(toastr.error).toHaveBeenCalledWith(
                'SillyTavern did not save your OpenRouter key when VectFox moved it out of settings.json. Paste it again in VectFox\'s settings.',
                'Key not saved',
                { timeOut: 0, extendedTimeOut: 0 },
            );
        });
    });

    it('every key box and trash button under src/features goes through api-key-boxes.js', () => {
        // vitest runs from the repository root; under jsdom import.meta.url is not a file URL.
        const repoRoot = process.cwd();
        const jsFilesUnder = folder => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
            const path = join(folder, entry.name);
            if (entry.isDirectory()) return jsFilesUnder(path);
            return entry.name.endsWith('.js') ? [path] : [];
        });
        const calls = jsFilesUnder(join(repoRoot, 'src/features')).flatMap(path => readFileSync(path, 'utf8').split(/\r?\n/)
            .filter(line => /\b(?:writeSecret|deleteSecret)\(/.test(line) && !/^\s*(\/\/|\/?\*)/.test(line))
            .map(line => `${relative(repoRoot, path).replaceAll('\\', '/')}: ${line.trim()}`));
        expect(calls).toEqual([
            'src/features/settings-panel/api-key-boxes.js: const savedId = await writeSecret(slot, value);',
            'src/features/settings-panel/api-key-boxes.js: if (key) await deleteSecret(slot, key.id ?? undefined);',
            'src/features/settings-panel/api-key-boxes.js: const clearedId = await writeSecret(slot, \'\');',
        ]);
    });
});
