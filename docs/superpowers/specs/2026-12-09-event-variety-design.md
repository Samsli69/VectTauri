# Event variety in the memory block — design

Date: 2026-12-09. Source: RAPPORT-AUDIT.md, section 5, group A, "Remplissage des places par diversité".

## Intent

The plain search keeps the top K events by score (8 by default). Routine events of one type (fights, travel,
daily scenes) that are not near-duplicates (other cast, or ten messages apart or more) can take every seat, and a
rare event ranked just below, a revelation or an oath, is left out. The block should keep a rare event's seat
without ever dropping an event that is clearly more relevant.

- Goal: repeated types cede seats to other types when their scores are close.
- Non-goal: StoryArc's selection (its own recipes), Agent Mode's planner seats (they come after, from other queries).
- Anti-goal: dropping a clearly better event for variety's sake; changing anything with the setting at 0.

## Approaches

1. Cap per type (at most N of a type, overflow only fills empty seats). Simple, but a hard cut: a strong 4th fight
   loses to a weak event, and the right N differs between a combat chat and an intrigue chat.
2. **Soft penalty per repeat (picked).** Seats are filled one by one; each event of the same type already seated
   lowers a candidate's score by a percentage. A clearly better event still wins its seat.
3. Vector diversity (MMR). Needs each candidate's vector, which archive results and the Qdrant formula path do not
   return: extra reads for a gain types already give.

The user asked for the best one and its parameters; 2 is my call, and so are the values below.

## Design

- Pure function `pickVariedEvents(events, seatCount, strength)` in `src/features/eventbase/event-variety-core.js`.
  `events` arrive best first. Greedy: for each seat, take the candidate with the highest adjusted score,
  `score − |score| × (1 − (1 − strength)^n)`, n = events of its `event_type` already seated (the |score| form keeps a
  negative score from rising). Ties keep the incoming order. Returns the seated events in their incoming order.
- Score read: `_finalScore` (both JS and formula paths set it in retrieveEvents).
- Applied in `retrieveEvents` at the final trim, in place of `slice(0, finalTopK)`, after every existing filter.
  Agent Mode's pre-search goes through it; StoryArc does not.
- Setting `eventbase_event_variety`, number 0 to 0.5, default **0.15**. 0, or a missing value treated as the
  default, keeps today's `slice` exactly when 0.
- Why 0.15: a second event of a type keeps 85 % of its score, a third 72 %, a fourth 61 %. Two of a type pass
  freely; a third needs a clear lead; a fourth rarely beats a decent other event. Example: three fights seated at
  0.80, a fourth at 0.78 → 0.48, behind a revelation at 0.60; a fight at 0.95 → 0.58, still ahead of a 0.50 event.
- UI: Core page, Retrieval card, Advanced view, slider "Event variety" after "Anchor boost", 0 to 0.5 step 0.05,
  hint "Lowers each repeat of an event type already kept, so other types get seats. 0: off."
- Doc: Doc/features/eventbase.md, one paragraph near the re-rank section.

## Left to the builder

Log line wording; test names.
