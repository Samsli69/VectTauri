/**
 * ============================================================================
 * TOKENIZER MODE LOCK
 * ============================================================================
 * When Qdrant native sparse vectors are enabled, the active CJK tokenizer mode
 * is baked into the indexed sparse vectors via FNV-1a hashes. A later mode
 * switch silently breaks query→indexed token matching.
 *
 * Before a search, settleTokenizerMismatch reads the collection's sentinel
 * metadata (cached per session and server) and compares its mode with the saved setting.
 * When they differ it asks the user, in one blocking question for every search
 * that meets the mismatch while it is open, to revert the setting or stop the
 * reply. A collection with no sentinel (legacy or non-sparse) is never locked.
 * ============================================================================
 */

import { log } from '../../sillytavern/log.js';
import { getRequestHeaders } from '../../sillytavern/requests.js';
import { extension_settings, saveSettingsDebounced } from '../../sillytavern/settings.js';
import { readErrorBody } from '../../shared/server-error-text.js';
import { toast } from '../../shared/toast.js';
import { TENANT_FIELD, TENANTS_ANY_FILTER } from './qdrant-target.js';

/**
 * Bound for the sentinel read (Lot B T7, hunt42#4): it runs before every A3
 * search, so a hung plugin endpoint hung every search with no signal at all.
 * Aligned on PLUGIN_FETCH_TIMEOUT_MS (60s) in collections/collection-loader.js,
 * the other Similharity plugin reads' bound.
 */
const COLLECTION_METADATA_TIMEOUT_MS = 60_000;

const metadataCache = new Map();

/**
 * The Qdrant server the saved settings point at, derived the way the backends derive it
 * (cloud URL in cloud mode, else host:port — builtin-qdrant.js initialize). The sentinel cache is keyed by
 * server + collection, so two servers holding a collection of the same name never share an entry; the settings
 * panel also clears the cache when the connection changes (qdrant-connection-core.js).
 */
function qdrantServerKey() {
    const saved = extension_settings.vecttauri ?? {};
    const cloudUrl = saved.qdrant_use_cloud ? String(saved.qdrant_url || '').trim().replace(/\/+$/, '') : '';
    if (cloudUrl) return cloudUrl;
    return `http://${String(saved.qdrant_host || '127.0.0.1').trim()}:${Number(saved.qdrant_port || 6333)}`;
}

function metadataCacheKey(actualCollectionId, tenant = null) {
    const tenantPart = Array.isArray(tenant)
        ? (tenant.length ? `any:${tenant.join('\u001f')}` : '')
        : (tenant ? `one:${tenant}` : '');
    return `${qdrantServerKey()}\u0000${actualCollectionId}${tenantPart ? `\u0000${tenantPart}` : ''}`;
}

/** The metadata route's filter naming a shared collection's tenant, or several tenants read together. */
function tenantFilterOf(tenant) {
    if (Array.isArray(tenant)) return tenant.length ? { [TENANTS_ANY_FILTER]: tenant } : null;
    return tenant ? { [TENANT_FIELD]: tenant } : null;
}

/** The question open now, as a promise of its answer, shared by every search that meets a mismatch meanwhile. */
let openQuestion = null;

/**
 * Fetch the sentinel metadata for a Qdrant collection, cached for the session once read. A read that fails is logged
 * and kept from the cache, so the next search reads it again, and the search goes on unlocked meanwhile.
 * @param {string} actualCollectionId - the resolved Qdrant collection name (after multitenancy resolution)
 * @param {string|string[]|null} [tenant] - the shared collection's content_type, or several tenants
 * @returns {Promise<object|null>} Null when the collection has no sentinel, or it could not be read
 */
export async function fetchCollectionMetadata(actualCollectionId, tenant = null) {
    const cacheKey = metadataCacheKey(actualCollectionId, tenant);
    if (metadataCache.has(cacheKey)) {
        return metadataCache.get(cacheKey);
    }
    try {
        const filters = tenantFilterOf(tenant);
        const resp = await fetch('/api/plugins/similharity/chunks/collection-metadata', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                backend: 'qdrant',
                collectionId: actualCollectionId,
                ...(filters ? { filters } : {}),
            }),
            signal: AbortSignal.timeout(COLLECTION_METADATA_TIMEOUT_MS),
        });
        if (!resp.ok) {
            log.warn(`[TokenizerLock] The record of ${actualCollectionId} could not be read (${resp.status}): ${await readErrorBody(resp)}`);
            return null;
        }
        const data = await resp.json();
        const payload = data?.payload || null;
        // No sentinel is not a fact to keep: the collection's first write stamps one (or a purge deletes the lock),
        // and a cached null would hide that until the page reloads.
        if (payload) metadataCache.set(cacheKey, payload);
        return payload;
    } catch (error) {
        log.warn(`[TokenizerLock] The record of ${actualCollectionId} could not be read:`, error);
        return null;
    }
}

