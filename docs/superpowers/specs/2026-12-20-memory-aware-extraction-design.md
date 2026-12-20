# EventBase: memory-aware extraction (skip what is known, link what changed)

Date: 2026-12-20. Status: approach and behavior chosen by the user in chat; this document awaits their approval.

## Intent

Today the EventBase model reads a window of messages and nothing else (`buildPart` in `eventbase-extractor.js`), so it
cannot know what memory already holds. A scene that continues over several windows, or a fact that comes back, is
written again; the duplicates stay stored, and only the read-time rule (`isDuplicateEvent` in `eventbase-retrieval.js`)
keeps them out of each injection, a rule measured on 20/12 to over-merge distinct moments (80 pairs on 89 events).
And when a fact changes ("Tav sells the breastplate" 300 messages after buying it), nothing ties the new event to the
old one, so both can be injected side by side.

The user wants the model to see, with each window, the stored events most likely to matter, and to answer: nothing
new here (skip), this changes event X (write it, linked), or new (as today). No extra LLM call. The link is the
groundwork for bi-temporal supersession (roadmap §3.1-5), which stays a separate project.

The user fills memory mostly through auto-sync (one window per reply), rarely by reading long chats at once.

## Goals

- Fewer stored events that repeat a stored event with nothing new.
- A new event that changes a stored fact carries `updates: <event_id of the old one>`.
- No extra LLM call per window; the added cost is one or two database reads and the neighbors' input tokens.
- Every skip and every link is visible in the log and counted in the run's end summary, so under-extraction can be seen.
- Behind a setting, off by default, so it can be compared on and off before being turned on.

## Non-goals

- No change to retrieval, ranking, dedup or injection: `updates` is stored, nobody reads it yet.
- No `valid_to` / `invalidated_by`, no penalty on updated events (that is supersession, §3.1-5).
- No edit of stored events: the old event is never rewritten or deleted.
- No UI showing links (Database Browser, StoryArc) in this project.
- Full visibility during a bulk read in parallel (see Known limit).

## Anti-goals

- A real new moment skipped because a stored event looks similar. This is the main risk; it is why skips are logged
  and counted and the setting ships off.
- A window marked extracted while the reply was unusable: a reply holding only "known" markers is a valid read, a
  reply that cannot be parsed still fails the window as today.
- An extraction that fails or stalls because the neighbor read failed: without neighbors, the window is read as today.
- Neighbors from other chats' collections silencing a moment that is new in this chat.

## Approaches considered

What the model does with a known event:

- A. Skip it only. Simplest, no schema change, but a change is either skipped or written with no tie to the old event.
- **B. Skip it when nothing is new, otherwise write the new event with `updates` (picked).** The main value plus the
  link, schema 1.7, retrieval untouched.
- C. B, and retrieval already penalizes the updated event. More value now, but two projects at once and no measure.

Which neighbors to show:

- 1. The 5 most similar to the window's text. One search, finds distant facts, but raw dialogue matches event
  summaries poorly, so the continuation of the scene in progress, the main source of repeats in auto-sync, can be missed.
- **2. Recent and similar (picked).** The events of the 2 windows before this one, plus the most similar, merged
  without repeats, at most 6. Covers the continuing scene and the distant fact; costs a second read.
- 3. Recent only. No search, no delay, but loses the links to distant facts, which are the reason for B.

The user picked B and 2.

## Design

### Setting

- `eventbase_memory_aware_extraction`, boolean, default `false`. A checkbox on the ChatHistory page near the other
  extraction options, "Show stored events to the extractor", with a help text that says what it does, that it adds a
  database read before each window (so a short delay before each reply in auto-sync) and some input tokens, and that
  skipped events are listed in the console.
- Off: extraction is byte-for-byte today's (same prompt, same requests).

### Neighbor selection, per window, before its extraction call

- Source: the collection the window's events are written to (the run's `collectionId`), never other collections.
- **Only earlier events (builder check, my call).** Both reads keep only events whose window starts before this
  window (`source_window_start < windowStart`). A window read after later ones are stored (resend passes, recovery,
  backfill before the auto-sync marker) therefore never sees the future: it cannot skip a first occurrence as known
  because a later event recalls it, nor write `updates` pointing forward in time.
- **Recent:** among those, the events of the 2 latest windows stored before this one, by `timeline_sort_key`, the latest
  last, at most 3. With a window overlap (Vectorize Content), the previous window shares messages with this one and its
  events count as recent: they are the likeliest repeats.
- **Similar:** a vector search of the window's excerpt text (the messages as cleaned for the prompt, without the
  reasoning blocks, capped for the search the way search text is capped today), top 3 after the earlier-only filter (my call, to bound tokens
  and false skips: the setting `eventbase_score_threshold` defaults to 0, which keeps every match however unrelated),
  at that threshold when the user set one, on the same search path retrieval uses (`searchEventCollection`).
- Events of the window's own run not yet stored cannot be read (see Known limit).
- **Read-again runs without the block (my call).** A read-again replaces the stretch's earlier events, including the
  ones a neighbor would show, and a reply of only `known` items would be an empty read that deletes the window's
  earlier events (`windowsReadEmpty`): the moment would end up stored nowhere. Read-again reads as today.
- Merge: recent first, then similar not already in, at most 6 in all. An empty result means the window is read as today.
- In auto-sync before a reply, the reads are one step of the timed run, named like the run's other steps (e.g.
  "reading stored events near messages 812–813"), cancelled by Stop and by the run's end like the extraction call.
- A read that fails or times out: log a warning, extract without neighbors. Never fails the window.

### Which connection reads a window with neighbors

