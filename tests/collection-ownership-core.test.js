/**
 * Which collections are this account's (src/features/collections/collection-ownership-core.js): one whose ID names one
 * of the account's persona handles, one with a creatorHandle, or one locked to a chat of the account, under the registry
 * key or the bare ID; never another account's collection of a chat the account imported, which shares its chat UUID.
 *
 * Real ID module (collection-ids.js), its SillyTavern host modules stubbed, as in collection-id-handle-remap.test.js.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../../extensions.js', () => ({
    getContext: vi.fn(() => ({ name1: 'Wren' })),
    extension_settings: { vecttauri: {} },
}));
vi.mock('../../../../../script.js', () => ({
    getCurrentChatId: vi.fn(() => null),
    chat_metadata: {},
    characters: [],
    saveSettingsDebounced: vi.fn(),
    getRequestHeaders: vi.fn(() => ({})),
}));
vi.mock('../src/sillytavern/log.js', () => ({ log: new Proxy({}, { get: () => () => {} }) }));
vi.mock('../src/features/vector-backend/index.js', () => ({
    MULTITENANCY_COLLECTION: 'vecttauri_main',
    getSavedHashes: vi.fn(),
    purgeVectorIndex: vi.fn(),
    noticeQdrantFailure: vi.fn(),
}));

import { accountHandlesOf, isCollectionOfAccount } from '../src/features/collections/collection-ownership-core.js';
import { extension_settings, getContext } from '../../../../extensions.js';
import { getCollectionListing, registerCollection } from '../src/features/collections/collection-loader.js';
import { getCollectionMeta, setCollectionMeta } from '../src/features/collections/collection-metadata.js';

const CHAT_UUID = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const OWN_KEY = `qdrant:vf_eventbase_qdrant_wren_harbor_${CHAT_UUID}`;
const TWO_WORD_PERSONA_KEY = `qdrant:vf_eventbase_qdrant_wren_keeper_harbor_${CHAT_UUID}`;
const OTHER_ACCOUNT_KEY = `qdrant:vf_eventbase_qdrant_orrin_harbor_${CHAT_UUID}`;

describe("an account's persona handles", () => {
    it('are the handles its persona names give, each once, empty names left out', () => {
        expect(accountHandlesOf(['Wren', 'Wren Keeper', 'wren', '', '  ', null])).toEqual(new Set(['wren', 'wren_keeper']));
    });
});

describe('whether a collection is this account\'s', () => {
    const handles = accountHandlesOf(['Wren', 'Wren Keeper']);

    it('is when its ID names one of the account\'s persona handles, one with underscores too', () => {
        expect(isCollectionOfAccount({}, OWN_KEY, accountHandlesOf(['Wren']))).toBe(true);
        expect(isCollectionOfAccount({}, TWO_WORD_PERSONA_KEY, accountHandlesOf(['Wren Keeper']))).toBe(true);
    });

    it('is not for another account\'s collection of a chat this account imported, with no stamp and no lock', () => {
        expect(isCollectionOfAccount({ collections: { [OTHER_ACCOUNT_KEY]: { scope: 'chat', autoSync: false } } }, OTHER_ACCOUNT_KEY, handles)).toBe(false);
    });

    it('is when its metadata carries a creatorHandle, as a persona since renamed made it', () => {
        expect(isCollectionOfAccount({ collections: { [OTHER_ACCOUNT_KEY]: { creatorHandle: 'orrin' } } }, OTHER_ACCOUNT_KEY, handles)).toBe(true);
    });

    it('is when a chat of the account is locked to it, under the registry key or the bare ID, in either lock field', () => {
        const bareId = OTHER_ACCOUNT_KEY.slice('qdrant:'.length);
        expect(isCollectionOfAccount({ collections: { [OTHER_ACCOUNT_KEY]: { lockedToChatIds: ['Harbor Night'] } } }, OTHER_ACCOUNT_KEY, handles)).toBe(true);
        expect(isCollectionOfAccount({ collections: { [bareId]: { lockedToChatId: 'Harbor Night' } } }, OTHER_ACCOUNT_KEY, handles)).toBe(true);
        expect(isCollectionOfAccount({ collections: { [OTHER_ACCOUNT_KEY]: { lockedToChatIds: [] } } }, OTHER_ACCOUNT_KEY, handles)).toBe(false);
    });

    it('reads a bare ID from older versions as its own key', () => {
        expect(isCollectionOfAccount({}, OWN_KEY.slice('qdrant:'.length), handles)).toBe(true);
        expect(isCollectionOfAccount({}, OTHER_ACCOUNT_KEY.slice('qdrant:'.length), handles)).toBe(false);
    });
});

describe('creatorHandle stamping and the isOwn fallback', () => {
    const CHAT_UUID = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
    // Another persona's collection whose character name is this persona's handle: the old substring check
    // (`_<handle>_`) stamped it with this persona's handle even though the ID names Orrin as its maker.
    const FOREIGN_KEY = `qdrant:vf_eventbase_qdrant_orrin_wren_harbor_${CHAT_UUID}`;
    // This persona's own collection: its handle opens the ID after prefix and backend.
    const OWN_KEY = `qdrant:vf_eventbase_qdrant_wren_orrin_harbor_${CHAT_UUID}`;

    beforeEach(() => {
        extension_settings.vecttauri = { collections: {}, vecttauri_collection_registry: [] };
        getContext.mockReturnValue({ name1: 'Wren' });
    });

    it('does not stamp the persona whose handle only appears inside another persona\'s collection ID', () => {
        registerCollection(FOREIGN_KEY);

        expect(getCollectionMeta(FOREIGN_KEY).creatorHandle).toBeUndefined();
        expect(getCollectionListing({}).find(entry => entry.registryKey === FOREIGN_KEY).isOwn).toBe(false);
    });

    it('stamps and owns the collection whose ID names the persona as its maker', () => {
        registerCollection(OWN_KEY);

        expect(getCollectionMeta(OWN_KEY).creatorHandle).toBe('wren');
        expect(getCollectionListing({}).find(entry => entry.registryKey === OWN_KEY).isOwn).toBe(true);
    });

    it('repairs a creatorHandle an older substring check stamped on another persona\'s collection', () => {
        extension_settings.vecttauri.vecttauri_collection_registry = [FOREIGN_KEY];
        setCollectionMeta(FOREIGN_KEY, { creatorHandle: 'wren' });

        registerCollection(FOREIGN_KEY);

        expect(getCollectionMeta(FOREIGN_KEY).creatorHandle).toBeUndefined();
        expect(getCollectionListing({}).find(entry => entry.registryKey === FOREIGN_KEY).isOwn).toBe(false);

        // Its real maker can then stamp it, as first legitimate stamper.
        getContext.mockReturnValue({ name1: 'Orrin' });
        registerCollection(FOREIGN_KEY);
        expect(getCollectionMeta(FOREIGN_KEY).creatorHandle).toBe('orrin');
        expect(getCollectionListing({}).find(entry => entry.registryKey === FOREIGN_KEY).isOwn).toBe(true);
    });

    it('gives a collection whose ID starts with a longer persona handle to that longer persona, not the shorter one', () => {
        const SAM_ASHINA_KEY = `qdrant:vf_eventbase_qdrant_sam_ashina_tamsin_${CHAT_UUID}`;
        const SAM_KEY = `qdrant:vf_eventbase_qdrant_sam_tamsin_${CHAT_UUID}`;
        const personas = { a: 'Sam', b: 'Sam Ashina' };
        const asPersona = name => getContext.mockReturnValue({ name1: name, powerUserSettings: { personas } });

        // Sam visits first: the ID could name Sam Ashina, so it stamps nothing and owns nothing.
        asPersona('Sam');
        registerCollection(SAM_ASHINA_KEY);
        expect(getCollectionMeta(SAM_ASHINA_KEY).creatorHandle).toBeUndefined();
        expect(getCollectionListing({}).find(entry => entry.registryKey === SAM_ASHINA_KEY).isOwn).toBe(false);

        // Sam's own collection (same prefix, then its character) stays Sam's.
        registerCollection(SAM_KEY);
        expect(getCollectionMeta(SAM_KEY).creatorHandle).toBe('sam');
        expect(getCollectionListing({}).find(entry => entry.registryKey === SAM_KEY).isOwn).toBe(true);

        // Sam Ashina's visit stamps her collection; Sam still does not own it.
        asPersona('Sam Ashina');
        registerCollection(SAM_ASHINA_KEY);
        expect(getCollectionMeta(SAM_ASHINA_KEY).creatorHandle).toBe('sam_ashina');
        expect(getCollectionListing({}).find(entry => entry.registryKey === SAM_ASHINA_KEY).isOwn).toBe(true);
        asPersona('Sam');
        const listing = getCollectionListing({});
        expect(listing.find(entry => entry.registryKey === SAM_ASHINA_KEY).isOwn).toBe(false);
        expect(listing.find(entry => entry.registryKey === SAM_KEY).isOwn).toBe(true);
    });

    it('repairs a creatorHandle a shorter persona handle was stamped with over a longer known one', () => {
        const SAM_ASHINA_KEY = `qdrant:vf_eventbase_qdrant_sam_ashina_tamsin_${CHAT_UUID}`;
        const personas = { a: 'Sam', b: 'Sam Ashina' };
        getContext.mockReturnValue({ name1: 'Sam', powerUserSettings: { personas } });
        extension_settings.vecttauri.vecttauri_collection_registry = [SAM_ASHINA_KEY];
        setCollectionMeta(SAM_ASHINA_KEY, { creatorHandle: 'sam' });

        registerCollection(SAM_ASHINA_KEY);

        expect(getCollectionMeta(SAM_ASHINA_KEY).creatorHandle).toBeUndefined();
        getContext.mockReturnValue({ name1: 'Sam Ashina', powerUserSettings: { personas } });
        registerCollection(SAM_ASHINA_KEY);
        expect(getCollectionMeta(SAM_ASHINA_KEY).creatorHandle).toBe('sam_ashina');
    });

    it('keeps the creatorHandle an import stamped, even when the ID could not follow (COL2-02)', () => {
        const SAM_ASHINA_KEY = `qdrant:vf_eventbase_qdrant_sam_ashina_tamsin_${CHAT_UUID}`;
        const personas = { a: 'Sam', b: 'Sam Ashina' };
        getContext.mockReturnValue({ name1: 'Sam', powerUserSettings: { personas } });
        extension_settings.vecttauri.vecttauri_collection_registry = [SAM_ASHINA_KEY];
        setCollectionMeta(SAM_ASHINA_KEY, { creatorHandle: 'sam', importedAt: '2027-01-01T00:00:00.000Z', importedFrom: '2026-12-31T00:00:00.000Z' });

        registerCollection(SAM_ASHINA_KEY);

        expect(getCollectionMeta(SAM_ASHINA_KEY).creatorHandle).toBe('sam');
        expect(getCollectionListing({}).find(entry => entry.registryKey === SAM_ASHINA_KEY).isOwn).toBe(true);
    });
});
