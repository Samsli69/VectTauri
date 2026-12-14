# Phase 2 Performance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop the Standard-backend BM25 corpus rebuild on every turn, and make the built-in TauriTavern store's per-chunk operations batched with a bounded in-memory cache.

**Architecture:** Two independent changes. (1) Corpus stats become stale-while-rebuild: inserts/deletes only count dirty writes; searches serve the last built stats and a background rebuild (existing sliced builder, single-flight) refreshes them after a threshold or age, while purge/import still clear fully. (2) The built-in Similharity shim batches its sequential per-chunk store round-trips (list load, insert, purge) in concurrency-limited slices and bounds its whole-collection record cache with an LRU.

**Tech Stack:** JavaScript ES modules, SillyTavern/TauriTavern WebView extension, vitest (npm test), Playwright chromium replay (`npm run test:rp:chromium`).

**Spec:** User evaluation of the 2026-12-14 audit, Phase 2 row ("BM25 incrémental, opérations par lots, cache mémoire limité") and the detailed recommendations for findings #4 and #5. Deviation recorded here: instead of a true incremental df update, this plan uses dirty-count + background rebuild (Task 1 rationale) — same user-visible effect, no df arithmetic to get wrong on overwrites.

## Global Constraints

- Ponytail: smallest diff that fully works; no new dependencies; no layers. Reuse `writeOrder.queueWrite`, the sliced `_buildStats`, and the generation guards already in place.
- TDD per task: write the failing test, run it red, implement minimal, run green. Full gates per task: targeted vitest file, then `npm test` + `npm run test:rp:chromium` at plan end.
- Batch slice size is a named constant `STORE_SLICE_SIZE = 32` (one place, `builtin-store.js`); real TauriTavern gain is measured by the Task 5 protocol, not assumed.
- Corpus rebuild triggers: `REBUILD_AFTER_WRITES = 256` dirty writes, or dirty > 0 and entry age > 10 minutes. Purge and import always clear fully (existing generation bump).
- New setting `builtin_collection_cache_max` (default 4, clamp 1..16) in `defaultSettings`; it bounds collections, not bytes — documented as a shortcut in code.
- Scope fence: Qdrant A3 paths untouched (corpus stats and `_collectionCache` are Standard/builtin concerns). Phase 3 items (model-picker timeouts, dead settings cleanup) and Phase 4 (RP injection framing) are out.
- Commits: one per task, only on the user's go-ahead (Phase 1 was committed as one commit; keep per-task here so a bad step can be reverted alone).

## Review Focus

- After a purge or import, a search must never serve pre-clear stats: the background rebuild that was in flight must be discarded by the generation guard, and the first search after the clear rebuilds synchronously.
- A background rebuild triggered by dirty writes must not stampede: N searches while it runs serve the stale entry and start no second build.
- One insert batch carrying the same hash twice must end with the last occurrence stored, even when writes run in parallel slices.
- Evicting a collection from `_collectionCache` while its write queue is busy must not corrupt the write: `writeOrder` state is separate from the cache map.
- A tokenizer-mode switch with dirty writes pending must not serve stats built under the other mode (cache key already carries both mode spellings; dirty count is per collection).
- 32 parallel Tauri store calls must not get the host to refuse or slow down superlinearly — the Task 5 manual protocol on a real TauriTavern checks this at 1k/10k/50k.

---

### Task 1: Corpus stats — stale-while-rebuild instead of clear-on-write

**Files:**
- Modify: `src/features/vector-backend/corpus-stats.js` (cache lifecycle, `getCorpusStats:131`, `clearCorpusStatsCache:317`)
- Modify: `src/features/vector-backend/vector-api.js:54-63` (helper), `:575` (insert), `:602` (delete); `:1098` (purge keeps clearing)
- Test: `tests/corpus-stats.test.js`, `tests/corpus-stats-yield.test.js` (must stay green)

