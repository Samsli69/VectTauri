/**
 * EventBase's reply step, which the manifest's generation interceptor runs before each generation (src/index.js,
 * vectfox_rearrangeChat). It empties the last turn's blocks first, so a turn that injects nothing, a quiet prompt
 * among them, never sends the last turn's memory; then, on any generation but a quiet prompt, while VectFox is on and
 * the chat is long enough, it runs EventBase retrieval, unless Search memory on each reply is off, then the Summarizer
 * injection and ghosting, and last hands over the exact quotes (exact-quotes.js). With ghosting on, auto-sync reads
 * the turn the user's message settled beside the search, in a timed run of its own under the Retrieval timeout, and the
 * Summarizer waits for it (runAutoSyncBeforeReply). What EventBase has read, the Summarizer injection and VectTauri's
 * Core Facts / Story State injection are independent, so they run together and the reply waits for the slowest, not for
 * their sum; ghosting still waits for the read that says what EventBase has read. Each runs in a timed run of its own
 * (runWithinTimeLimit, src/shared/timed-run.js), its
 * requests the run's steps: one that is slow or fails sends the reply without that memory, cancels its requests and
 * says which step was running, and one that settles after its run ended publishes nothing.
 * All three read the chat's collection in use, which the step asks the one route for once (collectionInUse); with none
 * in use they read none of the chat's events, and one red toast per reply says so, naming those switched on (D18 of
 * vectfox-multi-collection-per-chat.md). A search outside a reply runs the same retrieval, quietly, and injects
 * nothing, whatever Search memory on each reply says (searchEventBaseAsReply).
 */
import { getCurrentChatId, substituteParams } from '../../sillytavern/chat.js';
import { log } from '../../sillytavern/log.js';
import { setExtensionPrompt } from '../../sillytavern/prompt-injection.js';
import { chatMessages } from '../../shared/chat-messages.js';
import { getChatUUID } from '../../shared/collection-ids.js';
import { CORE_FACTS_PROMPT_TAG, EVENTBASE_PROMPT_TAG, EXACT_QUOTES_PROMPT_TAG, STORY_STATE_PROMPT_TAG, SUMMARIZER_PROMPT_TAG } from '../../shared/constants.js';
import { isVectFoxEnabled } from '../../shared/feature-gate.js';
import { lastGenerationPastCommands } from '../../shared/last-generation.js';
import { isQuietPrompt } from '../../shared/last-generation-core.js';
import { resolveEventBaseRetrievalTimeoutMs, resolveRetrievalTimeoutMs } from '../../shared/retrieval-budget.js';
import { noteMemoryBlockBudget } from '../../shared/context-report.js';
import { settledUnlessAborted } from '../../shared/abortable-wait.js';
import { ON_STEP_FAILURE, STEP_KINDS, runWithinTimeLimit } from '../../shared/timed-run.js';
import { cleanText } from '../text-cleaning/index.js';
import { collectionInUse, showNoCollectionInUse } from './eventbase-chat-collections.js';
import { purgeDeletedTailEventsBeforeReply, runAutoSyncBeforeReply } from './eventbase-chat-sync.js';
import { feedFieldsOfStoredEvent } from './eventbase-feed.js';
import { injectExactQuotes } from './exact-quotes.js';
import { EVENTBASE_SEARCH_RUN_NAME, previewEventBaseRetrieval, runEventBaseRetrieval } from './eventbase-workflow.js';
import { isStoryArcActive } from './story-arc-core.js';
import {
    applyGhosting, isGhostingOn, loadMessagesReadForGhosting, messagesReadForGhosting, runSummarizerInjection,
} from './summarizer-injection.js';
import { formatCoreFactsBlock } from './eventbase-injection.js';
import { toast } from '../../shared/toast.js';

/**
 * The text EventBase searches with: the last `settings.query` messages that are not system messages, newest first,
 * with their macros filled in, each as Text Cleaning leaves it.
 * @param {object[]} chat
 * @param {object} settings - VectFox settings
 * @returns {string}
 */
function buildSearchQuery(chat, settings) {
    return chat
        .filter(message => !message.is_system)
        .reverse()
        .slice(0, settings.query)
        .map(message => cleanText(substituteParams(message.mes)))
        .join('\n')
        .trim();
}

