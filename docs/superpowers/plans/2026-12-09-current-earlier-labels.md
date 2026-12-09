# Outdated-Event Labels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mark each injected EventBase event whose subject has a newer event in the chat's memory with "changed since msg N (may be outdated)", at no model call and no collection read at reply time.

**Architecture:**
- A pure module gives each event its subject keys and decides the labels.
- A small in-memory index per collection maps each key to its newest position. It is built from the whole-collection listing that `loadEventWindows` already makes once per page load, and kept current on insert and on every announced removal.
- The reply workflow reads the index, passes the labels to the two block formatters, and a setting turns it off.

**Tech Stack:** Plain ES modules, Vitest (`npm test` runs tests plus eslint, knip, jscpd).

**Spec:** `docs/superpowers/specs/2026-12-09-current-earlier-labels-design.md`

## Global Constraints

- No LLM call, no embedding, and no collection read at reply time. The index is fed only by the existing `loadEventWindows` listing, `insertEvents` and removal announcements.
- An outdated event is never removed or reordered; only a label is added.
- The wording stays soft. Block text is in English:
  - dense line: `changed_since: msg N (may be outdated)`;
  - JSON field: `changed_since: "msg N (may be outdated)"`;
  - summary-only and StoryArc lines: ` (changed since msg N, may be outdated)`.
- The header sentence appears only when at least one event is labelled.
- The Core Facts block and the Summarizer block are untouched.
- Setting `eventbase_version_labels`: default `true`. A switch titled "Mark outdated events" sits in the Advanced view of the ChatHistory page, beside "Injection format".
- With the setting off, the block is byte-identical to today's.
- Comments, log lines and docs follow the house voice (plain sentences, no "fix"/"bug" wording). Settings are read from `extension_settings.vecttauri`. No dependency is added.

## Review Focus

1. **A stale index after a removal.** Once an event is deleted (Database Browser, compaction, a deleted route), it must stop marking older events. Pinned by Task 2's "forgets removed events and falls back to the next newest".
2. **Index not loaded yet.** With auto-sync off, or right after a page load, labels come from comparisons inside the block only, with no error. Pinned by Task 3's "labels from the block alone when the index is empty".
3. **Archives mixed into the block.** An archive event (`_sortFrame` set) is compared only with events of its own frame, never with the chat's index. Pinned by Task 1's "compares only within one frame".
4. **Same window, same key.** Two events of one window that share a key do not mark each other (a tie is not "newer"). Pinned by Task 1.
5. **Names differing only in case or spacing** count as one subject (`" Elena"`, `"elena"`). Pinned by Task 1.

---

### Task 1: Subject keys and label decision (pure)

**Files:**
- Create: `src/features/eventbase/eventbase-subject-keys-core.js`
- Test: `tests/eventbase-subject-keys-core.test.js`

**Interfaces:**
- Produces:
  - `subjectKeysOf(event: object) => string[]`.
    - Families by `event_type`:
      - `link`: relationship_change, promise_or_oath, betrayal;
      - `place`: location_change, travel;
      - `state`: character_state_change, death;
      - `allegiance`: faction_change;
      - `item`: item_acquired, item_lost.
    - For every family but `item`, there is one key: `${family}:${names}`, where names are the event's `characters`, each `String(...).trim().toLowerCase()`, empty ones dropped, de-duplicated, sorted and joined with `|`.
    - For `item`, there is one key per item: `item:${normalisedItem}`.
    - The result is `[]` for any other type, or when there is no name (or no item for `item`).
  - `changedSinceLabels(blockEvents: object[], newestByKey: (key: string) => number|null) => Array<number|null>`.
    - Gives one entry per block event, in the same order. The entry is the greatest `source_window_end` that is strictly greater than the event's own `source_window_end`, taken over all of the event's keys. It is looked up both through `newestByKey`, but only for events with no `_sortFrame`, and among the other block events of the same `_sortFrame`. The entry is `null` when nothing is newer.

