# Où en étions-nous ? Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A wand menu dialog showing what the memory remembers when a roleplay is resumed, and a "N memories used" line under the latest reply.

**Architecture:** A new feature folder `src/features/recap/`: a pure core that turns stored events into the dialog's data, a dialog, and a receipt. Everything read already exists; no model or embedding call, no write.

**Tech Stack:** ES modules, vitest (jsdom for UI), SillyTavern events through `src/sillytavern/`.

**Spec:** `docs/superpowers/specs/2026-12-22-where-were-we-design.md`

## Global Constraints

- No model or embedding call, no data write, nothing added to the chat or the prompt.
- 10 latest events, oldest first; 12 open threads at most.
- UI text in English, French in `src/shared/rp-locale.js`; dialog title `Where were we?`.
- Only events that pass `branchCheck(storyMessages())` are shown.
- Story State shows only when `story_state_enabled === true`, `eventbase_branch_isolation` is off and the note is not blank.
- A chat changed during a read shows nothing of the old chat.
- Other code imports the feature through `src/features/recap/index.js` (.dependency-cruiser.cjs); every user-given string is put in the DOM as text, never as HTML.
- Each task ends with `npm test` green.

## Review Focus

1. A thread resolved only on an abandoned branch must still show as open (Task 1).
2. Event text holding `<img onerror>` shows as text (Task 2).
3. The collection cannot be read (`listStoryEvents` answers `null`): the dialog says so, not "no memories" (Task 2).
4. A swipe that reuses the last search still gets its receipt (Task 2).
5. A note or event from before a rewind must not show (Task 1).
6. A reply with memory off or nothing injected shows no receipt, never the previous reply's count (Task 2).

---

### Task 1: Recap dialog

**Files:**
- Create: `src/features/recap/recap-core.js`
- Modify: `src/features/eventbase/index.js` (add `export { ThreadIndex } from './eventbase-threads-core.js'`)
- Test: `tests/recap-core.test.js` (mock `../src/features/eventbase/index.js` with the real `ThreadIndex` through `vi.importActual` of the threads core, so the rest of EventBase is not loaded)

**Interfaces:**
- Consumes: `ThreadIndex` (`add(event, window)`, `openLabels(current)`), `eventSummaryFromText(text)`.
- Produces: `buildRecap(records: object[], current: (record) => boolean, {limit = 10, threadLimit = 12} = {}) => {events: {when: string, summary: string}[], threads: string[]}`

- [ ] **Step 1: Write the failing tests**

```js
import { describe, expect, it } from 'vitest';
import { buildRecap } from '../src/features/recap/recap-core.js';

const event = (n, extra = {}) => ({ event_id: `e${n}`, source_window_end: n, summary: `s${n}`, ...extra });

describe('buildRecap', () => {
    it('keeps the 10 latest verified events, oldest first', () => {
        const records = Array.from({ length: 12 }, (_, i) => event(i)).reverse();
        const { events } = buildRecap(records, r => r.source_window_end !== 11);
        expect(events.map(e => e.summary)).toEqual(['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10']);
    });
    it('writes the message number, with the story date when there is one', () => {
        const { events } = buildRecap([event(3), event(4, { DateTime: '1492-08-15T14:00:00' })], () => true);
        expect(events.map(e => e.when)).toEqual(['msg 3', 'msg 4 · 1492-08-15T14:00:00']);
    });
    it('reads the summary from the text when the event has no summary', () => {
        const { events } = buildRecap([event(1, { summary: undefined, text: '[travel] Tav leaves\nmore' })], () => true);
        expect(events[0].summary).toBe('Tav leaves');
    });
    it('lists open threads, keeping one resolved only on another branch', () => {
        const records = [event(1, { open_threads: ['Find the map', 'Pay Voss'] }),
            event(2, { resolved_threads: ['Pay Voss'] }), event(9, { resolved_threads: ['Find the map'] })];
        expect(buildRecap(records, r => r.source_window_end !== 9).threads).toEqual(['Find the map']);
    });
    it('keeps the 12 most recent threads across events', () => {
        const records = Array.from({ length: 15 }, (_, i) => event(i, { open_threads: [`t${i}`] }));
        const { threads } = buildRecap(records, () => true);
        expect(threads).toEqual(Array.from({ length: 12 }, (_, i) => `t${14 - i}`));
    });
    it('caps the threads of one event at 12', () => {
        const open = Array.from({ length: 20 }, (_, i) => `t${i}`);
        expect(buildRecap([event(1, { open_threads: open })], () => true).threads).toHaveLength(12);
    });
});
```

