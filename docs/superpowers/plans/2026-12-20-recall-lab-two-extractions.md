# Recall Lab: compare two extractions — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Recall Lab run one labelled dataset on two EventBase collections of the same chat (setting off / on) and score both with the same fact matcher, explaining every miss.

**Architecture:** Dataset version 2 adds "one of these is enough" groups (`recall-lab-core.js`). A new pure module `recall-lab-match-core.js` turns stored events into fingerprints and scores injected events against labelled facts. The EventBase adapter gains a per-profile collection, full collection listings and full injected events; the dry run gains `onlyCollection`. The runner wires them together when profile B reads another collection; otherwise every run is exactly as today.

**Tech Stack:** Vanilla ES modules, Vitest (jsdom for the dialog), the repo's `npm test` (eslint, knip, jscpd, depcruise, vitest).

**Spec:** `docs/superpowers/specs/2026-12-20-recall-lab-two-extractions-design.md`

## Global Constraints

- Dry run only: nothing written to EventBase or Qdrant, nothing injected, no extraction call; Agent Mode and Story Arc stay forced off (`forceModesOff`).
- Datasets of version 1, and any run where profile B reads the same collection as A, score exactly as today (existing `tests/recall-lab-*.test.js` stay green unchanged, except where a task says so).
- Matcher defaults: `summaryThreshold` 0.5, `sameType` true; words of 3+ characters, lowercased, split on `/[^\p{L}\p{N}]+/u`; Dice 2·|A∩B| / (|A|+|B|).
- Same-chat check: stop under 90 % of B's checked events; warn under 100 %.
- Near miss: within 0.15 under the threshold with the same type, or at/over the threshold with another type, on a shared source message.
- A partial or metadata-less collection listing stops the run.
- `npm test` must pass; doc counters pinned in `tests/docs-truth.test.js` updated to measured values.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Work on branch `feat/recall-lab-two-extractions`; never push.

## Review Focus

1. A summary with no word of 3+ characters ("Ai vu"), or written without spaces (Japanese): its word set is empty or one token, so a label could never match itself. Expected: an empty word set falls back to equality of the normalized summaries (Task 2 test `summaryOverlap falls back to equal summaries when a side has no long word`); unspaced scripts are named as a limit in the docs (Task 6).
2. A label ID that is an event's vector hash (events without `event_id`, today's rule). Expected: resolution and matching accept it (Task 2 test `fingerprintOf uses the vector hash when the event has no event_id`, Task 4 test `resolves a label given as a vector hash`).
3. A collection over one listing page. Expected: all pages read; a short or metadata-less listing stops (Task 3 tests `readCollectionEvents reads every page` / `stops on a listing shorter than its total`).
4. Profile B set to the very collection A reads. Expected: treated as "Same as profile A", exact scoring, unchanged reads (Task 4 test `B on A's own collection runs as today`).
5. Stop pressed during a listing. Expected: the run ends as an abort, not as a Recall Lab error (Task 4 test `an abort during the listing ends the run as an abort`).

---

### Task 1: Dataset version 2 and exact scoring of groups

**Files:**
- Modify: `src/features/recall-lab/recall-lab-core.js`
- Test: `tests/recall-lab-core.test.js`

**Interfaces:**
- Produces: `SUPPORTED_DATASET_VERSIONS = Object.freeze([1, 2])`; `validateDataset` keeps its signature. A normalized question gains `expectedFacts: string[][]` (v1: each ID its own fact) while `expectedEventIds` stays the flattened `string[]`. A v2 dataset may carry `matching: {summaryThreshold: number, sameType: boolean}` (normalized with defaults, only when present). Exported `DEFAULT_MATCHING = Object.freeze({summaryThreshold: 0.5, sameType: true})`.
- `evaluateQuestion(question, injectedEventIds, {k})` scores facts: `expectedCount` = facts; a fact is found when any of its IDs is injected; `expectedHitsAtK`/`expectedHitsAll` list, per found fact, the injected ID that found it; `missedExpectedIds` lists every ID of each missed fact; MRR from the first injected ID of any fact; nDCG counts each fact once at its first rank, IDCG over min(facts, k). Unchanged numbers when every fact has one ID.

