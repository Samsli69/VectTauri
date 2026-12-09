# Presence hints in the memory block — design

Date: 2026-12-09. Source: RAPPORT-AUDIT.md, section 5, group A, "Indices de présence" (first step of axis 5, no new field).

## Intent

The user plays with a narrator card: one card voices every character. When the block brings back a talk between
Marc and Elena, nothing keeps the narrator from letting Aria, present in the scene now, act on it. The block should say,
next to such an event, which characters present now are not named in it, so may not know of it.

- Goal: a soft hint per event: the characters present now that the event does not name.
- Non-goals: a new extraction field (`witnesses`/`known_by`, later); filtering events out.
- Anti-goals: marking the narrator or the user's persona; any change with the setting off.

## Approaches

1. The replying character only. Useless with a narrator card: the speaker is the narrator, named in no event.
2. **Characters present in the scene now (picked by the user, who plays with a narrator card).**
3. Filtering events the present characters did not witness. Rejected: `characters` lists those involved, not every
   witness, and the narrator and the user need those memories.

## Design

- Known characters: every name in `characters` of the chat's own collection's stored events, kept per event in the
  subject index (eventbase-subject-index.js), fed and updated as the subject keys are (listing, inserts, removals,
  edits). StoryArc entity merges of the own collection apply: another name counts as its kept name.
- Present now: known characters named, as a word (`holdsName`, story-arc-entity-core.js), in the last **4** non-system
  messages of the chat the reply step received, by their name or a merged name. The user's persona names
  (`accountPersonaNames`) never count.
- Per block event: present characters whose name (merges applied, case ignored) is not in its `characters`. None →
  no mark. Names in the order they are known, sorted alphabetically for a stable block.
- Rendering, beside the `changed_since` mark:
  - dense text: `not_present: Aria, Marc (may not know this)` after `message_order`/`changed_since`;
  - JSON: a `not_present` field with the same text;
  - summary-only and StoryArc: ` (Aria, Marc not named in it, may not know)` at the end of the line;
  - header note `PRESENCE_NOTE`, only when an event is marked.
- Setting `eventbase_presence_hints`, default true, Advanced switch "Presence hints" next to "Mark outdated events":
  "Notes which characters in the scene now an event does not name." Off: the block is byte-identical to before.
- Doc: Doc/features/eventbase.md.

## Known limits

- A name mentioned is not always someone present ("I miss Aria").
- A silent witness may be missing from `characters`. Hence "may not know", never a filter.
- Characters known only from other chats' collections or archives are not detected as present.

## Left to the builder

Exact note wording; test names.