**Interfaces:**
- Produces: `noteCorpusStatsWrites(collectionId: string, count: number): void` — synchronous, adds to a per-collection dirty counter. Exported from `corpus-stats.js`.
- Produces: `getCorpusStats(collectionId, settings)` keeps its signature and return type; new behavior: with a cached entry it returns it immediately (even while a rebuild is in flight in `_inflight`), and starts that rebuild in the background when dirty ≥ 256 or (dirty > 0 and age > 10 min). With no cached entry it builds and awaits exactly as today.
- Consumes: nothing from earlier tasks. `_invalidateCorpusStats` in vector-api.js is renamed/replaced by a fire-and-forget `_noteCorpusStatsWrites` using the same dynamic import; purge keeps calling clear.

Rationale for dirty-count over true incremental df: deletes arrive by hash only and inserts can overwrite a hash, so exact df deltas need the old texts — a lookup the write paths do not have. Stale-by-≤256-writes IDF is invisible in practice (absent terms already fall back to local IDF, `bm25-scorer.js:650-657`), and the background rebuild bounds staleness.

- [ ] **Step 1: Write the failing tests**

In `tests/corpus-stats.test.js`, with the existing plugin-list fake:
  - `noteCorpusStatsWrites` is exported and exported stats are served stale: build once, note 10 writes, `getCorpusStats` returns the same object (same `builtAt`) without a second list fetch (fetch count unchanged).
  - Past the threshold: note 256 writes, `getCorpusStats` returns the stale entry immediately, and after the background build settles the next `getCorpusStats` returns a new entry (fetch count +1, `builtAt` advanced).
  - No stampede: three `getCorpusStats` calls while the rebuild is in flight return the stale entry and trigger exactly one extra fetch.
  - Purge still wins: `clearCorpusStatsCache(id)` during a background rebuild → next `getCorpusStats` rebuilds synchronously and never returns the discarded entry.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/corpus-stats.test.js`
Expected: FAIL (`noteCorpusStatsWrites` is not a function / cache cleared instead of served stale).

- [ ] **Step 3: Implement**

In `corpus-stats.js`: add `_dirtyWrites` Map; `noteCorpusStatsWrites` increments it; `_buildStats` success resets the collection's counter to 0 **only if the generation still matches** (existing `_isSameGeneration` guard). In `getCorpusStats`: if `_cache` has the key, maybe-start-background-rebuild then return cached; the background path reuses the existing promise construction but the caller does not await it (attach `.catch` logging as today). Keep `_inflight` dedupe for the no-cache case.
In `vector-api.js`: replace the insert/delete `_invalidateCorpusStats(...)` calls with `_noteCorpusStatsWrites(collectionId, items.length)` / `(..., hashes?.length || 0)`; purge line unchanged. Update the stale-stats comment at `:573-574` and the `corpus-stats.js` header lifecycle text (`:21-28`) to describe dirty counting.
Shortcut comment: `// shortcut: df counts can lag up to REBUILD_AFTER_WRITES writes; <when to upgrade> true incremental deltas if a user-visible ranking complaint traces to staleness.`

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/corpus-stats.test.js tests/corpus-stats-yield.test.js tests/vector-query-routing.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/vector-backend/corpus-stats.js src/features/vector-backend/vector-api.js tests/corpus-stats.test.js
git commit -m "perf: serve stale corpus IDF while a background rebuild refreshes it"
```

### Task 2: Batch the collection record load (and hash-list reads)

**Files:**
- Modify: `src/features/vector-backend/builtin-store.js` — add exported `parallelInSlices`
- Modify: `src/features/vector-backend/builtin-similharity.js:124-149` (`loadCollectionRecordMap`), `:499-513` (`handleList` requested-hashes branch)
- Test: `tests/builtin-similharity.test.js`

**Interfaces:**
- Produces: `parallelInSlices<T, R>(values: T[], limit: number, fn: (value: T, index: number) => Promise<R>): Promise<R[]>` in `builtin-store.js`; results in input order; at most `limit` calls in flight. Constant `STORE_SLICE_SIZE = 32` exported alongside.
- Consumes: nothing from Task 1. Generation/mutation guards in `loadCollectionRecordMap` unchanged.

- [ ] **Step 1: Write the failing tests**

With the delayed fake TT store already used in this file (each getJson waits a macrotask and records max concurrency):
  - Loading a 200-chunk collection through `chunks/list` reaches max concurrency ≥ 8 (today: 1) and returns all 200 records sorted as before.
  - 200 chunks with a write landing mid-load: the loaded map is not cached (existing generation behavior), results still complete.
  - `chunks/list` with explicit `hashes` and a cold cache fetches in slices too (max concurrency ≥ 8), same records.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/builtin-similharity.test.js`
