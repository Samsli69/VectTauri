# Memory-aware EventBase extraction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the EventBase extractor the stored events nearest to each window so it skips what memory already holds and links a changed fact to the event it changes (`updates`), with no extra LLM call.

**Architecture:** A pure core module selects and formats neighbors and sorts the model's reply into events, `known` markers and `updates` links. An I/O module reads neighbors (recent by message position, similar by vector search) under a short time limit and never fails the window. The extractor takes the neighbors as an optional input; the ingestion workflow reads them before each window's call when the setting is on and the run is not a read-again, and reports skips and links in the run summary.

**Tech Stack:** Plain ES modules (browser extension for SillyTavern/TauriTavern), Vitest, ESLint, knip, jscpd (`npm test` runs them all).

**Spec:** `docs/superpowers/specs/2026-12-20-memory-aware-extraction-design.md`

## Global Constraints

- Setting `eventbase_memory_aware_extraction`, boolean, default `false`. Off: the prompt and requests are exactly today's.
- Neighbors come only from the collection the window's events are written to, and only from windows that start before the window (`source_window_start < windowStart`).
- Recent: events of the 2 latest stored windows before this one, by `timeline_sort_key`, latest last, at most 3. Similar: vector search of the window's excerpt (no reasoning blocks), top 3 after filtering, at `eventbase_score_threshold` when above 0. Merged recent first, at most 6. Ids `M1`…`M6`.
- Each neighbor is shown as `event_type`, `DateTime` when set, `characters`, `summary`, `result` when set; nothing else.
- Read-again runs without the block.
- A window with a non-empty block goes to the main EventBase connection, never to the simple profile.
- `EVENTBASE_SCHEMA_VERSION` becomes `1.7`; `updates` is an optional string `event_id`, absent when not set, not part of the embedded text.
- A neighbor read that fails or takes longer than 3000 ms gives no neighbors and a `log.warn`; it never fails the window.
- `{"known": "<id>"}` items never count against `eventbase_max_events_per_window`; a reply of only `known` items is a valid empty read.
- Existing naming: UI ids `VectFox_<key>`, settings under `extension_settings.vecttauri`; jscpd forbids new duplicated blocks (extract, never copy).

## Review Focus

1. The model marks `M2` known and also writes an event with `updates: "M2"` → the event is kept, its `updates` dropped (Task 1 test `known and updates on the same id`).
2. The neighbor read hangs during auto-sync before a reply → after 3000 ms the window is extracted with no block (Task 3 test `gives up after the time limit`).
3. A brand-new chat or an empty collection → no block, prompt identical to setting off (Task 2 test `no neighbors sends today's prompt`).
4. A backend that returns hits without `event_id` or summary (Standard without metadata) → those hits are not neighbors (Task 1 test `neighborOf skips items without id or summary`).
5. A window split into parts with `known` in one part and events in the other → events kept, cap counts events only, outcome counts both parts (Task 2 test `split window shares the block`).

---

### Task 1: Pure neighbor core

**Files:**
- Create: `src/features/eventbase/eventbase-memory-neighbors-core.js`
- Modify: `src/features/eventbase/prompts-i18n.js` (block copy per prompt mode)
- Test: `tests/eventbase-memory-neighbors-core.test.js`

**Interfaces:**
- Produces:
  - `neighborOf(item: {metadata?: object, text?: string}|object) → Neighbor|null` where `Neighbor = {event_id: string, event_type: string, DateTime: string, characters: string[], summary: string, result: string, source_window_start: number|null, timeline_sort_key: number|null}`. Accepts a listing item (`{hash, text, metadata}`) or a search hit metadata (fields plus `text`). Summary and missing content fields come from `parseEmbedText(text)` (stored metadata drops `summary`). Returns `null` without `event_id` or summary.
  - `selectNeighbors({recent: Neighbor[], similar: Neighbor[], windowStart: number}) → Array<Neighbor & {id: string}>`
  - `formatMemoryBlock(neighbors: Array<Neighbor & {id}>, promptMode: string) → string` (`''` when empty)
  - `readMemoryReply(rawArray: unknown[], neighbors: Array<Neighbor & {id}>) → {eventItems: Array<{raw: object, updates: string|null}>, known: Array<Neighbor & {id}>, dropped: string[]}` — `updates` is the neighbor's `event_id`; `dropped` holds a short reason per ignored `known`/`updates` value, for the log.
  - `MEMORY_NEIGHBOR_LIMITS = Object.freeze({ recentWindows: 2, recent: 3, similar: 3 })`
