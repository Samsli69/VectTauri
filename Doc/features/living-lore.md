# Living lorebook

The living lorebook keeps the entries of your lorebooks true to the story you're playing. The king dies, and from then on his entry says so in this chat.

## What it does

A lorebook is written before the story starts, so it goes stale. "King Aldric rules the harbor" is still sent 200 replies after his funeral.

After EventBase reads new messages, the living lorebook counts the new events that name each entry, by its title or its plain keys. Once 10 of them do, or at once for a death, a betrayal or a change of side, LoreBase's model reads the entry with those events, and answers with edits: this passage becomes that one. It doesn't write the entry again, so everything still true stays word for word.

Names you merged on StoryArc's Entity tab count as one: with "Harbor King" merged into "Aldric", events about either count for Aldric's entry.

Any enabled entry of a lorebook the chat loads is followed: people, places, factions, objects, whether you wrote it or downloaded it, and whether its keys or LoreBase bring it in. An entry that looks like it is about your persona is left alone unless **Also follow entries about your persona** is on.

## Your lorebooks are never changed

An update is kept with the chat, and takes the place of the entry's text when the prompt is built. So:

- Another chat with the same lorebook reads the original. 2 stories can each have their own Aldric.
- SillyTavern's World Info editor keeps showing the original. The updated text is on the card.
- A branch keeps the updates made before the point it starts from, and only those. Deleting messages works the same way. So does swiping or continuing the very message an update rests on: the entry goes back to its text from before, and is checked again.
- If you edit an entry yourself, your text wins: its updates stop being sent, and it's read again from the start of the story.
- LoreBase's keys and vectors stay the original's, as every chat shares them.

## It updates by itself

Updates go in at once, and a toast names the entries. The **Living lorebook** tab of the WorldInfo page shows what went out, what came in, why, and the events behind it. **Undo** gives back the text from before. The last 5 updates of an entry can be undone.

**Lock** keeps an entry as it is in this chat.

To decide on each update yourself, turn on **Ask before each update**. Each one then waits on that tab: **Accept** sends it from then on, and **Reject** drops it, and those events are never used for it again. Turn it off again and the updates still waiting go in.

## Jev checks each update

Jev is a small model that only answers yes or no, with how sure it is. LoreBase's **Fast and Cheap [Jev]** already uses it. With a profile chosen in the **Jev** group of the **LoreBase model** card, on the Main tab, it checks the living lorebook too, whatever **Accuracy** says. **Disabled** there stops it. The Living lorebook tab says whether it does.

1. **Before the writing.** Jev reads the entry with its new events, and is asked of each event, and of all of them together, whether it makes the entry false or tells something lasting the entry leaves out. When every answer is 0.25 or less, nothing is written, LoreBase's model isn't called, and the events count as read. A death, a betrayal or a change of side goes to the writing either way.
2. **After it.** For each change, Jev is asked whether the events prove it and it still holds after the last one, which takes 0.5 or more, and whether it takes out something still true, which must be 0.5 or less. A line to add that fails is left out alone. A correction that fails refuses the whole answer, as the entry would otherwise say two opposite things.

When nothing passes, the entry stays as it was, and those events are read again once as many new ones as **Check every** says name it, or at once for a death, a betrayal or a change of side. In a story too long for 1 check, it goes on to the next part instead.

When Jev can't answer, nothing changes and the events stay unread, so the entry is checked again after the next EventBase run, or with **Check now**. After 3 failures the run stops. Google's Gemini Decision refuses explicit content: that entry then goes on without Jev, and the console says so. To see each of Jev's answers in the console, set **Console verbosity** to Lifecycle or higher.

With no Jev profile, LoreBase's model decides alone.

### Try Jev

**Try Jev**, at the bottom of the card, asks Jev about 17 made-up cases: a death, a rumour, a crown lost and won back, a secret, small talk. It asks you first, with the number of requests, and sends nothing of your chats. It works with the living lorebook off.

Each line gives Jev's score and what it should have been, the wrong ones first. The summary says where the right yeses start and where the noes end, before the writing and after it. The cut should fall between the 2. **Copy results** copies it all, with each of Jev's answers.

## Rumours, secrets and mistakes

- **A rumour is not a fact.** An event EventBase marks as hearsay or as what a character believes is neither counted nor shown to the model. EventBase marks them only while **Character state hints** is on, as it is by default. For an event with no mark, the model is told not to write as a fact what someone only says, believes or fears.
- **A secret stays one.** The model is told who knows a private event, and to say so if it writes it.
- **Delete a stored event, or correct its text, and the updates that cite it stop being sent**, with those made on top of them. The entry goes back to its text from before, and is read again at the next EventBase run. A locked entry keeps its text. Updates made before 23 December 2026 don't know which events they cite, so take those back with **Undo**.

## What it leaves alone

- **An entry about your persona**, unless **Also follow entries about your persona** is on. It's titled by their name, whole or in part, or by `{{user}}`, or it's keyed by their name first. Every name you've played under in the chat counts. An entry about someone else can still mention your persona. If your persona is called Rose, an entry titled and keyed "Rose Garden" is left alone too. With the option off, when in doubt it doesn't touch it. The check is a guess: turning the setting on follows those entries too, so a place or a family named after your persona can be updated as well.
- **Entity-Lore's entries**, which catch up by themselves.
- **Entries with template code**, macros other than `{{user}}` and `{{char}}`, or scripts.
- **Disabled and empty entries.**

Events read late from older messages are told to the model as the past, so they can add what the entry leaves out, and not set it back.

It doesn't write new entries. A place with no entry still has none.

## When an answer is refused

All of an answer's edits are refused when one of them names a passage the entry doesn't hold exactly once, cites no event it was shown, holds code, touches the same passage as another, or makes the entry more than twice as long (short entries get 1,500 characters of room). The entry stays as it was, and is checked again after as many new events, or when you press **Check now**.

## Settings

| Setting | Default | What it does |
|---|---|---|
| **Use the living lorebook** | Off | Off, every entry is sent as its lorebook has it. Updates are kept for when you turn it back on. |
| **Ask before each update** | Off | Each update waits for your **Accept** or **Reject**. |
| **Also follow entries about your persona** | Off | Off, entries the check takes for your persona are sent as their lorebook has them. On, they follow the story like any other entry. Updates already made are kept for when you turn it back on. |
| **Check every** | 10 events | How many new events name an entry before it's checked, 3 to 50. A death, a betrayal or a change of side doesn't wait. |
| **Check now** | | Checks every entry with at least 1 new event. Asks first, with the number of requests. |

It needs Qdrant and LoreBase's model. A Jev profile is optional. **Use LoreBase** itself can be off.

## What it costs

1 request for each entry checked, on LoreBase's model. With Jev, 1 request to Jev first, with the same entry and events and 1 question for each event. Then, only when something may have changed, 1 to LoreBase's model and 1 more to Jev for the changes it wrote. At most 5 entries after each EventBase run, deaths, betrayals and changes of side first, then those with the most new events. A very long story is read in parts of about 30,000 tokens (150,000 characters at most), 1 for each check. Nothing is asked for an entry no new event names, or whose update waits for your answer.