Expected: FAIL (max concurrency 1).

- [ ] **Step 3: Implement**

`loadCollectionRecordMap`: replace the sequential `for (const hash of sorted)` loop with `parallelInSlices(sorted, STORE_SLICE_SIZE, hash => storeGetJson(ns, hash))`, filling the map from results in sorted order. `handleList` hashes branch: same treatment for cache misses only (cached reads stay synchronous). No other call sites change.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/builtin-similharity.test.js tests/builtin-store-probe.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/vector-backend/builtin-store.js src/features/vector-backend/builtin-similharity.js tests/builtin-similharity.test.js
git commit -m "perf: load builtin chunk records in concurrency-limited slices"
```

### Task 3: Batch insert writes, cache-first reads, duplicate-hash guard

**Files:**
- Modify: `src/features/vector-backend/builtin-similharity.js:436-467` (the per-item get/set loop inside `queueWrite`)
- Test: `tests/builtin-similharity.test.js`

**Interfaces:**
- Consumes: `parallelInSlices` and `STORE_SLICE_SIZE` from Task 2; `writeOrder.queueWrite` serialization (unchanged — batching happens inside one queued write).
- Produces: no new exports. Behavior: within one insert, items are deduped by hash keeping the last occurrence; each remaining item reads its existing record from `_collectionCache` when present (else store), merges, sets, and upserts the cache — in slices.

- [ ] **Step 1: Write the failing tests**

  - Insert of 200 items reaches max store concurrency ≥ 8 and lands all 200 records with merged metadata (fill-only poinçon behavior unchanged).
  - One batch with the same hash twice (`text: 'first'`, then `text: 'second'`) stores `'second'` — parallel safety.
  - Warm-cache insert issues no `storeGetJson` for cached hashes (get count 0), cold-cache insert still merges pre-existing metadata.
  - A delete queued behind the insert still overtakes correctly (existing write-order tests stay green).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/builtin-similharity.test.js`
Expected: FAIL (concurrency 1; get-per-item).

- [ ] **Step 3: Implement**

Dedupe `itemsWithVectors` by `String(hash)` last-wins via a Map (preserve first-seen order of the survivors is unnecessary — writes are per-key). Replace the loop body with `parallelInSlices(deduped, STORE_SLICE_SIZE, async it => { ...existing merge/set/upsert... })`; `seenModels` collection becomes per-slice results mapped back (order does not matter, it feeds a set-like registry update — verify at `updateRegistryOnInsert`). Existing-record read: `_collectionCache.get(id)?.get(hash) ?? await storeGetJson(...)` after `syncCacheEpoch()`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/builtin-similharity.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/vector-backend/builtin-similharity.js tests/builtin-similharity.test.js
git commit -m "perf: batch builtin insert writes with cache-first reads"
```

### Task 4: Batch purge deletes; bound the collection cache (LRU + setting)

**Files:**
- Modify: `src/features/vector-backend/builtin-store.js:274-283` (`storeDropNamespace`)
- Modify: `src/features/vector-backend/builtin-similharity.js:101-149` (cache touch/evict)
- Modify: `src/index.js` (`defaultSettings`, beside the vector-backend fields ~`:137`)
- Modify: `src/features/settings-panel/core-page-markup.js` + `src/features/settings-panel/settings-panel.js` (one number field, house `bindNumberSetting` pattern)
- Test: `tests/builtin-store-probe.test.js`, `tests/builtin-similharity.test.js`, `tests/core-page.test.js` / `tests/settings-panel-shell.test.js` (existing panel tests stay green)

**Interfaces:**
- Produces: setting `builtin_collection_cache_max` (number, default 4). Internal `maxCachedCollections()` in `builtin-similharity.js` clamps the setting to 1..16 and falls back to 4.
- Produces: cache behavior — `loadCollectionRecordMap` touches the entry on hit (delete+set, Map order = LRU order) and, on insert of a newly loaded collection, evicts oldest entries while size > max. Generation maps (`_collectionMutationGen`) are never evicted (one number per collection id, needed for correctness).
- Consumes: `parallelInSlices` from Task 2.

- [ ] **Step 1: Write the failing tests**

  - `storeDropNamespace` over 200 keys reaches max delete concurrency ≥ 8 and empties the namespace.
  - With `builtin_collection_cache_max = 2` (set on the mocked extension_settings): loading collections A, B, C evicts A (a later list of A re-reads the store — get count increases), while B stays cached; touching B before loading C keeps B and evicts A instead.
  - Setting values 0, -3, 999, and a string clamp to 1..16 / default 4 without throwing.
  - Evicting a collection whose insert is still queued behind `queueWrite` does not lose or reorder writes (write-order state lives outside `_collectionCache`); the queued insert's records land and are readable after.
  - The Core page carries the new field and it writes back through the panel's number binding (existing panel test patterns).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/builtin-store-probe.test.js tests/builtin-similharity.test.js tests/core-page.test.js`
