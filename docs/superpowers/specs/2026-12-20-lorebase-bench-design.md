# LoreBase bench: measure which entries a reply needed

Date: 2026-12-20. Status: the user asked for the bench and left the approach to Claude ("choose the best way"). This
document awaits their approval.

## Intent

LoreBase picks the lorebook entries each reply gets. Its only quality numbers come from one author bench (14 scenes,
one 320-entry book, not in this repository): precision about 0.7, recall about 0.52-0.55 on both Accuracy choices.
Recall is the weak side: about half the entries a scene needed never go in.

Three ideas could raise recall (keyword hits added to Jev's pool, a lower cut for entries sent on the previous turn,
the description in Jev's questions). Without a bench on the user's own chats, each one can only be judged by eye. The
bench gives a number per setting, on scenes of the open chat, so a change is kept only when it measurably helps.

## Goals

- Label, for scenes of the open chat, the entries the next reply needed, quickly enough that 20-30 scenes is an
  evening's work, with the user deciding every label.
- Replay those scenes through LoreBase's real pick, dry, on the current settings (profile A) and optionally on
  overrides (profile B), and score precision, recall and F2 on the entries sent.
- Keep the labels in a JSON file the user owns, and the results in an exportable report with a settings snapshot, as
  Recall Lab does.

## Non-goals

- Implementing the three recall ideas. Each becomes a later change, behind a setting that profile B can turn on.
- Measuring the reply's quality, or what SillyTavern's World Info budget later cuts.
- Saving datasets inside the extension.
- Significance testing. Like Recall Lab, deltas describe these scenes only.

## Anti-goals

- A judge's opinion silently becoming the truth. The judge only proposes; nothing is labelled until the user checks it.
- A bench run touching the chat: no reply, nothing held for the World Info scan, no tester report, no kept pick
  (`lorebase-pick-reuse.js`), no write to keys, vectors or settings.
- Spending without warning: the dialog says before each action how many model calls it makes.

## Approaches

1. **Labels by hand only.** The user reads every selected entry for every scene. Most reliable, but with 300 entries
   a scene takes too long, so the set stays tiny. Rejected as the default; hand editing of the JSON stays possible.
2. **A judge model alone.** Fast, but LoreBase would be measured against another model with its own blind spots.
   Rejected: it breaks the anti-goal above.
3. **The judge proposes from a narrowed candidate list, the user confirms. Chosen.** Candidates per scene are the
   entries any cheap source would offer: those whose keys appear in the scene, plus what each Accuracy choice that can
   run picks. That list is short (tens, not hundreds), so the judge reads each candidate's whole text and the user can
   review it. Known limit: an entry no source offers is never proposed; the user can still add it by hand in the
   checklist's "add an entry" search.

Where it lives: a separate **LoreBase bench** card on the WorldInfo page's LoreBase tester tab, next to Try a pick,
not inside Recall Lab. Recall Lab's dataset, metrics (Recall@K, MRR, nDCG, contamination, stale events) and table are
EventBase-shaped; bending them to unordered entry sets would cost more than it saves. The bench reuses Recall Lab's
generic pieces instead: override validation and deep merge, canonical JSON, settings snapshot with redaction and
hashes, report file names.

## How it works, as the user meets it

The card has two steps.

**1. Label scenes.**

- A number field, **Scenes** (default 20, 1 to 50), and **Propose labels**. Scenes are the open chat's user messages
  with text, spread evenly from the first that has at least 2 messages before it to the last.
- Before running, a confirm line: how many scenes, and the calls it makes (per scene: one Jev call if Fast and Cheap
  can run, one LoreBase-model pick if High Accuracy can run, one judge call), with "may be billed".
- Per scene, candidates are, in this order and without duplicates:
  - **Keys:** ready selected entries with a key (LoreBase's keys or the author's) found in the scene text,
    case-insensitive, whole word.
  - **Fast and Cheap's pick**, when Jev is set up; **High Accuracy's pick**, when the LoreBase model is set up. Each
    runs dry on the scene (below). A choice that cannot run is skipped and the card says so.
  - Capped at 30 candidates (keys first, then picks in their order). The cap is said when reached.
- The judge is LoreBase's own model (the High Accuracy connection). It reads the scene and each candidate's title and
  whole text, and answers for each: needed or not, and one short reason. The card says this judge shares a model
  with High Accuracy, which is why its answers are only proposals.
- The result is a checklist per scene: the scene's last user message (folded open to all 6), then each candidate
  with its sources as pills (Keys, Jev, Luna), the judge's verdict pre-checked, and its reason. An **Add an entry**
  search over the selected entries adds one the sources missed. A scene can be marked **Skip**.
- **Export dataset** downloads the JSON below. **Load dataset** reopens one into the checklist to keep editing.

**2. Run.**

- **Load dataset** (or the one just labelled), an optional **Profile B overrides** box (same rules as Recall Lab:
  deep merge, `__proto__` and similar refused), and **Run**.
- Each scene runs dry on profile A, then B. Progress and a Stop button; closing or Stop cancels running calls.
- The summary shows, per profile: macro precision, recall and F2; micro recall (all needed entries found / all
  needed); average entries and tokens sent; average seconds; failed scenes. With B: the deltas B - A and better / worse
  / same counts, decided by recall, then precision, then fewer tokens.
- A per-scene table: scene, needed count, A sent / found / missed / extra, A recall and precision, the same for B,
  and Δ recall. Missed and extra entries are listed by title on demand.
- **Export report** downloads it, with the dataset hash, environment and both settings snapshots, as Recall Lab does.

## The dry pick

A new export from the reply path, `pickForScene({ settings, messages, signal })`, runs LoreBase's pick for a given
scene exactly as a reply does (books taking part, readiness, scene budget left aside, Accuracy choice, search above
100 entries, Jev or the LoreBase model, Lore budget), and returns its lore: picks, sent picks, Jev ratings, tokens,
seconds, failure. It is the same code as `tryLoreBasePick`, with the scene given instead of read from the chat, and
without the tester report, the toasts, the hold for the World Info scan or the pick reuse. The scene is built with
`sceneMessages` (`lorebase-scene-core.js`) on the open chat cut just after the chosen user message, so it holds the
last 6 messages up to that message, cleaned as a reply's are.

`_sceneBudget` is not set, so the Lore budget applies uncapped; the report says so.

## Dataset JSON

```json
{
  "kind": "lorebase-bench",
  "version": 1,
  "name": "Harbor chat, 20 scenes",
  "chatId": "Wren - 2026-12-01@10h00m00s",
  "scenes": [
    {
      "id": "s12",
      "messageIndex": 12,
      "lastUserMessage": "Who keeps the lamp tonight?",
      "needed": [
        { "book": "Harbor Atlas", "uid": 0, "title": "Lighthouse of Vell" },
        [{ "book": "Harbor Atlas", "uid": 4, "title": "Keeper Orrin" }, { "book": "Keeper Notes", "uid": 7, "title": "Orrin" }]
      ],
      "note": "optional"
    }
  ]
}
```

- `messageIndex` is the user message's index in the chat array. `lastUserMessage` (first 200 characters) is checked at
  run time: a mismatch (the chat was edited) fails that scene with a clear message instead of scoring the wrong one.
- `needed` holds 0 to 30 entries; an inner array is a group, found when any one of its entries is sent, as Recall Lab
  v2 groups. A scene with no needed entry scores precision only (recall is null and left out of the averages).
- Entries are matched by `book` + `uid`; `title` is for reading. A label whose entry is no longer selected or ready
  stays in the denominator and the report warns.
- `chatId` is checked against the open chat; a mismatch stops the run before any call.
- Unknown keys are rejected; limits: name 200 characters, 1 to 100 scenes, note 2 000 characters.

## Metrics

Per scene, with S = entries sent (after the Lore budget) and N = needed facts (groups count once):

- **recall** = needed facts with at least one entry in S / |N|; null when N is empty.
- **precision** = entries of S that belong to a needed fact / |S|; null when S is empty.
- **F2** = 5PR / (4P + R), recall weighted, as the author bench used; null when either is null or both are 0 (then 0).
- **pickedRecall** = the same recall on every pick, before the Lore budget, to tell "not picked" from "picked but over
  budget".
- **tokensSent**, **entriesSent**, **seconds**, **failure**.

Aggregates: macro averages of the per-scene values that are not null, micro recall, totals, failed scenes. Failed
scenes are counted, and scored as sending nothing.

## Constraints

- Plain JS modules, pure cores tested with Vitest, like `recall-lab-core.js` and `lorebase-*-core.js`.
- The card follows the WorldInfo page's GUI-DNA markup and its guards (one-line hints of 90 characters or fewer).
- Model calls go through the existing queues and timed runs, so Stop and the provider rate limits apply.
- The judge's prompt asks for JSON; an unreadable answer leaves that scene's candidates unchecked with a warning.
- Docs: a section in `Doc/features/lorebase.md`, test counters in README and the roadmap.

## Calls made by Claude (settled during the builder check)

- **Key matching across scripts.** Whole-word, case-insensitive for keys made of Latin letters and digits; plain
  substring for any other key (Chinese, Japanese, Korean have no spaces between words). Author keys are the entry's
  `key` list; regex keys (`/.../`) are skipped.
- **Pick numbers while labelling.** Each Accuracy choice proposes candidates with the Pick limit and Lore budget its
  dropdown sets (`accuracyPresetOf`), not the user's current numbers, so the candidates do not depend on the profile
  being measured. Runs use the profile's own numbers.
- **No judge available.** When the LoreBase model is not set up, Propose labels still gathers candidates, leaves them
  all unchecked and says the judge could not run.
- **Judge cost.** The confirm line gives the call count only: the judge's tokens depend on candidates not known before
  the picks run. Model usage on the Action page shows them afterwards. One judge call per scene; an entry's text is
  sent whole.
- **Scene choice.** Spread evenly over eligible user messages; a dataset loaded from file keeps its own scenes.

## Calls left to the builder

- Exact file split (suggested: `lorebase-bench-core.js` for validation, candidates and scoring;
  `lorebase-bench-judge.js`; `lorebase-bench-runner.js`; a settings-panel card module and markup).
- Moving Recall Lab's snapshot, redaction and hash helpers to a shared module or exporting them.
- The judge prompt's wording, within the rules above.
- How the checklist pages through 20-50 scenes.
