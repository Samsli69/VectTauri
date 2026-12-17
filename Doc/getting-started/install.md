# Install

VectTauri is an extension that runs inside TauriTavern, plus a database. The Similharity transport it talks to Qdrant and embedding servers through is built into the WebView, so there is no plugin to install on the server. **Qdrant** is the recommended database for your memories; **Standard**, TauriTavern's own vector storage, also works without a server. A new install ships with **Qdrant** selected, so switch to **Standard** on the **Core** page if you want to try VectTauri first without installing Qdrant.

Why a transport at all? The page can't talk to Qdrant by itself, and some embedding servers can't be reached from the page either. In VectTauri the transport that does that talking ships with the extension and serves those routes inside the WebView. It's the waiter between your table and the kitchen, and it comes with the table.

Not sure what belongs in memory in the first place? [Types of memory](types-of-memory.md) lays out the 4 kinds a story needs, and what keeps each one.

## What's on this page

- [1. Pick where Qdrant runs](#1-pick-where-qdrant-runs)
- [2. Install the extension](#2-install-the-extension)
- [What you get without Qdrant](#what-you-get-without-qdrant)
- [Updates](#updates)

## 1. Pick where Qdrant runs

You have 2 choices, and both are free.

**Qdrant Cloud** is the easiest. Register at [qdrant.tech](https://qdrant.tech/), and the free cluster gives you 4 GB of storage, which fits 100,000+ messages. After you register, you get an **API URL** and an **API key**. You paste both into VectTauri's **Core** page, under **Vector backend**, with **Use Qdrant Cloud** on. No server to look after.

**Qdrant on your own computer** is faster, since nothing goes over the internet. It runs in Docker, and [Qdrant on your own computer](qdrant-local.md) walks through it on Windows, Linux and macOS.

You can skip Qdrant and use the **Standard** backend, which is TauriTavern's own vector storage. But StoryArc, LoreBase, Entity-Lore and Agent Mode all need Qdrant, and the search is way better on it. [The search](../features/search.md) explains why.

Standard is the simplest place to start: select it on the **Core** page under **Vector backend**, and nothing else needs to run. If you switch to Qdrant later, vectorize your chats again for the new backend.

## 2. Install the extension

1. Open TauriTavern.
2. Open the **Extensions** panel, the puzzle piece icon.
3. Press **Install Extension**.
4. Paste this URL, and press **Install**:

   ```
   https://github.com/Samsli69/VectTauri.git
   ```

That's it. TauriTavern downloads VectTauri and turns it on.

Use the `.git` URL exactly as above. A GitHub page URL (`.../tree/main`) or an old extension folder can leave an install with no `index.js`, and the WebView then receives HTML instead of JavaScript. If you already have an old copy, disable and delete it, check that the installed folder holds `manifest.json`, `index.js` and `vecttauri.css`, and install again from the `.git` URL.

## What you get without Qdrant

On the Standard backend, the search, the injection, Summarizer Injection and the Database Browser all work. The Similharity transport is built into the WebView, so there is nothing to install on the server and no plugin to compare against. Here's what changes:

| Feature | Standard | Qdrant, cloud or local |
| --- | --- | --- |
| Event importance | Stored, not used to rank | Stored and used to rank |
| StoryArc, LoreBase, Entity-Lore, Agent Mode | No | Yes |
| Search path | A1 or A2 | A3, the best one |
| A long story | Gets worse as it grows | Stays fast at 10,000+ messages |

So if you want the good stuff, Qdrant it is.

## Updates

**The extension** updates itself. Its manifest has `auto_update: true`, so TauriTavern checks for updates and applies them. You can also press **Check for Updates** in the Extensions panel.

An update replaces the extension's code only. Your settings live in TauriTavern's extension store, and your memories live in their collections, so nothing is lost.

Next: [First setup](first-setup.md).

[Back to the README](../../README.md)
