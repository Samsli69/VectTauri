# Auto-sync New Chats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In a new chat with no collection, the user's first message creates the chat's collection and turns auto-sync on.

**Architecture:** A small module decides whether a chat is new and starts its collection (reusing `startNewChatCollection`,
`useChatCollection`, `setCollectionAutoSync`, `writeEventBaseProgress`). `synchronizeChat` calls it in its
no-collection branch, only for the user-send triggers, then carries on with the collection it made.

**Tech Stack:** Plain JS (ES modules), Vitest.

**Spec:** docs/superpowers/specs/2026-12-10-auto-sync-new-chats-design.md

## Global Constraints

- Setting `eventbase_auto_sync_new_chats`, default false; off → nothing changes.
- New chat = at most **4** story messages, and no EventBase collection of the chat in the registry on any backend.
- Only the triggers `MESSAGE_SENT` and `BEFORE_REPLY_TRIGGER` (the set `TRIGGERS_WITHOUT_POPUP`) start a collection.
- Auto-sync start marker **0** (the greeting is read with the first turn).
- Toast, once per collection made: `toastr.info('Auto-sync is on for this chat.', 'VectFox')`.

## Review Focus

- A chat with a collection on another backend only (not in `inUse`): must not get a second one.
- A chat of 5 messages, no collection: nothing made, the BAIL path unchanged.
- Two triggers for the same message (before-reply, then MESSAGE_SENT): only one collection (the second finds it in use).
- `startNewChatCollection` throws (chat with no UUID of its own): logged, no collection, sync bails as before, no throw out.
- An AI message or swipe (MESSAGE_RECEIVED / MESSAGE_SWIPED) in a new chat: nothing made.

---

### Task 1: Decide and start

**Files:** Create `src/features/eventbase/new-chat-auto-sync.js`; Test `tests/new-chat-auto-sync.test.js`.

**Interfaces:**
- Produces: `isNewChatForAutoSync({ settings, triggerEvent, ownCollectionCount, messageCount }) → boolean` (pure);
  `startNewChatAutoSync(settings) → string|null` (the registry key made, or null after a logged failure).
- `startNewChatAutoSync`: `startNewChatCollection(settings, { windowSize: getAutoSyncWindowSize(settings) })`, then
  `useChatCollection(registryKey)`, `setCollectionAutoSync(registryKey, true)`,
  `writeEventBaseProgress(registryKey, { autoSyncStartMarker: 0 })`, the toast, a lifecycle log.

- [ ] Tests: true only with the setting on, a send trigger, 0 own collections and ≤ 4 messages (each condition false
  alone → false; 4 → true, 5 → false; `MESSAGE_RECEIVED` → false). `startNewChatAutoSync` calls the four helpers in
  that order with marker 0 and shows the toast; when `startNewChatCollection` throws it returns null, logs a warning,
  shows no toast.
- [ ] Run, FAIL; implement; run, PASS; commit.

### Task 2: Wiring in synchronizeChat, setting, panel, doc

**Files:** Modify `src/features/eventbase/eventbase-chat-sync.js` (no-collection branch, ~line 86), `src/index.js`
(default `eventbase_auto_sync_new_chats: false`), `src/features/settings-panel/autosync-page-markup.js` (switch
`VectFox_eventbase_auto_sync_new_chats`, "Auto-sync new chats", "Turns auto-sync on in a new chat at your first
message."), `src/features/settings-panel/settings-panel.js` (bind like `eventbase_presence_hints`),
`Doc/features/vectorizing.md`; Tests `tests/eventbase-autosync-in-use.test.js`, `tests/autosync-page.test.js`.

**Interfaces:** Consumes Task 1. `ownCollectionCount` = `findEventBaseCollectionsForChat(uuid).length`.

- [ ] Tests: with no collection in use, a new chat and `MESSAGE_SENT`, ingestion runs with the made collection's id
  as `collectionIdOverride`; with the setting off, or `MESSAGE_RECEIVED`, or `startNewChatAutoSync` → null, it bails
  as before. The page markup holds the switch.
- [ ] Run, FAIL; implement (after the start, build the collection to use from the key and go on); run, PASS.
- [ ] `npm test` in full (lint, knip, checks, vitest); commit.
