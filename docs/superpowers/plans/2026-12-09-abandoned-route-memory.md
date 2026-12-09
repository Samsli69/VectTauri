# Abandoned-Route Memory Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When messages are deleted at the end of a chat, auto-sync removes the EventBase events read from them before the next reply, so a deleted route is not remembered.

**Architecture:** A pure function decides which stored events lie past the cut and refuses when the story before the cut no longer matches what was read (a summary or a mid-chat deletion). A store function, gated by the vectorization tip being past the story's end, reads the collection, applies that decision, and removes the events with all their followers. `runEventBaseIngestion` calls it on auto-sync just before `capAutoSyncMarker`.

**Tech Stack:** Plain ES modules, Vitest (`npm test` runs tests plus eslint, knip, jscpd).

**Spec:** `docs/superpowers/specs/2026-12-09-abandoned-route-memory-design.md`

## Global Constraints

- Only the open chat's collection in use, and only on auto-sync runs (`isAutoSync`); manual runs and archives are untouched.
- A summary (InlineSummary, or a Flatten that deletes the originals) removes nothing. A mid-chat deletion removes nothing.
- A regenerate removes nothing (auto-sync never read the turn it replaces).
- The removal is final. It is shown only as one `log.lifecycle` line, with no toast and no setting.
- Comments and log lines follow the house voice: plain sentences, no "fix"/"bug" wording, settings read from `extension_settings.vecttauri`.
- No dependency added.

## Review Focus

1. **Window cut in two.** The cut falls inside a window: its events go and its kept messages must be read again. Otherwise they would count as read, and their memory would be lost for good once `capAutoSyncMarker` shifts the windows. Pinned by Task 2's "reads again the kept message of a window the cut splits".
2. **Story moved before the cut.** A summary or a mid-chat deletion shortens the story too. The positional check of the last kept window must refuse. Pinned by Task 1's refusal tests, Task 2's mid-chat test, and Task 3's assertions on the existing summary tests.
3. **Repeated checks after a refusal.** After a refusal, the tip stays past the story's end until the chat regrows, so each auto-sync would list the whole collection again. A per-collection memo of `tip:length` skips a check already refused. Pinned by Task 2's "lists the collection once for a refused cut".
4. **Legacy hashes.** An event stored with the whole-text hash of a message must still match its message (`sourceMessageHashes` gives both). Pinned by Task 1.
5. **Backend failure.** A listing or delete that fails logs a warning, removes nothing and does not stop the run. Pinned by Task 2's "keeps reading when the collection cannot be listed".

---

### Task 1: Pure decision — which events a cut at the end removes

**Files:**
- Create: `src/features/eventbase/eventbase-deleted-messages-core.js`
- Test: `tests/eventbase-deleted-messages-core.test.js`

