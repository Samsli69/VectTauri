/**
 * ============================================================================
 * EVENTBASE CORE FACTS (LOAD + INJECT)
 * ============================================================================
 * Loads the pinned events of a chat's EventBase collection(s) and composes the
 * "Core facts" block that is prepended to the retrieved-events injection. The
 * pin flag itself lives in features/collections/eventbase-pins.js.
 *
 * Loaded pinned events are cached per collection (shared/core-facts-cache.js),
 * so the backend lookup happens once, not every generation.
 *
 * Reads cost nothing when nothing is pinned: no backend call is made, so
 * default behaviour is untouched. No embedding call is ever made — pinned
 * events are fetched by hash, not searched.
 * ============================================================================
 */

import { getBackendForCollection, getBackend } from '../vector-backend/index.js';
import { resolveBackendForCollection } from '../../shared/collection-ids.js';
import { getPinnedHashes, resolveCoreFactsMax, selectCoreFacts } from '../collections/index.js';
import { formatCoreFactsBlock } from '../../shared/eventbase-injection-core.js';
import { getCachedCoreFacts, setCachedCoreFacts, pinSignature } from '../../shared/core-facts-cache.js';
import { log } from '../../sillytavern/log.js';

// ---------------------------------------------------------------------------
// Fetch (no embedding call)
// ---------------------------------------------------------------------------

/**
 * Load the pinned events of the given collections and apply the cap.
 * Requests only the pinned hashes via listChunks({ hashes, limit }) (falling
 * back to getChunk per missing hash only if the backend paginated/ignored the
 * hash filter). Always filters the returned items by `pinnedSet`.
 * Collections with nothing pinned are skipped without any backend call. A
 * collection that fails to list is logged and skipped; this throws only once `signal` has fired.
 *
 * @param {{ collectionId: string, registryKey: string }[]} collections
 * @param {object} settings
 * @param {{signal?: AbortSignal|null}} [request] - signal: cancels the listings, the reply's timed run's step signal
 * @returns {Promise<{ events: object[], skipped: object[] }>}
 */
export async function fetchCoreFacts(collections, settings, { signal = null } = {}) {
    const max = resolveCoreFactsMax(settings);
    if (max === 0 || !collections?.length) return { events: [], skipped: [] };

    const withPins = collections
        .map(c => {
            const pinnedHashes = getPinnedHashes(c.registryKey);
            return { ...c, pinnedHashes, pinned: new Set(pinnedHashes.map(String)) };
        })
        .filter(c => c.pinned.size > 0);
    if (withPins.length === 0) return { events: [], skipped: [] };

    const all = [];
    for (const col of withPins) {
        const sig = pinSignature(col.pinnedHashes);
        const cached = getCachedCoreFacts(col.registryKey, sig);
        if (cached) {
            all.push(...cached);
            continue;
        }
        try {
            const resolved = resolveBackendForCollection(col.registryKey);
            const targetCollectionId = resolved.collectionId || col.collectionId;
            const backend = resolved.backend
                ? await getBackendForCollection(resolved.backend, settings)
                : await getBackend(settings);
            const result = await backend.listChunks(targetCollectionId, settings, {
                hashes: col.pinnedHashes,
                limit: col.pinnedHashes.length,
                signal,
            });
            const items = Array.isArray(result?.items) ? result.items : [];
            const loaded = [];
            const seenHashes = new Set();
            // A pinned point that came back without its event (Standard lists hashes alone when its listing failed),
            // or a point that could not be read: what was loaded is served this once and not kept.
            let isPartialRead = false;
            for (const it of items) {
                if (it?.hash != null) seenHashes.add(String(it.hash));
                if (col.pinned.has(String(it?.hash)) && !it?.metadata?.eventbase) isPartialRead = true;
                if (!it?.metadata?.eventbase || !col.pinned.has(String(it.hash))) continue;
                loaded.push({ ...it.metadata, text: it.text ?? it.metadata.text, _hash: it.hash, _sortFrame: col.collectionId });
            }

            // Fallback to getChunk only if the backend returned unpinned/truncated items
            // (e.g. an older transport ignoring `hashes`), leaving pinned hashes unread.
            const mayHaveIgnoredHashes = result?.hasMore === true || items.some(it => !col.pinned.has(String(it?.hash)));
            if (mayHaveIgnoredHashes && typeof backend.getChunk === 'function') {
                const missing = col.pinnedHashes.filter(h => !seenHashes.has(String(h)));
                if (missing.length > 0) {
                    const chunks = await Promise.all(
                        missing.map(h => backend.getChunk(targetCollectionId, h, settings).catch(() => { isPartialRead = true; return null; })),
                    );
                    for (let i = 0; i < chunks.length; i++) {
                        const chunk = chunks[i];
                        const hash = chunk?.hash ?? missing[i];
                        if (!chunk?.metadata?.eventbase) continue;
                        loaded.push({ ...chunk.metadata, text: chunk.text ?? chunk.metadata.text, _hash: hash, _sortFrame: col.collectionId });
                    }
                }
            }

            // Only a successful listing is cached: a failure must be retried next turn.
            if (!isPartialRead) setCachedCoreFacts(col.registryKey, sig, loaded);
            all.push(...loaded);
        } catch (err) {
            if (signal?.aborted) throw err;
            log.warn(`[EventBase] Core facts: could not load pinned events from ${col.collectionId}:`, err?.message || err);
        }
    }

    const { selected, skipped } = selectCoreFacts(all, max);
    if (skipped.length > 0) {
        log.lifecycle(`[EventBase] Core facts: ${all.length} pinned, cap ${max} — skipped ${skipped.length}: ${skipped.map(e => e.event_id || e._hash).join(', ')}`);
    }
    return { events: selected, skipped };
}

// ---------------------------------------------------------------------------
// Composition
// ---------------------------------------------------------------------------

/**
 * Prepend the Core facts block to the retrieved-events text. With no core facts
 * the retrieved text is returned untouched (byte-for-byte the old behaviour).
 * @param {object[]} coreEvents
 * @param {string} retrievedText - output of formatEventsForInjectionDetailed ('' if none)
 * @param {object} settings
 * @returns {{ text: string, coreCount: number }}
 */
export function combineWithCoreFacts(coreEvents, retrievedText, settings) {
    if (!coreEvents?.length) return { text: retrievedText, coreCount: 0 };
    const core = formatCoreFactsBlock(coreEvents, settings);
    return {
        text: retrievedText ? `${core.text}\n\n${retrievedText}` : core.text,
        coreCount: core.includedCount,
    };
}
