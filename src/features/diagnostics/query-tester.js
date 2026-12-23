/**
 * ============================================================================
 * VectFox QUERY TESTER
 * ============================================================================
 * Dry-runs EventBase's retrieval against a test message, with the current settings and locked collections (Agent Mode
 * and StoryArc included), then the exact quotes a reply would add, and returns what they would inject. Nothing reaches
 * the prompt. Diagnostics' Query Tester page
 * shows the result (diagnostics-dialog.js).
 *
 * @author Kritblade
 * ============================================================================
 */

/**
 * @param {string} testMessage
 * @returns {Promise<{eventBase: object|null, eventBaseThreshold: number, quotes: object|null}>} quotes: previewExactQuotes', null
 *   with Quote exact words off
 */
export async function runQueryTest(testMessage) {
    // Loaded on the first test, so the retrieval feature stays out of the dialog's own load.
    const [
        { extension_settings },
        { chatMessages },
        { previewEventBaseRetrieval, previewExactQuotes },
    ] = await Promise.all([
        import('../../sillytavern/settings.js'),
        import('../../shared/chat-messages.js'),
        import('../eventbase/index.js'),
    ]);
    const settings = extension_settings.vecttauri;
    const eventBase = await previewEventBaseRetrieval({ chat: chatMessages(), searchText: testMessage, settings, testMessage });
    const quotes = settings.eventbase_exact_quotes === true
        ? await previewExactQuotes(testMessage, settings, eventBase?.injectionText ?? '')
        : null;
    return { eventBase, eventBaseThreshold: Number(settings.eventbase_score_threshold) || 0, quotes };
}