Expected: FAIL (sequential deletes; unbounded cache; setting absent).

- [ ] **Step 3: Implement**

`storeDropNamespace`: `parallelInSlices(keys, STORE_SLICE_SIZE, key => storeDeleteJson(namespace, unescapeStoreComponent(key)))` (note the existing no-pre-sanitize rule in its comment — keep it). Cache: touch-on-hit and evict-oldest in `loadCollectionRecordMap` only (the one place entries are created); `cacheUpsertRecord` does not create entries so it needs no eviction. Defaults + panel field + one `bindNumberSetting` call following the neighboring number settings in `settings-panel.js`.
Shortcut comment: `// shortcut: the bound counts collections, not bytes; <when to upgrade> byte accounting if heap reports trace it.`

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/builtin-store-probe.test.js tests/builtin-similharity.test.js tests/core-page.test.js tests/settings-panel-shell.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/vector-backend/builtin-store.js src/features/vector-backend/builtin-similharity.js src/index.js src/features/settings-panel/core-page-markup.js src/features/settings-panel/settings-panel.js tests/builtin-store-probe.test.js tests/builtin-similharity.test.js tests/core-page.test.js
git commit -m "perf: batch namespace purge, bound builtin collection cache with an LRU"
```

### Task 5: Measure in real TauriTavern; record the protocol

**Files:**
- Modify: `Doc/technical/benchmarking.md` (add a TauriTavern protocol section)
- Test: none new — Tasks 2–4 fake-delay tests already pin the concurrency behavior in CI.

**Interfaces:**
- Consumes: Tasks 1–4 landed. Produces: a repeatable manual protocol + results table the user fills on their machine (this environment has no TauriTavern host).

- [ ] **Step 1: Write the protocol into `Doc/technical/benchmarking.md`**

For 1k / 10k / 50k-chunk Standard collections, record before/after (git stash or previous build): first `chunks/list` (Database Browser open), import of the exported file, purge-all, and one reply's retrieval wall time with auto-sync on (BM25 corpus on). Note host store type (extension.store vs per-chat legacy) with each run.

- [ ] **Step 2: Run on the user's TauriTavern and fill the table**

Expected output: wall times per size/operation; if slice 32 shows host-side stalls, lower `STORE_SLICE_SIZE` (one constant) and re-measure — that is the only knob this plan intentionally leaves to measurement.

- [ ] **Step 3: Full verification**

Run: `npm test && npm run test:rp:chromium`
Expected: PASS (343+ files, browser replay PASS). Then commit the doc table:

```bash
git add Doc/technical/benchmarking.md
git commit -m "docs: record TauriTavern batching measurements and protocol"
```

---

## Out of scope (later phases, already agreed)

- Phase 3: model-picker fetch timeouts (finding #6), dead-settings cleanup with migrations (#8), duplicate-render merge (#9).
- Phase 4: RP framing line for injected memories (#10).
- True incremental BM25 df deltas — only if Task 5 measurements or a ranking complaint show the 256-write staleness window matters.
- Byte-accurate cache accounting; streaming JSON parse for imports beyond the Phase 1 worker.
