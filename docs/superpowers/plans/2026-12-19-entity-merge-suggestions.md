# StoryArc entity merge suggestions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After an EventBase run adds events, offer likely same-person name pairs ("Chisa" / "Chisa Yukizome") in a popup that merges them with one click.

**Architecture:** A pure module finds the pairs from the Entity tab's own rows (`listEntities`); a small host module runs on the EventBase run-ended announcement, shows a `formPopup` with one choice per pair, and merges through the same calls as the Entity tab. Refused pairs live in the collection's metadata.

**Tech Stack:** Plain ES modules, Vitest, SillyTavern popup helpers (`src/sillytavern/popup.js`), gui-dna builders (`src/shared/gui-dna/gui-dna-core.js`).

**Spec:** `docs/superpowers/specs/2026-12-19-entity-merge-suggestions-design.md`

## Global Constraints

- No LLM call anywhere in this feature; detection is the word rule only.
- Nothing merges without the user choosing Merge in the popup.
- A merge must go through `mergeEntityNames` → `saveEntityMerges` → `announceEntityNamesMerged` (as `confirmMerge` in `story-arc-page.js`).
- Setting key `story_arc_suggest_merges`, default `true`. Metadata key `storyEntityDismissedMerges`, default `[]`.
- At most 5 pairs per popup, most named first. Popup copy: title line "These names may be the same person"; OK button "Apply"; cancel button "Later"; per-pair choices "Merge", "Not the same person", "Decide later" (default "Merge").
- With Entity-Lore on (`isEntityLoreOn(settings)`), a line: "A merge rewrites that character's Entity-Lore entry: 2 calls to the LoreBase model."
- UI text and code comments in English, like the rest of `src/`.
- `npm test` must pass (eslint, knip, jscpd baseline, docs-truth counters, vitest).

## Review Focus

1. A short name that fits two long names ("Yukizome" in "Chisa Yukizome" and "Hiro Yukizome") is never offered. → Task 1 test.
2. The StoryArc page is open while the popup merges: a later merge on the page must not overwrite the popup's merge with stale state. → Task 3 test.
3. Two runs end back to back: never two suggestion popups at once. → Task 3 test.
4. Names already merged, hidden, or refused are never offered; a hidden name never surfaces through a pair. → Task 1 test.
5. Names differing only in case ("chisa" / "Chisa") are one name, not a pair; accents and punctuation separators ("Chisa·Yukizome") split like spaces. → Task 1 test.

---

### Task 1: Pure pair finder

**Files:**
- Create: `src/features/eventbase/story-arc-merge-suggestions-core.js`
- Modify: `src/features/eventbase/story-arc-entity-core.js` (export `NAME_PART_SEPARATORS`)
- Test: `tests/story-arc-merge-suggestions-core.test.js`

**Interfaces:**
- Produces: `findMergeSuggestions(rows, merges, dismissedPairs) -> Array<{keptName: string, otherName: string, keptCount: number, otherCount: number}>`
  - `rows`: `{name, otherNames, eventCount}[]` as `listEntities` returns them, hidden rows already removed.
  - `merges`: `Record<string, string[]>`; `dismissedPairs`: `string[]` of `dismissedPairKey` values.
  - Sorted by `keptCount + otherCount` descending, at most 5 (`MAX_MERGE_SUGGESTIONS = 5`, exported).
- Produces: `dismissedPairKey(nameA, nameB) -> string`: both names trimmed and lower-cased, sorted, joined with `'\u0000'`, so order does not matter.