/**
 * Forget the cached sentinel of a collection, on every server, so the next search reads it again after a purge.
 * With `tenant`, only that tenant's lock is forgotten (and the multi-tenant reads that include it): a sentinel
 * deleted or rewritten for one tenant of a shared collection leaves the other tenants' cached locks alone. `tenant`
 * null (or omitted before this argument existed: undefined) forgets every lock of the collection, the collection-wide
 * sentinel being what every tenant read falls back on.
 *
 * @param {string} actualCollectionId - the resolved Qdrant collection name
 * @param {string|string[]|null} [tenant] - the tenant whose lock changed, several tenants, or null/undefined for all
 */
export function invalidateCollectionMetadata(actualCollectionId, tenant = undefined) {
    const tenants = tenant == null
        ? null
        : new Set((Array.isArray(tenant) ? tenant : [tenant]).filter(Boolean));
    const scoped = tenant !== undefined && tenant !== null && (tenants === null || tenants.size === 0);
    for (const key of [...metadataCache.keys()]) {
        const parts = key.split('\u0000');
        if (parts[1] !== actualCollectionId) continue;
        const tenantPart = parts[2] || '';
        if (tenant === undefined || tenant === null || scoped) {
            metadataCache.delete(key);
            continue;
        }
        if (tenantPart.startsWith('one:') && tenants.has(tenantPart.slice(4))) {
            metadataCache.delete(key);
        } else if (tenantPart.startsWith('any:') && tenantPart.slice(4).split('\u001f').some(id => tenants.has(id))) {
            metadataCache.delete(key);
        }
    }
}

/**
 * Forget every cached sentinel. The settings panel calls this when the Qdrant connection changes, so no entry
 * read from the previous server can be served for the new one.
 */
export function clearCollectionMetadataCache() {
    metadataCache.clear();
}

/**
 * Settle a Qdrant collection's CJK tokenizer lock before a search. The search goes on when the collection was made
 * with the tokenizer VectFox is set to, or once the user answers Revert; it stops on Open Settings or Cancel, which
 * also stop the reply. One question at a time: Agent Mode sends a reply's searches together, so a search that meets a
 * mismatch while the question is open waits for that answer instead of asking again.
 *
 * @param {object} settings - The search's settings, often its own copy (EventBase search's carries its own threshold);
 *   its CJK tokenizer is set to the saved setting, so a copy made before a Revert follows it
 * @param {string} actualCollectionId - The resolved Qdrant collection name
 * @param {string|string[]|null} [tenant] - The shared collection's tenant whose lock to read, or several
 * @returns {Promise<boolean>} Whether the search goes on
 */
export async function settleTokenizerMismatch(settings, actualCollectionId, tenant = null) {
    // Set when this search waited on a Revert that already loaded the cutter:
    // applyTokenizerRevert's ensure then covers this search too, so the
    // matched branch below must not ensure (and count) a second time.
    let ensuredByRevert = false;
    for (;;) {
        if (openQuestion) {
            const answer = await openQuestion;
            if (answer !== 'revert') return false;
            ensuredByRevert = true;
        }
        const madeWith = (await fetchCollectionMetadata(actualCollectionId, tenant))?.cjk_tokenizer_mode;
        // Read once the record has arrived, so a Revert answered meanwhile counts.
        const current = extension_settings.vecttauri?.cjk_tokenizer_mode;
        if (current) settings.cjk_tokenizer_mode = current;
        if (!madeWith || madeWith === current) {
            // Lot B T7 (hunt42#1): a matching LABEL is not a loaded cutter.
            // Inside the startup window (or after a failed load) tokenize()
            // cuts with Intl.Segmenter while the search would encode under
            // the jieba label and the lock would report satisfied. Verify
            // the real cutter before letting the search go on.
            if (madeWith && !ensuredByRevert && !(await ensureTokenizerModeLoaded(madeWith))) {
                log.warn(`[TokenizerLock] Collection ${actualCollectionId} was made with "${madeWith}", but that tokenizer is not loaded; the search will not go on under that label.`);
                return false;
            }
            return true;
        }
        // Another search asked while this one read the collection's record: its answer serves this one too.
        if (openQuestion) continue;
        openQuestion = askAboutMismatch({ saved: madeWith, current }, actualCollectionId);
        let choice;
        try {
            choice = await openQuestion;
        } finally {
            openQuestion = null;
        }
        if (choice !== 'revert') return false;
        settings.cjk_tokenizer_mode = madeWith;
        return true;
    }
}

