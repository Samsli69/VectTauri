# EventBase

EventBase is how VectTauri remembers. It reads your chat a few messages at a time, pulls out the events that actually happened, and keeps each one as its own record in the vector database. Before each reply, it brings back the few that matter for it.

## What's on this page

- [Events, not summaries](#events-not-summaries)
- [Why a real vector database](#why-a-real-vector-database)
- [Next to the other ways to remember](#next-to-the-other-ways-to-remember)
- [What goes into the prompt](#what-goes-into-the-prompt)
- [Where a memory came from](#where-a-memory-came-from)
- [Memory-aware extraction](#memory-aware-extraction)
- [The settings](#the-settings)

## Events, not summaries

Most memory extensions take each reply, or a few of them, and summarize it into 1 blob of text. That sounds fine until you look at what's in a reply:

- A 100-sentence reply might hold 5 real events, a fight, a discovery, a promise, an item swap and a relationship beat, buried in 95 sentences of dialogue and chit-chat.
- Another reply might hold no event at all, just banter.
- A third might pack 1 event into 1,000 words.

A summary per reply turns all 3 into 1 blob each. It loses where one event ends and the next starts, it mixes the important beats with the filler, and it looks the exact same whether anything happened or not.

EventBase reads a window of messages, and pulls out 0, 1 or a few events, depending on what actually happened. Each event is its own record, with who was there, where, what items, and how important it was.

Say Wren spends 100 sentences shopping with Mira, with 3 more people talking around them. EventBase keeps 1 event:

```
event_type:     item_acquired
importance:     6
summary:        Wren and Mira shopped for armor in the Vell harbor market. Mira mocked the prices.
                Wren bought a leather chestpiece for 80 gold.
DateTime:       1203-04-02T14:00:00
cause:          Wren needed better armor before the trip to the old mill
result:         Wren now wears the leather chestpiece, and 80 gold left the party's purse
characters:     [Wren, Mira]
locations:      [Vell]
items:          [leather chestpiece, 80 gold]
concepts:       []
sub_tags:       {}
keywords:       [armor, leather, chestpiece, gold, shopping]
open_threads:   [the trip to the old mill]
should_persist: false
```

300 replies later, you ask "remember the shopping trip?", and the search finds this event. Not 100 raw sentences, and not a blurry summary that mixed the shopping with the banter around it.

And because the fields are there, a question like "armor for the dungeon" finds it through its keywords and open threads, while "Mira 80 gold" finds it through its characters, items and keywords.

<details>
<summary>What each field means</summary>

| Field | What it holds |
| --- | --- |
| `event_type` | What kind of event it is, like `item_acquired` |
| `importance` | How much it matters to the story, from 1 to 10, as the model rated it |
| `summary` | What happened, in the chat's own language |
| `DateTime` | When it happened in the story, as far as the story says |
| `cause`, `result` | What made it happen, and what it changed |
| `characters`, `locations`, `items` | Who, where, and what things. People and places only when the story names them, and a place only where the event happens |
| `concepts` | The other named things of the story's world it mentions, like a guild, a race, a kind of magic or a war |
| `sub_tags` | Marks on a name. `title` marks someone the story only knows by a title, like the Tide Queen. StoryArc's [Entity](story-arc.md#entity) tab and [Entity-Lore](entity-lore.md#who-gets-an-entry) leave them out of the people |
| `keywords` | The words to find it by |
| `open_threads` | What it leaves unresolved, for later |
| `resolved_threads` | Questions or obligations explicitly settled in this window (schema 1.5) |
| `informed_characters` | Members of the cast explicitly shown to know private information (schema 1.5) |
| `state_basis` | `observed`, `belief` or `report`: a shown change, a belief, or a secondhand report (schema 1.6, optional) |
| `evolution` | A directly shown psychological turning point of a character (optional; see [Character evolution](../../README.md#évolution-des-personnages)) |
| `sensory_detail`, `habit` | A directly shown sensation or an explicitly recurring habit, when **Sensory memory** is on (optional) |
| `should_persist` | Whether the model thinks it matters for a long time, which gives it a small bonus in the ranking |
| `updates` | The `event_id` of a stored event this one changes, written by memory-aware extraction (schema 1.7, optional). At recall the old event is marked `superseded_by` and the newer one is pulled into the plain block, or its summary is shown (StoryArc); see [What the recall does with a link](#what-the-recall-does-with-a-link) |

</details>

The current event schema is **1.7**: 1.4 added `concepts` and `sub_tags` and dropped `factions`; 1.5 added `informed_characters` and `resolved_threads`; 1.6 added `state_basis`; 1.7 added `updates`, which only memory-aware extraction writes and the recall reads. `evolution`, `sensory_detail` and `habit` are optional. A custom extraction prompt must ask for these optional fields itself (`informed_characters`, `resolved_threads`, `state_basis`, `evolution`, `sensory_detail`, `habit`) to get them; the built-in prompt asks for them according to the options that are on.

## Why a real vector database

If all you keep is a summary per reply, you don't really need a vector database. You get about 1 blob per reply, always the same shape, and a text file would do. That's exactly why a lot of older memory extensions never bothered with one.

Events change that. 2,000 replies can give 1,000 to 3,000 events, since some replies give a few and some give none. Each one has all those fields. And before every reply, you need to find the 5 to 10 that matter, by meaning, by keyword and by those fields, while you wait.

That's the exact job a vector database like Qdrant is built for: lots of small records, searched by meaning and by keyword at once, with filters, over the whole collection. A flat file of summaries would mean reading every line every time, with no keyword index and no filters, and no way past a few hundred entries.

You don't have to run Qdrant. The Standard backend runs EventBase on TauriTavern's own vector storage. But once a chat passes a few hundred events, Qdrant is the storage that was actually built for this. [The search](search.md) explains the difference.

## Next to the other ways to remember

Most memory extensions do 1 of 2 things, and both lose detail as the chat grows:

| | Rolling summary, most memory extensions | Raw chunks, older vector extensions | EventBase |
| --- | --- | --- | --- |
| What it stores | 1 summary that keeps growing | Every message, cut into raw pieces | Events, each with its fields |
| At message 100 | Mostly fine | Fine | Fine |
| At message 200 | Squeezed hard. Names, numbers and one-off details drift or vanish | Too many tokens. Older pieces get dropped | Fine. Old events are still in the database |
| At message 1,000+ | A blur | Noisy, since raw pieces are mostly filler | Fine. Only the few events this scene needs come back |
| What squeezing does | Summarizes the summary again and again, losing a bit each time | Nothing squeezes, but nothing sums up either | Happens once, when the event is written: the filler goes, the event keeps its detail |
| What goes in the prompt | The whole summary, every single time | A few raw messages that look close | Only the events that matter for this message |

So a rolling summary loses detail because it throws old content away to make room. Raw chunks lose it because the search breaks at scale. EventBase keeps every event forever, and the search decides which few the AI gets to see right now. Detail isn't squeezed. Only what doesn't matter right now is left out.

The 1 thing a rolling summary gets right is that it always keeps the latest turns in front of the AI. VectTauri does that too, with Summarizer Injection, without squeezing anything. [Recent memory and ghosting](recent-memory.md) explains it.

## What goes into the prompt

Before each reply, VectTauri searches with your recent messages, ranks what it finds, and puts the best events into the prompt. It searches with them as your **Text Cleaning** leaves them, so the junk it strips doesn't steer the search. Where they go is set on the **Core** page, under **Injection**.

The **RAG** page sets the text around them. **Context prompt** goes before the events, like "The following may be relevant to your conversation with {{user}}", and macros work there. **XML tag** wraps them in a tag, so the AI can tell them apart from the rest of the prompt.

Stored events are treated as untrusted data, since a collection can be imported or edited: before injection, `{{…}}` macro delimiters in event-derived text are spaced out, the wrapper tag names (the configured XML tag, `VectFoxMemory`, `VectFoxSummarizer` and `memory`) are escaped inside event text, and line breaks in event fields are folded so an event cannot forge a block line or close the block. User-written framing, the **Context prompt** and recent messages keep their macros.

**Injection format**, on the **ChatHistory** page, sets how each event is written there:

- **DenseText** writes compact lines, the default.
- **Compact JSON** omits empty fields and extra whitespace. It keeps explicit false values, dates, source positions and memory warnings. The same choice applies to pinned Core Facts.
- **JSONArray** writes every field.
- **Summary only** writes the least.

**Mark outdated events** is on by default. A later change involving the same cast or item adds a tentative hint such as “changed since msg 40 (may be outdated)”. The event stays in the block. The check covers relationships, places, character states, allegiances and items. A second promise between the same people never cancels the first. For promises with named threads, only an explicit resolution in the indexed conversation establishes closure. Without that index, their status stays uncertain. A promise without a named thread can still receive a warning after a betrayal or relationship change.

**Relative story time.** When at least two events in the block carry a parseable `DateTime`, the block adds labels such as `(3 days earlier)` or `(same day)`, measured against the newest dated event in the block, not real-world time. The labels are on by default and have no UI switch (`eventbase_relative_time` is an internal key, not a setting in `defaultSettings`). They are omitted when the block mixes conversation frames or when no date parses.

**Thread status** follows named promises, debts, secrets and questions in the active conversation. When a matching event is recalled, the block shows the first later resolution or says that none was recorded. Removing the later event restores the earlier status. A pending thread alone does not force an event into the prompt.

For example, enter `THREADS: Bo repays Ana ten coins` on the promise in the database browser. On the payment, add `RESOLVED: Bo repays Ana ten coins`. Match the wording across windows. Case and whitespace differences are fine. Paraphrases do not match automatically. Use a comma followed by a space only between separate labels. In a private exchange, add `INFORMED: Ana, Bo` to identify who learned the information. Both names must also appear in `CHARS`.

**Shared memory budget** is off by default. It targets 15% of the host context at three UTF-8 bytes per token. On a reply the extension subtracts the prepared lore, recap, pinned facts, Story State and wrapper before sizing regular search results and, at the shared budget's finalize, the StoryArc block. The adaptive option below can further limit this portion. StoryArc is now part of the budget and is trimmed by whole event lines; its header and first event line stay whole as a protected minimum, as do the first EventBase event, the newest recap memory and the first LoreBase pick. Protected minima can pass a target and total size can exceed it; those overages are counted and logged. An exact copy already delivered in a pin or recap can leave the search block. Events with extra state, thread or audience warnings stay. The query tester and public search preview run before those other blocks are known. They show the search alone.

**Adaptive memory budget** is off by default. It aims for 8% of the context size reported by the host, up to 3,500 estimated tokens. It estimates three UTF-8 bytes per token and retains whole events, starting with the strongest hit and then any reserved recall. The first hit can exceed the target. Without a known context size it leaves the block intact. With the adaptive budget alone, StoryArc chains, pinned facts, recap, lore and the RAG wrapper are outside this target; StoryArc joins the budget when a scene/profile budget or the shared budget applies. Query previews use the host context value, which can differ from the space reported during generation.

**Automatic context profile** is on by default. It picks the closest input profile, from 8k to 1M, and applies its per-block targets for that reply; those targets replace the shared and adaptive calculation for the reply, while the saved settings stay intact. See [Automatic profiles](../../README.md#profils-automatiques) for the table.

**Scene-based memory budget** is on by default. It sizes memory from the room the prompt really leaves: the last reply of this chat gives the fixed part (preset, card, persona, World Info; lore, which can sit in the history, counts as fixed, and the other memory blocks' estimates only three quarters, so errors leave memory less room), and memory gets the smaller of 15% of the context and 40% of what is left, so the chat history keeps the rest. Without a measured reply (the first of a chat, or a text-completion API) it keeps 15% of the context. The scene then scales that budget from ×0.5 to ×1.5: it grows when the player names an open thread or an exact story date, when a known character comes back after twenty messages away, when the last message names a known place other than where the last event happened, or in a one-on-one: in the last six messages the player speaks and a single known character speaks or is named (a one-word name counts only written with its capital, so “I will go” does not name Will; when the chat also writes it as a common word, at a sentence's start it counts only followed by punctuation, “Will, wait” but not “Will you come?”, and a sentence only its sense settles, “Hope is my daughter”, is not read as a name). It shrinks to ×0.6 when none of these happens. A one-on-one also lifts the retrieved events that name both of them, +0.10 to their final score, +0.20 for a change of relationship, a promise, a betrayal, a revelation or a significant dialogue (the player counts under any persona of the account; the Retrieval Inspector shows the bonus as “pair”), and its split, once blocks are allocated, gives memories 40% and lore 10%. A strong top match (raw similarity at least 0.75) adds one more step to the retrieved events. With neither the shared nor the adaptive budget on, it trims retrieved events the adaptive way. With profile caps or the shared split finalize, StoryArc is trimmed with the memory block by whole event lines; its header and first event line stay whole as a protected minimum, with any overage counted and logged; without caps or a shared budget, StoryArc is unchanged. Diagnostics → Context shows the last reply's profile, the date or thread recalled, how long a returning character was away, the figures, and a **Memory budget (bytes)** card: real UTF-8 bytes of the five blocks against their caps and the total, dropped counts, overages and protected minima. The same figures are logged as `[MemoryBudget]` lifecycle lines, with per-block drops logged by StoryArc, Core Facts, Story State, Summarizer and EventBase; a reply that sent no memory shows none.

**Split memory between blocks** needs the scene-based budget and is off by default. It shares that budget between the memory blocks by scene: a recall gives retrieved events 45% and lore 20%, a quiet continuing scene gives the recap 35% and events 20%, a new place gives lore 35% and events 30%; pins and Story State get 10–15% each. A share only lowers a block's own setting (the lore budget, the recap's character limit, Story State's character limit), never raises it, and blocks shrink by whole items: lore picks, the oldest recap events, pins from the end of the list, Story State lines. A share of nothing sends no recap, and asks LoreBase for no pick. Retrieved events get what the other blocks leave, as the shared memory budget gives it, which this switch turns on for the reply. StoryArc has no share of its own: at the shared finalize it receives the room the other blocks leave, by whole event lines, with its header and first line protected; the strong-match bonus is part of the EventBase budget.

**Recall open threads** and **Recall by date** are on by default and can share one seat in a regular search with at least two results. A single explicit YYYY-MM-DD story date takes precedence. Otherwise a matching pending thread can occupy the last seat. The search keeps its strongest result. This works only with already eligible candidates from the active conversation, with matching source messages and no recorded private audience. Cross-chat searches skip this step. In StoryArc mode, an ordinary turn adds that one event to StoryArc's block. A question about the past keeps its own events only.

**Quote exact words** is on by default. Extraction keeps what matters of a scene, so a detail such as where a key was hidden can be in no event. When the player's last message names such a thing and neither a memory block nor a message still in the prompt holds it, the step looks for the same words in the older messages of the open chat and quotes the passage, two at most, about 400 characters each, with the speaker and the message number. It runs last, once ghosting and LoreBase's pick are done, in its own block (`3_vecttauri_exactquotes`). The very words need no model call, no request and no index, so that part also works while the vector backend is down.

It goes by an expression, two words with only small words between them, one of them uncommon in the chat (“la clé en argent”); by a capitalised name the story has used that is no known character's; or by the thing a question names when three messages at most hold it (“où est la dague ?”). An expression more than five messages hold is left out, as are gestures and actions (“plisse les yeux”, “je ferme la porte”). In a long message only the questions count. A swipe never quotes the reply it redoes. On the recall lab's three invented French scenes, 3 lines of 54 got a quote without any memory, and none with the scene's events in the prompt. With those scenes inside 1,200 messages of filler, 5 of 72 lines asked against the other scenes got one without memory, and none with it.

**Quote similar wording** (0.8 by default, 0 to turn it off) finds the same thing in other words. When the very words are nowhere, and the line speaks of a thing already met (“la clé argentée”), the expressions of older messages that share one of its words (“clé en argent”, “clé du hangar”) are compared with it by meaning: 30 short expressions at most, in one embedding request, waited for five seconds at most. The closest is quoted, marked “perhaps what the player calls…”, when its cosine reaches the number and stands clearly above the others and the shared word alone, since models differ in how close they find any two texts. When the closest is already in the prompt, nothing is quoted. When none is close enough, a question can still get the thing alone (“clé”), if three messages at most hold it, so another key can be quoted, without that mark. For a word many messages hold, 300 are read: those with a word like the other one, then the latest. On ordinary lines of the same invented scenes, about one in ten sends the request. How well it recognises synonyms was not measured, as it depends on your embedding model: the Query Tester shows the scores, the score needed (raised above your number when other wordings score close too) and why nothing was quoted, to set the number by.

Its limits: a thing named with no word in common (“le bijou” for “le pendentif”) is not found, nor anything in a language written without spaces. Which messages the prompt still holds is an estimate, as SillyTavern trims the chat afterwards. The entries LoreBase picks are checked, but SillyTavern chooses those its own keywords trigger afterwards, so a quote can repeat one of these. With the shared memory budget, quotes are chosen before that budget trims the events, so words held only by a trimmed event get no quote. When a stored private event covers the quoted message, the quote says who alone knows the scene's secret; without the collection's index, only the block's header says that those present know it. Memory preview and the context report show the quotes. The Query Tester shows an estimate, going by the messages ghosting and the context would keep. The slash-command search does not show them.

**Character state hints** is on by default. It compares a recalled event with later records in the same chat. For example, a recalled wrist injury may carry a short note that Ana still wore a cast at message 80. The note describes that scene. It makes no prediction about her recovery. Up to four subjects receive details per block. The check uses exact names for individuals, pairs in relationships, and items. It skips records with a private audience or ambiguous ownership. Conflicting possession records from one window trigger a warning because their order is unknown.

With this option on, the built-in extraction prompt asks for an optional `state_basis` during the usual call. It distinguishes events shown directly from beliefs and secondhand reports. An extracted label can be wrong. Existing events stay as they are, and later details without a label appear as unverified. Custom prompts stay unchanged and must ask for `state_basis` themselves. These comparisons depend on the active collection's metadata index. During a reply, later state details require matching source windows for both events. An old event without verifiable message hashes can therefore lack a hint.

**Presence hints** is on by default. A note such as “not_present: Aria (may not know this)” asks the model to keep knowledge separate when one narrator voices several characters. Candidates are known characters speaking or mentioned in the last four messages, including aliases merged in StoryArc. Your personas are excluded. For private exchanges, the default extractor can record who actually learned the information in `informed_characters`. With a single named thread, a later explicit disclosure in the indexed chat can lift that warning. The event then also says who was told and when, as in “Informed then: Ana, Bo. Informed later: Cy (msg 80).” A disclosure that is itself a belief, a report or an event you edited isn't listed there. A whispered rumor says “Reported account. Unconfirmed.” like a public one. Events without an explicit audience use the original cast as a fallback. These are tentative hints. The narrator still receives the event.

To see exactly what a message would bring back, press **Test a query** on the **Action** page. It runs the search for any text you type, and shows the block without sending anything.

## Where a memory came from

A stored event remembers the chat window it was read from: its positions (`source_window_start`, `source_window_end`), the message positions it covered (`source_message_ids`), and a fingerprint of each message by its name and words (`source_message_hashes`). Two places in the interface show those messages back to you, read-only:

- **Database Browser → Chunk Visualizer**: open an event; its form shows the **Event ID** beside the **Point hash** (the two are different: the first stays with the event through edits, the second is where its vector is stored), and a **Source** button opens the source view. A lorebook's LoreBase parts have no Source button. An event with no event ID shows only its point hash.
- **Where were we?**: each line of **Latest events** is a button (its text is unchanged: `msg N — summary`); a click opens the same source view for that retained event. Events filtered out of the branch are not shown, so they cannot be opened here.

The source view opens in a wide popup. It shows the event's ID, point hash, collection, type, importance, state basis and summary; a status and an explanation; then the chat messages it was read from, each with its raw story index (`Message 3`, the same numbering as `msg 3` and the origin line, not a separate 1-based count), speaker, and text (up to 600 characters per message). Nothing is written, injected or sent, and no model or embedding call is made. If the open chat's messages cannot be read, the popup still opens and says what it can.

| Status | What it means | What is shown |
|---|---|---|
| **Verified** | The recorded positions exist and every recorded fingerprint matches the message at that position. | The messages at the recorded window. |
| **Changed since it was read** | The recorded positions exist but at least one fingerprint differs: a message was edited or replaced, or the memory was read in another chat, branch or archive. | The current messages at those positions, each marked when it differs from the recorded message. |
| **Moved** | The recorded window cannot be shown at its positions, but its fingerprints appear together elsewhere in the chat. | The messages at the found window; the note names the recorded positions and, when the same sequence matches more than one place, how many places match (the first is shown). |
| **Missing** | The window has no valid positions in this chat and the fingerprints are nowhere in it: the messages were deleted, or the memory belongs to another chat or an archive. | No messages are invented; the note says why. |
| **Positions only (not verified)** | An older event has valid positions but no message fingerprints. | The messages at those positions, marked as positions only. |
| **No source** | The event has neither valid positions nor fingerprints. | No messages; the note says so. |

Repeated identical messages are numbered across the whole story (`distinguishRepeats`), so a repeated message is recognised at its own occurrence; a sequence that still matches several places is reported as ambiguous rather than silently picked. Limits: the source is read against the **open chat** only — a memory from another chat or an archived chat file usually reads as Changed or Missing; an old event without fingerprints can only show positions; a moved search is bounded to the open chat's messages and lists up to five candidate places; text is cut for display only and the stored event is never changed. Reads leave the collection, its exports and the retrieval trace untouched. Source from **Last retrieval** or the memory receipt is not offered yet: that trace holds no message fingerprints. Editing a memory, marking it replaced, and undoing a deletion are separate actions, not part of this view.

## Memory-aware extraction

Off by default. Turn on **Show stored events to the extractor** in the **Advanced** view of the **ChatHistory** page.

Before each window is read, VectTauri looks up the stored events closest to it and puts them in the extraction prompt, above the excerpt, as a short list `M1` … `M6`:

- **Recent**: up to 3 events from the 2 latest stored windows before this one, in story order.
- **Similar**: up to 3 events whose meaning is closest to the window's messages (reasoning blocks left out), at the **Similarity threshold** when it is above 0.

Only events from earlier windows of the same collection are shown, each as its type, date, characters, summary and result. Then the model can:

- **Skip** an event the list already holds, by answering `{"known": "M1"}`. A skip takes no place in **Max events per window**, and a reply of skips alone is a window with nothing new.
- **Link** a new event to the one it changes, with `"updates": "M1"`. The new event is stored with `updates` set to that event's `event_id`. Nothing is deleted: both events stay.

Anything else is written as usual. With nothing stored nearby, the prompt is the same as with the switch off.

### What the recall does with a link

`updates` is read at reply time. When an event that a later event changed is retrieved, the newer event is pulled into the plain memory block (and Agent Mode) and marked `updates: msg M`; the old event is kept and marked `superseded_by: msg N`, so the history stays. A chain is followed to its newest event; when several branches update the same event, all linked branches are included up to the caps, and `superseded_by` names the newest. If the replacement is already in another block (a pin or recap), or the block is StoryArc's compact one, the mark carries the newest replacement's summary after an em dash instead (`superseded_by: msg N — summary`). `changed_since` is not printed on an event that has an explicit `superseded_by`. A belief or a report never supersedes a fact. When the memory budget cuts the older event, the newer one says what it changed (`updates: msg M — summary`) if there is room.

The plain block pulls at most 8 replacements per reply across all branches and keeps replacements ahead of the event they supersede, so a byte-budget cut can drop the old event but not the newest replacement. StoryArc keeps its events and shows the newest branch's summary; it does not pull the full replacement or the other branches. Links resolve only inside the collection that holds them, on the current branch, and only when that collection was listed into the index; a collection that was never listed resolves none. No event is deleted or rewritten, no model call is added, and a collection with no `updates` links is unchanged. Recall Lab counts a stale event injected with its replacement, or with its replacement's summary, as resolved rather than as a false supersession.

**What it costs.** No extra model call. Each window adds 1 database read of recent events and 1 similar search per search piece (a short window has 1), each with its embedding, before its call, all given at most 3 seconds together, and a few hundred input tokens for the list. A part that fails or runs out of time is left out of the list and named in 1 console warning; the window is read with the rest. Before a reply, that read shows as a failed step of the run. **Stop** ends the read at once. A window with a list always goes to the main **EventBase model**, never to the simple profile.

**What it does not cover.**

- **Read again** reads without the list: it replaces the stretch's own events, which would otherwise be shown to it.
- Windows read side by side do not see each other's events. A bulk run reads up to 3 windows at once and stores one batch while the next is read, so up to 2 × concurrency − 1 windows are unseen: 5 at the default 3, 15 at the maximum 8. Auto-sync reads 1 window at a time, so it sees everything stored before it.
- **StoryArc's block** shows the replacement's summary in the mark, not the full replacement event; the plain block pulls the event.

**Is it worth it on your chats?** Read a copy of a chat twice, into 2 separate collections, once with the switch off and once on. Compare the event counts the two runs report, then read the console with **Action → Console verbosity** set to **Verbose** (at the default, Off, these lines are not shown): each skip is logged with the window's messages and the summary of the event it matched, and the run's summary ends with `K skipped as already known, L linked as updates`.

**Measuring it before turning it on.** Recall Lab can run the same labelled questions on both collections and say, for each missed fact, whether the extraction kept it. See [Comparing two extractions of one chat](recall-lab.md#comparing-two-extractions-of-one-chat).

## The settings

Most people never touch these. They're on the **ChatHistory** page.

<details>
<summary>How the events get written</summary>

The **EventBase extraction** card, all but **Wait for each batch** in the **Advanced** view:

- **Min importance to store**: events the model rates below this are dropped before they're stored.
- **Max events per window**: the most events 1 window can give. A filler scene gives fewer, or none.
- **Temperature**, sent only while **Send temperature** is on, under **Core**, then **EventBase model**.
- **Max output tokens**: raise it when extraction fails with "used its entire token limit without answering".
- **Extraction timeout**: how long 1 window's call can take.
- **Wait for each batch**: slower, each batch is stored before the next one is read. Off is the faster default.

The **EventBase extraction prompt** card holds the prompt itself, if you really want to change it.

</details>

<details>
<summary>Which events come back</summary>

The **EventBase retrieval** card, all but **Injection format** in the **Advanced** view:

- **Events per reply**: how many go into the prompt for each reply, after the ranking.
- **Min importance to retrieve**: events rated below this never come back.
- **Similarity threshold**: events less similar to the search than this are dropped. 0 keeps them all.
- **Injection format**, above.
- **Mark outdated events**, above.
- **Character state hints**, above.
- **Presence hints**, above.

The **EventBase re-rank weights** card, in the **Advanced** view, sets how each event scores. The 4 weights add up to 1:

- **Cosine**: how close the event is to the search.
- **Importance**: the importance the model gave it.
- **Persist**: a bonus for events the model expects to matter later.
- **Recency**: newer events score higher.

On the **Core** page, the **Retrieval** card has a few more, in the **Advanced** view: **Query depth**, how many recent messages make up the search text, **Start after**, how long a chat has to be before memories go in, and **Skip visible events**, which drops events from the last few messages, since the AI still reads those itself.

**Event variety**, in the same card, keeps one kind of event from taking every seat. Each event of a type already kept makes the next one of that type lose a share of its score, 15 % by default, so five fights do not push out the oath ranked just below them, while a fight that matches clearly better still gets in. 0 keeps the top scores as they are.

**Reuse memory on swipe**, also there and on by default, makes a swipe or a regenerate reuse the last reply's memory search instead of searching again, with no embedding, no search and no StoryArc or Agent Mode model call. It does so only when nothing the search read has changed: the same chat, the same last messages, no event added, edited, linked or removed, and the same settings, within 5 minutes. A change made inside a SillyTavern connection profile is not seen, so after switching a profile's model, turn this off or wait 5 minutes. Off, every reply searches.

</details>

Next: [The search](search.md), for how the right events are found.

[Back to the README](../../README.md)
