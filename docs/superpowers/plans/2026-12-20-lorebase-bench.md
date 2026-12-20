# LoreBase bench Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A LoreBase bench card on the WorldInfo page that labels the entries scenes of the open chat needed (a judge
proposes, the user checks) and scores LoreBase's dry pick on those scenes, profile A against optional profile B.

**Architecture:** Pure cores (dataset validation, candidates, judge prompt and answer, scoring) under
`src/features/lorebase/`, a runner that drives the dry pick and the judge, and a settings-panel card. Generic report
helpers move out of Recall Lab into `src/shared/lab-report.js` so both labs use them without a feature-to-feature import.

**Tech Stack:** Plain ES modules, Vitest + jsdom, GUI-DNA markup genes, existing LoreBase connection queues and timed runs.

**Spec:** `docs/superpowers/specs/2026-12-20-lorebase-bench-design.md`

## Global Constraints

- Dataset: `kind: "lorebase-bench"`, `version: 1`; name ≤ 200 chars; 1 to 100 scenes; note ≤ 2 000 chars; `needed` 0 to 30
  entries, an inner array is a group; `lastUserMessage` is the first 200 characters; unknown keys rejected.
- Propose labels: **Scenes** default 20, range 1 to 50; candidates capped at 30 per scene, keys first, then Jev's pick,
  then High Accuracy's, no duplicates.
- Candidate picks use `accuracyPresetOf(choice)` numbers, never the user's; runs use the profile's own numbers.
- Key match: whole word, case-insensitive for keys of Latin letters and digits; plain substring otherwise; regex keys
  (`/.../`) skipped. Keys = LoreBase keys (`keysByUid`) ∪ author keys (`entry.key`).
- F2 = 5PR / (4P + R); 0 when P and R are both 0; null when either is null.
- Better / worse / same: recall, then precision, then fewer tokens sent.
- A bench run never replies, holds lore, records a tester report, keeps or reuses a pick, or writes keys, vectors or
  settings. `_sceneBudget` is unset; the report says the Lore budget applied uncapped.
- Hints, card descriptions and switch descriptions ≤ 90 characters (GUI-DNA guard G2).
- `src/features/settings-panel/` imports LoreBase only through `src/features/lorebase/index.js`.
- Report file name: `vectfox-lorebase-bench-<slug>-<UTC stamp>.json`; dataset export: `vectfox-lorebase-bench-dataset-<slug>-<stamp>.json`.

## Review Focus

1. **The chat was edited after labelling** (a message deleted, so indexes shift): the scene whose `lastUserMessage`
   no longer matches fails with a named message, the others still run. Test in Task 4.
2. **A labelled entry was deselected or deleted from its book:** it stays in the denominator (counted as missed) and
   the report warns once per entry. Test in Task 4.
3. **Jev not set up, or the LoreBase model not set up, while proposing:** that source is skipped and the progress says
   which; with no LoreBase model, candidates come back unchecked and the judge is reported as not run. Test in Task 4.
4. **The judge answers with numbers outside the candidate list, duplicates, or prose around the JSON:** unknown numbers
   ignored, duplicates once, JSON extracted; unreadable → all unchecked with a warning. Test in Task 3.
