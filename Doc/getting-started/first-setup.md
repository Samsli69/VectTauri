# First setup

This page takes you from a fresh install to a chat VectTauri remembers. It's 4 steps, and after that you only turn on what you want. For a longer explanation of the 4 kinds of memory a story needs, and what keeps each one, read [Types of memory](types-of-memory.md).

## What's on this page

- [Connection profiles, first](#connection-profiles-first)
- [1. Make your 2 profiles](#1-make-your-2-profiles)
- [2. The Core page](#2-the-core-page)
- [Try it with one click](#try-it-with-one-click)
- [3. Vectorize your chat once](#3-vectorize-your-chat-once)
- [4. Keep it in sync](#4-keep-it-in-sync)
- [Then turn on what you want](#then-turn-on-what-you-want)
- [Example on different vendor setup](#example-on-different-vendor-setup)
- [Embedding on OpenRouter](#embedding-on-openrouter)
- [Embedding on Ollama, on your own computer](#embedding-on-ollama-on-your-own-computer)
- [Jev, for LoreBase](#jev-for-lorebase)
- [NanoGPT](#nanogpt)
- [The old manual connections](#the-old-manual-connections)

## Connection profiles, first

VectTauri runs on TauriTavern's connection profiles. A profile is a connection you saved in TauriTavern: its API, its model, its URL and its key, all in one. VectTauri only remembers which profile you picked, so your key stays in TauriTavern.

Think of a contact on your phone. You save the number once, and every app that needs it just picks the contact. Change the number in the contact, and every app gets the new one.

A profile can be any OpenAI-compatible custom endpoint, OpenRouter, Ollama, KoboldCpp, llama.cpp, or anything else TauriTavern chats on.

## 1. Make your 2 profiles

You need 2: one for embedding, and one for the model that writes the events. Embedding needs an embedding model, so it can't share a profile with chat.

Open **API Connections** in TauriTavern and set up the connection the same way you do for chat. Then press **Create a new connection profile**, under **Connection Profile**, and give it a name. Do it once for each.

**The embedding profile** has to be Ollama, llama.cpp or KoboldCPP (Text Completion), or Custom (Chat Completion). All of them work as they are: the Similharity transport is built into VectTauri, so there's no plugin to install.

I recommend `baai/bge-m3` or `qwen/qwen3-embedding-8b`, through OpenRouter. Make a Custom profile with the URL `https://openrouter.ai/api/v1/embeddings` and your OpenRouter key. With that URL, TauriTavern lists OpenRouter's embedding models, so you can pick one. It's extremely cheap and multilingual, great on CJK and Latin alike.

The better the embedding model, the better your memory. This is the one model you do NOT want to go cheap on. Changing it after you vectorize breaks the search, so pick it once.

**The EventBase model profile** can be any profile TauriTavern chats on. VectTauri sends its own prompts, so the profile's preset isn't used.

I recommend `openai/gpt-6-luna`. It's cheap, fast and smart, so your events come out better for less. Model IDs change over time, so check the exact ID on OpenRouter before a long run. An old ID like `x-ai/grok-4.1-fast` can come back as a 404.

## 2. The Core page

In TauriTavern's extensions panel, press **Open VectTauri**, and go to the **Core** page. The panel opens in the **Standard** view, with the settings most chats need. To see every setting, pick **Advanced** at the foot of the page list, or on a phone in the row under the page tabs. Nothing in these steps needs it.

![The Core page](../../image/settings-panel.webp)

1. **Vector backend.** A new install ships with **Qdrant** selected, so it expects a Qdrant server at `127.0.0.1:6333`. If you don't have one running yet, pick **Standard** for now: it needs nothing extra and is the simplest way to start. Pick **Qdrant** when you want StoryArc, LoreBase, Entity-Lore or Agent Mode, or a long story; switching later means vectorizing your chats again for the new backend. For Qdrant Cloud, turn on **Use Qdrant Cloud**, and paste your **Cluster URL** and **API key**. For Qdrant on your own computer, see [Qdrant on your own computer](qdrant-local.md#point-vecttauri-at-it).
2. **Embedding.** Set **Provider** to **SillyTavern profile**, pick the embedding profile you created in step 1 in **Profile**, and press **Test connection**. **Transformers (local)** also works with no profile, inside TauriTavern itself, and so does plain **Ollama**.
3. **EventBase model.** Set **Provider** to **SillyTavern profile**, pick the chat profile you created in step 1 in **Profile**, and press **Test connection**. This model writes the events when you vectorize.
4. **Keywords.** Pick your story's language in **CJK tokenizer**. Pick it before you vectorize, and stick with it, since a change means vectorizing the chat again. Whatever you pick, the events are written in the chat's own language. The tokenizer only changes how keywords are split. [Multi-language support](../features/multi-language.md) explains each choice.

Most other settings work fine on their defaults. Feel free to tweak them later.

**Disabled** is the first choice in the **Profile** dropdown of every model: EventBase, Agent Mode, StoryArc, LoreBase and Jev. Pick it to clear that model's profile, so it's never called. Anything that needs that model then stops, and tells you it has no profile.

## Try it with one click

Once Qdrant and your two profiles are ready, the **Core** page's **Try-it preset** card turns on the memory switches in one go: search memory on each reply, Summarizer Injection, Ghosting, StoryArc mode, LoreBase, Entity-Lore with its persona entry, and the one-turn auto-sync window. It also turns on auto-sync for the open chat when that chat already has a collection, and **Auto-sync new chats** so a new chat gets its collection at the first message. The preview lists every switch that changes and what still keeps the memory from running (Qdrant, a model, no collection yet). The preset never changes the vector backend, connection profiles, keys or models.

Apply it, vectorize the chat once if it has no collection yet (or start a new chat), and talk. **Undo the preset** restores the switches from before it, and the chat's auto-sync if the preset turned it on; the undo lasts until you reload the page.

## 3. Vectorize your chat once

Open your chat. On the **Action** page, press **Vectorize content**, keep **This chat** as the source, and press **Vectorize**.

You HAVE to do this once, to build the chat's first database. A progress panel shows each window as EventBase reads it. On a long chat it takes a while, and [Vectorizing a chat](../features/vectorizing.md) explains how to speed it up and what to do if it stops.

## 4. Keep it in sync

On the **AutoSync** page, turn on **Auto-sync this chat**, and VectTauri reads each new turn as you play. **Turns** sets how many turns go into each read. Turn on **Auto-sync new chats** too, and a chat you start from scratch does this by itself at your first message. Turn on Summarizer and then turn on Ghosting. The default setting should serve you well.

![Summarizer Injection and Ghosting on the AutoSync page](../../image/recent-memory.webp)

If you want to keep it off, press **Sync chat** on the **Action** page whenever you want to catch up by hand. However, I highly recommend you keep auto-sync, Summarizer and Ghosting on.

## Then turn on what you want

Each of these is optional, and each one has its own page:

- **StoryArc**, on the **StoryArc** page (needs Qdrant): turn on **Enable StoryArc mode** and pick a link model. Links are written automatically; a chat you already have gets its first pass when the StoryArc page opens (or from **Regenerate links**). [StoryArc](../features/story-arc.md). (It hands you back a complete event chain on memory recall)
- **LoreBase**, on the **WorldInfo** page (needs Qdrant): set up the **LoreBase model** card, press **Choose entries**, and turn on **Use LoreBase**. [LoreBase](../features/lorebase.md). (It injects your lorebook entries based on the current story state)
- **Entity-Lore**, on the **WorldInfo** page's **Entity-Lore** tab, once StoryArc and LoreBase both run (needs Qdrant). [Entity-Lore](../features/entity-lore.md). (It automatically writes a lorebook entry for each new NPC)
- **Summarizer Injection** and **Ghosting**, on the **AutoSync** page. [Recent memory and ghosting](../features/recent-memory.md). (Unless you have a reason, always enable this)
- **Agent Mode**, on the **AgentMode** page (needs Qdrant), once everything else works. Leave its **Provider** on **Same as EventBase model**, and the planner runs on the same cheap, fast model as your events. [The search](../features/search.md#agent-mode). (If you have StoryArc turned on, you don't need to enable this one; StoryArc is a step up)

## Example on different vendor setup

### Embedding on OpenRouter

The one I recommend in step 1. Open **API Connections** in TauriTavern, set it up like this, and save it under **Connection Profile**:

| Field | What to put |
| --- | --- |
| API | Chat Completion |
| Chat Completion Source | Custom (OpenAI-compatible) |
| Custom Endpoint (Base URL) | `https://openrouter.ai/api/v1/embeddings` |
| Custom API Key | Your OpenRouter key |
| Model ID | `baai/bge-m3`, or `qwen/qwen3-embedding-8b` |

The URL ends in `/embeddings` on purpose. With it, TauriTavern lists OpenRouter's embedding models instead of its chat models, and VectTauri sends its requests to that URL as it is.

The profile's key stays in TauriTavern's store, and TauriTavern keeps it out of the WebView unless key exposure is allowed. So paste the key once in VectTauri's own key box, on the **Core** page: the **vLLM** box for a Custom profile, since that is the box that fills the Custom slot the embedding reads, and the **OpenRouter** box if you set **Provider** to **OpenRouter** instead of a profile. VectTauri keeps that copy in TauriTavern's extension store and sends it only to the embedding server. TauriTavern's **Test Message** fails on it, since an embedding model doesn't chat. Test it with **Test connection** on VectTauri's **Core** page instead.

### Embedding on Ollama, on your own computer

Free, and nothing leaves your network. I use `qwen3-embedding:8b` here.

| Field | What to put |
| --- | --- |
| API | Text Completion |
| API Type | Ollama |
| API URL | `http://127.0.0.1:11434`, or the address of the computer Ollama runs on |
| Ollama Model | `qwen3-embedding:8b` |

The model has to be in Ollama first. Press **Download** under **Ollama Model** and type its name, or run `ollama pull qwen3-embedding:8b` on that computer.

Ollama embedding runs through TauriTavern itself, so it needs no key and no plugin. You can skip the profile too: on the **Core** page, set **Provider** to **Ollama**, turn on **Own Ollama URL**, and fill **Ollama URL** and **Model** there.

### Jev, for LoreBase

LoreBase's **Fast and Cheap [Jev]** asks Jev, on a profile of its own. You pick it in the **Jev** group of the **LoreBase model** card, on the **WorldInfo** page. Jev runs on OpenRouter or on Typesafe's own server. Google's Gemini Decision answers the same questions on Google's API and can take Jev's place, except on adult chats (below). All three are Custom profiles:

| Profile | Custom Endpoint (Base URL) | Key | Model ID |
| --- | --- | --- | --- |
| Jev on OpenRouter | `https://openrouter.ai/api/v1/systemone` | Your OpenRouter key | `jev-latest` |
| Jev direct | `https://api.typesafe.ai/v1/systemone` | Your key from [Typesafe](https://typesafe.ai/) | `jev-latest` |
| Gemini Decision | `https://generativelanguage.googleapis.com/v1beta/openai` | Your key from [Google AI Studio](https://aistudio.google.com/apikey) | `models/gemini-decision-1` |

For all three, **API** is Chat Completion and **Chat Completion Source** is Custom (OpenAI-compatible). For Jev, type the model ID in **Enter a Model ID**, as **Available Models** stays empty: Jev isn't a chat model. For Gemini Decision, **Available Models** lists `models/gemini-decision-1`, so pick it there.

VectTauri sends Jev its questions at `/systemone`, so Jev's URL can end in it, like these, or stop right before it. For Gemini Decision, any URL on `generativelanguage.googleapis.com` works: VectTauri asks Google's Decisions API there. Neither model chats, so TauriTavern's **Test Message** fails on these. Use **Test connection** in the **Jev** group instead.

**Gemini Decision's drawback: it WILL refuse to answer when the scene holds explicit content.** It reads the same scene Jev does, the last 6 messages up to and including yours. When those hold explicit content, like a sex scene, Google's input filter refuses the whole request. That reply gets none of your LoreBase entries, and a toast names the filter's reason. Behind a proxy such as Cloudflare, the toast needs Similharity 4.0.6 or newer to name it. Regenerating or swiping sends the same messages, so it's refused again, every time, until the explicit messages move out of the last 6. In VectFox's author's test on an adult chat, it refused 3 of 14 scenes, all of which Jev answered. For an adult chat, use Jev.

The profile holds the URL and the model, not the key: TauriTavern keeps a profile's key out of the WebView, so paste the key in the **Jev API key** box of the **Jev** group (TauriTavern only). VectTauri keeps it in TauriTavern's extension store and sends it only to the profile's decisions model: Jev, or Google for Gemini Decision.

## NanoGPT

NanoGPT takes 2 Custom profiles, 1 for embedding and 1 for the EventBase model, since a profile holds 1 model. These settings are courtesy of Reddit user [u/aturbofrog](https://www.reddit.com/user/aturbofrog/):

| Profile | URL | Model |
| --- | --- | --- |
| Embedding | `https://nano-gpt.com/api/v1` | `qwen/qwen3-embedding-8b` |
| EventBase model | `https://nano-gpt.com/api/v1` | `nvidia/nemotron-3-ultra-550b-a55b`, or any chat model you like |

Both get the same base URL. TauriTavern adds `/chat/completions` for chat, and the built-in Similharity transport adds `/embeddings` for embedding. An embedding URL that already ends in `/embeddings` works too.

To make each one, open **API Connections**, pick **Chat Completion** and **Custom (OpenAI-compatible)**, paste the URL and your NanoGPT key, and type the model ID for the embedding profile. Then save it under **Connection Profile**. Type the embedding model in **Enter a Model ID**: **Available Models** lists only NanoGPT's chat models, so it never shows it. For the EventBase model, pick it from the list as usual. The embedding one works as it is, since the Similharity transport is built in.

3 things trip people up:

- **Turn on "Enable paid models on API"** in your NanoGPT account settings, or the embedding tests fail.
- **GLM 5.3 always thinks.** With **Reasoning effort** on the Core page at None or Minimal, NanoGPT refuses every call to GLM 5.3 with Bad Request, so set it to Low or Model default for that model. Keep None for nemotron: allowed to think, nemotron can spend the reply's whole token limit on it and answer nothing.
- **Zero output tokens is normal.** NanoGPT's usage page shows zero output tokens for every embedding run, because embedding writes no tokens. Nothing is broken.

## The old manual connections

The **OpenRouter** and **vLLM** choices in the **Provider** dropdowns still work like before, with their own key boxes. But they retire 3 months after the VectTauri release that brought connection profiles. If you still use one, VectTauri tells you once, and lists every dropdown to move to a profile.

If you set NanoGPT up on the vLLM slot before, it keeps working until manual vLLM goes away. Move it to the 2 profiles above before then.

Next: the [FAQ and troubleshooting](faq.md), or pick a feature from the [README](../../README.md#ce-que-fait-vecttauri).

[Back to the README](../../README.md)