- [ ] **Step 1: Write the failing tests**

```js
it('reads a version 2 group as one fact', () => {
    const { ok, dataset } = validateDataset({ version: 2, questions: [{ id: 'q', query: 'x', expectedEventIds: [['a', 'b'], 'c'] }] });
    expect(ok).toBe(true);
    expect(dataset.questions[0].expectedFacts).toEqual([['a', 'b'], ['c']]);
    expect(dataset.questions[0].expectedEventIds).toEqual(['a', 'b', 'c']);
});
it('rejects a group in version 1, an empty group, and an ID twice in one question', () => {
    expect(validateDataset({ version: 1, questions: [{ id: 'q', query: 'x', expectedEventIds: [['a']] }] }).ok).toBe(false);
    expect(validateDataset({ version: 2, questions: [{ id: 'q', query: 'x', expectedEventIds: [[]] }] }).ok).toBe(false);
    expect(validateDataset({ version: 2, questions: [{ id: 'q', query: 'x', expectedEventIds: [['a'], 'a'] }] }).ok).toBe(false);
    expect(validateDataset({ version: 2, questions: [{ id: 'q', query: 'x', expectedEventIds: [['a', 'b']], forbiddenEventIds: ['b'] }] }).ok).toBe(false);
});
it('reads matching options in version 2 only, within range', () => {
    const v2 = validateDataset({ version: 2, matching: { summaryThreshold: 0.7 }, questions: [{ id: 'q', query: 'x', expectedEventIds: ['a'] }] });
    expect(v2.dataset.matching).toEqual({ summaryThreshold: 0.7, sameType: true });
    expect(validateDataset({ version: 2, matching: { summaryThreshold: 0 }, questions: [{ id: 'q', query: 'x', expectedEventIds: ['a'] }] }).ok).toBe(false);
    expect(validateDataset({ version: 1, matching: {}, questions: [{ id: 'q', query: 'x', expectedEventIds: ['a'] }] }).ok).toBe(false);
});
it('a group is found by any one of its IDs', () => {
    const question = { expectedFacts: [['a', 'b'], ['c']], expectedEventIds: ['a', 'b', 'c'] };
    const row = evaluateQuestion(question, ['b', 'x'], { k: 10 });
    expect(row).toMatchObject({ expectedCount: 2, recallAtK: 0.5, mrr: 1, expectedHitsAtK: ['b'], missedExpectedIds: ['c'] });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run tests/recall-lab-core.test.js`
Expected: the four new tests FAIL (version 2 rejected, no `expectedFacts`).

- [ ] **Step 3: Implement** the version-2 reading in `readQuestion` / `validateDataset` (`TOP_LEVEL_KEYS` gains `matching`; error message `version: must be 1 or 2`), the flattened overlap rules, and the fact scoring in `evaluateQuestion` (facts from `question.expectedFacts`, else one per `expectedEventIds` ID). `evaluateRun` copies `expectedFacts` onto each row. Group size counts toward `MAX_EVENT_IDS_PER_QUESTION` on the flattened list.

- [ ] **Step 4: Run the Recall Lab tests**

Run: `npx vitest run tests/recall-lab-core.test.js tests/recall-lab-runner.test.js tests/recall-lab-fixture.test.js`
Expected: PASS, existing tests unchanged.

- [ ] **Step 5: Commit** — `feat: Recall Lab dataset version 2 with one-of groups`

---

### Task 2: The fact matcher

**Files:**
- Create: `src/features/recall-lab/recall-lab-match-core.js` (pure; may import only `../eventbase/eventbase-message-hash.js` and `./recall-lab-core.js`)
- Test: `tests/recall-lab-match-core.test.js`

