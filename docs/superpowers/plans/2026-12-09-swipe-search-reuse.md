# Swipe Search Reuse Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A generation whose search inputs equal the last reply's reuses that reply's EventBase search result.

**Architecture:** A one-slot store keyed by a string fingerprint of the search's inputs; `runEventBaseRetrieval` reads it before searching and fills it after a clean search; EventBase's announcements empty it.

**Tech Stack:** Plain JS (ES modules), Vitest.

**Spec:** docs/superpowers/specs/2026-12-09-swipe-search-reuse-design.md

## Global Constraints

- TTL 5 minutes. Setting `eventbase_reuse_search_on_swipe`, default true; false → no read, no fill.
- Previews (`dryRun`) never read or fill. A search with a failed search or a setup failure is never kept.
- Fingerprint: chat UUID, search text, keyword query, story length, each searched collection's registry key and `getStoryEventsGeneration`, the settings.

## Review Focus

- Settings that change between two turns without the user: the fingerprint must still match (only scalar top-level settings go in; objects such as `collections` are left out, the searched collection list and counters stand for them).
- A reused result mutated by the formatting step on its first use, then reused: the second block must equal the first.
- An insert during a search: the stored key holds the counters read before it, so the next turn misses.

---

### Task 1: The store

**Files:** Create `src/features/eventbase/eventbase-search-reuse.js`; Test `tests/eventbase-search-reuse.test.js`.

**Interfaces:** `searchReuseKey({ chatUUID, searchText, keywordQuery, chatLength, collectionKeys, generationOf, settings }) → string`; `reusableSearch(key, now = Date.now()) → object|null`; `keepSearch(key, turnSearch, now = Date.now())`; `forgetReusableSearch()`; constant `SEARCH_REUSE_TTL_MS = 300000`.

- [ ] Tests: equal key hit; other key miss; after 5 min miss; forget empties; key changes with each input, generation, a scalar setting; key ignores an object-valued setting; collection order does not matter.
- [ ] FAIL, implement, PASS, commit.

### Task 2: Wiring and forgetting

**Files:** Modify `src/features/eventbase/eventbase-workflow.js` (runEventBaseRetrieval), `src/features/eventbase/eventbase-announcements.js`, `src/index.js` (default), Core page markup + panel binding + `tests/core-page.test.js`, `Doc/features/eventbase.md`. Test: `tests/eventbase-search-reuse.test.js` (announcements), existing suite.

- [ ] Tests: each of announceEventsRemoved, announceCollectionInUseChanged, announceEntityNamesMerged, announceEntityNameSplit forgets the slot; core-page ids/Advanced list include `VectFox_eventbase_reuse_search_on_swipe`.
- [ ] FAIL, wire, PASS, full `npm test`, knip, commit.