- The simple profile (`eventbase_simple_profile_id`) takes short exchanges, which auto-sync windows usually are; a
  lighter model would then make most skip decisions. A window whose neighbor block is not empty goes to the main
  EventBase connection, as an excerpt with reasoning already does (`extractionRoute`); a window with no neighbors
  routes as today (my call; the user has no simple profile set today, so this changes nothing for them now).

### What the model receives

- A block added outside the prompt template, the way the story-language notice is, so it also applies when the user
  has a custom extraction prompt (`eventbase_custom_prompt` replaces the whole template). Placed after the instructions
  and before the excerpt is the builder's call; it must not break the excerpt's position for prompt caching more than
  needed.
- Each neighbor gets a short id `M1`…`M6` and is shown compactly: `event_type`, `DateTime` when set, `characters`,
  `summary`, `result` when set. No other fields.
- Instructions, in the prompt's language mode (`prompts-i18n.js` handles the intl/CJK variants):
  - These are events already in memory, for comparison only; they are not part of the excerpt and are never a source
    of events.
  - If the excerpt shows something one of them already records, with nothing new, do not write it; add an item
    `{"known": "M2"}` instead.
  - If the excerpt changes what one of them records (an object changes hands, someone dies or is freed, moves,
    a relationship or status flips, a plan succeeds or fails), write the new event as usual and add `"updates": "M3"`.
  - Anything else: as without this block.

### Reading the reply

- The reply parser must accept them: `parseJsonArrayFromLlm` is called with `identKeys` `event_type`, `summary`,
  `importance` and rejects an array whose objects carry none of them (`llm-provider-call.js`, `isRecordArray`), so
  `known` joins the extractor's `identKeys` when the block was sent.
- Items shaped `{"known": "<id>"}` are taken out of the array before validation and before the per-window cap; they
  are counted, never stored, and never count against `eventbase_max_events_per_window`.
- A reply whose array holds only `known` items is a valid empty read: the window is marked extracted, as for `[]`.
  (Today a reply with items and no valid event fails the window; that rule must not catch this case.)
- `updates` on an event: an id from this window's block is replaced by that neighbor's `event_id`; an unknown id, a
  malformed value, or an id given by `known` and `updates` at once keeps the event and drops the field, with a log line.
- When a window is split into parts (token budget, timeout halving), every part gets the same neighbor block and
  ids, and the `known` / `updates` of all parts are gathered for the logical window.

### Schema 1.7

- `EVENTBASE_SCHEMA_VERSION` becomes 1.7; `updates` is an optional string (`event_id`), absent when not set.
- Stored in the event's payload like the other fields; not part of the embedded text (`buildEmbedText` unchanged).
- Events of older schemas are read as today; nothing is migrated.

### Token budget

- The neighbor block is part of the prompt for the token planning (`planExtractionCalls` / `planPromptParts`), so a
  window under `eventbase_input_tokens` / `eventbase_context_tokens` still fits.

### Observability

- Per window, verbose log: neighbors shown (ids, event types, recent/similar), skips (`known` ids) and links.
- Run end summary (the existing "extracted N event(s)" line and its toast): adds "K skipped as already known, L linked
  as updates" when the setting is on and either is above 0.
- **How it is judged (user's choice): a copy of a chat, read with and without the setting, and the counts.** The
  Recall Lab cannot compare extractions: it makes no extraction call and matches labels by `event_id`, which differs
  between two extractions of the same chat (`Doc/features/recall-lab.md`). So the user reads a copy of a chat twice
  (off, then on, into separate collections), compares the stored event counts, and reads the console list of skipped
  windows to spot false skips by eye. The per-window skip log must therefore show, for each `known`, the excerpt's
  window range and the neighbor's summary, enough to judge without opening anything. No Recall Lab change; extending it
  to match events by chat position is a separate project. The user documentation describes this procedure.

### Known limit

- Reading many windows in parallel (bulk read, catch-up): a window does not see the events of the windows in its own
  batch or of the previous batch, still being stored while the next one is extracted: up to 2 × concurrency − 1
  windows, 5 at the default 3, 15 at the maximum 8. An auto-sync that catches up several windows also reads 3 at a time. Accepted, because the user's main path is
  auto-sync, one window at a time, where the previous window is stored before the next is read. Documented in the
  user doc; the run does not change its parallelism for this.

### Documentation

- `Doc/features/eventbase.md`: the setting, what the model is shown, what skip and link mean, the cost, the known limit,
  how to compare it in the Recall Lab.
- README feature list / ChatHistory section and `Doc/HISTORIQUE-ET-ROADMAP.md` §3.1-6 updated (partially done:
  extraction sees memory; supersession §3.1-5 still open, now with stored links).

### Tests

- Pure core functions (neighbor merge, recent-window stretch, reply sorting into events / known / updates, id mapping)
  with unit tests; the extractor's prompt with and without the block; a reply of only `known` items marks the window
  extracted; a failed neighbor read leaves the window read as today; setting off sends exactly today's prompt.

## Left to the builder

- How to read the recent events on each backend: on Qdrant a payload range filter on `source_window_end`; on the
  Standard/Vectra backend whatever is cheapest (a filtered query if available, otherwise the existing listing, possibly
  through the StoryArc events cache), as long as it stays bounded on large collections.
- The exact prompt wording and its translations, within the rules above.
- Where the block sits in the prompt, and the step label wording.
- The time limit for the neighbor read inside auto-sync (a few seconds; past it, no neighbors).
- Whether forks and copies need anything for `updates` (it holds an `event_id`; if a fork rewrites ids, the link may
  point to the source chat's id, which is acceptable as long as nothing breaks).