/**
 * The block EventBase would inject for a text on a reply, and its events: the reply's own retrieval in a quiet preview
 * (previewEventBaseRetrieval), on the open chat, so the collection in use, the search, the re-rank, the thresholds,
 * StoryArc mode and Agent Mode go as on a reply, with the model calls they make there (retrieveEventsForTurn:
 * StoryArc's router, or with StoryArc mode off, Agent Mode's planner), within a reply search's time limit, and nothing
 * reaches the prompt. With no text it
 * searches with what a reply would (buildSearchQuery). /vf-search and the public API's eventBase.search() run it (§3.1
 * of InternalProject/Vectfox/plans/slash-commands.md), whatever Search memory on each reply says: with it off, a Quick
 * Reply's /vf-search is the chat's one search, its block placed where the user puts it (§3.6).
 * @param {object} settings - VectFox settings
 * @param {{text?: string}} [request]
 * @returns {Promise<{injectionText: string, events: object[], searchedCollectionCount: number|null, failureMessage: string}>}
 *   The block, '' when nothing was found; its events with the feed's fields (feedFieldsOfStoredEvent), in the order
 *   the search ranked them; how many collections it searched, 0 with no chat open or none to search, null with nothing
 *   to search with; and why a search failed or ran past that limit, '' when none did
 */
export async function searchEventBaseAsReply(settings, { text = '' } = {}) {
    const nothingSearched = { injectionText: '', events: [], searchedCollectionCount: 0, failureMessage: '' };
    if (!getCurrentChatId()) return nothingSearched;
    const chat = chatMessages();
    const testMessage = String(text ?? '').trim() || null;
    const searchText = testMessage ?? buildSearchQuery(chat, settings);
    if (!searchText) return { ...nothingSearched, searchedCollectionCount: null };
    const preview = await previewEventBaseRetrieval({ chat, searchText, settings, testMessage, isQuiet: true });
    return {
        injectionText: preview.injectionText ?? '',
        events: preview.events.map(event => feedFieldsOfStoredEvent({ text: event.text, metadata: event })),
        searchedCollectionCount: preview.lockedCollectionsCount + preview.archiveCollectionsCount,
        failureMessage: preview.failureMessage,
    };
}

/**
 * Say in red that this reply read none of the chat's events, naming what was switched on to read them, while the chat
 * has collections and none in use (showNoCollectionInUse). Once per reply.
 * @param {ReturnType<typeof collectionInUse>} inUse
 * @param {object} settings - VectFox settings
 * @param {boolean} hasSearch - Whether the reply searches EventBase: it has a query
 */
function warnOfReplyWithoutCollection(inUse, settings, hasSearch) {
    const readers = [
        ...(hasSearch ? ['retrieval'] : []),
        ...(settings.summarizer_injection_enabled ? ['Summarizer Injection'] : []),
        ...(hasSearch && isStoryArcActive(settings) ? ['StoryArc'] : []),
    ];
    if (!readers.length) return;
    const listed = new Intl.ListFormat('en', { type: 'conjunction' }).format(readers);
    showNoCollectionInUse(inUse, `this reply read none of its events: ${listed}`);
}

/**
 * Empties the EventBase, Summarizer, Core Facts, Story State and exact quotes blocks. SillyTavern keeps an extension
 * prompt until it is overwritten, so each reply step starts here, before any of its exits: a turn VectFox skips must not
 * send the last turn's memory.
 * @param {object} settings - VectFox settings
 */
export function clearInterceptorPrompts(settings) {
    setExtensionPrompt(EVENTBASE_PROMPT_TAG, '', settings.position, settings.depth, false);
    setExtensionPrompt(CORE_FACTS_PROMPT_TAG, '', settings.position, settings.depth, false);
    setExtensionPrompt(STORY_STATE_PROMPT_TAG, '', settings.position, settings.depth, false);
    setExtensionPrompt(SUMMARIZER_PROMPT_TAG, '', settings.position, settings.depth, false);
    setExtensionPrompt(EXACT_QUOTES_PROMPT_TAG, '', settings.position, settings.depth, false);
}

/**
 * VectTauri's Core Facts and Story State blocks, set on the prompt. Story State is a local note; Core Facts read the
 * pinned events in a step of `run`, so the run's end cancels the read. A failure logs and the reply goes on without them.
 * @param {object} settings - VectFox settings
 * @param {ReturnType<typeof collectionInUse>} inUse - The chat's collection in use
 * @param {import('../../shared/timed-run.js').TimedRun} run
 * @returns {Promise<string[]|undefined>} IDs of injected pins in the active collection for the shared budget
 */
