# EventBase: read `updates` at recall (superseded facts and their replacements)

Date: 2026-12-20. Status: design accepted in chat ("go"); implementation follows this document.

## Intent

Memory-aware extraction (schema 1.7) stores `updates: <event_id>` on a new event that changes an older stored
event. The link is written, remapped and cleaned, but nothing reads it at recall: an old fact and its replacement can
be injected side by side with no sign of which one is current. The 15-turn RP loop produced exactly one real
`updates` link (turn 7, a promise changed); its value is zero until the memory block shows the change.

This project is the read side of the link: when a retrieved event is superseded, the prompt must say so and must show
the replacement (or, where the replacement is not injected, its summary). No new LLM call, no store deletion, no
rewrite of the old event.

## Goals

- A superseded event is never injected without a sign of its replacement and the current state.
- When the replacement is in the same collection and on the current branch, the replacement is pulled into the block
  (plain EventBase and Agent Mode) so the model sees the full current event, not only a summary.
- The chain is readable: `superseded_by` names the newest event that replaced the old one; `updates` names the earlier
  event a record changes. The prompt shows both marks, with the referenced summary when that event is not in the block.
- Works for the plain block (including Agent Mode) and for StoryArc's compact block. StoryArc gets the summary in the
  mark; it does not pull the replacement event (its block is a compact chain with its own byte budget).
- Zero new model calls, no new setting: a collection with no `updates` links is byte-for-byte unchanged.
- Measurable: Recall Lab's false-supersession metric counts a stale event injected **without** its resolution; a stale
  event injected with its replacement, or with its replacement's summary in the mark, is resolved and not counted.

## Non-goals

- No deletion or rewrite of stored events; no `valid_from`/`valid_to`, no `supersedes` field, no history UI.
- No change to retrieval ranking, dedup, thresholds or selection: resolution runs after selection, on the block's
  events. A pulled replacement is a linked correction, not a new search hit.
- No backward expansion: when only the newest event is retrieved, the old event is not pulled (its summary is put in
  the `updates` mark instead). The stale-fact bug is about old events retrieved without their replacement.
- No cross-collection or archive link following: links resolve inside the collection that holds the event.
- No extraction change; the 4 096-token thinking truncation and the two-copy protocol are separate work.
- No UI for editing links or seeing them in the Database Browser in this project.

## Behavior

For each event selected into the block, in the event's own collection (when that collection is indexed):

1. **Forward chain.** Starting from the event, follow every `updates` branch forward (the events that update it), at
   most 6 events in total, stopping on a cycle or a missing record. `superseded_by` names the newest reachable
   event; the other linked branches are shown as earlier updates. A link to an event not on the current branch (own
   collection, branch isolation) is ignored.
2. **Pull the replacements.** In the plain block, the missing events of every branch are added to the block, newest
   first, before the event they supersede. A replacement that was already selected is promoted before the old event.
   This keeps the current fact inside a byte budget: a prefix trim can drop the old event but not the newest
   replacement. At most 8 events are added per block; when the branches exceed the cap, the newest events are kept
   and `superseded_by` still names the newest one.
3. **Marks.**
   - On a superseded event: `_supersededBy = { eventId, position, summary? }` where the target is the **newest**
     event of its forward chain. The summary is attached only when that event is not in the final block.
   - On every event that changes another: `_updates = { eventId, position, summary? }` with the **direct** target of
     its stored link; the summary is attached only when the target is not in the final block.
   - Both marks also apply to pulled events: an intermediate event in a chain is itself superseded and updates its
     predecessor.
4. **Injection.** `superseded_by` and `updates` appear in JSON (as strings), dense text (own lines) and summary-only
   (inline mentions). A header note explains both marks and the `— <summary>` suffix. `changed_since` is suppressed on
   an event that has an explicit `superseded_by`, because the link is stronger evidence than the subject heuristic.
5. **StoryArc.** Its block is compact and budget-cut from the end; pulling an event there could be cut away. StoryArc
   therefore keeps its events and gets the marks with the referenced summary inline (`superseded_by: msg N — summary`).
   The header note is added when any mark is present.

## Design

### Where the links live at recall time

`eventbase-subject-index.js` already holds, per collection, the derived state built from the whole-collection listing
and kept current by inserts, removals and edits. It gains an update projection:

- `records`: every event's `{ position, summary, window }` (compact; the summary comes from `event.summary` or the
  first line of `event.text`), so a chain can be followed and displayed without reading the collection again.
