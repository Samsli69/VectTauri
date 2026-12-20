# Recall Lab: compare two extractions of the same chat

Date: 2026-12-20. Status: chosen by the user in chat (labels by `event_id` on one collection, "one of these is
enough" groups, matching by source messages + type + summary). This document awaits their approval.

## Intent

Memory-aware extraction (`eventbase_memory_aware_extraction`, off by default) can skip a window's event as "already
known". A wrong skip loses a memory for good. Before turning the setting on by default, the user wants a number:
read two copies of the same chat, one with the setting off and one with it on, run the same labelled questions on
both, and see whether the "on" copy still finds every fact.

Recall Lab cannot do this today:

- **Answers are labelled by `event_id`** (`evaluateQuestion` in `recall-lab-core.js`). Two extractions of one chat
  give different IDs, so labels written on one collection mean nothing on the other.
- **Both profiles read the same collection**: the open chat's collection in use, plus collections locked here and
  archives (`searchedCollectionsOf` in `eventbase-workflow.js`). Profile B only changes settings.

## The case it must get right

Chat of 60 messages. Messages 20-21: Tav buys a breastplate. Messages 40-41: someone recalls the purchase. Messages
50-51: Tav sells it.

- Copy 1, setting off: "buys" (20-21), "bought" (40-41, a duplicate), "sells" (50-51).
- Copy 2, setting on: "buys" (20-21); 40-41 skipped as known (correct); "sells" (50-51) with `updates`.

Question "Does Tav own a breastplate?". The user labels it on copy 1's collection: the purchase **or** its duplicate,
and the sale.

- Copy 2 finds "buys" 20-21 and "sells": 100 %. The correct skip is not punished.
- If copy 2 had wrongly skipped the sale: 50 %, and the report says the sale is **not stored** in copy 2's
  collection. That is the lost memory, shown as a number.

## Goals

- Profile B can read **another EventBase collection** than profile A, chosen in the dialog.
- A labelled event of collection A is recognised in **any** collection read from the same chat, by what it is, not
  by its ID.
- A question's expected answer can be a **group of events where one is enough** (a fact and its duplicates).
- Both profiles are scored by **the same matcher**, so neither is favoured.
- Every miss says **why**: not stored in that collection (extraction) or stored but not found (retrieval), with the
  closest event and the criterion that failed.
- The matcher's own errors are visible both ways: too lenient (on profile A, its score next to the exact-ID score)
  and too strict (on profile B, near misses flagged for a look).
- Datasets of version 1 keep running and scoring exactly as today when both profiles read the same collection.

## Non-goals

- No question editor, dataset library or label picker: the dataset stays JSON, IDs copied from the Database Browser.
- No LLM judge, no embedding-based matching.
- No change to extraction, retrieval, ranking or injection behaviour for replies.
- No measure of LoreBase, Summarizer, Core Facts, Story State or StoryArc (unchanged scope of Recall Lab).
- Not a tool to create the two chat copies or read them: the user does that with the existing tools.

## Anti-goals (a failure even if it works)

- **A correct skip counted as a loss.** The group rule exists for this.
- **A matcher loose enough to hide a loss**: "Tav sells the breastplate" must not count as "Tav buys the
  breastplate". Type and summary are both required for this.
- **Comparing collections read from different chats** without saying so: numbers would look meaningful and be noise.
- **Profile B silently reading other collections** (locked here, archives) and mixing them into its score.

## Constraints

- Every stored event carries `source_message_hashes` (`eventbase-message-hash.js`): one hash per source message, of
  the message's name and words only (markup and spacing set aside, repeats told apart by `distinguishRepeats`). Two
  copies of one chat give the same hashes, whatever window size or overlap each was read with. Positions
  (`source_window_start/end`) only line up when both copies were read with the same windows.
- Reply retrieval checks events against the open chat's messages by these hashes (`currentMemory` /
  `retainedMemory` in `memory-tiers.js`) and uses the chat's length for recency and context dedup. Collection B's
  events pass these checks only while the open chat holds the same messages as the chat B was read from.
- The run keeps today's guarantees: dry run, nothing written, nothing injected, no extraction call, Agent Mode and
  Story Arc forced off. Query embeddings may be billed, once per question per profile.
