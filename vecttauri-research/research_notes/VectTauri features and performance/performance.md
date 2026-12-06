# Performance and Systems: Browser Embeddings + Qdrant Hybrid Search (2024–2026)

*Scope: measurable performance levers for a WebView that embeds text, stores dense + sparse vectors in Qdrant, fuses with native RRF, and optionally reranks. Tags used below: **[measured]** (numbers from a run with stated hardware/dataset), **[vendor claim]** (published by the vendor, methodology not independently checked), **[spec/docs]** (documented configuration/limit, not a benchmark), **[arithmetic]** (derived here from cited numbers), **[inference]** (reasoning, not measured). Every number has a URL; where I could not verify a number I say so in Gaps rather than guess.*

---

## 1. Which multilingual embedding models are worth using in 2026, at what dimension and cost, and is Matryoshka truncation worth it?

### Takeaway
For a local/self-hosted Qdrant in a desktop app, the practical shortlist is **bge-m3 (1024d, dense+sparse+ColBERT in one model, 8192 tokens)**, **Qwen3-Embedding-0.6B (1024d, MRL to 32, 32K ctx, best quality-per-parameter of the 2025–26 open releases)** and **gte-multilingual-base (768d, 305M params, also emits sparse weights)**. The 4B/8B Qwen3 models buy +5 to +6 MTEB-multilingual points over the 0.6B at 7–13x the parameters, which is the wrong trade for per-event embedding in an extension. Matryoshka is worth it mainly as an **index-time storage decision plus a two-stage query** (small-dim prefetch, full-dim rescore), not as a free lunch: published quality-vs-truncation numbers for these specific models are thin, so it must be measured on your own labelled queries.

### Cited Findings

**Model specs and quality**

