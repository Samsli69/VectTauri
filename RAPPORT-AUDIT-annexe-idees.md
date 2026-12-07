# Annexe — idées de fonctionnalités tirées de la recherche (détail)

Texte brut des agents de recherche (en anglais), une fiche par idée, avec le contrôle du vérificateur : papiers ouverts et confirmés, exactitude des chiffres, nouveauté par rapport au code, faisabilité dans une extension WebView. Les corrections du vérificateur priment sur le texte de l'idée. Synthèse et priorités en français : voir `RAPPORT-AUDIT.md`.

## Memory architectures

I read the prior notes first (audit/03, the 21-lever report, memory-architecture.md) and opened 20 papers. Nothing in the repository was run or changed. The prior notes already cover supersession, prominence weighting, saga nodes by clustering, merge consolidation, utility counters, verbatim fallback, token budget, epistemic filtering and the evaluation harness, so the ideas below either are absent from them or change one of their conclusions.

Four findings from the 2025-2026 papers shape the proposals:

- **Structure can be exploited at read time with no LLM call.** HippoRAG 2's ablation shows its LLM filter adds only 0.7 recall points, while graph traversal with passage nodes carries the gain. The prior notes rejected PageRank because Qdrant cannot run it, but a few thousand events fit in a browser-side graph.
- **Showing the model which fact is current matters as much as retrieving it.** TEM gains 17 to 56 points of hit rate just by labelling older versions as historical in the prompt. STALE finds the best model reaches only 55.2% at acting on an update it has retrieved.
- **Weak LLMs hurt on the query side.** LongMemEval's time-aware expansion drops below baseline with an 8B model (0.384 vs 0.421 recall@5). For users on local models, rule-based parsing and routing are safer than another planner call.
- **Time order beats topic clustering for building hierarchy.** SegTreeMem and TiMem build trees over contiguous time, and MemTree shows online insertion at about 3 LLM calls per item reaches RAPTOR-level accuracy. This changes how the prior "saga nodes" lever should be built.

Three checks in the source support the proposals: the extractor prompt receives no existing events, `open_threads` are written but never closed, and the sparse vector is built from the same text as the dense one plus a keyword suffix (`qdrant.js`, `collection-export.js`).

The ideas are ordered by benefit per extra LLM call. The first four add none on the reply path. All benchmark numbers are author-reported on LoCoMo, LongMemEval or narrative QA, not on roleplay, and are not comparable across papers.

### 1. Associative recall: Personalized PageRank over an event-entity graph, computed in the browser

- **Verdict du vérificateur :** gardée
- **Valeur :** high: brings back events connected through a shared person, place or object when the current message does not name them, at no LLM cost
- **Effort :** M: graph build and cache invalidation are the work; PageRank over a few thousand nodes is about 50 lines and runs in milliseconds
- **Coût à l'exécution :** No LLM call and no embedding. A few milliseconds per reply once the graph is cached; one event-list load per chat session.
- **Par rapport à `vecttauri-research` :** extends: memory-architecture.md Q3/Q5 and the report's 'non adoptables' paragraph, which rejected HippoRAG because Qdrant has no PageRank and called 1-2 hop expansion unevaluated. This adds client-side PageRank at single-chat scale and the HippoRAG 2 ablation showing the LLM step can be dropped.
- **Déjà dans le code :** partial: StoryArc walks typed links backward with LLM calls, on Qdrant only; the normal path uses no links or entity co-occurrence at all

**Ce que montre la recherche.** HippoRAG 2 links passages to phrase nodes, seeds a Personalized PageRank with the query's best matches plus every passage (passage weight 0.05, damping 0.5), and ranks passages by PageRank score. Passage recall@5 averages 78.2 against 73.4 for the NV-Embed-v2 embedder alone, with +5.0 on MuSiQue and +13.9 on 2Wiki; on NarrativeQA the F1 gain is negligible (25.9 vs 25.7). The ablation matters for cost: removing passage nodes costs 6.1 points (87.1 to 81.0), while removing the LLM 'recognition' filter costs only 0.7 (87.1 to 86.4). Query time is 1.2 s against 0.3 s for dense search on 11,656 passages. Theanine retrieves the whole linked timeline of a hit instead of top-k and scores 0.21 against 0.18 on its counterfactual TeaFarm test, with 72% against 68% human-judged retrieval accuracy. Hindsight adds spreading activation over causal and entity links as one of four fused channels, but reports no component ablation.

