/**
 * ============================================================================
 * CHATHISTORY PAGE, STATIC MARKUP
 * ============================================================================
 * The settings panel's ChatHistory page on GUI-DNA, where EventBase is set up: how the
 * EventBase model turns the chat into events, which stored events retrieval brings back,
 * how they are scored, and the prompt that extracts them. Every control keeps the id
 * settings-panel.js wires it by. Pure: builds strings.
 * ============================================================================
 */

import { detail, field, fieldLabel, hint, input, select, selectOption, textarea } from '../../shared/gui-dna/gui-dna-core.js';
import { buttonWithId, cardHeader, sliderNumber, switchRow } from '../../shared/gui-dna/panel-page-genes.js';

const HIDDEN = ' style="display:none;"';

/** A 1-to-10 importance, as the EventBase model rates each event. */
function importanceSlider(id) {
    return sliderNumber({ id, min: 1, max: 10, step: 1, title: 'Importance' });
}

function extractionCard() {
    return `<section class="vfx-card">
        ${cardHeader({ icon: 'fa-wand-magic-sparkles', title: 'EventBase extraction', description: 'How the EventBase model turns each window of the chat into events.' })}
        <div class="vfx-card-body vfx-grid">
            ${field([
                fieldLabel({ text: 'Min importance to store', forId: 'VectFox_eventbase_min_importance_store' }),
                importanceSlider('VectFox_eventbase_min_importance_store'),
                hint({ text: 'Events the model rates below this are dropped before they are stored.' }),
            ], { isAdvanced: true })}
            ${field([
                fieldLabel({ text: 'Max events per window', forId: 'VectFox_eventbase_max_events_per_window' }),
                sliderNumber({ id: 'VectFox_eventbase_max_events_per_window', min: 1, max: 10, step: 1, title: 'Max events' }),
                hint({ text: 'The most events one window may give. A filler scene may give fewer or none.' }),
            ], { isAdvanced: true })}
            ${field([
                fieldLabel({ text: 'Temperature', forId: 'VectFox_eventbase_temperature' }),
                input({ id: 'VectFox_eventbase_temperature', type: 'number', min: 0, max: 2, step: 0.05 }),
                hint({ text: 'Sent only while Send temperature is on (Core → EventBase model).' }),
            ], { isAdvanced: true })}
            ${field([
                fieldLabel({ text: 'Max output tokens', forId: 'VectFox_eventbase_max_tokens', hasHelp: true }),
                input({ id: 'VectFox_eventbase_max_tokens', type: 'number', min: 256, max: 32768, step: 64 }),
                hint({ text: 'The reply\'s cap. A thinking model spends it before it writes any events.' }),
                detail({ text: 'Raise it when extraction fails with "used its entire token limit without answering".' }),
            ], { isAdvanced: true })}
            ${field([
                fieldLabel({ text: 'Extraction timeout (ms)', forId: 'VectFox_eventbase_timeout_ms' }),
                input({ id: 'VectFox_eventbase_timeout_ms', type: 'number', min: 5000, max: 300000, step: 1000 }),
                hint({ text: 'How long one window\'s extraction call may run. Raise it for a slow model.' }),
            ], { isAdvanced: true })}
            ${field([
                fieldLabel({ text: 'Adaptive timeout ceiling (ms)', forId: 'VectFox_eventbase_adaptive_timeout_cap_ms' }),
                input({ id: 'VectFox_eventbase_adaptive_timeout_cap_ms', type: 'number', min: 0, max: 300000, step: 1000 }),
                hint({ text: 'Set above Extraction timeout to adapt to recent calls. 0 turns adaptation off.' }),
            ], { isAdvanced: true })}
            ${field([
                fieldLabel({ text: 'Timed-out windows to split per run', forId: 'VectFox_eventbase_timeout_split_limit' }),
                input({ id: 'VectFox_eventbase_timeout_split_limit', type: 'number', min: 0, max: 10, step: 1 }),
                hint({ text: 'Up to two paid calls per split. 0 keeps normal retries.' }),
            ], { isAdvanced: true })}
            ${switchRow({ id: 'VectFox_eventbase_disable_pipeline', title: 'Wait for each batch', description: 'Slower: each batch is stored before the next is extracted. Off is the faster default.', isSpan: true })}
        </div>
    </section>`;
}

