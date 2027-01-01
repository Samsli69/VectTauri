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
 * this adapter sees the settings. On its own copy of the settings, the adapter
 * turns the memory inspector on and search reuse off, so each question leaves its
 * own finalized retrieval trace for the miss causes; neither the profile's
 * settings nor the report's snapshot changes.
 * ============================================================================
 */

import { collectionInUse, distinguishRepeats, parseEmbedText, previewEventBaseRetrieval, sourceMessageHashes } from '../eventbase/index.js';
import { getContext } from '../../sillytavern/chat.js';
import { chatMessages, storyMessages } from '../../shared/chat-messages.js';
import { COLLECTION_PREFIXES, getRegistryBackend } from '../../shared/collection-ids.js';
import { collectionNameOf, getCollectionListing } from '../collections/index.js';
import { listChunks, textWithoutKeywordSuffix } from '../vector-backend/index.js';
import { RecallLabError } from './recall-lab-core.js';

const encoder = new TextEncoder();

/** Events read per page of a collection listing. */
const LISTING_PAGE = 500;

/**
 * An event with the content fields its embed text holds and its metadata lacks: EventBase stores an event's summary in
 * its text only, so the matcher would otherwise compare empty summaries.
 */
function withTextContent(event, text) {
    if (event.summary != null && event.event_type != null) return event;
    const fromText = parseEmbedText(textWithoutKeywordSuffix(text ?? event.text));
    return { ...event, summary: event.summary ?? fromText.summary, event_type: event.event_type ?? fromText.event_type };
}

/** Every registered collection, each with the name the Database Browser shows. */
function namedCollectionEntries(settings) {
    return getCollectionListing(settings).map(entry => ({ ...entry, name: collectionNameOf(entry.registryKey) }));
}

/**
 * Build the EventBase adapter. All host seams are injectable for tests; production
 * calls it with no options.
 *
 * @param {object} [seams]
 * @param {typeof collectionInUse} [seams.inUse] - Reads the open chat's collection in use
 * @param {typeof previewEventBaseRetrieval} [seams.preview] - Runs the reply retrieval without injecting
 * @param {typeof chatMessages} [seams.readChat] - Reads the open chat
 * @param {typeof storyMessages} [seams.readStory] - Reads the messages EventBase reads, in story order
 * @param {typeof getContext} [seams.readContext] - Reads the host context (for the context window)
 * @returns {{preflight: Function, runQuery: Function}}
 */