- `full`: the full event for events that carry `updates` (the only events that can ever be pulled into a block).
- `targetOf` / `updatersOf`: the direct link and its reverse, for chains and for multiple updaters.

`addIndexedEvents`, `forgetIndexedEvents` and `indexCollectionEvents` update it with the rest of the index. The three
paths that rewrite `updates` through `writeStoredFields` (window replacement, compaction, deleted-tail purge) refresh
the index after a successful write. `_readEventWindowsInto` keeps `text` on the listed events so the compact summary
can be derived; the listing array is temporary, and only the compact records plus the updaters' full events are kept.

### Resolution

A pure core, `eventbase-updates-core.js`, takes the selected events plus an injected lookup and branch check and
returns the expanded events with `_supersededBy` / `_updates` attached. It has no I/O and no imports from the store, so
the chain rules (cycles, multiple updaters, caps, missing targets, summary fallback) are tested without Qdrant.

`formatRetrievedMemories` calls it after branch filtering and memory consolidation, before the marks and annotations
it already computes. `collectionIdOf` reads the event's `_sortFrame` (own collection frames resolve to the own
collection; other frames are parsed as registry keys); `lookupFor` is `updateLookupFor(collectionId)`; the branch
check is the existing `verified` predicate for the own collection and always true for other collections. An event
from a collection that is not indexed is left untouched.

The plain budget trim keeps a prefix of the events array. Pulled and promoted chain events sit before their old
event, so a prefix that contains the old event contains its replacement. The reserved recall seat is expanded to its
required chain events when it is promoted, so it cannot keep a stale event alone. `changedSince` is masked for events
with `_supersededBy`.

### Recall Lab

`evaluateMatchedQuestion` gains an optional `resolvedEventIds`. `staleInjectedIds` keeps every stale ID injected;
`unresolvedStaleInjectedIds` is the subset not in `resolvedEventIds`, and `falseSupersessionCount` /
`falseSupersessionRate` use that subset. Existing runs and tests without resolved IDs are unchanged. The EventBase
adapter computes `resolvedEventIds` from the preview's selected events: a superseded event is resolved when its
replacement event is in the injected set, or when its `_supersededBy` carries the replacement's summary. The fixture
gets `updates` links on the pairs it already labels as stale (compass, wedding, wound, emerald), so the dataset can
be replayed once a real collection carries those links.

## Known limits

- A collection not listed into the subject index (or a listing that failed) resolves no links; the block is as before.
- Only the own collection's listing is guaranteed at reply time. Another chat's locked collection resolves links only
  if that collection was listed in this page load.
- When several branches update one event, all linked branches are included up to the cap; a branch older than the cap
  can be cut, and `superseded_by` still names the newest. A link the extractor did not write cannot be shown.
- Shared-budget finalize and the recap/Core Facts dedup can remove a pulled replacement that is already in another
  block; the old event's mark then still names it, and the model sees it in that other block. No summary is added in
  that case.
- StoryArc shows the replacement's summary, not its full event; its byte budget is untouched.
- Recall Lab still counts a stale event injected with its replacement as `staleInjected` (the raw count); only the
  false-supersession count treats it as resolved. A real end-to-end run needs a collection that actually holds
  `updates` links (the current 89-event collection was extracted before the link existed).
- The 4 096-token thinking truncation, the two-copy extraction protocol and the TauriTavern RP evaluation stay open.

## Tests

- `tests/eventbase-updates-core.test.js`: chain, newest replacement, intermediate marks, all branches, cycle,
  missing target, caps, summary fallback, branch filter, ordering.
- `tests/eventbase-subject-index.test.js`: link projection, edits/removals/rewrites, summary from text.
- `tests/eventbase-memory-block.test.js`: plain block pulls and marks; budget keeps the replacement when the old
  event fits; reserved seat; StoryArc marks with summary; no links = unchanged output.
- `tests/recall-lab-core.test.js` / `recall-lab-match-core.test.js`: resolved stale is not false supersession;
  unresolved stale still is; fixture links.
- `tests/docs-truth.test.js` and coverage floors follow the documented behavior.

## Decision

Implement the forward-only read: pull the linked branches in the plain block, mark both ends of the chain, name the newest branch in `superseded_by`, give
StoryArc the summary fallback, and refine Recall Lab's false-supersession count to resolved vs unresolved. No new
setting and no new model call.