- [ ] **Step 2:** Run `npx vitest run tests/recap-core.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `buildRecap`. Filter with `current` first, sort by `source_window_end`; the thread index is built from the filtered records, added newest first as `add(record, record)` (`openLabels` follows insertion order; closures compare positions), and the first `threadLimit` labels are kept.
- [ ] **Step 4:** Run the same command. Expected: 6 passed.
No commit here: `knip` rejects a module only a test imports, so the core is committed with its dialog below.

#### Dialog and wand menu row

**Files:**
- Create: `src/features/recap/recap-dialog.js`, `src/features/recap/index.js`
- Modify: `src/features/eventbase/index.js` (add `currentMemory`), `src/features/vecttauri/story-state.js` and `index.js` (add `currentStoryStateText`), `tests/story-state.test.js`, `src/features/settings-panel/wand-menu-markup.js`, `src/features/settings-panel/wand-menu.js`, `src/shared/rp-locale.js`
- Test: `tests/recap-dialog.test.js`, `tests/wand-menu.test.js`

**Interfaces:**
- Consumes: `buildRecap`; `collectionInUse`, `listStoryEvents`, `branchCheck`, `currentMemory` from `../eventbase/index.js`; `storyMessages` from `../../shared/chat-messages.js`; `getChatUUID` from `../../shared/collection-ids.js`; `currentStoryStateText(uuid, messages)` from `../vecttauri/index.js`; the popup helper `reply-lore.js` uses (`noticePopup`).
- Produces: `openRecap(): Promise<void>` exported by `src/features/recap/index.js`. Settings are read as `retrieval-inspector` and the panel do, from `extension_settings.vecttauri`.

- [ ] **Step 1: Write the failing tests** (mock the consumed modules, as `tests/reply-lore.test.js` does)
  - `shows Latest events, Open threads and Current situation`: the popup body holds those three headings, the event summary, the thread and the note.
  - `leaves out Current situation` when `story_state_enabled` is false, when `eventbase_branch_isolation` is true, and when the note is `'  '`.
  - `filters as recall does under strict isolation`: with `eventbase_branch_isolation`, events rejected by `currentMemory(messages, [registryKey, collectionId])` are not shown.
  - In `story-state.test.js`: `currentStoryStateText` answers `''` for a note whose anchor no longer matches the messages, and writes nothing.
  - `says there is no collection`: `collection: null` → popup text `Select an EventBase collection for this chat.`, and `listStoryEvents` not called.
  - `says the memory could not be read`: `listStoryEvents` → `null` → `The memory could not be read.`
  - `says nothing is remembered yet`: `[]` → `No memories yet in this chat.`
  - `shows nothing after a chat change`: `getChatUUID` answers `a` then `b` → `noticePopup` not called.
  - `shows stored text as text`: a summary `<img src=x onerror=alert(1)>` → `body.querySelector('img') === null` and the string is in `body.textContent`.
  - In `wand-menu.test.js`: the option `data-vectfox-wand="recap"` is the third row, folded, and a click calls `openRecap` once.
- [ ] **Step 2:** Run `npx vitest run tests/recap-dialog.test.js tests/wand-menu.test.js`. Expected: FAIL.
- [ ] **Step 3:** Implement. The dialog's filter is `currentMemory(...)` under strict isolation, else `branchCheck(messages)`. `currentStoryStateText(uuid: string, messages: object[]): string` applies the `stale` condition of `checkHistory` without restoring or saving anything. The row reads `Where were we?` with icon `fa-clock-rotate-left`, after `Last reply's lore`. Build the body with `createElement` and `textContent`. Add French: `'Where were we?': 'Où en étions-nous ?'`, `'Latest events': 'Derniers événements'`, `'Open threads': 'Fils en suspens'`, `'Current situation': 'Situation actuelle'`, and the three messages above; translate them the way `rp-locale.js` translates other dynamic dialogs.
- [ ] **Step 4:** Run the same command, then `npm test`. Expected: all pass.
- [ ] **Step 5:** `git add src tests && git commit -m "feat: Where were we, from the wand menu" -m "Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>"`

### Task 2: Memory receipt under the latest reply

**Files:**
- Create: `src/features/recap/memory-receipt.js`
- Modify: `src/features/recap/index.js`, `src/shared/retrieval-trace.js` (`_applyFinalization`), `src/index.js` (start step beside `initialize-reply-lore`), `vecttauri.css`, `src/shared/rp-locale.js`, `README.md` (new row in "Menu baguette et Reply Lore"), `Doc/HISTORIQUE-ET-ROADMAP.md` (dated row)
- Test: `tests/memory-receipt.test.js`, `tests/retrieval-trace.test.js`

**Interfaces:**
- Consumes: `getLastRetrievalTrace(chatId)`, `openRetrievalInspector()`, `eventSource`, `event_types`, `isReplyGeneration`, `generationPastCommands` (used as in `reply-lore.js`).
- Produces: `trace.finalizedAt: number` (ms, set on every successful finalization); `initializeMemoryReceipt(): void`.

- [ ] **Step 1: Write the failing tests**
  - In `retrieval-trace.test.js`: after `finalizeRetrievalTrace`, `trace.finalizedAt` is `Date.now()` under fake timers.
  - `shows the count under the latest reply`: generation starts, trace finalized with `injectedCount: 3`, `CHARACTER_MESSAGE_RENDERED` → the last `#chat .mes[is_user="false"]` holds `.vfx-memory-receipt` with text `3 memories used`.
  - `says 1 memory used` for a count of 1.
  - `shows the receipt on a swipe that reuses the search`: same token finalized a second time after a new generation start.
  - `shows none` for a count of 0, for a `finalizedAt` older than the generation start, and after a quiet generation.
  - `keeps one receipt`: a second reply removes the first; `CHAT_CHANGED` removes it, and so does `MESSAGE_SWIPED`.
  - `shows none with the inspector off`: `eventbase_inspector_enabled: false` records no trace, so no receipt.
  - `opens Last retrieval on click`: `openRetrievalInspector` called once.
- [ ] **Step 2:** Run `npx vitest run tests/memory-receipt.test.js tests/retrieval-trace.test.js`. Expected: FAIL.
- [ ] **Step 3:** Implement. The receipt is a `<button type="button">` appended to the message's `.mes_block`; it lives only in the DOM. The trace's chat key is `getChatUUID() || getCurrentChatId() || ''`, as in `retrieval-inspector.js`.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5:** `git add src tests vecttauri.css README.md Doc/HISTORIQUE-ET-ROADMAP.md && git commit -m "feat: memory receipt under the latest reply" -m "Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>"`