**Interfaces:**
- Consumes: `DEFAULT_MATCHING`, `evaluateQuestion` (Task 1); `distinguishRepeats`, `sourceMessageHashes` from `eventbase-message-hash.js`.
- Produces:
  - `summaryWords(text: string): Set<string>`
  - `summaryOverlap(a: string, b: string): number` — Dice of word sets; when either set is empty, 1 if the summaries are equal after lowercasing and collapsing white space, else 0.
  - `fingerprintOf(event: object): Fingerprint` — `{eventId, eventType, summary, hashes: string[], start: number|null, end: number|null}`; `eventId` = `event_id`, else `_hash`, else `hash`, as a trimmed string.
  - `compareEvent(event: object, fingerprint: Fingerprint, matching): {matches: boolean, sharesMessages: boolean, sameType: boolean, overlap: number, failed: 'messages'|'type'|'summary'|null}` — messages: a shared hash, else (either side has no hashes) overlapping `start..end`; `failed` names the first failing criterion in that order.
  - `evaluateMatchedQuestion(question, injectedEvents: object[], {k, labels: Map<string, Fingerprint>, collectionEvents: object[], matching}): object` — the same fields as `evaluateQuestion`, scored on facts by `compareEvent`, plus `exactRecallAtK` (exact `evaluateQuestion` on the injected events' IDs), `foundByOtherEvent` (facts found only by an event whose ID is not a label ID) and `misses: Array<{fact: string[], reason: 'not-stored'|'stored-not-found', closest: {eventId, summary, overlap, failed}|null, isNearMiss: boolean}>`. `collectionEvents` is always the profile's own full listing (A's for A, B's for B); a miss's reason is read from it.
  - `sameChatShare(collectionEvents: object[], chatMessages: object[]): {checked: number, found: number, share: number|null}` — events with non-empty `source_message_hashes` are checked; found when every hash is among `distinguishRepeats(chatMessages).flatMap(sourceMessageHashes)`; `share` null when none is checked.
- Assignment rule (copy from the spec): in rank order, each injected event goes to the label (expected, forbidden or stale) it matches with the best overlap among labels not found yet; an expected fact wins a tie. Forbidden and stale count per label. Closest event of a miss: among the profile's collection events (else injected) sharing a source message with any fingerprint of the fact, the best overlap. Near miss: reason `not-stored` and the closest shares messages and (same type and overlap ≥ threshold − 0.15) or (another type and overlap ≥ threshold).

- [ ] **Step 1: Write the failing tests** (event helper `ev(id, type, summary, hashes, start, end)`):

```js
it('Dice overlap of 3+ letter words, accents kept', () => {
    expect(summaryOverlap('Tav achète la cuirasse', 'Tav a acheté la cuirasse')).toBeCloseTo(2 * 2 / (3 + 3));
    expect([...summaryWords('Élodie   rit, très fort!')]).toEqual(['élodie', 'rit', 'très', 'fort']);
});
it('summaryOverlap falls back to equal summaries when a side has no long word', () => {
    expect(summaryOverlap('Ai vu', 'ai  vu')).toBe(1);
    expect(summaryOverlap('Ai vu', 'On va')).toBe(0);
});
it('fingerprintOf uses the vector hash when the event has no event_id', () => {
    expect(fingerprintOf({ _hash: 42, summary: 's' }).eventId).toBe('42');
});
it('the sale does not match the purchase on the same messages', () => {
    const buy = fingerprintOf(ev('b', 'item_acquired', 'Tav buys the breastplate', ['h20', 'h21'], 20, 21));
    const sell = ev('s', 'item_lost', 'Tav sells the breastplate', ['h20', 'h21'], 20, 21);
    expect(compareEvent(sell, buy, DEFAULT_MATCHING)).toMatchObject({ matches: false, failed: 'type' });
});
it('events without hashes fall back to window overlap', () => {
    const fp = fingerprintOf(ev('a', 'other', 'Tav buys armour', [], 20, 21));
    expect(compareEvent(ev('x', 'other', 'Tav buys armour', [], 21, 22), fp, DEFAULT_MATCHING).matches).toBe(true);
});
it('a correct skip is not punished: the group is found by the earlier event', () => {
    // labels: purchase 20-21 (A1) and its duplicate 40-41 (A2) as one fact; sale (A3)
    // injected in B: purchase 20-21 reworded slightly, sale
    const row = evaluateMatchedQuestion(question, injectedB, { k: 10, labels, collectionEvents: storedB, matching: DEFAULT_MATCHING });
    expect(row.recallAtK).toBe(1);
});
it('a wrong skip of the sale reads not stored', () => {
    const row = evaluateMatchedQuestion(question, injectedWithoutSale, { k: 10, labels, collectionEvents: storedWithoutSale, matching: DEFAULT_MATCHING });
    expect(row.recallAtK).toBe(0.5);
    expect(row.misses).toEqual([expect.objectContaining({ fact: ['A3'], reason: 'not-stored' })]);
});
it('stored but not injected reads stored-not-found', () => { /* sale in collection, not injected */ });
it('a reworded summary just under the threshold is a near miss', () => { /* overlap 0.4, same type, shared message */ });
it('one injected event counts for one label, expected first on a tie', () => { /* an event matching an expected and a forbidden label equally */ });
it('two near-duplicates matching one forbidden label count once', () => { /* contaminationCount 1 */ });
it('calibration: an unlabelled duplicate found the fact', () => { /* foundByOtherEvent 1, exactRecallAtK 0 */ });
it('sameChatShare counts events whose every source hash is in the chat', () => {
    expect(sameChatShare([{ source_message_hashes: [h(m0), h(m1)] }, { source_message_hashes: ['nope'] }, { summary: 'old' }], [m0, m1])).toEqual({ checked: 2, found: 1, share: 0.5 });
    expect(sameChatShare([{ summary: 'old' }], [m0]).share).toBeNull();
});
```

Each test sketched with a comment is written out in full with the same helpers; its assertion is the one its name states.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/recall-lab-match-core.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement** `recall-lab-match-core.js` with the interfaces above.

- [ ] **Step 4: Run** `npx vitest run tests/recall-lab-match-core.test.js` — Expected: PASS.

- [ ] **Step 5: Commit** — `feat: Recall Lab fact matcher by source messages, type and summary`

---

### Task 3: One collection per profile in the dry run and the adapter

**Files:**
- Modify: `src/features/eventbase/eventbase-workflow.js` (`searchedCollectionsOf`, `runEventBaseRetrieval`, `previewEventBaseRetrieval`)
- Modify: `src/features/recall-lab/recall-lab-eventbase.js`
- Test: `tests/recall-lab-adapter.test.js`, and the workflow's existing preview tests (find them with `grep -ln previewEventBaseRetrieval tests`)

**Interfaces:**
- Produces in the workflow: `previewEventBaseRetrieval({..., onlyCollection})` and `runEventBaseRetrieval({..., onlyCollection})`, where `onlyCollection` is a collection object of the shape `collectionInUse(...).collection` gives. With it, `searchedCollectionsOf` returns `{uuid, ownCollection: onlyCollection, otherChatsCollections: [], lockedLiveCollections: [onlyCollection], archiveCollections: []}`. Without it, unchanged.
- Produces in the adapter (`createEventBaseAdapter` gains seams `listCollectionEntries = getCollectionListing`, `listCollectionChunks = listChunks`):
  - `preflight(settings)` also returns `collection` (A's collection object).
  - `listCollections(settings): Array<{registryKey, collectionId, name}>` — EventBase collections (`vf_eventbase_` prefix, never `vf_archiveevent_`) on the current backend, by name.
  - `collectionFor(registryKey, settings): object|null` — the collection object for `onlyCollection` (registryKey, collectionId, backend, name, isPaused, chatUUID from `parseCollectionId`).
  - `readCollectionEvents(collection, settings, {signal}): Promise<object[]>` — pages of 500 through `listChunks(collectionId, settings, {offset, limit: 500, signal})` until `total` items are read; each returned item is `{...metadata, _hash: item.hash}`. Throws `RecallLabError('Collection <name> could not be read in full (<read> of <total> events).')` when a page comes back short before `total`, `total` is missing, or an item has no metadata.
  - `readChatMessages(): object[]` — the open chat (`chatMessages()`).
  - `runQuery(question, {settings, contextSize, collection})` passes `onlyCollection: collection` when given, and returns `injectedEvents` (the preview's selected events, each with `event_id`/`_hash`, `event_type`, `summary`, `source_message_hashes`, `source_window_start/end` as stored) besides today's fields. If the real preview strips any of these fields, keep them through `previewOf`.

- [ ] **Step 1: Write the failing tests** in `tests/recall-lab-adapter.test.js`:

```js
it('runQuery reads only the collection it is given and returns the injected events', async () => { /* preview spy receives onlyCollection; result.injectedEvents[0] has summary and source_message_hashes */ });
it('readCollectionEvents reads every page', async () => { /* listChunks: total 700, pages of 500 and 200 → 700 events, offsets 0 and 500 */ });
it('stops on a listing shorter than its total', async () => { /* total 700, second page empty → RecallLabError /could not be read in full \(500 of 700/ */ });
it('stops on an item without metadata', async () => { /* RecallLabError */ });
it('listCollections lists EventBase collections of the current backend, no archives', () => { /* entries of qdrant + standard + archive → only qdrant vf_eventbase_ */ });
```

and in the workflow preview test file:

```js
it('a preview given one collection searches it alone', async () => { /* locked collection of another chat and an archive exist; searched set is the one given */ });
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run tests/recall-lab-adapter.test.js <workflow preview test>`; Expected: the new tests FAIL.

- [ ] **Step 3: Implement** the workflow parameter and the adapter methods above.

- [ ] **Step 4: Run** the same command — Expected: PASS.

- [ ] **Step 5: Commit** — `feat: Recall Lab reads one collection per profile`

---

### Task 4: The runner compares two collections

**Files:**
- Modify: `src/features/recall-lab/recall-lab-runner.js`
- Test: `tests/recall-lab-runner.test.js`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces: `runRecallLab({..., collectionB = null})` — `collectionB` is a registry key or null. Profile B exists when `overridesB` or a `collectionB` other than A's registry key is given. Fingerprint mode when `collectionB` is set and differs from A's:
  1. `readCollectionEvents` of A then B (after preflight), checking `signal` between;
  2. labels resolved on A by ID (`fingerprintOf(...).eventId`); missing IDs → `RecallLabError('Some labelled events are not in collection <A>: q1: a, b; q3: c.')`;
  3. `sameChatShare(B events, readChatMessages())`: share < 0.9 → `RecallLabError('Collection <B> does not seem read from this chat: <pct> of its events have their messages here.')`; share < 1 → warning `Only <pct> of collection <B>'s events have their messages in this chat.`; null → warning `Collection <B>'s events carry no message hashes; the same-chat check was skipped.`;
  4. both profiles run with `collection` (A: preflight's; B: `collectionFor(collectionB)`), and each scored by `evaluateMatchedQuestion` with its own listing, `matching = dataset.matching ?? DEFAULT_MATCHING`;
  5. `aggregate` gains `exactRecallAtK`, `foundByOtherEvent`, `notStored`, `storedNotFound`, `nearMisses` (sums / averages as their names say).
- Report: `version: 2`; `profiles.A` and `profiles.B` gain `collectionId`, `collectionName`, `eventCount`, `matching: {mode: 'exact'|'fingerprint', summaryThreshold, sameType}`; top-level `sameChat: {checked, found, share}|null`. Today's fields keep names and meaning. Profile B's `name` is `'overrides'`, `'collection <name>'`, or `'collection <name> + overrides'`.

- [ ] **Step 1: Write the failing tests** (fake adapter with two listings):

```js
it('scores both profiles by fingerprint when B reads another collection', async () => { /* report.profiles.B.matching.mode 'fingerprint'; A too; B recall 1 with a correct skip */ });
it('names the labels not found in collection A', async () => { /* rejects /not in collection .*q1: a/ before any runQuery */ });
it('resolves a label given as a vector hash', async () => { /* A event without event_id, label '42' */ });
it('stops when collection B is from another chat, warns under 100 %', async () => { /* share 0.5 → rejects; share 0.95 → warning in report.warnings */ });
it('B on A\'s own collection runs as today', async () => { /* collectionB = A's registryKey, no overrides → profiles.B null, exact mode, adapter.readCollectionEvents not called */ });
it('an abort during the listing ends the run as an abort', async () => { /* signal aborted while readCollectionEvents pending → rejects with name 'AbortError' */ });
it('reports misses with their reason and the near-miss count', async () => { /* perQuery[0].B.misses[0].reason 'not-stored', aggregate.nearMisses */ });
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run tests/recall-lab-runner.test.js`; Expected: new tests FAIL.

- [ ] **Step 3: Implement** in `runRecallLab`. Listings wait through `raceWithAbort`.

- [ ] **Step 4: Run** `npx vitest run tests/recall-lab-*.test.js` — Expected: PASS.

- [ ] **Step 5: Commit** — `feat: Recall Lab compares two extractions of one chat`

---

### Task 5: The dialog

**Files:**
- Modify: `src/features/recall-lab/recall-lab-markup.js`, `src/features/recall-lab/recall-lab-ui.js`
- Test: `tests/recall-lab-ui.test.js` (and `tests/gui-dna-guards.test.js` must stay green)

**Interfaces:**
- `RECALL_LAB_IDS.collectionB = 'vectfox_recall_lab_collection_b'`. A `select` gene titled **Profile B collection** under the overrides box: first option `Same as profile A` (value `''`), then `listCollections(settings)` by name, A's own marked ` (profile A)`. Filled when the dialog opens; an empty list leaves only the first option.
- Run passes `collectionB: select.value || null`.
- `reportMarkup` adds, in fingerprint mode: per profile the collection name and event count; on A the line `Matcher: <recall>, exact IDs: <exactRecall> (<n> found by an unlabelled event)`; on B `Not stored: <n> (<m> near misses to check) · Stored, not found: <p>`; per question row, each miss with its reason (`not stored in this collection` / `stored, not found`), the closest event's summary, the failed criterion and the overlap, a near miss flagged `check`. The same-chat warning shows with the other warnings.

- [ ] **Step 1: Write the failing tests** in `tests/recall-lab-ui.test.js`:

```js
it('lists EventBase collections for profile B, A first as Same as profile A', () => { /* options text */ });
it('passes the chosen collection to the run', async () => { /* runRecallLab spy receives collectionB */ });
it('shows the matcher line, the miss reasons and near misses in fingerprint mode', () => { /* reportMarkup of a fingerprint report contains the three texts */ });
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run tests/recall-lab-ui.test.js`; Expected: FAIL.

- [ ] **Step 3: Implement** markup and wiring with the existing genes (`select`, `selectOption`, `field`, `hint`, `resultList`).

- [ ] **Step 4: Run** `npx vitest run tests/recall-lab-ui.test.js tests/gui-dna-guards.test.js` — Expected: PASS.

- [ ] **Step 5: Commit** — `feat: Recall Lab dialog picks profile B's collection and explains misses`

---

### Task 6: Documentation and counters

**Files:**
- Modify: `Doc/features/recall-lab.md`, `Doc/features/eventbase.md`, `Doc/HISTORIQUE-ET-ROADMAP.md`, `README.md`, `tests/docs-truth.test.js`

- [ ] **Step 1:** `Doc/features/recall-lab.md`: TOC entry and section **Comparing two extractions of one chat** (the breastplate example from the spec, how to make the two copies, dataset version 2 with a group, `matching`, the matcher rule, miss reasons, near misses, the matcher line, the same-chat check, isolation of each profile); **Dataset JSON** section names version 2; **Limits** adds: summaries written without spaces (Japanese, Chinese) match only when equal; labels are copied by hand; the two copies must hold the same messages.
- [ ] **Step 2:** `Doc/features/eventbase.md`, Memory-aware extraction: one paragraph "Measuring it before turning it on" pointing to that section.
- [ ] **Step 3:** Roadmap: a dated 2026-12-20 row, §3.1 bench item and "banc de rappel v2" updated; README test counters.
- [ ] **Step 4:** Run `npm test > <workspace>/full.log 2>&1; tail` and update the counters in README, roadmap and `tests/docs-truth.test.js` (file count +1 for `tests/recall-lab-match-core.test.js`, test totals measured, previous totals added to the stale list), then rerun.
Expected: exit 0.
- [ ] **Step 5: Commit** — `docs: Recall Lab comparison of two extractions`