- `validateDataset` rejects unknown keys; new keys need dataset version 2.

## Approaches considered

1. **Same source messages + same type + close summary** (chosen). An event matches a labelled one when their source
   messages overlap, their `event_type` is the same and their summaries share most of their words. Precise even with
   3 events per window, no embedding cost, explainable per criterion. Risk: a model that rewords a lot misses a
   match; the threshold is settable and the A-side calibration shows the rate.
2. **Same source messages only.** Simplest, but Astarion's joke in the same window would count as the purchase: too
   lenient to catch a loss.
3. **Summary meaning by embeddings, positions ignored.** Finds a fact moved earlier by itself, but "buys" and "sells"
   are close in meaning, which hides the very loss to catch; costs embeddings.

## Design

### What the user does

1. Copies a chat, reads copy 1 with the setting off and copy 2 with it on (one collection each).
2. Opens copy 1. In the Database Browser, finds the events that answer each question and copies their `event_id`s
   into a version-2 dataset, grouping duplicates.
3. In Recall Lab, loads the dataset, picks copy 2's collection as **Profile B collection**, runs.

Sketch of the dialog addition (below the overrides box):

```
Profile B collection   [ Same as profile A               ▾ ]
                         Same as profile A
                         EventBase — copie 2 (412 events)
                         EventBase — copie 1 (538 events)  ← A
```

### Dataset version 2

Version 2 is version 1 plus:

- In `expectedEventIds`, an element is either an ID (a fact with one event) or a non-empty array of IDs (one fact,
  any of these is enough). Each element is one expected fact. `forbiddenEventIds` and `staleEventIds` stay flat lists
  of IDs; each ID is its own fact.
- An optional top-level `matching` object: `summaryThreshold` (number in (0, 1], default 0.5) and `sameType`
  (boolean, default true).

The same ID may not appear twice in a question across its lists (today's overlap rule, applied to the flattened
lists). Version 1 is read as today: each ID is a one-event fact.

### Labels are resolved on collection A at run start

Before any search, the runner lists collection A's events (a full listing such as `listChunks` /
`getSavedHashes(..., includeMetadata)`; `event_id` is not the vector hash, so a hash lookup is not enough) and turns
every labelled ID into a **fingerprint**: `event_id`, `event_type`, `summary`, `source_message_hashes`,
`source_window_start/end`. An ID not found stops the run before any search, naming every missing ID and the
question it is in. A listing that is partial or comes back without metadata (`getSavedHashes` caps at 10 000 events
and then falls back to hashes only) also stops the run, saying so: a fingerprint built from part of a collection
would turn found facts into "not stored". The same rule holds for collection B's listing.

### The matcher

An event E matches a fingerprint F when all of these hold:

- **Same source messages**: E and F share at least one source message hash. When either has no hashes (events from
  older versions), their source windows overlap instead.
- **Same type**: `event_type` equal, unless the dataset sets `sameType: false`.
- **Close summary**: word overlap ≥ `summaryThreshold`. Words: summary lowercased, split on anything that is not a
  letter or a digit (Unicode-aware, so French and accented names work), words under 3 characters dropped. Overlap:
  Dice coefficient of the two word sets, 2·|A∩B| / (|A|+|B|).

A question is scored on facts: a fact is found when at least one injected event matches at least one of its
fingerprints. Each injected event counts for at most one label of its question, expected, forbidden or stale alike:
in rank order, it is given to the label it matches with the best summary overlap among those not found yet, an
expected fact winning a tie. Recall@K, recall over all injected events, MRR and nDCG keep their present
definitions, with "expected ID" read as "expected fact" and "injected ID" as "injected event". Forbidden and stale
are counted per label, as today: the number of forbidden (stale) IDs of the question matched by an injected event,
so two near-duplicates matching one forbidden label count once, and the counts of A and B share their denominators.