5. **Stop pressed mid-run:** running calls are cancelled (the run's signal reaches the pick and the judge) and no partial
   report is shown as complete. Test in Task 4.

---

### Task 1: Shared lab report helpers

**Files:**
- Create: `src/shared/lab-report.js`
- Modify: `src/features/recall-lab/recall-lab-core.js`, `src/features/recall-lab/recall-lab-runner.js`
- Test: `tests/lab-report.test.js`

**Interfaces:**
- Produces (moved verbatim, then re-imported by Recall Lab so its tests stay green):
  `cloneSettings(value)`, `canonicalJson(value)`, `validateOverrides(input) -> {ok, overrides, errors}`,
  `mergeSettings(settings, overrides)`, `formatNumber(value, digits=2)`, `formatDelta(value, digits=2)`,
  `formatPercent(value)`, `sha256Hex(text)`, `snapshotWithHash(settings) -> {settings, settingsHash}`,
  `embeddingInfoOf(settings)`, `async extensionVersionOf()`.
- Produces (new): `labFileName(prefix: string, name: unknown, date = new Date()) -> string`, the slug and stamp rules of
  today's `reportFileName`, as `${prefix}-${slug}-${stamp}.json`. `reportFileName(name, date)` in recall-lab-core
  becomes `labFileName('vectfox-recall-lab', name, date)`.

- [ ] **Step 1:** Test `labFileName('vectfox-lorebase-bench', 'Harbor chat', new Date('2026-12-20T10:11:12.345Z'))`
  equals `'vectfox-lorebase-bench-harbor-chat-20261220T101112Z.json'`, and `snapshotWithHash({ x: 1, openrouter_api_key: 'k' }).settings.openrouter_api_key` equals `'[redacted]'`.
- [ ] **Step 2:** Run `npx vitest run tests/lab-report.test.js`; expect FAIL (module missing).
- [ ] **Step 3:** Move the functions (with `SNAPSHOT_OMIT_KEYS`, `SECRET_KEY`, `EMBEDDING_MODEL_FIELDS`) into
  `src/shared/lab-report.js`; Recall Lab imports them from there. `src/shared/` may import `src/shared/sha256.js` and
  `src/shared/extension-manifest.js` only.
- [ ] **Step 4:** Run `npx vitest run tests/lab-report.test.js tests/recall-lab*.test.js && npx eslint . && npx knip`; expect PASS.
- [ ] **Step 5:** Commit `refactor: share lab report helpers between Recall Lab and the LoreBase bench`.

### Task 2: Bench core — dataset, scenes, candidates, scoring

**Files:**
- Create: `src/features/lorebase/lorebase-bench-core.js`
- Test: `tests/lorebase-bench-core.test.js`

**Interfaces:**
- Consumes: `canonicalJson` (Task 1).
- Produces:
  - `BENCH_KIND = 'lorebase-bench'`, `SCENES_DEFAULT = 20`, `SCENES_MAX = 50`, `CANDIDATE_CAP = 30`.
  - `validateBenchDataset(input) -> {ok: true, dataset} | {ok: false, errors: string[]}`; entries normalized to
    `{book, uid: number, title}`; `needed` normalized to facts: `Array<Array<entry>>`.
  - `entryKey(book, uid) -> string` (`${book}\u0000${uid}`).
  - `sceneIndexes(chat, count) -> number[]`: indexes of user, non-system messages with text that have at least 2
    non-system messages before them, `count` of them spread evenly (first and last included when count ≥ 2), ascending.
  - `keyMatches(key: string, text: string) -> boolean` (rule in Global Constraints).
  - `keyCandidates(sceneText, books) -> Array<{book, uid, title}>`, in table-of-contents order.
  - `mergeCandidates({keys, jev, high}) -> Array<{book, uid, title, sources: Array<'keys'|'jev'|'high'>}>`, capped at
    `CANDIDATE_CAP`, plus `{isCapped: boolean}` → return `{candidates, isCapped}`.
  - `scoreScene(scene, lore) -> {recall, precision, f2, pickedRecall, entriesSent, tokensSent, seconds, found, missed,
    extra, failure}` where `lore` is `{sentPicks, picks, tokensSent, seconds, failure}`; found/missed/extra are entry
    lists with titles.
  - `aggregateBench(rows) -> {precision, recall, f2, microRecall, avgEntriesSent, avgTokensSent, avgSeconds,
    failedScenes, sceneCount}` (macro over non-null values).
  - `compareBench(rowsA, rowsB) -> {deltas, summary: {better, worse, same}, outcomes: Map<id, 'better'|'worse'|'same'>}`.
  - `benchDatasetOf({name, chatId, scenes}) -> object` (the export shape, validated by `validateBenchDataset`).

- [ ] **Step 1: Write the failing tests**, at least:
  - `validateBenchDataset` rejects an unknown key, 0 scenes, 101 scenes, 31 needed entries, a missing `messageIndex`,
    and accepts the spec's example with its group.
  - `sceneIndexes` on 10 user messages and count 3 returns first, middle, last eligible indexes; on count larger than
    eligible returns every eligible index.
  - `keyMatches('Vell', 'the harbor of Vell.')` true; `keyMatches('Vell', 'Vellum')` false; `keyMatches('灯塔', '他走向灯塔。')`
    true; `keyMatches('/vel+/i', 'Vell')` false.
  - `mergeCandidates` keeps keys first, merges sources of a duplicate into one item, and caps at 30 with `isCapped: true`.
  - `scoreScene` with needed `[[A], [B, C]]`, sent `[A, C, D]`: recall 1, precision 2/3, f2 `5*(2/3)*1/(4*(2/3)+1)`;
    with sent `[]`: precision null, recall 0, f2 null; with needed `[]`: recall null.
  - `pickedRecall` counts a needed entry picked but not sent.
  - `compareBench`: higher recall wins; equal recall → higher precision; equal both → fewer tokens; all equal → same.
- [ ] **Step 2:** Run `npx vitest run tests/lorebase-bench-core.test.js`; expect FAIL.
- [ ] **Step 3:** Implement the functions above in `lorebase-bench-core.js` (pure, no imports from SillyTavern).
  Latin-key test: `/^[\p{Script=Latin}\d\s'-]+$/u`; whole word with `(?<![\p{L}\p{N}])key(?![\p{L}\p{N}])`, key escaped, flag `iu`.
- [ ] **Step 4:** Run the test; expect PASS.
- [ ] **Step 5:** Commit `feat: score LoreBase picks against labelled scenes`.

### Task 3: Judge — prompt and answer

**Files:**
- Create: `src/features/lorebase/lorebase-bench-judge-core.js`, `src/features/lorebase/lorebase-bench-judge.js`
- Test: `tests/lorebase-bench-judge-core.test.js`

**Interfaces:**
- Produces (core): `judgeMessages(sceneText, candidates: Array<{title, text}>) -> Array<{role, content}>`; candidates
  numbered from 1; the system message says the task (which entries the NEXT reply needs, scene ends at the user's
  message) and the answer shape `{"verdicts":[{"number":1,"needed":true,"why":"..."}]}`.
  `readJudgeAnswer(text, count) -> {verdicts: Map<number, {needed: boolean, why: string}>, isReadable: boolean}`.
- Produces (call): `async judgeScene({connection, sceneText, candidates, signal}) -> {verdicts, isReadable}`, using
  `askTextOnLoreBase(connection, {timeoutMs: CALL_TIMEOUT_MS, contextLabel: 'LoreBase bench', signal})` with
  `maxTokens: 2000`, `reasoningEffort: 'low'`.

- [ ] **Step 1:** Tests: `judgeMessages` puts each candidate's number, title and whole text in order, and the scene;
  `readJudgeAnswer` extracts JSON wrapped in prose or a code fence, ignores number 0 and numbers above `count`, keeps the
  first verdict of a repeated number, trims `why` to 200 chars, and returns `isReadable: false` with an empty map on
  text without JSON.
- [ ] **Step 2:** Run `npx vitest run tests/lorebase-bench-judge-core.test.js`; expect FAIL.
- [ ] **Step 3:** Implement both files.
- [ ] **Step 4:** Run the test; expect PASS.
- [ ] **Step 5:** Commit `feat: ask a judge which candidate entries a scene needed`.

### Task 4: Dry pick for a scene, and the runner

**Files:**
- Modify: `src/features/lorebase/lorebase-reply.js`, `src/features/lorebase/lorebase-scene.js`, `src/features/lorebase/index.js`
- Create: `src/features/lorebase/lorebase-bench-runner.js`
- Test: `tests/lorebase-bench-runner.test.js`, `tests/lorebase-reply.test.js`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - `sceneMessagesAt(messageIndex) -> Array<{name, text}>|null` in `lorebase-scene.js`: `sceneMessages` on the chat cut
    after `messageIndex`, with the reply's cleaning.
  - `pickForScene({settings, messages, signal}) -> Promise<{lore, books, tokensSent, seconds}>` in `lorebase-reply.js`:
    the same books, model and budget path as `askForReplyLore` with `isReply = false`, under its own timed run whose
    end follows `signal`; no `tellTurnLore`, no toast, no hold, no reuse. `tokensSent` = sum of `wholeEntryTokens` of
    sent picks. Throws when the choice's connection cannot run (message from `replyModel(settings).problem`).
  - In `lorebase-bench-runner.js`:
    `async proposeLabels({count, settings, signal, onProgress}) -> {scenes: Array<{id, messageIndex, lastUserMessage,
    candidates: Array<{book, uid, title, sources, judged: boolean|null, why: string}>, isCapped}>, notes: string[]}`.
    `async runBench({dataset, settings, overridesB, signal, onProgress}) -> report` with `tool: 'vectfox-lorebase-bench'`,
    `version: 1`, `generatedAt`, `datasetHash`, `chatId`, `environment`, `profiles.A|B {name, overrides, settings,
    settingsHash, aggregate}`, `comparison`, `warnings`, `perScene: [{id, messageIndex, lastUserMessage, A, B?}]`.
    `onProgress({phase: 'start'|'done', done, total, sceneId, profile?})`.
  - `index.js` re-exports `proposeLabels`, `runBench`, `validateBenchDataset`, `benchDatasetOf`, `SCENES_DEFAULT`, `SCENES_MAX`.

- [ ] **Step 1:** Tests in `tests/lorebase-reply.test.js`: `pickForScene` on a scene ending at an earlier user message
  calls the model with that scene's text, records no tester report, holds nothing, keeps no pick (a following swipe
  still calls the model).
