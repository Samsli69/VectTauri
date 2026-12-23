# Living lorebook

The living lorebook keeps the entries of your lorebooks true to the story you're playing. The king dies, and from then on his entry says so in this chat.

## What it does

A lorebook is written before the story starts, so it goes stale. "King Aldric rules the harbor" is still sent 200 replies after his funeral.

After EventBase reads new messages, the living lorebook counts the new events that name each entry, by its title or its plain keys. Once 10 of them do, LoreBase's model reads the entry with those events, and answers with edits: this passage becomes that one. It doesn't write the entry again, so everything still true stays word for word.

Any enabled entry of a lorebook the chat loads is followed: people, places, factions, objects, whether you wrote it or downloaded it, and whether its keys or LoreBase bring it in.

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

## What it leaves alone

- **An entry about your persona.** It's titled by their name, whole or in part, or by `{{user}}`, or it's keyed by their name first. Every name you've played under in the chat counts. An entry about someone else can still mention your persona. If your persona is called Rose, an entry titled and keyed "Rose Garden" is left alone too. When in doubt, it doesn't touch it.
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
| **Check every** | 10 events | How many new events name an entry before it's checked, 3 to 50. |
| **Check now** | | Checks every entry with at least 1 new event. Asks first, with the number of requests. |

It needs Qdrant and LoreBase's model. **Use LoreBase** itself can be off.

## What it costs

1 request for each entry checked, on LoreBase's model. At most 5 entries after each EventBase run, those with the most new events first. A very long story is read in parts of about 30,000 tokens, 1 for each check. Nothing is asked for an entry no new event names, or whose update waits for your answer.