function retrievalCard() {
    const formats = [
        selectOption({ value: 'jsonarray', text: 'JSONArray' }),
        selectOption({ value: 'densetext', text: 'DenseText' }),
        selectOption({ value: 'compactjson', text: 'Compact JSON' }),
        selectOption({ value: 'summaryonly', text: 'Summary only' }),
    ];
    return `<section class="vfx-card">
        ${cardHeader({ icon: 'fa-filter', title: 'EventBase retrieval', description: 'Which stored events reach the prompt, and how they are written there.', actions: buttonWithId({ id: 'VectFox_last_retrieval', text: 'Last retrieval', icon: 'fa-magnifying-glass' }) })}
        <div class="vfx-card-body vfx-grid">
            ${field([
                fieldLabel({ text: 'Events per reply', forId: 'VectFox_eventbase_retrieval_top_k' }),
                sliderNumber({ id: 'VectFox_eventbase_retrieval_top_k', min: 1, max: 32, step: 1, title: 'Events' }),
                hint({ text: 'How many events go into the prompt for each reply, after the re-rank.' }),
            ], { isAdvanced: true })}
            ${field([
                fieldLabel({ text: 'Min importance to retrieve', forId: 'VectFox_eventbase_retrieval_min_importance' }),
                importanceSlider('VectFox_eventbase_retrieval_min_importance'),
                hint({ text: 'Events the model rated below this are never brought back.' }),
            ], { isAdvanced: true })}
            ${field([
                fieldLabel({ text: 'Similarity threshold', forId: 'VectFox_eventbase_score_threshold', hasHelp: true }),
                sliderNumber({ id: 'VectFox_eventbase_score_threshold', min: 0, max: 1, step: 0.05, title: 'Threshold' }),
                hint({ text: 'Events less similar to the query than this are dropped. 0 keeps them all.' }),
                detail({ text: 'Every event search uses it, Agent Mode and StoryArc included. It drops an event on similarity alone, so an important or recent event that matched weakly goes too. 1 keeps only exact matches.' }),
            ], { isAdvanced: true })}
            ${field([
                fieldLabel({ text: 'Injection format', forId: 'VectFox_eventbase_injection_format' }),
                select({ id: 'VectFox_eventbase_injection_format', options: formats }),
                hint({ text: 'Compact JSON skips empty fields. Summary only keeps the least detail.' }),
            ])}
            ${switchRow({ id: 'VectFox_eventbase_shared_budget', title: 'Shared memory budget', description: 'Aim for 15% across memory blocks. Trim search results and skip repeated events.', isSpan: true, isAdvanced: true })}
            ${switchRow({ id: 'VectFox_eventbase_adaptive_budget', title: 'Adaptive memory budget', description: 'Aim for 8% of context for retrieved events. Always keep the top match.', isSpan: true, isAdvanced: true })}
            ${switchRow({ id: 'VectFox_eventbase_compress_lore', title: 'Shorten exact lore copies', description: 'Reference identical LoreBase entries in EventBase summaries sent as system messages.', isSpan: true, isAdvanced: true })}
            <div class="vfx-span">${buttonWithId({ id: 'VectFox_memory_profiles', text: 'Memory profiles', icon: 'fa-users' })}</div>
            ${switchRow({ id: 'VectFox_eventbase_preview_memory', title: 'Preview memory before replies', description: 'Pause before generation to review prepared memories and LoreBase picks.', isSpan: true, isAdvanced: true })}
            ${switchRow({ id: 'VectFox_eventbase_arc_compression', title: 'Compress older StoryArc events', description: 'Shorten older memories in the prompt without editing stored events.', isSpan: true, isAdvanced: true })}
            ${switchRow({ id: 'VectFox_eventbase_context_profile', title: 'Automatic context profile', description: 'Cap memory blocks using the closest input profile from 8k to 1M.', isSpan: true, isAdvanced: true })}
            ${switchRow({ id: 'VectFox_eventbase_scene_budget', title: 'Scene-based memory budget', description: 'Sizes memory by the room the prompt leaves and by what the scene needs from the past.', isSpan: true, isAdvanced: true })}
            ${switchRow({ id: 'VectFox_eventbase_block_allocation', title: 'Split memory between blocks', description: 'Shares the memory budget between events, recap, pins, state and lore by scene.', isSpan: true, isAdvanced: true, isDisabled: true })}
            ${switchRow({ id: 'VectFox_eventbase_thread_recall', title: 'Recall open threads', description: 'Give a relevant pending thread a place in regular search results.', isSpan: true, isAdvanced: true })}
            ${switchRow({ id: 'VectFox_eventbase_date_recall', title: 'Recall by date', description: 'Favor an event from the exact story date you type (YYYY-MM-DD).', isSpan: true, isAdvanced: true })}
            ${switchRow({ id: 'VectFox_eventbase_exact_quotes', title: 'Quote exact words', description: 'Name something no memory holds, and the old message that says it is quoted.', isSpan: true, isAdvanced: true })}
            ${field([
                fieldLabel({ text: 'Quote similar wording', forId: 'VectFox_eventbase_quote_similarity', hasHelp: true }),
                sliderNumber({ id: 'VectFox_eventbase_quote_similarity', min: 0, max: 1, step: 0.01, title: 'Similarity' }),
                hint({ text: 'How close “the silvery key” must be to “the key of silver”. 0 needs the very words.' }),
                detail({ text: 'When your very words are nowhere, up to 30 short expressions of older messages that share one of them go to your embedding provider in one request. Charges may apply. Too high finds nothing, too low quotes the wrong thing. The right number depends on the model: Query Tester shows the scores.' }),
            ], { isAdvanced: true })}
            ${switchRow({ id: 'VectFox_eventbase_state_hints', title: 'Character state hints', description: 'Trace changes in feelings, their direction and who learned private information.', isSpan: true, isAdvanced: true })}
            ${switchRow({ id: 'VectFox_eventbase_character_evolution', title: 'Character evolution', description: 'Track turning points in new events and recall changes without rewriting character cards.', isSpan: true, isAdvanced: true })}
            ${switchRow({ id: 'VectFox_eventbase_memory_aware_extraction', title: 'Show stored events to the extractor', description: 'Shows the extractor nearby stored events, to skip repeats and link changes.', isSpan: true, isAdvanced: true })}
            ${switchRow({ id: 'VectFox_eventbase_version_labels', title: 'Mark outdated events', description: 'Notes on an event when a later one about the same people or item exists.', isSpan: true, isAdvanced: true })}
            ${switchRow({ id: 'VectFox_eventbase_presence_hints', title: 'Presence hints', description: 'Flag characters outside the known audience of a private memory.', isSpan: true, isAdvanced: true })}
            ${field([
                fieldLabel({ text: 'Core facts to inject', forId: 'VectFox_eventbase_core_facts_max' }),
                sliderNumber({ id: 'VectFox_eventbase_core_facts_max', min: 0, max: 30, step: 1, title: 'Pinned events' }),
                hint({ text: 'Pinned events are always injected. 0 turns Core Facts off.' }),
            ])}
        </div>
    </section>`;
}

