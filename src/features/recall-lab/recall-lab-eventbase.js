/**
 * ============================================================================
 * RECALL LAB — EVENTBASE ADAPTER
 * ============================================================================
 * The default runner adapter: runs one question through EventBase's real reply
 * retrieval, without injecting anything, by calling the reply preview
 * (`previewEventBaseRetrieval`, which calls `retrieveEvents` + `formatRetrievedMemories`
 * with Agent Mode and Story Arc off, since the runner forces both off).
 *
 * Nothing is written to EventBase or Qdrant, and no extraction call is made. The
 * query may be embedded by the configured provider (one embedding per question,
 * cached by text). Agent Mode and Story Arc are forced off by the runner, before
 * this adapter sees the settings.
 * ============================================================================
 */

import { collectionInUse, previewEventBaseRetrieval } from '../eventbase/index.js';
import { getContext } from '../../sillytavern/chat.js';
import { chatMessages } from '../../shared/chat-messages.js';

const encoder = new TextEncoder();

/**
 * Build the EventBase adapter. All host seams are injectable for tests; production
 * calls it with no options.
 *
 * @param {object} [seams]
 * @param {typeof collectionInUse} [seams.inUse] - Reads the open chat's collection in use
 * @param {typeof previewEventBaseRetrieval} [seams.preview] - Runs the reply retrieval without injecting
 * @param {typeof chatMessages} [seams.readChat] - Reads the open chat
 * @param {typeof getContext} [seams.readContext] - Reads the host context (for the context window)
 * @returns {{preflight: Function, runQuery: Function}}
 */
export function createEventBaseAdapter({
    inUse = collectionInUse,
    preview = previewEventBaseRetrieval,
    readChat = chatMessages,
    readContext = getContext,
} = {}) {
    return {
        /**
         * Check that a chat with a usable EventBase collection is open, and report the
         * collection the run reads.
         *
         * @param {object} settings
         * @returns {{ok: boolean, error?: string, chatId?: string|null, collectionId?: string|null, collectionName?: string|null}}
         */
        preflight(settings) {
            const chat = readChat();
            if (!Array.isArray(chat) || chat.length === 0) {
                return { ok: false, error: 'Open a chat before running Recall Lab.' };
            }
            const state = inUse(settings);
            if (!state?.collection) {
                return { ok: false, error: 'This chat has no EventBase collection in use. Lock one in the Database Browser.' };
            }
            if (state.collection.isPaused) {
                return { ok: false, error: 'This chat\'s EventBase collection is paused. Resume it in the Database Browser.' };
            }
            return {
                ok: true,
                chatId: state.collection.chatUUID ?? null,
                collectionId: state.collection.collectionId ?? null,
                collectionName: state.collection.name ?? null,
            };
        },

        /**
         * Run one question as a reply search would, without injecting or writing.
         *
         * @param {{query: string}} question
         * @param {{settings: object, contextSize?: number|null}} options
         * @returns {Promise<{injectedEventIds: string[], injectedBytes: number, injectionText: string, failureMessage: string}>}
         */
        async runQuery(question, { settings, contextSize = null }) {
            const chat = readChat();
            const windowSize = Number.isFinite(contextSize) && contextSize > 0
                ? contextSize
                : readContext()?.maxContext;
            const result = await preview({
                chat,
                searchText: question.query,
                settings,
                testMessage: question.query,
                isQuiet: true,
                ...(Number.isFinite(windowSize) && windowSize > 0 ? { contextSize: windowSize } : {}),
            });
            const events = Array.isArray(result?.events) ? result.events : [];
            const injectedEventIds = events
                .map(event => (event?.event_id != null ? String(event.event_id) : event?._hash != null ? String(event._hash) : ''))
                .filter(Boolean);
            const injectionText = typeof result?.injectionText === 'string' ? result.injectionText : '';
            return {
                injectedEventIds,
                injectedBytes: encoder.encode(injectionText).length,
                injectionText,
                failureMessage: typeof result?.failureMessage === 'string' ? result.failureMessage : '',
            };
        },
    };
}
