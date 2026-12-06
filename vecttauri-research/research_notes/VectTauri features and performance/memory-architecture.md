# LLM Agent Memory Architectures (2023–2026): techniques, measured results, failure modes — mapped onto an event-based store

Scope note: this note synthesises primary sources (arXiv/ACL/NeurIPS/ICLR/EACL) plus two vendor sources (Letta, Mem0) that are clearly marked. All numbers are quoted as the papers report them, with the benchmark and model. Where a number comes from an independent re-evaluation rather than the authors' own run, that is stated. **Benchmark numbers in this literature are not mutually comparable** — see the "Benchmark comparability" subsection under Q3 before quoting any single figure.

Context assumed for the mapping (VectTauri already does this, so it is *not* re-proposed): LLM-extracted discrete events, dense + BM25 + sparse vectors, Qdrant hybrid retrieval with RRF, a cause/continues link graph, an LLM "shape" classifier over user turns (scene/current/first_time/last_time/chain/why/bigger_plot), a tiny yes/no lorebook picker, and a planner-driven multi-search agent mode. Everything below is framed as *delta* on top of that.

---

## Q1. Episodic / event-based memory systems: which mechanisms exist, and which produced measured gains?

### Takeaway
The field converged on a small set of lifecycle operations — *extract → score → link → consolidate → retrieve with recency/importance weighting* — and the mechanisms with the strongest measured support are (a) consolidation that rewrites/merges memory rather than appending (A-Mem, MindMemOS "dreaming", Mem0 update ops), (b) hierarchical or graph routing instead of flat cosine top-k (H-MEM, RAPTOR, HippoRAG), and (c) retaining verbatim, topically-coherent units instead of LLM summaries (SeCom, MemoryAgentBench's critique of fact extraction). Importance scoring and Ebbinghaus decay are widely implemented but weakly evaluated.

### Cited Findings

**MemoryBank (2023→AAAI 2024)** — mechanism, weak evidence
- MemoryBank stores raw dialogue, event summaries and an evolving user portrait, and adds a memory updater modelled on the Ebbinghaus forgetting curve: retention decays exponentially with time, is reset/reinforced on recall (spacing effect), and is scaled by "relative significance". [arXiv:2305.10250](https://arxiv.org/abs/2305.10250)
- The paper's evidence is a companion chatbot ("SiliconFriend") evaluated with human ratings of simulated long dialogues and a small qualitative user study; I could not extract a controlled numeric gain from the paper text. [arXiv:2305.10250](https://arxiv.org/abs/2305.10250)
- Independent signal: in A-Mem's LoCoMo table, MemoryBank scores average F1 **5.00** (GPT-4o-mini) and **6.49** (GPT-4o) versus LoCoMo's 25.02/28.00 — i.e. summary+portrait memory is far below even a naive long-context baseline on LoCoMo QA. [A-Mem, Table 1](https://arxiv.org/html/2502.12110v1)

**Generative Agents (2023)** — the canonical retrieval-score triple
- Memory stream of natural-language observations; retrieval score = min-max-normalised weighted sum of **recency**, **importance**, **relevance**; recency is an exponential decay with factor **0.995** per sandbox hour since last retrieval; importance is an LLM integer **1–10** generated *at write time* (the paper's prompt returns 2 for "cleaning up the room", 8 for "asking your crush out"); relevance is embedding similarity to the current query. [arXiv:2304.03442](https://arxiv.org/html/2304.03442v2)
- Reflection: when the summed importance of newly perceived events exceeds **150**, the agent synthesises higher-level reflections that are written back into the stream as retrievable memories. [arXiv:2304.03442](https://arxiv.org/html/2304.03442v2)
- Ablation: 100 participants ranked five conditions by believability (TrueSkill μ, Kruskal–Wallis + Dunn); the full architecture ranked highest and *each* ablation (no observation, no planning, no reflection) reduced believability. The paper reports the ranking graphically; exact μ values are not in the text. [arXiv:2304.03442](https://arxiv.org/html/2304.03442v2)
- Reported error rate in agent self-reports: **1.3% (6 of 453)** responses about other agents' awareness were judged hallucinated. [arXiv:2304.03442](https://arxiv.org/html/2304.03442v2)

**A-Mem (NeurIPS 2025)** — Zettelkasten notes + LLM link generation + "memory evolution"
- Each note = {content, timestamp, LLM keywords, LLM tags, LLM contextual description, embedding of the concatenation, link set}. New note → embedding top-k neighbours → **LLM decides which links to create**; then **memory evolution**: the LLM rewrites the context/keywords/tags of *existing* neighbours in light of the new note. [arXiv:2502.12110](https://arxiv.org/abs/2502.12110)
- LoCoMo, GPT-4o-mini (Table 1): A-Mem avg F1 **27.02** vs LoCoMo (naive long-context) **25.02**, but multi-hop **45.85 vs 18.41**; memory tokens **2,520 vs 16,910**. GPT-4o: **32.86 vs 28.00**. Authors' own run. [arXiv:2502.12110](https://arxiv.org/html/2502.12110v1)
- Independent re-evaluation (Mem0's harness): A-Mem overall LLM-judge **48.38** vs Mem0 **66.88** and full-context **72.90** — i.e. A-Mem's advantage does not survive a different reader/judge protocol. [Mem0, Table 2](https://arxiv.org/html/2504.19413v1)
- Known weakness (secondary critique, not the authors' measurement): LLM-generated links and evolution can propagate hallucinated relations and there is no error-correction mechanism. [papernotes summary of A-Mem](https://en.papernotes.org/NeurIPS2025/llm_agent/a-mem_agentic_memory_for_llm_agents/)

**H-MEM (EACL 2026)** — four-level hierarchy + positional-index routing
- Layers: Domain → Category → Memory Trace → Episode; each higher-level vector carries a **positional index** pointing to its sub-memories, so retrieval is top-down routing rather than exhaustive similarity search; episode layer keeps both vectors and text. [arXiv:2507.22925](https://arxiv.org/abs/2507.22925) · [ACL Anthology 2026.eacl-long.15](https://aclanthology.org/2026.eacl-long.15)
- LoCoMo, five QA categories, six foundation models (authors' run): average **+14.98 F1 / +12.77 BLEU-1** over five baselines; Multi-Hop **+21.25 F1 / +17.65 BLEU-1**; Adversarial **+16.71 F1 / +12.03 BLEU-1**. Ablation shows retrieval degrades sharply without the hierarchy. [arXiv:2507.22925](https://arxiv.org/html/2507.22925v1)

**MemOS (2025)** — memory as an OS resource ("MemCube")
- Unifies plaintext, activation-level (KV-cache) and parameter-level memory into schedulable units; reports SOTA LLM-judge scores on all four LoCoMo categories vs Mem0, LangMem, Zep, OpenAI-Memory, and lower TTFT from KV-cache injection. [arXiv:2507.03724](https://arxiv.org/abs/2507.03724)
- Reproduced baseline value in a later paper's table: MemOS overall LoCoMo accuracy **80.76** (protocol of EverOS, answer model gpt-4.1-mini). [MindMemOS, Table 1](https://arxiv.org/html/2608.12428)
- The KV-cache and parameter-level parts require model-side integration and are **not** reproducible in a WebView + Qdrant architecture.

**Mem0 (2025)** — extraction + explicit update operations
- Pipeline: extract candidate memories from a message pair with conversation summary + recent window, then an **update phase** where an LLM issues a tool call choosing ADD / UPDATE / DELETE / NOOP against the most similar existing memories. Graph variant (`Mem0^g`) stores entities/relations. [arXiv:2504.19413](https://arxiv.org/abs/2504.19413)
- LOCOMO, LLM-as-judge overall (Table 2, authors' run): Mem0 **66.88 ± 0.15**, Mem0^g **68.44 ± 0.17**, Zep **65.99**, OpenAI memory **52.90**, LangMem **58.10**, full-context **72.90**, A-Mem **48.38**. [arXiv:2504.19413](https://arxiv.org/html/2504.19413v1)
- Abstract claims: **26% relative** improvement over OpenAI memory; **91% lower p95 latency**; **>90% token cost saved** vs full context. Table 2 supports the latency/token gap: p95 search 0.200 s (Mem0) vs 17.117 s total p95 (full context), 1,764 vs 26,031 memory tokens. [arXiv:2504.19413](https://arxiv.org/abs/2504.19413)
- Caveat from an independent benchmark: because Mem0 extracts facts and discards the rest, it underperforms on dense-information benchmarks (RULER, ∞-Bench) even though it does well on LOCOMO's low-density chats. [MemoryAgentBench](https://arxiv.org/html/2507.05257v1)

**Zep / Graphiti (2025)** — temporal knowledge graph
- Episodes → semantic entities → facts (edges) with **temporal extraction and edge invalidation**: when a new fact contradicts an old one, the old edge's validity interval is closed rather than deleted; communities are summarised for retrieval; retrieval = search + reranker. [arXiv:2501.13956](https://arxiv.org/abs/2501.13956)
- DMR: **94.8% vs 93.4%** for MemGPT (authors' run; publisher is Zep AI). [arXiv:2501.13956](https://arxiv.org/abs/2501.13956)
- LongMemEval: **up to 18.5% accuracy improvement** and **90% lower response latency** vs baseline implementation (authors' run, vendor authors). [arXiv:2501.13956](https://arxiv.org/abs/2501.13956)
- Conflict: Mem0's harness scores Zep at **65.99** overall vs Mem0's 66.88 ([Mem0 Table 2](https://arxiv.org/html/2504.19413v1)); MindMemOS's table lists Zep at **85.22** ([MindMemOS](https://arxiv.org/html/2608.12428)). Same benchmark name, three different numbers.

**MemGPT / Letta (2023–)** — OS-style paging
- Main context (system instructions, working context, FIFO message queue) + external context (recall storage = searchable message history, archival storage = vector DB), with function calls to page memory in/out. [arXiv:2310.08560](https://arxiv.org/abs/2310.08560)
- DMR, Table 2 (authors' run): MemGPT **84.0%** accuracy vs gpt-4 with oracle persona+summary **79.8%**, gpt-3.5 56.2%. Note Zep's paper cites MemGPT's DMR result as 93.4%, which does not match MemGPT's own table — a concrete example of protocol drift. [arXiv:2310.08560](https://arxiv.org/html/2310.08560v1) · [Zep](https://arxiv.org/abs/2501.13956)

**ReMe (Dec 2025)** — procedural memory with utility-based pruning
- Three mechanisms: multi-faceted distillation (success patterns, failure triggers, comparative insights), context-adaptive reuse (scenario-aware indexing + reranking + rewriting), utility-based refinement. Pruning rule: each experience tracks retrieval count `f` and successful-contribution count `u`; it is deleted when `f ≥ α` and mean utility `u/f < β`. [arXiv:2512.10696](https://arxiv.org/abs/2512.10696)
- BFCL-V3 / AppWorld (authors' run): Qwen3-8B + ReMe beats memoryless Qwen3-14B by **+8.83% Avg@4** and **+7.29% Pass@4**. [arXiv:2512.10696](https://arxiv.org/abs/2512.10696)

**MUSE-Autoskill (2026)** — the `.memory.md` pattern
- Per-skill `.memory.md` sibling file; append-only Markdown blocks `## <timestamp>` + note; short-term memory compressed by summarisation; long-term memory never compressed; skill memory deliberately excluded from the shipped skill so experience stays per-agent. [arXiv:2605.27366](https://arxiv.org/abs/2605.27366)
- SkillsBench (authors' run): self-created skills **85.24%** vs human-authored **81.17%** on the covered subset; transfer to Hermes **51.90%**. [arXiv:2605.27366](https://arxiv.org/abs/2605.27366)
- A production description of the same pattern (Meta "Muse", third-party teardown, not peer-reviewed) adds the pieces that matter for correctness: an hourly job that checks claims against source messages and records a quote + message IDs + claim ID; Postgres rows `memory.claims` with evidence/confidence/status and `supersedes_claim_id`; a nightly "dream" that reviews recent conversations and writes standing guidance; a "forget" workflow that retracts claims and rebuilds the index. [memedata teardown](https://memedata.com/post/147297)

**ToolMem (2025)** — capability memory with merge-on-write
- Memory entries are partitioned into proficiency categories (proficient/good/bad/weak, optionally ±2/±1); on write, retrieve top-k per category and let the LLM **refine, merge and delete redundant entries** (`M ← (M \ M_context) ∪ M_updated`) instead of appending. [arXiv:2510.06664](https://arxiv.org/abs/2510.06664)
- Authors' run: performance-prediction MAE **−14.8%** (text generation) and **−28.7%** (image generation) vs no-memory agents; optimal tool selection **+21%** and **+24% absolute**. [arXiv:2510.06664](https://arxiv.org/abs/2510.06664)

**MindMemOS (Aug 2026)** — entity–property–time + offline "dreaming"
- 3-D memory graph (entity, property, time) with hybrid sparse–dense retrieval and bidirectional traversal; **Dreaming** consolidates offline: merges redundant records, resolves conflicts, preserves provenance; **Feedback** revises memories from explicit/implicit user corrections; **MindMemEvolve** searches over schemas; **MindSkillEvolve** evolves skills. [arXiv:2608.12428](https://arxiv.org/abs/2608.12428)
- LOCOMO (answer model gpt-4.1-mini, EverOS protocol): MindSchema **94.03** overall vs EverOS 93.05, Zep 85.22, MemOS 80.76, Mem0 64.20; MindVanilla 87.60. Authors' run, and baselines are *cited from EverOS*, not re-run. [arXiv:2608.12428](https://arxiv.org/html/2608.12428)
- Dreaming on MemoryAgentBench FactConsolidation (gpt-4o-mini): single-hop **0.635 → 0.738**, multi-hop **0.118 → 0.180**, overall **0.377 → 0.459**, while archiving **~20%** of active memories (AMCR 19.4–21.4%). gpt-5-mini: overall **0.545 → 0.585**. Authors' run. [arXiv:2608.12428](https://arxiv.org/html/2608.12428)

### Inferences
- **Consolidation, not accumulation, is where the measured wins are.** A-Mem's memory *evolution*, Mem0's UPDATE/NOOP, ToolMem's merge-on-write, ReMe's pruning and MindMemOS's dreaming are the same idea with different triggers; the only clean ablations of it are MindMemOS (+0.082 absolute overall on FactConsolidation) and ToolMem (merge vs append not isolated, but the update step is part of the winning configuration).
- **Hierarchy beats flat top-k for multi-hop**, but every hierarchy paper buys it with an LLM at ingest (A-Mem: one link call + one evolution call per new note). For a single-user store of a few thousand events this is affordable offline; per-turn it is not.
- **Importance/decay scores are under-evaluated.** Generative Agents uses them but its ablation tests architecture components, not the retrieval weights; MemoryBank's forgetting curve has no controlled benchmark result I could find. Treat importance/decay as *cheap to add, unproven in isolation*.

### Gaps
- No paper isolates the effect of an LLM-assigned importance score on retrieval quality (e.g. swapping importance for uniform weights on the same store). MemoryBank's forgetting curve likewise has no ablation I could locate.
- MemoryBank's quantitative results are human ratings of simulated dialogues; I found no F1/accuracy table in the paper text.
- A-Mem's DialSim numbers are reported in the paper, but the HTML table I could read is LoCoMo; the "F1 3.45 vs 2.55" figures floating in search snippets are DialSim-scale and easily misread as LoCoMo.

---

## Q2. "Sleep-time" / offline consolidation: what is actually claimed, what was measured, and is it feasible in a WebView?

### Takeaway
Two different things share the name. (1) **Sleep-time compute** (Letta/Nous) is *pre-computation over context during idle time to speed up later queries* — measured as compute savings, not memory quality. (2) **Offline memory consolidation** (A-Mem evolution, ReMe refinement, MindMemOS dreaming, MUSE nightly review) is *rewriting/merging/pruning the store* — measured as accuracy gains on conflict-heavy benchmarks. Only (2) maps onto an event store, and it has modest but real measured gains (+8 points absolute overall on FactConsolidation for MindMemOS's dreaming).

### Cited Findings
- Sleep-time compute: letting the model "think" about a context before any query arrives reduces the test-time compute needed for the same accuracy by **~5×** on Stateful GSM-Symbolic and Stateful AIME; scaling sleep-time compute raises accuracy by **up to 13%** (Stateful GSM-Symbolic) and **18%** (Stateful AIME); amortising across related queries cuts average cost per query **2.5×**. [arXiv:2504.13171](https://arxiv.org/abs/2504.13171)
- Letta's framing: agents "use their sleep time to process information and form new connections by **rewriting their memory state**"; shipped as "MemGPT 2.0: sleep-time agents", i.e. background agents that edit the same memory blocks the primary agent reads. [Letta research blog, 21 Apr 2025](https://www.letta.com/blog/sleep-time-compute) — vendor source, no independent evaluation.
- ReMe's refinement runs *outside* the hot path: success-only summarisation is added to the pool, failures trigger up to 3 rounds of self-reflection that are written only if the retry succeeds; utilities are tracked and low-utility entries pruned. [arXiv:2512.10696](https://arxiv.org/abs/2512.10696)
- MindMemOS "dreaming" is explicitly an offline pass; it merges redundant records and resolves conflicts while "preserving provenance", and archives ~20% of active memories with no retrieval loss. Measured: FactConsolidation overall **0.377 → 0.459** (gpt-4o-mini), **0.545 → 0.585** (gpt-5-mini). [arXiv:2608.12428](https://arxiv.org/html/2608.12428)
- MUSE/Muse's nightly "dream" reviews recent conversations and writes guidance to a separate synthesis file; a separate hourly job verifies new claims against source messages and records quote + message IDs + claim ID, with `supersedes_claim_id` linking replacements. [arXiv:2605.27366](https://arxiv.org/abs/2605.27366) · [teardown](https://memedata.com/post/147297) (latter is a third-party report, not peer-reviewed)
- A-Mem's "memory evolution" is the in-band version of the same operation (rewrite neighbours at insertion time), and is the component whose removal degrades performance in the paper's ablation (link-only condition intermediate, full model best). [A-Mem](https://arxiv.org/abs/2502.12110)

### Inferences
- The honest claim for a browser agent is **not** "sleep-time compute makes the model smarter"; it is "a background pass that dedupes, resolves contradictions and re-links improves answers on conflict-heavy questions, at the cost of LLM calls and a risk of rewriting good memories into bad ones".
- Feasibility in a WebView: all the operations above are **prompt-level** (compare N events, propose merge/supersede, emit JSON patch) plus Qdrant payload writes. No training, no local model. The realistic triggers are: on conversation end, on idle (`requestIdleCallback`), on a token/event-count threshold, or when the user opens the memory inspector. Rate-limit by "at most K events per pass" and keep an append-only audit log so a bad consolidation is reversible — MindMemOS's provenance requirement and MUSE's source-quote requirement are both cheap guards.
- Cost control: A-Mem's link+evolution is 2 LLM calls per new event; a nightly pass over a 5k-event store is not feasible naively. Clustering by embedding first (RAPTOR-style) and only LLM-judging within clusters turns it into O(clusters) calls — that is an inference, not a measured result.

### Gaps
- No paper measures *browser-side* or *consumer-hardware* consolidation; all reported runs are server/API with unspecified token budgets.
- No paper isolates the effect of consolidation frequency (per turn vs per session vs nightly) on quality or on drift.
- Letta's sleep-time memory rewriting has no published accuracy measurement; the sleep-time-compute paper measures reasoning benchmarks (GSM-Symbolic, AIME), not conversational memory.

---

## Q3. Hierarchical and graph memory: RAPTOR, HippoRAG, GraphRAG, and what transfers to long roleplay

### Takeaway
RAPTOR/GraphRAG/HippoRAG were built for **document corpora and global sensemaking**, and their headline wins (20 absolute points on QuALITY; 72–83% win rates on comprehensiveness) do not transfer as-is to a single user's conversation. What *does* transfer is the shape of the mechanism: (a) cluster-then-summarise to create abstraction nodes (RAPTOR → H-MEM's episode layer), (b) graph traversal seeded by entity/recognition to reach multi-hop evidence (HippoRAG → A-Mem links), (c) segment-level rather than turn-level units (SeCom). Direct conversational evidence exists mainly on LoCoMo, where gains are real but protocol-dependent.

### Cited Findings
- **RAPTOR (ICLR 2024)**: recursively embed → cluster → LLM-summarise → repeat, building a tree retrieved across levels. With GPT-4 on QuALITY: **82.6%** accuracy vs previous best **62.3%**, described as **+20% absolute**; controlled UnifiedQA-3B comparison SBERT+RAPTOR **56.6%** vs **54.9%** without. [arXiv:2401.18059](https://arxiv.org/html/2401.18059v1)
- **GraphRAG (Microsoft, 2024)**: LLM-built entity graph + hierarchical community summaries; for global sensemaking questions over ~1M-token corpora, comprehensiveness win rates **72–83%** (podcast) and **72–80%** (news), diversity **75–82%** and **62–71%**, all p<0.001/0.01, vs vector RAG. [arXiv:2404.16130](https://arxiv.org/html/2404.16130v2)
- **HippoRAG (NeurIPS 2024)**: open KG + Personalized PageRank for single-step multi-hop retrieval; **up to 20%** better than SOTA multi-hop RAG; comparable-or-better than iterative IRCoT while **10–30× cheaper and 6–13× faster**. [arXiv:2405.14831](https://arxiv.org/abs/2405.14831)
- **HippoRAG 2 (2025)**: adds passage-in-KG nodes, recognition memory for seed selection; **~7 points** average improvement over standard RAG on associativity (multi-hop) tasks with no loss on factual/sense-making tasks. [arXiv:2502.14802](https://arxiv.org/abs/2502.14802)
- **EM-LLM (ICLR 2025)**: segments a token stream into events online using **Bayesian surprise + graph-theoretic boundary refinement**, retrieves with similarity **plus temporal contiguity**; beats InfLLM and RAG, matches or beats full-context on most LongBench/∞-Bench tasks, scales to 10M tokens, and its boundaries correlate with human-perceived event boundaries. [arXiv:2407.09450](https://arxiv.org/abs/2407.09450)
- **SeCom (ICLR 2025)**: compares memory granularities; turn-level and session-level units are both suboptimal, summarisation loses detail; proposes topically coherent **segments** + LLMLingua-2 compression as denoising. Reports LOCOMO GPT4Score **71.57** (BM25) vs **65.58** best turn-level baseline, and removing compression drops **69.33 → 59.87** (MPNet) — *these two figures are from an AI-generated paper index, not verified against the PDF; treat as indicative*. [arXiv:2502.05589](https://arxiv.org/abs/2502.05589) · [secondary summary](https://atlas.scime.ai/paper/84035/secom-on-memory-construction-and-retrieval-for-personalized-conversational)
- **H-MEM** (see Q1) is the clearest demonstration that a 4-level hierarchy with index routing beats flat retrieval *on conversational* LoCoMo: **+14.98 F1** average, **+21.25 F1** multi-hop. [arXiv:2507.22925](https://arxiv.org/html/2507.22925v1)
- **MemoryAgentBench** counters the graph hype: with HippoRAG-v2 and Mem0 among the systems tested, "all methods fail on the multi-hop situation (achieving at most **6%** accuracy)" on FactConsolidation-MH. [arXiv:2507.05257](https://arxiv.org/html/2507.05257v1)

### Benchmark comparability (read before quoting anything)
- Same benchmark, same year, wildly different numbers: Zep = **65.99** in Mem0's harness, **85.22** in MindMemOS's table, **94.8%** on DMR in its own paper; Mem0 = **66.88** in its own harness, **64.20** in MindMemOS's table. [Mem0](https://arxiv.org/html/2504.19413v1) · [MindMemOS](https://arxiv.org/html/2608.12428) · [Zep](https://arxiv.org/abs/2501.13956)
- Metrics differ: LLM-as-judge score (Mem0, MemOS, MindMemOS) vs token-F1 (A-Mem, H-MEM, LoCoMo). A-Mem's 27.02 F1 and Mem0's 66.88 judge score are not on the same scale. [A-Mem](https://arxiv.org/html/2502.12110v1) · [Mem0](https://arxiv.org/html/2504.19413v1)
- LoCoMo itself (ACL 2024): 50 dialogues, **300 turns / ~9K tokens** average, up to **35 sessions**; best model at publication (gpt-4-turbo) scored **32.4 F1** vs human **87.9**; gpt-3.5-16k dropped to **2.1%** on adversarial questions. [arXiv:2402.17753](https://arxiv.org/html/2402.17753v1)
- LongMemEval (ICLR 2025): 500 questions, 5 abilities (extraction, multi-session reasoning, temporal reasoning, **knowledge updates**, **abstention**); commercial assistants and long-context LLMs show **~30%** accuracy drop, long-context LLMs **30–60%** on LongMemEval_S, commercial systems only **30–70%** accuracy in a simpler setting; ChatGPT-with-GPT-4o **−37%** and Coze **−64%** vs offline reading. [arXiv:2410.10813](https://arxiv.org/html/2410.10813v2)
- Multi-Session Chat (ACL 2022) is the older 5-session persona benchmark used by MemGPT (CSIM scoring of conversation openers); it is small by 2025–26 standards. [MemGPT](https://arxiv.org/html/2310.08560v1)

### Inferences
- For long roleplay, the transferable unit is **the scene/segment, not the turn and not the document**. VectTauri's LLM-extracted events already sit at roughly segment granularity — SeCom's finding that turn-level is too fine and session-level too coarse supports that choice, and its compression result supports storing a denoised event text alongside (not instead of) the raw window.
- RAPTOR-style abstraction nodes are the natural missing layer above events: a "thread/saga" node summarising a linked chain, retrieved when the shape classifier says `bigger_plot`. Evidence for the benefit of such abstraction is RAPTOR (+20 abs on QuALITY), H-MEM (+14.98 F1 on LoCoMo) and MemInsight's attribute annotations (+3% accuracy, +35% recall — see Q5). All are author-reported.
- GraphRAG's win rates are about *global* questions ("what are the themes"), which is exactly the `bigger_plot` shape — but its cost (LLM summarisation of every community) is per-corpus, not per-user; a per-thread community summary is the affordable subset.
- HippoRAG's PPR is a retrieval-time algorithm over an existing graph; Qdrant cannot run PPR, but a bounded 1–2 hop expansion from top-k seeds in the client is the same idea at small scale (HippoRAG's gains come largely from seed selection + traversal, and its own paper notes recognition memory for seeds matters).

### Gaps
- No published evaluation of graph/hierarchical memory on **roleplay** or **narrative continuity**; all conversational numbers are LoCoMo/LongMemEval QA.
- I found no paper that measures RAPTOR-style abstraction on personal conversational logs (as opposed to documents).
- EM-LLM's boundary detection is validated against human event segmentation but only for token streams inside a context window, not for LLM-extracted events across sessions.

---

## Q4. Failure modes of event-based memory, and which mitigations are actually measured

### Takeaway
The measured failure hierarchy is: **extraction loss > retrieval miss > stale/contradicted facts > duplication**. An EMNLP 2026 diagnostic finds extraction is the single largest error source (~53%), and independent benchmarks show fact-extraction memories (Mem0, A-Mem) failing on dense or multi-hop content. Contradiction handling is the worst-performing capability across systems (≤6% multi-hop on FactConsolidation), and the mitigations with measured gains are offline merge/reconcile (MindMemOS dreaming), bi-temporal invalidation (Zep, no isolated ablation), and explicit supersede links (MUSE) — not decay.

### Cited Findings
- **Extraction is the bottleneck.** "When Do Memories Break? Chain-of-Stage Diagnosis for LLM Memory Systems" (EMNLP 2026): extraction failures account for **52.9%** of errors; multi-hop errors split **36.3% extraction / 36.3% retrieval**; **A-Mem** fails at retrieval in **54.3%** of temporal-task errors ("stores the information but retrieval frequently fails to surface it"); open-domain errors are **62.7%** extraction, specifically missing critical information. [ACL Anthology 2026.emnlp-main.1042 (PDF)](https://aclanthology.org/2026.emnlp-main.1042.pdf)
- **Fact extraction discards content.** MemoryAgentBench: "Mem0 depends on extracting factual knowledge from inputs, an approach that inherently discards a substantial portion of the original content"; Mem0 does well on LOCOMO's low-density conversations but poorly on RULER and ∞-Bench. [arXiv:2507.05257](https://arxiv.org/html/2507.05257v1)
- **Contradiction/consolidation is the weakest capability.** FactConsolidation (a fact is later contradicted; the later fact must win): GPT-4o **92.0 / 88.0** single-hop at 6K/32K but **28.0 / 10.0** multi-hop; o4-mini **100.0 / 61.0** and **80.0 / 14.0**; "all methods fail on multi-hop (at most 6% accuracy)" for memory agents. [arXiv:2507.05257](https://arxiv.org/html/2507.05257v1)
- **Knowledge updates are where retrieval breaks in real assistants.** LongMemEval: correct retrieval is necessary in **~90%** of correct answers; of the remaining failures, most are `knowledge-update` where "the retriever was only able to identify the updated knowledge but failed to retrieve the previous information before update". [arXiv:2410.10813](https://arxiv.org/html/2410.10813v2)
- **Duplicates/redundancy are real but mostly cost, not accuracy.** MindMemOS's dreaming archives **19.4–23.5%** of active memories as redundant while accuracy rises (FactConsolidation overall 0.377→0.459) — the only clean measurement of "how much of the store is redundant" I found. [arXiv:2608.12428](https://arxiv.org/html/2608.12428)
- **The mitigation that works for contradictions is rewrite-with-provenance.** Zep closes the validity interval of the superseded edge rather than deleting it, keeping both facts queryable by time. [arXiv:2501.13956](https://arxiv.org/abs/2501.13956) · Mem0 issues UPDATE/DELETE/NOOP against the nearest existing memory at write time. [arXiv:2504.19413](https://arxiv.org/abs/2504.19413) · MUSE records `supersedes_claim_id` plus evidence quote and message IDs. [teardown](https://memedata.com/post/147297) (third-party, not peer-reviewed)
- **Decay/forgetting is the least-evidenced mitigation.** MemoryBank's Ebbinghaus updater resets retention on recall and scales by significance, but the paper reports human ratings, not controlled retrieval gains. [arXiv:2305.10250](https://arxiv.org/abs/2305.10250) MemoryOS instead uses a **heat score** `H = α·N_visit + β·L_interaction + γ·R_recency` and promotes mid-term segments to long-term persona memory at threshold **τ = 5**, reporting +49.11% F1 / +46.18% BLEU-1 on LoCoMo with gpt-4o-mini over baselines (authors' run; baselines not re-run). [arXiv:2506.06326](https://arxiv.org/html/2506.06326v1)
- **Trivia-vs-plot is addressed by importance and by de-noising, with modest measured effects.** Generative Agents' importance prompt explicitly separates mundane (2) from poignant (8). [arXiv:2304.03442](https://arxiv.org/html/2304.03442v2) MemInsight annotates each memory with mined attributes and prioritises them for retrieval: **+3%** overall accuracy and **+35%** recall overall, **+34% recall** over a RAG baseline on LoCoMo (authors' run). [arXiv:2503.21760](https://arxiv.org/html/2503.21760v1)
- **Over-extraction in production.** A vendor engineering write-up reports a deduplication classifier that labelled most candidates ADD even when near-identical memories existed; after prompt/optimisation work, dedup accuracy went **0.28 → 0.72**. [ZenML LLMOps case study](https://www.zenml.io/llmops-database/ai-agent-optimization-using-claude-to-systematically-improve-memory-extraction-quality) — vendor blog, not peer-reviewed, but the failure mode (add-biased extraction) matches the papers above.
- **Roleplay-specific failure: no autonomous recall of persona knowledge.** MDRP (2026) states models "frequently fail to recall and accurately apply their designated persona knowledge **without explicit cues**", and its benchmark measures four stages (Anchoring, Recalling, Bounding, Enacting) across 12 LLMs; its MRPrompt architecture lets Qwen3-8B "match the performance of much larger closed-source LLMs (e.g., Qwen3-Max and GLM-4.7)". Author-reported, no numbers in the abstract. [arXiv:2603.19313](https://arxiv.org/abs/2603.19313)

### Inferences
- For an event store, **"stale fact" is usually a supersession failure, not a recency failure.** Decay would hide the old event; the correct behaviour (and what LongMemEval/FactConsolidation reward) is to retrieve the *new* event and know it superseded the old. That argues for explicit `supersedes`/`valid_to` payload fields plus a retrieval-time "prefer superseding" rule, not for time decay.
- **Over-extraction should be measured as a rate, not fixed by prompt vibes.** The papers imply a workable metric: sample N extracted events, ask "would a reader need this to follow the story?" and track the ADD-rate; the production case above shows prompt-only dedup plateaus (0.28) and needs an explicit second-pass judge (0.72).
- **Retrieval of trivia over plot** is best modelled as a *scoring* problem (importance/prominence multiplied into the RRF score) rather than a filtering problem; MemInsight's priority annotations and GenAgents' poignancy are two implementations, and MemInsight's +35% recall suggests annotation beats raw-text embedding for attribute-like facts.
- A-Mem's 54.3% retrieval-failure rate on temporal questions is a warning for graph-only retrieval: links help multi-hop but can *narrow* recall if the top-k seeds are wrong.

### Gaps
- No paper isolates "duplicate events" as an accuracy cost in a conversational store; the 19–23% redundancy figure is inferred from archive ratios during consolidation, not from a duplicate-injection experiment.
- Importance mis-calibration (LLM scores drifting high/low across a long conversation) is **not measured anywhere I found** — GenAgents reports example scores only; no calibration or drift study exists.
- No measured mitigation for "drift after edits" in a user-editable store (MUSE/Muse describe in-place edit + conflict reconciliation, but publish no accuracy delta).
- Roleplay contradiction/drift measurement is immature: the strongest primary source (MDRP) evaluates prompt-time recall, not long-horizon store consistency, and several "persona drift" claims in search results trace to blog summaries rather than papers.

---

## Q5. What is implementable in a WebView + Qdrant, with no training and no local model server?

### Takeaway
Almost all of the *mechanisms* above are prompt-level and payload-level, and therefore fit. What does not fit: KV-cache/parameter memory (MemOS), RL-trained memory writers (ReMe's M3-Agent-style training, MUSE's evolution training), and server-side graph algorithms (GraphRAG community detection at corpus scale, HippoRAG PPR). Qdrant itself supplies the retrieval-time scoring primitives — including RRF fusion and gauss/exp/linear decay over payload fields — so importance/recency weighting needs no new server.

### Cited Findings
- Qdrant's formula query supports `Exp`, `Gauss` and `Lin` decay expressions over payload numeric fields, and lets a prefetch (e.g. an RRF-fused hybrid prefetch) be referenced as `$score[idx]` and multiplied/summed with field values and conditions. All decay functions return [0,1], explicitly intended as boosting factors. [Qdrant source: rescore_formula/formula_scorer.rs](https://github.com/qdrant/qdrant/blob/master/lib/segment/src/index/query_optimization/rescore_formula/formula_scorer.rs) (verified via Context7 against the Qdrant repo)
- Mem0's measured operating point is the relevant budget check for an in-browser system: **1,764** memory tokens and **0.708 s** total p50 / **1.440 s** p95 per query, vs **26,031** tokens and 9.870 s/17.117 s for full context, at 66.88 vs 72.90 judge score. [arXiv:2504.19413](https://arxiv.org/html/2504.19413v1)
- H-MEM's index routing exists to avoid exhaustive similarity search and is reported to hold retrieval efficiency "even under complex memory conditions" — the mechanism (store a parent id per vector, traverse top-down) is pure payload + query, no model. [arXiv:2507.22925](https://arxiv.org/abs/2507.22925)
- ToolMem's and SeCom's denoising/merging steps are LLM prompts over retrieved candidates (top-k=6 per category at write, top-k=12 at read in ToolMem). [arXiv:2510.06664](https://arxiv.org/abs/2510.06664)
- MUSE's memory format is plain append-only Markdown with `## <timestamp>` headers — the lowest-tech, most portable option, and it is the one a 2026 production system (Meta Muse) reportedly ships, with a Postgres index over the files for search. [arXiv:2605.27366](https://arxiv.org/abs/2605.27366) · [teardown](https://memedata.com/post/147297)
- MemOS's KV-cache memory (TTFT reduction) and parameter-level memory require model integration; they are not implementable against a chat API. [arXiv:2507.03724](https://arxiv.org/abs/2507.03724)

### Inferences (ranked by evidence strength × implementation cost)
1. **Supersession fields + a reconcile pass** (`valid_from`, `valid_to`, `supersedes`, `source_turn_ids`, `confidence`). Evidence: FactConsolidation ≤6% MH (problem is real and large), MindMemOS dreaming +0.082 overall (fix works), Zep/MUSE (design precedent). Cost: payload schema + one background LLM pass. Highest value per unit of work.
2. **Retrieval-time prominence weighting** via Qdrant formula query: `score = $score[0] * (a + b*gauss_decay(now - ts)) * (1 + c*importance)`. Evidence: GenAgents' triple is the canonical design but un-ablated; MemInsight's +35% recall from attribute annotations is the closest measured proxy. Cost: one numeric payload field + query change; reversible, no store mutation.
3. **Abstraction ("saga"/thread) nodes** built by clustering the existing link graph and summarising each cluster, retrieved for `bigger_plot`/`why`. Evidence: RAPTOR +20 abs (documents), H-MEM +14.98 F1 (conversations), SeCom's segment finding. Cost: background LLM per cluster; must be regenerable from constituents.
4. **Duplicate/merge consolidation** with a hard rule "never delete, archive with a pointer". Evidence: MindMemOS AMCR ~20% with accuracy gain; ToolMem merge-on-write. Cost: LLM judge over embedding-neighbours.
5. **Utility-based pruning of retrieval links** (ReMe's `f`/`u` counters): log how often an event is retrieved and whether the answer cited it; prune links (not events) below threshold. Evidence: ReMe +8.83 Avg@4 with pruning in the loop, not isolated. Cost: counters in payload; no LLM.
6. **Importance scoring at ingest, 1–10, stored as a field** (GenAgents). Cheap; unproven in isolation; must be validated against the `yes/no` lorebook picker's existing judgments to avoid double-counting.
7. **Ebbinghaus/heat decay as a *ranking* term, never as deletion.** Evidence: MemoryBank (no controlled result), MemoryOS heat +49.11% F1 (author run, confounded with hierarchy). For a roleplay archive, deleting old events is the one irreversible failure mode.

### Gaps
- No paper reports memory-system latency/token budgets for a **single-user, on-device** deployment, so all cost estimates here are extrapolations from API-based runs.
- Qdrant has no built-in PPR/community detection; I found no published evaluation of approximating HippoRAG-style traversal with client-side 1–2 hop expansion, so its quality is unquantified.
- No source measures whether LLM-assigned importance at ingest is stable across model upgrades (relevant when the user switches chat models).

---

## Q6. Benchmarks: what to measure, and what the numbers actually support

### Takeaway
Use LongMemEval for the five abilities (especially knowledge-update and abstention), MemoryAgentBench FactConsolidation for contradiction handling, LoCoMo for multi-hop/temporal/adversarial conversational QA, and MDRP/MRBench-style facet probes for roleplay. Do **not** compare your absolute score to any published table — the same system moves 20+ points across harnesses.

### Cited Findings
- LoCoMo: 50 dialogues, 300 turns/9K tokens, up to 35 sessions; categories single-hop, multi-hop, temporal, open-domain, adversarial; best 2024 model 32.4 F1 vs human 87.9. [arXiv:2402.17753](https://arxiv.org/html/2402.17753v1)
- LongMemEval: 500 curated questions; five abilities incl. knowledge updates and abstention; 30% drop headline; per-design gains: fact-augmented keys **+9.4% recall@k / +5.4% accuracy**, time-aware query expansion **+6.8–11.3% recall**, Chain-of-Note/structured output **up to +10 absolute points**. [arXiv:2410.10813](https://arxiv.org/html/2410.10813v2)
- MemoryAgentBench: four competencies — accurate retrieval (RULER, NIAH-MQ, ∞-Bench, LongMemEval-S, EventQA), test-time learning (BANKING-77, CLINC-150, NLU, TREC, Movie-Rec), long-range understanding (∞-Bench-Sum), conflict resolution (FactConsolidation-SH/MH); notes commercial memory agents are weak "across a broad range of benchmarks". [arXiv:2507.05257](https://arxiv.org/html/2507.05257v1)
- PersonaMem (COLM 2025): 180+ simulated user histories, up to 60 sessions, 15 tasks; PersonaMem-v2 (2025) adds implicit personas and an agentic memory baseline claimed to beat GPT-5 on personalisation. [arXiv:2504.14225](https://arxiv.org/abs/2504.14225) · [arXiv:2512.06688](https://arxiv.org/abs/2512.06688)
- MDRP/MRBench (2026): bilingual roleplay benchmark with four diagnostic abilities and LTM/STM splits, 12 LLMs; MRPrompt reportedly lets Qwen3-8B match Qwen3-Max/GLM-4.7. [arXiv:2603.19313](https://arxiv.org/abs/2603.19313)
- MemGPT used MSC (5 sessions) with CSIM persona-similarity scoring of openers — a cheap, automatable proxy for "does the assistant remember the persona". [arXiv:2310.08560](https://arxiv.org/html/2310.08560v1)

### Inferences
- A minimal, honest harness for an event store: (1) N=300 synthetic LongMemEval-style questions over the user's real store with gold evidence turn IDs, split into the five abilities; (2) a FactConsolidation-style set built by editing 50 real events and inserting a contradicting later event; (3) an abstention set (questions whose answer is *not* in the store); (4) a roleplay facet set (10 facts per character, probed at 0/20/100 turns). Report recall@k of gold evidence separately from answer accuracy — LongMemEval shows retrieval is necessary in ~90% of correct answers, so retrieval metrics localise failures.
- Because MindMemOS's table reuses EverOS's baselines rather than re-running them, and Mem0 re-ran Zep/A-Mem itself, **the only trustworthy comparison is same-harness, same-reader, same-judge.** Any claim "system X beats Y by Z%" should be checked for who ran it.

### Gaps
- No public benchmark exists for narrative/plot memory in long-form roleplay (causal consistency, thread continuity, character knowledge boundaries); MDRP is the closest and measures persona-fact recall, not plot.
- No benchmark measures the cost of a *wrong* consolidation (a merge that destroys a needed distinction); all consolidation papers measure average accuracy only.
