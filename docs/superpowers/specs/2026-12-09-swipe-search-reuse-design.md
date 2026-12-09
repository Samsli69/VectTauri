# Reusing the memory search on a swipe — design

Date: 2026-12-09. Source: RAPPORT-AUDIT.md, section 5, group A, "Réutilisation au swipe".

## Intent

Every generation but a quiet prompt reruns the whole EventBase search: embeddings, collection searches, and
StoryArc's router or Agent Mode's planner, which are model calls. On a swipe or a regenerate, SillyTavern hands over
the chat without the reply it redoes, so the search text and the chat length are those of the turn before: the search
spends time and tokens to find the same memories (or, with a model in the loop, slightly different ones for no
reason). A swipe should reuse the last search when nothing it depends on changed.

- Goal: a swipe, a regenerate, or any generation whose search inputs equal the last one's, skips the search.
- Non-goal: Summarizer, Core Facts, Story State, LoreBase and ghosting (their own reads, cheap, untouched).
- Anti-goal: ever injecting a block the search would no longer give: an edited, added or removed event, a changed
  setting, another chat, another collection.

## Approaches

1. **Reuse the result when its inputs are unchanged (picked).** Type-agnostic, so it cannot misread what a swipe is.
2. Reuse by generation type (swipe/regenerate). Simpler, but stale after an edit or a setting change.
3. Reuse only the model's decisions (router, planner). Always-fresh events, smaller gain, two code paths.

## Design

- Module `src/shared/eventbase-search-reuse.js` (shared: the pins in features/collections forget it too): one slot `{ key, turnSearch, at }`.
  `reusableSearch(key, now)` gives the stored `turnSearch` when the key is equal and it is under 5 minutes old (the
  StoryArc cache's TTL, bounding writes this page did not make), else null. `keepSearch(key, turnSearch, now)`,
  `forgetReusableSearch()`.
- The key (a string) is built in `runEventBaseRetrieval` from: chat UUID; a fingerprint of the chat the reply step
  received (every non-system message's speaker and text: Agent Mode's planner and StoryArc's router read more than
  the search text, and on a swipe this chat leaves out the reply redone); the effective search text; the keyword
  query; each searched collection's registry key with its role (own, other, archive); and the top-level settings that
  are not objects (objects such as the collections' records change during a chat without changing the search; the
  collections searched and the forgets below stand for what of them it reads).
- Changes are caught by forgetting, not by counters: `invalidateStoryEventsCache` (every insert, edit, link, removal,
  purge and import, under whichever collection name) and `setEventsPinned` (a pin or unpin that changed the set) call
  `forgetReusableSearch`. Each forget bumps an epoch; `keepSearch` gets the epoch read before the search and keeps
  nothing if it moved, so a search that ran across a write is never reused.
- Used only on a reply (`dryRun` false): a preview (/vf-search, the public API) neither reads nor fills it.
- Stored only when the search ran to its end with no failed search and no setup failure, and the run is current.
- On a hit: no archive search, no `retrieveEventsForTurn`; everything after (labels, formatting, injection, toasts)
  runs as on a fresh result. A verbose log line says the search was reused.
- Forgotten on `announceEventsRemoved`, `announceCollectionInUseChanged`, `announceEntityNamesMerged`,
  `announceEntityNameSplit` (the change counter already covers inserts, edits and links).
- Setting `eventbase_reuse_search_on_swipe`, default true, Advanced switch "Reuse memory on swipe" on the Core page's
  Retrieval card: "A swipe or regenerate reuses the last memory search when nothing it read changed." Off: every
  generation searches, as today.
- Doc: Doc/features/eventbase.md (or search.md), one paragraph.

## Known limits

- A change inside a SillyTavern connection profile (same profile, other model) is not seen; reused for 5 minutes at most.
- A reused reply records no Inspector trace: the Inspector shows the last search that ran.

## Left to the builder

Exact log wording; whether the settings JSON is stable between two turns (test it: if a setting changes each turn,
leave that key out of the fingerprint).
