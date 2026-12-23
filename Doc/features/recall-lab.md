# Recall Lab

Recall Lab measures EventBase retrieval against your own labelled questions. Write down a set of questions for one chat with the event IDs that should come back, run it through the same EventBase retrieval a reply runs, and see what it finds, what it misses and what it should not have found. You can run the current settings (profile A) and a second set of overrides (profile B) in one pass and compare them.

It is a dry run: nothing is written to EventBase or Qdrant, nothing is injected into the prompt, and no extraction LLM call is made. The query embeddings sent to your provider may be billed (see [What a run measures](#what-a-run-measures)).

## What's on this page

- [Where it is](#where-it-is)
- [What a run measures](#what-a-run-measures)
- [Dataset JSON, versions 1 and 2](#dataset-json-versions-1-and-2)
- [Metrics](#metrics)
- [Why a memory was missed](#why-a-memory-was-missed)
- [A/B comparison](#ab-comparison)
- [Comparing two extractions of one chat](#comparing-two-extractions-of-one-chat)
- [The RP fixture](#the-rp-fixture)
- [Limits of v0](#limits-of-v0)

## Where it is

On the **Action** page, in the **Checks** card: **Recall Lab** → **Open Recall Lab**. The dialog has:

- a **Dataset JSON** box: paste a dataset, or press **Load JSON file** (a file up to 2 MiB), or press **Load example** for a two-question example;
- an optional **Profile B overrides** box: a JSON object of settings to merge over your current settings for profile B;
- **Run**, which validates both boxes first and then runs the dataset; **Export report** becomes available after a successful run and downloads the report as `vectfox-recall-lab-<dataset-slug>-<UTC timestamp>.json`;
- a summary, A/B comparison when profile B is set, and a per-question table with errors and failures named.

A run needs an open chat whose EventBase collection in use is not paused; otherwise **Run** stops before any search and says why. Closing the dialog cancels a run that is still going.

## What a run measures

Each question runs through EventBase's reply preview (`previewEventBaseRetrieval` → `retrieveEvents` + `formatRetrievedMemories`), the same dry run the Query Tester uses, on the open chat's collection in use. The search is quiet and uses the host context window (or an explicit context size when a caller passes one).

What is guaranteed and what is out of scope:

- **Agent Mode and Story Arc are forced off** in both profiles. A setting or override that tries to turn either on is ignored, and the report lists a warning.
- **No extraction call** is made and **nothing is written** to EventBase or Qdrant. Nothing is injected into the prompt.
- **Query embeddings may be sent to your embedding provider** for each question, once per profile (so twice with profile B), and may be billed. The dialog and the report say so.
- **It reads the collections a reply reads**: the chat's collection in use, plus any other collections locked to this chat and its archives (the same search set as a normal reply). The exception is a run with a **Profile B collection** set: then each profile reads its one collection alone (see [Comparing two extractions of one chat](#comparing-two-extractions-of-one-chat)).
- **The measured block is the EventBase block only.** The bytes are the UTF-8 length of the dry-run EventBase block (`injectionText`) with its framing, wrapper and Context prompt, before the shared memory budget's finalization. LoreBase, Summarizer, Core Facts, Story State and StoryArc are outside the measurement (StoryArc is forced off; the others are not injected by this dry run).
- **Per-question failures do not fail the whole run.** An adapter error or a `failureMessage` from the search leaves that question with no injected events, records the error on its row and counts it in `failedQuestions`; the run continues.
- **Matching is exact** on the trimmed string form of the ID EventBase stores: `event_id`, or the vector hash (`_hash`) when an event has no `event_id`. With a Profile B collection set, both profiles are matched by fingerprint instead (messages, type and summary).
- **Each question leaves its own retrieval trace.** On a copy of the profile's settings — never on the profile itself or the report snapshot — the adapter turns the memory inspector on and search reuse off, so the dry run finalizes the trace of that question's search (not a reply's reused one). The trace is reduced to keys, statuses, ranks and short notes: no summaries or texts. It is what the miss causes below are read from.

## Dataset JSON, versions 1 and 2

A dataset is one JSON object. Unknown keys are rejected; the dialog shows every validation issue it finds and runs nothing until they are fixed.

```json
{
  "version": 1,
  "name": "My chat — first 40 questions",
  "description": "What the set covers and how the labels were chosen.",
  "k": 10,
  "scenario": {
    "name": "Optional scene notes",
    "events": [
      { "event_id": "eb_arrival_vell", "event_type": "character_introduction", "summary": "Ana arrives at the castle." }
    ]
  },
  "questions": [
    {
      "id": "q01-meet",
      "query": "Where did Ana first meet Bo?",
      "expectedEventIds": ["eb_arrival_vell"],
      "forbiddenEventIds": ["eb_unrelated_battle"],
      "staleEventIds": ["eb_old_injury"],
      "type": "fact",
      "note": "Optional reviewer note."
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `version` | Required, the number `1` or `2`. Version 2 adds groups and `matching` (below); a version 1 file runs as before. |
| `name`, `description` | Optional labels: up to 200 and 4 000 characters. |
| `k` | Optional evaluation K, a whole number from 1 to 50. When omitted it defaults to 10. The dialog reads it from the dataset; it has no separate K field. A runner option can override it. |
| `scenario` | Optional: a string, or an object with `name` (≤ 200), `description` (≤ 2 000) and `events` (≤ 1 000). Each event has a required unique `event_id` and optional `event_type` (≤ 80), `summary` (≤ 1 000) and `updates` (≤ 120, the ID of an earlier event it changes). Scenario data documents the set and lets a fixture check that every label points at a real event; the runner does not score against it. |
| `questions` | Required, array of 1 to 500 questions. |
| `question.id` | Required, unique, ≤ 120 characters. |
| `question.query` | Required, ≤ 4 000 characters; this is the search text. |
| `question.expectedEventIds` | Required, 1 to 20 IDs: the relevant events the question should bring back. In version 2, an entry may be a list of IDs, a **group**: the fact is found when any one of them is injected. |
| `matching` | Optional, version 2 only: `{"summaryThreshold": 0.5, "sameType": true}`, the fingerprint rule used when comparing two collections. `summaryThreshold` is above 0 and at most 1; `sameType` is true or false. |
| `question.forbiddenEventIds` | Optional, 0 to 20 IDs: events that must **not** be injected (wrong answers, contamination). |
| `question.staleEventIds` | Optional, 0 to 20 IDs: outdated events. One injected with its replacement in the block, or with the replacement's summary in its `superseded_by` mark, is resolved and not counted as a false supersession. |
| `question.type`, `question.note` | Optional free labels: `type` ≤ 60 characters (the fixture uses `fact`, `relation`, `temporal`, `thread`, `epistemic`, `recent`, `hard-negative`), `note` ≤ 2 000 characters. |

Expected, forbidden and stale IDs cannot overlap one another, and none can repeat inside its own list (a group counts as its IDs). IDs may be strings or finite numbers; both are trimmed to strings.

A group is one fact for every metric: it counts once in Recall@K, MRR and nDCG@K, whichever of its IDs was found. Use it when your collection holds the same fact twice (a duplicate, or one event and the event that changes it), so that finding either one counts.

```json
{ "id": "q-breastplate", "query": "Does Tav own a breastplate?", "expectedEventIds": [["A1", "A2"], "A3"] }
```

**Profile B overrides.** The second box takes a JSON object of setting names and values, such as `{"eventbase_retrieval_top_k": 5, "eventbase_rerank_w_cosine": 0.7}`. It is deep-merged over a clone of your current settings: nested objects merge, arrays and scalars replace, and neither your settings nor the overrides are mutated. `__proto__`, `constructor`, `prototype` and circular values are rejected. Overrides that try to enable Agent Mode or Story Arc are ignored with a warning. Leave the box empty for an A-only run.

Datasets are not saved by Recall Lab: keep the JSON file yourself, and export the report if you want a record of a run.

## Metrics

Every per-question metric uses the first **K** injected events, in the retrieval's ranked order, except where noted. K is resolved from the runner option, then the dataset's `k`, then 10; it must be a whole number from 1 to 50.

For one question, with `E` = expected IDs, `F` = forbidden IDs and `S` = stale IDs:

- **Recall@K** = expected IDs found among the first K injected events / number of expected IDs.
- **recallAll** = expected IDs found anywhere in the injected block / number of expected IDs. It is the coverage of the labels, even when an event landed below K.
- **microRecallAtK** (aggregate only) = total expected hits at K / total expected IDs over all questions.
- **completeRecallAtK** (aggregate only) = number of questions whose expected IDs were all in the first K.
- **MRR** = 1 / rank of the first expected event inside the first K, or 0 when no expected event is in K. The first rank also appears per question.
- **nDCG@K** = binary-relevance nDCG over the first K injected events (duplicate IDs count once); the ideal DCG uses up to K expected IDs. A duplicate cannot push nDCG above 1.
- **Contamination** = forbidden IDs injected anywhere in the block (not only in K). Per-question `contaminationCount` and rate, plus aggregate micro `contaminationRate` (count / all forbidden labels) and `questionsWithContamination`.
- **False supersession** = stale IDs injected **without** their resolution. A stale event injected with its replacement in the block, or with the replacement's summary in its `superseded_by` mark, is listed under `resolvedStaleInjectedIds` and excluded from `falseSupersessionCount` / `falseSupersessionRate`; `staleInjectedIds` keeps every stale ID injected, and `unresolvedStaleInjectedIds` is the subset counted as false supersession. The EventBase adapter reports `resolvedEventIds` from the preview's selected events. Same counts/rates as contamination, under `falseSupersession*` and `questionsWithFalseSupersession`.
- **Bytes** = UTF-8 size of the EventBase dry-run block, per question (`injectedBytes`) and in aggregate (`totalInjectedBytes`, `avgInjectedBytes`), plus `injectedCount`/`avgInjectedCount`.
- **Failed questions** = questions whose row carries an adapter `error` or a search `failureMessage`; counted in `failedQuestions`. Their metrics are scored on whatever events were injected (none on a failure).
- **missedExpectedIds**, `expectedHitsAtK`, `expectedHitsAll`, `injectedEventIds`, `topKEventIds` and `duplicateInjectedCount` are also kept per question in the report.

Aggregate recall, MRR and nDCG are macro-averages (mean of the per-question ratios); contamination and false-supersession rates are micro-averages over every labelled ID so a question with many forbidden IDs weighs accordingly. Recall@K and recallAll agree when K covers the whole injected block; the two are kept separate so a top-K cut and a full-block cut can be compared.

## Why a memory was missed

Every missed expected fact gets a cause, read from that question's compact retrieval trace:

- a trace row exists for the event's key (`event_id`, else the vector hash): its status is the cause — `deduped`, `below_top_k`, `below_min_importance`, `filtered_other` (already in recent context), `already_core_fact`, `ceded_to_variety`, `ceded_to_recall`, `trimmed_by_budget`, `replaced_by_story_arc`, or `injected` when the search marked it injected but it did not count as its label — with the trace's note when it has one;
- a trace exists but holds no row for the event: `not_retrieved` — the search did not return it among its candidates (similarity threshold, ANN candidate pool, or branch isolation; in exact mode the event may also be absent from the collection). When the trace is truncated, the note names how many candidates it holds and how many the search scored; the event may be among those left out;
- no trace at all: `unknown` — the inspector was off, the search was reused (not in Recall Lab, which turns reuse off), or the search failed before recording a trace.

In exact mode the per-question row carries `missCauses`, a map from each missed expected ID to `{cause, note}` (and `rank` when the trace row has one). There is no `not-stored` cause in exact mode: exact scoring does not read the collection, so an event absent from the trace is `not_retrieved`, not proof that the extraction never stored it.

In the two-collection (fingerprint) mode, each existing miss also carries `cause` and `causeNote`:

- **not stored** keeps cause `not-stored` — the profile's collection does not hold the fact (never extracted, or extracted differently);
- **stored, not found** looks up the stored event that matches the label (the one named as `closest`) by its key in that profile's trace, giving its status, `not_retrieved` when the trace holds no row for it (without suggesting the event is absent from the collection), or `unknown` without a trace. `causeRank` is kept when the row has a rank.

Each profile's aggregate carries `missReasons`, a count per cause over its missed expected facts or facts (exact counts missed expected IDs; fingerprint counts missed facts). The dialog's metrics show them as **Why memories were missed** (`deduped 3 · below top-k 2 · trimmed by budget 1 · not retrieved 4 · unknown 0`; `unknown 0` is shown whenever any cause is counted), and the per-question table adds the cause beside each missed ID (`Missed A3 (deduped)`) or stored miss (`Missed A3: stored, not found (below top-k)`). The compact trace is included on each scored row that has one as `retrievalTrace` (`{candidates: [{key, status, rank, note}], truncated, totalCandidates}`); the report stays free of candidate summaries and texts.

## A/B comparison

With overrides set, each question runs twice: profile A (current settings) then profile B (current settings deep-merged with the overrides), both with Agent Mode and Story Arc forced off. The report keeps both runs per question and adds:

- **Deltas** (`comparison.deltas`), always **B − A**, for Recall@K, recallAll, microRecallAtK, MRR, nDCG@K, completeRecallAtK, contamination count/rate, false-supersession count/rate, average injected count and bytes, and failed questions.
- **Per-question outcomes** (`better`, `worse`, `same`) in a fixed order: first Recall@K, then recallAll, MRR and nDCG@K (higher is better); if those tie, lower contamination count; then lower false-supersession count; then fewer injected bytes. The first differing criterion decides. `comparison.summary` counts better, worse and same.
- The dialog's comparison section shows the aggregate deltas and the better/worse/same counts; the per-question table shows the A and B metrics and the Δ Recall@K column.

These are measurements on a small hand-labelled set, not significance tests: a positive delta says B did better on these questions, not that it will on every chat.

## Report snapshot

The report carries a snapshot of the settings that actually ran, so two runs can be compared even after the live settings change:

- **`datasetHash`** — SHA-256 of the canonical JSON of the validated dataset (questions, labels, `k`, matching, name and description).
- **`environment`** — `extensionVersion` (the manifest version, or `null` when it cannot be read), `backend`, and `embedding` (`provider`, `model`, `connectionProfileId`). On a connection profile the model can be `null` because it lives in the profile; `connectionProfileId` identifies that profile.
- **`profiles.A.settings` / `profiles.B.settings`** — the effective settings of each profile: Agent Mode and Story Arc forced off, B's overrides deep-merged, and every other setting as it ran.
- **`profiles.A.settingsHash` / `profiles.B.settingsHash`** — SHA-256 of the canonical JSON of that profile's snapshot.
- **Left out** — `superadmin`, and every object or list the settings hold except `cleaning` and `debug_domain`: collections, Story State notes, LoreBase's books and selections, former character names, memory profiles. A store added later is left out too. Two runs that differ only in one of these, such as LoreBase's chosen entries, have the same `settingsHash`.
- **Redacted** — any key whose name is `api_key`, `secret`, `token`, `password` or `authorization` as a whole name segment; its value becomes `[redacted]`, in B's overrides too. This is a name check, not a guarantee: review a report before sharing it. It includes prompts, text-cleaning patterns, provider URLs and budgets, and beside the settings the chat's and collection's names, your questions and notes, B's overrides as you typed them, and, when two collections are compared, the summaries of missed events.
- **Miss causes and traces** — each scored row's compact `retrievalTrace` holds event keys, trace statuses, ranks and short notes only; candidate summaries and texts are stripped. Exact-mode `missCauses` and fingerprint `misses[].cause` / `causeNote`, and each profile's aggregate `missReasons`, are additive fields in report version 2.
- **Canonical** — both hashes sort object keys, so they do not depend on property order. `settingsHash` identifies the redacted snapshot, not the live settings.

The 14 runs of 19–20/12/2026 predate this snapshot: their reports carry only B's overrides, which is why their A baselines cannot always be reconstructed. New reports carry the snapshot.

## Comparing two extractions of one chat

This answers "does an extraction setting help?", for example **Show stored events to the extractor** ([Memory-aware extraction](eventbase.md#memory-aware-extraction)). Event IDs differ from one extraction to the next, so labels written on one collection are recognised in the other by what the event is.

**Make the two copies.** Duplicate the chat in SillyTavern, then read each copy into its own EventBase collection: one with the setting off, one with it on. Both copies must hold the same messages. Open the first copy (setting off): its collection is profile A's. Write your dataset with that collection's `event_id` values, as usual.

**Run it.** In the dialog, set **Profile B collection** to the other copy's collection. The first choice, **Same as profile A**, runs as before. Overrides may be added; they apply to profile B on its collection.

**The example.** In copy 1 (off), the purchase of the dwarven breastplate was stored twice, A1 and A2, and its sale once, A3. In copy 2 (on), the second purchase was skipped as already known, and the purchase reads B1, the sale B3. The question "Does Tav own a breastplate?" expects `[["A1", "A2"], "A3"]`. On copy 2, B1 matches the purchase group and B3 matches the sale: recall 100 %. Had copy 2 also skipped the sale by mistake, the sale would show as **not stored in this collection**.

**How an event is recognised.** At the start of the run, Recall Lab reads collection A whole and keeps every labelled event's fingerprint; a label A does not hold stops the run and names it. An injected event matches a label when all three hold:

1. **Messages**: they share a source message (by the message hashes EventBase stores; by overlapping windows when either has none).
2. **Type**: same `event_type` (unless `matching.sameType` is false).
3. **Summary**: the Dice overlap of their summaries' words of 3 or more letters, lowercased, reaches `matching.summaryThreshold` (0.5 by default). A summary with no such word matches only an equal summary.

In rank order, each injected event counts for the one label it matches best among those not found yet; an expected fact wins a tie against a forbidden or stale one. Two near-duplicates of one forbidden event count one contamination.

**What the report adds.**

- Each profile shows its collection and event count.
- Profile A shows `Matcher: <recall>, exact IDs: <recall> (<n> found by an unlabelled event)`. On A, the matcher should agree with exact IDs; a gap means a duplicate of a labelled event found it, which a group would make explicit.
- Profile B shows `Not stored: <n> (<m> near misses to check) · Stored, not found: <p>`.
- Each missed fact says why: **not stored in this collection** (the extraction did not keep it), or **stored, not found** (the search missed it), now with the retrieval cause of the stored match (`deduped`, `below_top_k`, `not_retrieved`, `unknown`, ...; see [Why a memory was missed](#why-a-memory-was-missed)). The label's summary is shown beside its closest event on the same messages (for a stored fact, the stored event that matches), with the criterion it failed and its overlap.
- A **near miss** is a "not stored" fact with an event on its messages within 0.15 under the threshold with the same type, or at the threshold with another type; that event is the one shown. It is marked `check`: read both summaries, the fact may be there in other words.

**The same-chat check.** Collection B's events must come from this chat: under 90 % of its events (those with message hashes) found among the open chat's messages, the run stops; under 100 %, it warns. Events with no message hashes are not checked; when none have any, the check is skipped with a warning. The open chat's messages are those EventBase reads (story order, messages with text). Each collection is read whole before the first question, each event's summary taken from its stored text; a collection that changes while it is read (an extraction writing to it) stops the run.

**Isolation.** In this mode each profile reads its one collection alone: no other collection locked to the chat, no archive. The report's version is 2, with `profiles.*.collectionId`, `collectionName`, `eventCount`, `matching`, the per-question `misses`, and `sameChat`. `exactRecallAtK` and `foundByOtherEvent` are `null` on profile B, whose event IDs are never the labels. While the two collections are read, before the first question, the status line names the collection being read.

## The RP fixture

`tests/fixtures/recall-lab-rp.json` is a ready version 1 dataset to try the format: **Le château des dettes — RP fixture**, 34 scenario events and **42 questions**, K = 10. It spans seven question types — 10 `fact`, 6 `relation`, 7 `temporal`, 6 `thread`, 5 `epistemic`, 4 `recent` and 4 `hard-negative` — with 51 expected, 15 forbidden and 7 stale labels. Every labelled ID exists in its scenario, every scenario event is referenced, some questions expect two events, and several `epistemic` questions carry forbidden labels.

The fixture's IDs belong to its test scenario, not to your collection. Its tests (`tests/recall-lab-fixture.test.js`) check the dataset rules and run it through an injected adapter: an oracle run scores recall 1, and a regressed profile B scores worse with contamination and false supersession. For a real benchmark, copy the fixture and replace the IDs with `event_id` values from your own collection.

The Phase 0 tests make no real Qdrant search or LLM/embedding call: the runner and adapter are tested with injected seams, the dialog with jsdom, and the fixture with an oracle adapter. Real runs now exist; see [Real runs](#real-runs-1920122026).

## Real runs (19–20/12/2026)

Fourteen reports were exported: thirteen from the 89-event Sam Ashina collection (`qwen3-embedding-8b`, `k=10`, EventBase only, Agent Mode and Story Arc forced off) and one 42-question pilot on the older 166-event collection. The datasets are [v2](../../recall-lab-sam-ashina-v2.json), [v3](../../recall-lab-sam-ashina-v3.json), [v4](../../recall-lab-sam-ashina-v4-validation.json) (held out), [v5](../../recall-lab-sam-ashina-v5-validation.json) (confirmation) and the [42-question pilot](../../recall-lab-sam-ashina.json).

- **v3, 38 questions:** 0.947 recall@10 → 1.000 with `native_rerank + gap 2`; contamination 12 → 10.
- **v4, 24 held-out questions:** 0.854 → 0.938 with `importance 0.05 + recency 0.05`; contamination 13 → 12. `native_rerank + gap 2` raised contamination to 21 on this set.
- **v5, 12 questions:** 0.958 → 1.000 with `dedup_content_similarity 0.92`; contamination stayed 4. It recovers `v5-09` (thread).
- **No setting wins on all three sets.** The A baseline is not constant across runs (v3 0.947/12 vs 0.921/8; v4 0.854/13 vs 0.771/17), and these 14 reports predate the settings snapshot: they store only B's overrides. No `stale` labels were used, and no extraction or generation was measured.

The full table, per-type results and methodological limits are in [recall-lab-runs-2026-12-20.md](../../Doc/formation/recall-lab-runs-2026-12-20.md).

**Controlled protocol (20/12/2026).** A headless harness called the real `retrieveEvents()` against Qdrant and real embeddings for 20 configurations × v3/v4/v5. It reproduced the known runs and explained the A drift: v4 22:13 A was the JS baseline; v4 22:09/22:35/22:50 A was native with default weights; v3 00:12 A was native with 0.05/0.05 weights. Best consistent setting: native + weights 0.05/0.05 + gap 10 + variety 0.15 (v3 0.921/0.789/8; v4 0.938/0.735/13; v5 0.958/0.847/4). `gap 2` reaches 1.000 on v3/v5 but raises v4 contamination to 24. `dedup 0.92` showed no effect on these native runs; `top-k 6` and `variety 0` were not net wins. Generation remains unmeasured. See [the protocol](../../Doc/formation/recall-lab-protocol-2026-12-20.md) and [raw results](../../Doc/formation/recall-lab-protocol-results-2026-12-20.json).

**Extraction micro-A/B (20/12/2026).** The real `extractEvents()` ran on 13 windows with `deepseek-v4.1-flash` and 2 with `gpt-6-luna`, with and without stored neighbors. No `known` skip was emitted by either model. `updates` links appeared only with GPT-6 Luna (3 links); deepseek emitted none. Events increased (21→25 and 2→3) and the memory block added ~1,000 prompt tokens per window. The setting stays opt-in. See [the extraction note](../../Doc/formation/recall-lab-extraction-2026-12-20.md) and [raw results](../../Doc/formation/recall-lab-extraction-results-2026-12-20.json).

**Generation micro-test (20/12/2026).** A grounded QA probe on four v5 questions with `gpt-6-luna`, with and without the retrieved memory block, completed two questions: v5-01 scored 1/1 and v5-02 scored 2/0. v5-03 and v5-04 were blocked by the provider's safety filter on this adult chat. This is not the roleplay generation evaluation (voice, agency, scene coherence, knowledge boundaries). See [the generation note](../../Doc/formation/recall-lab-generation-2026-12-20.md) and [raw results](../../Doc/formation/recall-lab-generation-results-2026-12-20.json).

**Gemma 4 IT follow-up (20/12/2026).** `google/gemma-4-31b-it` was tested on the same 13 extraction windows and 4 generation questions (no Glistening Gem/nokeep). Extraction: 0 `known`, 2 `updates`, 25 off / 24 on, 145,254/16,817 tokens. Generation: all four prompts passed; with/without scores v5-01 1/1, v5-02 2/0, v5-03 1/0, v5-04 1/0. "IT" does not mean uncensored: Gemma passed the prompts GPT-6 Luna could not, but the GPT-6 Luna judge itself blocked on the explicit v5-04 answer (judged by Gemma). See [the Gemma note](../../Doc/formation/recall-lab-gemma-2026-12-20.md) and [raw results](../../Doc/formation/recall-lab-gemma-results-2026-12-20.json).

**Muse Ember 1.1 / GLM 5.3 Flash (20/12/2026).** Both models force thinking; `reasoning_effort: none` and `thinking: disabled` are rejected. On 3 extraction windows, thinking modes truncated at 4,096 tokens (Muse 2/3, GLM 3/3; GLM 76–91 s/call); GLM with `reasoning_effort: low` produced 5 events, 2 `updates`, 0 `known` at ~14 s/call. Generation: GLM thinking 2/2/2, GLM low 2/2/0, Muse 2/blocked/blocked (v5-02/03/04). Muse is not recommended; GLM thinking is the best generation candidate tested, GLM low/Gemma for extraction. No Glistening Gem/nokeep. See [the Muse/GLM note](../../Doc/formation/recall-lab-thinking-2026-12-20.md) and [raw results](../../Doc/formation/recall-lab-thinking-results-2026-12-20.json).

**DeepSeek 4.1 Flash 1214 / 1214-uncensored (20/12/2026).** Both base and uncensored have a separate `:thinking` variant; the default is no thinking. On 3 extraction windows, non-thinking modes produced valid events: `1214` 6 events / 1 `updates`, `1214-uncensored` 7 events / 2 `updates`, both 0 `known`; thinking modes truncated at 4,096 tokens (base 2/3, uncensored 1/3) and took 32–43 s/call. Generation: `1214` 1/2/2, `1214:thinking` 2/1/2, `1214-uncensored` 2/2/0, `1214-uncensored:thinking` 2/2/2 (v5-02/03/04); no safety block. No Glistening Gem/nokeep. See [the DeepSeek 1214 note](../../Doc/formation/recall-lab-deepseek-1214-2026-12-20.md) and [raw results](../../Doc/formation/recall-lab-deepseek-1214-results-2026-12-20.json).

**Synthetic `known` test (20/12/2026).** Re-extracting a stored window with its own events in the memory block showed that the skip path works: DeepSeek 1214 base/uncensored skipped both events on 64–65; Gemma 4 IT skipped M2 and linked M1 on 92–93; GLM low skipped both on 92–93. DeepSeek did not skip on 92–93; GLM low returned empty on 64–65. The 0 `known` on real windows was due to the absence of true repeats, not a broken path. The real gain still needs the two-copy protocol. See [the known note](../../Doc/formation/recall-lab-known-2026-12-20.md) and [raw results](../../Doc/formation/recall-lab-known-results-2026-12-20.json).

**Headless RP loop (20/12/2026).** Six neutral new turns were generated with DeepSeek 1214-uncensored thinking and extracted in A (memory off) and B (memory on) with DeepSeek 1214-uncensored without thinking. A produced 10 events, B 9, with 0 `known` and 0 `updates`. B had 5–6 memory neighbors per turn, including the relevant promises, but the new turns added new details. The skip is rare in a new RP; explicit callbacks/updates are needed. This is not the TauriTavern RP. See [the headless RP note](../../Doc/formation/recall-lab-rp-headless-2026-12-20.md) and [raw results](../../Doc/formation/recall-lab-rp-headless-results-2026-12-20.json).

**Long headless RP loop (20/12/2026).** Fifteen neutral turns with deliberate callbacks (promise repeated word-for-word at turns 4 and 6, promise changed at turn 7) gave A = 20 events, B = 18, 0 `known`, 1 `updates`. The update at turn 7 links the changed promise (separate house) to the promise event from turn 4. `known` stayed at 0 despite exact repetitions because each scene added new context. The practical value of memory-aware extraction is therefore mostly `updates`, not the skip. See [the long RP note](../../Doc/formation/recall-lab-rp-long-2026-12-20.md) and [raw results](../../Doc/formation/recall-lab-rp-long-results-2026-12-20.json).

## Limits of v0

- **EventBase only.** It measures the EventBase retrieval block; LoreBase picks, Summarizer Injection, Core Facts, Story State and StoryArc are outside it. Agent Mode and Story Arc are forced off and cannot be enabled by overrides.
- **Miss causes depend on the trace.** The trace is kept in memory for the last search of the chat, holds at most 60 candidates, and is recorded only while the memory inspector is on; Recall Lab turns the inspector on and search reuse off on its own copy of the settings, so a question's cause is read from its own finalized trace. A trace that could not be recorded (a failed search, or a caller that disabled it) gives `unknown`; an event absent from a truncated trace gives `not_retrieved` with a truncation note, not a claim that it was ranked low. Exact mode cannot say "not stored"; only the two-collection mode can, and it reads the stored match's key from the profile's own trace. Candidate summaries and texts are not kept in the report.
- **Shared budget not finalized.** The dry run does not apply the shared memory budget's finalization (`scope.sharedBudgetFinalizeApplied: false`); the bytes are the unfinalized EventBase block as formatted.
- **Reply search set, not per-collection.** A dry run reads the same collections a reply would, including other collections locked here and archives; only a run with a Profile B collection reads one collection per profile.
- **Two extractions: summaries written without spaces** (Japanese, Chinese) are one word each, so they match only when equal.
- **Two extractions: labels are copied by hand** from collection A; the two copies must hold the same messages, or the same-chat check stops the run.
- **JSON editing only.** There is no question editor, no dataset library or persistence, and no K input in the dialog: K comes from the dataset (or 10).
- **Real runs cover EventBase retrieval only.** Fourteen live runs exist (19–20/12/2026), but they do not measure extraction, generation, StoryArc/Agent Mode, shared-budget finalization or false supersession. The fixture's oracle/regressed numbers remain synthetic.
- **Not an end-to-end prompt benchmark.** The bytes and metrics do not include the other blocks, the shared budget's finalization, or the host's own prompt; use Diagnostics → Context for the whole prompt.
- **Cost.** Query embeddings may be billed per question and per profile; there are no extraction calls and no writes.

[Back to the README](../../README.md)
