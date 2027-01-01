# FAQ and troubleshooting

The questions people ask the most, and what to check when something breaks.

## What's on this page

- [Questions](#questions)
- [When something breaks](#when-something-breaks)

## Questions

### What does VectTauri search?

Your chat history, through EventBase. That's the live chat, and chat files you vectorized, stored as events. Each reply searches the event collections locked to its chat.

Your lorebooks only through LoreBase, and only the entries you gave it. On **Fast and Cheap [Jev]**, a reply searches their vectors when the books locked to the chat or its character hold more than 100 ready entries. LoreBase picks the entries a reply needs, and TauriTavern's own World Info sends them.

### How much did the memory features use?

Open **Action → Backend health → Model usage**. Each row covers calls that finished since the extension loaded or you last clicked **Reset counters**. To compare two settings, reset before each run and replay the same scene. Wait for background extraction to finish before reading the counters.

- Counts include sent retries, connection tests and failed or cancelled calls. They exclude embeddings and the chat model's own story replies.
- A dash means the provider supplied no value. **Partial token data** means a call returned some counts but omitted input or output. A total comes from the provider or from adding both counts. Cached input and reasoning output appear separately and are never added again.
- **Reported cost** sums only dollar amounts supplied by OpenRouter or Jev. Each fraction shows how many calls contributed to that sum. For example, $0.004000 (2/5) leaves the cost of three calls unknown. The panel makes no price requests.
- Session counters cover all chats. The panel groups requests by feature and by provider and model. Recent model calls lists the latest 100 requests with their duration and outcome before validation. Only provider and model labels, times, status and usage data stay in memory. Reset clears the history and counters.

### How do I retry failed windows?

In **Action → Backend health**, choose **Check coverage**. It compares the open chat with the collection’s recorded message hashes. Unread messages include recent turns still waiting for auto-sync. A window that returned no events can still count as read.

**Retry failed windows** asks before sending the matched windows to your configured model. It skips unrelated unread messages, previously completed windows and failed windows that no longer have a unique match. For edited passages, use **Vectorize Content** to select the affected range.

### Which messages gave no memory?

**Check coverage** lists them too, under **Read, no memory kept**: where they are, how many words they hold and how they open. It compares the chat with the events stored now, with no model call. Small talk often gives none, and so do messages whose events you deleted. A place that holds a real scene is worth a second look. To read it again, open **Vectorize Content**, set **Start from message** and **End at message** to its numbers, and turn on **Read windows already read again**.

It can't see an event that is missing beside others of the same window. If the place was read with another window size, the question before the read counts the neighbouring events that stay and may repeat.

### Can I change the CJK tokenizer in the middle of a chat?

No, don't. The tokenizer is locked into each Qdrant collection when its first events are stored. Switch it after that, and the next search shows a "Tokenizer mismatch" warning. Your only real choices then are:

1. Switch back to the old one, and keep your events.
2. Vectorize the chat again from scratch with the new one, and lose every event it had.

It's because the keywords were split by the old tokenizer, and the new one splits them differently, so the 2 never match. The same goes for the embedding model. Pick both before you vectorize a chat, and stick with them.

Since December 12, 2026, a search skips the vectors another embedding model made, even when they're the same size, instead of scoring them with numbers that mean nothing. The provider counts too: the same model moved from OpenRouter to a Custom profile is another model. So after a switch like that, the memory finds fewer events, or none if the whole chat came from the old model, until you vectorize the chat again. Vectors that don't say which model made them, from older collections, are still used.

### How do I delete a collection safely?

ALWAYS in VectTauri's **Database Browser**: the **Action** page, then **Open browser**, then the red trash button on the collection's row. That deletes it from the vector database AND from VectTauri's own records.

Never delete a collection in Qdrant's web page, or by editing TauriTavern's `settings.json`. Either one leaves VectTauri's records behind, and that causes sync conflicts, "collection not found" errors and other strange things later.

### Which backend does a new install use?

A new install ships with **Qdrant** selected as its vector backend, so it expects a Qdrant server at `127.0.0.1:6333` unless you change it. If you have no Qdrant server yet, pick **Standard** on the **Core** page: it is the simplest way to start and needs nothing extra. Qdrant stays recommended for long stories and is required by StoryArc, LoreBase, Entity-Lore and Agent Mode. Switching backends later means vectorizing your chats again for the new backend.

### What happens to memories when I delete messages?

Messages deleted at the **end** of the chat have their EventBase events removed as soon as you delete them, whether **Auto-sync this chat** is on or off, and the check runs again before a reply searches, so the reply right after a resend does not retrieve them. A deletion in the **middle** of the chat, or a summary that replaces messages, is not cleaned automatically: VectTauri refuses to remove those events because the kept messages moved or a summary's events must stay. Those events remain in the **Database Browser**, where you can edit or delete them by hand. For now, refusals are only written to the console (**Action → Console verbosity**).

### What does "Purge everything" delete?

**Purge everything** deletes SillyTavern's whole local vectors folder, including TauriTavern's own Vector Storage collections, and every local EventBase backup kept on this device in IndexedDB (**Local backups**). It then resets every VectTauri setting except the master switch. A **Qdrant server keeps its data**. The page reloads the defaults; export anything you want to keep first.

### Where are local backups kept?

Saving a local backup (**Back up now**, or **Automatic local backup** after a sync, at most once an hour) keeps one unencrypted EventBase export per account and collection in this app's local IndexedDB, never in Qdrant. They stay on this device: **Purge everything** deletes them, and so does clearing TauriTavern's WebView data. Use **Local backups → Download JSON** to keep a copy outside TauriTavern, and export any Qdrant collection or lorebook you want to keep before a reinstall.

### Can I use a local server that needs no API key?

TauriTavern needs a key saved on a connection profile for VectTauri to send on it. TauriTavern refuses a profile that stores none: VectTauri sends an ID that matches no secret on purpose, so TauriTavern never uses the active key of that API for this profile's URL, and TauriTavern answers that refusal with a message saying what to save. If your server needs no key, save any word as that profile's key in TauriTavern (for example `none`), then pick the profile in VectTauri. VectTauri never sees the key. A profile on Ollama Text Completion is the exception and works without a saved key.

### What do "Production tests" do?

**Production tests**, in **Diagnostics → Checks**, run live embedding calls, writes and searches in temporary `vf_test_*` collections on your real backend. They can cost money at your embedding provider, and a temporary collection can stay in Qdrant if its cleanup fails; the end-of-run sweep tries to remove collections the run created, and never touches ones that already existed. Turn the option on only for a targeted diagnosis.

### My lorebook vectors from VectHare or an older VectTauri don't work anymore. Why?

LoreBase is built from the ground up, and those old vectors can't work with it. So at startup VectTauri deletes those old `vf_lorebook_*` collections, tells you which books they came from, and moves their chat and character locks to the book's first LoreBase selection. Until you set those books up in LoreBase, they keep working as plain TauriTavern lorebooks, with their keys. [LoreBase](../features/lorebase.md#before-you-turn-it-on) shows how to set them up. Export the books themselves before updating if you want a copy; the deleted vectors are not needed by LoreBase.

### Why did my old character or document collections disappear?

Vectorize Content now reads only chats, so at startup VectTauri deletes the collections the old versions made from character cards, documents, web pages, wikis and YouTube (the `vf_character_*`, `vf_document_*` and retired content types), with a notice. Chat memory is untouched. Importing an export of one of those retired collections is refused.

### Where did the "scene" settings go? VectHare had them.

Scenes are gone. They came from the days when chats were stored as raw chunks, and every chat now goes through EventBase. Grouping events into scenes didn't make much sense on top of that. StoryArc does the useful part of it way better: it follows the story's threads across the whole chat.

### Is VectTauri safe for more than 1 user, or on the internet?

No. VectTauri and its Qdrant are made for your own computer, or a private network you trust. 2 reasons:

- **Qdrant** has no per-user access control in its default install. Anyone who can reach its port can read and write every collection. So 2 users on 1 Qdrant can read and change each other's memories.
- **The built-in Similharity transport** has no per-user login either. It passes embedding and search requests on to your backend for whoever asks.

Adding that is a big job, way outside what a memory extension should do. If you need users kept apart, run a separate Qdrant and a separate TauriTavern for each user.

TauriTavern itself can keep users apart, with `enableUserAccounts: true`. That covers its own chats, settings and characters, but not a Qdrant they share.

### My model only has 4k to 8k of context. What should I turn on?

1 or 2 things, NOT everything.

The memories and the lore share 1 context with your chat, and SillyTavern gives them their room before your older messages. So the more you turn on, the less of your chat the AI still sees.

Think of a small suitcase. You can pack for the beach, or you can pack for the snow. Pack half of each, and you're not ready for either.

So on 8k, here's where I'd start:

- **Keep the search.** It's the part that brings the old events back. With the default **DenseText** format, 10 events are roughly 2,000 tokens on an English story, and more than double that on my Chinese one. Set **Injection format** on the **ChatHistory** page to **Summary only**, and the same 10 English events are roughly 800. You lose the who, where and when under each one. Or keep them, and lower **Events per reply** on the same page, in the **Advanced** view.
- **Leave Summarizer Injection and Ghosting off.** Your last few turns are already in the prompt word for word, so a recap of them mostly says the same thing 2 times.
- **Leave StoryArc off.** Its block holds up to 10 lines on a short story and up to 40 on a long one, and that's made for a bigger context.
- **Turn on LoreBase only if your lorebook matters that much to the story.** It already can't take over your context. Its picks have to fit in SillyTavern's own World Info budget, **Context %**, 25% by default, together with your other entries. On 8k that's a bit under 2,000 tokens. Only the most needed pick can go past it.

On 4k, I'd run the search alone.

What I would NOT do is turn everything on and squeeze each one until it fits. I tested that on LoreBase, with a book of long entries. At a lore budget of 4,500 tokens, it kept 70% of the lore the scenes needed. At 3,000 it was 57%. At 1,500, only 36%.

So, in short, 1 memory that works beats 3 that are starving.

### This all sounds way too technical!

I agree. VectTauri might be overkill for a typical TauriTavern chat. Who chats for 10,000+ replies? But on a long story, the quality of what comes back really does matter. And you don't have to understand any of it to use it: set it up once, and play.

## When something breaks

### "No embeddings available"

Open VectTauri, go to **Core**, then **Embedding**, and press **Test connection**. On a profile, the line under **Profile** says what the server needs. Then run **Diagnostics** on the **Action** page. It checks the transport, the backend and the embedding call, and lists what passes, warns or fails.

### Memories don't come back

- Open the chat first, not TauriTavern's lobby.
- Open the **Database Browser** and find the chat's collection. Its row should say it's locked to this chat. If it doesn't, open its settings and turn on **Active for this chat**.
- Press **Test a query** on the **Action** page, type a message, and run it. It shows what EventBase would put in for that message, or why it finds nothing, without sending anything to the chat.

Also check how you word your message. The search reads your words. "Kai, do you remember why I paid off your debt?" pulls in every event of the debt story. "Kai, do you remember why I paid 2,000 bucks?" mostly finds events that say 2,000. So when you want a scene back, use the words that matter in that scene, not a stray number.

### "Can't reach Qdrant" or "Backend health check failed"

VectTauri asked Qdrant and got no answer. Make sure Qdrant is running at the address the toast names, and that **Host** and **Port** on **Core** point at it, or the **Cluster URL** for Qdrant Cloud. **Backend health** on the **Action** page shows what the backend says.

### "Qdrant's stored data is damaged"

Qdrant can't read part of what it stored for that collection, so searching or listing it fails. The damage is in Qdrant's own files, and VectTauri can't repair it.

Most of the time, Qdrant keeps its data in a Windows folder mounted into Docker. [Why a Docker volume, not a folder](qdrant-local.md#why-a-docker-volume-not-a-folder) explains it, and [the section after it](qdrant-local.md#qdrant-already-keeps-its-data-in-a-windows-folder) moves your data into a volume. Then delete the damaged collection in the Database Browser and vectorize it again.

### "Qdrant failed"

Qdrant answered with an error from inside itself, not from VectTauri. Its own log says why: run `docker logs qdrant`. That log is also what to share when you ask for help.

### "System message must be at the beginning", or "roles must alternate"

These come from your local model's chat template, not from VectTauri. The template takes only 1 system message, at the very top, or wants you and the AI to take turns. SillyTavern sends several system messages, and starts the chat with the AI's greeting. So a model like that refuses the prompt, with VectTauri or without it.

In SillyTavern's **API Connections**, set **Prompt Post-Processing** to **Strict**. SillyTavern then reshapes the whole prompt for the model, VectTauri's memory included, and it goes through.

There's also a **Role** for VectTauri's blocks: pick the **Advanced** view, go to **Core**, then **Injection**. It says who the blocks speak as in the chat: **System**, which is the default, **User** or **Assistant**. It's there when **Position** is **In chat, at a depth**. Changing it alone won't fix these errors, since SillyTavern's own system messages are still in the prompt. So set **Strict** first.

### Vectorizing is slow

VectTauri limits the embedding calls to 60 a minute by default, to protect free tiers. To go faster, pick the **Advanced** view, go to **Core**, then **Embedding**, and set **Max calls** to 0, which means no limit. On your own Qdrant you can also go to 100+ calls a minute, as long as your server keeps up.

Also raise **Windows at once** on Vectorize Content's Chat page, so EventBase reads several windows at the same time. [Vectorizing a chat](../features/vectorizing.md#windows-at-once) explains how far to go.

### Long waits or "500" errors while vectorizing

In the **Advanced** view, lower **Insert batch size**, under **Core**, then **Embedding**, to 10.

VectTauri packs a batch of texts, 50 by default, into 1 request to your embedding provider. That's fast and cheap while everything is healthy. But when the provider, or a gateway in front of it like OpenRouter, has a bad moment, a big request can hang or come back as a `500`, and the whole batch fails together.

At 10, each request is smaller, so it comes back sooner, and a text that fails takes only a few others with it. It's 5 times the requests: 500 texts are 50 requests, still under the default rate limit of 60 a minute. Set it back to 50 once the provider is fine again.

A call that just hangs is a job for [Hedge slow calls](#what-does-hedge-slow-calls-do), which is on by default.

### What does "Hedge slow calls" do?

It's a safety net for stuck embedding calls, and it's on by default. It sits under **Core**, then **Embedding**, in the **Advanced** view. Sometimes a call to a cloud provider doesn't fail, it just hangs, stuck on a frozen worker, until TauriTavern gives up about 2 minutes later.

With hedging, a call that's silent for 15 seconds is sent again on a fresh connection, without cancelling the first one. Whichever answers first wins. The fresh one usually lands on a healthy worker, so you're back in seconds, not minutes. Sending the same text twice is harmless, since the second copy just writes the exact same thing.

Leave it on. It only does anything when something is already going wrong. It works on OpenRouter, vLLM and a Custom profile, and it's skipped for Transformers, Ollama, llama.cpp and KoboldCpp, where a second connection lands on the same server anyway.

### Replies got slow

Switch to Qdrant if you're on Standard. Then lower **Events per reply** on the **ChatHistory** page, in the **Advanced** view. And use an API embedding provider, which embeds in parallel, instead of a local GPU, which embeds one at a time.

[Back to the README](../../README.md)