async function injectCoreFactsAndStoryState(settings, inUse, run) {
    const vecttauri = await import('../vecttauri/index.js');
    if (!run.isCurrent()) return;
    if (settings.story_state_enabled === true) vecttauri.runStoryStateInjection(settings);
    // The collection in use alone, as every other reader of the chat's events: not one unlocked or paused.
    const active = inUse.collection;
    if (!active || active.isPaused || !(settings.eventbase_core_facts_max > 0)) return;
    const core = await run.step({
        kind: STEP_KINDS.databaseListing,
        label: 'reading the pinned events (Core Facts)',
        onFailure: ON_STEP_FAILURE.continueRun,
        fallback: null,
    }, signal => vecttauri.fetchCoreFacts([active], settings, { signal }));
    if (!core || !run.isCurrent()) return;
    const pinsCap = settings._sceneBudget?.caps?.pins;
    const block = formatCoreFactsBlock(core.events, settings, pinsCap ?? Infinity);
    setExtensionPrompt(CORE_FACTS_PROMPT_TAG, block.text, settings.position, settings.depth, false);
    const droppedPins = Math.max(0, core.events.length - block.includedCount);
    if (core.events.length) {
        noteMemoryBlockBudget('pins', { requested: core.events.length, dropped: droppedPins });
    }
    if (droppedPins > 0) {
        const cap = Number.isFinite(pinsCap) ? `The scene's share (${pinsCap} bytes) ` : '';
        const keptBytes = block.includedCount ? new TextEncoder().encode(block.text).length : 0;
        log.domain?.('injection', 'trace', `[Core Facts] ${cap}left out ${droppedPins} of ${core.events.length} pinned event(s); kept ${block.includedCount}${block.includedCount ? ` (${keptBytes} B)` : ''}`);
    }
    if (settings.eventbase_shared_budget !== true || !block.text) return;
    // A split scene budget can leave pins out from the end; only those sent count as delivered.
    const sent = core.events.slice(0, block.includedCount);
    if (!active.collectionId) return;
    return [...new Set(sent.filter(event => event._sortFrame && (
        event._sortFrame === active.registryKey || event._sortFrame === active.collectionId
    )).map(event => event.event_id).filter(id => typeof id === 'string' && id.trim()))];
}

/**
 * The reply step: EventBase retrieval, the Summarizer injection and ghosting. It empties both blocks first on every
 * generation, then runs on any but a quiet prompt (D4 of vectfox-public-api.md): a quiet generation that is not
 * quiet-to-loud brings its own prompt, so it gets no search and none of the last reply's memory. With Search memory on
 * each reply off (should_search_eventbase_on_reply, §3.6 of InternalProject/Vectfox/plans/slash-commands.md), it
 * searches nothing and sends no memory block, the Summarizer injection and ghosting going on by their own switches.
 * @param {object[]} chat - The chat SillyTavern is about to send
 * @param {object} settings - VectFox settings
 * @param {string} type - SillyTavern's generation type
 * @param {number} [contextSize] - Context available to the generation interceptor
 * @param {Function} [onSelected] - Receives the events kept after trimming for this reply.
 * @param {{signal?: AbortSignal|null, onQuoting?: (quote: (loreText: string) => Promise<void>) => void}} [options] -
 *   signal: the user's Stop (src/shared/reply-stop.js), which ends the step at once, with nothing told; onQuoting: handed
 *   the search for the exact quotes, for the caller to run with the text of LoreBase's picks once they are made and this
 *   step has ended. It never throws
 * @returns {Promise<void|{recapIds: string[], pinnedIds: string[], collectionId: string|null, registryKey: string|null, finalize?: Function}>}
 *   When sharing the budget, the caller can finalize the search once all other prompt slots have settled.
 */