**When the matcher is used**: whenever profile B reads another collection than A, for **both** profiles. When both
read the same collection (today's runs), scoring stays exact by ID, unchanged, and version-2 groups are scored by
ID (a group is found when any of its IDs is injected).

### Each profile reads exactly one collection

Profile A reads the open chat's collection in use; profile B the collection picked, or A's. Neither reads other
collections locked here nor archives in this mode, so each score is one collection's. The dry run gains a way to be
given its one collection (for example an `onlyCollection` parameter that `searchedCollectionsOf` honours), instead
of the runner forcing `eventbase_branch_isolation`, which also changes Core Facts and candidate filtering.

When B is "Same as profile A", reads stay as today (locked collections and archives included), so present runs and
reports do not change.

### Same-chat check

Before the run, when B is another collection, the runner lists B's events and checks their source hashes against
the open chat's messages (`distinguishRepeats` + `sourceMessageHashes`, as `retainedMemory` does).

- Under 90 % of B's events with all their source hashes in the open chat: the run stops, saying collection B does
  not seem read from this chat (with the share found).
- Between 90 % and 100 %: the run goes on, with a warning in the summary and the report.

### Why a fact was missed

For each fact missed by a profile, the row says one of:

- **Not stored in this collection**: no event of the profile's whole collection matches it (the collection's
  listing, already read for the check or the labels, is reused). For profile B, this is the case to look at: a
  possible wrong skip.
- **Stored, not found**: an event of the collection matches, but the search did not inject it (a retrieval miss,
  the same in both extractions' terms).

Each miss also names the closest event (stored, else injected) by best summary overlap among events sharing a
source message, and which criterion failed (messages, type, summary with its overlap value). This is how the user
tells a matcher miss from a lost memory.

### Checking the matcher itself

The matcher can be wrong in two ways, each shown where it can be seen:

- **Too lenient** (an unlabelled duplicate or neighbour counted as the fact). On profile A, the summary shows the
  matcher's recall next to the exact-ID recall of the same run, and how many facts were found only by an event other
  than a labelled ID. A fingerprint matches the event it was built from, so on A the matcher's recall is never below
  the exact one; a large gap means a loose threshold or unlabelled duplicates the user may want to add to the group.
- **Too strict** (copy 2's model reworded a summary, and the fact reads "not stored"). On profile B, a fact not
  stored in B's collection is flagged a **near miss** when an event of B's collection shares a source message and,
  with the same type, has a summary overlap within 0.15 under the threshold (or passes the summary test with another
  type). The row shows that event's summary beside the label's, for a look. The summary counts near misses, so the
  user knows how many "not stored" facts to check by eye before trusting B's number.

### Report

The exported report gains, per profile: collection ID and name, events in the collection, matching mode (`exact` or
`fingerprint`) and its settings, the calibration line (A), the same-chat check result, and per missed fact its
reason, closest event and failed criterion. The report's format version goes up by one; fields of today's report
keep their names and meaning.

### Documentation

- `Doc/features/recall-lab.md`: a section "Comparing two extractions of one chat" with the breastplate example,
  dataset version 2, the matcher's rule, the miss reasons, the calibration line; "Limits" updated.
- `Doc/features/eventbase.md`, memory-aware extraction: how to measure it with this mode before turning it on.
- `Doc/HISTORIQUE-ET-ROADMAP.md`: dated row; banc de rappel v2 updated.

## Left to the builder

- Module boundaries (a matcher core module is expected, pure and unit-tested), names, the dialog's exact layout
  following the existing GUI guards.
- How the collection list for the picker is read (the registry, same backend as profile A, EventBase collections
  only, with event counts if cheap).
- Whether the preview's selected events already carry `event_type`, `summary` and `source_message_hashes`; if any is
  stripped before the adapter, keep it through.
- The example dataset (**Load example**) and the RP fixture may gain a version-2 case.

## Calls made in this document (the user did not decide these)

- Matching by source message hashes rather than positions (works across window sizes).
- Dice word overlap, threshold 0.5, words of 3+ characters; `sameType` on by default.
- Matcher used for both profiles only when they read different collections; exact IDs kept otherwise.
- Each profile isolated to its one collection in that mode; unchanged reads otherwise.
- Same-chat check thresholds: stop under 90 %, warn under 100 %.
- An injected event counts for at most one label (expected, forbidden or stale), best overlap first, expected on a
  tie; forbidden and stale counted per label.
- The matcher checked both ways: the exact-ID line on A for leniency, near misses on B (0.15 under the threshold) for
  strictness.
- A partial or metadata-less collection listing stops the run.