/**
 * Ask about a mismatch and carry out the answer: Revert saves the collection's mode as the setting; Open Settings and
 * Cancel stop the reply, so it does not go on with a search that found nothing, and Open Settings shows the setting.
 *
 * @param {{saved: string, current: string}} mismatch
 * @param {string} actualCollectionId
 * @returns {Promise<'revert'|'revert-failed'|'settings'|'cancel'>}
 */
async function askAboutMismatch(mismatch, actualCollectionId) {
    log.verbose(`[TokenizerLock] Mismatch: collection=${mismatch.saved}, current=${mismatch.current} — prompting user`);
    const choice = await askTokenizerMismatchQuestion(mismatch, actualCollectionId);
    log.lifecycle(`[TokenizerLock] User chose: ${choice}`);
    if (choice === 'revert') {
        // A Revert whose cutter cannot be loaded must not wave the search
        // through on Intl tokens under the collection's label (hunt42#1):
        // surface it to settleTokenizerMismatch as its own outcome, which
        // stops every search waiting on this question without stopping the
        // reply for a choice the user did not make.
        return (await applyTokenizerRevert(mismatch.saved)) ? choice : 'revert-failed';
    }
    try {
        const { stopGeneration } = await import('../../sillytavern/generation.js');
        stopGeneration();
    } catch (error) {
        log.warn('[TokenizerLock] could not stop the reply:', error);
    }
    if (choice === 'settings') void openCjkTokenizerSetting();
    return choice;
}

/**
 * Ask what to do about a collection made with another CJK tokenizer than the one set:
 *   'revert'   — set the CJK tokenizer back to the collection's, and go on
 *   'settings' — keep the setting and show it, to delete the collection and vectorize it again
 *   'cancel'   — stop, which Cancel and Escape answer
 *
 * @param {{saved: string, current: string}} mismatch
 * @param {string} actualCollectionId
 * @returns {Promise<'revert'|'settings'|'cancel'>}
 */
async function askTokenizerMismatchQuestion(mismatch, actualCollectionId) {
    const { choicePopup } = await import('../../sillytavern/popup.js');
    const { languageModeLabel } = await import('../keyword-search/index.js');
    const choice = await choicePopup([
        { icon: 'fa-language', text: 'This collection was vectorized with another CJK tokenizer.' },
        { text: 'Collection:', name: actualCollectionId },
        { text: 'Vectorized with:', name: languageModeLabel(mismatch.saved) },
        { text: 'Set now:', name: languageModeLabel(mismatch.current) },
        { text: 'BM25 finds its words only with the tokenizer it was made with. To use another, delete the collection and vectorize it again.' },
        { text: 'Revert sets the CJK tokenizer back and goes on. Open Settings and Cancel stop this reply.' },
    ], { choices: [{ text: 'Revert', value: 'revert' }, { text: 'Open Settings', value: 'settings' }] });
    return choice ?? 'cancel';
}

/**
 * Apply the Revert answer: save the collection's mode as the CJK tokenizer setting, and nothing else of
 * the search's settings, show it in the dropdown, sync the EventBase extraction prompt to its language, and load the
 * Jieba tokenizer it needs before the search encodes its query.
 *
 * Mirrors the work the #VectFox_cjk_tokenizer_mode change handler in src/features/settings-panel/settings-panel.js
 * does; the dropdown fires only its namespaced eventbasePromptSync handler, as the main handler would redo the rest.
 *
 * @param {string} savedMode - The collection's locked tokenizer mode
 * @returns {Promise<boolean>} Whether the cutter the mode needs is loaded.
 *   False when its ensure...Loaded() failed — the caller must not let the
 *   search go on encoding Intl tokens under this mode's label.
 */