Rule: split each row name with `NAME_PART_SEPARATORS`, parts lower-cased, empty parts dropped. A row S pairs with row L when S has fewer parts than L, every part of S is a part of L, and S fits exactly one such L. Skip the pair when the two are already one entity (either name is the other's kept name or among its `otherNames`, case-insensitive) or when its key is in `dismissedPairs`. Kept name: the higher `eventCount`; a tie keeps the longer name.

- [ ] **Step 1: Write the failing tests** — `describe('findMergeSuggestions')` with:
  - `offers "Chisa" for "Chisa Yukizome", keeping the name more events use`: rows Chisa 12, Chisa Yukizome 8 → `[{keptName: 'Chisa', otherName: 'Chisa Yukizome', keptCount: 12, otherCount: 8}]`.
  - `keeps the longer name on a tie`: both 5 → keptName `'Chisa Yukizome'`.
  - `offers nothing for a name that fits two longer names`: Yukizome, Chisa Yukizome, Hiro Yukizome → `[]` for Yukizome (Chisa/Hiro pairs absent too).
  - `skips names already one entity, and refused pairs`: merges `{Chisa: ['Chisa Yukizome']}` → `[]`; `dismissedPairs: [dismissedPairKey('Chisa Yukizome', 'chisa')]` → `[]`.
  - `splits on the separators full names use`: "Chisa·Yukizome" pairs with "Chisa".
  - `does not pair a part found inside another word`: "Chi" and "Chisa Yukizome" → `[]`.
  - `returns at most 5, most named first`: 7 pairs → length 5, first has the largest sum.
  - `dismissedPairKey` ignores order and case: `dismissedPairKey('A b', 'c') === dismissedPairKey('C', ' a B ')`.
- [ ] **Step 2:** `npx vitest run tests/story-arc-merge-suggestions-core.test.js` → FAIL (module missing).
- [ ] **Step 3:** Implement both functions and export `NAME_PART_SEPARATORS`. Pure: no host imports.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** `git add` the three files; commit `feat: find likely same-person name pairs for StoryArc`.

### Task 2: Refused pairs in the collection's metadata

**Files:**
- Modify: `src/features/collections/collection-metadata.js` (default `storyEntityDismissedMerges: []`)
- Modify: `src/features/eventbase/story-arc-entities.js`
- Modify: `src/features/eventbase/eventbase-fork.js` (line ~217: copy `storyEntityDismissedMerges` with the merges and hidden names)
- Test: extend the existing tests of `story-arc-entities.js` and `eventbase-fork.js` (find them with `grep -rl "saveHiddenEntityNames\|storyEntityHiddenNames" tests`).

**Interfaces:**
- Produces: `readDismissedMerges(collectionKey) -> string[]` (non-array metadata reads as `[]`), `saveDismissedMerges(collectionKey, pairs: string[])`.

- [ ] **Step 1: Failing tests:** `reads [] when nothing was refused, and what was saved`; the fork test expects the target metadata to carry `storyEntityDismissedMerges` from the source.
- [ ] **Step 2:** Run those test files → FAIL.
- [ ] **Step 3:** Implement, mirroring `readHiddenEntityNames` / `saveHiddenEntityNames`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: keep refused StoryArc merge suggestions per collection`.

### Task 3: The popup after a run

**Files:**
- Create: `src/features/eventbase/story-arc-merge-suggestions.js`
- Modify: `src/features/eventbase/index.js` (export `suggestEntityMerges`)
- Modify: `src/index.js` (call it in `onRunEnded`, after `onEventBaseRunEnded`, in its own `try/catch` that logs)
- Modify: `src/features/eventbase/story-arc-page.js` (`confirmMerge` and the split handler re-read `page.merges = readEntityMerges([page.collectionKey])` before computing)
- Test: `tests/story-arc-merge-suggestions.test.js`

**Interfaces:**
- Consumes: `findMergeSuggestions`, `dismissedPairKey` (Task 1); `readDismissedMerges`, `saveDismissedMerges` (Task 2); `readChatStoryEvents(settings)` (`story-arc-links.js`); `listEntities`, `mergeEntityNames`, `isHiddenEntityName`, `showEntityNameAgain`; `readEntityMerges`, `saveEntityMerges`, `shownEntityRows`, `readHiddenEntityNames`, `saveHiddenEntityNames`; `announceEntityNamesMerged`; `formPopup`, `waitForOtherPopupsToClose` (`src/sillytavern/popup.js`); `select`, `selectOption` (gui-dna); `isEntityLoreOn` (entity-lore barrel — check the import graph test allows eventbase → entity-lore; if not, pass `isEntityLoreOn` in from `src/index.js` as an option).
- Produces: `suggestEntityMerges(run: {collectionId: string, eventsAdded: number}, settings) -> Promise<{merged: number, refused: number}>`; never throws.

Flow: return `{0,0}` unless `settings.story_arc_suggest_merges !== false`, `run.eventsAdded > 0`, and no suggestion popup is open (module flag). `readChatStoryEvents(settings)`; return when it has a `problem` or its `collectionId !== run.collectionId`. Rows: `shownEntityRows(registryKey, listEntities(events, merges, 'people'))`. Pairs via `findMergeSuggestions`; none → return. `await waitForOtherPopupsToClose()`, then `formPopup` (lines from Global Constraints, one `select` per pair labelled "`{otherName}` ({otherCount} events) → `{keptName}` ({keptCount} events)"). Cancelled → `{0,0}`. Then re-read merges, and for each "Merge": `mergeEntityNames`, show the kept name again if hidden, `saveEntityMerges`, `announceEntityNamesMerged({collectionKey, keptName, otherNames})`; each "Not the same person": add `dismissedPairKey` and save once.

- [ ] **Step 1: Failing tests** (mock popup, story-arc-links and collection metadata as the page tests do):
  - `shows nothing with the setting off, no events added, or another chat's run`.
  - `merges a pair chosen Merge, as the Entity tab does`: expects `saveEntityMerges` with `{Chisa: ['Chisa Yukizome']}` and `announceEntityNamesMerged` with `keptName: 'Chisa'`.
  - `stores a pair chosen Not the same person and never offers it again`.
  - `changes nothing on Later`.
  - `opens one popup at a time when two runs end together`: second call resolves `{merged: 0, refused: 0}` while the first popup is open.
  - `keeps a merge made on the page meanwhile`: metadata gains `{Rin: ['Rin T']}` while the popup is open → saved merges hold both.
  - `says a merge rewrites the Entity-Lore entry only with Entity-Lore on`.
  - Page test: `confirmMerge reads the saved merges before merging` (extend the StoryArc page entity test).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement and wire.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: offer StoryArc name merges in a popup after a run`.

### Task 4: Setting, switch, docs

**Files:**
- Modify: `src/index.js` (default `story_arc_suggest_merges: true` beside the other `story_arc_*` keys, with a comment)
- Modify: `src/features/eventbase/story-arc-page-markup.js` (Entity card body: `switchRow({ id: 'VectFox_story_arc_suggest_merges', title: 'Suggest merges during chat', description: 'After new events, asks about names that look like one person. Free: no LLM call.' })`)
- Modify: `src/features/settings-panel/settings-panel.js` (bind like `#VectFox_story_arc_mode_enabled`)
- Modify: `Doc/features/story-arc.md` (Entity section: the popup, its three choices, the switch), `Doc/HISTORIQUE-ET-ROADMAP.md` (19/12 entry, in French), `README.md` and `tests/docs-truth.test.js` (counters from the final `npm test`)

- [ ] **Step 1: Failing test:** extend the settings-panel binding test (or the markup test) — `the Entity card has the Suggest merges switch, on by default, and saves story_arc_suggest_merges`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** `npm test` → exit 0; update the counters it prints in README, roadmap and docs-truth; run `npm test` again → exit 0.
- [ ] **Step 6:** Commit `feat: switch for StoryArc merge suggestions, and its docs`.
