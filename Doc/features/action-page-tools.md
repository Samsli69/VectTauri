# Tools on the Action page

The **Action** page groups the tools that let you look inside VectTauri: what it stored, what it cleans out of your messages, what it would put in the prompt, how well retrieval finds what it should, and what its embedding calls cost in requests and tokens. This page covers the Database Browser, Text Cleaning, Query Tester, Recall Lab, the **Embedding calls & cache** card in Backend health, the **Memory budget (bytes)** card in Context, and Summarizer preview. **Diagnostics** (Checks, Backend health, Context) has its own section in the [README](../../README.md#page-action).

## What's on this page

- [Database Browser](#database-browser)
- [Text Cleaning](#text-cleaning)
- [Query Tester](#query-tester)
- [Recall Lab](#recall-lab)
- [Embedding calls & cache](#embedding-calls--cache)
- [Memory budget (bytes)](#memory-budget-bytes)
- [Summarizer preview](#summarizer-preview)

## Database Browser

The **Database Browser** shows everything VectTauri stored: the collection of every chat, and every lorebook you use with LoreBase. Press **Open browser** on the **Memory** card.

From there you can pause, rename, lock, export, import and delete a collection, and **View chunks** shows its events, where you can fix or delete any one of them. Opening an event also shows its **Event ID** beside its **Point hash** and a **Source** button, which opens the chat messages it was read from, or says honestly why they cannot be shown (verified, changed, moved, missing, positions only or no source); the same view opens from **Where were we?**. Each chat's StoryArc links export to a file and import back, so you never pay to link the same chat twice. Its **Search** page looks through every collection at once, and **Size Inspector** finds entries big enough to bloat the prompt.

If an end-of-chat purge was refused because the kept story moved or a summary replaced messages, the Chunk Visualizer shows a warning at the top of the collection with the number of kept events, and marks the kept rows with the **Kept after deleted end** pill (the row's `event_id`, else its stored hash; at most 50 keys are listed while `eventCount` counts every kept event). Deleting those rows shrinks the refusal; once none is left, the warning goes and the next auto-sync check re-reads the collection instead of remembering the refusal. The refusal lives in memory only: it is lost on reload, and events with neither an ID nor a hash cannot be marked.

[Vectorizing a chat](vectorizing.md#collections-and-which-ones-a-chat-reads) explains which collections a chat reads.

## Text Cleaning

**Text Cleaning** strips the junk out of every message before VectTauri reads it: HTML formatting, the AI's thinking, and game-system blocks like MVU's status panels. Press **Edit patterns** on the **Memory** card.

The default preset, **MVU**, already strips all of that, and VectTauri updates add new MVU tags to it. If your cards put other junk in their replies, pick **Custom**, tick the built-in patterns you want, and add your own. **Test a pattern** tries one on sample text first, and **Import and export** saves your whole setup to 1 file.

## Query Tester

The **Query Tester** answers "what would VectTauri remember if I said this?". Press **Test a query** on the **Checks** card, type a message, and press **Run retrieval**.

It runs the same search a reply runs, with your settings and collections, and shows the block of events it would put in the prompt. If StoryArc picked them, it names the rule it used. If it finds nothing, it tells you why, like no collection being locked to this chat. It gets the same time as a reply's search, too: past it, it stops and names the step that was still running, and what to change.

Nothing goes into your chat or your prompt. But it's the real search, so it makes the same model calls a reply does: your embedding model, and StoryArc or Agent Mode when one is on.

## Recall Lab

**Recall Lab** measures retrieval against a set of questions you write down: each question carries the event IDs that should come back, optional IDs that must not come back (contamination) and optional outdated IDs that must not come back (false supersession). Press **Open Recall Lab** on the **Checks** card, paste or load a dataset JSON, optionally add profile B overrides, and press **Run**.

Each question runs the real EventBase reply search as a dry run, with Agent Mode and Story Arc forced off, and nothing is written to EventBase or Qdrant or injected into the prompt. Query embeddings may be sent to your provider and billed. The dialog shows Recall@K, recallAll, MRR, nDCG@K, contamination, false supersession, failed questions and block bytes, per-question rows and an A/B comparison; **Export report** downloads the report JSON. A dataset needs an open chat with a non-paused EventBase collection in use.

The schema, the metric definitions, the A/B outcome rules, the RP fixture (42 questions over 34 events) and the v0 limits are in [Recall Lab](recall-lab.md).

## Embedding calls & cache

**Embedding calls & cache** is the card in **Diagnostics → Backend health** (press **Backend health** on the **Checks** card). It shows, since load or **Reset counters**:

- **Provider requests**: requests, texts sent, failures, average and last duration, reported prompt and total tokens, calls with and without a token report, and the detail by source;
- **Exact embedding cache**: texts requested, hits, shared in-flight, misses (new flights), bypassed (no digest), evictions, entries / max, and in flight.

The card is redrawn with Backend health every 5 seconds; **Reset counters** zeroes both sets of counters without probing the backend and without dropping cached vectors.

Tokens come only from provider usage (`usage.prompt_tokens`/`input_tokens`, `usage.total_tokens`, Ollama's `prompt_eval_count`, or a plugin `usage` field); they are never estimated from text. A cache hit makes no request and reports no tokens, and a call without a usable report is counted in **Calls without token report** (`tokenReports + tokensUnknown = calls`).

Limits: the counters are session-only (not persisted); there is no tariff or USD cost (embeddings sit outside the spending ledger and **Model usage**); tokens are only what the provider or plugin reports, and calls without a report stay unknown; embeddings made on the host side are excluded (Standard with a hosted embedding, host/plugin insertions); outside TauriTavern one plugin `batch-embeddings` call counts as one HTTP request, whatever the number of texts; the TauriTavern double-count guard (the outer plugin report is ignored while the WebView shim counts the real request) has not been validated on a real host; and no text, prompt, URL, model, key or error message is kept.

## Memory budget (bytes)

**Memory budget (bytes)** is the card in **Diagnostics → Context**, shown after **Scene memory budget** when a memory budget applied to the last reply (absent otherwise). It reports the real UTF-8 bytes from `contextReport().memoryBudget`: actual total vs budget total and overage, the source (`scene-profile`, `scene-split`, `scene`, `shared`, `adaptive`, `none`), and for EventBase / StoryArc, Recent memory, Core Facts, Story State and LoreBase picks the real bytes against their cap or target, dropped blocks, and protected minima that passed a target. A pill summarises **Within budget**, **N blocks over**, **N B over total** or **No budget applied**. The same figures are logged as `[MemoryBudget]` lifecycle lines, with per-block trims logged by StoryArc, Core Facts, Story State, Summarizer and EventBase. No USD cost is shown.

Limits: protected minima (first EventBase event, StoryArc header and first event line, newest recap memory, first LoreBase pick) stay whole even past a cap or the total — counted and logged, not an absolute hard cap; EventBase bytes include framing, RAG context and XML tags while the cap targets the body; a strong-match bonus can pass the total; LoreBase has no dropped counter; the figures are a snapshot taken before lore compression; and no real TauriTavern/Qdrant run has validated the bounds.

## Summarizer preview

**Summarizer preview** shows the exact block of newest events that [Summarizer Injection](recent-memory.md#summarizer-injection) would put in the prompt this turn, without putting it in. Press **Preview block** on the **Checks** card.

It works even while Summarizer Injection is off, so you can see what it would add before you turn it on.

[Back to the README](../../README.md)