- bge-m3: 1024 dimensions, 8192-token input, 100+ working languages, and it produces dense, sparse (lexical) and ColBERT multi-vector representations from one forward pass — [BAAI/bge-m3 model card](https://huggingface.co/BAAI/bge-m3); paper [arXiv:2402.03216](https://arxiv.org/abs/2402.03216).
- bge-m3 scores **59.56** mean(task) on MTEB multilingual in the Qwen3 comparison table (0.6B params class) — [Qwen3-Embedding-0.6B card](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B).
- Qwen3-Embedding sizes and dimensions: **0.6B → 1024d, 4B → 2560d, 8B → 4096d**, all 32K context, all MRL-capable (0.6B supports 32–1024 output dims), 100+ languages, instruction-aware — [Qwen3-Embedding-0.6B card](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B).
- Qwen3-Embedding MTEB multilingual mean(task): **64.33 (0.6B), 69.45 (4B), 70.58 (8B)**; MTEB Eng v2: **70.70 / 74.60 / 75.22**; C-MTEB: **66.33 / 72.27 / 73.84** — [Qwen3-Embedding-0.6B card](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B). These are model-card claims evaluated by the authors, not an independent harness.
- For scale: text-embedding-3-large is listed at **58.93** MTEB multilingual and Cohere embed-multilingual-v3.0 at **61.12** in the same table — [Qwen3-Embedding-0.6B card](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B).
- Adding the query instruction is worth **~1–5%** retrieval quality on Qwen3 embedding models ("using instructions typically yields an improvement of 1% to 5%"; omitting it on the query side drops retrieval by ~1–5%) — [Qwen3-Embedding-0.6B card](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B). This is a cheap, measurable lever: A/B the instruction prefix.
- jina-embeddings-v3: 8192-token context, Matryoshka dims **32/64/128/256/512/768/1024**, five task LoRA adapters (`retrieval.query`, `retrieval.passage`, `separation`, `classification`, `text-matching`), tuned on 30 languages, **CC BY-NC 4.0** (non-commercial without a licence) — [jina-embeddings-v3 card](https://huggingface.co/jinaai/jina-embeddings-v3); paper [arXiv:2409.10173](https://arxiv.org/abs/2409.10173).
- jina-v3 had a real MRL bug: truncation was applied **after** normalization, producing non-normalized truncated vectors; fixed, with a pinned `code_revision` for reproducing old embeddings — [jina-embeddings-v3 card](https://huggingface.co/jinaai/jina-embeddings-v3). Practical rule: truncate first, then L2-normalize (or renormalize after truncation).
- gte-multilingual-base: **305M params, 768d, 8192 tokens, 70+ languages**, elastic dense output **128–768 dims**, and it also emits sparse token weights — [gte-multilingual-base card](https://huggingface.co/Alibaba-NLP/gte-multilingual-base); paper [arXiv:2407.19669](https://arxiv.org/pdf/2407.19669). The card claims a "10x increase in inference speed" versus decoder-only LLM embedders of similar quality — **[vendor claim]**, no hardware or batch stated.
- nomic-embed-text-v1.5: **768d, 8192 tokens, 137M params, MRL 64–768** — [nomic-embed-text-v1.5 card](https://huggingface.co/nomic-ai/nomic-embed-text-v1.5).
- E5-mistral-7b-instruct: **4096d, 4096-token context, 7B params** — [e5-mistral-7b-instruct card](https://huggingface.co/intfloat/e5-mistral-7b-instruct). At 4096d it is 16 KiB/vector in f32 (see sizing arithmetic below); it is a server-class model, not a WebView model.
- OpenAI text-embedding-3-small: 1536d default, MIRACL 44.0 vs 31.4 for ada-002, MTEB 62.3 vs 61.0; text-embedding-3-large: up to 3072d, MIRACL 54.9, MTEB 64.6 — [OpenAI announcement](https://openai.com/index/new-embedding-models-and-api-updates/).

**Cost**

- text-embedding-3-small is **$0.00002 per 1K tokens = $0.02 per 1M tokens** (a 5x cut from ada-002's $0.0001/1K) — [OpenAI announcement](https://openai.com/index/new-embedding-models-and-api-updates/).
- **[arithmetic]** At $0.02/1M tokens: 1M texts × 300 tokens = 300M tokens = **$6.00 per million texts**; at 150 tokens/text it is **$3.00**; at 800 tokens/text (long roleplay events) it is **$16.00**. A 100k-event collection at 300 tokens/text is **30M tokens ≈ $0.60** to re-embed end-to-end. Token cost is therefore not the constraint for this workload; engineering and re-index time are.
- **[arithmetic]** Self-hosted per-million-text cost is (GPU-seconds × GPU $/s) and does not scale with input tokens the way APIs do; the model card gives no throughput, so no defensible $/1M figure exists without measuring your hardware (see Gaps).
- Matryoshka is explicitly a cost lever for OpenAI: 3-large shortened to **256 dims** still beats unshortened ada-002 (1536d) on MTEB — **[vendor claim]** — [OpenAI announcement](https://openai.com/index/new-embedding-models-and-api-updates/). Vector bytes scale linearly with dimension: 1024d f32 = 4 KiB/vector → 100k events = **410 MB**; 1536d = 6 KiB → **614 MB**; 4096d = 16 KiB → **1.64 GB** **[arithmetic]**.

**Matryoshka mechanics in Qdrant**

- Qdrant Cloud Inference accepts an `mrl` option per vector, so one inference request can populate a full-size and a reduced-size named vector; the documented pattern is **prefetch 1000 candidates with the 64-dim vector, then rescore with the full-size vector** — [Qdrant Matryoshka docs](https://qdrant.tech/documentation/inference/matryoshka-models/).
- MRL is the method behind this: Matryoshka Representation Learning trains nested representations so prefixes of the vector remain usable — [arXiv:2205.13147](https://arxiv.org/abs/2205.13147).

**Embedding-model migration**

- Qdrant documents a dedicated migration procedure (new collection, dual-write/backfill, alias switch) because changing the model changes the vector space and usually the dimension — [Qdrant embedding model migration](https://qdrant.tech/documentation/tutorials-operations/embedding-model-migration/). Re-embedding is mandatory; there is no in-place "reinterpret" of old vectors.

### Inferences

- For a roleplay/memory extension where each event is short-to-medium and multilingual (EN/JA/ZH/KO), **1024d is the sweet spot**: bge-m3 and Qwen3-0.6B are both 4 KiB/vector and both multilingual-strong, while 2560d/4096d models multiply RAM and HNSW build time for a gain that mostly shows up on long-document or code retrieval.
- bge-m3 is the only shortlisted model that gives you **dense + sparse + ColBERT from one model**, which would let VectTauri delete its hand-rolled tokenizer/hashing sparse encoder and its IDF-drift problems (see §3). The trade is a 568M-parameter XLM-R backbone versus a 22M-parameter MiniLM-class model, i.e. ~25x the compute per text.
- Matryoshka's best use here is **not** shrinking the stored vector to 256d. It is storing full-size for quality and using a 128–256d copy purely as a cheap first-stage prefetch when the collection grows past what fits comfortably in RAM. At 100k events, a 1024d f32 collection is ~410 MB and fits in RAM on a desktop; at that size MRL's latency benefit is small and its quality loss is uncompensated.
- Re-embedding a 100k-event collection is sub-$1 of API tokens at 3-small prices, so the decision to change models should be driven by quality and privacy, not token cost. The real costs are (a) rebuilding the HNSW/quantized index, (b) dual storage during migration, and (c) re-tuning RRF weights because rank distributions shift.

### Gaps

- **No independent, roleplay/conversational MTEB-style benchmark** for these models was found. MTEB multilingual and C-MTEB are the closest proxies and are author-reported on the model cards.
- **No measured MRL quality/latency curve for bge-m3 or Qwen3 on Qdrant** was found; Qdrant documents the mechanism and OpenAI claims 256d 3-large > 1536d ada-002, but no per-model recall-vs-dimension table for a local collection.
- **text-embedding-3-large's current price ($0.13/1M tokens as commonly quoted) could not be verified from a primary page in this session** — the OpenAI pricing page returned no pricing table, and the 2024 announcement states only the 3-small price. Treat 3-large $/1M as unverified.
- **No measured throughput (texts/s) for bge-m3 / Qwen3-0.6B on consumer hardware** (CPU, Apple Silicon, RTX 3050-class) was found, so self-hosted $/1M texts cannot be computed from sources. Measure `usage.prompt_tokens` and wall time on the target machine.

---

## 2. Embedding efficiency: batching, async endpoints, caches, and the true cost of a model change

### Takeaway
The three levers that actually move embedding cost/latency here are (1) **never embed the same text twice** — an exact, content-addressed cache keyed by `(model, dim, normalized-text-hash)` is risk-free and pays for itself on retries and edits; (2) **instrument real token counts** (`usage.prompt_tokens` is returned by OpenAI-compatible endpoints) instead of estimating from characters; (3) **use the batch/async endpoint only for backfill**, never for interactive query embedding. Semantic caching is the weakest lever: published hit rates are modest and a false hit silently injects the wrong memory.

### Cited Findings

- OpenAI's Embeddings endpoint returns token usage per request (`usage.prompt_tokens` / `total_tokens`) — [OpenAI embeddings API reference](https://platform.openai.com/docs/api-reference/embeddings). **[spec/docs]** This is the only reliable way to convert "characters" into "dollars" for a mixed EN/JA/ZH/KO corpus, where characters-per-token varies by ~3x.
- OpenAI's Batch API is designed for asynchronous bulk jobs at a discount with a completion window measured in hours, not for interactive embedding — [OpenAI Batch API guide](https://platform.openai.com/docs/guides/batch). **[vendor claim/docs]** Use it for re-embedding a collection, not for a new chat event.
- GPTCache (semantic cache for LLM apps) reports **2–10x faster responses when the cache is hit** and documents that cache effectiveness is bounded by embedding-based similarity, not exact match — [GPTCache paper, OpenReview](https://openreview.net/forum?id=ivwM8NwM4Z). **[peer-reviewed-ish, system paper]**
- A 2026 practitioner analysis reports **production semantic caches hitting 20–45% of traffic**, and notes that a hit rate is meaningless without a correctness rate — [tianpan.co, Apr 2026](https://tianpan.co/blog/2026/04/09/semantic-caching-llm-production). **[non-peer-reviewed blog]** Treat as directional only.
- The GPTCache authors themselves are reported as finding hit rates "don't exceed 90% with current embeddings" and that rerankers did not reliably separate true from false hits — [r/Rag discussion citing GPTCache](https://reddit.com/r/Rag/comments/1wr76rc/i_built_a_semantic_cache_for_llm_calls_measured). **[community, second-hand]** — flag as weak evidence.
- Qdrant's upsert path has a **32 MB request payload limit**; batching uploads to stay under it is documented practice, and VectTauri already uses 100-point upload batches for this reason — [Qdrant bulk upload docs](https://qdrant.tech/documentation/manage-data/bulk-upload/); repo constant `BATCH_SIZE = 100` in `src/features/vector-backend/qdrant.js`.
- Qdrant documents that changing embedding model requires a full re-embed and a new collection/alias switch — [Qdrant embedding model migration](https://qdrant.tech/documentation/tutorials-operations/embedding-model-migration/).

### Inferences

- **Exact cache is strictly better than semantic cache for this workload.** Event text is the cache key; if the text is unchanged, the vector is bit-identical. Cost: one hash + a map lookup. It also fixes a concrete bug class in VectTauri: the "hedge that resends a slow call once" currently pays for the embedding twice on every hedge; an in-flight promise map (single-flight) collapses the retry into the original request.
- **Semantic caching is dangerous for roleplay memory.** The failure mode is not a wasted call, it is injecting a memory that is semantically close but factually wrong (a different character's action, an earlier scene). A 20–45% hit rate with even a 5% false-hit rate is a net quality loss for a memory system. If used at all, restrict it to *query* embeddings with a very high cosine threshold and a reranker/LLM check, and never to stored event vectors.
- **Batching above 32 has diminishing returns for ingestion and no effect on query latency.** For a desktop app writing a handful of events per turn, the dominant cost is the HTTP round trip and the model's fixed overhead, not the batch size. Batch 32 is reasonable; raising it to 128 mainly helps bulk import/backfill.
- **Measure tokens, not characters.** VectTauri's "Max size" is a character cap on the *injected block*, which is the right control for prompt size, but it is a poor proxy for embedding cost. Log `usage.prompt_tokens / batch_size` per language to get a real tokens-per-event figure; that number turns every cost estimate in this document into a measured one.
- **[arithmetic]** Full re-embed of 100k events at 300 tokens each = 30M tokens. At $0.02/1M that is $0.60; at a hypothetical $0.13/1M it is $3.90. Even at 3x the token estimate, a model migration is a coffee, not a budget item. Budget for the index rebuild and the dual-write window instead.

### Gaps

- **No measured cache hit rate for a chat/roleplay memory workload** was found. Hit rate depends entirely on how often events are edited or re-summarized; VectTauri can measure it directly by counting cache hits / total embed requests per session.
- **No measured cost of a Qdrant index rebuild at 100k–1M vectors on consumer hardware** was found (HNSW `ef_construct` and quantization each force a rebuild). This is the real migration cost and it is unquantified in public sources.
- **Batch API discount percentage and max request size were not verified from a fetched page** in this session; the guide URL is cited but the exact figures are omitted rather than guessed.

---

## 3. Qdrant index and search tuning: quantization, HNSW, payloads, multivectors, and sparse-vs-server-BM25

### Takeaway
Quantization is the highest-leverage, lowest-risk tuning knob: **int8 scalar (4x) costs ~0 recall** in Qdrant's own hybrid test (fused nDCG@10 moved ≤0.0001), and **TurboQuant 4-bit (8x)** is within ~1–2 points of SQ on most datasets; 1-bit/2-bit binary is only safe at high dimension with rescoring. HNSW `ef` saturates early (recall 0.999 at `ef=128` on a 5k collection) — raising it past saturation is pure latency. The biggest *architectural* lever is **Qdrant 1.20's BM25 on a full-text payload index**, which removes the browser sparse encoder, the hashed indices, and the client/server IDF mismatch entirely.

### Cited Findings

**Quantization**

- Qdrant supports four quantization families: TurboQuant (4x–32x), scalar int8 (4x), binary 1/1.5/2-bit (16x–32x), product quantization (up to 64x) — [Qdrant quantization docs](https://qdrant.tech/documentation/manage-data/quantization/).
- Scalar quantization error is "usually less than 1%" and int8 comparison is SIMD-accelerated — [Qdrant quantization docs](https://qdrant.tech/documentation/manage-data/quantization/).
- Binary quantization achieves up to **40x speedup** and 32x compression, but needs high-dimensional, centered embeddings; Qdrant's documented recall with rescoring: 3-large 3072d **0.9966** (3x oversampling), 3-large 1536d **0.9826**, 3-small 1536d **0.9847**, ada-002 1536d **0.98 recall@100** with 4x oversampling — [Qdrant quantization docs](https://qdrant.tech/documentation/manage-data/quantization/). **[measured by Qdrant]** on DBpedia 1M/100k.
- The 2024 binary sweep (DBpedia 100k, 100 queries, text-embedding-3): **without rescoring, 3-large 3072d scores 76–77% accuracy, 3-small 512d 53–55%**; with rescoring, **97–99%** and **71–91%** respectively — [Qdrant quantization docs](https://qdrant.tech/documentation/manage-data/quantization/). **[measured]** This is the single clearest "binary quantization is not free" datum: at 512d, binary without rescoring loses half the results.
- TurboQuant (Qdrant 1.18+) adds a random rotation before quantization, with per-segment anisotropy calibration and length renormalization borrowed from RaBitQ — [Qdrant TurboQuant article](https://qdrant.tech/articles/turboquant-quantization/); papers [TurboQuant arXiv:2504.19874](https://arxiv.org/abs/2504.19874), [RaBitQ arXiv:2405.12497](https://arxiv.org/abs/2405.12497).
- TurboQuant recall, HNSW `m=16, ef_construct=128`, 10 datasets: **TQ 4-bit (8x) is within ~1–2 pp of SQ (4x) on most datasets and beats SQ on 3 of 10**; **TQ 2-bit beats BQ 2-bit by 9–24 pp at the same 16x**; **TQ 1-bit beats 1-bit BQ/asymmetric BQ on every dataset** — [Qdrant TurboQuant article](https://qdrant.tech/articles/turboquant-quantization/). **[measured]** Concrete row (Cohere multilingual-v3, 1024d): f32 **0.9446**, SQ **0.9014**, TQ 4-bit **0.9271**, TQ 2-bit **0.8303**, TQ 1-bit **0.6300** — so 32x compression destroys recall on 1024d multilingual embeddings.
- Qdrant 1.20 adds quantization-native datatypes: `turbo16` (16-bit, half of f32) matches f32 recall@10 within **0.001** on 12 datasets, and is 0.81x (x86) / 0.83x (ARM) the latency of `float16`; `turbo8` (8-bit) is 1.1–2.4x faster than `float16` across 11 datasets and beats scalar quantization on **10 of 11** datasets at similar latency while storing ~1/5 the bytes — [Qdrant 1.20 release blog](https://qdrant.tech/blog/qdrant-1.20.x/); [Qdrant 1.20 performance blog](https://qdrant.tech/blog/qdrant-1.20-performance/). **[measured by Qdrant]** HNSW `m=16, ef_construct=100`, `hnsw_ef=128`, x86.
- On 100k × 1536d: f32 585 MB, turbo16 293 MB, turbo8 147 MB, with recall@100 **94.8 / 95.0 / 95.4** — [Qdrant 1.20 performance blog](https://qdrant.tech/blog/qdrant-1.20-performance/). **[measured]** Note recall *rose* slightly with compression, i.e. within noise.

**HNSW and candidate depth**

- Qdrant's defaults are `m=16`, `ef_construct=100`; `m` controls graph degree, `ef_construct` the construction beam, and both require a rebuild to change — [Qdrant indexing docs](https://qdrant.tech/documentation/manage-data/indexing/).
- On a 5,183-document SciFact collection, 50 queries: recall vs exact was **0.986 @ ef=16, 0.993 @ 64, 0.999 @ 128, 1.000 @ 256**, with client-timed latency **1.98 → 2.18 → 2.45 ms** — [Qdrant candidate depth](https://qdrant.tech/documentation/search-tuning/candidate-depth/). **[measured]**
- Raising `hnsw_ef` through 16/64/128/512 at depth 200 moved fused nDCG@10 by **at most 0.0022** and relevant-document recall by **at most 0.0040**, while median latency rose **4–49%** across five hybrid requests — [Qdrant candidate depth](https://qdrant.tech/documentation/search-tuning/candidate-depth/). **[measured]** Five BEIR-style datasets, ≤100k docs.
- On the full 4,635,922-document DBPedia-entity collection, `ef=128` returned **0.957** of the exact top-10 — [Qdrant candidate depth](https://qdrant.tech/documentation/search-tuning/candidate-depth/). **[measured]** Larger corpora still lose ~4% of true neighbours at default ef.
- Raising prefetch `limit` from 10 to 500 increased median latency **37–43%** in single-shard tests, and the best-possible nDCG@10 gain from depth was **+0.103 to +0.282** across five datasets while the fused score moved only **+0.002 to +0.010** — [Qdrant candidate depth](https://qdrant.tech/documentation/search-tuning/candidate-depth/). **[measured]**
- Int8 scalar quantization on SciFact/DBPedia: dense top-10 agreement **0.984 without rescoring, 0.997–1.000 with rescoring**, and fused nDCG@10 change **−0.0001 to +0.0001** — [Qdrant candidate depth](https://qdrant.tech/documentation/search-tuning/candidate-depth/). **[measured]** This is the strongest evidence that SQ is free quality-wise.

**Payload cost**

- Payload indexes are persisted to disk and, by default, pinned in RAM; moving them to `cached`/`cold` "may require additional disk I/O" and affect latency — [Qdrant indexing docs](https://qdrant.tech/documentation/manage-data/indexing/).
- Per-element (nested) payload indexes made nested filters **7–38x faster** than index+payload-read on 100k points, even with all payloads in memory — [Qdrant 1.20 release blog](https://qdrant.tech/blog/qdrant-1.20.x/). **[measured]** On 1M arXiv papers, per-element indexes served up to **4x** the QPS of regular indexes — [Qdrant 1.20 performance blog](https://qdrant.tech/blog/qdrant-1.20-performance/). **[measured]**
- Rescoring against original vectors "reads the original vectors, which costs disk I/O when they are stored on disk" — [Qdrant quantization docs](https://qdrant.tech/documentation/manage-data/quantization/). **[spec/docs]** `on_disk_payload` trades RAM for disk reads — [Qdrant storage docs](https://qdrant.tech/documentation/manage-data/storage/).

**Sparse + IDF vs server-side BM25**

- Qdrant sparse vectors support a `modifier: "idf"` that applies inverse document frequency server-side using collection statistics; VectTauri's sparse encoder is explicitly built for this (`modifier: "idf"`) — [Qdrant sparse vector docs](https://qdrant.tech/documentation/search/text-search/sparse-vector-search/); repo `src/features/vector-backend/sparse-vector-encoder.js`.
- Qdrant 1.20 introduced **BM25 scoring directly on a full-text payload index**: no embeddings, no sparse vectors, and Qdrant derives document count, per-term document frequency and average document length from the shard's data — [Qdrant full-text search docs](https://qdrant.tech/documentation/search/text-search/full-text-search/); [Qdrant 1.20 release blog](https://qdrant.tech/blog/qdrant-1.20.x/).
- BM25 `k` (default 1.2) and `b` (default 0.75) are **per-query** parameters, so tuning does not rebuild the index — [Qdrant full-text search docs](https://qdrant.tech/documentation/search/text-search/full-text-search/).
- Full-text BM25 statistics are computed **per shard**, so the same document can score slightly differently by shard; deleted/updated points can leave stale statistics until the optimizer rebuilds segments — [Qdrant full-text search docs](https://qdrant.tech/documentation/search/text-search/full-text-search/). **[spec/docs]**
- Migration from sparse-vector BM25 is documented: create the full-text index with the same tokenizer/stemmer/stopwords, then replace sparse queries with `text` queries; `avg_len` is no longer supplied by the client — [Qdrant full-text search docs](https://qdrant.tech/documentation/search/text-search/full-text-search/).
- Default RRF in Qdrant uses **k=2** (per the docs' formula and example `{"rrf": {}}`); k became settable in 1.16, and **per-prefetch weights** arrived in 1.17 — [Qdrant hybrid queries docs](https://qdrant.tech/documentation/search/hybrid-queries/). Weighted RRF with weights `[3.0, 1.0]` makes a rank-3 result in the first list score like a rank-1 in the second — same source.
- DBSF (1.11+) normalizes each retriever's scores by its own 3-sigma distribution before summing, and "neither dominates" tuned weighted RRF in general — [Qdrant hybrid queries docs](https://qdrant.tech/documentation/search/hybrid-queries/).

**Multivectors / late interaction**

- Qdrant stores multivectors and performs late-interaction (ColBERT-style) rescoring inside the query; storage grows to a vector per token, and compressed multivectors (Turbo4) are documented as a way to contain that — [Qdrant multivector tutorial](https://qdrant.tech/documentation/tutorials-search-engineering/using-multivector-representations/).
- Late interaction is the recommended fallback when a cross-encoder is too slow: document vectors are built at ingest, only the query goes through the model per request, and rescoring runs inside Qdrant — [Qdrant "When is a reranker worth it"](https://qdrant.tech/documentation/search-tuning/when-a-reranker-is-worth-it/).
- bge-m3 can emit ColBERT vectors at ingest, so one model can feed dense + sparse + late-interaction without a second model — [BAAI/bge-m3 card](https://huggingface.co/BAAI/bge-m3).

### Inferences

- **VectTauri's RRF k=60 differs from Qdrant's default k=2, and this is a real ranking lever.** With k=2, the top of each list dominates (rank 0 = 1/2, rank 1 = 1/3); with k=60, ranks 0–10 contribute 1/60…1/70, so *agreement across lists* matters more than *being first in one list*. For a memory system where dense is strong and sparse is noisy, k=2 (or weighted RRF with dense > sparse) will usually beat k=60. This is cheap to A/B: it is a single request field.
- **Because RRF is rank-only, the IDF-vs-client-BM25 debate does not affect fusion at all** — it only changes the ordering *within* the sparse list. That limits the damage from VectTauri's client-side IDF approximation, but it also means effort spent perfecting IDF is wasted unless the sparse list's top-20 changes. If you switch to DBSF (score-based), IDF calibration suddenly matters a lot, because unnormalized BM25 magnitudes will dominate the fusion.
- **Server-side BM25 (1.20) is the single biggest simplification available.** It removes: the browser tokenizer (and its five CJK variants), hashed sparse indices, the sparse vector field in every point, client IDF bookkeeping, and the tokenizer-lock/versioning hazard. The costs are: the full-text index is another payload index (RAM), BM25 stats are per-shard and can be stale after deletes, and Qdrant's tokenizer must reproduce your CJK segmentation. For a Japanese/Chinese/Korean corpus, verify that Qdrant's tokenizer options match `Intl.Segmenter`/Jieba behaviour before committing; otherwise keep the sparse-vector path for CJK and use full-text BM25 for space-delimited languages.
- **Payload reads are the hidden cost in the injection path.** If each query fetches full event text for 20–50 points, that is 20–50 payload reads plus the JSON transfer, and VectTauri's character cap only truncates *after* transfer. Use a payload selector (`with_payload: ["text"]`), keep the injected text in a separate small field, and consider `on_disk_payload` only if the collection no longer fits in RAM — otherwise payload-in-RAM is the faster default.
- **At VectTauri's scale (tens of thousands of events), quantization is optional and HNSW ef tuning is nearly irrelevant.** 100k × 1024d f32 is ~410 MB; SQ brings it to ~102 MB with no measurable quality loss. The 4% top-10 loss at 4.6M docs does not apply at 100k. Spend the effort on fusion weights and candidate depth instead.
- **Multivectors are a poor fit for a per-event memory store.** One vector per token multiplies storage by ~20–50x for short events, and the benefit (token-level matching) is what the sparse/BM25 channel already provides. Late interaction becomes interesting only if VectTauri later indexes long documents (lore bibles, session summaries).

### Gaps

- **No measurement of Qdrant's full-text tokenizer on CJK** (whether `multilingual`/ICU segmentation matches Intl.Segmenter/Jieba/TinySegmenter) was found. This is the gating question for replacing the browser sparse encoder.
- **No measured comparison of Qdrant server-side BM25 vs client sparse+IDF on the same corpus** was found; the 1.20 blog documents the mechanism and migration, not a quality delta.
- **No measured recall/latency for `on_disk_payload` at 100k-scale** was found; the docs only state the trade-off qualitatively.
- **TurboQuant recall numbers are Qdrant's own**, on BEIR-style public datasets, not on conversational/roleplay text; domain shift may change the 1–2 pp gap.

---

## 4. Reranking: is it worth it, what does it cost, and can it run in the browser?

### Takeaway
Reranking is worth it **only after fusion is tuned**, and only for corpora where the first stage buries relevant documents (code, entity-heavy text). On Qdrant's five-dataset study, the best cross-encoder beat **tuned** fusion by +0.135 nDCG@10 on CodeSearchNet and +0.115 on DBPedia, but **lost** on WANDS and failed held-out validation on SciFact/ArguAna. Cost is the killer for a browser extension: a MiniLM cross-encoder does **64–212 docs/s on 15 CPU threads**, i.e. **0.5–5 s per query at 100 candidates**, so realistic budgets are 10–25 candidates or a late-interaction reranker inside Qdrant.

### Cited Findings

- Qdrant measured the "headroom" a reranker could recover: at 200 candidates, the gap between the pipeline's nDCG@10 and a perfect ordering of the same candidates was **0.247 to 0.487** across five datasets — [Qdrant reranker study](https://qdrant.tech/documentation/search-tuning/when-a-reranker-is-worth-it/). **[measured]**
- Best-of-four cross-encoders vs **default RRF** and vs **tuned fusion**, nDCG@10, with split-half held-out validation: SciFact **+0.057 / +0.033** (held out 37%), ArguAna **+0.031 / +0.017** (2.5%), WANDS **+0.039 / −0.008** (0%), CodeSearchNet **+0.169 / +0.135** (100%), DBPedia-entity **+0.137 / +0.115** (100%) — [Qdrant reranker study](https://qdrant.tech/documentation/search-tuning/when-a-reranker-is-worth-it/). **[measured]** The held-out column is the decisive one: two of five "wins" did not survive resampling.
- The two confirmed wins came from `jina-reranker-v2-base-multilingual`, the only model with a 1024-token window trained on code; the 512-token MiniLM/bge models truncate and lose — [Qdrant reranker study](https://qdrant.tech/documentation/search-tuning/when-a-reranker-is-worth-it/). **[measured + model-card]**
- Candidate count: DBPedia reached **96% of its eventual gain by 50 candidates**; going to 200 quadrupled work for the last 4%. ArguAna turned a gain at 25 into a loss at 200 — [Qdrant reranker study](https://qdrant.tech/documentation/search-tuning/when-a-reranker-is-worth-it/). **[measured]**
- CPU throughput (Apple M5 Pro, 15 threads, FastEmbed 0.8.x, per model, document length explains the range): `ms-marco-MiniLM-L-6-v2` **64–212 docs/s (0.6–2.1 queries/s at 100 candidates)**; `MiniLM-L-12` **34–117**; `bge-reranker-base` **16–45**; `jina-reranker-v2` **<2 docs/s on CPU (<0.02 q/s)**, but **32–310 docs/s on GPU via PyTorch** — [Qdrant reranker study](https://qdrant.tech/documentation/search-tuning/when-a-reranker-is-worth-it/). **[measured]**
- A 10-candidate rerank test is **47–156 ms per query** with the smallest model on that CPU — [Qdrant reranker study](https://qdrant.tech/documentation/search-tuning/when-a-reranker-is-worth-it/). **[measured]**
- Rust cross-encoder inference (`cross-encode-rs`, ONNX Runtime) vs `fastembed`/`sentence-transformers`, MacBook M4 Max 14 cores, SciDocs reranking, ~30 pairs/request: MiniLM **1.1x faster at p50, 1.4x at p99** (p99 36 ms vs 49/51 ms); Jina **1.3–1.5x faster** (p50 131 ms vs 189/191 ms) — [Qdrant "Oxidizing cross-encoders"](https://qdrant.tech/blog/oxidizing-cross-encoders/). **[measured]** The lesson: the runtime (onnxruntime) dominates, not the language.
- Cross-encoder token cost grows with `candidates × (query_tokens + doc_tokens)`; Qdrant's guidance is to compare the 95th-percentile pair length with the model window before deploying, because longer pairs are truncated and scored on partial text — [Qdrant reranker study](https://qdrant.tech/documentation/search-tuning/when-a-reranker-is-worth-it/). **[spec/docs]**
- Qdrant supports late-interaction reranking inside the query (document vectors precomputed at ingest; only the query is encoded per request), and FastEmbed ships cross-encoder and ColBERT rerankers — [Qdrant reranker study](https://qdrant.tech/documentation/search-tuning/when-a-reranker-is-worth-it/); [FastEmbed rerankers](https://qdrant.tech/documentation/fastembed/fastembed-rerankers/).

### Inferences

- **For roleplay memory, the prior is that a reranker will behave like WANDS/ArguAna, not CodeSearchNet.** The confirmed wins are on corpora where exact lexical/entity evidence is decisive (code identifiers, entity names). Roleplay retrieval is fuzzy, subjective, and often has multiple acceptable answers, which is exactly the regime where the reranker's labels disagree with human judgement and gains fail to replicate.
- **Browser reranking at 100 candidates is not interactive.** Using the measured 12 ms/embedding for MiniLM-q8 on WASM as a floor, a cross-encoder pair costs roughly 2–4x an embedding (query+doc concatenation, same encoder), so 100 pairs ≈ 2.4–4.8 s before JS overhead **[inference from [browser benchmark](https://github.com/delcenjo/browser-runtimes-bench)]**. At 10 candidates it is ~240–480 ms, which is usable but still larger than the entire Qdrant query (~2 ms).
- **If reranking is wanted, prefer late interaction inside Qdrant or a Tauri-side ONNX session over WebView cross-encoders.** Qdrant does the rescoring server-side with precomputed document vectors, so per-query cost is one query encode plus an in-process dot-product sweep — no 20–100 forward passes in the WebView.
- **Reranking interacts badly with VectTauri's timeout budget.** A 1–5 s rerank will trip the user-set retrieval timeout and trigger the hedge, doubling work. Either rerank only when the candidate count is small (≤10) and the budget is generous, or make reranking a separate, explicitly-enabled mode with its own timeout.
- **The cheapest quality win is not a reranker; it is fusion tuning.** Qdrant's data shows tuned fusion beating every cross-encoder on WANDS, and the reranker's incremental gain over tuned fusion is smaller than its gain over default RRF on every dataset. VectTauri exposes fusion method, weights and k already — sweep those on 30–50 labelled queries first.

### Gaps

- **No public reranker benchmark on conversational/roleplay or character-memory data** was found. All cited gains are BEIR-style (SciFact, ArguAna, WANDS, CodeSearchNet, DBPedia). Any claim that "reranking improves roleplay memory by X" would be unsupported.
- **No measured browser cross-encoder latency** (transformers.js/ONNX Runtime Web) was found; the 2.4–4.8 s figure is an inference from embedding latency, not a measurement.
- **No measured nDCG gain from Qdrant's built-in rerank API vs an external reranker** was found. Qdrant documents the mechanism; the quality numbers above come from FastEmbed cross-encoders scored outside Qdrant.
- **Reranker API token pricing** (e.g., Cohere/Jina per-1k-search pricing) was not verified in this session; omitted rather than guessed.

---

## 5. In-browser vs sidecar vs host-native: what WebGPU/WASM/ONNX can actually do in 2026

### Takeaway
The 2024–25 "WebGPU is the fast path" narrative does **not** hold for small embedding models at batch 1. A 2026 browser benchmark on real hardware measured **WASM at 12.2 ms/call vs WebGPU at 173 ms/call** for quantized MiniLM, and WASM also won at batch 8 (81 vs 28 items/s). WebGPU only wins when the model is large enough or the batch deep enough to amortize per-dispatch overhead. For VectTauri this means: **keep short-text embedding on WASM (or a Rust/ONNX sidecar), not WebGPU**, and treat WebGPU as a batch-ingestion option at most.

### Cited Findings

- WebGPU global browser support was ~**70%** as of October 2024 (caniuse, cited by Hugging Face), with Firefox/Safari behind flags — [Transformers.js v3 announcement](https://huggingface.co/blog/transformersjs-v3). **[vendor claim / caniuse]**
- Transformers.js v3 added WebGPU via ONNX Runtime Web (`device: "webgpu"`) and claimed "**up to 100x faster than WASM**" — [Transformers.js v3 announcement](https://huggingface.co/blog/transformersjs-v3). **[vendor claim]** No model, batch size, or hardware attached to that multiplier.
- Measured counter-example (Chrome 150.0.7871.100, AMD Ryzen 7 7435HS, 15 GiB RAM, RTX 3050 Laptop, Ubuntu 24.04, 2026-07-12; `Xenova/all-MiniLM-L6-v2`, q8, `onnx/model_quantized.onnx` ~23 MB; 10 warmup + 50 measured calls, median of 3 fresh sessions): transformers.js **WASM 12.20 ms/call, 98.85 ms batch-8, 81 items/s, cold load 1048.6 ms** vs **WebGPU 173.45 ms/call, 287.05 ms batch-8, 28 items/s, cold load 1397.3 ms** — [browser-runtimes-bench](https://github.com/delcenjo/browser-runtimes-bench). **[measured]** Raw onnxruntime-web agrees (12.05 ms vs 158.10 ms).
- Same benchmark, isolated runtime overhead with byte-identical weights (139,712-param MLP): WASM **0.10 ms/call** vs WebGPU **4.50 ms/call** — a 45x WebGPU penalty from per-call dispatch/transfer on a tiny model — [browser-runtimes-bench](https://github.com/delcenjo/browser-runtimes-bench). **[measured]**
- Batch-8 narrows but does not flip the gap: MiniLM WASM **81 items/s** vs WebGPU **28 items/s**; the repo's conclusion is that nothing in its model sizes was large enough to make WebGPU win — [browser-runtimes-bench](https://github.com/delcenjo/browser-runtimes-bench). **[measured]**
- JS heap reported 29.4 MB (WASM) vs 9.6 MB (WebGPU) for the same model, but the author notes `performance.memory` undercounts WASM linear memory and GPU buffers, so this is not a memory-budget comparison — [browser-runtimes-bench](https://github.com/delcenjo/browser-runtimes-bench). **[measured, caveated]**
- An independent in-browser benchmark project reports the same direction on a different machine: WASM beat WebGPU by **~3.5x on init and ~9.6x on embed** for `Xenova/all-MiniLM-L6-v2` — [transformers.js issue #1750](https://github.com/huggingface/transformers.js/issues/1750). **[measured, single machine]** Its own caveat: methodology still under review.
- Quantized MiniLM q8 is ~23 MB; fp32 is ~90 MB — [browser-runtimes-bench](https://github.com/delcenjo/browser-runtimes-bench). **[spec]** Cold load of the q8 model from local disk was ~1.0–1.4 s (parse + session construction, network excluded).
- Transformers.js v3 exposes `dtype` options `fp32`, `fp16`, `q8`/`int8`/`uint8`, `q4`, `bnb4`, `q4f16`, and per-module dtype maps — [Transformers.js v3 announcement](https://huggingface.co/blog/transformersjs-v3). **[spec/docs]**
- ONNX Runtime is the shared engine under FastEmbed, sentence-transformers and Rust `ort`; rewriting the wrapper in Rust gave **1.1x (small model) to 1.4–1.5x (larger model)** at equal precision, not an order of magnitude — [Qdrant "Oxidizing cross-encoders"](https://qdrant.tech/blog/oxidizing-cross-encoders/). **[measured]**
- Qdrant ships an on-device story: **Qdrant Edge** runs an embedded shard locally with on-device FastEmbed embeddings and BM25, with data-sync patterns to a server — [Qdrant Edge on-device embeddings](https://qdrant.tech/documentation/edge/edge-fastembed-embeddings/); [Qdrant Edge BM25](https://qdrant.tech/documentation/edge/edge-bm25/). **[spec/docs]**

### Inferences

- **WASM is the correct default for VectTauri's query-time embedding** if it moves on-device: 12 ms for a 22M-param model, 1 s cold load, 23 MB download. WebGPU's 173 ms is 14x worse for the exact workload (single short query), and its cold load is also worse. WebGPU becomes interesting only for bulk re-embedding of thousands of events, where a deep batch could amortize dispatch — and even then the measured batch-8 result favours WASM.
- **Model size, not backend, is the first-order decision.** A 22M-param MiniLM-class model runs in ~12 ms on WASM; a 305M-param gte-base is ~14x the FLOPs, so expect ~150–200 ms/query on the same CPU **[inference, linear scaling assumption]**; a 0.6B Qwen3 embedder is ~27x and likely ~300–500 ms/query plus a much larger download. That is the real reason to keep a small model in the WebView and put the big multilingual model behind an API or a sidecar.
- **A Rust/Tauri sidecar is worth it for capability, not raw speed.** ONNX Runtime in Rust is ~1.1–1.5x faster than Python wrappers, but against WebView WASM the win is bigger because you escape the browser's single-threaded JS/WASM constraints, can use all cores, can use Metal/CUDA/CoreML execution providers, and can keep the model resident across window reloads. It also removes the 23–90 MB model from the WebView's memory and startup path.
- **Mixing host-native candle embeddings with cloud embeddings creates two incompatible vector spaces.** Vectors from different models are not comparable even at the same dimension. If the host already answers some routes with candle embeddings, those routes need their own collection (and their own RRF weights), or the host must use the identical model/weights/preprocessing as the WebView path. A dimension check alone will not catch a model mismatch; store `model_id` and `model_revision` in collection metadata and refuse to mix.
- **Qdrant Edge is the architecturally cleanest "local" option** if the goal is a self-contained desktop app: one embedded shard, on-device embeddings, on-device BM25, sync to cloud when available. It sidesteps the "local Qdrant server vs cloud Qdrant" split and the sparse-tokenizer duplication at the same time.

### Gaps

- **No measured latency for bge-m3, gte-multilingual-base, or Qwen3-Embedding in a browser** (WASM or WebGPU) was found. The 150–500 ms figures are linear-scaling inferences from a 22M-param measurement and should be validated before being used for a product decision.
- **No measured cold-load/memory for a 300M–600M-param ONNX model in a WebView** was found; 23 MB (MiniLM q8) is the only measured data point.
- **No head-to-head measurement of a Tauri/candle sidecar vs WebView WASM for embeddings** was found. The Rust-vs-Python reranker result is the closest analogue and it isolates the runtime, not the browser.
- **WebGPU support in the specific WebView engines VectTauri ships on** (WebKitGTK on Linux, WKWebView on macOS, WebView2 on Windows) was not verified; the 70% figure is browser-market, not WebView-market, and WebKitGTK's WebGPU status in particular is uncertain.

---

## Cross-cutting measurement plan (derived from the above, no new claims)

Ordered by expected effect per unit of effort, using only levers with cited evidence:

1. **Log `usage.prompt_tokens` per batch and per language** — turns every cost estimate into a measurement ([OpenAI API](https://platform.openai.com/docs/api-reference/embeddings)).
2. **Add an exact embedding cache + single-flight** keyed by `(model, dim, sha256(normalized text))` — removes duplicate spend from the hedge/retry path; no quality risk ([GPTCache](https://openreview.net/forum?id=ivwM8NwM4Z) for the general pattern).
3. **A/B RRF k = 2 vs 60 and dense/sparse weights on 30–50 labelled queries** — Qdrant's default is k=2 and weighted RRF exists since 1.17 ([hybrid queries docs](https://qdrant.tech/documentation/search/hybrid-queries/)); VectTauri currently hardcodes 60.
4. **Sweep prefetch `limit` 10/50/100/200 at fixed `hnsw_ef=128`** — measured headroom is 0.10–0.28 nDCG@10, latency cost 37–43% from 10→500 ([candidate depth](https://qdrant.tech/documentation/search-tuning/candidate-depth/)).
5. **Enable int8 scalar quantization** (4x, fused nDCG change ≤0.0001) or `turbo8`/`turbo16` datatypes (2x–4x, recall within 0.001 of f32) ([candidate depth](https://qdrant.tech/documentation/search-tuning/candidate-depth/); [1.20 blog](https://qdrant.tech/blog/qdrant-1.20.x/)).
6. **Test Qdrant 1.20 BM25-on-full-text-index for space-delimited languages**, keeping sparse vectors only for CJK if tokenization does not match ([full-text docs](https://qdrant.tech/documentation/search/text-search/full-text-search/)).
7. **Only then test reranking at 10 candidates**, with a held-out split, against tuned fusion ([reranker study](https://qdrant.tech/documentation/search-tuning/when-a-reranker-is-worth-it/)).
8. **If moving embedding on-device, benchmark WASM first, WebGPU second**, at batch 1 and batch 8, on the actual WebView engine ([browser-runtimes-bench](https://github.com/delcenjo/browser-runtimes-bench)).