export async function runEventBaseReplyStep(chat, settings, type, contextSize, onSelected, { signal = null, onQuoting } = {}) {
    try {
        clearInterceptorPrompts(settings);
        if (isQuietPrompt(type, lastGenerationPastCommands())) {
            log.verbose('VectFox: a quiet prompt gets no memory');
            return;
        }

        if (!isVectFoxEnabled(settings)) {
            log.verbose('VectFox: master switch OFF — skipping retrieval/injection');
            return;
        }

        log.lifecycle(`🐰 VectFox: reply step (type: ${type}, chat length: ${chat?.length || 0})`);

        if (!getCurrentChatId() || !Array.isArray(chat)) {
            log.verbose('VectFox: No chat selected');
            return;
        }

        const minChatLength = settings.min_chat_length ?? 0;
        if (minChatLength > 0 && chat.length < minChatLength) {
            log.warn(`⚠️ VectFox: Not enough messages to inject memory (${chat.length} < ${minChatLength})`);
            log.verbose(`   💡 You need at least ${minChatLength} messages before memory injection starts`);
            return;
        }

        // Search memory on each reply off: no search text, so the reply searches nothing and sends no memory block.
        const isSearchingOnReply = settings.should_search_eventbase_on_reply !== false;
        if (!isSearchingOnReply) log.verbose('VectFox: Search memory on each reply is off, so this reply searches no EventBase memory');
        const queryText = isSearchingOnReply ? buildSearchQuery(chat, settings) : '';
        // The chat's collection for the whole reply, from the one route every reader asks.
        const inUse = collectionInUse(settings);
        warnOfReplyWithoutCollection(inUse, settings, Boolean(queryText));
        // Ghosting takes out only what EventBase has read, and the message just sent settles the turn before it, which
        // auto-sync held back: auto-sync reads it now, beside the search, in a run of its own under the Retrieval
        // timeout that says why when it stops first, and the Summarizer waits for it, so the turn's events are in this
        // prompt's recap and ghosting can take the turn out.
        const retrievalTimeoutMs = resolveRetrievalTimeoutMs(settings);
        // Memories of messages deleted at the chat's end are removed before the search, not beside it: the search
        // would otherwise still find them on the reply right after the resend.
        await settledUnlessAborted(purgeDeletedTailEventsBeforeReply(settings, inUse, retrievalTimeoutMs), signal);
        if (signal?.aborted) return;
        const autoSyncBeforeReply = isGhostingOn(settings) ? runAutoSyncBeforeReply(settings, retrievalTimeoutMs) : null;
        let retrieval;
        if (queryText) {
            // The one path that can route through Agent Mode or StoryArc, whose model calls and searches run inside
            // this run with their own user-set timeouts; the time limit that adds them keeps the run from overruling
            // them.
            retrieval = await runWithinTimeLimit(
                run => runEventBaseRetrieval({ chat, searchText: queryText, settings, chatUUID: getChatUUID(), inUse, run, contextSize, onSelected }),
                {
                    name: EVENTBASE_SEARCH_RUN_NAME,
                    contextLabel: 'EventBase',
                    sourceName: 'event memory',
                    timeLimitMs: resolveEventBaseRetrievalTimeoutMs(settings),
                    signal,
                },
            );
        }

        // What auto-sync reads is kept, so a stopped reply leaves it to finish.
        if (autoSyncBeforeReply) await settledUnlessAborted(autoSyncBeforeReply, signal);
        if (signal?.aborted) return;

        // Which messages EventBase has read (its window record says with the windows its events show, listed once a
        // page load), the recap and the Core Facts / Story State blocks are independent of each other, so they start
        // together, each in a run under the Retrieval timeout: the reply waits for the slowest, not for their sum.
        // Ghosting goes by the record as it stands once its read settles, and splices the chat once all three have.
        const ghostingRead = runWithinTimeLimit(run => loadMessagesReadForGhosting(settings, inUse, run), {
            name: 'Ghosting read',
            contextLabel: 'Ghosting',
            sourceName: 'which messages EventBase has read',
            timeLimitMs: retrievalTimeoutMs,
            signal,
        });
        const isMessageReadToBe = ghostingRead.then(() => messagesReadForGhosting(settings, inUse));

        // The most recent events every turn, apart from the search above. It empties its own block when it is off.
        const summarizerInjection = runWithinTimeLimit(run => runSummarizerInjection(settings, inUse, run), {
            name: 'Summarizer read',
            contextLabel: 'Summarizer',
            sourceName: 'recent event summaries',
            timeLimitMs: retrievalTimeoutMs,
            signal,
        });
        const coreFactsInjection = !settings.eventbase_branch_isolation && (settings.eventbase_core_facts_max > 0 || settings.story_state_enabled === true)
            ? runWithinTimeLimit(run => injectCoreFactsAndStoryState(settings, inUse, run), {
                name: 'Core Facts read',
                contextLabel: 'Core Facts',
                sourceName: 'core facts',
                timeLimitMs: retrievalTimeoutMs,
                signal,
            })
            : Promise.resolve();

        const [isMessageRead, recap, pinnedIds] = await Promise.all([isMessageReadToBe, summarizerInjection, coreFactsInjection]);
        if (signal?.aborted) return;
        // Takes the oldest messages EventBase had read out of this prompt only, after the search text was read.
        try {
            if (!settings.eventbase_branch_isolation) applyGhosting(chat, settings, inUse, isMessageRead);
        } catch (error) {
            log.error('VectFox Ghost: taking messages out of the prompt failed (non-fatal):', error);
        }
        // Last, as it looks for what this prompt's memory and messages do not hold; LoreBase's pick may still run.
        if (queryText && settings.eventbase_exact_quotes === true) {
            onQuoting?.(async (loreText) => {
                try {
                    await injectExactQuotes(chat, settings, inUse, contextSize, { loreText, signal });
                } catch (error) {
                    log.warn('VectFox: looking for the player\'s words in older messages failed, so this reply quotes none:', error);
                }
            });
        }
        if (settings.eventbase_shared_budget === true) {
            return {
                recapIds: inUse.collection?.collectionId ? recap?.eventIds ?? [] : [],
                pinnedIds: pinnedIds ?? [],
                collectionId: inUse.collection?.collectionId ?? null,
                registryKey: inUse.collection?.registryKey ?? null,
                finalize: retrieval?.finalize,
            };
        }
    } catch (error) {
        if (signal?.aborted) return;
        toast.error(`Generation interceptor aborted: ${error.message}`, 'VectFox');
        log.error('VectFox: the reply step failed', error);
    }
}