- [ ] **Step 2:** Tests in `tests/lorebase-bench-runner.test.js` (adapter seams injected, as `createEventBaseAdapter`
  takes them): a run scores A and B per scene; a `chatId` mismatch throws before any pick; a scene whose
  `lastUserMessage` no longer matches fails alone with `'The chat changed: message #N is no longer the labelled one.'`;
  a label no longer selected adds the warning `'"<title>" in "<book>" is no longer a ready selected entry.'`;
  `proposeLabels` skips Jev when `resolveJevConnection` is not ok and adds the note `'Jev is not set up, so its pick was
  not a candidate source.'`; with no LoreBase model every candidate has `judged: null` and the note
  `'The LoreBase model is not set up, so no judge ran: every candidate is unchecked.'`; aborting the signal mid-run
  rejects with an AbortError and calls no further pick; every report's `warnings` holds
  `'The scene memory budget is not applied: each pick used its full Lore budget.'`.
- [ ] **Step 3:** Run both test files; expect FAIL.
- [ ] **Step 4:** Implement `sceneMessagesAt`, `pickForScene` (extract the shared part of `tryLoreBasePick` rather than
  copying it) and the runner. Profile B = `mergeSettings(settings, overrides)` after `validateOverrides`.
- [ ] **Step 5:** Run both test files and `npx vitest run tests/lorebase-*.test.js`; expect PASS.
- [ ] **Step 6:** Commit `feat: replay LoreBase picks on labelled scenes`.

