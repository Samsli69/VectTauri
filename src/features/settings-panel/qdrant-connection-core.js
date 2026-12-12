/**
 * ============================================================================
 * QDRANT CONNECTION CHANGE, RESET SEQUENCE
 * ============================================================================
 * Changing the Qdrant host, port or URL in the settings panel used to only save
 * the setting: the initialized backend kept the old server's address, so writes
 * went on landing on the previous Qdrant (finding M1). The panel's `change`
 * handlers (blur/Enter, never per-keystroke `input`) run this sequence instead:
 * forget the registry's Qdrant instance and the tokenizer sentinel cache, then
 * re-initialize Qdrant with the saved settings when Qdrant is the selected
 * backend — the same sequence the Qdrant cloud toggle runs. Effects are injected
 * so the sequence is testable without the panel or a live backend. Pure rules
 * only: no host imports.
 * ============================================================================
 */

/**
 * Reset the Qdrant backend after a host/port/URL change and re-initialize it when selected.
 * @param {object} settings - VectFox settings, already carrying the new connection values
 * @param {object} effects
 * @param {(backendName?: string) => void} effects.resetBackendHealth - backend-registry.js
 * @param {() => void} effects.clearCollectionMetadataCache - tokenizer-lock.js
 * @param {(backendName: string, settings: object, throwOnFail: boolean) => Promise<object|null>} effects.initializeBackend
 * @returns {Promise<{reinitialized: boolean}>} Whether Qdrant was re-initialized now
 */
export async function reinitializeQdrantBackend(settings, { resetBackendHealth, clearCollectionMetadataCache, initializeBackend }) {
    resetBackendHealth('qdrant');
    clearCollectionMetadataCache();
    if (settings?.vector_backend !== 'qdrant') return { reinitialized: false };
    const backend = await initializeBackend('qdrant', settings, false);
    // The registry never throws with throwOnFail=false: it warns and returns
    // null on failure. Convert that null into a thrown error so the panel's
    // catch surfaces it (error log + toast) instead of reporting success.
    if (!backend) throw new Error('Qdrant failed to initialize with the new connection settings');
    return { reinitialized: true };
}