function rerankWeightsCard() {
    const weights = [
        { id: 'VectFox_eventbase_rerank_w_cosine', text: 'Cosine', hintMarkup: hint({ text: 'How close the event\'s meaning is to the current turn.' }) },
        { id: 'VectFox_eventbase_rerank_w_importance', text: 'Importance', hintMarkup: hint({ text: 'The importance the model gave the event when it stored it.' }) },
        { id: 'VectFox_eventbase_rerank_w_persist', text: 'Persist', hintMarkup: hint({ text: 'A bonus for events the model expects to matter later.' }) },
        { id: 'VectFox_eventbase_rerank_w_recency', text: 'Recency', hintMarkup: hint({ text: 'Newer events score higher.' }) },
    ];
    const reset = buttonWithId({ id: 'VectFox_eventbase_reset_weights', text: 'Reset to defaults', icon: 'fa-rotate-left' });
    return `<section class="vfx-card is-advanced">
        ${cardHeader({ icon: 'fa-scale-balanced', title: 'EventBase re-rank weights', description: 'How retrieved events are scored. The four are saved adding up to 1.', actions: reset })}
        <div class="vfx-card-body vfx-grid">
            <div id="VectFox_eventbase_cosine_plugin_warning" class="vfx-notice is-warning vfx-span"${HIDDEN}><i class="fa-solid fa-triangle-exclamation"></i><p class="vfx-notice-text">Cosine is off: Standard without the Similharity plugin returns no vector scores, so its share goes to the other three.</p></div>
            ${weights.map(({ id, text, hintMarkup }) => field([
                fieldLabel({ text, forId: id }),
                input({ id, type: 'number', min: 0, max: 1, step: 0.05 }),
                hintMarkup,
            ])).join('')}
        </div>
    </section>`;
}