### Task 5: The LoreBase bench card

**Files:**
- Create: `src/features/settings-panel/lorebase-bench-markup.js`, `src/features/settings-panel/lorebase-bench-card.js`
- Modify: `src/features/settings-panel/worldinfo-page-markup.js` (card after the tester card in the tester tab),
  `src/features/settings-panel/settings-panel.js` (call `bindLoreBaseBench(settings)` beside `bindLoreBaseTester`)
- Test: `tests/lorebase-bench-card.test.js`

**Interfaces:**
- Consumes: Task 4 exports through `../lorebase/index.js`; `labFileName`, `format*` from `src/shared/lab-report.js`;
  `pickFiles`, `pickedFileTooLarge` from `src/shared/pick-files.js`; `download` from `src/sillytavern/extension-runtime.js`.
- Produces: `bindLoreBaseBench(settings)`; markup functions `loreBaseBenchCard()`, `benchChecklistMarkup(state)`,
  `benchReportMarkup(report)`.

Card copy (exact): title `LoreBase bench`; description `Labels what scenes of this chat needed, then scores the pick.`;
Scenes hint `How many of this chat's user messages to label, spread evenly.`; Propose button `Propose labels`; the
confirm line `Proposes labels for N scenes: up to N Jev calls, N picks and N judge calls. They may be billed.`;
judge note `The judge is the LoreBase model, as High Accuracy: its marks are only proposals.`; buttons `Export dataset`,
`Load dataset`, `Run`, `Stop`, `Export report`; overrides label `Profile B overrides`.

- [ ] **Step 1:** Tests: the card renders in the tester tab; Propose asks for confirmation and calls `proposeLabels`
  with the Scenes value clamped to 1–50; the checklist pre-checks judged entries, shows source pills `Keys`, `Jev`,
  `Luna`, and a `Skip` per scene; unchecking an entry and exporting downloads a dataset without it, and a skipped scene is left out of the export;
  Load dataset reopens a file into the checklist with its labels checked; Load dataset with an
  invalid file lists the errors; Run shows precision, recall, F2, and the Δ lines when B is set; Stop aborts; every hint
  passes the 90-character guard (`tests/gui-dna-guards.test.js` runs unchanged).
- [ ] **Step 2:** Run `npx vitest run tests/lorebase-bench-card.test.js`; expect FAIL.
- [ ] **Step 3:** Implement markup and binding with the GUI-DNA genes the tester card uses; an **Add an entry** text
  search lists the scene's ready selected entries by title (from the proposal's books) not already in its checklist.
- [ ] **Step 4:** Run the card test, `tests/gui-dna-guards.test.js` and `tests/worldinfo-page.test.js`; expect PASS.
- [ ] **Step 5:** Commit `feat: add the LoreBase bench card`.

### Task 6: Documentation and counters

**Files:**
- Modify: `Doc/features/lorebase.md` (new section `## The LoreBase bench` after the tester's), `README.md`,
  `Doc/HISTORIQUE-ET-ROADMAP.md`, `tests/docs-truth.test.js`

- [ ] **Step 1:** Write the section: what it measures, the two steps, the judge and its bias, the dataset JSON (the spec's
  example), the metrics, what a run never does, and that a label survives only in the exported file.
- [ ] **Step 2:** Run `npm test`; read the new file and test counts from its last lines; update README, roadmap line
  "Tests (relevé du 20/12/2026 …)" and the contract, adding the old counts to the stale lists.
- [ ] **Step 3:** Run `npm test`; expect every file and test passing.
- [ ] **Step 4:** Commit `docs: document the LoreBase bench`.