export function createEventBaseAdapter({
    inUse = collectionInUse,
    preview = previewEventBaseRetrieval,
    readChat = chatMessages,
    readStory = storyMessages,
    readContext = getContext,
    listCollectionEntries = namedCollectionEntries,
    listCollectionChunks = listChunks,
} = {}) {
    /** The current persona's EventBase collections (never archives) on the current backend. */
    const eventBaseCollections = settings => {
        const backend = getRegistryBackend(settings?.vector_backend);
        return listCollectionEntries(settings).filter(entry => entry.isOwn
            && entry.backend === backend
            && String(entry.collectionId ?? '').startsWith(COLLECTION_PREFIXES.VECTFOX_EVENTBASE));
    };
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
                collection: state.collection,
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
         * @returns {Promise<{injectedEventIds: string[], resolvedEventIds: string[], injectedEvents: object[],
         *   injectedBytes: number, injectionText: string, failureMessage: string, retrievalTrace?: object}>}
         */
        async runQuery(question, { settings, contextSize = null, collection = null }) {
            const chat = readChat();
            const windowSize = Number.isFinite(contextSize) && contextSize > 0
                ? contextSize
                : readContext()?.maxContext;
            // A copy, so the profile's settings and the report snapshot stay as the runner made them. The inspector
            // must record the trace; reuse off means it is this question's search, never the last reply's.
            const previewSettings = {
                ...(settings ?? {}),
                eventbase_inspector_enabled: true,
                eventbase_reuse_search_on_swipe: false,
            };
            const result = await preview({
                chat,
                searchText: question.query,
                settings: previewSettings,
                testMessage: question.query,
                isQuiet: true,
                ...(collection ? { onlyCollection: collection } : {}),
                ...(Number.isFinite(windowSize) && windowSize > 0 ? { contextSize: windowSize } : {}),
            });
            const events = Array.isArray(result?.events) ? result.events.map(event => (event && typeof event === 'object' ? withTextContent(event) : event)) : [];
            const injectedEventIds = events
                .map(event => (event?.event_id != null ? String(event.event_id) : event?._hash != null ? String(event._hash) : ''))
                .filter(Boolean);
            const injectionText = typeof result?.injectionText === 'string' ? result.injectionText : '';
            const resolvedEventIds = Array.isArray(result?.resolvedEventIds)
                ? result.resolvedEventIds.map(id => String(id)).filter(Boolean)
                : [];
            const retrievalTrace = result?.retrievalTrace && typeof result.retrievalTrace === 'object' ? result.retrievalTrace : null;
            return {
                injectedEventIds,
                resolvedEventIds,
                injectedEvents: events,
                injectedBytes: encoder.encode(injectionText).length,
                injectionText,
                failureMessage: typeof result?.failureMessage === 'string' ? result.failureMessage : '',
                ...(retrievalTrace ? { retrievalTrace } : {}),
            };
        },

        /**
         * The EventBase collections a profile can read: the current persona's, those on the current backend, never
         * archives, by name. Another persona's collection is not offered: its name would leak and its events are not
         * this persona's to read.
         *
         * @param {object} settings
         * @returns {Array<{registryKey: string, collectionId: string, name: string}>}
         */
        listCollections(settings) {
            return eventBaseCollections(settings)
                .map(({ registryKey, collectionId, name }) => ({ registryKey, collectionId, name: name || collectionId }))
                .sort((left, right) => left.name.localeCompare(right.name));
        },

        /**
         * The collection a profile reads alone (the dry run's onlyCollection), from its registry key.
         *
         * @param {string} registryKey
         * @param {object} settings
         * @returns {object|null}
         */
        collectionFor(registryKey, settings) {
            const entry = eventBaseCollections(settings).find(candidate => candidate.registryKey === registryKey);
            if (!entry) return null;
            return { registryKey: entry.registryKey, collectionId: entry.collectionId, backend: entry.backend, name: entry.name || entry.collectionId, isPaused: false };
        },

        /**
         * Every event of a collection, page by page, each with its vector hash as `_hash`. A listing that ends before
         * its total, gives no total, repeats an event already read (a route that ignores the offset), or holds an item
         * without metadata stops the run: labels or misses read from part of a collection — or counted twice — would
         * be wrong.
         *
         * @param {{collectionId: string, name?: string}} collection
         * @param {object} settings
         * @param {{signal?: AbortSignal|null}} [options]
         * @returns {Promise<object[]>}
         */
        async readCollectionEvents(collection, settings, { signal = null } = {}) {
            const name = collection.name || collection.collectionId;
            const events = [];
            const seenHashes = new Set();
            let total = null;
            do {
                signal?.throwIfAborted();
                const page = await listCollectionChunks(collection.collectionId, settings, { offset: events.length, limit: LISTING_PAGE, signal });
                if (!Number.isInteger(page?.total)) throw new RecallLabError(`Collection ${name} could not be read in full (no event count came back).`);
                // Pages go by position: a write between two pages would shift them, skipping or repeating events.
                if (total !== null && page.total !== total) {
                    throw new RecallLabError(`Collection ${name} changed while it was read (${total}, then ${page.total} events). Wait for the extraction to end, then run again.`);
                }
                total = page.total;
                const items = Array.isArray(page.items) ? page.items : [];
                for (const item of items) {
                    // A listing that ignores the offset answers its first page again; counting those events twice
                    // would make a partial read look complete and label the missed events as misses.
                    if (item?.hash != null) {
                        if (seenHashes.has(item.hash)) {
                            throw new RecallLabError(`Collection ${name} could not be read in full (the listing repeated event ${item.hash} in the page at ${events.length} of ${total} events; it ignores the offset).`);
                        }
                        seenHashes.add(item.hash);
                    }
                    // A hashes-only listing (Standard's native fallback) gives an empty metadata object.
                    const metadata = item?.metadata;
                    const isBare = !metadata || typeof metadata !== 'object' || (metadata.event_id == null && metadata.summary == null);
                    if (isBare) throw new RecallLabError(`Collection ${name} could not be read in full (an event came back without its data).`);
                    events.push(withTextContent({ ...item.metadata, _hash: item.hash }, item.text ?? item.metadata.text));
                }
                if (!items.length && events.length < total) throw new RecallLabError(`Collection ${name} could not be read in full (${events.length} of ${total} events).`);
            } while (events.length < total);
            return events;
        },

        /** The open chat's message hashes, as EventBase stores them on events, for the same-chat check. */
        readChatMessageHashes() {
            return distinguishRepeats(readStory() ?? []).flatMap(sourceMessageHashes);
        },
    };
}