async function applyTokenizerRevert(savedMode) {
    const { setCjkTokenizerMode, ensureJiebaTokenizerLoaded, ensureJiebaTwLoaded, CJK_TOKENIZER_MODES } =
        await import('../keyword-search/index.js');

    setCjkTokenizerMode(savedMode);
    if (extension_settings.vecttauri) {
        extension_settings.vecttauri.cjk_tokenizer_mode = savedMode;
    }
    saveSettingsDebounced();

    try {
        if (typeof $ !== 'undefined') {
            const $select = $('#VectFox_cjk_tokenizer_mode');
            if ($select.length) {
                $select.val(savedMode);
                $select.trigger('change.eventbasePromptSync');
            }
        }
    } catch (error) {
        log.warn('[TokenizerLock] could not show the saved mode in its dropdown:', error);
    }

    let loaded = true;
    if (savedMode === CJK_TOKENIZER_MODES.jieba) {
        loaded = typeof ensureJiebaTokenizerLoaded === 'function' && Boolean(await ensureJiebaTokenizerLoaded());
    } else if (savedMode === CJK_TOKENIZER_MODES.jieba_tw) {
        loaded = typeof ensureJiebaTwLoaded === 'function' && Boolean(await ensureJiebaTwLoaded());
    }
    if (!loaded) {
        log.warn(`[TokenizerLock] Revert set the tokenizer to "${savedMode}", but that tokenizer could not be loaded; the search will not go on under that label.`);
    }
    return loaded;
}

/**
 * Whether the real cutter for a locked mode is loaded, loading it first when
 * the mode needs one. Modes whose cutter is synchronous (Intl, TinySegmenter)
 * need no load and always pass. A mode whose loader is unavailable (or
 * reports failure) does not satisfy the lock: the search must not proceed
 * under that label on Intl tokens (Lot B T7, hunt42#1).
 *
 * Exported since the fix round: the insert/update gates in qdrant.js and
 * builtin-qdrant.js run the same check before encoding, fail-closed, so no
 * point is ever stored cut by Intl under a jieba label.
 *
 * @param {string} mode - The collection's locked (or configured) tokenizer mode
 * @returns {Promise<boolean>}
 */
export async function ensureTokenizerModeLoaded(mode) {
    const { CJK_TOKENIZER_MODES, ensureJiebaTokenizerLoaded, ensureJiebaTwLoaded } =
        await import('../keyword-search/index.js');
    if (mode === CJK_TOKENIZER_MODES?.jieba) {
        return typeof ensureJiebaTokenizerLoaded === 'function' && Boolean(await ensureJiebaTokenizerLoaded());
    }
    if (mode === CJK_TOKENIZER_MODES?.jieba_tw) {
        return typeof ensureJiebaTwLoaded === 'function' && Boolean(await ensureJiebaTwLoaded());
    }
    return true;
}

/**
 * Handle the "Open Settings" choice from the tokenizer mismatch modal: open the
 * settings panel on its Core page, which holds the CJK Tokenizer Mode dropdown,
 * scroll the dropdown into view and focus it.
 */
async function openCjkTokenizerSetting() {
    try {
        if (typeof $ === 'undefined') {
            log.warn('[TokenizerLock] jQuery ($) is undefined — cannot navigate');
            return;
        }

        // The question is still mid-fade when its answer arrives.
        // Wait until it's actually gone before opening the panel behind it.
        const { waitForOtherPopupsToClose } = await import('../../sillytavern/popup.js');
        await waitForOtherPopupsToClose();

        // The Core page, then the panel's launcher, which opens on the page last shown
        // and only shows that page when the panel is open already (settings-panel/panel-shell.js).
        $('#VectFox_tab_core').trigger('click');
        $('#VectFox_open_panel').trigger('click');

        // Scroll the dropdown into view, deferred so the dialog has finished opening.
        setTimeout(() => {
            const $select = $('#VectFox_cjk_tokenizer_mode');
            if ($select.length && $select.is(':visible')) {
                $select[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
                $select.focus();
            } else {
                // Couldn't surface the panel automatically — tell the user where to look.
                // toastr is SillyTavern's page global, absent where no page is loaded.
                toast.info(
                    'Open VectFox from the Extensions drawer, then Core → CJK Tokenizer Mode.',
                    'VectFox',
                    { timeOut: 8000 },
                );
            }
        }, 150);
    } catch (error) {
        log.warn('[TokenizerLock] Failed to navigate to settings:', error?.message);
    }
}