- [ ] **Step 1: Write the failing tests.**
  - `it('gives one key per family and the sorted, normalised cast')`: `relationship_change` with `[' Elena', 'marc', 'Elena']` gives `['link:elena|marc']`. `promise_or_oath` with `['Marc','Elena']` gives the same key.
  - `it('gives one key per item')`: `item_lost`, `items: ['Sword', 'ring']` gives `['item:sword', 'item:ring']`.
  - `it('gives no key to other types or to an event with no name')`: `combat` gives `[]`. `travel` with `characters: []` gives `[]`.
  - `it('labels an event whose key has a newer position in the index')`: the block holds an oath at end 10, and the index says `link:elena|marc → 40`. Expect `[40]`.
  - `it('labels from newer events inside the block')`: the block holds an oath at end 10 and a betrayal by the same pair at end 30, and the index is empty. Expect `[30, null]`.
  - `it('does not label a tie or an older index entry')`: the index gives the event's own end, or a lower one. Expect `null`.
  - `it('compares only within one frame')`: an archive event (`_sortFrame: 'a'`) at end 5 and a chat event of the same key at end 50. Expect the archive entry to be `null`. Also check that `newestByKey` is never called for the archive event.
  - `it('never labels across families')`: a `combat` and a `relationship_change` with the same characters. Expect `null` for both.

- [ ] **Step 2: Run and see them fail.**
  Run: `npx vitest run tests/eventbase-subject-keys-core.test.js`
  Expected: FAIL (the module is missing).

- [ ] **Step 3: Implement both functions.**

- [ ] **Step 4: Run and see them pass.** Same command. Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/features/eventbase/eventbase-subject-keys-core.js tests/eventbase-subject-keys-core.test.js
  git commit -m "feat: give EventBase events subject keys and decide which a newer event has changed"
  ```

### Task 2: The subject index, fed by the listing, inserts and removals

**Files:**
- Create: `src/features/eventbase/eventbase-subject-index.js`
- Modify:
  - `src/features/eventbase/eventbase-store.js`:
    - `_readEventWindows`: after a successful listing, index its items' metadata;
    - `insertEvents`: index the stored events after a successful insert;
    - `clearCachesForDeletedOrImportedCollection`: forget the collection.
  - `src/features/eventbase/eventbase-announcements.js`: `announceEventsRemoved` calls `forgetIndexedEvents(collectionId, eventIds)` before telling listeners. `null` means the whole collection was emptied.
- Test: `tests/eventbase-subject-index.test.js`

**Interfaces:**
- Consumes: `subjectKeysOf` (Task 1).
- Produces:
  - `indexCollectionEvents(collectionId: string, events: object[]) => void`: replaces the collection's index with these events.
  - `addIndexedEvents(collectionId: string, events: object[]) => void`: does nothing for a collection not indexed yet, because the next listing will include these events.
  - `forgetIndexedEvents(collectionId: string, eventIds: string[]|null) => void`: `null` drops the collection's index entirely.
  - `newestPositionOf(collectionId: string, key: string) => number|null`: `null` when the collection is not indexed or the key is unknown.
  - `isCollectionIndexed(collectionId: string) => boolean`.
  - Keyed by the bare collection ID, the one `insertEvents` and `announceEventsRemoved` receive. `_readEventWindows` has a registry key; use `parseRegistryKey(registryKey).collectionId`.
  - Each removal must restore the next-newest position of the key. Keep, per key, the positions by `event_id`.

- [ ] **Step 1: Write the failing tests.**
  - `it('gives the newest position of a key across indexed events')`.
  - `it('adds inserted events to an indexed collection and ignores a collection not indexed')`.
  - `it('forgets removed events and falls back to the next newest')`: positions 10 and 40, remove the event at 40, expect 10. Remove the other, expect `null`.
  - `it('drops a collection emptied as a whole')`: `forgetIndexedEvents(id, null)` makes `isCollectionIndexed` false.
  - `it('is fed by announceEventsRemoved')`: index a collection, call `announceEventsRemoved(id, [eventId])` from `eventbase-announcements.js`, and expect the position to be gone.

- [ ] **Step 2: Run and see them fail.**
  Run: `npx vitest run tests/eventbase-subject-index.test.js`
  Expected: FAIL.

- [ ] **Step 3: Implement the module and the four hooks.** Each hook is one call; the store's own behaviour does not change.

- [ ] **Step 4: Run** the new test plus `tests/eventbase-deleted-messages.test.js`, `tests/eventbase-window-replacement.test.js` and `tests/eventbase-shorter-chat.test.js`. Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/features/eventbase/eventbase-subject-index.js src/features/eventbase/eventbase-store.js src/features/eventbase/eventbase-announcements.js tests/eventbase-subject-index.test.js
  git commit -m "feat: keep an in-memory index of each EventBase subject's newest event"
  ```