**Interfaces:**
- Consumes: `isMessageKnown` / message hash shapes from `src/features/eventbase/eventbase-message-hash.js` (a story message's hashes are `sourceMessageHashes(message)`, an array of strings).
- Produces:
  `findEventsOfDeletedMessages(storedEvents: object[], storyHashes: string[][]) => { removedEvents: object[], keptTip: number|null, refusal: null|'nothing-kept'|'story-moved', deletedMessageHashes: Set<string> }`
  - `L = storyHashes.length`. An event lies past the cut when `typeof source_window_end === 'number' && source_window_end >= L`.
  - No such event: `removedEvents: []`, `refusal: null`.
  - No event with a numeric `source_window_end < L`: `refusal: 'nothing-kept'`, `removedEvents: []`.
  - The last kept window is the span with the greatest `source_window_end < L`. It matches when at least one of its events has `source_message_hashes.length === end - start + 1`, and every `String(hash[i])` is in `storyHashes[start + i]`. When no event matches: `refusal: 'story-moved'`, `removedEvents: []`.
  - `keptTip` is that greatest kept end + 1, or `null` when nothing is kept.
  - `deletedMessageHashes` holds the hashes, as strings, at positions `>= L` (`source_window_start + i >= L`) of every removed event. Task 2 uses them to take windows off the record.
  - Events without numeric window fields are neither removed nor used for the check.

- [ ] **Step 1: Write the failing tests** in `tests/eventbase-deleted-messages-core.test.js`. Build events with `ev(start, end, hashes)` and the story as `[['h0'], ['h1'], ...]`:
  - `it('removes every event whose window reaches the cut, a window cut in two included')`: events `[0-1]`, `[2-3]`, `[4-5]`, `[6-7]` with hashes `h0..h7`; story `h0..h4` (L=5). Expect the removed spans to be `['4-5', '6-7']`, `keptTip` to be 4, `refusal` to be `null`, and `deletedMessageHashes` to equal `{'h5','h6','h7'}`. `h4` is excluded because it is still in the story.
  - `it('removes nothing when no event lies past the cut')`: story longer than every window. Expect `removedEvents: []`, `refusal: null`, and `keptTip` = max end + 1.
  - `it('refuses when the last kept window no longer holds its messages at their places')`: events `[0-1]`, `[2-3]`, `[4-5]`; story `['S'], ['h3'], ['h4'], ['h5']` (a summary in front, L=4). Expect `refusal: 'story-moved'` and `removedEvents: []`.
  - `it('refuses when no event ends before the cut')`: a single event `[0-3]`; story of 2. Expect `refusal: 'nothing-kept'`.
  - `it('accepts a message held under its whole-text hash')`: the kept event stores `'w1'`, and the story's position 1 is `['h1', 'w1']`. Expect `refusal: null`.
  - `it('ignores an event with no window')`: an event without `source_window_end` is in neither `removedEvents` nor the check.

- [ ] **Step 2: Run and see them fail**
  Run: `npx vitest run tests/eventbase-deleted-messages-core.test.js`
  Expected: FAIL, because the module cannot be resolved.

- [ ] **Step 3: Implement `findEventsOfDeletedMessages`** in the new file, with a header comment in the style of `eventbase-window-replacement-core.js`. Use `windowSpanOf` from that module for spans.

- [ ] **Step 4: Run and see them pass**
  Run: `npx vitest run tests/eventbase-deleted-messages-core.test.js`
  Expected: PASS (6 tests).

- [ ] **Step 5: Commit**
  ```bash
  git add src/features/eventbase/eventbase-deleted-messages-core.js tests/eventbase-deleted-messages-core.test.js
  git commit -m "feat: decide which EventBase events lie past messages deleted at the end of a chat"
  ```

### Task 2: Remove them on auto-sync, with everything that points at them

**Files:**
- Modify: `src/features/eventbase/eventbase-store.js`. Add the function after `createWindowReplacement`, near line 668. It reuses `movePinsOffReplacedEvents` (line 536), `readStoredEvents`, `forgetEventWindows`, `loadEventWindows`, `_keepUnfinishedWindows`, `clearVectorizationTip` and `setVectorizationTip`.
- Modify: `src/features/eventbase/eventbase-workflow.js:338-341`. Await the new function right before `capAutoSyncMarker`, and add it to the import on line 29.
- Modify: `Doc/technical/auto-sync.md`. Add a row beside `capAutoSyncMarker`'s (line 172).
- Modify: `Doc/developers/public-api.md:194`. Add "messages deleted at the end of the chat" to the list of removals that send `vectfox_eventbase_events_deleted`.
- Test: create `tests/eventbase-deleted-messages.test.js`. Copy the harness of `tests/eventbase-shorter-chat.test.js`: real workflow, store and record; stub backend in `state.points`. Make `updateChunkMetadata` write into the point's metadata, as `tests/eventbase-window-replacement.test.js:36` does. Use `SETTINGS`, `story()`, `vectorize`, `autoSync` and `windowsSent` the same way. Add `routeB(from, to)`, which builds messages with `mes: \`route B ${i}\``.

**Interfaces:**
- Consumes: `findEventsOfDeletedMessages` from Task 1. `sourceMessageHashes` from `eventbase-message-hash.js`. `linksMovedToReplacements` from `eventbase-window-replacement-core.js`, given a `Map(removedId → null)` so that links to removed events are dropped.
- Produces: `export async function removeEventsOfDeletedMessages(registryKey: string, messages: object[], settings: object) => Promise<number>`. It returns the number of events removed and never throws.
  1. **Gate.** Let `tip = getVectorizationTip(registryKey)`. Return 0 unless `typeof tip === 'number' && tip > messages.length`. Also return 0 when a module-level `Map` already holds `${tip}:${messages.length}` for this key; the map is set after a refusal or an empty result.
  2. **Decide.** Read `readStoredEvents(collectionId, settings)`. On a failure, `log.warn` and return 0. Then call `findEventsOfDeletedMessages(stored, messages.map(sourceMessageHashes))`. On a refusal, `log.verbose` with the reason, memo it and return 0.
  3. **Delete.** Call `deleteVectorItems(collectionId, removed._hash list, settings)`. On a failure, `log.warn` and return 0.
  4. **Followers.** Call, in this order:
     - `announceEventsRemoved(collectionId, ids)`;
     - `invalidateCoreFactsCache(collectionId)`;
     - `invalidateStoryEventsCache(collectionId)`;
     - `movePinsOffReplacedEvents(\`${getRegistryBackend(settings?.vector_backend)}:${collectionId}\`, removed, new Map())`.

     Then, for each `{event, links}` that `linksMovedToReplacements(keptEvents, nullMap)` returns, call `writeStoredFields(collectionId, event._hash, { story_links: links }, settings)`. A write failure is a `log.warn`.
  5. **Record.** Drop from `extractedWindows` and from the unfinished record every fingerprint that holds a hash in `deletedMessageHashes`. Call `forgetEventWindows(registryKey)`, then `await loadEventWindows(registryKey, settings)`. Call `clearVectorizationTip(registryKey)`, then `setVectorizationTip(registryKey, keptTip)` when `keptTip` is a number.
  6. **Log.** `log.lifecycle(\`[EventBase] Removed ${n} event(s) of messages deleted at the end of the chat, in ${spans} window(s)\`)`.

- [ ] **Step 1: Write the failing tests.** Unless a test says otherwise, each one does `vectorize(story(0, 11), chatUUID)` and then `stampAutoSyncMarker(collectionKeyOf(chatUUID), SETTINGS)`.
  - `it('removes the events of a route deleted at the end of the chat')`: `autoSync(story(0, 5))`. Expect every point's `metadata.source_window_end` to be below 6, with 3 points left. Expect `getVectorizationTip(key)` to be 6.
  - `it('reads again the kept message of a window the cut splits')`: `autoSync(story(0, 6))`. Expect no point to have `source_window_end` ≥ 6. Clear the mocks, then `autoSync([...story(0, 6), ...routeB(7, 11)])`. Expect `windowsSent()` to contain 6, and the window starting at 6 to be sent with `['message 6', 'route B 7']`. Expect no point's text to hold `'message 8'`.
  - `it('removes nothing on a regenerate')`: `vectorize(story(0, 9))`, stamp, then `autoSync(story(0, 13))`, which reads `[10-11]` and holds back 12–13. Clear the mocks. `autoSync(story(0, 12))`, then `autoSync([...story(0, 12), { name: 'User', is_user: true, mes: 'message 13 again' }])`. Expect `deleteVectorItems` not to have been called.
  - `it('removes nothing when a message in the middle is deleted')`: `autoSync([...story(0, 2), ...story(4, 11)])`. Expect `deleteVectorItems` not to have been called, and the point count unchanged.
  - `it('drops pins and StoryArc links of removed events')`:
    - Pin the points of windows `[8-9]` and `[0-1]` with `setEventsPinned`.
    - Give the `[4-5]` point `story_links: [{ event_id: <id of the [8-9] event>, type: 'continues', thread: '' }]`.
    - Run `autoSync(story(0, 5))`.
    - Expect `getPinnedHashes(key)` to equal the `[0-1]` hash only, and the linker's `story_links` to equal `[]`.
  - `it('lists the collection once for a refused cut')`:
    - `autoSync([SUMMARY, ...story(5, 10)])` twice, with `SUMMARY` as in the shorter-chat test.
    - Spy on the stub backend's `listChunks`.
    - Expect the second run to make no listing beyond the first run's, and `deleteVectorItems` not to have been called.
  - `it('keeps reading when the collection cannot be listed')`:
    - Make `listChunks` reject once for the removal's read.
    - Run `autoSync(story(0, 5))`.
    - Expect the run to resolve, no point to have been removed, and `log.warn` to have been called.

- [ ] **Step 2: Run and see them fail**
  Run: `npx vitest run tests/eventbase-deleted-messages.test.js`
  Expected: the removal tests FAIL because points of windows ≥ 6 are still there; the "removes nothing" tests may already pass.

- [ ] **Step 3: Implement `removeEventsOfDeletedMessages`** in `eventbase-store.js`. Call it in `runEventBaseIngestion` as `if (isAutoSync) await removeEventsOfDeletedMessages(registryKey, messages, settings);` right above the `capAutoSyncMarker` line. Extend that block's comment to say why.

- [ ] **Step 4: Update the two docs** (the auto-sync table row and the public API removal list).

- [ ] **Step 5: Run and see them pass**
  Run: `npx vitest run tests/eventbase-deleted-messages.test.js tests/eventbase-shorter-chat.test.js tests/eventbase-window-replacement.test.js`
  Expected: PASS.

- [ ] **Step 6: Commit**
  ```bash
  git add src/features/eventbase/eventbase-store.js src/features/eventbase/eventbase-workflow.js Doc/technical/auto-sync.md Doc/developers/public-api.md tests/eventbase-deleted-messages.test.js
  git commit -m "feat: auto-sync removes the EventBase events of messages deleted at the end of a chat"
  ```

### Task 3: Summaries keep their memory, then the full suite

**Files:**
- Modify: `tests/eventbase-shorter-chat.test.js`. Import `deleteVectorItems` from `../src/features/vector-backend/vector-api.js`.

- [ ] **Step 1: Add the assertions.** At the end of these four tests, add `expect(deleteVectorItems).not.toHaveBeenCalled()`:
  - "moves the marker back to the chat's unread end and reads the messages that come after it";
  - "reads the turn auto-sync held back before the chat got shorter";
  - "reads nothing again after a summary or a restore…";
  - "keeps auto-sync reading when the story gets shorter, as a summary whose originals are gone reads as itself".

- [ ] **Step 2: Run them**
  Run: `npx vitest run tests/eventbase-shorter-chat.test.js`
  Expected: PASS. If one fails, the Task 1 check is too loose: fix the check, not the test.

- [ ] **Step 3: Run the full suite**
  Run: `npm test`
  Expected: every test passes, and eslint, knip and jscpd are clean.

- [ ] **Step 4: Commit**
  ```bash
  git add tests/eventbase-shorter-chat.test.js
  git commit -m "test: a summary that shortens the story removes no EventBase event"
  ```
