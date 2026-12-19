# StoryArc: suggest entity merges in a popup during the chat

Date: 2026-12-19. Status: approved by the user in chat.

## Intent

StoryArc follows a person by name, so "Chisa" and "Chisa Yukizome" are two people to it until the user merges them on the
Entity tab. A search for one then misses the events that only use the other, and Entity-Lore can write two entries.
The user wants VectTauri to spot the obvious pairs itself and offer them in a popup during the chat, so they confirm
with one click instead of watching the Entity tab.

## Goals

- After an EventBase run that added events, offer the new likely pairs in a popup; one click merges a pair.
- A merge from the popup is exactly the Entity tab's merge (same save, same announcement, so Entity-Lore and the
  search follow).
- A pair the user says is not the same person is never offered again for that chat.

## Non-goals

- No LLM detection: nicknames ("Rudy" for "Rudeus") and titles are not found. Free and instant beat complete here.
- No automatic merge: nothing merges without the user's click.
- No change to how merges work, are stored or split.

## Anti-goals

- A popup that interrupts a generation, or comes back after every reply with the same pairs.
- Suggesting a family name shared by two people ("Yukizome" for both "Chisa Yukizome" and "Hiro Yukizome").

## Approaches considered

1. **Word rule, no AI (picked).** A name is offered when every word of it is a word of exactly one other, longer name.
   Free, instant, predictable; misses nicknames.
2. **Ask the EventBase model.** Catches nicknames, but costs calls and can be confidently wrong.

The user picked 1.

## Design

- **When.** On the EventBase run-ended announcement, for a run that added events to the chat's collection in use,
  with the setting on. Never while a generation runs: the popup waits for other popups to close
  (`waitForOtherPopupsToClose`) and is shown only when at least one new pair exists.
- **Detection (pure, tested).** From the chat's stored events and the collection's merges and hidden names: list the
  people rows (`listEntities`, kind people, hidden rows left out). Split each name into parts with the same separators
  the entity code already uses (`NAME_PART_SEPARATORS`). A pair (short, long) is offered when the short name has fewer
  parts and each of its parts is a part of the long name (case-insensitive), the short name fits exactly one long name,
  the two are not already one entity, and the pair was not dismissed. Names in scripts without spaces (Chinese,
  Japanese, Thai) have one part, so they are offered only on an exact part match; that is acceptable.
- **Kept name.** The name more events use (the row's event count); ties keep the longer name.
- **Popup.** Title line "These names may be the same person". One row per pair, at most 5, the most named first:
  "Chisa (12 events) → Chisa Yukizome (8 events)", each with **Merge** and **Not the same person**, and a **Later**
  button that closes it. With Entity-Lore on, a line says a merge rewrites that character's entry (2 calls to the
  LoreBase model). A pair left with Later is offered again after the next run.
- **Merge.** `mergeEntityNames` → `saveEntityMerges` → `announceEntityNamesMerged`, the same as `confirmMerge` on the
  StoryArc page, which repaints if open. A hidden kept name is shown again, as the page does.
- **Not the same person.** The pair (both names, lower case) is stored in the collection's metadata
  (`storyEntityDismissedMerges`), carried by a fork like the merges and hidden names.
- **Setting.** `story_arc_suggest_merges`, default on, a checkbox "Suggest merges during chat" on the Entity tab.

## Left to the builder

- Exact popup markup, built on the existing popup helpers.
- Whether export/import carries the dismissed pairs (builder's call: not in this change; a re-imported chat may offer
  a dismissed pair once more).
- Docs: Doc/features/story-arc.md (Entity section), the roadmap entry, README and docs-truth counters.
