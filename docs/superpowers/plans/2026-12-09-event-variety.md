# Event Variety Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The plain search fills its seats so that repeats of one event type cede seats to other types when scores are close.

**Architecture:** A pure greedy picker replaces the final `slice(0, topK)` in `retrieveEvents`; a setting sets its strength.

**Tech Stack:** Plain JS (ES modules), Vitest.

**Spec:** docs/superpowers/specs/2026-12-09-event-variety-design.md

## Global Constraints

- Setting `eventbase_event_variety`, 0 to 0.5, default 0.15. At 0 the result equals `slice(0, topK)`.
- Adjusted score: `score − |score| × (1 − (1 − strength)^n)`, n = seated events of the same `event_type`. Ties keep incoming order.
- StoryArc untouched.

## Review Focus

- Events with no `_finalScore` or no `event_type`: treated as score 0 / their own type `''`, never throw.
- Fewer candidates than seats: every candidate is returned, none duplicated.
- Strength outside 0–0.5 or not a number in settings: clamped, missing → 0.15.
- Negative scores: a penalty never raises a score.

---

### Task 1: The picker

**Files:** Create `src/features/eventbase/event-variety-core.js`; Test `tests/event-variety-core.test.js`.

**Interfaces:** Produces `pickVariedEvents(events: object[], seatCount: number, strength: number) → object[]` and `eventVarietyStrength(settings) → number` (clamped 0–0.5, default 0.15).

- [ ] Step 1: tests — strength 0 equals slice; three fights 0.80 + fourth 0.78 + revelation 0.60 at 0.15 seats the revelation over the fourth fight (4 seats); a fight at 0.95 keeps its seat over a 0.50 other; fewer candidates than seats; negative scores never rise; missing score/type; `eventVarietyStrength` clamps and defaults.
- [ ] Step 2: run, see FAIL (module missing).
- [ ] Step 3: implement.
- [ ] Step 4: run, PASS. Commit.

### Task 2: Wiring, setting, doc

**Files:** Modify `src/features/eventbase/eventbase-retrieval.js` (final trim), `src/index.js` (default), `src/features/settings-panel/core-page-markup.js` (slider after Anchor boost), `src/features/settings-panel/settings-panel.js` (bindNumberSetting), `tests/core-page.test.js` (ids + Advanced list), `tests/eventbase-retrieval.test.js` (integration), `Doc/features/eventbase.md`.

- [ ] Step 1: integration test — four candidates of one type above one of another, top_k 4: default keeps the other type; `eventbase_event_variety: 0` keeps the four of one type. Update core-page expectations with `VectFox_eventbase_event_variety`.
- [ ] Step 2: run, see FAIL.
- [ ] Step 3: wire `pickVariedEvents(dedupedAgainstCore, finalTopK, eventVarietyStrength(settings))`; add default, slider, binding, doc paragraph.
- [ ] Step 4: run targeted tests then `npm test`, PASS. Commit.