**La fonctionnalité.** A new retrieval channel on the normal (non-StoryArc) path. The extension keeps an in-memory graph per chat: one node per event, one node per canonical character, location and item (using the Entity tab's merges), and edges from `story_links` where they exist. At reply time the hybrid hits seed a PageRank run in JavaScript, and the top graph-ranked events that the hybrid search missed take a few reserved seats, as Agent Mode's seats do. The user sees, in 'Last retrieval', events marked 'reached through: <entity> / <link>'. The LLM filter is dropped, so no call is added.

**Où ça s'insère.** src/features/eventbase/eventbase-retrieval.js (new channel next to the hybrid merge), planner-seats-core.js (seat allocation), story-arc-events-cache.js and the public API's change-number cursor (keeping the graph current without a full scan), story-arc-entity-core.js (aliases), src/shared/retrieval-trace.js. New settings for seats, damping and entity weighting.

**Risques.** The main characters appear in most events and would dominate the walk, so entity nodes need inverse-frequency weights or a degree cap; this is my adaptation, not something the paper tested. `story_links` exist only when StoryArc has run, so the feature must work on entity edges alone. HippoRAG 2's gains are on multi-hop Wikipedia QA and are near zero on NarrativeQA, so the benefit on roleplay is unproven and should be judged with the retrieval trace. The Standard backend needs an event-list source.

**Papiers.**
- From RAG to Memory: Non-Parametric Continual Learning for Large Language Models (HippoRAG 2) — Bernal Jiménez Gutiérrez, Yiheng Shu, Weijian Qi, Sizhe Zhou, Yu Su (2025, ICML 2025). <https://arxiv.org/html/2502.14802v2>
- Towards Lifelong Dialogue Agents via Timeline-based Memory Management (Theanine) — Ong et al. (2025, NAACL 2025). <https://arxiv.org/html/2406.10996v3>
- Hindsight is 20/20: Building Agent Memory that Retains, Recalls, and Reflects — Chris Latimer, Nicoló Boschi, Andrew Neeser, Chris Bartholomew, Gaurav Srivastava, Xuan Wang, Naren Ramakrishnan (2025, arXiv preprint). <https://arxiv.org/html/2512.12818v1>

**Contrôle.**
- Papiers : yes. All three confirmed on arXiv with the cited titles, authors and years: HippoRAG 2 (2502.14802, ICML 2025), Theanine (2406.10996, NAACL 2025; first author Kai Tzu-iunn Ong, 9 authors), Hindsight (2512.12818, Dec 2025 preprint).
- Exactitude : yes, with one imprecision. HippoRAG 2 numbers all check: recall@5 78.2 vs 73.4, MuSiQue 74.7 vs 69.7, 2Wiki 90.4 vs 76.5, NarrativeQA F1 25.9 vs 25.7, ablation 87.1 / 81.0 without passage nodes / 86.4 without filter, damping 0.5, passage weight 0.05, 1.2 s vs 0.3 s, 11,656 passages. Theanine 0.21 vs 0.18 and 72% vs 68% confirmed (the human test is only 50 instances). Hindsight: spreading activation is confirmed and there is no component ablation, but activation also flows over temporal and semantic edges; entity and causal edges are only weighted higher.
- Nouveauté : new on the normal path. No PageRank or entity co-occurrence graph anywhere in src (grep). Partial neighbours: StoryArc's typed link walk in src/features/eventbase/story-arc-core.js (Qdrant only, LLM calls) and the Agent Mode seats in planner-seats-core.js.
- Faisabilité : yes. Pure JavaScript, no LLM or embedding call. Constraint: it needs the full event list per chat (story-arc-events-cache.js, Qdrant). On the Standard backend events are rebuilt from the embed text (parseEmbedText in eventbase-schema.js), so characters, locations and items are available but story_links are not.
- Note : prior_research 'extends' is accurate: the report's 'non adoptables' paragraph rejects HippoRAG's PPR because Qdrant has none and calls client-side 1-2 hop expansion unevaluated. The evidence for roleplay is weak: HippoRAG 2's gain is on multi-hop Wikipedia QA and is nil on NarrativeQA, and removing the LLM filter was tested on phrase nodes from OpenIE triples, not on character/location nodes. Hub characters will dominate unless down-weighted, as the idea admits. Ship behind a toggle and judge with the retrieval trace.

### 2. Version labels in the injected block: mark what is current and what is earlier

- **Verdict du vérificateur :** gardée
- **Valeur :** high: the model stops treating a broken oath, an old location or a former relationship as the present state, which is the most visible memory failure in long chats
- **Effort :** S: a grouping rule and a formatting change; the heuristics need tuning per event type
- **Coût à l'exécution :** None: no LLM call, no embedding, negligible CPU.
- **Par rapport à `vecttauri-research` :** extends: audit/03 axis 4 and report lever 18 (supersession with `valid_from` / `superseded_by` and a background reconcile pass). This adds the read-side half, supported by TEM's isolated measurement, and it delivers value before any write-time pass exists.
- **Déjà dans le code :** partial: events are shown in story order with relative-age labels in the Summarizer block; nothing says which of two conflicting events is the current one

**Ce que montre la recherche.** TEM stores facts as versioned records, retrieves the versions, orders them by source and labels the older ones as historical. With the facts and their order held identical, adding the labels raised entity hit rate by 17.14 to 55.95 points across four open-weight models, using 94 to 118 evidence tokens per answer; on LoCoMo it beat session-aware RAG by 7.92 and 10.58 points. STALE (400 scenarios, 1,200 queries) finds a gap between retrieving the updated evidence and acting on it: the best model reaches 55.2%, and implicit conflicts carry no explicit negation. MEME shows the hard limit: on questions where one change cascades to dependents, six memory systems average 3% and 2%.

**La fonctionnalité.** When the block is assembled, events that share a subject (same canonical characters and a state-like type such as relationship_change, promise_or_oath or a location or item change) are grouped; the newest is tagged 'current' and older ones 'earlier, changed since (see msg N)'. The user sees these tags in the injected block and in the Retrieval Inspector. A first version needs no stored field and no LLM call: it works from event type, entities and source window order. When the supersession fields from the roadmap land, the same renderer reads them.

**Où ça s'insère.** src/shared/eventbase-injection-core.js (block formatting, already orders events by story time), eventbase-reply.js, retrieval-trace.js, summarizer-injection.js (which already prints relative-age labels). One toggle and a per-type list.

**Risques.** A grouping heuristic can mislabel two different facts about the same people as versions of one fact; keep the wording soft ('earlier') and never drop the older event. The label text must stay stable across turns or it breaks the prompt-cache prefix. TEM's numbers are on persona facts, not story state. Cascading changes (MEME) are not solved by this.

**Papiers.**
- TEM: Temporal State Tracking Memory for Large Language Model Agents — Pengfeng Song, Yunkai Zhuang, Liye Shi (2026, arXiv preprint). <https://arxiv.org/abs/2610.21900>
- STALE: Can LLM Agents Know When Their Memories Are No Longer Valid? — Hanxiang Chao, Yihan Bai, Rui Sheng, Tianle Li, Yushi Sun (2026, arXiv preprint). <https://arxiv.org/abs/2605.06527>
- MEME: Multi-entity & Evolving Memory Evaluation — Seokwon Jung, Alexander Rubinstein, Arnas Uselis, Sangdoo Yun, Seong Joon Oh (2026, arXiv preprint). <https://arxiv.org/abs/2605.12477>

**Contrôle.**
- Papiers : yes. TEM (2610.21900, 15 Oct 2026), STALE (2605.06527, 7 May 2026) and MEME (2605.12477, 12 May 2026) all exist with the cited titles and authors.
- Exactitude : overstated on transfer. The numbers are right: TEM labels add 17.14-55.95 points with content and order held fixed, 94-118 tokens, LoCoMo gaps 7.92 and 10.58 (these are conservative lower-bound-minus-upper-bound gaps, not direct differences); STALE 55.2%; MEME 3% and 2%. But TEM computes version status at ingestion from explicit version groups of keyed facts (residence, occupation, drinks) and only renders the label at read time. A heuristic grouping with no stored field, which is what the first version proposes, is not what TEM measured.
- Nouveauté : partial. No current/earlier marking exists in src. src/shared/eventbase-injection-core.js already prints relative story-time labels on the main block (eventbase_relative_time), not only in the Summarizer block as the idea says, and orders events by story time.
- Faisabilité : yes. Formatting only, no call. Constraint: the grouping rule (same characters + state-like event_type) will produce false version pairs, and labels that change between turns break the prompt-cache prefix.
- Note : prior_research is misstated. audit/03 axis 4, point 3 already proposes labelling at injection ('[HISTORICAL / SUPERSEDED at msg #610]') plus a x0.2 penalty, so 'this adds the read-side half' is wrong. What is new is only the heuristic variant that needs no stored field, and TEM as isolated evidence for labels. Because TEM's gain depends on correct version groups, the heuristic version should be treated as a stopgap until the supersession fields (lever 18) exist.

### 3. Rule-based time anchoring and query-type routing, with no planner call

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: fixes 'when did we last...' and 'what happened before...' questions for users without StoryArc or Qdrant, and costs nothing per reply
- **Effort :** M: cue lists for five languages and a mapping from in-story time to message ranges; the filter itself is small
- **Coût à l'exécution :** None: no LLM call; the same number of searches, with a filter or different weights.
- **Par rapport à `vecttauri-research` :** extends: memory-architecture.md, which quotes LongMemEval's +6.8-11.3% but proposes no feature, and the feature map's 'no time-range queries' gap. This adds the weak-model failure from Table 4 as the reason to parse by rule, and SelRoute's no-LLM routing.
- **Déjà dans le code :** partial: StoryArc's router LLM classifies first_time / last_time shapes on Qdrant only; the normal path and the Standard backend have no time filter

**Ce que montre la recherche.** LongMemEval's time-aware query expansion extracts a time range from the question and narrows the search; it raises temporal-question recall by 11.3% on average with rounds as values (Table 4, e.g. recall@10 0.550 to 0.722), but only with GPT-4o as the expander. With Llama 3.1 8B the recall falls below the no-expansion baseline (0.384 vs 0.421 recall@5) because of hallucinated or missed time cues. SelRoute routes each query by a regex classifier (71.9% exact, 83.0% effective accuracy) to lexical, dense or hybrid search with no LLM: with predicted types it reaches recall@5 0.689 against 0.666 for uniform hybrid and 0.653 for lexical only. It also finds dense vectors add noise for knowledge-update queries. Hindsight uses a rule-based date parser as a fourth retrieval channel.

**La fonctionnalité.** A small rule parser reads the last user message, in the supported languages, for time cues ('last time', 'the first time', 'before the siege', 'yesterday', 'back in chapter 2', an in-story date). A cue becomes a range filter on message index or `scene_time`, or a sort (earliest / latest match), applied to the existing search. A second rule picks channel weights by query kind, for example lexical-heavy for 'what is X now' and dense for vague recollection. The user sees the parsed cue and the chosen route in 'Last retrieval' and can try queries in the Query Tester. Agent Mode can still supply a range when its planner is on.

**Où ça s'insère.** eventbase-reply.js and eventbase-search.js (query building), hybrid-search.js (per-query weights), vector-backend filters (payload range on source_window_start), story-language.js and keyword-search/ (per-language cue lists), diagnostics/query-tester.js, retrieval-trace.js.

**Risques.** `scene_time` is free text, so in-story dates can only be matched loosely; message-index ranges are the reliable part. A wrong cue narrows recall, so the filtered search should be merged with the unfiltered one, not replace it. SelRoute is a single-author preprint whose routing table was fitted on 51 instances and whose oracle-to-predicted gap is large; treat its weights as a starting point to A/B, not as defaults.

**Papiers.**
- LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory — Di Wu, Hongwei Wang, Wenhao Yu, Yuwei Zhang, Kai-Wei Chang, Dong Yu (2025, ICLR 2025). <https://arxiv.org/html/2410.10813v2>
- SelRoute: Query-Type-Aware Routing for Long-Term Conversational Memory Retrieval — Matthew McKee (2026, arXiv preprint). <https://arxiv.org/html/2604.02431v1>
- Hindsight is 20/20: Building Agent Memory that Retains, Recalls, and Reflects — Chris Latimer, Nicoló Boschi, Andrew Neeser, Chris Bartholomew, Gaurav Srivastava, Xuan Wang, Naren Ramakrishnan (2025, arXiv preprint). <https://arxiv.org/html/2512.12818v1>

**Contrôle.**
- Papiers : yes. LongMemEval (2410.10813, ICLR 2025), SelRoute (2604.02431, 2 Apr 2026, single author Matthew McKee) and Hindsight (2512.12818) all confirmed.
- Exactitude : overstated in two places. LongMemEval: +11.3% (rounds) and +6.8% (sessions) are confirmed, and 0.550 to 0.722 is the recall@10 row with fact-augmented keys. Llama 3.1 8B falls below the no-expansion baseline only with plain keys (0.384 vs 0.421 recall@5); with fact keys it is mixed (round recall@10 0.570 vs 0.550). Hindsight's temporal channel is a rule-based date parser with a flan-t5-small fallback, so not purely rules. SelRoute figures are right: 71.9% / 83.0%, 0.689 vs 0.666 vs 0.653 (oracle 0.711), routing table fitted on a 51-instance hard subset of the evaluation data itself, and the classifier is only 38.9% accurate on knowledge-update queries.
- Nouveauté : partial. StoryArc's router classifies first_time / last_time (src/features/eventbase/story-arc-core.js, TIME_SHAPES), with an LLM and on Qdrant only. The normal path has no time filter: no range filter is passed in eventbase-search.js or hybrid-search.js.
- Faisabilité : yes on Qdrant, hard on Standard. The Qdrant list/query routes accept a filter (vector-backend/qdrant.js). On the Standard backend the event is rebuilt from embed text and parseEmbedText does not recover message order, so only the stored index (source_window_end, eventbase-store.js:459) could be used and the filter would run in JS after the search. scene_time is free text. Cue lists are needed for five languages.
- Note : prior_research 'extends' is accurate: memory-architecture.md quotes LongMemEval's +6.8-11.3% without making it a lever. The gain cited comes from an LLM expander on dated real-world sessions; a regex parser on in-story time is untested, and the parsed range must be merged with the unfiltered search as the idea says. The query-type routing half rests on one single-author preprint whose table was fitted on its own test data; keep the time-cue half and treat the channel-weight routing as an A/B experiment only.

### 4. Lexical-only enrichment: aliases and fact keys go to the sparse channel, not the dense vector

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: name, nickname and title lookups stop failing, which users notice at once in casts with many characters
- **Effort :** M: the text split is small, but changing the dense text needs a re-embed, so it must be versioned and optional per collection
- **Coût à l'exécution :** None per reply. A one-time sparse rewrite per collection; a full re-embed only if the user opts into the slimmer dense text.
- **Par rapport à `vecttauri-research` :** extends: memory-architecture.md, which cites fact-augmented keys (+9.4%) without turning them into a lever. New here is SelRoute's finding that enrichment belongs on the lexical side only, and the use of the existing alias table as the enrichment source.
- **Déjà dans le code :** partial: the sparse text already appends keywords to the same text the dense vector uses; aliases are not indexed and the dense text carries all the list fields

**Ce que montre la recherche.** LongMemEval's fact-augmented keys (index each item under extra extracted facts) improve recall@k by 9.4% and answer accuracy by 5.4% on average (Table 3: recall@10 0.692 to 0.784). SelRoute then separates the two channels: adding enrichment terms helps lexical search but generally degrades dense search, because the extra terms pull the single embedding away from the item's meaning. It also reports that a storage-time pass which replaced raw content with processed metadata cut weighted recall@5 from 0.829 to 0.145.

**La fonctionnalité.** The text embedded for the dense vector is slimmed to type, summary, cause and result, while the sparse / BM25 text gains terms that never go into the embedding: every alias of each character from the Entity tab, sub_tags, item and location names, and open-thread phrases. A user who calls a character by a nickname or title then finds events stored under the full name. 'Last retrieval' shows which channel matched. Existing collections are upgraded by rewriting sparse vectors only, with no re-embedding, when just the lexical side changes.

**Où ça s'insère.** eventbase-schema.js buildEmbedText (dense text), vector-backend/qdrant.js and collection-export.js where `encodeSparseVector(textWithKeywordSuffix(...))` is built, corpus-stats.js (BM25 on the Standard backend), story-arc-entity-core.js (alias source), tokenizer-lock.js.

**Risques.** Slimming the dense text may lower recall for queries that matched on a location or item through the embedding; ship the lexical enrichment first and A/B the dense change with the Compare tooling. Alias merges change over time, so sparse vectors need refreshing after a merge or split. SelRoute's enrichment was rule-based hypernyms on an English benchmark, not roleplay aliases.

**Papiers.**
- SelRoute: Query-Type-Aware Routing for Long-Term Conversational Memory Retrieval — Matthew McKee (2026, arXiv preprint). <https://arxiv.org/html/2604.02431v1>
- LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory — Di Wu, Hongwei Wang, Wenhao Yu, Yuwei Zhang, Kai-Wei Chang, Dong Yu (2025, ICLR 2025). <https://arxiv.org/html/2410.10813v2>

**Contrôle.**
- Papiers : yes. SelRoute (2604.02431) and LongMemEval (2410.10813) confirmed.
- Exactitude : yes. LongMemEval Table 3: 0.692 to 0.784 recall@10, +9.4% recall@k and +5.4% accuracy on average. SelRoute: enrichment helps the lexical index and degrades embedding search (except multi-session queries), and the storage-time rewrite cut weighted recall@5 from 0.829 to 0.145. The enrichment tested was hand-built English vocabulary (210 hypernyms, 70 action bridges, 13 topic rooms), not aliases.
- Nouveauté : partial. Index-side alias enrichment does not exist: the sparse text is the dense text plus keywords (textWithKeywordSuffix in src/features/vector-backend/stored-chunk.js, used in qdrant.js:373 and collections/collection-export.js:452). But query-side alias expansion already exists: entitySearchText and buildEntityNameWriter in src/features/eventbase/story-arc-entity-core.js add a character's other names to the search text, under StoryArc only (story-arc-retrieval.js:321, 372).
- Faisabilité : yes for the lexical part, hard for the upgrade path. There is no partial vector update in the transport (grep: only payload writes via writeStoredFields), so a sparse-only rewrite means re-upserting each point with its stored dense vector, as the import path does. Slimming the dense text needs a full re-embed and breaks parseEmbedText on the Standard backend, which recovers characters, locations and items from that text.
- Note : prior_research 'extends' is accurate (memory-architecture.md cites fact-augmented keys without a lever). A much cheaper first step was missed: reuse the existing entitySearchText on the normal path so the query carries the aliases, with no change to stored vectors and no refresh after a merge or split. Drop or defer the dense-text slimming: it is the risky half, its evidence is one preprint, and it conflicts with the Standard backend's text round-trip.

### 5. Memory-aware extraction: the extractor sees its nearest stored events and writes only what is new or changed

- **Verdict du vérificateur :** gardée
- **Valeur :** high: fewer duplicate and trivial events means the 10 retrieved seats carry more distinct story, and updates get linked at the moment they are written
- **Effort :** M: prompt, schema and one pre-search; variable-size windows are a separate, larger step because window records are keyed by message hash
- **Coût à l'exécution :** One embedding and one vector search per window at sync time, a few hundred more prompt tokens per extraction call, no extra LLM call, nothing on the reply path.
- **Par rapport à `vecttauri-research` :** extends: memory-architecture.md Q4, which says over-extraction should be measured and needs a second-pass judge, and lever 18's background reconcile pass. This moves the check into the extraction call itself, so it costs no extra call.
- **Déjà dans le code :** partial: 'Compact collection' removes repeat extractions after the fact, and retrieval dedups near-duplicates; the extractor itself receives no stored events (confirmed in eventbase-extractor.js)

**Ce que montre la recherche.** Nemori retrieves existing memories for a new episode, has the LLM predict the episode from them, and stores only the gap between prediction and the real conversation. On LoCoMo it scores 0.744 (gpt-4o-mini) against 0.613 for Mem0 and 0.585 for Zep, using 2,745 tokens per query against 23,653 for full context; its direct-extraction variant scores 0.518, but that comparison changes more than one thing and is not a clean ablation. Nemori also cuts episodes at detected topic boundaries (confidence above 0.7, or 25 messages). A-MAC scores each candidate memory on five factors, with one LLM call for utility and rules for novelty, recency and content type; it reports F1 0.583 on LoCoMo, 31% lower latency, and content type as the strongest factor. LightMem's ablation shows that removing topic segmentation lowers accuracy by 6.3 points (GPT) and 5.4 (Qwen). RMM's write step retrieves the most similar stored memories and has the LLM choose Add or Merge; with that step alone, LongMemEval recall@5 goes from 54.3 to 57.4.

**La fonctionnalité.** Before a window is extracted, the extension searches the chat's collection with the window text and adds the top 5 to 8 stored events to the extraction prompt as 'already known'. The extractor returns only events that add or change something, and may mark an event as 'updates <event_id>'. That pointer feeds the version labels and the planned supersession fields at no further cost. Optionally, auto-sync cuts a window at a scene break, detected by a drop in similarity between adjacent turns, instead of every fixed turn. The user sees fewer near-duplicate events and an 'updates' link in the Database Browser.

**Où ça s'insère.** eventbase-extractor.js and prompts-i18n.js (prompt and a new optional output field), eventbase-workflow.js (pre-search per window; window boundaries), eventbase-schema.js (new optional field, schema 1.5), embedding-cache.js, eventbase-compaction*.js (less to compact).

**Risques.** A model told what is known may skip an event that repeats in a meaningful way (a second betrayal); the prompt must say that a recurrence is a new event. Retrieved events placed in the prompt reduce prefix caching for the extraction call. The 'updates' pointer will sometimes be wrong, so it should stay a soft link the user can remove. With up to 8 windows extracted at once, later windows do not see events from earlier ones in the same batch.

**Papiers.**
- Nemori: Self-Organizing Agent Memory Inspired by Cognitive Science — Jiayan Nan, Wenquan Ma, Wenlong Wu, Yize Chen (2025, arXiv preprint). <https://arxiv.org/html/2508.03341v3>
- Adaptive Memory Admission Control for LLM Agents (A-MAC) — Guilin Zhang, Wei Jiang, Xiejiashan Wang, Aisha Behr, Kai Zhao, Jeffrey Friedman, Xu Chu, Amine Anoun (2026, arXiv preprint). <https://arxiv.org/abs/2603.04549>
- LightMem: Lightweight and Efficient Memory-Augmented Generation — Jizhan Fang, Xinle Deng, Haoming Xu, Ziyan Jiang, Yuqi Tang, Ziwen Xu, Shumin Deng, Yunzhi Yao, Mengru Wang, Shuofei Qiao, Huajun Chen, Ningyu Zhang (2025, arXiv preprint (v4)). <https://arxiv.org/html/2510.18866v4>
- In Prospect and Retrospect: Reflective Memory Management for Long-term Personalized Dialogue Agents — Zhen Tan, Jun Yan, I-Hung Hsu, Rujun Han, Zifeng Wang, Long T. Le, Yiwen Song, Yanfei Chen, Hamid Palangi, George Lee, Anand Iyer, Tianlong Chen, Huan Liu, Chen-Yu Lee, Tomas Pfister (2025, ACL 2025). <https://arxiv.org/html/2503.08026v2>

**Contrôle.**
- Papiers : partly. arXiv 2508.03341 exists, but its current version (v4, Apr 2026) is retitled 'What Deserves Memory: Adaptive Memory Distillation for LLM Agents' with Wenquan Ma first; the cited v3 carries the Nemori title and authors as given. A-MAC (2603.04549), LightMem (2510.18866) and RMM (2503.08026, ACL 2025) confirmed as cited.
- Exactitude : yes, with one correction. Nemori v3: 0.744 vs Mem0 0.613 and Zep 0.585, 2,745 vs 23,653 tokens, direct-extraction variant 0.518, boundary confidence 0.7 or 25 messages; full context scores 0.723, so Nemori only edges it. A-MAC: F1 0.583, 31% lower latency, type prior strongest (0.583 to 0.476 without it); but novelty is Sentence-BERT embedding dissimilarity, not a rule, so only confidence, recency and type prior are rule-based. LightMem 6.3 / 5.4 confirmed. RMM 54.3 to 57.4 recall@5 confirmed (accuracy moves only 58.8 to 59.6).
- Nouveauté : new in code. src/features/eventbase/eventbase-extractor.js passes no stored events to the prompt, and no 'updates' field exists in eventbase-schema.js. Partial after-the-fact forms: eventbase-compaction*.js and retrieval dedup.
- Faisabilité : yes. One embedding and one search per window at sync time, off the reply path. Constraints: up to 8 windows run at once so batch-mates do not see each other; the added events reduce prefix caching of the extraction prompt; weak local models may over-suppress. Scene-break windows are hard because window records are keyed by message hash (eventbase-window-record-core.js).
- Note : prior_research understates the overlap. audit/03 axis 4, point 2 already proposes, at ingestion, a top-5 nearest-neighbour search for mutator events followed by a NOOP / SUPERSEDE mini-call, and section 2.2 item 3 proposes Mem0-style ADD / UPDATE / SUPERSEDE / NOOP with a provenance pointer. The only new part is folding that check into the extraction call so no extra call is made. No cited paper tests that exact form: Nemori uses separate predict and distil calls, RMM a separate Add/Merge call, so the 'no extra call' variant is unmeasured. Keep the scene-break windows as a separate later item.

### 6. Lazy state trackers: per-subject state chains that update only when the scene needs them

- **Verdict du vérificateur :** gardée
- **Valeur :** high: the model keeps track of who is injured, where people are and which promises are still open, across thousands of messages, without re-reading history
- **Effort :** L: new store, selection logic, update prompts per tracker type, UI with edit and undo
- **Coût à l'exécution :** Background only: about one small LLM call per relevant tracker with unseen events, capped per turn (for example 2). No call on the reply path; the block uses the last synced state, so it can lag by one turn.
- **Par rapport à `vecttauri-research` :** extends: audit/03 axis 4 (supersession at event level) and the existing Story State. This adds per-subject state chains, lazy on-demand updating with a sync point, and closing of open threads, with the first role-play-specific measurement.
- **Déjà dans le code :** partial: Story State is one global note rewritten every 3 windows; Entity-Lore writes character profiles at event-count thresholds; `open_threads` are stored but never closed

**Ce que montre la recherche.** Bookmarks is built for role-play. A bookmark is a titled note of type concept, state or behavioural, with a sync point marking how far in the story it has been updated. An LLM proposes up to three bookmarks for the current scene; a selected bookmark processes only the story it has not yet seen (for state: do nothing, modify the current node, or append a successor), and unselected ones are left alone. On a multiple-choice role-play test it reaches 45.42% against 39.44% for the strongest baseline and 35.21% for plain prompting, and next-action scores rise on all six story sets. Removing state bookmarks costs 5.06 points and behavioural ones 2.97. Reuse cuts output tokens to between 1/8.1 and 1/32.6 of the no-reuse cost. DREAM builds causally linked events plus profiles with stable traits and event-driven change, and reports state of the art on three role-play benchmarks, without numbers in its abstract.

**La fonctionnalité.** A 'Trackers' panel beside Story State. Each tracker is a named subject (a relationship, a character's condition or whereabouts, a faction's standing, an open promise) holding a short chain of states with the message range of each. Trackers are proposed from `open_threads` and state-like events, or added by hand. After each reply the background sync updates only the trackers whose subject appears in the current scene, reading only the events added since that tracker's sync point. The injected block shows the current state of the trackers relevant to the scene, with one earlier state. A promise that is fulfilled gets closed. The user can edit, lock and undo, as with Story State.

**Où ça s'insère.** src/features/vecttauri/ (Story State module, its lock, undo and rebuild code), entity-lore/ (trigger and catch-up pattern), eventbase-chat-sync.js (post-reply background step), eventbase-pins.js / Core Facts block (injection), generation-rate-limiter.js.

**Risques.** Bookmarks was measured on published stories with next-action prediction, not on live chats, and its selection step uses an LLM per scene; selecting by entity match instead is cheaper but untested. A wrong state written once keeps being injected, so trackers need the same lock, edit and rebuild controls as Story State. This overlaps Story State and Entity-Lore; it should replace Story State's 'open threads' section, not add a third copy.

**Papiers.**
- Bookmarks: Checkpoint-Accelerated Active Grounding for Role-playing — Letian Peng, Ziche Liu, Yiming Huang, Longfei Yun, Kun Zhou, Yupeng Hou, Jingbo Shang (2026, arXiv preprint). <https://arxiv.org/html/2605.14169>
- TEM: Temporal State Tracking Memory for Large Language Model Agents — Pengfeng Song, Yunkai Zhuang, Liye Shi (2026, arXiv preprint). <https://arxiv.org/abs/2610.21900>
- DREAM: LLM-based Dynamic Role-playing via Event-Aware Memory Graph — Zhihao Xiao, Mengting Li, Xintao Wang, Linfeng Li, Limin Shui, Mengqi Ji, Borui Cai (2026, KDD 2026). <https://arxiv.org/abs/2608.05170>

**Contrôle.**
- Papiers : partly. arXiv 2605.14169 exists with the cited authors, but v2 (Sep 2026) is retitled 'BOOKMARKS: Efficient Active Storyline Memory for Role-playing'; the cited title is v1's. TEM (2610.21900) and DREAM (2608.05170, accepted at KDD 2026) confirmed.
- Exactitude : yes. Bookmarks: three types, sync point, at most three proposed per round, state operations none / modify_current / append_state, 45.42% vs 39.44% vs 35.21%, ablations -5.06 and -2.97, no-reuse output cost 8.1x to 32.6x, gains on all story sets. The paper also reports that disabling reuse gives comparable accuracy, so reuse is a cost saving only. DREAM's abstract has no numbers, as stated.
- Nouveauté : partial. Story State (src/features/vecttauri/, story_state_enabled) is one global note with a 'GOALS AND OPEN THREADS' section (story-state-prompts.js), lock, undo and rebuild. Entity-Lore writes per-character profiles. No per-subject state chain, sync point or thread closing exists.
- Faisabilité : hard. Background LLM calls only, so the reply time limit is not at risk, but each tracker update is another call on the user's provider and shares generation_rate_limit with extraction. Bookmarks selects trackers with an LLM call per scene; selecting by entity match is untested. New store, fork/export handling and UI.
- Note : prior_research misses one overlap: audit/03 section 2.1 (trackers row: WorldTracker, Chronicle) already proposes per-section locks and an approval queue for Story State, which is the same direction. The idea is right that this must replace Story State's open-threads section and not add a third summary. Bookmarks was measured on published stories with a strong model; a wrong state written by a small local model will be injected every turn, so lock, edit and rebuild are required from the first version.

### 7. Chapter and saga layer built over contiguous story time, inserted online

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: 'what has happened so far' and plot-level questions get compact, ordered answers, and long chats use fewer tokens per reply
- **Effort :** L: new node kind through storage, export, fork, retrieval and UI; the summarising itself is simple
- **Coût à l'exécution :** Background only: about one LLM call each time a scene closes and one when a chapter closes, far fewer than one per event. Frozen nodes never change, so their text is stable for prompt caching. One embedding per node.
- **Par rapport à `vecttauri-research` :** extends: audit/03 axis 6 and report lever 21, which propose clustering the link graph and summarising clusters (RAPTOR, H-MEM). This changes the construction to contiguous time segments, frozen once closed, with online insertion costs from MemTree.
- **Déjà dans le code :** partial: StoryArc sizes a time-ordered block per query, and Entity-Lore and Story State are other summaries; no stored node above the event exists

**Ce que montre la recherche.** MemTree inserts each new item top-down into a tree and rewrites only the summaries on its path: 3.27 LLM calls per insertion on average and about 10 s, against roughly 3,750 calls to rebuild a RAPTOR tree. Accuracy is close to the offline methods (MultiHop RAG 80.5 against RAPTOR 81.0 and GraphRAG 78.3; QuALITY 59.8 against RAPTOR 59.0), and it beats a flat memory stream on temporal queries (68.4 against 59.3). SegTreeMem builds the tree over utterances in chronological order with a rightmost-frontier update; its permutation analysis attributes the gain over flat, graph and clustering-tree baselines to keeping time order (the abstract gives no figures). TiMem's temporal tree reaches 75.30% on LoCoMo and 76.88% on LongMemEval-S while cutting recalled memory length by 52.20%.

**La fonctionnalité.** Events are grouped into scenes, scenes into chapters, chapters into a saga note, by position in the chat, not by topic clustering. Only the newest scene and chapter are open; when one fills, by event count or a scene break, it is summarised once and frozen, with links to its member events. Retrieval searches summaries and events together; a matching chapter node can stand in for several of its events when the token budget is short, and broad questions get chapter nodes first. The user sees a collapsible timeline (saga, chapters, scenes, events) in the Database Browser and can rename, re-cut or regenerate a node.

**Où ça s'insère.** eventbase-store.js and eventbase-schema.js (a node kind and parent id in the payload), eventbase-chat-sync.js (background step after extraction), eventbase-retrieval.js, story-arc-core.js ('bigger_plot' recipe), summarizer-injection.js, eventbase-fork*.js (branches copy the tree), Database Browser.

**Risques.** A roleplay that interleaves two plot lines gets chapters that mix them; the link graph still serves thread questions, so this layer complements it. Edits and 'read again' on old messages make a frozen summary stale and need a 'stale' flag and regeneration. MemTree only matches RAPTOR in accuracy, so the gain is cost and currency, not quality; SegTreeMem's size of effect is not in its abstract.

**Papiers.**
- From Isolated Conversations to Hierarchical Schemas: Dynamic Tree Memory Representation for LLMs (MemTree) — Alireza Rezazadeh, Zichao Li, Wei Wei, Yujia Bao (2024, arXiv preprint). <https://arxiv.org/html/2410.14052v3>
- Temporal Order Matters for Agentic Memory: Segment Trees for Long-Horizon Agents — Yifan Simon Liu, Liam Gallagher, Faeze Moradi Kalarde, Jiazhou Liang, Armin Toroghi, Scott Sanner (2026, arXiv preprint). <https://arxiv.org/abs/2606.04555>
- TiMem: Temporal-Hierarchical Memory Consolidation for Long-Horizon Conversational Agents — Kai Li, Xuanqing Yu, Ziyi Ni, Yi Zeng, Yao Xu, Zheqing Zhang, Xin Li, Jitao Sang, Xiaogang Duan, Xuelei Wang, Chengbao Liu, Jie Tan (2026, ACL 2026 Findings). <https://arxiv.org/abs/2601.02845>

**Contrôle.**
- Papiers : yes. MemTree (2410.14052, Oct 2024, v3 Mar 2025), SegTreeMem (2606.04555, 3 Jun 2026) and TiMem (2601.02845, ACL 2026 Findings) confirmed with the cited authors.
- Exactitude : yes, with one omission. MemTree: 3.27 calls per insertion, about 10 s, about 3,750 calls for RAPTOR, MultiHop RAG 80.5 / 81.0 / 78.3, temporal 68.4 vs 59.3, QuALITY 59.8 vs RAPTOR 59.0. Omitted: GraphRAG scores 62.8 on QuALITY, above MemTree. TiMem 75.30%, 76.88% and 52.20% confirmed. SegTreeMem's abstract gives no figures, as stated; its body was not read.
- Nouveauté : new in code. No node above the event exists in src (no record_level, parent id, arc or saga kind). Partial forms: StoryArc's per-query block, Story State, Entity-Lore.
- Faisabilité : hard. Background calls only, roughly one per closed scene or chapter, so the reply limit is safe. The work is storage: a new node kind through eventbase-store.js, export/import, fork copy, compaction, read-again (stale summaries) and the Database Browser. On the Standard backend only text, hash and index are stored, so parent links have nowhere to live.
- Note : prior_research overstates the change. audit/03 axis 6 already builds arcs 'every 50-100 messages' as one of its two options, which is contiguous position, and already has saga nodes, drill-down and regenerable nodes (also report lever 21 and roadmap H2.3). What is new is freezing closed nodes, MemTree's per-insertion cost and the order-preservation argument. MemTree itself is a topic-clustered tree, not a time tree, and only matches RAPTOR; the time-order argument rests on SegTreeMem and TiMem. Treat this as a refinement of lever 21, not a separate feature.

### 8. Change notes: pre-computed 'how this evolved' memories linking distant events

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: helps most on smaller local models, which cannot infer a long arc from ten scattered events inside one reply
- **Effort :** M: candidate pairing, one prompt, a derived-event kind with provenance; storage and retrieval paths are reused
- **Coût à l'exécution :** Background only: one LLM call per matched pair, capped per pass (for example 5). Nothing on the reply path. One embedding per note.
- **Par rapport à `vecttauri-research` :** extends: memory-architecture.md Q1/Q2 (consolidation, A-Mem evolution, Generative Agents reflection) and lever 21. This adds pairwise typed change notes rather than cluster summaries, the small-model result, and PREMem's mixed ablation as a caution.
- **Déjà dans le code :** partial: StoryArc writes typed links (continues / caused_by / reveals) between events but no text describing the change; Entity-Lore summarises per character

**Ce que montre la recherche.** PREMem moves cross-session reasoning to write time. New memory clusters are matched to older ones by centroid similarity (threshold 0.6), and for each matched pair an LLM writes a reasoning note typed as extension, accumulation, refinement, transformation or connection; the notes are stored and retrieved like memories. Small models then approach large ones: gpt-4.1 nano with PREMem scores 58.7 on LongMemEval and 58.8 on LoCoMo, above every baseline run on the larger gpt-4.1 (best 55.9 and 57.1). The ablation is mixed: removing the reasoning step costs 3 to 5% on LoCoMo, but on LongMemEval two Qwen models score slightly higher without it. Theanine links memories with typed relations (Changed, Cause, Reason, HinderedBy, React, Want, SameTopic), deletes nothing, and loses Mauve (41.52 to 39.69) when the typed linking is removed. ComoRAG's read-time alternative, an iterative probe loop of up to 5 cycles, lifts multiple-choice accuracy on long narratives from 64.19% to 72.93%, at a cost of several LLM calls per question.

**La fonctionnalité.** A background pass, on idle or every N windows, pairs each new group of events with older groups about the same subjects, found by embedding similarity and shared characters. One LLM call per matched pair writes a short typed note, for example 'transformation: A and B were rivals (msgs 120-140) and are sworn allies since msg 840'. Notes are stored as derived events with their source event ids, shown with a distinct mark, searched with the rest, and regenerable or deletable. For questions that need them, the reply model receives the conclusion directly, with no multi-step planner at reply time.

**Où ça s'insère.** eventbase-store.js and eventbase-schema.js (derived-event flag and source ids), eventbase-chat-sync.js (background trigger), story-arc-links.js (candidate pairs can reuse existing links), eventbase-retrieval.js (a seat cap for derived notes), Database Browser, generation-rate-limiter.js.

**Risques.** The evidence is mixed: PREMem's own ablation shows no gain for some models on LongMemEval. A note is an inference and can be wrong, and a wrong note is then retrieved as fact; notes need provenance, a visible mark and a lower default weight than source events. Notes go stale when a third event changes the picture, so they need regeneration when their sources gain a successor. Overlaps the planned saga nodes if both are built.

**Papiers.**
- Pre-Storage Reasoning for Episodic Memory: Shifting Inference Burden to Memory for Personalized Dialogue (PREMem) — Sangyeop Kim, Yohan Lee, Sanghwa Kim, Hyunjong Kim, Sungzoon Cho (2025, EMNLP 2025 Findings). <https://arxiv.org/html/2509.10852v1>
- Towards Lifelong Dialogue Agents via Timeline-based Memory Management (Theanine) — Ong et al. (2025, NAACL 2025). <https://arxiv.org/html/2406.10996v3>
- ComoRAG: A Cognitive-Inspired Memory-Organized RAG for Stateful Long Narrative Reasoning — Juyuan Wang, Rongchen Zhao, Wei Wei, Yufeng Wang, Mo Yu, Jie Zhou, Jin Xu, Liyan Xu (2025, AAAI). <https://arxiv.org/html/2508.10419v3>

**Contrôle.**
- Papiers : yes. PREMem (2509.10852, EMNLP 2025 Findings), Theanine (2406.10996, NAACL 2025) and ComoRAG (2508.10419) confirmed. ComoRAG's venue is AAAI 2026.
- Exactitude : yes, with two corrections. PREMem: threshold 0.6, five pattern types, gpt-4.1-nano 58.7 / 58.8, ablation 3.2-5.4% on LoCoMo and mixed on LongMemEval (Qwen2.5-14B +0.5, Qwen2.5-72B +3.5 and gpt-4.1-mini +0.4 without the step). The best gpt-4.1 baseline on LoCoMo is 57.3 (HippoRAG 2), not 57.1. Theanine's seven relations, no deletion and Mauve 41.52 vs 39.69 confirmed. ComoRAG: max 5 cycles, 72.93% on EN.MC; the 64.19% baseline is HippoRAG 2 + IRCoT, already a multi-step method.
- Nouveauté : new in code. No derived-event kind or reasoning note exists in src. Partial forms: typed links without text (story-arc-links.js), Entity-Lore profiles.
- Faisabilité : yes. Background only, one LLM call per matched pair with a cap, one embedding per note; storage and retrieval paths are reused on Qdrant. Constraint: payload flags for 'derived' and source ids need the Qdrant payload, so not on the Standard backend.
- Note : prior_research 'extends' is fair but misses that audit/03 axis 4's 'Idle Dreaming' background pass and the report's MindMemOS 'dreaming' row cover the same slot (a background pass over clusters of related events); this idea changes its output from supersession fields to text notes. Lowest-confidence idea of the eight: PREMem's own ablation shows no gain for three of six models on LongMemEval, a wrong note is retrieved as fact, and it overlaps both the saga nodes and the state trackers. Build only after one of those, with a lower default weight and a seat cap as the idea says.

## Retrieval quality

Retrieval quality for RAG, applied to an event-memory store for long roleplay. I read the prior notes (audit/03, the 21-lever report, memory-architecture.md, long-context.md and the reranker section of performance.md) and opened 25 paper pages. One further page (DeFuzzRAG, AAAI 2026) refused access, so it is not cited.

What the prior files already hold, and which I therefore do not restate: token budget and lost-in-the-middle ordering (Axe 1, rank 16), RAPTOR / saga nodes (rank 21), HippoRAG and GraphRAG (judged not runnable in Qdrant), the RRF k A/B (rank 15), supersession (Axe 4), and a rejection of a default CPU cross-encoder and of multivectors. They do not contain HyDE / Query2doc, contextual chunk headers, late chunking, MMR or diversity, when-to-retrieve gating, CRAG-style filtering, sufficient-context checks, LLM listwise reranking, convex-combination fusion or time-scoped queries. A grep of src/ finds none of these either; the only overlaps are Agent Mode (multi-query decomposition with name resolution) and StoryArc (a router plus a "cut" call), both Qdrant-only and off by default.

Three patterns from the reading shape the proposals:
- Index-side work is cheaper than query-side work. Contextual headers and question-shaped keys are paid once at extraction, inside a call that already exists, and cost nothing per reply.
- The zero-LLM selection steps (diversity under a budget, tuned score fusion, a non-LLM retrieval gate) have the best benefit per cost and also run on the Standard backend, which Agent Mode and StoryArc do not.
- Query-time LLM steps (hypothetical event, listwise cut) only fit the reply time limit if they run in parallel with the base search, have a hard deadline and fall back to the base result. LongMemEval also shows that query expansion by a weak model lowers recall, so these must be opt-in and measurable.

Caveats: most abstracts give no numbers, so I quote figures only where I read them (Anthropic's post, LongMemEval tables, Bruch et al. tables, Query2doc, DF-RAG, Step-Back, SELF-multi-RAG). All of these were measured on QA or document corpora, not roleplay; the prior report's warning against treating literature numbers as guarantees applies. Every idea below would be far easier to judge once the in-UI recall harness (rank 20, still unbuilt) exists.

Ideas are ordered by my estimate of benefit per cost. Not proposed, deliberately: late chunking (needs token-level embeddings, which the user's remote embedding providers do not expose; idea 1 is the practical substitute), ColBERT late interaction (prior notes reject multivectors for short events and I found nothing that overturns that), FLARE and Self-RAG as designed (need token log-probabilities or a fine-tuned model), FIRST single-token reranking (needs logits).

### 9. Scene-context header on every embedded event (contextual retrieval without an extra LLM call)

- **Verdict du vérificateur :** gardée
- **Valeur :** high: recurring settings and recurring casts are the norm in chats of thousands of messages, and disambiguating "which time" is exactly what flat event embeddings miss.
- **Effort :** M: the text change is small, but parseEmbedText must stay reversible for the Standard backend, the tokenizer lock and embedding cache keys change, and old collections need a re-embed path.
- **Coût à l'exécution :** Zero per reply. Zero extra LLM calls at sync if the header is built from existing fields; about 20-40 extra output tokens per event if the extractor writes it. One-off re-embedding of existing events for users who opt in.
- **Par rapport à `vecttauri-research` :** new: the prior files have no contextual retrieval, contextual headers or late chunking. Loosely related to rank 21 (saga nodes), which would later supply the arc label.
- **Déjà dans le code :** partial: buildEmbedText already appends TIME / LOCS / CHARS lines, and extraction already rewrites messages into self-contained summaries, which is a form of decontextualisation. No scene, arc or alias-canonical context is embedded.

**Ce que montre la recherche.** Anthropic prepends 50-100 tokens of chunk-specific context to each chunk before embedding it and before building the BM25 index. Top-20 retrieval failure rate fell from 5.7% to 3.7% (-35%) with contextual embeddings, to 2.9% (-49%) with contextual BM25 added, and to 1.9% (-67%) with a reranker on top. These are vendor-internal evaluations on document corpora. Late chunking reaches a similar goal on the embedding side (pool chunk vectors after the transformer has seen the whole document); its abstract gives no numbers and it needs token-level embeddings that remote providers do not return.

**La fonctionnalité.** Each event's embedded text and sparse vector gain a one-line header describing where it sits in the story: for example the arc or chapter label, the scene's place and time, and canonical character names after the Entity tab's alias merges. Today buildEmbedText (src/features/eventbase/eventbase-schema.js:310) emits only the event's own fields, so two tavern brawls 800 messages apart embed almost identically and a query such as "the fight during the siege" cannot tell them apart. The header comes from data that already exists at write time (Story State's where/when, scene_time, locations, alias map), or from one extra short output field `context` in the existing extraction call. It is used for the vector and sparse text only, never injected. Existing collections pick it up through "Read windows already read again" or a re-embed-by-id pass. A toggle and a Query Tester side-by-side let the user compare.

**Où ça s'insère.** buildEmbedText and parseEmbedText in eventbase-schema.js (schema 1.5), the extraction prompt in prompts-i18n.js, the client-side sparse-vector builder in keyword-search/, Story State as the header source, the re-read flow in eventbase-read-again*.js.

**Risques.** Events are short and already fairly self-contained, so the gain will be smaller than Anthropic's figures for raw 800-token chunks. A header shared by a whole scene makes that scene's events more alike, which can worsen near-duplicates (pair with idea 3). A wrong Story State at write time bakes a wrong header into the vector. Mixed old/new events in one collection rank inconsistently until re-embedded.

**Papiers.**
- Introducing Contextual Retrieval — Anthropic (2024, Anthropic engineering post (not peer reviewed)). <https://www.anthropic.com/news/contextual-retrieval>
- Late Chunking: Contextual Chunk Embeddings Using Long-Context Embedding Models — Günther, Mohr, Williams, Wang, Xiao (2024, arXiv:2409.04701). <https://arxiv.org/abs/2409.04701>

**Contrôle.**
- Papiers : yes. Anthropic's "Introducing Contextual Retrieval" (2024 post) and Late Chunking (Günther, Mohr, Williams, Wang, Xiao, arXiv:2409.04701, 2024) both exist with the stated titles and authors.
- Exactitude : overstated. Anthropic's figures are right (5.7% -> 3.7% / 2.9% / 1.9% top-20 failure rate; 50-100 tokens of context). But that context is written by one LLM call per chunk that sees the whole document; the "no extra LLM call, header built from existing fields" variant is the proposer's adaptation and was not measured. Late chunking's abstract indeed gives no numbers; "remote providers do not return token-level embeddings" was not checked and at least some hosted embedding APIs offer late chunking server-side, so soften it.
- Nouveauté : partial, and more is already there than the idea admits. buildEmbedText (src/features/eventbase/eventbase-schema.js:310) already embeds TIME, SCENE_TIME, CHARS, LOCS, ITEMS, KEYS and THREADS, so "the scene's place and time" is mostly embedded today. Only the arc/chapter label and alias-canonical character names are new.
- Faisabilité : yes. Pure write-time text change with no per-reply cost. Constraints: parseEmbedText must stay reversible for the Standard backend, existing collections need re-embedding through the user's provider, and the arc label has no source until saga nodes (rank 21) exist.
- Note : prior_research "new" holds: no contextual retrieval, contextual header or late chunking in audit/03 or the features-and-performance report (the "en-tête" at audit/03 line 106 concerns injection order, not embedding). Expect a much smaller gain than Anthropic's, since events are already self-contained summaries carrying time and place; the real remaining lever is canonical names after Entity-tab merges. Worth keeping only as a cheap experiment measured in the Query Tester.

### 10. Recall cues: question-shaped keys written at extraction and indexed beside the event

- **Verdict du vérificateur :** gardée
- **Valeur :** high: players refer to old events obliquely and emotionally, and the mismatch between that phrasing and a narrator-style summary is a main cause of misses.
- **Effort :** M: prompt and schema change, one extra vector per event, merge by event_id already exists; migration is opt-in via re-read.
- **Coût à l'exécution :** No extra LLM call (same extraction call, about 30-50 more output tokens per event). One extra embedding per event at sync, batched. Per reply: no added calls if a named vector is queried in the same Qdrant request; one extra prefetch otherwise.
- **Par rapport à `vecttauri-research` :** extends: memory-architecture.md Q6 quotes LongMemEval's +9.4% recall figure as a benchmark finding only; no axis or lever proposes it. This adds the concrete form (question-shaped cues, second key, user-editable) and the Dense X and Query2doc support.
- **Déjà dans le code :** partial: `keywords` and `open_threads` are single words or tags embedded in the same text; the anchor boost matches keywords verbatim. Nothing phrases the event the way a later reference would.

**Ce que montre la recherche.** LongMemEval indexes each memory under its value plus LLM-extracted facts ("fact-augmented key expansion"). In its Table 3, with round-level values, Recall@5 rose from 0.582 to 0.644 and Recall@10 from 0.692 to 0.784; GPT-4o QA accuracy at top-5 rose from 0.615 to 0.657. The text reports an average of +9.4% recall@k and +5.4% accuracy, but the gain is not uniform: Llama 3.1 70B at session level lost 0.4 points. Dense X finds that indexing by atomic, self-contained propositions beats passage-level units for dense retrieval (no numbers in the abstract). Query2doc shows the vocabulary-gap effect from the query side: LLM pseudo-documents raise BM25 by 3-15% on MS MARCO and TREC DL.

**La fonctionnalité.** The extractor writes 2-3 short "recall cues" per event: the way a player or character would later refer to it, not the way a narrator summarises it ("the night she lied about the letter", "when Kael lost his sword", "that promise at the docks"). Cues are appended to the sparse/BM25 text and embedded as a second dense key for the same event (a second named vector on Qdrant, or a sibling point carrying the same event_id). At search time a hit on either key returns the event once. The Database Browser shows cues and lets the user edit or add one, which is a direct way to fix "it never remembers X when I say Y".

**Où ça s'insère.** Extraction schema and prompt (eventbase-schema.js, prompts-i18n.js), buildEmbedText, Qdrant collection schema in vector-backend/ (extra named vector), merge-by-identity step in eventbase-retrieval.js, Database Browser edit form.

**Risques.** Cues are LLM guesses and can be generic ("the fight"), which adds false matches; cap them at 3 and require a name or object in each. Doubles vector storage. On the Standard backend the sibling-point approach inflates the collection and the O(N) path the prior report already flags. LongMemEval measured assistant chats, not fiction.

**Papiers.**
- LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory — Wu, Wang, Yu, Zhang, Chang, Yu (2024, ICLR 2025). <https://arxiv.org/abs/2410.10813>
- Dense X Retrieval: What Retrieval Granularity Should We Use? — Chen, Wang, Chen, Yu, Ma, Zhao, Zhang, Yu (2023, arXiv:2312.06648). <https://arxiv.org/abs/2312.06648>
- Query2doc: Query Expansion with Large Language Models — Wang, Yang, Wei (2023, EMNLP 2023). <https://arxiv.org/abs/2303.07678>

**Contrôle.**
- Papiers : yes. LongMemEval (Wu, Wang, Yu, Zhang, Chang, Yu; ICLR 2025 confirmed), Dense X Retrieval (Chen, Wang, Chen, Yu, Ma, Zhao, Zhang, Yu; arXiv:2312.06648, 2023; published at EMNLP 2024), Query2doc (Wang, Yang, Wei; EMNLP 2023).
- Exactitude : yes for the numbers: LongMemEval Table 3 round-level 0.582 -> 0.644 R@5, 0.692 -> 0.784 R@10, GPT-4o 0.615 -> 0.657, Llama 3.1 70B session 0.592 -> 0.588, averages +9.4% recall / +5.4% accuracy; Query2doc 3-15% on BM25. Overstated in the inference: LongMemEval expands keys with extracted facts, not with question-shaped or player-phrased cues, and Dense X is about proposition granularity. None of the three tested "how a user would later refer to it"; closest literature (doc2query-style expansion) is not cited.
- Nouveauté : new. No recall-cue field or second vector in src/. Nearest existing parts: `keywords` and `open_threads` in the embed text, and the verbatim anchor boost (eventbase_anchor_boost in eventbase-retrieval.js).
- Faisabilité : yes for the sparse/BM25 half (cues appended to the indexed text, same extraction call). Hard for the second dense key: a new named dense vector generally means recreating the Qdrant collection, sibling points inflate the Standard backend's O(N) path, and it doubles the user's embedding calls at sync.
- Note : prior_research "extends" is correct: memory-architecture.md line 215 quotes the +9.4% / +5.4% figure only as a benchmark finding; neither audit/03 nor the report proposes it. Recommend shipping the cheap form first (cues inside the existing embed text and sparse vector, editable in the Database Browser) and deciding on a second vector only after a recall measurement.

### 11. Redundancy-aware seat filling: diversity selection under the token budget instead of a flat top-K

- **Verdict du vérificateur :** gardée
- **Valeur :** high: long chats accumulate repetitive events (recurring fights, routines, intimacy scenes), and a block filled with five versions of the same thing is a visible, common failure.
- **Effort :** S: a greedy loop over at most 20-30 candidates in JS, plus a trace reason and one setting. M if candidate vectors are fetched on Qdrant for a cosine-based penalty.
- **Coût à l'exécution :** No LLM call, no embedding. Under a millisecond of JS with payload-based similarity; one slightly larger Qdrant response if vectors are requested for the candidates.
- **Par rapport à `vecttauri-research` :** extends: audit/03 Axe 1 and report rank 16 (token budget and cap). Those say how much to inject; this adds what to choose inside the budget, a set-level objective that the prior files do not have (no MMR or diversity anywhere in them).
- **Déjà dans le code :** partial: identity dedup and a hard near-duplicate rule with a 0.75 similarity escape. It is binary (keep or drop), not a graded relevance-versus-novelty trade-off, and seats are filled by count.

**Ce que montre la recherche.** DF-RAG applies Maximal Marginal Relevance with a diversity level chosen per query at test time and reports F1 gains of 4-10% over plain cosine top-k on reasoning-heavy QA, capturing up to 91.3% of an oracle ceiling of up to 18 F1 points. AdaGReS selects chunks greedily by marginal gain of (relevance minus redundancy with what is already chosen) under a fixed token budget, with the trade-off set by a closed-form per-instance formula rather than a tuned constant, and gives a near-optimality argument; its abstract reports consistent improvements but no figures. Wang et al. report that MMR and farthest-point sampling substantially raise recall of relevant chunks before QA and summarisation (no figures in the abstract).

**La fonctionnalité.** After reranking, the 10 seats are filled greedily: each next event is the one with the best final score minus a penalty for similarity to events already seated, and filling stops at a token budget rather than at a count. A long story with twenty near-identical "they argued again" events then yields one or two of them plus the cause, the consequence and a different facet, instead of five arguments. Similarity between candidates needs no model: it can use fields already in the payload (shared characters, location, event_type, window distance, keyword overlap), or candidate vectors fetched for the top 30 only. The "Last retrieval" trace shows a new drop reason, "redundant with event X", so the user sees why something was left out. One slider ("variety"), default mild.

**Où ça s'insère.** The dedup and top-K stage of eventbase-retrieval.js, replacing the binary near-duplicate rule (same type AND character Jaccard >= 0.6 AND window gap < eventbase_dedup_window_gap); src/shared/retrieval-trace.js for the drop reason; src/shared/eventbase-injection-core.js for the budget stop.

**Risques.** Diversity can push out a second event that really is needed (two steps of the same chain look similar). DF-RAG's own point is that the right diversity level varies per query, so a fixed slider is a compromise. Conflicts with the native in-Qdrant rerank path, which returns only the final top-K: the overfetch must be kept wide enough.

**Papiers.**
- DF-RAG: Query-Aware Diversity for Retrieval-Augmented Generation — Khan, Hong, Wu, Lybarger, Yin, Babinsky, Liu (2026, Findings of EACL 2026). <https://arxiv.org/abs/2601.17212>
- AdaGReS: Adaptive Greedy Context Selection via Redundancy-Aware Scoring for Token-Budgeted RAG — Peng, Wang, Long, Sheng (2025, arXiv:2512.25052 (under review)). <https://arxiv.org/abs/2512.25052>
- Diversity Enhances an LLM's Performance in RAG and Long-context Task — Wang, Bi, Luo, Asur, Cheng (2025, arXiv:2502.09017). <https://arxiv.org/abs/2502.09017>

**Contrôle.**
- Papiers : yes. DF-RAG (Khan, Hong, Wu, Lybarger, Yin, Babinsky, Liu; arXiv:2601.17212, Findings of EACL 2026), AdaGReS (Peng, Wang, Long, Sheng; arXiv:2512.25052, preprint under review), Diversity Enhances an LLM's Performance in RAG and Long-context Task (Wang, Bi, Luo, Asur, Cheng; arXiv:2502.09017, 2025).
- Exactitude : yes. DF-RAG abstract: F1 +4-10% over cosine top-k, oracle ceiling up to 18% absolute F1, captures up to 91.3% of it. AdaGReS: greedy relevance-minus-redundancy under a token budget, closed-form adaptive trade-off, near-submodularity argument, no figures in the abstract. Wang et al.: MMR and farthest-point sampling raise recall, no figures in the abstract. All three are QA/summarisation results, and AdaGReS is not peer reviewed.
- Nouveauté : partial. isDuplicateEvent in src/features/eventbase/eventbase-retrieval.js (same event_type AND character Jaccard >= 0.6 AND window gap < eventbase_dedup_window_gap, with DUPLICATE_SCORE_OVERRIDE = 0.75 on the JS path) is a binary redundancy rule. No MMR or graded diversity term anywhere in src/, and no budget stop (eventbase-injection-core.js states no hard budget is enforced).
- Faisabilité : yes. A greedy JS loop over 20-30 candidates using payload fields; no LLM or embedding call. The native formula-rerank path must overfetch beyond top-K for it to have anything to choose from.
- Note : prior_research "extends" is correct: Axe 1 / rank 16 cover the budget and cap, and no MMR or diversity selection appears in the prior files. The budget-stop half depends on the still-unbuilt token allocator (rank 16), so build on it rather than duplicating it. Risk to watch: consecutive steps of one causal chain look redundant by payload similarity.

### 12. Retrieval gate: a no-LLM decision to skip, keep, run normally or go deep on each turn

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: faster and cheaper turns for users of Agent Mode or StoryArc, steadier prompt caching, and fewer irrelevant memories on plain continuation turns; it adds no new recall.
- **Effort :** M: the signals exist, but thresholds need tuning per language and backend, and the "keep last block" path has to interact correctly with swipes, edits and auto-sync.
- **Coût à l'exécution :** Negative on average: no added calls; it removes the planner or router call (and their fan-out) on turns judged "continue" or "normal", and removes a cache miss on "continue" turns. Adds well under a millisecond of JS.
- **Par rapport à `vecttauri-research` :** extends: audit/03 Axe 2 (prompt-cache preservation), which covers a byte-stable prefix and batched ghosting. This adds turn-level gating of whether to retrieve and whether to change the block at all; when-to-retrieve gating is absent from the prior files.
- **Déjà dans le code :** partial: StoryArc's router has a `current` shape that falls back to the normal path, but it costs an LLM call to reach that verdict; min_chat_length skips retrieval on short chats; Agent Mode runs its planner on every turn when enabled.

**Ce que montre la recherche.** Adaptive-RAG routes each query to no retrieval, single-step or iterative retrieval with a small classifier and reports better accuracy and efficiency than fixed strategies (no figures in the abstract). RAGate asks whether every dialogue turn needs augmentation and trains a turn-level gate; it finds gated turns give higher-quality, more confident responses (no figures in the abstract). SELF-multi-RAG lets the model decide when to retrieve in conversational QA and reports about 13% improvement by human annotation on three datasets. FLARE retrieves only when the upcoming sentence has low-confidence tokens. The Power of Noise shows why skipping matters: retrieved passages that are related but do not contain the answer lower the model's effectiveness.

**La fonctionnalité.** Before any LLM-assisted retrieval step, a cheap gate classifies the turn from signals the code already computes: (a) does the last message mention a name, place or item that is absent from the last N messages but present in the store's keyword set; (b) past-reference markers per language ("remember", "last time", "back when", past-tense questions); (c) the top score and the gap between rank 1 and rank 10 of the base search; (d) overlap of this turn's top-K with last turn's. Outcomes: "continue" (the scene is simply moving on: re-inject last turn's block unchanged, byte-identical, so the provider's prompt cache still hits), "normal", or "deep" (only then spend Agent Mode's planner or StoryArc's router). The trace shows the gate's decision and the signals, and a setting forces any level. It is deliberately not a trained classifier and not an LLM call.

**Où ça s'insère.** eventbase-reply.js before the retrieval call, agentic-retrieval.js (planner and StoryArc router become conditional), the anchor-boost keyword match already in eventbase-retrieval.js, story-language.js for the marker lists, retrieval-trace.js.

**Risques.** A false "continue" silently withholds a memory the reply needed, which is worse than a wasted call; the default must lean toward retrieving, and the gate should never skip when a store-only entity is named. Score-based confidence is not calibrated across embedding models. The cited gates are trained models on QA or task dialogue; a rule-based gate for fiction is my adaptation and has no published evaluation.

**Papiers.**
- Adaptive-RAG: Learning to Adapt Retrieval-Augmented Large Language Models through Question Complexity — Jeong, Baek, Cho, Hwang, Park (2024, NAACL 2024). <https://arxiv.org/abs/2403.14403>
- Adaptive Retrieval-Augmented Generation for Conversational Systems (RAGate) — Wang, Sen, Li, Yilmaz (2024, arXiv:2407.21712 (Findings of NAACL 2025)). <https://arxiv.org/abs/2407.21712>
- Learning When to Retrieve, What to Rewrite, and How to Respond in Conversational QA — Roy, Ribeiro, Blloshmi, Small (2024, Findings of EMNLP 2024). <https://arxiv.org/abs/2409.15515>
- Active Retrieval Augmented Generation (FLARE) — Jiang, Xu, Gao, Sun, Liu, Dwivedi-Yu, Yang, Callan, Neubig (2023, EMNLP 2023). <https://arxiv.org/abs/2305.06983>
- The Power of Noise: Redefining Retrieval for RAG Systems — Cuconasu, Trappolini, Siciliano, Filice, Campagnano, Maarek, Tonellotto, Silvestri (2024, arXiv:2401.14887). <https://arxiv.org/abs/2401.14887>

**Contrôle.**
- Papiers : yes. Adaptive-RAG (Jeong, Baek, Cho, Hwang, Park; NAACL 2024), RAGate (Wang, Sen, Li, Yilmaz; arXiv:2407.21712, Findings of NAACL 2025 confirmed), Learning When to Retrieve, What to Rewrite, and How to Respond (Roy, Ribeiro, Blloshmi, Small; Findings of EMNLP 2024), FLARE (Jiang et al.; EMNLP 2023), The Power of Noise (Cuconasu et al.; arXiv:2401.14887, 2024, also SIGIR 2024).
- Exactitude : overstated. Each paper is described correctly (~13% by human annotation for SELF-multi-RAG; Power of Noise: high-scoring non-relevant documents hurt). But every cited gate is a trained classifier or the generator's own confidence, on QA or task-oriented dialogue; none supports a rule-based heuristic gate for fiction, which the idea itself concedes. Power of Noise also reports that random documents raised accuracy by up to 35%, which complicates the "skipping is safer" reading.
- Nouveauté : new for the gate. Existing partial forms: min_chat_length skip in src/features/eventbase/eventbase-reply.js:173, StoryArc's `current` shape (story-arc-core.js) reached only after a router LLM call, and Agent Mode's planner running on every turn when enabled.
- Faisabilité : yes technically (signals are already computed; sub-millisecond JS). Two caveats: signals (c) and (d) need the base search to run first, so "continue" saves the planner/router call but not the search; and the prompt-cache benefit only exists if the memory block sits ahead of changing text, which depends on the user's injection position and depth.
- Note : prior_research "extends" is correct: Axe 2 covers cache-stable prefixes and batched ghosting, and when-to-retrieve gating is absent from the prior files. Keep the conservative part (run Agent Mode's planner or StoryArc's router only when cheap signals say the turn refers to the past). The "re-inject last block unchanged" outcome is the risky part: a false "continue" silently withholds memory, and thresholds on scores are not comparable across embedding models. It should not ship without the recall harness (rank 20).

### 13. Hypothetical-event query: a HyDE pseudo-event in the store's own format, searched in parallel with the normal query

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: helps most on vague or elliptical messages ("you still owe me for that"), where the raw text shares no words with the stored event; little gain when the message already names things.
- **Effort :** M: prompt per language, one more query text through an existing fan-out, deadline handling reuses timed-run.js.
- **Coût à l'exécution :** One small LLM call per reply (roughly 300-600 input tokens, 80-150 output), in parallel with the base search, plus 1-2 extra embeddings and searches. Zero extra LLM calls when folded into the Agent Mode planner. Added latency is bounded by the deadline, typically the model's time to produce about 100 tokens.
- **Par rapport à `vecttauri-research` :** new: HyDE, Query2doc and pseudo-document expansion do not appear in the prior files.
- **Déjà dans le code :** partial: Agent Mode's planner already writes up to 6 short keyword-style queries with pronoun and kinship resolution (multi-query expansion). It does not write document-shaped text, is Qdrant-only, and is off by default.

**Ce que montre la recherche.** HyDE has an LLM write a hypothetical answer document, embeds that instead of the query, and retrieves real documents near it; it significantly outperforms the unsupervised Contriever baseline and is comparable to fine-tuned retrievers across tasks and languages (no figures in the abstract). Query2doc appends an LLM pseudo-document to the query and raises BM25 by 3-15% on MS MARCO and TREC DL, with gains for dense retrievers too. The mechanism is that query and stored text become the same kind of text. LongMemEval's Table 4 is the warning: query expansion by GPT-4o raised round-level Recall@5 (0.421 to 0.451), but the same expansion by Llama 3.1 8B lowered it (to 0.384).

**La fonctionnalité.** The stored vectors are of structured event text ("[betrayal] ... CAUSE: ... CHARS: ...") while the query is raw chat prose in first or second person; that asymmetry is what HyDE addresses. One short LLM call turns the last user message plus two turns of context into one or two hypothetical events written in exactly the buildEmbedText layout, with names resolved. Their embeddings are searched alongside the two existing query texts, and the Query2doc variant appends the pseudo-event's words to the sparse query. Results merge by max score as today. The call runs in parallel with the base search under a hard deadline; if it is late or fails, the reply uses the base results and the trace says so. When Agent Mode is on, it costs no extra call: the planner's JSON gains a `hypothetical_events` field. Unlike Agent Mode, the standalone version can also run on the Standard backend.

**Où ça s'insère.** buildSearchQuery and the query-text list in eventbase-search.js / eventbase-retrieval.js; the planner prompt and JSON in prompts-i18n.js and agentic-retrieval.js; callLlmForJson, generation-rate-limiter.js and retrieval-budget.js for deadline and fallback; embedding cache for the extra texts.

**Risques.** The pseudo-event is invented: it can name the wrong character or outcome and pull confidently wrong memories, so it must add candidates and never replace the base query. LongMemEval shows a weak model makes retrieval worse; the feature should stay off by default and be verifiable in the Query Tester. Local models may not meet the deadline. HyDE's evidence is on unsupervised encoders; with strong modern embedding models the gain is smaller.

**Papiers.**
- Precise Zero-Shot Dense Retrieval without Relevance Labels (HyDE) — Gao, Ma, Lin, Callan (2022, arXiv:2212.10496). <https://arxiv.org/abs/2212.10496>
- Query2doc: Query Expansion with Large Language Models — Wang, Yang, Wei (2023, EMNLP 2023). <https://arxiv.org/abs/2303.07678>
- LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory — Wu, Wang, Yu, Zhang, Chang, Yu (2024, ICLR 2025). <https://arxiv.org/abs/2410.10813>

**Contrôle.**
- Papiers : yes. HyDE (Gao, Ma, Lin, Callan; arXiv:2212.10496, 2022; published at ACL 2023), Query2doc (Wang, Yang, Wei; EMNLP 2023), LongMemEval (Wu et al.; ICLR 2025).
- Exactitude : overstated. HyDE and Query2doc are described correctly. The LongMemEval Table 4 cells quoted are right (round R@5 0.421 -> 0.451 with GPT-4o, 0.384 with Llama 3.1 8B), but that table measures time-aware query expansion (extracting a time range) on the temporal-reasoning subset, not pseudo-document expansion; it is only indirect evidence that weak models hurt LLM-written query changes. HyDE's gains are against unsupervised Contriever, and the idea admits they shrink with strong embedding models.
- Nouveauté : partial. Agent Mode (src/features/eventbase/agentic-retrieval.js, planner-seats-core.js) already does LLM multi-query expansion with up to agentic_retrieval_max_queries=6 searches, Qdrant only. No document-shaped pseudo-event and nothing on the Standard backend.
- Faisabilité : hard. One LLM call per reply on the user's provider, racing the retrieval deadline; local or slow models will often miss it and fall back to base results. Free only when folded into the existing Agent Mode planner call.
- Note : prior_research "new" holds: HyDE, Query2doc and pseudo-document expansion do not appear in audit/03 or the report. Keep only as an extra field in the Agent Mode planner's JSON, off by default; a standalone per-reply call is a poor trade for a medium-value gain. The invented event can pull confidently wrong memories, so it must add candidates and never replace the base query.

### 14. Listwise "cut and order" pass on the normal path, with an explicit nothing-relevant verdict

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: most visible when the user asks about something that never happened or is not in memory, and today receives ten confident distractors; also helps users with small context windows.
- **Effort :** M: one prompt per language and a new step with fallback; the placement change touches the story-order grouping in eventbase-injection-core.js.
- **Coût à l'exécution :** One LLM call per reply after retrieval, so it is sequential and adds its full latency: roughly 600-1,200 input tokens and 30-60 output tokens (ids only), typically 1-3 s on a hosted small model and more on local models. No embeddings.
- **Par rapport à `vecttauri-research` :** extends: the report's "Ne pas activer un reranker par défaut" and performance.md's reranker section (which allow an optional rerank of about 10 candidates), and Axe 1's anti-lost-in-the-middle ordering. This adds an LLM listwise form on the user's provider, the CRAG-style relevance cut and the sufficiency verdict, none of which are in the prior files.
- **Déjà dans le code :** partial: StoryArc has an LLM "cut" call for most shapes, but only inside StoryArc mode and Qdrant. The normal path has a fixed-weight formula rerank, an optional score threshold defaulting to 0, and no relevance judgement or abstention.

**Ce que montre la recherche.** RankGPT shows that a properly instructed general LLM ranks passages competitively with or better than supervised rerankers on standard IR benchmarks. Setwise prompting keeps most of that effectiveness with fewer LLM inferences and fewer prompt tokens than pairwise or listwise prompting. CRAG adds a lightweight evaluator that grades retrieved documents and triggers different actions by confidence, and filters irrelevant content; it reports significant gains on four datasets (no figures in the abstract). Sufficient Context finds that strong models answer wrongly rather than abstain when the context is insufficient, and that a sufficiency signal used for selective generation raises the share of correct answers by 2-10%. The Power of Noise shows that related-but-wrong passages near the top hurt the generator. Lost in the Middle shows that models use the start and end of a context best, which is why the surviving order matters.

**La fonctionnalité.** Opt-in. The top 15-20 candidates, as one-line summaries with ids, go to one LLM call that returns: the ids worth keeping in order of usefulness for this turn, and a verdict (relevant / partly / nothing relevant). Events not kept are dropped with the reason "judged off-topic" in the Last-retrieval trace. On "nothing relevant" the block is left empty or reduced to Core Facts instead of ten plausible-looking distractors; on "partly" the gate (idea 4) may escalate to Agent Mode. The LLM order can also drive placement: most useful events at the edges of the block, least useful in the middle. Hard deadline; on timeout the JS rerank result is used unchanged. How this differs from what the prior report rejects: that was a CPU cross-encoder scoring 100 candidates in the WebView at 0.5-5 s by default; this is one call to the user's own provider over at most 20 short lines, off by default, and consistent with the report's own allowance (few candidates, optional, with a hold-out check).

**Où ça s'insère.** After the rerank and dedup stage in eventbase-retrieval.js; reuses StoryArc's "cut" call machinery and callLlmForJson in agentic-retrieval.js, the agent_provider / agent_model settings, timed-run.js, retrieval-trace.js; the Compare re-rank diagnostic (log domain `rerank`) can report overlap between the LLM order and the formula order.

**Risques.** Adds latency on the critical path, the main reason to keep it opt-in. A small model may cut the one event that mattered; roleplay relevance is fuzzier than QA relevance (mood and callbacks count). Reordering by usefulness conflicts with the current chronological presentation, which the model may rely on for causality. LLM judgements vary between runs, which changes the block between swipes and can break prompt caching.

**Papiers.**
- Is ChatGPT Good at Search? Investigating Large Language Models as Re-Ranking Agents (RankGPT) — Sun, Yan, Ma, Wang, Ren, Chen, Yin, Ren (2023, EMNLP 2023). <https://arxiv.org/abs/2304.09542>
- A Setwise Approach for Effective and Highly Efficient Zero-shot Ranking with Large Language Models — Zhuang, Zhuang, Koopman, Zuccon (2023, SIGIR 2024). <https://arxiv.org/abs/2310.09497>
- Corrective Retrieval Augmented Generation (CRAG) — Yan, Gu, Zhu, Ling (2024, arXiv:2401.15884). <https://arxiv.org/abs/2401.15884>
- Sufficient Context: A New Lens on Retrieval Augmented Generation Systems — Joren, Zhang, Ferng, Juan, Taly, Rashtchian (2024, arXiv:2411.06037). <https://arxiv.org/abs/2411.06037>
- The Power of Noise: Redefining Retrieval for RAG Systems — Cuconasu et al. (2024, arXiv:2401.14887). <https://arxiv.org/abs/2401.14887>
- Lost in the Middle: How Language Models Use Long Contexts — Liu, Lin, Hewitt, Paranjape, Bevilacqua, Petroni, Liang (2023, TACL). <https://arxiv.org/abs/2307.03172>

**Contrôle.**
- Papiers : yes. RankGPT (Sun, Yan, Ma, Wang, Ren, Chen, Yin, Ren; EMNLP 2023), Setwise (Zhuang, Zhuang, Koopman, Zuccon; SIGIR 2024), CRAG (Yan, Gu, Zhu, Ling; arXiv:2401.15884, 2024, preprint), Sufficient Context (Joren, Zhang, Ferng, Juan, Taly, Rashtchian; arXiv:2411.06037, 2024; published at ICLR 2025), The Power of Noise (Cuconasu et al., 2024), Lost in the Middle (Liu et al.; TACL, arXiv 2023).
- Exactitude : yes, with two caveats. All six are described correctly (Sufficient Context's 2-10% is the share of correct answers among responses, for Gemini, GPT and Gemma). CRAG's corrective action on low confidence is a web search, which has no equivalent here, so only its evaluator-and-filter half transfers. RankGPT's results use ChatGPT/GPT-4-class models, not the small models many users run.
- Nouveauté : partial. StoryArc already has an LLM "cut" call for most shapes (story-arc-retrieval.js / story-arc-core.js), Qdrant and StoryArc mode only. The normal path has only the formula rerank and eventbase_score_threshold (default 0); no relevance judgement and no abstention.
- Faisabilité : hard. The call is sequential after retrieval and sits fully on the per-reply deadline (retrieval_timeout_ms); 1-3 s on a hosted small model, more on local ones. Non-deterministic output changes the block between swipes and breaks prompt caching.
- Note : prior_research "extends" is correct: report line 95 allows an optional rerank of at most 10 candidates with a hold-out split, and audit/03 Axe 1 (lines 102-106) already proposes edge placement of the rank-1 event. Correction: CRAG is not in the prior files (the "crag" matches there are the French word "ancrage"), so the relevance cut and the nothing-relevant verdict are the new part. The proposal sends 15-20 candidates, double the report's allowance; cap at 10 or justify. Lowest priority of the kept ideas; opt-in only.

### 15. Time-scoped queries: turn "at the beginning", "last night", "before the siege" into a range filter and a recency-weight change

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: "first time", "back then" and "before X" questions are frequent in long campaigns and are systematically disadvantaged by a recency bonus today.
- **Effort :** M: range filters and the weight change are small; the phrase lists per language (EN, JA, KO, zh-Hans, zh-Hant) and mapping in-story time, which is free text in scene_time, are the real work.
- **Coût à l'exécution :** No added LLM call on the rule-based path or when riding on the existing planner or router call. One extra filtered search only when the soft scope falls back.
- **Par rapport à `vecttauri-research` :** extends: memory-architecture.md Q6, which quotes LongMemEval's +6.8-11.3% recall for time-aware query expansion as a benchmark finding, and audit/03 Axe 4 (bi-temporal supersession), which is about fact validity at write time. This adds the query-side half: scope detection, range filter, recency inversion and a user-facing time-range search.
- **Déjà dans le code :** partial: StoryArc's `first_time` and `last_time` shapes cover two cases, with an LLM router call, on Qdrant only. The normal path has a fixed recency term and no range filter; no time-range query is exposed to the user.

**Ce que montre la recherche.** LongMemEval's time-aware query expansion has an LLM extract a time range from the question and uses it to narrow the search scope. On its temporal-reasoning subset (Table 4), with fact-augmented keys and round-level values, Recall@5 rose from 0.489 to 0.526 and Recall@10 from 0.550 to 0.722 with GPT-4o; the text reports average recall gains of 11.3% (rounds) and 6.8% (sessions). With Llama 3.1 8B the same step lowered recall (0.384 against 0.421 without expansion), and the authors conclude it depends on a strong LLM. Step-Back prompting, which first abstracts a question before answering, reports +27% on TimeQA with PaLM-2L, showing that time-constrained questions benefit from an explicit reformulation step.

**La fonctionnalité.** The reranker always rewards recent events (w_recency 0.10 with a half-life), which is the wrong direction for "how did we first meet" or "what did you promise me back in the capital". A small parser detects a time scope in the last message and converts it to a range on fields the events already carry (source_window_start for chat position; scene_time / DateTime for in-story time): "at the beginning" maps to the first fifth of the chat, "last night" or "yesterday" to the previous in-story day, "before / after <named event>" to windows before or after the best match for that event. Inside a detected scope the recency weight is set to zero or inverted, and the search runs as a Qdrant payload range filter (or a JS filter on Standard). The rule-based parser handles common phrases per language at no LLM cost; when Agent Mode or StoryArc is on, their existing call returns an optional `time_scope` field for the cases rules miss. The scope is a soft preference by default (boost in range, fall back to unscoped if fewer than 3 hits). The same filter is exposed directly as /vf-search arguments, which gives the user the time-range search the feature map lists as absent.

**Où ça s'insère.** eventbase-retrieval.js (filter construction and the eventbase_rerank_w_recency term), the native formula query in vector-backend/ for Qdrant, story-language.js and prompts-i18n.js for per-language phrases, planner and router JSON in agentic-retrieval.js, slash-commands/ for /vf-search.

**Risques.** In-story time is unreliable: scene_time is free text capped at 100 code points, stories have flashbacks and time skips, so chat position is the only robust axis and "last night" may map wrongly. A wrong hard filter hides the right memory, hence the soft default. Rule lists miss paraphrases; LongMemEval shows that delegating scope extraction to a weak LLM hurts. Step-Back's TimeQA figure is a reasoning result, not a retrieval one, and is only indirect support.

**Papiers.**
- LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory — Wu, Wang, Yu, Zhang, Chang, Yu (2024, ICLR 2025). <https://arxiv.org/abs/2410.10813>
- Take a Step Back: Evoking Reasoning via Abstraction in Large Language Models — Zheng, Mishra, Chen, Cheng, Chi, Le, Zhou (2023, ICLR 2024). <https://arxiv.org/abs/2310.06117>

**Contrôle.**
- Papiers : yes. LongMemEval (Wu, Wang, Yu, Zhang, Chang, Yu; ICLR 2025) and Step-Back Prompting (Zheng, Mishra, Chen, Cheng, Chi, Le, Zhou; ICLR 2024).
- Exactitude : overstated in one detail. GPT-4o figures are right for K=V+fact, round level (R@5 0.489 -> 0.526, R@10 0.550 -> 0.722) and the averages (+11.3% rounds, +6.8% sessions) match. The Llama 3.1 8B comparison quoted (0.384 against 0.421) comes from the plain K=V rows, a different setting; in the same K=V+fact setting Llama gives R@5 0.489 -> 0.481 and R@10 0.550 -> 0.570, a near-neutral result rather than a clear loss. Step-Back's +27% on TimeQA (PaLM-2L) is a reasoning result and only indirect support, as the idea says.
- Nouveauté : partial. StoryArc's first_time / last_time shapes (TIME_SHAPES in src/features/eventbase/story-arc-core.js) cover two cases behind an LLM router, Qdrant only. The normal path has the fixed eventbase_rerank_w_recency term; a message-position range filter already exists in the formula query for context dedup (eventbase-retrieval.js around lines 500 and 806), so the filter plumbing is half there. No time arguments on /vf-search.
- Faisabilité : yes for chat-position scopes ("at the beginning", "early on", explicit /vf-search ranges) with no LLM call. Hard for in-story time: scene_time and DateTime are free text, so "last night" or "before the siege" cannot be mapped reliably without an LLM, and phrase lists are needed for five languages.
- Note : prior_research "extends" is correct: memory-architecture.md line 215 quotes the +6.8-11.3% figure as a finding only, and Axe 4 is write-time supersession; no query-side time scope is proposed in the prior files. Build the robust core first: recency weight zeroed or inverted for "first/earliest" cues, a soft chat-position range, and the /vf-search range arguments. Treat in-story-time mapping as a later, LLM-assisted extension.

### 16. Score-based hybrid fusion with one tuned weight per chat, replacing rank-only RRF

- **Verdict du vérificateur :** gardée
- **Valeur :** low: an invisible ranking gain for most users; clearer benefit in name-heavy stories where exact-term matches should weigh more, and for CJK chats where the sparse channel quality depends on the tokenizer.
- **Effort :** M: client-side fusion for Qdrant is straightforward, but the native formula rerank (eventbase_native_rerank) consumes the fused score inside Qdrant and must be kept consistent; the tuning UI depends on having labelled probes.
- **Coût à l'exécution :** No LLM call. Per reply on Qdrant: the same two searches, returned separately, plus a few milliseconds of JS. Tuning is a one-off replay of a few dozen probe queries (embeddings are cached).
- **Par rapport à `vecttauri-research` :** extends: report rank 15 (A/B of RRF k=2 against k=60 and dense/sparse weights). This changes the question from which k to whether to use rank fusion at all, with evidence that RRF constants do not transfer and that a single score weight tunes on very few labelled queries.
- **Déjà dans le code :** partial: client paths A1 and A2 use fixed score blends plus an RRF nudge and a both-match bonus; path A3 uses Qdrant's native RRF. No tuning procedure exists and the weights are untested constants.

**Ce que montre la recherche.** Bruch et al. compare a convex combination of normalised lexical and semantic scores (one weight, alpha) with Reciprocal Rank Fusion. The convex combination wins in-domain and out-of-domain: NDCG@1000 of 0.454 against 0.425 on MS MARCO, 0.542 against 0.514 on NQ, 0.699 against 0.675 on HotpotQA, 0.496 against 0.464 on FiQA (alpha 0.8, RRF constant 60), statistically significant. RRF is sensitive to its constants, and constants tuned on one domain do not transfer (on HotpotQA a tuned-elsewhere setting drops to 0.621). Alpha is sample-efficient: it converges with under 5% of the training queries. The choice of score normalisation matters little; the authors prefer min-max using the theoretical minimum.

**La fonctionnalité.** A third fusion option, "score blend", for all hybrid paths: dense and sparse scores are normalised (cosine has a known floor; BM25 has zero) and combined with one weight. On Qdrant this means fetching the dense and sparse prefetches separately with scores and fusing in JS, instead of the server's rank-only RRF. A "Tune fusion" button in diagnostics picks the weight for the current chat from a small labelled set: the user's pinned events and manual Query Tester judgements, or probe questions from the planned recall harness. It shows recall@10 for RRF against the blend on those probes before the user accepts. Paths A1 and A2 already blend scores with fixed 0.5/0.5 and 0.55/0.45 weights, so this mainly brings the Qdrant path (documented as the best one) to the same footing and makes the weight measured rather than assumed.

**Où ça s'insère.** hybrid-search.js (hybrid_fusion_method gains a value; today 'rrf' or 'weighted', A2 only), the Qdrant query builder in vector-backend/ (two prefetches returned with scores), diagnostics/query-tester.js and the Compare re-rank report for the A/B, corpus-stats.js for BM25 normalisation.

**Risques.** The paper's gains are 2-3 NDCG points on web and QA corpora and may be within noise for a few thousand short events. A weight tuned on a handful of pinned events can overfit. Client-side fusion gives up Qdrant's single-request fusion and the in-server formula rerank unless reimplemented. Without labelled probes the tuning button has nothing sound to optimise, so it depends on rank 20.

**Papiers.**
- An Analysis of Fusion Functions for Hybrid Retrieval — Bruch, Gai, Ingber (2022, ACM TOIS (arXiv:2210.11934)). <https://arxiv.org/abs/2210.11934>

**Contrôle.**
- Papiers : yes. An Analysis of Fusion Functions for Hybrid Retrieval (Bruch, Gai, Ingber; arXiv:2210.11934, 2022; ACM TOIS, DOI 10.1145/3596512).
- Exactitude : yes. NDCG@1000 TM2C2 (alpha 0.8) vs RRF (60): MS MARCO 0.454 vs 0.425, NQ 0.542 vs 0.514, HotpotQA 0.699 vs 0.675, FiQA 0.496 vs 0.464, significant at p < 0.01; tuned RRF falls to 0.621 on HotpotQA; alpha converges with under 5% of training queries; normalisation choice matters little, theoretical min-max preferred. Note that "under 5%" of those training sets is still far more labelled queries than a handful of pinned events.
- Nouveauté : partial, and the idea misses existing code. hybrid_fusion_method: 'weighted' with hybrid_vector_weight / hybrid_text_weight (src/index.js:247-249) already runs a normalised convex combination, weightedCombination in src/features/vector-backend/hybrid-search.js:406, on the client path. The Qdrant path (qdrant.js ~line 955) already issues a parallel dense-only lookup to recover real cosine per hit. What is new: a score blend on the Qdrant path and a measured, per-chat weight.
- Faisabilité : yes for client-side fusion of two Qdrant prefetches. Hard to reconcile with eventbase_native_rerank, whose formula consumes the fused score inside Qdrant (builtin-qdrant.js ~line 1055); and the tuning button has nothing sound to optimise until labelled probes exist (rank 20).
- Note : prior_research "extends" is correct but narrow: report rank 15 and line 120 already propose an A/B of RRF k and of dense/sparse weights on 30-50 labelled queries; only "replace RRF with a score blend on Qdrant" goes beyond that. Also, the report says Qdrant's native RRF runs at k=2 while the client uses k=60, so the two paths are not comparable today. Low user value and dependent on the recall harness; do it as part of rank 15's A/B, not as a separate feature.

## Consolidation, forgetting, updating

Prior research in /home/sam/Documents/vecttauri-research already covers the 2023-2025 canon of this theme (MemoryBank, Generative Agents, Mem0, A-Mem, MemoryOS heat score, RMM, MindMemOS "dreaming", Zep/Graphiti) and turns it into Axe 4 (bi-temporal supersession with a write-time NOOP/SUPERSEDE call and "idle dreaming"), Axe 6 (scene -> arc -> saga nodes, merge UX) and levers 18/21. None of it is built yet (no usage counters, no idle scheduler, no validity fields, no arc nodes; confirmed by grep in /home/sam/Documents/VectTauri/src). I opened 30 paper pages (abstracts, and the HTML body for MOOM, Oblivion, Human-Inspired Memory Architecture, STALE, HaluMem, LightMem), mostly 2026, and the picture they give changes several of the prior proposals rather than just adding to them:

1. Forgetting is now modelled as loss of accessibility, never deletion, and the signal that matters is usage, not age. MOOM (role-play, 600-turn dialogues) found the best weighting is 0.9 retrieval-reinforcement vs 0.1 time decay and that its competition-inhibition rule beats Ebbinghaus decay at equal capacity; Oblivion (EMNLP 2026) uses R = exp(-n/S) with S growing with use. The software's recency term is pure age.
2. Consolidation that summarises and merges is measured to be harmful; consolidation that only deduplicates is roughly neutral. The Human-Inspired Memory Architecture paper: raw RAG 78.4, dedup-only 76.8, aggressive merge 48.4 on LongMemEval-S. This argues for arc nodes that route but never replace events, and for a dedup-only idle pass.
3. The hard part of memory updating is implicit conflict, and the fix is at readout as much as at write. STALE: Mem0 8.3%, Zep 6.0%, A-Mem 5.1% overall; CUPMem 68.0% with KEEP/STALE/REPLACE/UNKNOWN labels plus status-marked readout. A frozen last-write-wins rule alone gets 80.25% on MemoryAgentBench conflict resolution, so most explicit cases need no LLM. Supersede shows a bounded self-maintained memory costs 15 points on LongMemEval knowledge-update (92% -> 77%).
4. Repeated full rewrites of a standing note erode detail ("context collapse", ACE, ICLR 2026); structured incremental deltas fix it. Story State is exactly a full-rewrite note.
5. Prospective memory (pending promises, intentions) is a distinct, typed lifecycle that small models handle when code owns the state (PIS: 65.1 -> 82.9 Set-F1 on PM-Bench with a typed store). The software stores open_threads strings but never closes them.
6. Most memory errors originate at extraction and are omissions, not hallucinations (HaluMem: most systems miss more than 50% of needed updates because the pre-update memory was never extracted).

All seven ideas below put LLM work at ingestion or idle time, never on the reply path. Caveats on evidence: most 2026 sources are arXiv preprints evaluated on assistant-style benchmarks (LoCoMo, LongMemEval, STALE), not on roleplay; only MOOM and CAST are narrative-specific. I did not open MindMemOS, MemoryOS, RMM, A-Mem, PM-Bench, HiMem or GAM in this session, so they are not cited as sources here; numbers for PM-Bench come from the PIS abstract. ProMem, ES-Mem and Pro-Memory abstracts give no numbers. Ranked by benefit per extra LLM call: idea 1 (zero extra calls), 3 (zero), 5 (zero), 2 (rare calls), 6 (few calls), 4 (idle only), 7 (idle only).

### 17. Story State and Entity-Lore as itemised delta patches instead of full rewrites

- **Verdict du vérificateur :** gardée
- **Valeur :** high: the always-injected note is the single block every reply depends on, and drift in it compounds over hundreds of updates in a long chat.
- **Effort :** M: new prompt and JSON patch parser, item-id storage and migration of existing notes, diff UI; no new storage backend.
- **Coût à l'exécution :** Zero extra LLM calls. Output tokens per update fall (a few operations instead of up to story_state_max_tokens), so updates are faster and cheaper. No embeddings, nothing on the reply path.
- **Par rapport à `vecttauri-research` :** new (no mention of ACE, context collapse or patch-style updates in the audit, the report or the four notes; Axe 4 only asks to keep Story State in sync with supersession)
- **Déjà dans le code :** partial: Story State and Entity-Lore exist with incremental triggering, undo, lock and a guard against empty or short replies, but each update regenerates the whole text.

**Ce que montre la recherche.** Story State today is the recursive-summarisation scheme of Wang et al. (previous memory + new segment -> new memory). ACE names what that scheme does over many iterations: "context collapse", where repeated rewriting erodes details, plus "brevity bias", where summaries drop specifics. ACE replaces monolithic rewrites with structured, incremental updates (generation / reflection / curation over itemised entries) and reports +10.6% on agent benchmarks and +8.6% on finance benchmarks, matching the top AppWorld agent with a smaller open model. The abstract claims lower adaptation latency and cost without figures. SSGM (conceptual, no measurements) lists degradation through repeated summarisation as a named corruption risk. ACE was measured on agent playbooks, not on narrative state notes, so the size of the gain here is an inference.

**La fonctionnalité.** The Story State note becomes a list of short items with stable ids under its existing sections (where/when, who, goals, open threads). Every story_state_update_every windows the same single LLM call returns operations instead of a whole note: ADD(section, text), EDIT(id, text), REMOVE(id), each optionally tagged with the source message number. Code applies the patch, enforces story_state_max_chars by evicting oldest untouched items, and renders the note exactly as today. The user sees a per-update diff ("+2 / ~1 / -1") in the Story State panel, per-item lock (a locked item can never be edited or removed by the model), and per-item provenance. A user-edited item is treated as locked by default. A 1000-message chat no longer loses the minor NPC goal that was written at message 80 just because update 140 phrased the note more tersely. The same patch format is applied to Entity-Lore incremental catch-ups (every 30 events), leaving the full rewrite only for merges.

**Où ça s'insère.** /home/sam/Documents/VectTauri/src/features/vecttauri/story-state.js (its header states the LLM "returns the NEW full note") and story-state-prompts.js; existing undo slot, story_state_locked, rebuild-from-chat; /home/sam/Documents/VectTauri/src/features/entity-lore/entity-lore-prompts.js catch-up path. New setting e.g. story_state_update_mode = 'patch' | 'rewrite'.

**Risques.** Weaker local models may emit malformed patches or wrong ids (mitigate: strict parser, fall back to the current rewrite mode on parse failure, keep the undo). Notes can accrete stale items if the model under-uses REMOVE, so a periodic full rebuild-from-chat stays necessary. Evidence is from agent playbooks, not narrative notes.

**Papiers.**
- Agentic Context Engineering: Evolving Contexts for Self-Improving Language Models — Qizheng Zhang, Changran Hu, Shubhangi Upasani, Boyuan Ma, Fenglu Hong, Vamsidhar Kamanuru, Jay Rainton, Chen Wu, Mengmeng Ji, Hanchen Li, Urmish Thakker, James Zou, Kunle Olukotun (2025, ICLR 2026). <https://arxiv.org/abs/2510.04618>
- Recursively Summarizing Enables Long-Term Dialogue Memory in Large Language Models — Qingyue Wang, Yanhe Fu, Yanan Cao, Shuai Wang, Zhiliang Tian, Liang Ding (2023, Neurocomputing). <https://arxiv.org/abs/2308.15022>
- Governing Evolving Memory in LLM Agents: Risks, Mechanisms, and the Stability and Safety Governed Memory (SSGM) Framework — Chingkwun Lam, Jiaxin Li, Lingfei Zhang, Kuo Zhao (2026, arXiv preprint). <https://arxiv.org/abs/2603.11768>

**Contrôle.**
- Papiers : yes. All three resolve with matching title, authors and year: ACE (arXiv 2510.04618, comments 'ICLR 2026'), Wang et al. (2308.15022, accepted by Neurocomputing; first posted 2023, journal version 2025), SSGM (2603.11768, preprint, March 2026).
- Exactitude : yes, with the caveats the idea itself states. ACE's abstract names brevity bias and context collapse, reports +10.6% on agents and +8.6% on finance, the AppWorld match with a smaller open model, and gives no latency or cost figures. SSGM is conceptual and names drift through iterative summarisation. Wang et al. is the previous-memory-plus-new-context scheme. None of the three measures narrative state notes, so the gain here is an inference.
- Nouveauté : new. src/features/vecttauri/story-state.js line 15 says the LLM 'returns the NEW full note'; there are no item ids, patch operations or per-item locks (only the whole-note story_state_locked and one undo slot). Entity-Lore catch-up (src/features/entity-lore/entity-lore-prompts.js lines 182-193) sends the standing entry plus new events and gets a whole entry back.
- Faisabilité : yes. Same single LLM call, off the reply path, per-chat settings map, smaller output. The constraint is weak user-supplied models emitting bad JSON or wrong ids; the fallback to rewrite mode and the existing short-reply guard cover it.
- Note : prior_research 'new' holds. The closest precedent is audit/03 line 66 (typed ADD / UPDATE / SUPERSEDE / NOOP from Mem0), which is about events, not the Story State note; neither file mentions ACE or patch-style note updates. One design point to settle: the note is user-editable free text today, so migrating existing notes to id-carrying items and keeping hand edits needs a parser for the current section format (STORY_STATE_SECTIONS in story-state-prompts.js).

### 18. Slot-keyed supersession: deterministic last-write first, LLM only for implicit conflicts, and a status-marked readout

- **Verdict du vérificateur :** gardée
- **Valeur :** high: the classic long-RP failure (the broken dagger is still in hand, the dead NPC speaks, the ended relationship is still current) is exactly this class.
- **Effort :** L: schema bump, prompt changes in every language, reconcile pass, native and JS rerank parity, injection markers, fork/export handling, UI revert.
- **Coût à l'exécution :** Layer 1: zero calls. Layer 2: at most one short LLM call per extraction window that contains a state-changing event without a key match, plus one vector search reusing the event's own embedding; runs after extraction, never on the reply path. Reply-time cost: none (a payload field in the rerank).
- **Par rapport à `vecttauri-research` :** extends: audit/03-recherche-rp-et-axes-amelioration.md Axe 4 and report lever 18 (valid_from / superseded_by, write-time NOOP/SUPERSEDE call, idle dreaming). Added: a zero-call slot-keyed last-write-wins first layer justified by the 80.25% frozen-resolver result; implicit and propagated conflicts with four labels including UNKNOWN; candidate search beyond the same entity; deterministic verification of the LLM's verdict; and status-marked readout instead of a flat x0.2 penalty, which is what moved Premise Resistance from about 0 to 75-78%.
- **Déjà dans le code :** none (no validity fields or status in src/; Story State partially masks the problem for the main current facts only).

**Ce que montre la recherche.** STALE (400 scenarios, 1,200 queries) tests implicit conflicts: a later observation invalidates an earlier memory without negating it (a broken leg invalidates "cycles to work"). Prompted-update systems fail: Mem0 8.3%, Zep 6.0%, A-Mem 5.1%, LightMem 17.8% overall, and near 0% on Premise Resistance; the best raw model reaches 55.2%. CUPMem reaches 68.0% on a GPT-4o-mini backbone (from 8.7%), with Premise Resistance 75-78%, using (a) a write-side adjudicator labelling older memories KEEP / STALE / REPLACE / UNKNOWN over a typed two-level state schema (domain, slot), (b) a bounded candidate set that includes structurally affected slots, not just the same entity, and (c) a constrained readout that passes status markers (active / history only / unknown-current) to the generator. Cost about $0.37 per instance. Pakhomov and Nijkamp show a zero-learning newest-statement-wins rule answers 80.25% of MemoryAgentBench conflict-resolution questions (74.5% held out). TEPA: revoking keyed precedents scores 0.950 under full regime reversal vs 0.210 for append-only, with revoked history kept for audit. StateAuditor: an LLM proposes old-to-new transitions and deterministic code verifies the quote belongs to one entry and that the new evidence is later; +5.0 points on STALE (.736 vs .686), false invalidation controlled; a matched control with the same calls gained only +0.6, so the gain is the verification, not the extra call. Reddy and Challaram: separating evidence extraction from the freshness policy adds 10.8 pp single-hop on FactConsolidation. Supersede: replacing full context by a bounded self-maintained memory drops LongMemEval knowledge-update accuracy from about 92% to 77%, and 68% to 28% as the conversation grows 24x, which is the argument for never deleting the superseded event.

**La fonctionnalité.** Three layers, cheapest first. (1) At extraction, the existing call also emits for state-changing events an optional state key: subject (character or item) + slot from a small fixed list (location, possession, injury/condition, relationship-to-X, allegiance, secret-known, quest-status). When a new event has the same subject+slot as an active earlier event, code marks the older one superseded with no LLM call (last write wins). (2) Only for state-changing events without a clean key match, one small adjudication call per window gets the new event plus up to 5 candidates (same subject, plus events sharing location/item, plus vector top-k) and labels each KEEP / STALE / REPLACE / UNKNOWN; code accepts a STALE/REPLACE only if the cited candidate id exists and is older (StateAuditor-style check). (3) At injection, superseded events are not dropped: on the normal path they are demoted and, if still selected, rendered with a marker such as "[past, changed at msg 610]"; UNKNOWN slots render "[may no longer hold]". StoryArc shapes first_time / chain / why keep them at full weight. The Retrieval Inspector shows the status and the superseding event, and the Database Browser offers one-click revert.

**Où ça s'insère.** eventbase-schema.js and prompts-i18n.js (state key fields), eventbase-store.js / eventbase-workflow.js (post-insert reconcile), rerank formula in eventbase-retrieval.js and the Qdrant formula query (status penalty term), /home/sam/Documents/VectTauri/src/shared/eventbase-injection-core.js (markers), story-arc-retrieval.js (shape-aware bypass), retrieval-trace.js, Database Browser. Builds on the planned valid_from / superseded_by fields of lever 18.

**Risques.** False supersession hides a still-true fact; mitigated by demote-and-mark rather than drop, deterministic chronology check, and revert. Slot assignment by small models will be noisy, and roleplay has flashbacks, lies and disguises where "later statement wins" is wrong (scene_time vs message order must be respected; skip when scene_time is earlier). STALE and MemoryAgentBench are assistant-style benchmarks; CUPMem's numbers are from its authors' own benchmark. Standard backend needs payload updates through the Vectra store.

**Papiers.**
- STALE: Can LLM Agents Know When Their Memories Are No Longer Valid? — Hanxiang Chao, Yihan Bai, Rui Sheng, Tianle Li, Yushi Sun (2026, arXiv preprint). <https://arxiv.org/abs/2605.06527>
- Bookkeeping, Composition, or Unreachable Gold? Reading MemoryAgentBench's Conflict-Resolution Scores Against a Frozen Last-Write Resolver — Egor Pakhomov, Erik Nijkamp (2026, IAB Workshop at NeurIPS 2026 (non-archival)). <https://arxiv.org/abs/2610.09193>
- TEPA: Revoking Stale Memories for Conflict-Robust Language Agents — Yan Zhou, Yue Ouyang, Kaiyang Zheng, Suncheng Xiang (2026, arXiv preprint). <https://arxiv.org/abs/2608.07429>
- When Memory Updates but Behavior Does Not: Repairing Implicit Stale Dependencies in Personalized Agent Responses — Haofei Sun, Lin He (2026, arXiv preprint). <https://arxiv.org/abs/2608.01619>
- Supersede: Diagnosing and Training the Memory-Update Gap in LLM Agents — Vedant Patel (2026, arXiv preprint). <https://arxiv.org/abs/2606.27472>
- Reliable Post-Retrieval Assembly for Agent Memory: Separating Evidence Extraction from Policy Execution — Vikas Reddy, Sumanth Reddy Challaram (2026, Lifelong Agent Workshop at COLM 2026). <https://arxiv.org/abs/2606.01435>
- Mem0: Building Production-Ready AI Agents with Scalable Long-Term Memory — Prateek Chhikara, Dev Khant, Saket Aryan, Taranjeet Singh, Deshraj Yadav (2025, arXiv preprint). <https://arxiv.org/abs/2504.19413>

**Contrôle.**
- Papiers : yes. All seven resolve with matching title, authors and year: STALE (2605.06527), Pakhomov and Nijkamp (2610.09193, IAB Workshop at NeurIPS 2026, non-archival), TEPA (2608.07429), Sun and He (2608.01619), Supersede (2606.27472), Reddy and Challaram (2606.01435, poster at the Lifelong Agent Workshop at COLM 2026), Mem0 (2504.19413).
- Exactitude : overstated. The STALE and CUPMem figures all check out in the paper body (Mem0 8.3, Zep 6.0, A-Mem 5.1, LightMem 17.8, best raw 55.2, CUPMem 68.0 from 8.7 on GPT-4o-mini, Premise Resistance 78/75, about $0.37 per instance, four labels, two-level schema, status-marked readout). Corrections: (1) TEPA scores last-write-wins at 0.210 under full reversal, the same as append-only; the idea quotes only the append-only comparison, and its Layer 1 is described as last-write-wins. What TEPA supports is keyed revocation with history kept, which Layer 1 resembles, but the label is misleading. (2) Pakhomov and Nijkamp run the benchmark's own newest-wins rule, so 80.25% says the benchmark is mostly bookkeeping, not that last-write-wins is right in general; 67 items are unreachable by that rule. (3) StateAuditor works at response-draft time, auditing a drafted answer and regenerating it; it is not a write-time adjudicator, and it verifies provenance and chronology, not that the new state supersedes the old. Using its check at write time is the proposer's transposition. The +5.0 is over the authors' own predecessor. (4) The 75-78% Premise Resistance belongs to the whole CUPMem system; no ablation fetched attributes it to the readout markers alone. (5) Reddy and Challaram's 10.8 pp is bounded to current-value questions with explicit version metadata, and their LongMemEval check showed no significant gain (26/45 vs 29/45). Supersede figures are correct.
- Nouveauté : new in code: grep of src and Doc for superseded_by, valid_from and any status field returns nothing. As a proposal it is partly prior, see note.
- Faisabilité : hard. Layer 1 costs nothing at run time and Layer 2 runs after extraction, so the per-reply limit is not touched. The constraints are: slot assignment by user-supplied small models on a 2-message window will be noisy; the prompt change is needed in every language of prompts-i18n.js; the status term must be added to both the Qdrant formula query and the JS rerank; payload writes exist without re-embedding (writeStoredFields in eventbase-write-turns.js) but the Standard backend path needs checking.
- Note : prior_research says 'extends', which is right, but it lists as additions two things audit/03 Axe 4 already contains: the marker on superseded events (line 169, a '[HISTORICAL / SUPERSEDED at msg #610]' prefix for why / chain / first_time, which is also the shape-aware bypass) and the targeted topK=5 search on mutator events with a NOOP / SUPERSEDE mini-call (line 166). Report lever 18 already says never delete, archive with a pointer. The real additions are the zero-call slot-key layer, the UNKNOWN label, candidates beyond the same entity, and the deterministic id-and-chronology check. Flashbacks and lies make message order unsafe as the clock, as the idea admits; scene_time must gate Layer 1.

### 19. Usage-reinforced accessibility: replace the age-only recency term with reinforcement and competition-inhibition

- **Verdict du vérificateur :** gardée
- **Valeur :** medium-high: improves which old events survive the top-K cut in 1000+ message chats and gives visible usage data; benefit grows with chat length.
- **Effort :** M: payload fields, post-reply matcher, rerank change on both native and JS paths, inspector display; the hard part is batching writes and native/JS parity.
- **Coût à l'exécution :** Zero LLM calls, zero embeddings. One batched payload update per reply (at most top_k points, set_payload only, no re-embedding), deferred off the reply path; on the Standard backend, counters can live in a per-chat side map instead of the vector store.
- **Par rapport à `vecttauri-research` :** extends: research_notes memory-architecture.md Q1 (MemoryBank Ebbinghaus updater and MemoryOS heat score are described there as "widely implemented but weakly evaluated", and the ecosystem note lists "explicit forgetting/decay" as missing, with no concrete design). Added: a roleplay-specific measured rule (MOOM's 0.9/0.1 reinforcement-over-age weighting and inhibition of retrieved-but-unused memories, beating Ebbinghaus), Oblivion's turn-clock formula and temperature ablation as defaults, a zero-call crediting heuristic, and forgetting as rank demotion only.
- **Déjà dans le code :** partial: a recency term 0.10 x 0.5^(age/halfLife) by message age and a flat anchor boost exist; there are no access counters or usage feedback of any kind (grep for access/usage fields in src/ returns nothing).

**Ce que montre la recherche.** MOOM is the one roleplay-specific study (ZH-4O, dialogues averaging 600 turns). Its score is S = alpha x time-decay(current round - creation round) + beta x sum over retrieval rounds of 1/(rounds since that retrieval). After each retrieval of the top 2k, the top k are reinforced and the next k (retrieved but not chosen) have their score halved; unretrieved memories are untouched. Best settings alpha=0.1, beta=0.9, k=9: retrieval reinforcement matters far more than age. The paper reports this rule beats an Ebbinghaus strategy at comparable capacity, and that a 6k capacity with inhibition gets higher QA precision than unlimited memory. Oblivion models retention as R = exp(-n/S) with n = turns since last access (an interaction clock, not wall time) and S growing with a utility proxy and access frequency; memories are never deleted, only lose priority. On GoodAI-LTM it beats full context at every span (GPT-4o-mini at 120K: 5.63 vs 4.81) with 73% lower token cost at 120K; temperature ablation: T=1-3 collapses retention, T=10 best, T=50 saturates. FadeMem (decay modulated by relevance and access frequency) reports 45% storage reduction. Fofadiya and Tiwari report a 6.8% false-memory rate under persistent retention on MultiWOZ. MemCredit shows ranking by estimated utility rather than similarity lifts ALFWorld success from 65.67% to 86.57% under a 500-token memory budget (web agents, different domain). Neither MOOM nor Oblivion specifies precisely how "contributed to the response" is detected, so the credit rule below is my design, not a measured one.

**La fonctionnalité.** Each event gains two small payload fields: last_used_turn and use_count (plus an inhibition counter). After every reply, a zero-LLM pass credits the injected events whose named entities, items or keywords appear in the generated reply (same tokenizer as the anchor boost); injected-but-unreferenced events get a mild inhibition tick; never-retrieved events are untouched. The rerank's recency term becomes accessibility = 0.5^(turns since max(creation, last use) / halfLife) with halfLife stretched by use_count, and a small penalty for repeatedly injected-but-ignored events. User-visible effects: an event the story keeps coming back to stays reachable at message 3000 even if it happened at message 50; an event that keeps getting injected and never matters stops taking a seat. The Retrieval Inspector shows "used 7 times, last at msg 2140" and the Database Browser gets a "never used / most used" sort, which also gives the owner the usage signal the planned recall harness lacks. No event is ever deleted or hidden from StoryArc.

**Où ça s'insère.** eventbase-reply.js (post-reply hook, after settle lag so swiped replies are not credited), eventbase-retrieval.js rerank weights (eventbase_rerank_w_recency reused; new eventbase_usage_reinforcement toggle), Qdrant formula query (two extra payload terms), retrieval-trace.js score components, Database Browser sort, eventbase-fork-core.js (counters copied on branch).

**Risques.** Rich-get-richer loop: reinforced events crowd out others (cap the stretch, keep weight at 0.10, expose a reset). Lexical crediting is crude: the model may use a memory without naming its entities, or name an entity for unrelated reasons. Payload writes after each reply add write load and must not break the prompt-cache or ordering guarantees of the transport shim. Swipes and regenerations must not double count. MOOM's gains are on a Chinese dataset with its own metrics; no ablation exists for narrative retrieval in this exact form.

**Papiers.**
- MOOM: Maintenance, Organization and Optimization of Memory in Ultra-Long Role-Playing Dialogues — Weishu Chen, Jinyi Tang, Zhouhui Hou, Shihao Han, Mingjie Zhan, Zhiyuan Huang, Delong Liu, Jiawei Guo, Zhicheng Zhao, Fei Su (2025, arXiv preprint). <https://arxiv.org/abs/2509.11860>
- Oblivion: Self-Adaptive Agentic Memory Control through Decay-Driven Activation — Ashish Rana, Chia-Chien Hung, Qumeng Sun, Julian Martin Kunkel, Carolin Lawrence (2026, EMNLP 2026). <https://arxiv.org/abs/2604.00131>
- FadeMem: Biologically-Inspired Forgetting for Efficient Agent Memory — Lei Wei, Xiao Peng, Xu Dong, Niantao Xie, Bin Wang (2026, arXiv preprint). <https://arxiv.org/abs/2601.18642>
- Novel Memory Forgetting Techniques for Autonomous AI Agents: Balancing Relevance and Efficiency — Payal Fofadiya, Sunil Tiwari (2026, arXiv preprint). <https://arxiv.org/abs/2604.02280>
- MemCredit: From Relevance to Utility for Decision-Time Memory in Long-Horizon Web Agents — Quanjiang Guo, Sijie Wang, Qianyang Zhu, Ben Zhang, Jinchuan Zhang, Ke Yan, Zhao Kang (2026, arXiv preprint). <https://arxiv.org/abs/2611.15600>

**Contrôle.**
- Papiers : yes. All five resolve with matching title, authors and year: MOOM (2509.11860), Oblivion (2604.00131, comments 'EMNLP 2026 (main)'), FadeMem (2601.18642), Fofadiya and Tiwari (2604.02280), MemCredit (2611.15600).
- Exactitude : overstated in details. MOOM is confirmed in the body: score = alpha x time decay + beta x sum of 1/(rounds since retrieval), top k of 2k reinforced, next k halved, the rest untouched, alpha 0.1, beta 0.9, k 9, beats Ebbinghaus, 6k capacity beats unlimited on QA precision; the exact values are only in figures, and the time-decay term is a logistic-style function with gamma, not a plain difference. Oblivion's formula, never-delete design, 5.63 vs 4.81 (GPT-4o-mini at 120K) and temperature ablation are confirmed, but the 73% token-cost cut is for GPT-4.1-mini, not the same model as the 5.63 result, and the abstract says 'up to 73%'. MemCredit's 65.67 baseline is BM25 retrieval, and ALFWorld is an embodied household benchmark, not a web task. FadeMem 45% and the 6.8% MultiWOZ false-memory rate match the abstracts. The idea is honest that the lexical crediting rule is its own design and unmeasured.
- Nouveauté : new in code: grep for use_count, last_used_turn, access_count in src and Doc returns nothing. The recency term (eventbase_rerank_w_recency, age only) and eventbase_anchor_boost are the nearest existing pieces.
- Faisabilité : yes. No LLM or embedding calls. It needs one payload write per reply after the settle lag; on Qdrant that is a set-payload through the existing write turns, on Standard a per-chat side map as the idea says. Native and JS rerank must stay in parity, and swipes must not double count.
- Note : prior_research cites only research_notes, but audit/03 itself already proposes the core: line 70 (RMM retrospective reflection and ReMe hits_useful / retrievals 'to guide demotion or archiving of distractors') and roadmap item H3.3 ('follow the real utility of retrieved events ... to demote recurring distractors'). The report (line 63) already frames decay as a ranking term, never deletion, and warns that the literature shows no controlled gain from forgetting. So this is a concrete design for an existing lead, not a new one; the additions are MOOM's reinforcement-over-age weighting, the inhibition of injected-but-unused events and the zero-call crediting. The crediting heuristic should be validated with the planned recall harness (lever 20) before it changes default ranking.

### 20. Typed open-thread and promise ledger with resolution tracking

- **Verdict du vérificateur :** gardée
- **Valeur :** high: forgotten promises and dangling plot hooks are among the most noticed failures in long roleplay, and similarity search cannot guarantee them.
- **Effort :** M: ledger store (per-chat settings map like Story State), prompt additions, fuzzy matching of resolves to open threads, panel UI, fork copy.
- **Coût à l'exécution :** Zero extra LLM calls: one extra field in the existing extraction output and a few hundred input tokens for the open-thread list per window. No embeddings needed if matching is by id; an optional embedding per new thread for fuzzy matching. Reply path: a string block read from memory.
- **Par rapport à `vecttauri-research` :** new (the prior files do not cover prospective memory or a thread lifecycle; the audit only mentions StoryArc thread names and RMM's "prospective reflection", which is a different mechanism about summarising for future retrieval)
- **Déjà dans le code :** partial: events carry an open_threads string list (embedded and injectable), the event types include promise_or_oath, Story State has a free-text GOALS AND OPEN THREADS section, and StoryArc names threads in story_links. Nothing tracks a thread's state or closes it.

**Ce que montre la recherche.** PIS treats deferred intentions as schema-constrained state tracking: the lifecycle (pending, due, done) is held in code in a typed store and the model only does scoped language work; it is training-free. On PM-Bench, DeepSeek-Chat with PIS reaches 82.9% Set-F1 vs 65.1% for the best published large-model scaffold; a small model (Gemma-E2B) goes from 4.2% with no store, and at most 6.6% with retrospective memories, to 66.2% with PIS; on a second setting PIS gets 70.1% vs at most 54.4% for retrospective memory methods. The key finding for this software: ordinary similarity-retrieved memories (what EventBase is) barely help with pending commitments; a dedicated typed store does. Pro-Memory separates maintaining pending objectives (linked to their supporting evidence, updated when evidence shows they were resolved) from deciding when to act; its abstract reports consistent gains without figures. Both target assistant-style deferred tasks, not fiction.

**La fonctionnalité.** A per-chat ledger of threads: {id, text, kind (promise / oath / quest / debt / threat / mystery / appointment), owner characters, opened_by event, status open | resolved | broken | abandoned, closed_by event, due hint from scene_time}. The existing extraction call gains one optional output per event: resolves: [thread ids or text] and opens: [...], with the currently open threads (short list, capped) included in the extraction prompt so the model can point at them. Code maintains the lifecycle. A compact "Open threads" block (budgeted, oldest-unresolved first, or folded into Story State's GOALS AND OPEN THREADS section as code-maintained items) is injected every turn; resolved threads leave it automatically. A Threads panel lists open and closed threads with their opening and closing events, with manual close/reopen. The user notices that the oath sworn at message 200 is still in front of the model at message 1800, and that the quest finished at message 900 stops being presented as pending.

**Où ça s'insère.** eventbase-schema.js (open_threads exists; add resolves / thread ids), prompts-i18n.js, eventbase-workflow.js post-extraction hook, story-state.js section GOALS AND OPEN THREADS (story-state-prompts.js line 50), story_links thread names from story-arc-links-core.js as a seed for thread identity, a new small panel beside Story State, public API read access.

**Risques.** Extraction windows of 2 messages may not see that a thread was resolved unless the open list is in the prompt, which grows the extraction prompt (cap it). Models may over-open threads (every plan becomes a quest) or fail to close them, so the block needs a cap and an age-out to "dormant". Thread identity across paraphrases is fuzzy. PM-Bench measures task agents, not story threads; transfer is plausible, not shown.

**Papiers.**
- Making Prospective Memory SLM-Shaped: Typed Intention Stores for Small-Model Agents — Jinqing Zhao, Chengcan Wu (2026, arXiv preprint). <https://arxiv.org/abs/2609.01272>
- Prospective Memory for Proactive LLM Agents — Yuanchen Bei, Zhining Liu, Tianxin Wei, Weizhi Zhang, Zhichen Zeng, Philip S. Yu, Hendrik Hamann, Jingrui He, Hanghang Tong (2026, arXiv preprint). <https://arxiv.org/abs/2611.05731>

**Contrôle.**
- Papiers : yes. Both resolve with matching title, authors and year: Zhao and Wu (2609.01272, Sept 2026) and Bei et al. (2611.05731, Nov 2026).
- Exactitude : yes, with one detail corrected. From the PDF text: PIS implements lifecycle and board logic in code and is training-free; 82.9 vs 65.1, 4.2 / 6.6 / 66.2 on Gemma-E2B and 70.1 vs 54.4 are as stated (the last is Qwen3.5-4B). The paper's statuses are pending, done and canceled; 'due' is a computed set, not a status. Pro-Memory's abstract reports gains without figures, as the idea says. Both are assistant-style deferred-task benchmarks, so transfer to story threads is an inference, which the idea states.
- Nouveauté : partial. Events already carry open_threads (eventbase-schema.js lines 293 and 320, embedded and injected via src/shared/eventbase-injection-core.js and summarizer-injection.js line 623), the type promise_or_oath exists, and Story State has a free-text 'GOALS AND OPEN THREADS' section (story-state-prompts.js lines 18 and 50). Nothing holds a thread's status or closes it: no resolves, closed_by or thread-state field in src.
- Faisabilité : yes. One extra field in the existing extraction call, a per-chat settings map like Story State, and a string block at reply time. The constraint is the 2-message extraction window: the open-thread list must be in the prompt (capped) for the model to close anything, and thread identity across paraphrases needs fuzzy matching.
- Note : prior_research 'new' mostly holds: neither file proposes a thread ledger or cites prospective memory. One partial precedent: audit/03 line 166 lists a resolved promise_or_oath among the mutator events that trigger the supersession pass, so closing a promise is already touched by Axe 4. This idea overlaps idea 2 (quest-status is one of its slots); the two should share one mechanism rather than be built twice. The always-injected block also adds to the unbudgeted prompt, so it depends on the planned token-budget allocator (lever 16).

### 21. Scene-bounded arc nodes that route to events but are never injected in their place

- **Verdict du vérificateur :** gardée
- **Valeur :** medium-high: the main gain is for "how did we get here" and whole-plot questions at 2000+ messages, and for giving recalled events a clear when/where frame.
- **Effort :** L: boundary heuristic, two prompts per language, new record level through storage, search, dedup, Core Facts exclusion, fork/export, plus timeline UI.
- **Coût à l'exécution :** About one short LLM call and one embedding per closed scene (every few dozen messages), one more per ~5 scenes, all at idle or after sync. Reply path: no LLM call; cards ride the same vector search (they are in the same collection), plus one fetch-by-ids for child events when a card matches.
- **Par rapport à `vecttauri-research` :** extends: audit/03 Axe 6 and report lever 21 (arc/saga nodes built every 50-100 messages or per thread, then drill-down). Changed: nodes are cut at scene boundaries from existing metadata rather than message counts (CAST, ES-Mem, MOOM parameters), and are routing-only with leaves always injected, because the 2026 negative result (78.4 -> 48.4 when summaries replace turns) contradicts injecting summaries in place of events; adds RaMem-style scene context on each injected event.
- **Déjà dans le code :** partial: events have locations, scene_time, characters and story_links thread names; StoryArc walks links; no scene, arc or saga node exists.

**Ce que montre la recherche.** The Human-Inspired Memory Architecture paper gives the clearest negative result on summarising consolidation: on LongMemEval-S, raw RAG scores 78.4, dedup-only 76.8, but "aggressive consolidation" (cluster and merge into summaries) falls to 48.4; the authors attribute it to merged turns losing the specific details questions need and conclude consolidation should deduplicate rather than summarise. So higher-level nodes must not replace leaves at readout. CAST builds episodic memory from scenes defined by time, place and topic (dramatic theory), then organises scenes into per-character profiles: +8.11% F1 and +10.21% LLM-judge on average over baselines, strongest on open and time-sensitive questions. MOOM's narrative branch summarises plot conflict at multiple time scales with fixed packaging (6 turns per unit, then two further levels with threshold 5); branch ablation: narrative branch only gives QA precision 0.693, with the persona branch 0.832. ES-Mem segments by event boundaries and uses boundary semantics to anchor episodic memories (gains reported without numbers in the abstract). RaMem: compressed fragments that share entities but come from different situations get confused (its sense of "context collapse"); anchoring each memory to its episodic conditions (event time, session span, participants) and matching the query's implied conditions gives more than 10% average F1 gain across backbones.

**La fonctionnalité.** Scene nodes are derived with zero LLM calls from fields events already carry: a new scene starts when locations change, scene_time jumps, or the character set turns over (thresholds tunable). When a scene closes, one idle LLM call writes a 2-3 sentence scene card (what changed, who, where, when, child event ids, message range); every ~5 scenes, one call writes an arc card over scene cards (MOOM's threshold). Cards are embedded and stored as record_level 'scene' / 'arc' in the same collection. At retrieval, cards are searched alongside events but are routing-only: a matching card adds its best child events as candidates (and gives StoryArc bigger_plot / why a pre-cut candidate set instead of listing the whole collection), and events are what get injected, each carrying its scene's when/where line. Only for bigger_plot-type questions may one arc card be injected as a header above its events. The user sees a Scenes/Arcs timeline in the StoryArc page with editable cards, and all cards are regenerable from events.

**Où ça s'insère.** New pass after eventbase-workflow.js insertion; story-arc-retrieval.js recipes (bigger_plot, why, chain) and story-arc-events-cache.js; eventbase-search.js candidate expansion; LinkGraph / StoryArc page for the timeline; export/import and fork code for the new record level; injection grouping in /home/sam/Documents/VectTauri/src/shared/eventbase-injection-core.js.

**Risques.** Scene boundaries from metadata will be wrong when extraction omits or varies location names (alias noise), so cards must be regenerable and boundaries user-adjustable. Cards are paraphrases of paraphrases; keeping them routing-only limits but does not remove the chance of a wrong card pulling irrelevant children. More points per collection. CAST and ES-Mem results are on conversational QA benchmarks.

**Papiers.**
- Human-Inspired Memory Architecture for LLM Agents — Doga Kerestecioglu, Alexei Robsky, Clemens Vasters, Anshul Sharma, Yitzhak Kesselman (2026, arXiv preprint). <https://arxiv.org/abs/2605.08538>
- CAST: Character-and-Scene Episodic Memory for Agents — Kexin Ma, Bojun Li, Yuhua Tang, Liting Sun, Ruochun Jin (2026, arXiv preprint). <https://arxiv.org/abs/2602.06051>
- MOOM: Maintenance, Organization and Optimization of Memory in Ultra-Long Role-Playing Dialogues — Weishu Chen, Jinyi Tang, Zhouhui Hou, Shihao Han, Mingjie Zhan, Zhiyuan Huang, Delong Liu, Jiawei Guo, Zhicheng Zhao, Fei Su (2025, arXiv preprint). <https://arxiv.org/abs/2509.11860>
- ES-Mem: Event Segmentation-Based Memory for Long-Term Dialogue Agents — Huhai Zou, Tianhao Sun, Chuanjiang He, Yu Tian, Zhenyang Li, Li Jin, Nayu Liu, Jiang Zhong, Kaiwen Wei (2026, arXiv preprint). <https://arxiv.org/abs/2601.07582>
- RaMem: Contextual Reinstatement for Long-term Agentic Memory — Wei Yang, Bryce Kan, Shixuan Li, Li Li, Yuehan Qin, Jiate Li, Paul Bogdan, Jesse Thomason (2026, arXiv preprint). <https://arxiv.org/abs/2606.22844>

**Contrôle.**
- Papiers : yes. All five resolve with matching title, authors and year: Human-Inspired Memory Architecture (2605.08538), CAST (2602.06051), MOOM (2509.11860), ES-Mem (2601.07582), RaMem (2606.22844).
- Exactitude : yes. Confirmed in the body: LongMemEval-S raw RAG 78.4, dedup-only 76.8, aggressive consolidation 48.4, with the authors' conclusion that consolidation should deduplicate, not summarise. CAST +8.11% F1 and +10.21% judge. MOOM packaging 6 turns then thresholds of 5, narrative-only 0.693 and full 0.832 (persona-only is 0.752, which the idea omits). ES-Mem and RaMem match their abstracts. One caution: the 48.4 result is for cluster summaries replacing raw turns in a QA benchmark; here the leaves are already LLM paraphrases, so the result supports 'do not replace leaves' by analogy, not by measurement.
- Nouveauté : partial. No scene, arc or saga node exists (grep for record_level in src and Doc returns nothing). StoryArc already walks story_links and names threads; events carry locations, scene_time and characters, which the boundary heuristic would reuse.
- Faisabilité : hard. The LLM calls are off the reply path and the reply-time cost is one more fetch by ids. The constraints: a new record level must pass through search, dedup, Core Facts exclusion, fork, export and compaction; StoryArc is Qdrant-only, so the routing gain does not reach the Standard backend; boundaries derived from location names depend on extraction consistency and the manual alias merges.
- Note : prior_research 'extends' is accurate, but the routing itself is not an addition: audit/03 Axe 6 (line 204) already says to query arc / saga nodes first and drill down to the relevant child events, with all upper nodes regenerable from leaves. The real deltas are cutting nodes at scene boundaries from existing metadata instead of every 50-100 messages, and the rule that cards are never injected in place of events. The idea still allows one arc card as a header for bigger_plot questions, which is a small exception to its own title.

### 22. Idle maintenance queue: dedup-only consolidation driven by a later-and-similar candidate rule

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: fewer redundant seats in top-K and a cleaner store at 5,000+ events; mainly an enabler for ideas 2, 5 and 7.
- **Effort :** M: scheduler with idle detection and cancellation, similarity-pair job, threshold calibration, undo log; the dedup job itself needs no prompt.
- **Coût à l'exécution :** Dedup job: zero LLM calls and zero embedding calls (vector searches with stored vectors, one per event checked, batched, only while idle). Other queued jobs cost what their own entries state. Nothing on the reply path; a pass is cancelled the moment the user sends a message.
- **Par rapport à `vecttauri-research` :** extends: research_notes memory-architecture.md Q2 (offline consolidation, requestIdleCallback triggers, audit log) and audit/03 Axe 4's "Idle Dreaming" and Axe 6 merge UX. Added: LightMem's concrete queue rule (top-k similar with later timestamp, independent queues), self-calibrated dedup thresholds, a dedup-only policy backed by the measured 48.4 collapse of merge-by-summary, and an honest reading that the offline pass buys hygiene and deferred cost rather than accuracy.
- **Déjà dans le code :** partial: Compact collection removes repeat extractions of the same window; retrieval-time near-duplicate dedup hides repeats within dedup_window_gap=10. Nothing folds semantically duplicate events from different windows in the store, and there is no idle scheduler (no idle or visibility hooks in src/).

**Ce que montre la recherche.** LightMem inserts new entries directly at interaction time ("soft update", no LLM call) and defers reconciliation: for each entry it builds a queue of the top-k most similar entries with later timestamps, using only similarity search, and processes the independent queues in parallel offline. Overall it reports up to 7.7% / 29.3% accuracy gains (LongMemEval / LoCoMo) with up to 38x / 20.9x fewer tokens and 30x / 55.5x fewer API calls. But its own Table 2 is mixed on the offline update itself: accuracy 64.69 offline vs 64.29 online-only at one setting, 65.39 vs 67.78 and 67.07 vs 68.64 at two others, while calls rise from about 25.67 to 70.23. So the offline pass is a store-hygiene and cost-shifting mechanism, not an accuracy lever. The Human-Inspired paper's consolidation uses deterministic embedding thresholds (near-dup threshold set at the 99th percentile of all-pairs similarity on a calibration corpus): on a 13K-issue, 120K-event corpus, dedup raises retention precision from 75.4% to 97.2% with a 58% smaller store; on LongMemEval-S dedup-only is 76.8 vs 78.4 raw (within CI) with single-session preference +13.3 pp (n=30, directional), while knowledge-update dropped 78.2 -> 74.4 at M-tier and aggressive merging collapsed to 48.4. Sleep-time Compute shows offline precomputation pays when later queries are predictable: about 5x less test-time compute at equal accuracy, 2.5x lower cost per query when amortised across related queries.

**La fonctionnalité.** A background "Maintenance" runner that works only when no generation or sync is in progress and the chat has been idle for N seconds (and on demand from a button), bounded by the existing generation rate limiter and a per-pass cap. Jobs, in order: (1) cross-window duplicate detection: for each event not yet checked, fetch the top-k most similar later events (vector search reusing stored vectors, no embedding call); pairs above a per-collection threshold calibrated from that collection's own similarity distribution and sharing event_type and characters are grouped; the older or less detailed one is marked as a duplicate-of (demoted, links and pins moved to the survivor, as Compact collection already does), never rewritten into a merged summary. (2) The pending adjudications of idea 2, scene cards of idea 5 and audits of idea 7 run from the same queue. The user sees a Maintenance line in the status area ("12 events checked, 3 duplicates folded, 41 pending"), a reviewable log with undo per action, and a "dry run" preview like Compact collection's describeCompaction.

**Où ça s'insère.** eventbase-compaction-core.js / eventbase-compaction.js ("Another clean-up joins as its own part of the plan" is the documented extension point), generation-rate-limiter.js, timed-run.js and retrieval-budget.js for bounding, eventbase-chat-sync.js for the idle/settle signal, Database Browser for the log; a checked-up-to cursor per collection like the window records.

**Risques.** Idle time in a webview is unreliable (background tabs are throttled; a mobile host may suspend), so the queue must be resumable and also runnable manually. Folding near-identical events can hide a deliberate repetition (the same ritual performed twice), so duplicates are demoted with a pointer, not deleted, and the knowledge-update drop (78.2 -> 74.4) in the cited paper is a warning to never fold across a state change. Background LLM jobs spend the user's provider quota without an explicit action; needs a visible toggle, a daily cap and an off default. Evidence for accuracy gains from offline passes is weak by the papers' own numbers.

**Papiers.**
- LightMem: Lightweight and Efficient Memory-Augmented Generation — Jizhan Fang, Xinle Deng, Haoming Xu, Ziyan Jiang, Yuqi Tang, Ziwen Xu, Shumin Deng, Yunzhi Yao, Mengru Wang, Shuofei Qiao, Huajun Chen, Ningyu Zhang (2025, ICLR 2026). <https://arxiv.org/abs/2510.18866>
- Human-Inspired Memory Architecture for LLM Agents — Doga Kerestecioglu, Alexei Robsky, Clemens Vasters, Anshul Sharma, Yitzhak Kesselman (2026, arXiv preprint). <https://arxiv.org/abs/2605.08538>
- Sleep-time Compute: Beyond Inference Scaling at Test-time — Kevin Lin, Charlie Snell, Yu Wang, Charles Packer, Sarah Wooders, Ion Stoica, Joseph E. Gonzalez (2025, arXiv preprint). <https://arxiv.org/abs/2504.13171>

**Contrôle.**
- Papiers : yes. All three resolve with matching title, authors and year: LightMem (2510.18866, comments 'ICLR 2026'), Human-Inspired Memory Architecture (2605.08538), Sleep-time Compute (2504.13171).
- Exactitude : yes. LightMem's soft update, later-timestamp top-k queue and the mixed offline-update table are confirmed in the body (64.29 online vs 64.69 offline, 67.78 vs 65.39, 68.64 vs 67.07; calls 25.67 vs 70.23 at the first setting). Human-Inspired: 75.4 to 97.2 retention precision with a 58% smaller store, 99th-percentile threshold, +13.3 pp preference at n=30 (directional), knowledge-update 78.2 to 74.4, collapse to 48.4. Sleep-time Compute: about 5x and 2.5x as stated. One detail: the 99th-percentile threshold was calibrated on a small synthetic corpus (8 sessions, 88 turns), not on the store's own distribution, so the self-calibrated per-collection threshold proposed here is the proposer's variant. The idea's own reading that the offline pass buys hygiene, not accuracy, is correct.
- Nouveauté : partial. Compact collection (eventbase-compaction-core.js, whose header names the extension point 'Another clean-up joins as its own part of the plan') removes repeat extractions of one window, and retrieval-time dedup (eventbase_dedup_window_gap) hides near-repeats. Nothing folds duplicates across windows in the store, and there is no idle scheduler: grep for requestIdleCallback, visibilitychange or an idle hook in src returns nothing.
- Faisabilité : hard. The dedup job needs no LLM or embedding call, but: idle detection in a WebView is unreliable (requestIdleCallback is missing in WebKit-based WebViews, background timers are throttled), so it must be resumable and manual-first; search by a stored point's vector is natural on Qdrant and not available as such on the Standard backend; background LLM jobs from other ideas spend the user's provider quota and must share generation-rate-limiter.js with extraction.
- Note : prior_research 'extends' is accurate. Already in the named files: audit/03 H3.3 proposes consolidation and dedup during session pauses, Axe 4 has 'Idle Dreaming', and the report (line 63) lists write-time dedup (MindMemOS archiving 19-23% redundant memories, STARmem subject + Jaccard >= 0.7) and says (line 71) that idle scheduling is not covered by the research. The additions are LightMem's later-and-similar queue rule and the dedup-only policy. Value is medium on its own; it is mostly the carrier for ideas 2, 5 and 7, so it should not be built before one of them needs it.

### 23. Extraction audit pass: recover missed events and flag unsupported ones for windows already read

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: recovers the detail the user remembers but the memory never stored, which no retrieval improvement can fix; cost is entirely opt-in.
- **Effort :** M: risk scoring of windows, one prompt per language, review UI; storage and replacement plumbing already exist.
- **Coût à l'exécution :** One LLM call per audited batch (2-4 windows per call), idle or manual only, rate-limited and capped per day; one embedding per recovered event. Nothing on the reply path. Auditing a 1000-message chat fully would cost roughly as much as a quarter to a half of the original extraction, which is why it is selective.
- **Par rapport à `vecttauri-research` :** new (the prior files treat extraction quality only through SeCom / verbatim fallback, Axe 3, and the evaluation harness, Axe 7; none proposes a completeness and grounding audit of already-extracted windows, and HaluMem and ProMem are not cited)
- **Déjà dans le code :** partial: "Read windows already read again" re-extracts a range from scratch and replaces the old events; there is no targeted completeness or grounding check, and no selection of which windows deserve it.

**Ce que montre la recherche.** HaluMem evaluates memory systems per operation over dialogues of about 1.5k and 2.6k turns. Extraction recall on the medium set: Mem0 42.91%, Supermemory 41.53%, Memobase 14.55%, MemOS 74.07%; on the long set Mem0 falls to 3.23%. Event-type memories are captured worst (Mem0 29.69% medium, 0.92% long). In the update task most systems omit more than half of the needed updates (Mem0 74.02% omission, Zep 52.31%), and the authors attribute this mainly to the pre-update memory never having been extracted; update hallucination is under 2%. Downstream QA stays below 70% for every system with 15-30% hallucinated answers. Conclusion: errors are born at extraction and updating and propagate, and omission dominates fabrication. ProMem argues one-shot ahead-of-time extraction is the cause and adds a completeness check to recover missed events and an atomic-level fact verification against the source; its abstract reports improved completeness and QA accuracy without numbers. LongMemEval establishes that information extraction and knowledge updates are separate measurable abilities and reports a 30% accuracy drop for commercial assistants over sustained interactions.

**La fonctionnalité.** An optional idle job (and a button "Audit this chat's memory") that revisits windows already extracted, prioritised by risk: long windows that produced zero or one event, windows containing a character or item name that appears in no stored event, and events of importance >= 7. One call per audited batch of windows gets the cleaned messages plus the events stored for them and answers two questions as JSON: missed: [events that are in the text but not in the list] and unsupported: [event ids with a claim the text does not support]. Missed events go through the normal schema validation and insertion with a marker (audit-added); unsupported ones are flagged, not deleted, and shown in a review list in the Database Browser with the source messages side by side. Windows are stamped as audited in their window record so they are never re-audited unless the messages change. The user sees a coverage figure ("1,240 windows read, 310 audited, 22 events recovered, 4 flagged").

**Où ça s'insère.** eventbase-read-again*.js and eventbase-window-record-core.js (window records by message hash already support re-reading a range and replacing a window's events), eventbase-extractor.js and prompts-i18n.js (new audit prompt), the maintenance queue of the previous idea, chunk-visualizer for the review list with source_window_start/end.

**Risques.** A second pass can add low-value events and bloat the store (apply eventbase_min_importance_store and the per-window cap), or flag correct events as unsupported when the support is in an earlier window (flag only, never auto-delete). The audit model shares the extractor's blind spots if it is the same model. The cited numbers describe assistant-style memory products, not this extractor; the software's own miss rate is unknown until the planned recall harness exists, so the benefit is unquantified.

**Papiers.**
- HaluMem: Evaluating Hallucinations in Memory Systems of Agents — Ding Chen, Simin Niu, Kehang Li, Peng Liu, Xiangping Zheng, Bo Tang, Xinchi Li, Feiyu Xiong, Zhiyu Li (2025, arXiv preprint). <https://arxiv.org/abs/2511.03506>
- Beyond Static Summarization: Proactive Memory Extraction for LLM Agents — Chengyuan Yang, Zequn Sun, Wei Wei, Wei Hu (2026, Findings of EMNLP 2026). <https://arxiv.org/abs/2601.04463>
- LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory — Di Wu, Hongwei Wang, Wenhao Yu, Yuwei Zhang, Kai-Wei Chang, Dong Yu (2024, ICLR 2025). <https://arxiv.org/abs/2410.10813>

**Contrôle.**
- Papiers : yes. All three resolve with matching title, authors and year: HaluMem (2511.03506), ProMem (2601.04463, comments 'Accepted in the Findings of EMNLP 2026'), LongMemEval (2410.10813, ICLR 2025).
- Exactitude : overstated in two places. Extraction recall on the medium set is as stated (Mem0 42.91, Supermemory 41.53, Memobase 14.55, MemOS 74.07) and Mem0 falls to 3.23 on the long set. But 29.69% and 0.92% are Mem0's event-memory accuracy in a separate table, not extraction recall. And the long-set picture is not uniform: MemOS reaches 81.90 and Supermemory 53.02 there, so collapse with length is specific to some systems. Update omission (Mem0 74.02, Zep 52.31), update hallucination under 2%, QA below 70% and the authors' attribution of omissions to extraction gaps are correct; the authors also caution that the low update-hallucination rate reflects few samples reaching that stage. ProMem and LongMemEval match their abstracts.
- Nouveauté : partial. 'Read windows already read again' (eventbase-read-again*.js with eventbase-window-record-core.js) re-extracts a range and replaces the old events. There is no completeness or grounding check and no risk-based choice of windows; grep for such a pass in src returns nothing.
- Faisabilité : yes. Opt-in, off the reply path, one LLM call per batch of windows through the existing rate limiter, and the window records already give the audited stamp and the replacement plumbing. The constraints are the user's provider cost and that an audit by the same model shares the extractor's blind spots.
- Note : prior_research 'new' holds: neither named file cites HaluMem or ProMem or proposes auditing already-extracted windows; they treat extraction loss only through the verbatim fallback (Axe 3) and the evaluation harness (Axe 7). The benefit is unquantified for this extractor, whose miss rate is unknown until the planned recall harness (lever 20) exists; the cited recall figures describe assistant memory products with a different extraction design. Flag-only handling of 'unsupported' events is right, since support can sit in an earlier window than the 2-message one being audited.

## Narrative and roleplay

Scope: narrative and roleplay specifics (character consistency, plot/state tracking, belief and timeline reasoning). I read audit/03 (axes 4 and 5 in full, the rest by outline and grep), the 21-lever report's tables, and the outlines of memory-architecture.md and long-context.md, then opened 16 papers; 8 of them at full-text level for table numbers.

What the prior files do not cover: they are almost entirely about the memory store (budget, cache, verbatim, supersession, witnesses/known_by, consolidation, eval harness). memory-architecture.md itself says roleplay drift measurement is immature and its persona-drift claims trace to blogs. Grep finds nothing in them on persona drift correction, foreshadowing/payoff, thread lifecycle, story-clock arithmetic, or checking the model's reply against memory.

What the 2024-2026 literature adds:
- Persona drift is measurable within 8 rounds and persists past 100 rounds; a monitor that writes a behaviour-specific correction beats plain persona re-injection (87% vs 35-38% less drift).
- Narrators break their own story: 40-68% fact-conflict rates and under 14% of plot commitments satisfied (NCP-Bench, ICML 2026). A hierarchical memory cut commitment conflicts from 26% to 4% but left fact conflicts at 59-60%, so memory alone does not fix contradictions in the output.
- Long-story consistency errors are mostly factual and timeline errors (ConStory-Bench); explicit date arithmetic lifts temporal QA from 29.83 to 77.67 (TReMu).
- Models infer current beliefs (63.9%) far better than they recall what someone believed before an update (27.7%) (DToM-Track); a "this character was not there / does not know yet" hint lifts point-in-time consistency from 64.5 to 82.2 (TimeChara).
- Profiles that separate stable traits from event-driven change beat static retrieval (DREAM, KDD 2026).

Six ideas follow, ordered by benefit per extra LLM call. Every added LLM call runs after the reply (MESSAGE_RECEIVED, beside auto-sync or the Story State update) and its result is injected on the next turn, so none sits on the reply path.

Left out deliberately: emotion-state tracking or emotion-weighted retrieval. Emotional RAG (arXiv 2410.23041) claims gains but its abstract gives no figures, and ZifaMem (arXiv 2607.17564) found an added emotion state machine gave no measurable gain on any of five endpoints. A repetition/attractor monitor was also dropped: the paper I opened (arXiv 2606.30571) reports no numbers in its abstract.

Caveat on evidence: none of these papers tested a 1,000+ message user roleplay; the longest runs are about 100 rounds. Several are single-team preprints (2609.24532, 2601.07033, 2611.07469, 2603.14646).

### 24. Character drift monitor with a behaviour-specific corrective note

- **Verdict du vérificateur :** gardée
- **Valeur :** high: characters losing their voice after a few hundred messages is one of the most noticed long-roleplay failures, and this costs a fraction of a call per reply.
- **Effort :** M: one prompt, one scheduler, one transient injection slot and a small UI; no schema or backend change, works on both backends.
- **Coût à l'exécution :** 1 small LLM call every N turns (about 1.5-3k input tokens, under 150 output), run after the reply. Zero latency on the reply path. The transient note changes the prompt tail for one turn, so it costs a cache miss only on the last block.
- **Par rapport à `vecttauri-research` :** new. The prior files treat drift only as a measurement gap (memory-architecture.md, Q4 gaps); no axis or lever proposes detection or correction.
- **Déjà dans le code :** none: grep finds no drift or persona check in src/. Story State and Entity-Lore describe the story and the character but nothing compares recent replies with them.

**Ce que montre la recherche.** Li et al. found significant instruction drift within eight rounds of self-chat (LLaMA2-70B, GPT-3.5) and tie it to attention decay on the system prompt. Luz de Araujo et al. ran seven models past 100 rounds: persona fidelity keeps degrading, and persona replies converge on what the model says with no persona (abstract gives no figures). Leins et al. compared five prompt-level fixes over 1,200 conversations of 28 turns on four LLMs: re-injecting the persona cut LLM-rated drift by 35-38%, reflective reminders by 22-27%, and a monitor LLM that reads the persona plus the last four turns and writes a 2-4 sentence instruction naming the specific behaviours being under- or over-expressed cut it by 87% (slope -0.32 vs -2.39 points per checkpoint). Adaptive timing did not beat a fixed schedule. The note was a transient message for the next reply only, never saved to the transcript. The RSI preprint revised persona instructions and prompt policy from detected failures and reports bad responses falling from 14.00% to 4.94% over 500 hundred-round conversations (internal evaluation).

**La fonctionnalité.** A "Character drift" option. Every N assistant turns (fixed schedule, default about 8), after the reply arrives, one small LLM call gets the character card's description/personality, the Entity-Lore profile if one exists, and the last 4 turns. It returns either OK or a 2-4 sentence note such as "Vane has stopped using clipped, formal speech and is volunteering affection; restore the guardedness". The note is injected as a transient depth-0 or depth-1 block for the next reply only and then discarded. The user sees a small badge with the note, can edit or dismiss it, and sees a per-chat drift history in the inspector.

**Où ça s'insère.** New module under src/features/vecttauri/ beside story-state.js (same LLM config store, same every-N-windows trigger pattern and undo). Uses the existing MESSAGE_RECEIVED trigger in src/index.js, setExtensionPrompt for the transient block, generation-rate-limiter.js, and the retrieval inspector for display.

**Risques.** The 87% result bundles several elements the authors could not separate, used the same rating scale for correction and outcome, and covers one persona family over 28 turns. In roleplay, legitimate character development can look like drift: the monitor must compare against the evolving profile (see the character-arc idea), not only the original card. A wrong note can flatten a character, so it must be visible, editable and off by default. Extra calls draw on the shared generation rate limit.

**Papiers.**
- Prompting Against Persona Drift: Comparing Intervention Timing and Content in LLM-Simulated Conversations — Leins, Haase, Geronimus, Gonnermann-Mueller, Pokutta (2026, arXiv preprint (cs.HC)). <https://arxiv.org/abs/2609.24532>
- Persistent Personas? Role-Playing, Instruction Following, and Safety in Extended Interactions — Luz de Araujo, Hedderich, Modarressi, Schuetze, Roth (2025, EACL 2026). <https://arxiv.org/abs/2512.12775>
- Measuring and Controlling Instruction (In)Stability in Language Model Dialogs — Li, Liu, Bashkansky, Bau, Viegas, Pfister, Wattenberg (2024, COLM 2024). <https://arxiv.org/abs/2402.10962>
- Recursive Self-Improvement for Long-Horizon Role-Playing Dialogue — Y. L. Li, Y. H. Wu (2026, arXiv preprint). <https://arxiv.org/abs/2611.07469>

**Contrôle.**
- Papiers : yes. All four confirmed on arXiv with the stated titles and authors: 2609.24532 (Leins et al., submitted 21 Sep 2026), 2512.12775 (Luz de Araujo et al., Dec 2025, accepted EACL 2026), 2402.10962 (Li et al., COLM 2024), 2611.07469 (Y. L. Li, Y. H. Wu, 5 Nov 2026).
- Exactitude : overstated. The figures are right (35-38%, 22-27%, 87%, slope -0.32 vs -2.39, 1,200 conversations of 28 turns, 14.00% to 4.94%). But the 87% monitor did not read only the persona and the last four messages: it also received a table of 18 rated scale items with target value, current value and gap, which the proposed feature would not have. That condition was tested only with adaptive timing, so a fixed-schedule behaviour-specific monitor is untested; 'adaptive did not beat fixed' was shown for the other conditions. The judges were the same LLMs as the persona agents, with no human validation, and the personas were simulated ADHD students, not fiction characters.
- Nouveauté : new. grep for drift in src finds only code comments; 'persona' hits are the host's user persona (src/features/entity-lore/entity-lore-core.js). Nothing compares replies with a character description.
- Faisabilité : yes. The call runs after the reply, so it does not touch the per-reply time limit; it uses the user's LLM through the existing rate limiter and a setExtensionPrompt slot. The Entity-Lore profile input exists only on Qdrant, so on the Standard backend it works from the card alone.
- Note : prior_research 'new' holds: the two prior files do not propose drift detection or correction (drift appears only as a measurement gap in research_notes/memory-architecture.md). Expect a much smaller effect than 87% without the per-item rating table; the feature as specified is closer to an untested variant of the paper's condition.

### 25. Thread ledger: open threads get a lifecycle and trigger-gated payoff reminders

- **Verdict du vérificateur :** gardée
- **Valeur :** high: forgotten promises, quests and planted clues are the plot failures users notice after hundreds of messages, and the data is already being extracted.
- **Effort :** M: schema bump, prompt change in six languages, a ledger store and a tab; trigger matching can start as plain keyword and character overlap.
- **Coût à l'exécution :** No new LLM call: about 100-300 extra input tokens on the existing extraction call (the open-thread list) and a JS match per reply. Optional one-off call to backfill a ledger for an existing chat.
- **Par rapport à `vecttauri-research` :** new. The prior files list open_threads as an existing field only; no axis covers thread closure, triggers or payoff reminders. It complements audit/03 axis 4 (a resolved promise is one of the mutations that axis wants to supersede).
- **Déjà dans le code :** partial: open_threads strings on every event, the promise_or_oath type, and Story State's GOALS AND OPEN THREADS section. Nothing closes a thread: grep finds no resolved or status field, so threads only accumulate in event payloads and are retrieved as if still open.

**Ce que montre la recherche.** CFPG mines foreshadow-trigger-payoff structure (629 validated pairs from 148 books) and, at each generation step, injects only the setups whose trigger condition is now satisfied as explicit requirements; it is prompt-only. Average payoff score rose from 0.569 to 0.911 on GPT-4.1-mini, 0.657 to 0.940 on Claude Haiku 4.5 and 0.530 to 0.802 on Llama-3.1-8B, with a should-payoff rate of 0.965-1.000. NCP-Bench (100 interactive narrative environments, player agent vs narrator agent) found the best narrators satisfy under 14% of achievement commitments and keep commitments in only 42% of runs after 20 turns; a hierarchical working memory cut commitment conflicts from 26% to 4% but did not raise satisfied commitments (10.03% to 9.14%). Remembering a promise is not the same as paying it off.

**La fonctionnalité.** A "Threads" tab and a small always-on block. Each open_threads string and each promise_or_oath event becomes a ledger entry with status (open, advanced, resolved, dropped), the event that opened it, an optional trigger ("when the party reaches the harbour", "when Leon and Aria are alone") and the event that closed it. At extraction time the extractor is shown the short list of open thread titles and returns, per event, which ones it advances or resolves. Before a reply, threads whose trigger matches the present scene (characters and locations from Story State and the last messages, matched in JS) are injected as 1-3 lines: "Unresolved and now relevant: ...". The tab shows stale threads (open for more than X events) so the user can resolve, drop or pin them.

**Où ça s'insère.** eventbase-schema.js (new optional fields resolves_threads / advances_threads), prompts-i18n.js extraction prompt, a per-chat ledger in chat metadata next to Story State, story-state.js (its GOALS AND OPEN THREADS section can be rebuilt from the ledger instead of free text), summarizer-injection.js and eventbase-injection-core.js for the block, LinkGraph tab for display.

**Risques.** CFPG's numbers use oracle timing and book summaries, not live roleplay; its grounded-detection scores on small models were poor (Qwen2.5-7B 15.6% to 19.6%), so extractor-side matching of threads will be noisy on weak local models. Thread strings are free text and will need fuzzy merging. Pushing payoffs can railroad the user's story, so the block should say "relevant", not "must happen", and be capped at a few lines. Preprint, single team.

**Papiers.**
- Codified Foreshadowing-Payoff Text Generation — Yun, Zhou, Hou, Peng, Shang (2026, arXiv preprint). <https://arxiv.org/abs/2601.07033>
- Can LLM Agents Stick to the Script? A Benchmark for Long-Horizon Consistency in Interactive Narratives — Ma, Yan, Shi, Kam, Wang, Liu, Chen, Zhang, Wong (2026, ICML 2026). <https://arxiv.org/abs/2608.08160>

**Contrôle.**
- Papiers : yes. 2601.07033 (Yun, Zhou, Hou, Peng, Shang, 11 Jan 2026) and 2608.08160 (Ma et al., 8 Aug 2026, accepted ICML 2026) both confirmed.
- Exactitude : yes, with one correction. CFPG figures are exact (629 pairs, 148 books, 0.569 to 0.911, 0.657 to 0.940, 0.530 to 0.802, should-payoff 0.965-1.000, Qwen2.5-7B 15.6% to 19.6%, oracle timing in Table 1). NCP-Bench: 'under 14%' is the share of all commitments satisfied (best 13.42%, DeepSeek-V3.2), not of achievement commitments; 42% is GPT-5.2's survival rate after 20 turns. 26% to 4% and 10.03% to 9.14% are exact. Not mentioned by the idea: with the memory, conflicts with player input rose from 13% to 38%.
- Nouveauté : partial. open_threads (eventbase-schema.js, shown in summarizer-injection.js and eventbase-injection-core.js), Story State's GOALS AND OPEN THREADS (src/features/vecttauri/story-state-prompts.js), and, missed by the idea, StoryArc's link call already groups events into named threads (src/features/eventbase/story-arc-links-core.js). No status, closure or trigger field exists.
- Faisabilité : yes. No new call on the reply path: extra tokens on the existing extraction call and a JS match per reply. The ledger and block work on both backends; the LinkGraph display is Qdrant only.
- Note : prior_research is not fully 'new': audit/03 axis 6 gives arc nodes a resolved_threads field, and axis 4 lists a resolved promise_or_oath as a mutating event to supersede. Thread lifecycle, triggers and payoff reminders themselves are not in the prior files. Consider reusing StoryArc thread names as ledger keys instead of fuzzy-merging free-text open_threads.

### 26. Continuity check on the reply: flag contradictions with stored facts, with evidence

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: catches the errors users hate most (the broken sword is whole again, the dead NPC speaks), but it costs a call per reply and acts after the fact.
- **Effort :** M: one prompt with a strict quoted-evidence format, a marker UI and three actions; the supersede action depends on the still-open axis 4 fields but can start as a simple "outdated" flag.
- **Coût à l'exécution :** 1 LLM call per checked reply, after the reply (about 2-4k input tokens, small output). No reply latency. Can be limited to replies where retrieval injected events, or run every K turns, to cut cost.
- **Par rapport à `vecttauri-research` :** extends: audit/03 axis 4 (bi-temporal supersession) and report lever 18. Those change how memory is stored and reconciled at write time; this adds an output-side detector on the model's reply, a user-confirmed route into supersession ("the story changed"), and FactTrack's pre-fact/post-fact split as a more precise reconciliation prompt than the axis's NOOP/SUPERSEDE mini-call.
- **Déjà dans le code :** none on the output side. The retrieval trace already holds exactly the evidence set this check needs. Entity-Lore prompts ask the model to prefer later events, but nothing inspects the reply.

**Ce que montre la recherche.** ConStory-Bench (2,000 prompts, 5 error categories, 19 subtypes) measured consistency errors per 10,000 words from 0.113 (GPT-5 reasoning) through 0.711 (GPT-4o) to above 3 for weaker models; factual-detail and timeline errors dominate, and the contradicting passage sits on average 23-31% of the story length after the fact it breaks. Its LLM checker, which must quote evidence for each verdict, reached precision 0.884 and recall 0.550 against expert annotation. FactTrack decomposes each event into pre-facts (true before, ended by the event) and post-facts (true after) with validity intervals and checks new facts against overlapping ones: on ContraDoc, F1 rose from 10.48% to 57.32% with GPT-4o-mini, but precision fell from 89.29% to 52.71%. NCP-Bench saw narrator fact-conflict rates of 40-68%, and a memory-augmented narrator still conflicted in 59% of runs versus 60% without.

**La fonctionnalité.** An optional "Continuity check". After each assistant reply (or every K), one LLM call receives the reply, the Story State note, Core Facts and the events that were retrieved for that reply, and returns zero or more conflicts, each with the quoted sentence from the reply and the event it contradicts. A conflict shows as a marker on the message with the evidence and three actions: "swipe with correction" (adds a one-turn note naming the fact), "the story changed" (marks the old event as outdated, feeding the planned supersession fields), or "ignore". Conflicts are also logged per chat so the user can see which facts the model keeps getting wrong and pin them to Core Facts.

**Où ça s'insère.** New module in src/features/vecttauri/; reads src/shared/retrieval-trace.js (the events injected for that reply are already recorded), story-state.js and eventbase-core-facts.js; UI through the retrieval inspector and a message-level marker; "the story changed" writes through the existing event-edit path (eventbase-event-edits.js).

**Risques.** Scope is limited to facts in the evidence set: a contradiction with an event that was not retrieved is missed (the checker's own recall was 0.55 even with the full text). FactTrack shows the precision cost of aggressive detection (52.71%), so false alarms on legitimate story changes are likely; requiring a quoted pair and defaulting to a quiet marker rather than a popup limits the annoyance. One call per reply is the most expensive item in this list. ConStory-Bench is a preprint and its human baseline figures are internally inconsistent (0.139 vs 17.1% recall).

**Papiers.**
- Lost in Stories: Consistency Bugs in Long Story Generation by LLMs — Li, Guo, Wu, Lee, Li, Xie (2026, arXiv preprint). <https://arxiv.org/abs/2603.05890>
- FACTTRACK: Time-Aware World State Tracking in Story Outlines — Lyu, Yang, Kong, Klein (2024, arXiv preprint). <https://arxiv.org/abs/2407.16347>
- Can LLM Agents Stick to the Script? A Benchmark for Long-Horizon Consistency in Interactive Narratives — Ma, Yan, Shi, Kam, Wang, Liu, Chen, Zhang, Wong (2026, ICML 2026). <https://arxiv.org/abs/2608.08160>

**Contrôle.**
- Papiers : yes. 2603.05890 (Li, Guo, Wu, Lee, Li, Xie, 6 Mar 2026), 2407.16347 (Lyu, Yang, Kong, Klein, Jul 2024, v2 Jan 2025) and 2608.08160 (ICML 2026) confirmed.
- Exactitude : overstated. The checker's precision 0.884 and recall 0.550 were measured against 1,000 synthetically injected errors, not against expert annotation. The gap between a fact and its contradiction is not '23-31% on average': per subtype it runs from 4.7% to 31.0% and the paper gives no overall mean. Correct: 0.113 / 0.711 / above 3 errors per 10,000 words, factual and timeline errors dominant, FactTrack on ContraDoc (F1 10.48% to 57.32%, precision 89.29% to 52.71%, GPT-4o-mini), NCP fact conflicts 40-68% and 59% vs 60%.
- Nouveauté : new on the output side. Nothing inspects the reply; the only related text is the Core Facts header rule 'must never be contradicted' (src/shared/eventbase-injection-core.js). The evidence set is already recorded by src/shared/retrieval-trace.js.
- Faisabilité : yes. The call runs after the reply, outside the per-reply time limit. Cost is one LLM call per checked reply on the user's provider, shared with the generation rate limit; a weak local model will give many false alarms.
- Note : prior_research 'extends axis 4 / lever 18' is fair; the prior files only handle contradictions at write time and as a test set in the recall harness. The 'story changed' action depends on supersession fields that do not exist yet.

### 27. Story clock: computed elapsed-time labels and time-scoped recall

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: fixes a visible class of errors (wrong "yesterday", healed-too-fast injuries, seasons that jump) at near-zero running cost, but only in chats that keep a calendar.
- **Effort :** M: the arithmetic and labels are small; the hard part is fictional calendars and sparse dates, which needs a fallback to "unknown" rather than a guess.
- **Coût à l'exécution :** No extra LLM call and no extra embedding. A few output tokens per event at extraction if story_day is added; a regex or small parser per reply for time expressions (an LLM parse could ride on the existing Agent Mode planner or StoryArc router call when those are on).
- **Par rapport à `vecttauri-research` :** new. Audit/03 axis 4 uses message-index validity (valid_from_msg / valid_to_msg), which is chat order, not story time; no axis or lever computes elapsed story time or exposes time-scoped retrieval.
- **Déjà dans le code :** partial: DateTime, scene_time and real_world_date are extracted and shown; the Summarizer labels age in turns, not story time; StoryArc has first_time and last_time shapes. Nothing computes elapsed story time, and the FEATURE MAP lists time-range queries as not done.

**Ce que montre la recherche.** TReMu built a temporal benchmark on LoCoMo dialogues (relative time, cross-session dependencies). It stores each memory with an inferred date and has the model do date arithmetic in code instead of in its head: GPT-4o went from 29.83 with standard prompting to 77.67. ConStory-Bench reports timeline and plot-logic errors as one of the two dominant error classes in long stories; absolute-time contradictions appear on average 29.7% of the story length after the fact they break, the second-longest gap of any subtype.

**La fonctionnalité.** A per-chat story clock. Events already carry DateTime or a verbatim scene_time; a JS pass turns them into one monotonic story ordinal (ISO dates directly; for "Day 3, dusk" style calendars a cheap mapping the extractor fills as an extra integer field story_day, or interpolation between dated neighbours in chat order). Then, with no LLM: (1) the memory block opens with "Now: Day 47, evening" and each injected event carries a computed label ("12 days earlier", "same night") instead of only its raw date; (2) Story State's SITUATION line is stamped with the same clock; (3) time expressions in the user's message ("three days ago", "last winter", "before the siege") are resolved to an ordinal range and applied as a payload filter or boost on retrieval; (4) the Database Browser gets a timeline view and flags events whose date runs backwards against chat order.

**Où ça s'insère.** eventbase-schema.js (optional story_day), prompts-i18n.js, src/shared/eventbase-injection-core.js (labels and header), summarizer-injection.js (it already labels by "N turns ago"; add story time), eventbase-retrieval.js and the Qdrant filter path for the range filter, story-arc first_time / last_time recipes, database-browser.

**Risques.** TReMu's gain was measured on question answering with real-world dates and code execution, not on roleplay generation, so the transfer to "the narrator stops saying yesterday for something three weeks old" is an inference. Many chats never state dates; the feature must degrade to chat-order labels. A wrong ordinal produces confidently wrong "N days ago" labels, which is worse than none. Time-expression parsing is language-specific (the extension supports six tokenizer modes).

**Papiers.**
- TReMu: Towards Neuro-Symbolic Temporal Reasoning for LLM-Agents with Memory in Multi-Session Dialogues — Ge, Romeo, Cai, Shu, Sunkara, Benajiba, Zhang (2025, ACL 2025 Findings). <https://arxiv.org/abs/2502.01630>
- Lost in Stories: Consistency Bugs in Long Story Generation by LLMs — Li, Guo, Wu, Lee, Li, Xie (2026, arXiv preprint). <https://arxiv.org/abs/2603.05890>

**Contrôle.**
- Papiers : yes. 2502.01630 (Ge, Romeo, Cai, Shu, Sunkara, Benajiba, Zhang, ACL 2025 Findings) and 2603.05890 confirmed.
- Exactitude : yes for the papers (GPT-4o 29.83 to 77.67; absolute-time gap 29.7%; timeline errors among the two dominant classes). 'Second-longest gap of any subtype' was not checked. The transfer from date question answering to roleplay narration is the proposer's inference, as the idea says.
- Nouveauté : partial, and more is implemented than the idea and the FEATURE MAP say. src/shared/story-time.js plus _relativeTimeLabels in src/shared/eventbase-injection-core.js already compute per-event labels such as '3 days earlier' from DateTime, on by default (setting eventbase_relative_time, checked as '=== false'). The claim 'nothing computes elapsed story time' is wrong. Still absent: a 'Now:' header, a story_day ordinal for non-ISO calendars, time-expression parsing and range filters, a timeline view, backwards-date flags. Labels today are measured against the newest dated event in the injected block (needs two dated events), not against the present scene, and only the main EventBase block uses them.
- Faisabilité : yes. Pure JS plus one optional integer field at extraction; the range filter is straightforward on Qdrant and a post-filter on Standard. Time-expression parsing across the supported languages is the hard part.
- Note : Kept only in narrowed form: part (1), computed labels, already exists and must be dropped from the proposal. The remaining value is anchoring 'now' to the present scene rather than the block, the story_day ordinal for fictional calendars, and time-scoped recall. prior_research 'new' holds for those parts: audit/03 axis 4 uses message-index validity, not story time.

### 28. Presence hints and belief history for the active character

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: high in multi-character and secret-plot stories (NPCs stop knowing what they never saw), low in simple one-on-one chats.
- **Effort :** S for presence hints (pure JS on existing fields); M for belief history (schema, prompt, retrieval rule).
- **Coût à l'exécution :** Presence hints: none (a set comparison per injected event, a few tokens per event). Belief history: no new call if written by the existing extraction call when it emits a revelation; a few extra output tokens.
- **Par rapport à `vecttauri-research` :** extends: audit/03 axis 5 (witnesses / known_by, Strict and Tagged modes). Adds (1) a zero-schema first step that derives presence tags from the existing characters field, with TimeChara's measured gain and its measured over-caution side effect as the reason to tag rather than filter; (2) belief history, which neither axis 5 nor axis 4 stores: axis 4 keeps the old fact as historical but not who believed it and until when.
- **Déjà dans le code :** partial: every event has a characters list and there is manual alias merging; revelation is an event type and StoryArc has a reveals link. No witnesses / known_by fields, no presence tag, no record of earlier beliefs.

**Ce que montre la recherche.** TimeChara (10,895 instances from four novel series) tests whether a role-played character avoids knowledge it should not have at a given point. GPT-4o zero-shot scored 64.5% average spatiotemporal consistency: 46.0% on questions about events the character has not lived yet and 74.0% on past events it was absent from. Narrative-Experts adds two cheap pre-steps that produce a hint ("this is after your time point, do not mention it" / "you were not present, do not imply you were") and lifts the average to 82.2% (future 94.5%, past-absence 84.0%); restricting retrieval to before the time point gives 87.5%. Note past-presence fell from 90.0 to 83.0: hints make the model over-cautious about scenes the character did attend. DToM-Track tests belief tracking in multi-turn dialogue across six models: detecting that a belief changed 67.5%, inferring the current belief 63.9%, recalling the belief held before the update only 27.7% (12.1% to 40.9% by model).

**La fonctionnalité.** Two additions to the planned epistemic work. (a) Presence hints, usable today: for each injected event, compare its existing characters list (after Entity-tab alias merges) with the characters in the current scene; when an active character is not in the event, append a short tag "(Kael was not present)" and add one header rule. This is a hint, not a filter, so the narrator keeps the fact but stops letting Kael act on it. (b) Belief history: when a revelation event or a superseding event changes what a character knows, write a small belief record "Kael believed the dagger was lost at sea, until [event], when Aria showed it to him". These records are retrieved for why / first_time / chain questions and when the old belief is mentioned, so the character can refer correctly to what it used to think (the 27.7% case).

**Où ça s'insère.** (a) src/shared/eventbase-injection-core.js and story-arc injection, using story-arc-entity-core.js alias resolution and the Story State SITUATION section or host group data for who is present. (b) eventbase-schema.js (a belief record as a light event subtype or a prior_belief field), the extraction prompt for revelation events, story-arc recipes why / chain, Entity-Lore prompts.

**Risques.** The characters field means "people in the event", which includes people merely mentioned, so presence hints will sometimes say a character was absent when it was only named, and miss cases where a character learned the fact later; that is why it must be a tag and not a filter. TimeChara's own table shows over-caution (past-presence 90.0 to 83.0). TimeChara tests known novels, not user stories; DToM-Track is a preprint on synthetic dialogues. In one-on-one chats with an omniscient narrator card the hints are noise, so it needs a per-chat switch.

**Papiers.**
- TimeChara: Evaluating Point-in-Time Character Hallucination of Role-Playing Large Language Models — Ahn, Lee, Lim, Kim, Yun, Lee, Kim (2024, ACL 2024 Findings). <https://arxiv.org/abs/2405.18027>
- Dynamic Theory of Mind as a Temporal Memory Problem: Evidence from Large Language Models — Nguyen, Phan, Gonzalez (2026, arXiv preprint). <https://arxiv.org/abs/2603.14646>

**Contrôle.**
- Papiers : yes. 2405.18027 (Ahn, Lee, Lim, Kim, Yun, Lee, Kim, ACL 2024 Findings) and 2603.14646 (Nguyen, Phan, Gonzalez, 15 Mar 2026) confirmed.
- Exactitude : yes. TimeChara GPT-4o rows are exact (zero-shot 64.5 average, future 46.0, past-absence 74.0, past-presence 90.0; Narrative-Experts 82.2 / 94.5 / 84.0 / 83.0; RAG-cutoff 87.5), on a 600-instance sample judged by GPT-4 Turbo. DToM-Track figures are exact (67.5 / 63.9 / 27.7, range 12.1-40.9, six models).
- Nouveauté : new in code: no witnesses, known_by, presence tag or belief field anywhere in src (grep). Existing pieces: the characters list, manual alias merges (src/features/eventbase/story-arc-entity-core.js), the revelation type and the reveals link.
- Faisabilité : yes. Part (a) is a set comparison in JS on both backends, but it depends on knowing who is in the scene (group members, card, Story State SITUATION), which is unreliable in single-card multi-NPC chats. Part (b) rides on the existing extraction call.
- Note : prior_research says 'extends axis 5', but part (a) is essentially axis 5's Tagged mode already: audit/03 proposes the '(Kael DOES NOT KNOW THIS)' tag, a header rule, scene-character detection from group/card/SITUATION, and witnesses defaulting to characters when absent, which is the same zero-schema step. Only part (b), belief history, is not in the prior files. Kept on the strength of (b) and of TimeChara's over-caution figure as an argument for tagging over filtering.

### 29. Character arc sheet: stable traits plus a dated change log in Entity-Lore

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: keeps slow-burn development (rival to ally, trust earned) from being flattened back to the card, and makes the drift monitor safe to use.
- **Effort :** M: prompt and parser change in Entity-Lore plus an injection rule; no backend change. Existing profiles need a one-time rebuild.
- **Coût à l'exécution :** No new call type: it reshapes the existing Entity-Lore catch-up call. Appending log lines is shorter output than a full rewrite, so cost per catch-up should drop slightly. Injection adds roughly 100-200 tokens per active character.
- **Par rapport à `vecttauri-research` :** extends: audit/03 axis 6 (hierarchical consolidation, human curation) and the Entity-Lore synchronisation note in axis 4. Those consolidate events into scene / arc / saga summaries; this applies the idea per character, with a trait-versus-change split and belief/behaviour change lines, which the prior files do not describe.
- **Déjà dans le code :** partial: Entity-Lore writes a five-section profile at 10 events with catch-up every 30 and a Relationships section; Story State has a RELATIONSHIPS section. Both are rewritten prose of the present state: there is no separation of stable traits from change, no dated history, and no motivation link.

**Ce que montre la recherche.** DREAM builds an event graph in which each plot unit records emotion, cognition (belief) and behaviour, with links motivated_by and cognition_update_to, and derives a two-level profile: stable traits and event-driven change. Retrieval is limited to events before the current time and the retrieved subgraph is rewritten into a short dynamic profile. On CoSER it scored 62.86 with GPT-4o against 52.50 for plain RAG and 59.35 for the best baseline, and 57.22 against 46.56 with LLaMA-3.1-8B. Removing the dynamic profile cost 1-3.5 points (GPT-4o 62.86 to 59.37); removing timestamps cost up to 4.7. On LifeChoice the gain is small (69.97 vs 69.35) and it is not best on every row. LIFESTATE-BENCH (Hamlet plus a synthetic script, with questions on self-awareness, memory and relationship shifts) reports that non-parametric memory beats parametric methods and that all models forget as episodes accumulate (abstract gives no figures).

**La fonctionnalité.** Entity-Lore profiles gain two parts. A "Core" part (traits, speech, values) that is rewritten rarely, and a "Changes" log of dated one-liners in the form trigger event, what the character now believes or feels, how behaviour changed ("After Aria took the blame (Day 12): trusts her, stops reporting to the commander"). The catch-up call appends to the log instead of rewriting the whole profile. For characters present in the scene, a compact "who they are now" block (core plus the last 3-5 changes) is injected. The same split gives the drift monitor its target: a change recorded in the log is development, a deviation from both core and log is drift. The Entity tab shows the arc as a timeline with links to the source events.

**Où ça s'insère.** src/features/entity-lore/ (entity-lore-prompts.js already has five fixed sections including Relationships; add the log section and an append-only catch-up mode), the existing incremental catch-up every 30 events, relationship_change and character_state_change events as the source, LoreBase delivery through World Info, the Entity tab UI.

**Risques.** DREAM was evaluated on published novels with a full extraction graph, not on live chat, and its ablation does not isolate the trait/change split from the rest of the dynamic profile. The log can grow without bound and needs a cap with folding of old changes into Core. Wrongly logged changes become entrenched; user edits must keep winning, as they do today. Benefit overlaps partly with Story State.

**Papiers.**
- DREAM: LLM-based Dynamic Role-playing via Event-Aware Memory Graph — Xiao, Li, Wang, Li, Shui, Ji, Cai (2026, KDD 2026). <https://arxiv.org/abs/2608.05170>
- If an LLM Were a Character, Would It Know Its Own Story? Evaluating Lifelong Learning in LLMs — Fan, Huang, Yao, Fang, Liu, Han, Shang, Sun, Wang (2025, arXiv preprint). <https://arxiv.org/abs/2503.23514>

**Contrôle.**
- Papiers : yes. 2608.05170 (Xiao, Li, Wang, Li, Shui, Ji, Cai, 27 May 2026, accepted KDD 2026) and 2503.23514 (Fan et al., Mar 2025) confirmed.
- Exactitude : yes. CoSER 62.86 vs 52.50 vs 59.35 (GPT-4o) and 57.22 vs 46.56 (LLaMA-3.1-8B), ablations 59.37 and 58.18, LifeChoice 69.97 vs 69.35, link types and before-now retrieval all match. To add: on LifeChoice with LLaMA-3.1-8B DREAM loses to the baseline (65.29 vs 65.92), and removing retrieval, not the profile, is the largest ablation drop.
- Nouveauté : partial, and the idea's 'no dated history, no separation of stable traits' is wrong. src/features/entity-lore/entity-lore-prompts.js already has a [Personality] section for what stays true and a [Key events] section of turning points, oldest first, one per line with when, what happened, their part and the outcome, capped at 15 lines; the prompt asks for 'what stays true about them, and the turning points that made them who they are'. What is absent: belief/behaviour change lines, an append-only catch-up (today's catch-up rewrites the entry), and injection of a compact profile for characters in the scene (entries go through LoreBase/World Info).
- Faisabilité : yes, on Qdrant only (Entity-Lore requires LoreBase and StoryArc). It reshapes an existing background call, so there is no cost on the reply path.
- Note : prior_research 'extends axis 6' is fair; neither prior file describes a per-character change log. The real delta over today's Entity-Lore is smaller than presented: reword [Key events] into trigger / new belief / behaviour change, and make catch-up append. The DREAM ablation does not isolate the trait/change split.

## Efficiency and evaluation

Theme: efficiency and evaluation. The prior notes already cover most of the obvious ground, so each idea below either adds something they lack or sharpens an unbuilt axis with newer evidence.

What the prior files already hold (read: audit/03, the 21-lever report, performance.md, and greps of long-context.md, memory-architecture.md, ecosystem.md):
- LLMLingua, Selective Context, Prompt Cache and Self-Route (long-context.md).
- Matryoshka, int8/binary quantisation and bge-m3/Qwen3 migration (performance.md), with an explicit "do not quantise at this scale".
- The cache-zone layout and epoch lock (axis 2, rank 14).
- A recall harness with probe categories, Recall@K/MRR and an A/B snapshot (axis 7, rank 20).
- The same-harness/same-judge caveat and an over-extraction rate (memory-architecture.md).

What I checked in the repository (read-only):
- `buildSearchQuery` in src/features/eventbase/eventbase-reply.js joins the last two messages newest-first and only then splits into pieces.
- No code under src/features/eventbase reuses a router, planner or retrieval result on a swipe (grep for swipe/regenerat finds nothing relevant).
- `cached_tokens` is already read for the extension's own LLM calls (src/features/llm-provider/llm-provider-call.js, llm-call-report.js), but nothing measures the main chat prompt.
- manifest.json registers a `generate_interceptor`, which sees the chat array, not the final prompt.
- Doc/technical/benchmarking.md already reports sign-test style p-values for LoreBase.

About 22 papers were opened. The ideas, ordered by benefit per extra LLM call:
1. Cache-breaker detector for the main prompt (0 calls).
2. Speculative pre-retrieval as soon as the assistant reply lands (0 calls).
3. Swipe reuse plus an embedding gate before the StoryArc router and Agent planner (saves calls).
4. Recall self-test v2: source-event gold, failure attribution by layer, paired statistics.
5. Extraction fidelity audit (hallucination and omission rate per extraction model).
6. Judge guard for every LLM-judged comparison.
7. Embedding trial on the user's own chat before any migration.
8. Scene-aligned buffered extraction.

Deliberately not proposed:
- LLMLingua-2 compression of the injected block: events are already paraphrases, and a browser encoder pass costs latency for little gain.
- Binary/Matryoshka search: the prior "do not quantise" verdict still holds at tens of thousands of events.
- LazyMem-style query-time construction (arXiv 2607.22690): it needs a trained 4B model.

Venue caveat: I cite only venues shown on the pages I opened; several of these are arXiv preprints.

### 30. Cache-breaker detector for the main chat prompt (and a stable prefix for the extension's own calls)

- **Verdict du vérificateur :** gardée
- **Valeur :** high: on chats of 50k-128k tokens a broken prefix is paid on every reply, and today the user cannot see which block causes it.
- **Effort :** M: the diff and readout are simple, but the interceptor sees the chat array and not the final assembled prompt, so the divergence point is approximate unless the host exposes the final prompt.
- **Coût à l'exécution :** 0 LLM calls and 0 embeddings. One linear pass over the outgoing messages (hash per message), a few milliseconds.
- **Par rapport à `vecttauri-research` :** extends: audit/03 axis 2 (cache zones, epoch lock) and report rank 14 (LoreBase prefix stability). Those prescribe a layout; this adds measurement on the main prompt, attribution to a named block, and the same discipline for extraction and link calls, with 2026 evidence that the failure is silent.
- **Déjà dans le code :** partial: cached_tokens is read for the extension's own calls (llm-provider-call.js) and LoreBase reports its pick-prompt cache; ghosting batches exist to protect the prefix. Nothing measures the main chat prompt or names the block that broke it.

**Ce que montre la recherche.** Don't Break the Cache ran 100 multi-turn DeepResearch Bench tasks on four models with three cache-boundary strategies.
- Cost fell 41-81% against no caching: GPT-5.2 79-81%, Claude Sonnet 4.5 about 78%, GPT-4o 46-48%, Gemini 2.5 Pro 28-41%.
- Time to first token was less predictable: full-context caching made GPT-4o 8.8% slower, while system-prompt-only caching made it 30.9% faster.
- It names timestamps, session IDs and other dynamic values early in the prompt as the usual breakers, and says dynamic content belongs at the end.

Silent and Costly studied 120 caching-related pull requests in 10 agent systems.
- Most mis-integrations fail silently, either as request-side misconfiguration or as read-side miscounting of cached tokens.
- Its linter found 32 more in 571 projects at 0.86 precision; 21 were confirmed by developers.

Together: the saving is large, and it is lost without any visible error unless something measures it.

**La fonctionnalité.** A "Prompt cache" row in Last retrieval, plus a toast on regression. After each generation the extension compares this turn's outgoing chat array with the previous turn's and reports:
- the first position where they diverge;
- which extension block sits at or before that point (EventBase, Summarizer, Core Facts, Story State, LoreBase, or a ghosting batch);
- an estimate of the tokens after the break, as "x% of the prompt had to be re-read".

Where the host exposes the reply's usage, it also shows the real cached-token share, labelled as provider-reported. A one-click hint proposes the fix, for example "Story State changed at depth 4; move it to depth 0".

Second half: the extension's own high-volume calls (extraction windows, StoryArc link calls) get a byte-stable prefix with every volatile part last. The existing cached_tokens field is summed into a per-feature hit rate.

**Où ça s'insère.** - src/features/vecttauri/retrieval-inspector.js and src/shared/retrieval-trace.js for the readout.
- The `generate_interceptor` (manifest.json, `vecttauri_rearrangeChat`) and applyGhosting in src/features/eventbase/summarizer-injection.js for the turn-to-turn diff.
- src/features/llm-provider/llm-call-report.js for the per-feature hit rate.
- Prompt builders in eventbase-extractor.js and story-arc-links.js for the stable prefix.

**Risques.** - The diff is on the chat array, so breaks caused by the host's own prompt assembly (World Info, author's note) are invisible or misattributed.
- Local backends and some providers report no cached-token usage, so the real hit rate is often unavailable.
- The papers measured agentic research tasks, not roleplay; the percentages are indicative only.
- A warning that fires every turn would be noise; it needs a threshold.

**Papiers.**
- Don't Break the Cache: An Evaluation of Prompt Caching for Long-Horizon Agentic Tasks — Elias Lumer et al. (2026, arXiv preprint). <https://arxiv.org/html/2601.06007v2>
- Silent and Costly: Characterizing and Detecting Prompt-Caching Mis-Integration in LLM Agents — Ying Zhang, Ruoqi Guo, Yi Liu, Gelei Deng, Yuekang Li, Yepang Liu, Leo Zhang (2026, arXiv preprint; ICSE 2027 per the abstract page). <https://arxiv.org/abs/2610.34817>

**Contrôle.**
- Papiers : yes. Both confirmed on arXiv. "Don't Break the Cache" (arXiv 2601.06007, Lumer, Nizar, Jangiti, Frank, Gulati, Phadate, Subbiah, Jan 2026). "Silent and Costly" (arXiv 2610.34817, the seven listed authors, Oct 2026, accepted at ICSE 2027).
- Exactitude : overstated. Corrections: (1) DeepResearch Bench has 100 tasks, but the paper ran 40 sessions per cache condition per model, over 500 sessions in all, not 100 tasks per model. (2) The abstract says 41-80%; the table spans 27.8% (Gemini, tool results excluded) to 81.4% (GPT-5.2), so "41-81%" contradicts the idea's own Gemini 28-41% figure. (3) Timestamps and session IDs as cache breakers is advice in the paper, not a measured result. The GPT-4o TTFT figures (-8.8% and +30.9%) and all Silent and Costly numbers (120 PRs, 10 systems, 32 in 571 projects, 0.86 precision, 21 confirmations) are correct.
- Nouveauté : partial. Already there: cached_tokens parsed for the extension's own calls (src/features/llm-provider/llm-provider-call.js:556), exposed per call through the public API (public-api-core.js:192), LoreBase pick cache reporting (lorebase-reply-core.js:297), eventbase_ghost_batch_size. Absent: any measurement on the main reply, any per-feature hit-rate sum (llm-call-report.js only relays single calls), any block attribution.
- Faisabilité : hard. EventBase, Core Facts, Story State and Summarizer are injected with setExtensionPrompt (eventbase-reply.js:113-139, eventbase-workflow.js:1463), which the host assembles after the interceptor. So the chat array seen by vecttauri_rearrangeChat (src/index.js:492) contains none of the blocks to be attributed; only ghosting is visible there. The diff must instead hash each block's own text and depth turn to turn, or read the host's final-prompt event, which nothing in src subscribes to today (not verified that the host fires one for every API type). The main reply's usage is not read anywhere in src, so the provider-reported share is uncertain. The stable-prefix half for extraction and link calls is straightforward.
- Note : Keep, but redesign the mechanism: per-block hash comparison instead of a chat-array diff. prior_research label "extends" is correct: audit/03 axis 2 prescribes the layout, epoch lock and no volatile fields; the report's "Mesurer d'abord" table already proposes a LoreBase prefix hash and cache hit rate, so only main-prompt measurement and block attribution are added. Evidence is from agentic research tasks, not roleplay.

### 31. Speculative pre-retrieval: embed and search as soon as the assistant reply lands

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: high for remote or slow embedding providers and for StoryArc/Agent turns that already use most of the time limit; low for a fast local embedder.
- **Effort :** M: needs per-message piece splitting (changes which pieces are searched, so the retrieval tests move) and invalidation on edit, swipe, delete and chat switch.
- **Coût à l'exécution :** 0 LLM calls. About one extra embedding request per turn (the assistant message alone), plus one per typing pause if that option is on. The reply-time embedding wait drops for warm pieces; the report's digest measured 2.9-16 s when a server embeds on the fly against 18-23 ms with a ready vector.
- **Par rapport à `vecttauri-research` :** new: the prior files cover the exact cache, single-flight, hedging and parallel bounds (ranks 7, 8) but nothing that starts retrieval before send.
- **Déjà dans le code :** partial: exact embedding cache with single-flight, hedged embedding requests, and StoryArc's reads started beside the router. Nothing runs before the user presses send.

**Ce que montre la recherche.** - Stream RAG issues tool queries in parallel with the user's input, before it is finished. It reports 20% lower tool-use latency and accuracy rising from 11.1% to 34.2% on AudioCRAG.
- Galbraith shows the benefit depends on whether the right query is knowable early: on 1,371 CRAG questions, 73.9% admit latency hiding at a realistic operating point, and this is a property of the query, not the system.
- PipeRAG runs retrieval concurrently with generation and reports up to 2.6x lower end-to-end latency.

None of these is a chat-memory setting; they support the mechanism, not a specific number here.

**La fonctionnalité.** "Warm search" (default on, no visible UI beyond a line in Last retrieval). In roleplay half of the query is known long before the user sends: the assistant's last reply.
- On MESSAGE_RECEIVED the extension embeds the assistant message as its own search piece and runs the dense+sparse search for it, keeping the hits in memory.
- Optionally, while the user types (debounced about 800 ms, only after a pause), it embeds the draft too.
- At send time only the user message is new: cached pieces hit the exact embedding cache and the stored hits are merged by max score as today.
- Last retrieval shows "2 of 3 pieces were warm, saved about N ms".

Required change: `buildSearchQuery` joins the two messages newest-first before splitting, so piece boundaries shift with the user text. Splitting per message first makes the assistant pieces identical before and after send.

**Où ça s'insère.** - src/features/eventbase/eventbase-reply.js (`buildSearchQuery`) and eventbase-retrieval.js (`searchPiecesWithinCap`) for per-message pieces.
- src/features/vector-backend/embedding-cache.js for the exact cache and single-flight.
- The MESSAGE_RECEIVED hook in src/index.js.
- src/shared/retrieval-budget.js for the time bound.
- story-arc-retrieval.js already starts reads beside the router (`startStoryRecipeReads`); this is the same pattern, one step earlier.

**Risques.** - Wasted embedding calls when the user swipes or edits the reply; this matters on metered providers and must respect rate_limit_calls.
- Changing the piece split changes ranking slightly; it needs an A/B on the self-test.
- The typing option sends drafts to the embedding provider before the user sends, a privacy point that should be opt-in.
- With a fast local embedder the saving is small.

**Papiers.**
- Stream RAG: Instant and Accurate Spoken Dialogue Systems with Streaming Tool Usage — Siddhant Arora, Haidar Khan, Kai Sun, Xin Luna Dong, et al. (2025, arXiv preprint). <https://arxiv.org/abs/2510.02044>
- When Does Streaming Tool Use Help? Characterizing Tool-Intent Stabilization in Streaming Retrieval-Augmented Generation — Elroy Galbraith (2026, arXiv preprint). <https://arxiv.org/abs/2606.20113>
- PipeRAG: Fast Retrieval-Augmented Generation via Algorithm-System Co-design — Wenqi Jiang, Shuai Zhang, Boran Han, Jie Wang, Bernie Wang, Tim Kraska (2024, arXiv preprint). <https://arxiv.org/abs/2403.05676>

**Contrôle.**
- Papiers : yes. Stream RAG (arXiv 2510.02044, Arora et al., 17 authors, Oct 2025), Galbraith (arXiv 2606.20113, June 2026, sole author), PipeRAG (arXiv 2403.05676, Jiang et al., Mar 2024) all confirmed with the stated titles and authors.
- Exactitude : yes for the papers: 20% lower tool latency and 11.1% to 34.2% on AudioCRAG; 73.9% of 1,371 CRAG questions streamable; up to 2.6x for PipeRAG. Overstated for the feature's saving: the 2.9-16 s figure in the prior report is the Qdrant server embedding on the fly, a path already removed (the client embeds once and reuses the vector, vector-api.js:699, qdrant.js:820). The real saving is one client embedding round-trip plus one search per warm piece.
- Nouveauté : new in the repo. MESSAGE_RECEIVED only triggers auto-sync (src/index.js:741); nothing runs before send. Building blocks exist: embedding-cache.js (exact LRU, single-flight), vector_hedge_after_ms, startStoryRecipeReads (story-arc-retrieval.js:280).
- Faisabilité : yes. No LLM call, about one extra embedding per turn. Depends entirely on the split change: buildSearchQuery (eventbase-reply.js:47) joins the last messages newest-first into one string before searchPiecesWithinCap, so no piece is identical before and after send unless pieces are cut per message. That changes which pieces are searched and needs an A/B. The typing-draft option sends unsent text to the embedding provider and must stay opt-in.
- Note : prior_research "new" holds: neither audit/03 nor the report proposes starting retrieval before send (the report's rank 7 and line 46 cover only the cache and precomputed vectors). Low priority: the gain is small with a local embedder and none of the three papers is a chat-memory setting. Worth keeping only for slow remote embedding providers; the per-message split is the real work and the real risk.

### 32. Swipe reuse and an embedding gate in front of the StoryArc router and Agent planner

- **Verdict du vérificateur :** gardée
- **Valeur :** high: roleplay users swipe constantly and most turns are ordinary scene turns; under StoryArc every one of them currently pays a router call.
- **Effort :** S for swipe reuse (a keyed in-memory result); M for the gate (label log per chat, kNN, threshold tuning, trace entries).
- **Coût à l'exécution :** Negative.
- Swipe reuse removes 1-3 LLM calls per swipe under StoryArc (router, thread pick, cut) or 1 under Agent Mode.
- The gate removes one router or planner call on confident turns, for a cosine pass over a few hundred stored vectors (under 5 ms).
- StoryArc's reads already start beside the router, so the saving is mostly calls and money, less wall-clock time.
- **Par rapport à `vecttauri-research` :** new: the prior files cite Self-Route (long-context.md) only as RAG against long context; none proposes skipping or reusing the router/planner call or a learned gate. Related to, but distinct from, the audit's cache-epoch lock (axis 2), which reuses the injected event list for cache stability.
- **Déjà dans le code :** partial: the router already maps ordinary turns to a block with no further LLM call, and falls back to the pre-search on failure. No reuse on swipe and no learned shortcut before the router.

**Ce que montre la recherche.** Adaptive-RAG puts a small classifier in front of retrieval that picks no retrieval, one step or multi-step per query.
- With GPT-3.5 it reached 50.91 F1 at 1.46x the single-step time; always-multi-step reached 50.87 F1 at 3.33x. Same quality for under half the time.
- The classifier itself (T5-Large) was only 54.5% accurate, so the gain comes from being right on the cheap cases, not from a good classifier.

The kNN-router paper routes by majority vote of the nearest stored queries in embedding space.
- On utility prediction kNN (k=100) scored 52.68 average AUC, against 53.14 for linear, 51.71 for MLP and an oracle at 64.91.
- On selection-based text routing kNN was behind (about 39-40 against 42-43 for learned routers).

So a cheap embedding gate is competitive but not reliable alone; it needs an escalation path.

**La fonctionnalité.** Two parts, both aimed at removing LLM calls.

(a) Swipe and regenerate reuse. When the user swipes, the last user message and the history are unchanged, so the router's shape and subject, the planner's queries, the thread pick and the cut are reused from the previous attempt. Today nothing in src/features/eventbase does this.

(b) Learned gate. Every router decision is already made by an LLM, so the extension logs (query embedding, shape) pairs per chat as free labels.
- After about 100 logged turns, a kNN vote over those embeddings predicts "ordinary scene turn" against "question about the past".
- When the vote is unanimous and the margin is high, the router call is skipped; otherwise the LLM router runs as today.
- The same gate decides whether Agent Mode's planner is worth calling.

The user sees "router skipped (gate, 0.93)" in Last retrieval and a counter of calls saved, with a strictness slider and an off switch.

**Où ça s'insère.** - src/features/eventbase/story-arc-core.js (router prompt, STORY_ROUTE_RULE; add a rule name for gate and reuse).
- story-arc-retrieval.js, agentic-retrieval.js and planner-seats-core.js.
- eventbase-reply.js (`retrieveEventsForTurn`) for the reuse key (hash of the query texts plus the collection change number).
- embedding-cache.js: the query vector is already computed for the search, so the gate adds no embedding.

**Risques.** - A wrong skip turns a question about the past into an ordinary turn and the memory block is worse; the evidence above says such classifiers are mediocre, so the threshold must be conservative and escalation the default.
- Labels are the router's own outputs, so its mistakes are learned.
- Per-chat cold start.
- Swipe reuse must be invalidated when the user edits the message or new events are inserted between attempts.

**Papiers.**
- Adaptive-RAG: Learning to Adapt Retrieval-Augmented Large Language Models through Question Complexity — Soyeong Jeong, Jinheon Baek, Sukmin Cho, Sung Ju Hwang, Jong C. Park (2024, NAACL 2024). <https://arxiv.org/html/2403.14403v2>
- Rethinking Predictive Modeling for LLM Routing: When Simple kNN Beats Complex Learned Routers — Yang Li (2025, arXiv preprint). <https://arxiv.org/html/2505.12601v1>

**Contrôle.**
- Papiers : yes. Adaptive-RAG (arXiv 2403.14403, Jeong, Baek, Cho, Hwang, Park, NAACL 2024) and the kNN routing paper (arXiv 2505.12601, Yang Li, 2025) confirmed.
- Exactitude : yes on the numbers: GPT-3.5 50.91 F1 at 1.46x against multi-step 50.87 at 3.33x; classifier T5-Large at 54.52% accuracy; kNN (k=100) 52.68 against linear 53.14, MLP 51.71, oracle 64.91; selection routing kNN 38.98-39.75 against 42.33-42.85. Two caveats: the 54.5% classifier accuracy is from the FLAN-T5-XL setting, and the kNN paper routes queries between LLM models, not between query shapes, so it supports the gate only by analogy.
- Nouveauté : new in the repo. No swipe or regenerate reuse in src/features/eventbase: runEventBaseReplyStep receives the host's generation type (eventbase-reply.js:153) but uses it only for the quiet-prompt check; no router/planner result cache and no kNN gate. Only the query embedding is reused on a swipe (embedding-cache.js).
- Faisabilité : yes. Swipe reuse is an in-memory keyed result and the generation type is already passed to the interceptor. The gate is a cosine pass over a few hundred stored vectors and needs per-chat label storage. The risk is a wrong skip, which the cited evidence says is likely with a mediocre classifier.
- Note : The "new" label is wrong for part (a). audit/03 axis 2 (line 131, eventbase_cache_epoch_turns) already proposes reusing the exact serialized event list on swipe/regeneration, which implies skipping router, planner and cut. Relabel (a) as "extends" and build it as that epoch lock. Only part (b), the learned gate, is new, and it is the weaker half: labels are the router's own outputs, cold start per chat, and the evidence is an analogy. Ship (a) first; treat (b) as an experiment measured with the self-test.

### 33. Recall self-test v2: source-event gold, failure attribution by layer, and paired statistics

- **Verdict du vérificateur :** gardée
- **Valeur :** high: it is the only way a user can tell whether a change of embedding model, RRF k, weights or top-K helped on their own 3,000-message chat.
- **Effort :** M: probe generation and ID scoring are small; the attribution needs the trace to expose candidate-stage absence as well as drops, and the UI needs the paired comparison.
- **Coût à l'exécution :** Offline only; nothing per reply.
- One LLM call per probe to write it (about 50 calls, one time per chat, batchable 5-10 events per call).
- A run is 50 retrievals (50 embedding requests, cached on re-runs), a few seconds on Qdrant.
- Under StoryArc or Agent Mode a run also makes their LLM calls, unless the test is restricted to the base search.
- **Par rapport à `vecttauri-research` :** extends: audit/03 axis 7 (RP Recall Lab) and report rank 20, plus memory-architecture.md's harness sketch. Added: provenance-only gold justified by the measured weakness of LLM relevance labels, EvalMem-style attribution of each miss to a pipeline layer using the existing trace, paired significance testing, and an explicit optimism caveat for synthetic probes.
- **Déjà dans le code :** partial: Query Tester, Last retrieval with drop reasons and score components, native-vs-JS rerank comparison, and a judge-graded LoreBase-only benchmark. No EventBase probe set, no recall number, no failure attribution.

**Ce que montre la recherche.** Synthetic Test Collections (TREC DL 2023, 82 queries):
- LLM-written queries rank retrieval systems almost like real ones (Kendall tau 0.8151).
- LLM relevance labels agree only fairly with humans (Cohen's kappa 0.24 on real queries, 0.26 on synthetic).
- Every system scored higher on the synthetic set, so synthetic probes are easier than real ones.

EvalMem runs three examiners per failed question: was the fact stored (encoding), did the native retriever return it (retrieval), can the model answer from oracle evidence (generation).
- On default LoCoMo, retrieval defects were 22.1%, encoding 7.7% and generation 6.5%.
- A recall-first strategy raised recall of present evidence from 70.2% to 95.6%.

LongMemEval (500 questions, five abilities):
- Its GPT-4o judge agrees with human experts more than 97% of the time.
- Indexing with extracted facts improves recall@k by 9.4% and answer accuracy by 5.4% on average.

**La fonctionnalité.** A "Memory self-test" page in Diagnostics that makes three design decisions the prior harness sketch leaves open.

1. Gold comes from provenance, not from a judge. Each probe is written by one LLM call from a sampled stored event ("write the line a player would say later that needs this memory"). The gold is that event's event_id plus near-duplicates sharing its source window. Scoring is pure ID matching in a dry run of the real retrieval, so the weak LLM relevance labels (kappa about 0.25) are never used.

2. Every miss is attributed to a layer, read off the existing retrieval trace:
- not stored (no event for that window; filtered by min importance);
- not retrieved (absent from the overfetch);
- retrieved but dropped (threshold, dedup, top-K, Core Facts removal);
- injected but cut.
The user sees a bar such as "62% found; of the misses 20% never extracted, 55% not in candidates, 25% dropped by dedup", which says which setting to touch.

3. A/B results are paired. The same probes run under both settings, and the page reports wins/losses with a sign-test p-value and a bootstrap interval. It says "no detectable difference" when the interval crosses zero.

Probes are stratified by event age and type, stored with the collection, and reusable.

**Où ça s'insère.** - src/features/diagnostics/query-tester.js and diagnostics-runner.js for the page.
- `searchEventBaseAsReply` / `previewEventBaseRetrieval` in eventbase-reply.js as the dry run.
- src/shared/retrieval-trace.js for the drop reasons used in attribution.
- Window records by message hash (eventbase-chat-sync.js) for the "never extracted" check.
- The scoring and sign-test method already described in Doc/technical/benchmarking.md.

**Risques.** - A probe written from an event's own summary shares its vocabulary, so recall is optimistic (the paper saw higher scores on synthetic sets). Mitigate by asking for a paraphrase without the event's keywords and by reporting it as an upper bound.
- The gold is one event while several may be acceptable, which understates recall.
- 50 probes detect only large differences.
- It tests retrieval, not whether the reply used the memory.

**Papiers.**
- Synthetic Test Collections for Retrieval Evaluation — Hossein A. Rahmani, Nick Craswell, Emine Yilmaz, Bhaskar Mitra, Daniel Campos (2024, SIGIR 2024). <https://arxiv.org/html/2405.07767v1>
- EvalMem: An Operation-Level Diagnostic Framework for Long-Term Memory Systems — Zeyu Liu, Jian Zhong, et al. (2026, arXiv preprint; EMNLP 2026 Findings per the abstract page). <https://arxiv.org/abs/2609.22231>
- LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory — Di Wu, Hongwei Wang, Wenhao Yu, Yuwei Zhang, Kai-Wei Chang, Dong Yu (2025, ICLR 2025). <https://arxiv.org/html/2410.10813v2>

**Contrôle.**
- Papiers : yes. Synthetic Test Collections (arXiv 2405.07767, Rahmani, Craswell, Yilmaz, Mitra, Campos, SIGIR 2024), EvalMem (arXiv 2609.22231, Liu, Zhong et al., 15 authors, EMNLP 2026 Findings), LongMemEval (arXiv 2410.10813, Wu et al., ICLR 2025, confirmed on the ICLR site) all confirmed.
- Exactitude : yes. Kendall tau 0.8151, kappa 0.24 / 0.26, 82 queries (51 real, 31 synthetic), higher scores on synthetic sets; EvalMem 22.1% / 7.7% / 6.5% and 70.2% to 95.6%; LongMemEval 500 questions, over 97% judge agreement, +9.4% recall@k and +5.4% accuracy. Small precision: the 0.24 kappa is GPT-4 against human labels in one TREC track.
- Nouveauté : partial. Existing: diagnostics/query-tester.js, vecttauri/retrieval-inspector.js with src/shared/retrieval-trace.js (drop reasons and score components), the native-vs-JS rerank comparison, and exact sign tests described in Doc/technical/benchmarking.md (documentation only, LoreBase only). No EventBase probe set, recall number or miss attribution in src.
- Faisabilité : yes. Offline, about 50 LLM calls once per chat to write probes, then embedding-only replays. Attribution needs the trace to record candidates absent from the overfetch, which it does not do today (it records only statuses the pipeline computes). Under StoryArc or Agent Mode each replay also makes their LLM calls.
- Note : prior_research "extends" is correct, but the delta is smaller than stated: audit/03 axis 7 (RP Recall Lab) already has auto-generated probes with gold_event_ids, Recall@K, MRR, a dry-run replay and a before/after A/B comparator, and the report's rank 20 and "Mesurer d'abord" table ask for the same harness. What is actually added is per-layer miss attribution and paired significance. Keep as the concrete spec for the open rank 20; it is also the prerequisite for ideas 2, 3 and 7.

### 34. Extraction fidelity audit: hallucination and omission rate per extraction model and prompt

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: invisible day to day, but it answers the recurring question "can I use a cheaper or local model for extraction" and catches false events before they are pinned.
- **Effort :** M: one new judge prompt per language, sampling, a results table and the link to read-again.
- **Coût à l'exécution :** Offline, on demand: one LLM call per sampled window (30 by default), each roughly the size of an extraction call. Nothing per reply.
- **Par rapport à `vecttauri-research` :** extends: memory-architecture.md's "over-extraction should be measured as a rate" (ADD-rate). Added: the two failure types that note does not measure, fabricated content and omissions, per HaluMem's stage-wise metrics, tied to the existing provenance fields and the read-again repair path.
- **Déjà dans le code :** partial: "Read windows already read again", Compact collection (repeat extractions), manual edit/delete in the Database Browser. Nothing measures whether events are faithful to their source or what was missed.

**Ce que montre la recherche.** HaluMem scores memory systems per operation instead of end-to-end.
- Extraction: recall of reference memories, accuracy of extracted ones, and resistance to false memories (content never confirmed).
- Updating and question answering: correct, hallucination and omission rates.

Measured results (medium / long set):
- Extraction recall: Mem0 42.9% / 3.2%, Supermemory 41.5% / 53.0%, MemOS 74.1% / 81.9%.
- Accuracy of extracted memories: about 60% on the medium set, 30-46% on the long one.
- Most systems omit more than half of the updates.
- No system passes 70% question-answering accuracy.

Its conclusion is that errors are created and accumulate at extraction and updating, then propagate to answers. Ragas (abstract only opened) is the reference-free family this borrows from: checking output against the given context without human gold labels.

**La fonctionnalité.** An "Extraction audit" button in the Database Browser. The retrieval self-test cannot see this failure: an event that is confidently wrong, or a scene that left no event.

It samples N windows (default 30, stratified across the chat), reloads their source messages through source_message_hashes, and makes one judge call per window with the messages and the stored events. The judge returns:
- for each event, supported / partly supported / unsupported by the messages, with the offending field (summary, cause, result, characters);
- a list of memorable facts in the messages that no event covers.

The page shows a hallucination rate, an omission rate and events per window, plus the flagged events with a one-click "read this window again".

Its main use is choosing a cheaper extraction model or a custom prompt: run the audit on the same windows after re-reading with model B and compare. A window with a high-importance unsupported event is highlighted, since auto-pin can put it into Core Facts permanently.

**Où ça s'insère.** - Database Browser and src/features/diagnostics.
- eventbase-extractor.js and eventbase-schema.js (event fields, source_window_start/end, source_message_hashes).
- eventbase-read-again*.js for the repair action.
- generation-rate-limiter.js for throttling.
- prompts-i18n.js for a per-language judge prompt.
- The LLM-call report for cost.

**Risques.** - The judge is itself an LLM and can be wrong, especially on omissions, which are subjective in fiction (what counts as memorable); present the rates as relative between two models, not absolute.
- Source messages may have been edited or deleted since extraction, so those windows must be skipped.
- Roleplay has unreliable narrators and lies; "unsupported" can mean the event recorded an inference.
- 30 windows give wide intervals.

**Papiers.**
- HaluMem: Evaluating Hallucinations in Memory Systems of Agents — Ding Chen, Simin Niu, Kehang Li, Peng Liu, Xiangping Zheng, Bo Tang, Xinchi Li, Feiyu Xiong, Zhiyu Li (2025, arXiv preprint). <https://arxiv.org/html/2511.03506v3>
- Ragas: Automated Evaluation of Retrieval Augmented Generation — Shahul Es, Jithin James, Luis Espinosa-Anke, Steven Schockaert (2023, arXiv preprint). <https://arxiv.org/abs/2309.15217>

**Contrôle.**
- Papiers : yes. HaluMem (arXiv 2511.03506, the nine listed authors, 2025) and Ragas (arXiv 2309.15217, Es, James, Espinosa-Anke, Schockaert, 2023) confirmed.
- Exactitude : yes, slightly selective. Extraction recall Mem0 42.9% / 3.2%, Supermemory 41.5% / 53.0%, MemOS 74.1% / 81.9% match the table. "Accuracy about 60% on the medium set" omits Memobase at 32.3%; on the long set the range is 25.6-46.0%, not 30-46%. Update omission is above 50% for four of five systems (MemOS 34-37%). All systems are under 70% QA accuracy.
- Nouveauté : new for the measurement. Existing partial pieces: eventbase-read-again*.js, eventbase-compaction*.js, manual edit/delete in the Database Browser, source_message_hashes in the schema. Nothing in src grades events against their source messages (no judge, faithfulness or omission code found).
- Faisabilité : yes. Offline and on demand, one LLM call per sampled window through the existing provider and generation-rate-limiter.js. Windows whose source messages were edited or deleted must be skipped. The judge is the user's own model, so results are only meaningful as a comparison between two extraction setups.
- Note : prior_research "extends" is fair. audit/03 only states the problem (line 38: extraction causes 52.9% of memory errors) and answers it with curation UI, not measurement; neither prior file proposes a faithfulness or omission audit. The omission rate is subjective in fiction and 30 windows give wide intervals, so present it as model A against model B only.

### 35. Judge guard: reliability checks and honest intervals for every LLM-judged comparison

- **Verdict du vérificateur :** écartée
- **Valeur :** medium: prevents the user from changing settings on the strength of a judged difference that is noise or order bias; matters most for users who benchmark, not for everyone.
- **Effort :** S-M: the statistics are a few dozen lines; the work is the calibration UI and wiring the wrapper into each judged tool.
- **Coût à l'exécution :** Offline only. Calibration costs about 40-60 short judge calls once per judge model. Both-orders doubles the calls of pairwise runs. Nothing per reply.
- **Par rapport à `vecttauri-research` :** extends: memory-architecture.md's caveat that only same-harness, same-reader, same-judge comparisons are trustworthy, and audit/03 axis 7's A/B comparator. Added: measuring the judge itself (repeat and order consistency), bias correction from a handful of user labels, and intervals. None of these is in the prior files.
- **Déjà dans le code :** partial: the LoreBase benchmark uses one judge and reports two runs and p-values in the documentation. There is no in-product check of judge stability, order bias or agreement with the user.

**Ce que montre la recherche.** - Judging the Judges tested 15 judge models on over 150,000 pairwise instances (MTBench, DevBench, 22 tasks) with three measures: repetition stability, position consistency and preference fairness. Position bias is not random noise, varies by judge and task, and is strongest when the two candidates are close in quality, which is exactly the case of an A/B between two settings.
- ARES combines an automatic judge with a small human-labelled set through prediction-powered inference to give confidence intervals. The abstract speaks of a few hundred annotations; the search summary of the paper cites a validation set of 150 or more.
- Prediction-Powered Inference gives provably valid intervals for a mean from a few true labels plus many model predictions, with no assumption on the predictor; better predictions give narrower intervals.

**La fonctionnalité.** A shared judge wrapper used by every judged tool (LoreBase tester, the extraction audit above, any answer-level A/B). The user notices three things.

1. Before a judged run, a 20-item calibration: the judge grades a fixed sample twice, and pairwise items in both orders. The page shows repeat agreement and order consistency and refuses to print a verdict under a floor (for example under 85% consistent), saying "this model is not a reliable judge here; pick another".

2. An optional "grade 20 yourself" panel. The user's labels on a random subset correct the judge's bias, and every headline number becomes an interval, for example "precision 0.71, 95% interval 0.58-0.82".

3. Pairwise comparisons are always run in both orders, and only order-consistent wins are counted.

**Où ça s'insère.** - src/features/lorebase/lorebase-tester.js and the scoring described in Doc/technical/benchmarking.md.
- src/features/diagnostics for the calibration page.
- src/features/llm-provider (call report) for cost.
- A small pure statistics module in src/shared for the sign test, bootstrap and prediction-powered mean.

**Risques.** - With 20-30 user labels the intervals are valid but wide; ARES used an order of magnitude more. This shows uncertainty, it does not remove it.
- Users may skip the labelling.
- Repeat stability at temperature 0 can look perfect while the judge is consistently wrong; only the user labels catch that.
- Adds friction to tools that are currently one click.

**Papiers.**
- Judging the Judges: A Systematic Study of Position Bias in LLM-as-a-Judge — Lin Shi, Chiyu Ma, Wenhua Liang, Xingjian Diao, Weicheng Ma, Soroush Vosoughi (2025, AACL-IJCNLP 2025). <https://arxiv.org/abs/2406.07791>
- ARES: An Automated Evaluation Framework for Retrieval-Augmented Generation Systems — Jon Saad-Falcon, Omar Khattab, Christopher Potts, Matei Zaharia (2024, NAACL 2024). <https://arxiv.org/abs/2311.09476>
- Prediction-Powered Inference — Anastasios N. Angelopoulos, Stephen Bates, Clara Fannjiang, Michael I. Jordan, Tijana Zrnic (2023, arXiv preprint). <https://arxiv.org/abs/2301.09633>

**Contrôle.**
- Papiers : partly. All three exist with the stated authors. Correction: Prediction-Powered Inference is not only an arXiv preprint; it was published in Science 382, 669-674 (November 2023). Judging the Judges (arXiv 2406.07791, AACL-IJCNLP 2025) and ARES (arXiv 2311.09476, NAACL 2024) are as stated.
- Exactitude : yes for the papers: 15 judges, over 150,000 instances, 22 tasks, three measures, bias strongly tied to the quality gap; ARES uses a few hundred human annotations with prediction-powered inference; PPI makes no assumption on the predictor. Wrong about the software: the idea says existing judged tools would use the wrapper, but there are none.
- Nouveauté : new, but with no consumer. src/features/lorebase/lorebase-tester.js contains no grading, judge or score code. The only judge is the offline third-party benchmark in Doc/technical/benchmarking.md, and it is pointwise (one question per entry, blind to the tool), so position bias and "both orders" do not apply to it. No pairwise judged comparison exists or is proposed in this list.
- Faisabilité : yes technically (a small statistics module and 40-60 short calls per judge model), but 20-30 user labels give intervals too wide to decide anything; ARES used roughly ten times more.
- Note : Dropped as a standalone feature: its premise that the LoreBase tester is a judged tool is wrong, and the pairwise half has nothing to act on. The useful remainder (judge repeat-consistency check and an optional user-label correction with an interval) should be folded into the extraction audit, which is the only LLM-judged tool proposed. prior_research "extends" is accurate: neither prior file measures the judge itself.

### 36. Embedding trial on your own chat before any model change

- **Verdict du vérificateur :** gardée
- **Valeur :** medium: high for CJK and multilingual users, who are the ones most likely to be on the wrong model and unable to tell; one-off for everyone else.
- **Effort :** L: temporary collections, a second embedding configuration alive at once, the migration and swap path, and (optional) the adapter. The trial alone, without migration, is M.
- **Coût à l'exécution :** Offline. A trial is about 350 embedding requests on the candidate model (batched), 0 LLM calls if probes already exist. A migration re-embeds every event once; performance.md's arithmetic puts 100k events under one dollar on API prices.
- **Par rapport à `vecttauri-research` :** extends: performance.md section 1 (model choice, Matryoshka, migration procedure) and report phase 3 ("migrate to bge-m3 or Qwen3"), which say to measure first but give no way to do it. Added: the in-product trial on the user's own events with a paired verdict, EmbeddingGemma's measured truncation and weight-quantisation curve as a browser-size candidate, MMTEB's evidence that leaderboard rank does not transfer, and the adapter bridge.
- **Déjà dans le code :** none for the trial. Partial for the plumbing: the embedding cache is already keyed by provider, model and dimension, collections are locked to a tokenizer, and export/import exists. The December report records model migration as deliberately not done because no measurements exist.

**Ce que montre la recherche.** EmbeddingGemma (308M parameters) on MTEB Multilingual v2:
- 61.2 mean at 768 dimensions, 60.7 at 512, 59.7 at 256, 58.2 at 128.
- With quantised weights: 60.93 at int8 and 60.62 at int4, against 61.15 at bf16.
- Ranked 8th overall, 17 places above the next model under 500M parameters.
- The paper reports no Chinese retrieval numbers; Japanese and Korean appear only in one cross-lingual table.

MMTEB (500+ tasks, 250+ languages): the best public model overall is multilingual-e5-large-instruct at 560M parameters, ahead of multi-billion-parameter LLM embedders, which lead only on some language subsets. Leaderboard rank is therefore a poor predictor for a given language and domain.

Drift-Adapter trains a small map (orthogonal Procrustes, low-rank affine or a residual MLP) on paired old/new embeddings so new-model queries can search the old index. It recovers 95-99% of the Recall@10 and MRR of a full re-embed, adds under 10 microseconds per query, and cuts recompute cost over 100x.

**La fonctionnalité.** A "Try another embedding model" wizard.

1. The user picks a candidate provider/model and, for Matryoshka models, a dimension.
2. The extension embeds a sample of the chat's events (default 300, plus the self-test probes) with the candidate into a temporary collection. The real collection is untouched.
3. It runs the self-test on both and shows a paired table: recall@10 and MRR for current against candidate, split by story language, with embedding latency per query and vector size.
4. The verdict line is explicit: "candidate finds 7 more probes, loses 2, not significant", or a clear win.
5. On a win, "Migrate" re-embeds into a new collection and swaps.

For large archives, an optional bridge mode fits a Procrustes map on the 300 pairs so searches work immediately while the re-embed runs in the background.

**Où ça s'insère.** - src/features/vector-backend (collection creation, tokenizer-lock.js as the model for a per-collection embedding lock, embedding-cache.js keyed by provider/model/dimension).
- insert_batch_size and the embedding rate limiter for the sample.
- The self-test page from the idea above.
- cjk_tokenizer_mode and story-language.js for the per-language split.

**Risques.** - A 300-event sample makes the candidate's task easier than the full collection, for both models equally; results are relative only.
- Synthetic probes are optimistic.
- Small in-browser models have 512-2048 token limits and unverified CJK quality, so the per-language split is essential.
- The adapter bridge has not been tested on roleplay text, and re-embedding is cheap here, so it is the least justified part and could be dropped.
- Two models loaded at once can exhaust memory in a WebView.

**Papiers.**
- EmbeddingGemma: Powerful and Lightweight Text Representations — Henrique Schechter Vera et al. (2025, arXiv preprint). <https://arxiv.org/html/2509.20354v3>
- MMTEB: Massive Multilingual Text Embedding Benchmark — Kenneth Enevoldsen et al. (2025, arXiv preprint; accepted to ICLR per the listing). <https://arxiv.org/abs/2502.13595>
- Drift-Adapter: A Practical Approach to Near Zero-Downtime Embedding Model Upgrades in Vector Databases — Harshil Vejendla (2025, EMNLP 2025). <https://arxiv.org/abs/2509.23471>

**Contrôle.**
- Papiers : yes. EmbeddingGemma (arXiv 2509.20354, Schechter Vera, Dua et al., 2025), MMTEB (arXiv 2502.13595, Enevoldsen et al., ICLR 2025), Drift-Adapter (arXiv 2509.23471, Harshil Vejendla, EMNLP 2025 main) confirmed.
- Exactitude : overstated on one point. Correct: 308M parameters; 61.2 / 60.7 / 59.7 / 58.2 at 768 / 512 / 256 / 128 dimensions; 61.15 bf16, 60.93 int8, 60.62 int4; rank 8, 17 places above the next model under 500M; MMTEB's best public model is multilingual-e5-large-instruct at 560M; Drift-Adapter recovers 95-99% of Recall@10 and MRR, under 10 microseconds, over 100x cheaper. Wrong: "no Chinese retrieval numbers". The appendix reports CovidRetrieval (78.93) and T2Reranking (67.54), which are Chinese tasks; Japanese and Korean appear in the XOR-Retrieve table. What is missing is a per-language retrieval breakdown.
- Nouveauté : new. No model-change or re-embed path in src (the only "migration" files are settings migrations in src/app/). Plumbing that exists: embedding-cache.js keyed by provider, model and dimension; tokenizer-lock.js; collection export/import.
- Faisabilité : hard. It needs a second embedding configuration alive beside the current one, temporary collections, and the self-test (idea 4) to exist first. The trial alone is feasible offline (about 350 embedding requests); migration and swap are large. Two in-browser models at once can exhaust WebView memory.
- Note : prior_research "extends" is correct: the report's phase 3 and line 83 say not to change embedding model before measuring, and line 120 asks for per-model embedding latency on the target WebView, but give no in-product way. Keep the trial only; drop the adapter bridge (untested on this kind of text, and re-embedding is cheap here). Blocked until the self-test exists. A 300-event sample makes the task easier for both models, so the verdict is relative.

### 37. Scene-aligned buffered extraction: one extraction call per scene, not per turn

- **Verdict du vérificateur :** écartée
- **Valeur :** medium: large for users paying per call on long chats or bulk-vectorizing an old chat, and it gives better event boundaries; neutral or negative for users who want memory current to the last turn.
- **Effort :** L: variable-length windows touch resume, read-again, replacement of a window's old events, compaction and fork copying; each needs to accept a window defined by a hash range instead of a fixed size.
- **Coût à l'exécution :** Fewer LLM calls: roughly one per scene instead of one per 2 messages, so 3-8x fewer on typical scenes, each call longer. Adds one embedding per message for the boundary signal (0 if the message is embedded anyway for the warm search). Nothing extra per reply.
- **Par rapport à `vecttauri-research` :** extends: report rank 21 and memory-architecture.md's SeCom note (the turn is too fine, the session too coarse) and audit/03 axis 6 (scene-chapter-saga consolidation). Those address granularity for retrieval and summarisation after extraction; this moves the boundary decision before extraction to cut LLM calls, using LightMem's measured boundary rule and its 6.3% ablation, and rejects the compression half with reasons.
- **Déjà dans le code :** partial: window size and overlap are configurable, and windows are recorded by message hash; a user can already set a larger fixed window. There is no content-based boundary and no buffering.

**Ce que montre la recherche.** LightMem buffers incoming turns, pre-compresses them with LLMLingua-2, and cuts the buffer into topic segments. A boundary is where an attention-based signal and a drop in adjacent-turn embedding similarity agree. It calls the LLM once per topic group when a short-term buffer (256-1024 tokens) fills, and defers consolidation to an offline pass.

Against the strongest baseline it reports:
- LongMemEval-S (GPT): accuracy +2.1 to +6.4%, up to 38x fewer total tokens, up to 30x fewer API calls.
- LoCoMo: accuracy +6.1 to +18.1%, up to 20.9x fewer tokens and 55x fewer calls.

Ablations:
- Removing topic segmentation costs 6.3% accuracy (GPT) and 5.4% (Qwen).
- Compressing to 50-80% of the tokens performs like no compression.
- Larger buffers always cut cost, but accuracy is non-monotonic and must be tuned.

LLMLingua-2 is a token-classification encoder (XLM-RoBERTa-large or mBERT) reaching 2-5x compression with 1.6-2.9x lower end-to-end latency.

**La fonctionnalité.** An "Extract by scene" mode for auto-sync and bulk vectorize. Today the default reads a 2-message window per LLM call, so a 3,000-message chat costs about 1,500 calls and events are cut at arbitrary turn boundaries.

In this mode settled turns accumulate in a buffer. A scene boundary is declared from signals that are free or nearly free:
- a drop in similarity between consecutive message embeddings;
- a change in the detected location or character set;
- an explicit time skip;
- a token ceiling.

One extraction call then reads the whole scene, with a proportionally larger events-per-window cap. The user sees fewer, more coherent events, a status line ("scene buffer: 7 turns, waiting for a boundary") and the call count saved. A ceiling in turns guarantees memory is never more than N turns behind.

Only the boundary detector is taken from the paper. Token-level pre-compression is deliberately left out: it needs a 300-500 MB encoder in the WebView and distorts prose the extractor must quote faithfully.

**Où ça s'insère.** - src/features/eventbase/eventbase-chat-sync.js and Doc/technical/auto-sync.md (eventbase_autosync_window_turns, settle lag).
- eventbase-workflow.js (window planning, up to 8 windows at once).
- eventbase_window_size and eventbase_max_events_per_window.
- Window records by message hash, plus eventbase-read-again*.js and eventbase-compaction*.js, which all assume fixed windows.
- summarizer-injection.js, which forces a 1-turn window and conflicts with buffering.

**Risques.** - Memory lags behind the chat by up to a scene, which hurts users who rely on the Summarizer block for the last turns; the mode must be exclusive with the 1-turn Summarizer setting or keep a turn ceiling.
- LightMem's numbers are for question answering over user-assistant sessions with gold session boundaries, not prose roleplay; similarity drops in fiction are noisy.
- Long scenes in one call raise the chance of omissions and of hitting eventbase_max_tokens.
- High regression risk in the sync machinery.
- Should be validated with the extraction audit before becoming a default.

**Papiers.**
- LightMem: Lightweight and Efficient Memory-Augmented Generation — Jizhan Fang et al. (Zhejiang University) (2025, arXiv preprint). <https://arxiv.org/html/2510.18866v4>
- LLMLingua-2: Data Distillation for Efficient and Faithful Task-Agnostic Prompt Compression — Zhuoshi Pan, Qianhui Wu, Huiqiang Jiang, et al. (2024, Findings of ACL 2024). <https://arxiv.org/abs/2403.12968>

**Contrôle.**
- Papiers : yes. LightMem (arXiv 2510.18866, Fang et al., Zhejiang University, v4 of Feb 2026) and LLMLingua-2 (arXiv 2403.12968, Pan, Wu, Jiang et al., Findings of ACL 2024) confirmed.
- Exactitude : wrong on two points. (1) LoCoMo accuracy gain: the v4 abstract says up to 29.3% (body about 4-29%), not +6.1 to +18.1%; LoCoMo calls are up to 55.5x. The LongMemEval figures (2.09-6.40% with GPT, 38x tokens, 30x calls) and the 6.3% / 5.4% ablation are correct. (2) The boundary rule is the intersection of LLMLingua-2 attention peaks and adjacent-turn similarity drops. The feature drops LLMLingua-2, so it keeps only half the rule, and the 6.3% ablation removes the whole hybrid segmenter; it does not validate a similarity-only boundary. "Using LightMem's measured boundary rule" is therefore not accurate.
- Nouveauté : partial. The call-count saving is already available: eventbase_window_size and eventbase_autosync_window_turns are configurable (src/index.js:293-299) and windows are recorded by message hash. No content-based boundary or buffering exists.
- Faisabilité : hard. Variable-length windows touch resume, read-again, replacement of a window's events, compaction and fork copying, all of which assume fixed windows; it conflicts with the Summarizer's forced 1-turn window. The boundary signal costs one embedding per message; no LLM call.
- Note : Dropped: the cited evidence does not support the feature as designed (boundary rule misattributed, LoCoMo numbers wrong, results are for question answering over user-assistant sessions), the cheap half is already reachable by raising the fixed window, and the regression risk in the sync machinery is high. prior_research "extends" is accurate; audit/03 also already cites RMM's Prospective Reflection (dynamic multi-granularity segmentation, line 70) as a segmentation lead, in addition to rank 21 and axis 6. Revisit only after the extraction audit can show that scene windows extract better than a fixed window of 4-6 messages.
