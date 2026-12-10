# Auto-sync for new chats — design

Date: 2026-12-10. Asked by the user after learning that each chat needs Vectorize Content, then the auto-sync switch,
before it keeps its memory.

## Intent

A chat started from scratch keeps its memory as the user plays, with nothing to press. A chat that already has a long
history and no collection is left alone: reading it all would be many model calls the user did not ask for.

- Goal: in a new chat, the user's first message creates the chat's collection and turns auto-sync on for it.
- Non-goals: vectorizing old chats; offering the parent's events to a branch (stays manual, from the switch).
- Anti-goals: empty collections for chats opened and left; any extraction call the user did not cause by playing;
  any change with the setting off.

## Approaches

1. Create the collection when the chat opens. Simplest, but every chat opened and left leaves an empty collection in
   the Database Browser.
2. **Create it at the user's first message sent in a new chat without a collection (picked by the user).** Only chats
   actually played get one; the same code as 1, hooked on a later moment.
3. Create it at the first event extracted. Rejected: it changes how the sync core resolves its target, which works today.

## Design

- Setting `eventbase_auto_sync_new_chats`, default false. Switch "Auto-sync new chats" on the AutoSync page, in the
  Auto-sync card: "Turns auto-sync on in a new chat at your first message."
- When auto-sync runs on a user's message (MESSAGE_SENT) and finds no collection in use, it creates one if all hold:
  the setting is on, VectTauri is on, the chat has a UUID of its own, the chat has no EventBase collection at all
  (none in use, none locked elsewhere, on any backend it knows), and it has at most **4** story messages.
- Creating: `startNewChatCollection` with the auto-sync window size, `useChatCollection`, `setCollectionAutoSync(…,
  true)`, and the auto-sync start marker at **0**, so the greeting is read with the first turn. Then the sync goes on
  as for any collection with auto-sync on (the latest turn still waits to settle).
- A short info toast once: "Auto-sync is on for this chat." Logged as lifecycle.
- A chat with more than 4 messages and no collection: nothing changes (the switch still sends to Vectorize Content).
- Doc: Doc/features/vectorizing.md, "Keeping up as you play".

## Known limits

- A short old chat (4 messages or fewer) counts as new when the user writes in it.
- A branch made at the greeting has few messages, so it gets a fresh collection instead of the parent's events.
- A new chat's collection is kept by discovery and the orphan cleanup even before its first insert (`madeForNewChat`); one
  made in a chat later left with no event stays listed, empty, until deleted in the Database Browser.

## Left to the builder

Where the hook sits (the no-collection branch of synchronizeChat, or a MESSAGE_SENT listener that runs before it),
the toast wording, test names.