### Task 3: Labels in the block, the setting and the docs

**Files:**
- Modify:
  - `src/shared/eventbase-injection-core.js`:
    - `formatEventsForInjectionDetailed(events, settings, { changedSince } = {})` and `formatStoryArcForInjection(events, shape, entityNames = [], { changedSince } = {})`. `changedSince` is a `Map<eventObject, number>`, or a lookup by `event_id`; either works as long as it holds across the presentation re-sort.
    - Render per the Global Constraints wording, and add a header sentence when at least one label is shown. The sentence says the event "may be outdated: a later event about the same people or item exists at msg N".
  - `src/features/eventbase/eventbase-workflow.js:1430-1432`:
    - When `settings.eventbase_version_labels !== false`, compute `changedSinceLabels(events, key => newestPositionOf(<chat collection in use's bare id>, key))` and pass it to the formatter.
    - The collection is the reply's own collection in use (`ownCollection` near line 1378; confirm the variable holding its bare ID).
  - `src/index.js` defaults: `eventbase_version_labels: true`, beside `eventbase_injection_format`.
  - `src/features/settings-panel/chathistory-page-markup.js`: after the "Injection format" field, add `switchRow({ id: 'VectFox_eventbase_version_labels', title: 'Mark outdated events', description: 'Notes on an event when a later one about the same people or item exists, so the model reads it as possibly past.' })` in an Advanced field. Follow how `isAdvanced` fields are built there.
  - `src/features/settings-panel/settings-panel.js`: bind it like `VectFox_should_send_temperature`, with `!== false`.
  - `Doc/features/eventbase.md`: one paragraph where the injection format is described.
- Test: `tests/eventbase-version-labels.test.js` (formatter-level), plus an assertion in an existing workflow-level test if one formats a block. Otherwise, keep it formatter-level.

**Interfaces:**
- Consumes: `changedSinceLabels`, `subjectKeysOf` (Task 1); `newestPositionOf` (Task 2).

- [ ] **Step 1: Write the failing tests.**
  - `it('adds a changed_since line in dense text and a field in JSON')`, `it('adds the mention to summary-only and StoryArc lines')`.
  - `it('adds the header sentence only when an event is labelled')`.
  - `it('leaves the block identical with no labels')`: compare against today's output for the three formats.
  - `it('labels from the block alone when the index is empty')`: through `changedSinceLabels` with a `newestByKey` that always returns `null`, then format.

- [ ] **Step 2: Run and see them fail.**
  Run: `npx vitest run tests/eventbase-version-labels.test.js`

- [ ] **Step 3: Implement the formatter options, the workflow call, the default, the switch, its binding and the doc paragraph.**

- [ ] **Step 4: Run** the new test plus `tests/story-time.test.js`, then `npm test` once. Expected: everything green, and eslint, knip and jscpd clean.

- [ ] **Step 5: Commit**
  ```bash
  git add -A src tests Doc
  git commit -m "feat: the memory block marks events a later event about the same people or item may have outdated"
  ```
