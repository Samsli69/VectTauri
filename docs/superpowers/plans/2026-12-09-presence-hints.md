# Presence Hints Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each injected event is marked with the characters present in the scene now that it does not name.

**Architecture:** Known names live in the subject index; a pure core computes per-event absentees; the formatter renders them like `changed_since`.

**Tech Stack:** Plain JS (ES modules), Vitest.

**Spec:** docs/superpowers/specs/2026-12-09-presence-hints-design.md

## Global Constraints

- Last 4 non-system messages; persona names excluded; merges applied; setting `eventbase_presence_hints` default true; off → identical block.

## Review Focus

- A name inside another word ("Marcus" vs "Marc"): not present (holdsName).
- Case and merged names: "the Queen" merged into "Aria" counts as Aria; an event naming "aria" is not marked for Aria.
- No known characters (index not loaded): nothing marked, no throw.
- Persona name also a stored character: never marked.

---

### Task 1: Known names and absentees

**Files:** Modify `src/features/eventbase/eventbase-subject-index.js`; Create `src/features/eventbase/eventbase-presence-core.js`; Tests `tests/eventbase-subject-index.test.js`, `tests/eventbase-presence-core.test.js`.

**Interfaces:** `knownCharacterNames(collectionId) → string[]`; `notPresentLabels({ blockEvents, knownNames, recentTexts, personaNames, merges }) → Array<string[]|null>`.

- [ ] Tests, FAIL, implement, PASS, commit.

### Task 2: Rendering

**Files:** Modify `src/shared/eventbase-injection-core.js`; Test `tests/eventbase-presence-hints.test.js`.

**Interfaces:** `formatEventsForInjectionDetailed(events, settings, { changedSince, notPresent })`, `formatStoryArcForInjection(events, shape, names, { changedSince, notPresent })`.

- [ ] Tests per format + header only when marked + identical without marks; FAIL, implement, PASS, commit.

### Task 3: Wiring, setting, doc

**Files:** `src/features/eventbase/eventbase-workflow.js`, `src/index.js`, chathistory page markup + panel + `tests/chathistory-page.test.js`, `Doc/features/eventbase.md`.

- [ ] Wire with the reply's chat, persona names, own collection merges; full suite, knip, lint, imports; commit.
