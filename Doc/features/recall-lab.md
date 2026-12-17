# Recall Lab

Recall Lab measures EventBase retrieval against your own labelled questions. Write down a set of questions for one chat with the event IDs that should come back, run it through the same EventBase retrieval a reply runs, and see what it finds, what it misses and what it should not have found. You can run the current settings (profile A) and a second set of overrides (profile B) in one pass and compare them.

It is a dry run: nothing is written to EventBase or Qdrant, nothing is injected into the prompt, and no extraction LLM call is made. The query embeddings sent to your provider may be billed (see [What a run measures](#what-a-run-measures)).

## What's on this page

- [Where it is](#where-it-is)
- [What a run measures](#what-a-run-measures)
- [Dataset JSON, version 1](#dataset-json-version-1)
- [Metrics](#metrics)
- [A/B comparison](#ab-comparison)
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
- **It reads the collections a reply reads**: the chat's collection in use, plus any other collections locked to this chat and its archives (the same search set as a normal reply). It is not a per-collection isolation test.
- **The measured block is the EventBase block only.** The bytes are the UTF-8 length of the dry-run EventBase block (`injectionText`) with its framing, wrapper and Context prompt, before the shared memory budget's finalization. LoreBase, Summarizer, Core Facts, Story State and StoryArc are outside the measurement (StoryArc is forced off; the others are not injected by this dry run).
- **Per-question failures do not fail the whole run.** An adapter error or a `failureMessage` from the search leaves that question with no injected events, records the error on its row and counts it in `failedQuestions`; the run continues.
- **Matching is exact** on the trimmed string form of the ID EventBase stores: `event_id`, or the vector hash (`_hash`) when an event has no `event_id`.

## Dataset JSON, version 1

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
| `version` | Required, must be the number `1`. |
| `name`, `description` | Optional labels: up to 200 and 4 000 characters. |
| `k` | Optional evaluation K, a whole number from 1 to 50. When omitted it defaults to 10. The dialog reads it from the dataset; it has no separate K field. A runner option can override it. |
| `scenario` | Optional: a string, or an object with `name` (≤ 200), `description` (≤ 2 000) and `events` (≤ 1 000). Each event has a required unique `event_id` and optional `event_type` (≤ 80) and `summary` (≤ 1 000). Scenario data documents the set and lets a fixture check that every label points at a real event; the runner does not score against it. |
| `questions` | Required, array of 1 to 500 questions. |
| `question.id` | Required, unique, ≤ 120 characters. |
| `question.query` | Required, ≤ 4 000 characters; this is the search text. |
| `question.expectedEventIds` | Required, 1 to 20 IDs: the relevant events the question should bring back. |
| `question.forbiddenEventIds` | Optional, 0 to 20 IDs: events that must **not** be injected (wrong answers, contamination). |
| `question.staleEventIds` | Optional, 0 to 20 IDs: outdated events that must **not** be injected (false supersession). |
| `question.type`, `question.note` | Optional free labels: `type` ≤ 60 characters (the fixture uses `fact`, `relation`, `temporal`, `thread`, `epistemic`, `recent`, `hard-negative`), `note` ≤ 2 000 characters. |

Expected, forbidden and stale IDs cannot overlap one another, and none can repeat inside its own list. IDs may be strings or finite numbers; both are trimmed to strings.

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
- **False supersession** = stale IDs injected anywhere in the block. Same counts/rates as contamination, under `falseSupersession*` and `questionsWithFalseSupersession`.
- **Bytes** = UTF-8 size of the EventBase dry-run block, per question (`injectedBytes`) and in aggregate (`totalInjectedBytes`, `avgInjectedBytes`), plus `injectedCount`/`avgInjectedCount`.
- **Failed questions** = questions whose row carries an adapter `error` or a search `failureMessage`; counted in `failedQuestions`. Their metrics are scored on whatever events were injected (none on a failure).
- **missedExpectedIds**, `expectedHitsAtK`, `expectedHitsAll`, `injectedEventIds`, `topKEventIds` and `duplicateInjectedCount` are also kept per question in the report.

Aggregate recall, MRR and nDCG are macro-averages (mean of the per-question ratios); contamination and false-supersession rates are micro-averages over every labelled ID so a question with many forbidden IDs weighs accordingly. Recall@K and recallAll agree when K covers the whole injected block; the two are kept separate so a top-K cut and a full-block cut can be compared.

## A/B comparison

With overrides set, each question runs twice: profile A (current settings) then profile B (current settings deep-merged with the overrides), both with Agent Mode and Story Arc forced off. The report keeps both runs per question and adds:

- **Deltas** (`comparison.deltas`), always **B − A**, for Recall@K, recallAll, microRecallAtK, MRR, nDCG@K, completeRecallAtK, contamination count/rate, false-supersession count/rate, average injected count and bytes, and failed questions.
- **Per-question outcomes** (`better`, `worse`, `same`) in a fixed order: first Recall@K, then recallAll, MRR and nDCG@K (higher is better); if those tie, lower contamination count; then lower false-supersession count; then fewer injected bytes. The first differing criterion decides. `comparison.summary` counts better, worse and same.
- The dialog's comparison section shows the aggregate deltas and the better/worse/same counts; the per-question table shows the A and B metrics and the Δ Recall@K column.

These are measurements on a small hand-labelled set, not significance tests: a positive delta says B did better on these questions, not that it will on every chat.

## The RP fixture

`tests/fixtures/recall-lab-rp.json` is a ready version 1 dataset to try the format: **Le château des dettes — RP fixture**, 34 scenario events and **42 questions**, K = 10. It spans seven question types — 10 `fact`, 6 `relation`, 7 `temporal`, 6 `thread`, 5 `epistemic`, 4 `recent` and 4 `hard-negative` — with 51 expected, 15 forbidden and 7 stale labels. Every labelled ID exists in its scenario, every scenario event is referenced, some questions expect two events, and several `epistemic` questions carry forbidden labels.

The fixture's IDs belong to its test scenario, not to your collection. Its tests (`tests/recall-lab-fixture.test.js`) check the dataset rules and run it through an injected adapter: an oracle run scores recall 1, and a regressed profile B scores worse with contamination and false supersession. For a real benchmark, copy the fixture and replace the IDs with `event_id` values from your own collection.

No real Qdrant search or LLM/embedding call is made in the Phase 0 tests: the runner and adapter are tested with injected seams, the dialog with jsdom, and the fixture with an oracle adapter. The first real measurements on a live chat remain to be run with Recall Lab.

## Limits of v0

- **EventBase only.** It measures the EventBase retrieval block; LoreBase picks, Summarizer Injection, Core Facts, Story State and StoryArc are outside it. Agent Mode and Story Arc are forced off and cannot be enabled by overrides.
- **Shared budget not finalized.** The dry run does not apply the shared memory budget's finalization (`scope.sharedBudgetFinalizeApplied: false`); the bytes are the unfinalized EventBase block as formatted.
- **Reply search set, not per-collection.** A dry run reads the same collections a reply would, including other collections locked here and archives; it is not a test of one collection in isolation.
- **JSON editing only.** There is no question editor, no dataset library or persistence, and no K input in the dialog: K comes from the dataset (or 10).
- **No real-run coverage yet.** Phase 0 tests cover the core, runner, adapter, fixture and jsdom dialog; they do not verify a live Qdrant collection, a real embedding provider or a real LLM. The fixture's oracle/regressed numbers are synthetic, not product measurements.
- **Not an end-to-end prompt benchmark.** The bytes and metrics do not include the other blocks, the shared budget's finalization, or the host's own prompt; use Diagnostics → Context for the whole prompt.
- **Cost.** Query embeddings may be billed per question and per profile; there are no extraction calls and no writes.

[Back to the README](../../README.md)