function extractionPromptCard() {
    const reset = buttonWithId({ id: 'VectFox_eventbase_prompt_reset', text: 'Reset to default', icon: 'fa-rotate-left' });
    return `<section class="vfx-card">
        ${cardHeader({ icon: 'fa-file-pen', title: 'EventBase extraction prompt', description: 'The whole prompt sent for each window. Empty sends the built-in one.', actions: reset })}
        <div class="vfx-card-body vfx-grid">
            ${field([
                fieldLabel({ text: 'Prompt', forId: 'VectFox_eventbase_custom_prompt', hasHelp: true }),
                textarea({ id: 'VectFox_eventbase_custom_prompt', rows: 12, isCode: true }),
                hint({ text: '{{text}} marks where the chat excerpt goes, {{maxCount}} the event cap.' }),
                detail({ text: 'Until you edit it, the box shows the built-in prompt for the CJK tokenizer on the Core page, and Reset to default goes back to it. Events are written in the chat\'s own language under every tokenizer: under Chinese, Japanese or Korean, a chat written in another language is read with the Others prompt instead. When a chat not written in Chinese, Japanese or Korean has text in one of them in a window, the model is told to keep the chat\'s language at the top of the prompt and again at {{storyLanguageNotice}}.' }),
            ], { isSpan: true })}
        </div>
    </section>`;
}

/** VectTauri's always-injected current-situation note, rebuilt from event extraction runs. */
function storyStateCard() {
    return `<section class="vfx-card">
        ${cardHeader({
            icon: 'fa-map-location-dot',
            title: 'Story State',
            description: 'A short note on the current situation, injected every reply and updated by EventBase.',
            actions: buttonWithId({ id: 'VectFox_story_state_update', text: 'Update now', icon: 'fa-rotate' }),
        })}
        <div class="vfx-card-body vfx-grid">
            ${switchRow({ id: 'VectFox_story_state_enabled', title: 'Use Story State', description: 'Build and inject the note. Off leaves the stored note untouched.', isSpan: true })}
            ${switchRow({ id: 'VectFox_story_state_locked', title: 'Lock the note', description: 'Stop automatic updates while keeping the current text.', isSpan: true })}
            ${field([
                fieldLabel({ text: 'Update every N windows', forId: 'VectFox_story_state_update_every' }),
                sliderNumber({ id: 'VectFox_story_state_update_every', min: 1, max: 20, step: 1, title: 'Windows' }),
                hint({ text: 'How many extraction windows between automatic updates.' }),
            ])}
            ${field([
                fieldLabel({ text: 'Max note characters', forId: 'VectFox_story_state_max_chars' }),
                sliderNumber({ id: 'VectFox_story_state_max_chars', min: 300, max: 8000, step: 100, title: 'Characters' }),
                hint({ text: 'The model\'s note is cut at a line end. Save refuses a longer one you typed.' }),
            ])}
            ${field([
                fieldLabel({ text: 'Max update tokens', forId: 'VectFox_story_state_max_tokens' }),
                sliderNumber({ id: 'VectFox_story_state_max_tokens', min: 100, max: 4000, step: 100, title: 'Tokens' }),
                hint({ text: 'The cap for one Story State model call.' }),
            ])}
            ${field([
                fieldLabel({ text: 'Note', forId: 'VectFox_story_state_text' }),
                textarea({ id: 'VectFox_story_state_text', rows: 8 }),
                hint({ text: 'This chat\'s note. Save keeps your edit; the next update starts from it.' }),
            ], { isSpan: true })}
            <details class="vfx-span" id="VectFox_story_state_excluded" hidden>
                <summary>Note excluded after a story change · never injected</summary>
                <pre></pre>
            </details>
            <div class="vfx-span">
                ${buttonWithId({ id: 'VectFox_story_state_save', text: 'Save note', icon: 'fa-floppy-disk' })}
                ${buttonWithId({ id: 'VectFox_story_state_undo', text: 'Undo last change', icon: 'fa-rotate-left' })}
                ${buttonWithId({ id: 'VectFox_story_state_rebuild', text: 'Rebuild from whole chat', icon: 'fa-rotate-left' })}
                ${buttonWithId({ id: 'VectFox_story_state_clear', text: 'Clear note', icon: 'fa-trash-can', kind: 'danger' })}
            </div>
        </div>
    </section>`;
}

/**
 * The ChatHistory page's cards: EventBase extraction, retrieval, re-rank weights and extraction prompt.
 *
 * @returns {string}
 */
export function chatHistoryPageMarkup() {
    return extractionCard() + retrievalCard() + rerankWeightsCard() + extractionPromptCard() + storyStateCard();
}