- `prompts-i18n.js` produces `getMemoryBlockText(mode: string) → {heading: string, rules: string}`.

- [ ] **Step 1: Write the failing tests**

```js
describe('neighborOf', () => {
    it('reads summary from the embed text', () => {
        const n = neighborOf({ text: '[item_acquired] Tav buys a breastplate.', metadata: { event_id: 'e1', event_type: 'item_acquired', characters: ['Tav'], source_window_start: 10, timeline_sort_key: 100000 } });
        expect(n).toMatchObject({ event_id: 'e1', summary: 'Tav buys a breastplate.', characters: ['Tav'], source_window_start: 10 });
    });
    it('skips items without id or summary', () => {
        expect(neighborOf({ text: '[combat] A fight.', metadata: {} })).toBeNull();
        expect(neighborOf({ metadata: { event_id: 'e2' } })).toBeNull();
    });
});

describe('selectNeighbors', () => {
    const ev = (id, start, key) => ({ event_id: id, summary: id, event_type: 'other', characters: [], DateTime: '', result: '', source_window_start: start, timeline_sort_key: key });
    it('keeps only earlier windows, the 2 latest for recent, recent first, ids in order', () => {
        const out = selectNeighbors({
            recent: [ev('a', 0, 1), ev('b', 6, 60000), ev('c', 12, 120000), ev('d', 12, 120001), ev('later', 24, 240000)],
            similar: [ev('c', 12, 120000), ev('far', 2, 20000), ev('future', 30, 300000), ev('x', 4, 40000), ev('y', 8, 80000)],
            windowStart: 18,
        });
        expect(out.map(n => n.event_id)).toEqual(['b', 'c', 'd', 'far', 'x', 'y']);
        expect(out.map(n => n.id)).toEqual(['M1', 'M2', 'M3', 'M4', 'M5', 'M6']);
    });
    it('caps recent at 3, latest kept', () => {
        const out = selectNeighbors({ recent: [ev('p', 12, 1), ev('q', 12, 2), ev('r', 12, 3), ev('s', 12, 4)], similar: [], windowStart: 18 });
        expect(out.map(n => n.event_id)).toEqual(['q', 'r', 's']);
    });
});

describe('formatMemoryBlock', () => {
    it('is empty without neighbors', () => expect(formatMemoryBlock([], 'intl')).toBe(''));
    it('shows only the allowed fields', () => {
        const text = formatMemoryBlock([{ id: 'M1', event_id: 'e1', event_type: 'item_acquired', DateTime: '1492-08-15T14:00:00', characters: ['Tav'], summary: 'Tav buys a breastplate.', result: '80 gp spent', source_window_start: 0, timeline_sort_key: 1 }], 'intl');
        expect(text).toContain('M1');
        expect(text).toContain('Tav buys a breastplate.');
        expect(text).toContain('80 gp spent');
        expect(text).not.toContain('e1');
    });
});

describe('readMemoryReply', () => {
    const neighbors = [{ id: 'M1', event_id: 'e1' }, { id: 'M2', event_id: 'e2' }];
    it('sorts events, known markers and links', () => {
        const r = readMemoryReply([{ known: 'M1' }, { summary: 'Tav sells it.', updates: 'm2 ' }, { summary: 'New.' }], neighbors);
        expect(r.known.map(n => n.event_id)).toEqual(['e1']);
        expect(r.eventItems.map(i => i.updates)).toEqual(['e2', null]);
    });
    it('drops an unknown or malformed updates and keeps the event', () => {
        const r = readMemoryReply([{ summary: 'A', updates: 'M9' }, { summary: 'B', updates: 3 }], neighbors);
        expect(r.eventItems.map(i => i.updates)).toEqual([null, null]);
        expect(r.dropped).toHaveLength(2);
    });
    it('known and updates on the same id: event kept, updates dropped', () => {
        const r = readMemoryReply([{ known: 'M2' }, { summary: 'C', updates: 'M2' }], neighbors);
        expect(r.eventItems[0].updates).toBeNull();
        expect(r.known).toHaveLength(1);
    });
    it('an unknown known id is ignored, not counted', () => {
        expect(readMemoryReply([{ known: 'M7' }], neighbors).known).toEqual([]);
    });
});
```

- [ ] **Step 2: Run** `npx vitest run tests/eventbase-memory-neighbors-core.test.js` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement the module and `getMemoryBlockText`.**
Ids are matched trimmed and case-insensitive (`m2 ` = `M2`). An item is a `known` marker when it is a plain object with a string `known` and no `summary`; everything else goes to `eventItems` untouched for `validateEvent`. Similar neighbors keep their rank order; recent is ordered by `timeline_sort_key`. The block layout:

```
MEMORY — events already stored, for comparison only. They are not part of the excerpt and never a source of events.
M1 | item_acquired | 1492-08-15T14:00:00 | Tav | Tav buys a breastplate. | result: 80 gp spent
...
<rules>
```

English `rules` (intl and others modes), translated faithfully for `jieba` (simplified Chinese), `jieba_tw` (traditional Chinese), `tiny_segmenter` (Japanese) and `korean`:

```
- If the excerpt shows something one of these events already records, with nothing new, do not write it; add {"known": "M<n>"} to the array instead.
- If the excerpt changes what one of them records (an object changes hands, someone dies or is freed, moves, a relationship or status flips, a plan succeeds or fails), write the new event as usual and add "updates": "M<n>" to it.
- Anything else: write events as you would without this list.
```

- [ ] **Step 4: Run the test** — Expected: PASS. Then `npx eslint src/features/eventbase/eventbase-memory-neighbors-core.js src/features/eventbase/prompts-i18n.js` — no errors.

- [ ] **Step 5: Commit** — `feat: pure core for memory-aware extraction neighbors`

---

### Task 2: Extractor and schema 1.7

**Files:**
- Modify: `src/features/eventbase/eventbase-schema.js` (`EVENTBASE_SCHEMA_VERSION = 1.7`)
- Modify: `src/features/eventbase/eventbase-extractor.js`
- Test: `tests/eventbase-extractor-memory.test.js` (copy the provider/ST mocks of `tests/eventbase-extractor-unusable-replies.test.js`), and update `tests/eventbase-schema.test.js` / any test asserting `1.6`

**Interfaces:**
- Consumes: Task 1 `formatMemoryBlock`, `readMemoryReply`.
- Produces: `extractEvents({...today's params, memory?: {neighbors: Array<Neighbor & {id}>, onOutcome?: (outcome: {known: Array<Neighbor & {id}>, linked: number, dropped: string[]}) => void}})` → `Promise<object[]>` (unchanged return). `onOutcome` is called once per part that was sent. `planExtractionCalls` takes the same optional `memory` so token planning counts the block.

- [ ] **Step 1: Write the failing tests**

```js
it('no neighbors sends today\'s prompt', async () => {
    await extract();                                     // no memory
    const plain = lastPrompt();
    await extract({ memory: { neighbors: [] } });
    expect(lastPrompt()).toBe(plain);
});
it('puts the block in the prompt, also with a custom prompt', async () => {
    await extract({ memory: { neighbors: [N1] } }, { eventbase_custom_prompt: 'Custom {{text}}' });
    expect(lastPrompt()).toContain('M1');
    expect(lastPrompt()).toContain('Custom');
});
it('a reply of only known items is a valid empty read', async () => {
    reply('[{"known":"M1"}]');
    const outcome = vi.fn();
    await expect(extract({ memory: { neighbors: [N1], onOutcome: outcome } })).resolves.toEqual([]);
    expect(outcome).toHaveBeenCalledWith(expect.objectContaining({ known: [expect.objectContaining({ event_id: 'e1' })], linked: 0 }));
});
it('stores updates as the neighbor event_id', async () => {
    reply(JSON.stringify([{ event_type: 'item_lost', importance: 5, summary: 'Tav sells the breastplate.', updates: 'M1' }]));
    const [event] = await extract({ memory: { neighbors: [N1] } });
    expect(event.updates).toBe('e1');
    expect(event.schema_version).toBe(1.7);
});
it('known items do not take a cap slot', async () => {
    reply(JSON.stringify([{ known: 'M1' }, { known: 'M2' }, ev('A'), ev('B'), ev('C')]));
    expect(await extract({ memory: { neighbors: [N1, N2] } }, { eventbase_max_events_per_window: 3 })).toHaveLength(3);
});
it('split window shares the block', async () => { /* force a 2-part plan (input token budget as extraction-budget tests do); part 1 replies [{"known":"M1"}], part 2 one event; expect both prompts to contain M1, one event returned, onOutcome called twice */ });
it('a window with neighbors skips the simple profile', async () => {
    await extract({ memory: { neighbors: [N1] } }, { eventbase_simple_profile_id: 'light', chat_provider: 'openrouter' });
    expect(lastConnection().chat_connection_profile_id).not.toBe('light');
});
```

`N1`/`N2` are `{id: 'M1', event_id: 'e1', event_type: 'item_acquired', summary: 'Tav buys a breastplate.', characters: ['Tav'], DateTime: '', result: ''}` and the same for `M2`/`e2`; `lastPrompt()`, `lastConnection()`, `reply()` read and set the mocked `postChatCompletion`.

- [ ] **Step 2: Run** `npx vitest run tests/eventbase-extractor-memory.test.js` — Expected: FAIL.

- [ ] **Step 3: Implement.**
  - `buildPart` takes `memoryBlock: string` and places it after the prompt's instructions and before the excerpt, outside the template, the way `STORY_LANGUAGE_NOTICE` is added (works with a custom prompt). Exact place is the implementer's, as long as the excerpt stays last.
  - `parseJsonArrayFromLlm` `identKeys` gain `'known'` when the block was sent.
  - `readMemoryReply` runs on the parsed array before validation; validated events get `updates` when set. "No valid event" (today's error) applies only when `eventItems` is non-empty and none validates.
  - `extractionRoute(settings, messages, excerpt, hasNeighbors)` returns `settings` when `hasNeighbors`.
  - Each part's verbose log names the neighbors (id, event type), each known id with the window range and the neighbor's summary, and each link.

- [ ] **Step 4: Run** `npx vitest run tests/eventbase-extractor-memory.test.js tests/eventbase-extractor-unusable-replies.test.js tests/eventbase-schema.test.js tests/extraction-budget.test.js` — Expected: PASS.

- [ ] **Step 5: Commit** — `feat: extractor reads stored neighbors and links updates (schema 1.7)`

---

### Task 3: Reading neighbors

**Files:**
- Create: `src/features/eventbase/eventbase-window-range-read.js` — `fetchWindowRangeItems` moved here from `summarizer-injection.js` (today `fetchRecentWindowItems`, unexported); `summarizer-injection.js` imports it.
- Create: `src/features/eventbase/eventbase-memory-neighbors.js`
- Test: `tests/eventbase-memory-neighbors.test.js`

**Interfaces:**
- Consumes: Task 1 `neighborOf`, `selectNeighbors`, `MEMORY_NEIGHBOR_LIMITS`; `searchEventCollection(collectionId, queryText, topK, settings, {threshold, signal})`; `searchPiecesWithinCap(text, settings)` (first piece is the query).
- Produces:
  - `fetchWindowRangeItems(collectionId, settings, range: {gte: number, lt?: number}, backendName: 'qdrant'|'standard', signal?) → Promise<{items: object[], hasMore: boolean}>` (unchanged behavior).
  - `readMemoryNeighbors({collectionId, settings, messages, windowStart, step, signal}) → Promise<Array<Neighbor & {id}>>`. Never rejects except when `signal` aborts. Recent: `fetchWindowRangeItems` with `range = {gte: max(0, windowStart - 4 × step), lt: windowStart + step}` on `source_window_end`, then Task 1 filtering. Similar: search text = window messages as `"<speaker>: <cleanText(mes)>"` joined by blank lines (no reasoning), topK 10 (room for the earlier-only filter), `threshold` only when `eventbase_score_threshold > 0`. Both reads run in parallel under `AbortSignal.any([signal, AbortSignal.timeout(3000)])`; a read that fails or times out counts as empty with one `log.warn`.
  - `MEMORY_NEIGHBOR_TIMEOUT_MS = 3000`

- [ ] **Step 1: Write the failing tests** (mock `fetch` for the range read and `searchEventCollection`)

```js
it('merges recent and similar from earlier windows', async () => { /* range read returns 2 earlier windows + 1 later; search returns 4 hits incl. one later; expect ids M1.. with earlier events only */ });
it('a failed search still gives the recent neighbors', async () => { /* search rejects; expect recent only, log.warn called once */ });
it('gives up after the time limit', async () => { vi.useFakeTimers(); /* both reads never settle; advance 3000 ms; expect [] */ });
it('rethrows when the caller aborts', async () => { /* abort the passed signal; expect rejection */ });
it('passes the threshold only when set above 0', async () => { /* eventbase_score_threshold 0 → no threshold option; 0.4 → threshold 0.4 */ });
```

- [ ] **Step 2: Run** `npx vitest run tests/eventbase-memory-neighbors.test.js` — Expected: FAIL.
- [ ] **Step 3: Move `fetchRecentWindowItems` (rename `fetchWindowRangeItems`, export) and implement `readMemoryNeighbors`.**
- [ ] **Step 4: Run** the new test and every summarizer test (`npx vitest run tests/eventbase-memory-neighbors.test.js tests/summarizer-*.test.js`), then `npm run check:duplicates` — Expected: PASS, no new clone.
- [ ] **Step 5: Commit** — `feat: read memory neighbors (recent and similar) for extraction`

---

### Task 4: Workflow wiring and run summary

**Files:**
- Modify: `src/features/eventbase/eventbase-workflow.js`
- Test: `tests/eventbase-memory-aware-run.test.js` (pattern: `tests/eventbase-window-resend.test.js` / `eventbase-read-again.test.js`, which drive `runEventBaseIngestion` with stubs)

**Interfaces:**
- Consumes: Task 2 `extractEvents({memory})`; Task 3 `readMemoryNeighbors`.
- Produces: `runEventBaseIngestion` result gains `memoryKnown: number` and `memoryLinked: number` (0 when off).

- [ ] **Step 1: Write the failing tests**

```js
it('off: no neighbor read, extractEvents gets no memory', ...);
it('on: reads neighbors with the run collection, window start and step, then passes them', ...);
it('read-again: no neighbor read even when on', ...);
it('counts known and linked from onOutcome into the result and the summary', async () => {
    // stub extractEvents calls memory.onOutcome({known: [N1, N2], linked: 1, dropped: []}) and returns 1 event
    expect(result).toMatchObject({ memoryKnown: 2, memoryLinked: 1 });
    expect(progressCompleteText()).toContain('2 skipped as already known, 1 linked as updates');
});
it('the summary has no memory note when both counts are 0', ...);
```

- [ ] **Step 2: Run** `npx vitest run tests/eventbase-memory-aware-run.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement.** In `_runOneExtractBatch`, when `settings.eventbase_memory_aware_extraction === true && !isReadingAgain`, read neighbors before the window's extraction call. Inside a run (`run` set), the read is `run.step({ kind: STEP_KINDS.databaseSearch, onFailure: ON_STEP_FAILURE.continueRun, label: \`reading stored events near ${messagesNamed(win.start, win.end)}\`, detail: vectorDatabaseOf(registryKey, settings) }, signal => readMemoryNeighbors({...}))`; a failed step means no neighbors. Sum `known.length` and `linked` per window into the batch tally and the run totals; the success text of `progressTracker.complete` appends `; K skipped as already known, L linked as updates` when either is above 0, and the `Ingestion complete` lifecycle log adds `known=K linked=L`.
- [ ] **Step 4: Run** the new test and the existing ingestion tests (`npx vitest run tests/eventbase-*.test.js`) — Expected: PASS.
- [ ] **Step 5: Commit** — `feat: memory-aware extraction in EventBase runs, with skip and link counts`

---

### Task 5: Setting, switch and documentation

**Files:**
- Modify: `src/index.js` (default `eventbase_memory_aware_extraction: false` beside the other EventBase extraction defaults)
- Modify: `src/features/settings-panel/chathistory-page-markup.js` (switch after `VectFox_eventbase_character_evolution`), `src/features/settings-panel/settings-panel.js` (add the key to the ChatHistory opt-in switch list)
- Modify: `Doc/features/eventbase.md`, `README.md` (ChatHistory page section), `Doc/HISTORIQUE-ET-ROADMAP.md` (§3.1-6 partially done; §3.1-5 now has stored links; dated history line 20/12/2026)
- Test: extend the ChatHistory page test that checks switches (find it with `grep -l "VectFox_eventbase_state_hints" tests/`)

- [ ] **Step 1: Write the failing test** — the switch `#VectFox_eventbase_memory_aware_extraction` exists, starts unchecked with default settings, and checking it sets `settings.eventbase_memory_aware_extraction === true`.
- [ ] **Step 2: Run it** — Expected: FAIL.
- [ ] **Step 3: Implement.** Switch: `switchRow({ id: 'VectFox_eventbase_memory_aware_extraction', title: 'Show stored events to the extractor', description: 'The EventBase model sees the nearest stored events, skips what they already hold and links changes. Adds a database read before each window and some input tokens; skips are listed in the console.', isSpan: true, isAdvanced: true })`. `Doc/features/eventbase.md` gets a section covering: what the model is shown, skip and link, cost, read-again without the block, the bulk-read limit (up to 2 × concurrency − 1 windows unseen: 5 at the default 3, 15 at 8), and the judging procedure (read a copy of a chat off then on into separate collections, compare event counts, read the console's skip lines).
- [ ] **Step 4: Run** `npm test` — Expected: all checks PASS (ESLint, knip, jscpd, import checks, Vitest).
- [ ] **Step 5: Commit** — `feat: setting and docs for memory-aware extraction`
